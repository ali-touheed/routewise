"""Unit tests for the pure risk engine, checkpoint sampling, and route recommender.

Can be executed directly with standard library unittest (zero external deps required):
    cd backend && python3 -m unittest discover -s api/tests -v
"""
import unittest

from api.risk.engine import (
    classify_checkpoint,
    classify_rain,
    classify_snow,
    classify_wind_with_load,
    cm_per_hr_to_in_per_hr,
    mm_per_hr_to_in_per_hr,
)
from api.risk.recommend import rank_and_recommend_routes
from api.services.sampling import sample_checkpoints


def _make_cp(mile: float, seg_mi: float, level: str, score: int | None):
    return {
        "index": 0,
        "lat": 40.0,
        "lng": -95.0,
        "mile": mile,
        "segment_miles": seg_mi,
        "eta_utc": "2026-12-21T12:00:00.000Z",
        "eta_local": "Mon 6:00 AM UTC-6",
        "tz_label": "UTC-6",
        "wind_mph": 10.0,
        "wind_gusts_mph": 15.0,
        "rain_in_hr": 0.0,
        "snow_in_hr": 0.0,
        "level": level,
        "score": score,
        "dominant": "none" if level == "low" else "wind",
        "reason": level,
    }


def _make_route(rid: str, label: str, duration_min: float, cps: list[dict]):
    total_mi = sum(c["segment_miles"] for c in cps)
    return {
        "id": rid,
        "label": label,
        "distance_mi": total_mi,
        "duration_min": duration_min,
        "arrival_utc": "2026-12-21T20:00:00.000Z",
        "geometry": [{"lat": 39.7392, "lng": -104.9903}, {"lat": 41.8781, "lng": -87.6298}],
        "checkpoints": cps,
    }


class RiskEngineTests(unittest.TestCase):
    def test_prd_worked_examples(self):
        cases = [
            (20, 0.05, 0.0, 45000, "low"),
            (30, 0.0, 0.0, 20000, "moderate"),
            (38, 0.0, 0.0, 35000, "high"),
            (38, 0.0, 0.0, 42000, "severe"),
            (50, 0.0, 0.0, 28000, "severe"),
            (50, 0.0, 0.0, 32000, "no_travel"),
            (55, 0.0, 0.0, 5000, "no_travel"),
            (10, 0.60, 0.0, 10000, "severe"),
            (10, 0.20, 2.5, 10000, "severe"),
            (10, 1.20, 0.0, 10000, "no_travel"),
        ]
        for wind, rain, snow, load_lb, expected in cases:
            with self.subTest(wind=wind, rain=rain, snow=snow, load_lb=load_lb):
                res = classify_checkpoint(wind, rain, snow, load_lb)
                self.assertEqual(res.level, expected)

    def test_boundary_values_and_load_transitions(self):
        self.assertEqual(classify_wind_with_load(24.9, 20000)[0], "low")
        self.assertEqual(classify_wind_with_load(25.0, 20000)[0], "moderate")
        self.assertEqual(classify_wind_with_load(34.9, 80000)[0], "moderate")
        self.assertEqual(classify_wind_with_load(35.0, 40000)[0], "high")
        self.assertEqual(classify_wind_with_load(35.0, 40001)[0], "severe")
        self.assertEqual(classify_wind_with_load(44.9, 40000)[0], "high")
        self.assertEqual(classify_wind_with_load(45.0, 30000)[0], "severe")
        self.assertEqual(classify_wind_with_load(45.0, 30001)[0], "no_travel")
        self.assertEqual(classify_wind_with_load(54.9, 30000)[0], "severe")
        self.assertEqual(classify_wind_with_load(55.0, 0)[0], "no_travel")

        self.assertEqual(classify_rain(0.09)[0], "low")
        self.assertEqual(classify_rain(0.10)[0], "moderate")
        self.assertEqual(classify_rain(0.25)[0], "high")
        self.assertEqual(classify_rain(0.50)[0], "severe")
        self.assertEqual(classify_rain(1.00)[0], "severe")
        self.assertEqual(classify_rain(1.01)[0], "no_travel")

        self.assertEqual(classify_snow(0.49)[0], "low")
        self.assertEqual(classify_snow(0.50)[0], "moderate")
        self.assertEqual(classify_snow(1.00)[0], "high")
        self.assertEqual(classify_snow(2.00)[0], "severe")
        self.assertEqual(classify_snow(3.00)[0], "severe")
        self.assertEqual(classify_snow(3.01)[0], "no_travel")

    def test_unit_conversions(self):
        self.assertAlmostEqual(mm_per_hr_to_in_per_hr(25.4), 1.0, places=3)
        self.assertAlmostEqual(cm_per_hr_to_in_per_hr(2.54), 1.0, places=3)

    def test_unknown_weather(self):
        res = classify_checkpoint(None, 0.0, 0.0, 30000)
        self.assertEqual(res.level, "unknown")
        self.assertIsNone(res.score)


