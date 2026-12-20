"""Pure, deterministic route recommendation engine.

Strict lexicographic priority order (no blended weighted score — earlier rules always win):
0. No Travel check (safety first): Any route with >= 1 No Travel checkpoint
   (wind >=55 mph, 45-54 mph with >30,000 lb, rain >1.00 in/hr, or snow >3.0 in/hr)
   is ranked below every route without one. Among all-No-Travel routes, fewer
   No Travel miles wins first (0.5 mi tolerance).
1. Fewest Severe miles (0.5 mi tolerance).
2. Fewest High miles (0.5 mi tolerance).
3. Lowest Average Risk score (mileage-weighted mean of Low=0, Moderate=1, High=2,
   Severe=3, No Travel=4; 0.01 tolerance).
4. Shortest travel time in minutes (final tie-breaker).
"""
from functools import cmp_to_key
from typing import Any

from api.services.sampling import format_local_eta_for_lng

SEVERITY_ORDER = ["unknown", "low", "moderate", "high", "severe", "no_travel"]
MILE_TOLERANCE = 0.5
AVG_RISK_TOLERANCE = 0.01


def _cmp_with_tolerance(a: float, b: float, tol: float) -> int:
    if abs(a - b) <= tol:
        return 0
    return -1 if a < b else 1


def compute_route_stats(route_input: dict[str, Any]) -> dict[str, Any]:
    miles_by_level = {
        "low": 0.0,
        "moderate": 0.0,
        "high": 0.0,
        "severe": 0.0,
        "no_travel": 0.0,
        "unknown": 0.0,
    }
    checkpoints_by_level = {
        "low": 0,
        "moderate": 0,
        "high": 0,
        "severe": 0,
        "no_travel": 0,
        "unknown": 0,
    }

    weighted_score_sum = 0.0
    known_miles_sum = 0.0
    worst_rank = 0
    worst_level = "low"

    for cp in route_input.get("checkpoints", []):
        level = cp["level"]
        seg_mi = float(cp["segment_miles"])
        miles_by_level[level] += seg_mi
        checkpoints_by_level[level] += 1

        if level != "unknown" and cp.get("score") is not None:
            weighted_score_sum += seg_mi * float(cp["score"])
            known_miles_sum += seg_mi

        rank = SEVERITY_ORDER.index(level)
        if rank > worst_rank:
            worst_rank = rank
            worst_level = level

    miles_by_level = {k: round(v, 1) for k, v in miles_by_level.items()}
    avg_risk = (
        round(weighted_score_sum / known_miles_sum, 2) if known_miles_sum > 0 else None
    )
    has_no_travel = checkpoints_by_level["no_travel"] > 0

    geometry = route_input.get("geometry") or []
    end_lng = geometry[-1]["lng"] if geometry else -87.6298
    arrival_local, arrival_tz = format_local_eta_for_lng(
        route_input["arrival_utc"], end_lng
    )

    return {
        "miles_by_level": miles_by_level,
        "checkpoints_by_level": checkpoints_by_level,
        "avg_risk": avg_risk,
        "worst_level": worst_level,
        "has_no_travel": has_no_travel,
        "arrival_local": arrival_local,
        "arrival_tz": arrival_tz,
    }


def _compare_routes(a: dict[str, Any], b: dict[str, Any]) -> int:
    # 0. Safety first: demote any route with >= 1 No Travel checkpoint
    if a["has_no_travel"] != b["has_no_travel"]:
        return 1 if a["has_no_travel"] else -1
    if a["has_no_travel"] and b["has_no_travel"]:
        nt_cmp = _cmp_with_tolerance(
            a["miles_by_level"]["no_travel"],
            b["miles_by_level"]["no_travel"],
            MILE_TOLERANCE,
        )
        if nt_cmp != 0:
            return nt_cmp

    # 1. Fewest Severe miles (0.5 mi tolerance)
    sev_cmp = _cmp_with_tolerance(
        a["miles_by_level"]["severe"],
        b["miles_by_level"]["severe"],
        MILE_TOLERANCE,
    )
    if sev_cmp != 0:
        return sev_cmp

    # 2. Fewest High miles (0.5 mi tolerance)
    high_cmp = _cmp_with_tolerance(
        a["miles_by_level"]["high"],
        b["miles_by_level"]["high"],
        MILE_TOLERANCE,
    )
    if high_cmp != 0:
        return high_cmp

    # 3. Lowest mileage-weighted average risk score (0.01 tolerance)
    a_risk = a["avg_risk"] if a["avg_risk"] is not None else 99.0
    b_risk = b["avg_risk"] if b["avg_risk"] is not None else 99.0
    risk_cmp = _cmp_with_tolerance(a_risk, b_risk, AVG_RISK_TOLERANCE)
    if risk_cmp != 0:
        return risk_cmp

    # 4. Shortest travel time (final tie-breaker)
    diff = float(a["duration_min"]) - float(b["duration_min"])
    if diff < 0:
        return -1
    if diff > 0:
        return 1
    return 0


