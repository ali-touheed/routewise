"""Global truck route fetching via OSRM with up to 3 alternatives & caching."""
import math
from typing import Any
import httpx
from django.conf import settings
from django.core.cache import cache


class UnroutablePairError(ValueError):
    """Raised when OSRM cannot find a drivable road route between two points."""


def _extract_route_label(route_obj: dict[str, Any], index: int) -> str:
    legs = route_obj.get("legs") or []
    summary = (legs[0].get("summary") or "").strip() if legs else ""
    if summary and summary != "-":
        cleaned = summary.split(",")[0].strip()
        return cleaned if cleaned.lower().startswith("via ") else f"via {cleaned}"
    return "Primary corridor" if index == 0 else f"Alternative {index}"


def _query_osrm(
    client: httpx.Client,
    waypoints: list[tuple[float, float]],
    alternatives: str = "3",
) -> dict[str, Any]:
    coords = ";".join(f"{lng},{lat}" for lat, lng in waypoints)
    url = f"{settings.OSRM_BASE_URL}/route/v1/driving/{coords}"
    params = {
        "alternatives": alternatives,
        "overview": "full",
        "geometries": "geojson",
        "steps": "false",
    }
    res = client.get(url, params=params)
    if res.status_code == 400:
        try:
            err_body = res.json()
            code = err_body.get("code", "")
            msg = err_body.get("message", "No drivable route found.")
        except Exception:
            code = "BadRequest"
            msg = "No drivable route found between these coordinates."
        raise UnroutablePairError(f"{msg} ({code})")
    res.raise_for_status()
    return res.json()


def fetch_routes(
    origin: dict[str, Any], destination: dict[str, Any]
) -> list[dict[str, Any]]:
    cache_key = (
        f"osrm:v2:{origin['lat']:.3f},{origin['lng']:.3f}"
        f"->{destination['lat']:.3f},{destination['lng']:.3f}"
    )
    cached = cache.get(cache_key)
    if cached is not None:
        return cached

    o_pt = (float(origin["lat"]), float(origin["lng"]))
    d_pt = (float(destination["lat"]), float(destination["lng"]))

    with httpx.Client(timeout=12.0) as client:
        payload = _query_osrm(client, [o_pt, d_pt], alternatives="3")
        raw_routes = list(payload.get("routes") or [])

        # If OSRM returned < 3 routes, request perpendicular midpoint-offset corridor alternatives
        if len(raw_routes) < 3:
            mid_lat = (o_pt[0] + d_pt[0]) / 2.0
            mid_lng = (o_pt[1] + d_pt[1]) / 2.0
            d_lat = d_pt[0] - o_pt[0]
            d_lng = d_pt[1] - o_pt[1]
            span = math.hypot(d_lat, d_lng)
            if span > 0.25:
                offset = min(1.5, max(0.2, span * 0.16))
                perp_lat = (-d_lng / span) * offset
                perp_lng = (d_lat / span) * offset
                for sign in (1.0, -1.0):
                    if len(raw_routes) >= 3:
                        break
                    via_pt = (mid_lat + perp_lat * sign, mid_lng + perp_lng * sign)
                    try:
                        alt_payload = _query_osrm(
                            client, [o_pt, via_pt, d_pt], alternatives="false"
                        )
                        raw_routes.extend(alt_payload.get("routes") or [])
                    except (UnroutablePairError, httpx.HTTPError):
                        continue

    normalized: list[dict[str, Any]] = []
    seen_sigs: set[str] = set()

    for r in raw_routes:
        coords_list = (r.get("geometry") or {}).get("coordinates") or []
        if len(coords_list) < 2:
            continue
        distance_mi = float(r.get("distance", 0.0)) / 1609.344
        duration_min = float(r.get("duration", 0.0)) / 60.0
        sig = f"{round(distance_mi / 3.0)}:{round(duration_min / 3.0)}"
        if sig in seen_sigs:
            continue
        seen_sigs.add(sig)

        geometry = [{"lat": float(c[1]), "lng": float(c[0])} for c in coords_list]
        normalized.append(
            {
                "id": f"r{len(normalized) + 1}",
                "label": _extract_route_label(r, len(normalized)),
                "distance_mi": distance_mi,
                "duration_min": duration_min,
                "geometry": geometry,
            }
        )
        if len(normalized) == 3:
            break

    cache.set(cache_key, normalized, timeout=3600)
    return normalized