class SamplingTests(unittest.TestCase):
    def test_checkpoints_include_origin_and_destination_monotonic(self):
        geom = [
            {"lat": 39.7392, "lng": -104.9903},
            {"lat": 40.8136, "lng": -96.7026},
            {"lat": 41.8781, "lng": -87.6298},
        ]
        cps = sample_checkpoints(geom, 100.0, 120.0, "2026-12-21T10:00:00.000Z", 25)
        self.assertEqual(len(cps), 5)  # 0, 25, 50, 75, 100
        self.assertEqual(cps[0]["mile"], 0.0)
        self.assertEqual(cps[-1]["mile"], 100.0)
        self.assertAlmostEqual(sum(c["segment_miles"] for c in cps), 100.0, places=1)
        etas = [c["eta_utc"] for c in cps]
        self.assertEqual(etas, sorted(etas))

    def test_short_trip_only_origin_and_destination(self):
        geom = [{"lat": 39.7, "lng": -104.9}, {"lat": 39.8, "lng": -104.8}]
        cps = sample_checkpoints(geom, 12.0, 18.0, "2026-12-21T10:00:00.000Z", 25)
        self.assertEqual(len(cps), 2)
        self.assertEqual(cps[0]["mile"], 0.0)
        self.assertEqual(cps[1]["mile"], 12.0)


class RecommenderTests(unittest.TestCase):
    def test_no_travel_always_demoted_below_safe_routes(self):
        unsafe = _make_route(
            "r1", "via I-80 E", 300, [_make_cp(0, 100, "no_travel", 4), _make_cp(100, 100, "low", 0)]
        )
        safe = _make_route(
            "r2", "via I-70 E", 420, [_make_cp(0, 100, "severe", 3), _make_cp(100, 100, "high", 2)]
        )
        res = rank_and_recommend_routes([unsafe, safe])
        self.assertEqual(res["recommended_route_id"], "r2")
        self.assertFalse(res["all_no_travel"])
        self.assertEqual(res["routes"][0]["rank"], 1)
        self.assertIn("avoiding 100 No Travel", res["routes"][0]["explanation"])

    def test_priority_1_fewest_severe_miles(self):
        more_sev = _make_route("r1", "Fast Route", 200, [_make_cp(0, 20, "severe", 3), _make_cp(20, 80, "low", 0)])
        fewer_sev = _make_route("r2", "Safe Route", 260, [_make_cp(0, 10, "severe", 3), _make_cp(10, 90, "high", 2)])
        res = rank_and_recommend_routes([more_sev, fewer_sev])
        self.assertEqual(res["recommended_route_id"], "r2")
        self.assertTrue(res["routes"][0]["recommended"])
        self.assertEqual(res["routes"][0]["time_delta_min"], 60)

    def test_priority_2_fewest_high_miles_when_severe_tied(self):
        more_high = _make_route("r1", "Route A", 200, [_make_cp(0, 30, "high", 2), _make_cp(30, 70, "low", 0)])
        fewer_high = _make_route("r2", "Route B", 240, [_make_cp(0, 10, "high", 2), _make_cp(10, 90, "moderate", 1)])
        res = rank_and_recommend_routes([more_high, fewer_high])
        self.assertEqual(res["recommended_route_id"], "r2")

    def test_priority_3_lowest_weighted_avg_risk_when_severe_and_high_tied(self):
        higher_avg = _make_route("r1", "Route A", 200, [_make_cp(0, 80, "moderate", 1), _make_cp(80, 20, "low", 0)])
        lower_avg = _make_route("r2", "Route B", 230, [_make_cp(0, 20, "moderate", 1), _make_cp(20, 80, "low", 0)])
        res = rank_and_recommend_routes([higher_avg, lower_avg])
        self.assertEqual(res["recommended_route_id"], "r2")

    def test_priority_4_shortest_time_final_tie_breaker(self):
        slower = _make_route("r1", "Slower", 300, [_make_cp(0, 100, "low", 0)])
        faster = _make_route("r2", "Faster", 260, [_make_cp(0, 100, "low", 0)])
        res = rank_and_recommend_routes([slower, faster])
        self.assertEqual(res["recommended_route_id"], "r2")
        self.assertTrue(res["routes"][0]["fastest"])
        self.assertIn("Also the fastest route.", res["routes"][0]["explanation"])

    def test_all_no_travel_picks_fewest_nt_miles(self):
        worse = _make_route("r1", "Worse", 200, [_make_cp(0, 60, "no_travel", 4), _make_cp(60, 40, "low", 0)])
        less_bad = _make_route("r2", "Less Bad", 260, [_make_cp(0, 20, "no_travel", 4), _make_cp(20, 80, "low", 0)])
        res = rank_and_recommend_routes([worse, less_bad])
        self.assertTrue(res["all_no_travel"])
        self.assertEqual(res["recommended_route_id"], "r2")


if __name__ == "__main__":
    unittest.main()
