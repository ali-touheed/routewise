"""Batched Open-Meteo hourly forecast fetching with 30-minute coordinate caching.

Unit conversions to match Spotter assessment US units:
- Wind: requested directly as `wind_speed_unit=mph`
- Rain: mm/hr -> in/hr via mm / 25.4
- Snowfall: cm/hr (depth) -> in/hr via cm / 2.54
"""
from typing import Any, Optional
import httpx
from django.conf import settings
from django.core.cache import cache

from api.risk.engine import cm_per_hr_to_in_per_hr, mm_per_hr_to_in_per_hr
from api.services.sampling import round_coord_key


def _normalize_hourly(hourly: dict[str, Any]) -> dict[str, Any]:
    times = hourly.get("time") or []
    winds = hourly.get("wind_speed_10m") or []
    gusts = hourly.get("wind_gusts_10m") or []
    rains_mm = hourly.get("rain") or []
    snows_cm = hourly.get("snowfall") or []

    return {
        "times": times,
        "wind_mph": winds,
        "wind_gusts_mph": gusts,
        "rain_in_hr": [mm_per_hr_to_in_per_hr(v) for v in rains_mm],
        "snow_in_hr": [cm_per_hr_to_in_per_hr(v) for v in snows_cm],
    }


def fetch_hourly_weather_batch(
    coords: list[dict[str, float]], forecast_days: int = 3
) -> list[Optional[dict[str, Any]]]:
    """Fetch hourly forecast arrays for multiple points with caching and batching."""
    results: list[Optional[dict[str, Any]]] = [None] * len(coords)
    missing_indices: list[int] = []
    missing_keys: dict[str, list[int]] = {}

    for idx, pt in enumerate(coords):
        key = f"meteo:{round_coord_key(pt['lat'], pt['lng'])}:{forecast_days}"
        cached = cache.get(key)
        if cached is not None:
            results[idx] = cached
        else:
            if key not in missing_keys:
                missing_keys[key] = []
                missing_indices.append(idx)
            missing_keys[key].append(idx)

    batch_size = 40
    for start in range(0, len(missing_indices), batch_size):
        chunk_idx = missing_indices[start : start + batch_size]
        lats = ",".join(f"{coords[i]['lat']:.3f}" for i in chunk_idx)
        lngs = ",".join(f"{coords[i]['lng']:.3f}" for i in chunk_idx)

        params = {
            "latitude": lats,
            "longitude": lngs,
            "hourly": "wind_speed_10m,wind_gusts_10m,rain,snowfall",
            "wind_speed_unit": "mph",
            "timezone": "GMT",
            "forecast_days": forecast_days,
        }

        try:
            with httpx.Client(timeout=10.0) as client:
                res = client.get(settings.OPEN_METEO_BASE_URL, params=params)
                res.raise_for_status()
                raw = res.json()
        except httpx.HTTPError:
            continue

        entries = raw if isinstance(raw, list) else [raw]
        for local_pos, orig_idx in enumerate(chunk_idx):
            if local_pos >= len(entries):
                continue
            hourly = entries[local_pos].get("hourly") or {}
            normalized = _normalize_hourly(hourly)
            key = f"meteo:{round_coord_key(coords[orig_idx]['lat'], coords[orig_idx]['lng'])}:{forecast_days}"
            cache.set(key, normalized, timeout=1800)
            for target_idx in missing_keys[key]:
                results[target_idx] = normalized

    return results