def rank_and_recommend_routes(inputs: list[dict[str, Any]]) -> dict[str, Any]:
    if not inputs:
        return {
            "routes": [],
            "recommended_route_id": None,
            "fastest_route_id": None,
            "all_no_travel": False,
        }

    enriched = [{**r, **compute_route_stats(r)} for r in inputs]
    fastest = min(enriched, key=lambda r: float(r["duration_min"]))
    ranked = sorted(enriched, key=cmp_to_key(_compare_routes))

    all_no_travel = all(r["has_no_travel"] for r in ranked)
    winner = ranked[0]
    runner_up = ranked[1] if len(ranked) > 1 else None

    final_routes = []
    for idx, r in enumerate(ranked):
        time_delta = round(float(r["duration_min"]) - float(fastest["duration_min"]))
        is_recommended = idx == 0
        is_fastest = r["id"] == fastest["id"]

        if all_no_travel and is_recommended:
            explanation = (
                f"Least-exposed option with {round(r['miles_by_level']['no_travel'])} "
                "No Travel miles. Consider delaying departure."
            )
        elif r["has_no_travel"]:
            explanation = (
                f"{round(r['miles_by_level']['no_travel'])} No Travel miles detected "
                "along this corridor."
            )
        elif is_recommended:
            sev_text = f"{round(r['miles_by_level']['severe'])} Severe miles"
            high_text = f"{round(r['miles_by_level']['high'])} High miles"
            vs_text = "."
            if runner_up:
                if runner_up["has_no_travel"]:
                    vs_text = (
                        f", avoiding {round(runner_up['miles_by_level']['no_travel'])} "
                        f"No Travel mi on {runner_up['label']}."
                    )
                elif (
                    runner_up["miles_by_level"]["severe"]
                    > r["miles_by_level"]["severe"] + MILE_TOLERANCE
                ):
                    vs_text = (
                        f", vs. {round(runner_up['miles_by_level']['severe'])} "
                        f"Severe on {runner_up['label']}."
                    )
                elif (
                    runner_up["miles_by_level"]["high"]
                    > r["miles_by_level"]["high"] + MILE_TOLERANCE
                ):
                    vs_text = (
                        f", vs. {round(runner_up['miles_by_level']['high'])} "
                        f"High on {runner_up['label']}."
                    )

            time_text = (
                " Also the fastest route."
                if time_delta == 0
                else f" Only {time_delta} min slower than the fastest."
            )
            explanation = f"{sev_text}, {high_text}{vs_text}{time_text}"
        else:
            if (
                r["miles_by_level"]["severe"]
                > winner["miles_by_level"]["severe"] + MILE_TOLERANCE
            ):
                reason = (
                    f"{round(r['miles_by_level']['severe'] - winner['miles_by_level']['severe'])} "
                    "more Severe mi"
                )
            elif (
                r["miles_by_level"]["high"]
                > winner["miles_by_level"]["high"] + MILE_TOLERANCE
            ):
                reason = (
                    f"{round(r['miles_by_level']['high'] - winner['miles_by_level']['high'])} "
                    "more High mi"
                )
            elif (r["avg_risk"] or 0.0) > (winner["avg_risk"] or 0.0) + AVG_RISK_TOLERANCE:
                reason = (
                    f"higher avg risk ({(r['avg_risk'] or 0.0):.2f} vs "
                    f"{(winner['avg_risk'] or 0.0):.2f})"
                )
            else:
                reason = (
                    f"{time_delta} min slower"
                    if time_delta > 0
                    else "higher overall exposure"
                )
            explanation = f"Ranked #{idx + 1}: {reason} than {winner['label']}."

        final_routes.append(
            {
                "id": r["id"],
                "label": r["label"],
                "distance_mi": round(float(r["distance_mi"]), 1),
                "duration_min": round(float(r["duration_min"])),
                "arrival_utc": r["arrival_utc"],
                "arrival_local": r["arrival_local"],
                "arrival_tz": r["arrival_tz"],
                "geometry": r["geometry"],
                "miles_by_level": r["miles_by_level"],
                "checkpoints_by_level": r["checkpoints_by_level"],
                "avg_risk": r["avg_risk"],
                "worst_level": r["worst_level"],
                "has_no_travel": r["has_no_travel"],
                "checkpoints": r["checkpoints"],
                "rank": idx + 1,
                "recommended": is_recommended,
                "fastest": is_fastest,
                "explanation": explanation,
                "time_delta_min": time_delta,
            }
        )

    return {
        "routes": final_routes,
        "recommended_route_id": winner["id"],
        "fastest_route_id": fastest["id"],
        "all_no_travel": all_no_travel,
    }
