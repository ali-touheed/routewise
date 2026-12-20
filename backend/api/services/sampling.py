"""Pure geometry sampling, ETA computation, and corridor grid generation."""
from datetime import datetime, timedelta, timezone
import math
from typing import Any

EARTH_RADIUS_MI = 3958.7613


def haversine_miles(a: dict[str, float], b: dict[str, float]) -> float:
    lat1 = math.radians(a["lat"])
    lat2 = math.radians(b["lat"])
    d_lat = math.radians(b["lat"] - a["lat"])
    d_lng = math.radians(b["lng"] - a["lng"])
    h = (
        math.sin(d_lat / 2.0) ** 2
        + math.cos(lat1) * math.cos(lat2) * math.sin(d_lng / 2.0) ** 2
    )
    return 2.0 * EARTH_RADIUS_MI * math.asin(min(1.0, math.sqrt(h)))


def compute_cumulative_miles(geometry: list[dict[str, float]]) -> list[float]:
    cum = [0.0]
    for i in range(1, len(geometry)):
        cum.append(cum[-1] + haversine_miles(geometry[i - 1], geometry[i]))
    return cum


def interpolate_point_at_mile(
    geometry: list[dict[str, float]],
    cum_miles: list[float],
    target_mile: float,
) -> dict[str, float]:
    if target_mile <= 0:
        return geometry[0]
    last_idx = len(geometry) - 1
    if target_mile >= cum_miles[last_idx]:
        return geometry[last_idx]

    lo, hi = 0, last_idx
    while lo + 1 < hi:
        mid = (lo + hi) // 2
        if cum_miles[mid] <= target_mile:
            lo = mid
        else:
            hi = mid

    seg_len = cum_miles[hi] - cum_miles[lo]
    if seg_len <= 1e-9:
        return geometry[lo]
    t = (target_mile - cum_miles[lo]) / seg_len
    return {
        "lat": geometry[lo]["lat"] + (geometry[hi]["lat"] - geometry[lo]["lat"]) * t,
        "lng": geometry[lo]["lng"] + (geometry[hi]["lng"] - geometry[lo]["lng"]) * t,
    }


def parse_iso_utc(iso_str: str) -> datetime:
    cleaned = iso_str.replace("Z", "+00:00")
    dt = datetime.fromisoformat(cleaned)
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def format_iso_utc(dt: datetime) -> str:
    return dt.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.000Z")


def sample_checkpoints(
    geometry: list[dict[str, float]],
    total_distance_mi: float,
    total_duration_min: float,
    departure_utc_iso: str,
    interval_mi: int,
) -> list[dict[str, Any]]:
    if not geometry:
        return []
    if len(geometry) == 1:
        return [
            {
                "index": 0,
                "lat": geometry[0]["lat"],
                "lng": geometry[0]["lng"],
                "mile": 0.0,
                "segment_miles": round(total_distance_mi, 2),
                "eta_utc": departure_utc_iso,
            }
        ]

    cum = compute_cumulative_miles(geometry)
    geom_total = cum[-1]
    effective_total = total_distance_mi if total_distance_mi > 0 else geom_total
    scale = (effective_total / geom_total) if geom_total > 0 else 1.0

    miles = [0.0]
    m = float(interval_mi)
    while m < effective_total - 0.5:
        miles.append(m)
        m += float(interval_mi)
    miles.append(effective_total)

    dep_dt = parse_iso_utc(departure_utc_iso)
    out = []
    for i, mile in enumerate(miles):
        pt = interpolate_point_at_mile(geometry, cum, mile / scale)
        prev_mid = 0.0 if i == 0 else (miles[i - 1] + mile) / 2.0
        next_mid = (
            effective_total if i == len(miles) - 1 else (mile + miles[i + 1]) / 2.0
        )
        seg_mi = max(0.0, next_mid - prev_mid)
        frac = (mile / effective_total) if effective_total > 0 else 0.0
        eta_dt = dep_dt + timedelta(minutes=frac * total_duration_min)
        out.append(
            {
                "index": i,
                "lat": round(pt["lat"], 5),
                "lng": round(pt["lng"], 5),
                "mile": round(mile, 1),
                "segment_miles": round(seg_mi, 2),
                "eta_utc": format_iso_utc(eta_dt),
            }
        )
    return out


def format_local_eta_for_lng(eta_utc_iso: str, lng: float) -> tuple[str, str]:
    dt = parse_iso_utc(eta_utc_iso)
    offset_hrs = max(-12, min(14, round(lng / 15.0)))
    tz_label = "UTC" if offset_hrs == 0 else f"UTC{'+' if offset_hrs > 0 else ''}{offset_hrs}"
    shifted = dt + timedelta(hours=offset_hrs)
    hour_12 = shifted.hour % 12 or 12
    ampm = "AM" if shifted.hour < 12 else "PM"
    return f"{shifted.strftime('%a')} {hour_12}:{shifted.minute:02d} {ampm} {tz_label}", tz_label


def build_corridor_grid(
    routes: list[dict[str, Any]], max_points: int = 78
) -> list[dict[str, float]]:
    seen: set[str] = set()
    pts: list[dict[str, float]] = []

    def add_if_new(lat: float, lng: float) -> None:
        r_lat = round(lat / 0.35) * 0.35
        r_lng = round(lng / 0.4) * 0.4
        key = f"{r_lat:.2f},{r_lng:.2f}"
        if key in seen:
            return
        seen.add(key)
        pts.append({"lat": round(lat, 3), "lng": round(lng, 3)})

    for route in routes:
        geom = route.get("geometry") or []
        if len(geom) < 2:
            continue
        cum = compute_cumulative_miles(geom)
        total = cum[-1]
        step_mi = max(45.0, total / 16.0)
        m = 0.0
        while m <= total:
            p = interpolate_point_at_mile(geom, cum, m)
            p_ahead = interpolate_point_at_mile(geom, cum, min(total, m + 10.0))
            dx = p_ahead["lng"] - p["lng"]
            dy = p_ahead["lat"] - p["lat"]
            length = math.hypot(dx, dy) or 1.0
            nx = (-dy / length) * 0.55
            ny = (dx / length) * 0.55
            add_if_new(p["lat"], p["lng"])
            add_if_new(p["lat"] + ny, p["lng"] + nx)
            add_if_new(p["lat"] - ny, p["lng"] - nx)
            m += step_mi
        end = geom[-1]
        add_if_new(end["lat"], end["lng"])

    if len(pts) <= max_points:
        return pts
    stride = len(pts) / max_points
    return [pts[int(i * stride)] for i in range(max_points)]


def round_coord_key(lat: float, lng: float) -> str:
    r_lat = round(lat / 0.05) * 0.05
    r_lng = round(lng / 0.05) * 0.05
    return f"{r_lat:.2f},{r_lng:.2f}"


def closest_hour_index(eta_utc_iso: str, hourly_times_utc: list[str]) -> int:
    target = parse_iso_utc(eta_utc_iso)
    best_idx = 0
    best_diff = float("inf")
    for i, raw in enumerate(hourly_times_utc):
        t_dt = parse_iso_utc(raw if raw.endswith("Z") else f"{raw}Z")
        diff = abs((t_dt - target).total_seconds())
        if diff < best_diff:
            best_diff = diff
            best_idx = i
    return best_idx
