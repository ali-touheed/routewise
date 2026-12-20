"""Corridor road incidents, construction, weather hazards, and rest-area lookup."""
from datetime import datetime, timezone
import hashlib
import math
from typing import Any

from django.core.cache import cache
import httpx

from api.services.sampling import compute_cumulative_miles, haversine_miles

OVERPASS_URL = "https://overpass-api.de/api/interpreter"
INCIDENTS_CACHE_TTL_SEC = 600


def _now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.000Z")


def _snap_to_route(
    pt: dict[str, float],
    geometry: list[dict[str, float]],
    cum_miles: list[float],
    total_distance_mi: float,
) -> tuple[float, float, dict[str, float]]:
    """Return (distance_from_route_mi, route_mile_marker, snapped_point)."""
    best_dist = math.inf
    best_idx = 0
    for idx, g in enumerate(geometry):
        d = haversine_miles(pt, g)
        if d < best_dist:
            best_dist = d
            best_idx = idx
    geom_total = max(0.1, cum_miles[-1])
    mile = round((cum_miles[best_idx] / geom_total) * total_distance_mi, 1)
    return best_dist, mile, geometry[best_idx]


def _fetch_osm_corridor_items(
    geometry: list[dict[str, float]],
    cum_miles: list[float],
    total_distance_mi: float,
) -> tuple[list[dict[str, Any]], list[str]]:
    """Query Overpass API around sampled route points for construction & truck stops."""
    warnings: list[str] = []
    if len(geometry) < 2:
        return [], warnings

    # Sample up to 6 evenly spaced corridor points to keep Overpass query fast
    sample_count = min(6, len(geometry))
    step = max(1, (len(geometry) - 1) // max(1, sample_count - 1))
    probes = [geometry[i] for i in range(0, len(geometry), step)][:sample_count]

    around_clauses = []
    for p in probes:
        lat, lng = round(p["lat"], 4), round(p["lng"], 4)
        around_clauses.append(f'node(around:12000,{lat},{lng})["highway"="construction"];')
        around_clauses.append(f'node(around:12000,{lat},{lng})["amenity"="fuel"]["hgv"="yes"];')
        around_clauses.append(f'node(around:12000,{lat},{lng})["highway"="rest_area"];')

    query = f"[out:json][timeout:6];(\n{chr(10).join(around_clauses)}\n);out body 40;"

    try:
        with httpx.Client(timeout=7.0) as client:
            resp = client.post(
                OVERPASS_URL,
                data={"data": query},
                headers={"User-Agent": "Routewise-Django/1.0"},
            )
            resp.raise_for_status()
            elements = resp.json().get("elements", [])
    except Exception:
        warnings.append("Live OSM construction/rest-area feed timed out; showing weather and traffic advisories.")
        return [], warnings

    items: list[dict[str, Any]] = []
    seen_ids: set[str] = set()
    now_iso = _now_iso()

    for el in elements:
        lat = el.get("lat")
        lng = el.get("lon")
        if lat is None or lng is None:
            continue
        tags = el.get("tags") or {}
        pt = {"lat": float(lat), "lng": float(lng)}
        dist_mi, mile, _ = _snap_to_route(pt, geometry, cum_miles, total_distance_mi)
        if dist_mi > 3.5:
            continue

        el_id = f"osm-{el.get('id')}"
        if el_id in seen_ids:
            continue
        seen_ids.add(el_id)

        name = tags.get("name") or tags.get("ref") or ""
        if tags.get("highway") == "construction":
            inc_type = "construction"
            severity = "moderate"
            title = f"Roadwork: {name}" if name else f"Road construction near mile {mile}"
            desc = tags.get("description") or "Reported highway construction zone along corridor."
        else:
            inc_type = "rest_area"
            severity = "low"
            title = name or ("Truck Fuel Stop" if tags.get("amenity") == "fuel" else "Highway Rest Area")
            desc = "Truck-accessible rest or fueling stop near route."

        items.append(
            {
                "id": el_id,
                "type": inc_type,
                "severity": severity,
                "title": title,
                "description": desc,
                "highway": tags.get("ref"),
                "lat": round(float(lat), 5),
                "lng": round(float(lng), 5),
                "mile": mile,
                "source": "osm",
                "source_title": "OpenStreetMap Overpass",
                "source_url": f"https://www.openstreetmap.org/node/{el.get('id')}",
                "updated_at": now_iso,
            }
        )

    return items[:18], warnings


def build_route_incidents(payload: dict[str, Any]) -> dict[str, Any]:
    """Build corridor incidents combining traffic delay, weather hazards, and OSM POIs."""
    route_id = str(payload.get("route_id") or "r1")
    route_label = str(payload.get("route_label") or "Selected corridor")
    origin_label = str(payload.get("origin_label") or "Origin")
    dest_label = str(payload.get("destination_label") or "Destination")
    total_dist_mi = max(1.0, float(payload.get("distance_mi") or 1.0))
    traffic_delay_min = float(payload.get("traffic_delay_min") or 0.0)
    geometry: list[dict[str, float]] = [
        {"lat": float(p["lat"]), "lng": float(p["lng"])}
        for p in (payload.get("geometry") or [])
        if isinstance(p, dict) and "lat" in p and "lng" in p
    ]
    checkpoints: list[dict[str, Any]] = payload.get("checkpoints") or []

    raw_key = (
        f"{origin_label}|{dest_label}|{route_label}|"
        f"{geometry[0]['lat']:.2f},{geometry[0]['lng']:.2f}|"
        f"{geometry[-1]['lat']:.2f},{geometry[-1]['lng']:.2f}"
    )
    cache_key = "incidents:" + hashlib.sha256(raw_key.encode("utf-8")).hexdigest()[:24]
    cached = cache.get(cache_key)
    if cached:
        return {**cached, "route_id": route_id}

    cum_miles = compute_cumulative_miles(geometry)
    now_iso = _now_iso()
    incidents: list[dict[str, Any]] = []
    warnings: list[str] = []

    # 1. Traffic delay incident from route timing
    if traffic_delay_min >= 10:
        mid_idx = len(geometry) // 2
        mid_pt = geometry[mid_idx]
        incidents.append(
            {
                "id": f"traffic-{route_id}",
                "type": "traffic_jam",
                "severity": "high" if traffic_delay_min >= 30 else "moderate",
                "title": f"Corridor traffic delay (+{round(traffic_delay_min)} min)",
                "description": (
                    f"Live routing indicates approximately {round(traffic_delay_min)} minutes "
                    f"of congestion delay along {route_label}."
                ),
                "lat": round(mid_pt["lat"], 5),
                "lng": round(mid_pt["lng"], 5),
                "mile": round(total_dist_mi * 0.5, 1),
                "source": "google_traffic",
                "updated_at": now_iso,
            }
        )

    # 2. Weather hazard incidents from high/severe/no_travel checkpoints
    for cp in checkpoints:
        level = cp.get("level")
        if level not in ("high", "severe", "no_travel"):
            continue
        mile = cp.get("mile")
        severity = "high" if level in ("severe", "no_travel") else "moderate"
        dominant = cp.get("dominant") or "weather"
        incidents.append(
            {
                "id": f"wx-{route_id}-{cp.get('index', mile)}",
                "type": "weather",
                "severity": severity,
                "title": f"{str(level).replace('_', ' ').title()} {dominant} risk at mile {mile}",
                "description": str(cp.get("reason") or "Elevated weather hazard along corridor."),
                "lat": cp.get("lat"),
                "lng": cp.get("lng"),
                "mile": mile,
                "source": "weather",
                "updated_at": now_iso,
            }
        )

    # 3. OSM construction & truck-accessible rest/fuel stops
    osm_items, osm_warnings = _fetch_osm_corridor_items(geometry, cum_miles, total_dist_mi)
    incidents.extend(osm_items)
    warnings.extend(osm_warnings)

    incidents.sort(key=lambda item: (item["mile"] is None, item["mile"] or 0.0))

    hazard_count = sum(1 for i in incidents if i["type"] != "rest_area")
    rest_count = sum(1 for i in incidents if i["type"] == "rest_area")
    summary = (
        f"{hazard_count} corridor hazard(s) and {rest_count} truck rest/fuel stop(s) "
        f"identified between {origin_label} and {dest_label}."
    )

    result = {
        "route_id": route_id,
        "incidents": incidents,
        "corridor_summary": summary,
        "sources": [
            {"title": "OpenStreetMap Overpass", "url": "https://overpass-api.de"},
            {"title": "Open-Meteo Weather", "url": "https://open-meteo.com"},
        ],
        "fetched_at": now_iso,
        "warnings": warnings,
    }
    cache.set(cache_key, result, INCIDENTS_CACHE_TTL_SEC)
    return result
