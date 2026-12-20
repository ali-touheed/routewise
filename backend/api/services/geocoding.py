"""Global geocoding & reverse geocoding via Nominatim + Open-Meteo fallback."""
from typing import Any, Optional
import httpx
from django.conf import settings
from django.core.cache import cache

USER_AGENT = "RoutewiseApp/1.0 (Weather-Aware Truck Routing)"

# Common country/region typos & abbreviations for truck dispatch queries
QUERY_ALIASES: dict[str, str] = {
    "netherland": "Netherlands",
    "holland": "Netherlands",
    "uk": "United Kingdom",
    "u.k.": "United Kingdom",
    "usa": "United States",
    "u.s.a.": "United States",
    "uae": "United Arab Emirates",
    "deutschland": "Germany",
    "espana": "Spain",
    "italia": "Italy",
    "schweiz": "Switzerland",
}


def _normalize_query(query: str) -> str:
    cleaned = " ".join(query.strip().split())
    return QUERY_ALIASES.get(cleaned.lower(), cleaned)


def _format_nominatim_label(r: dict[str, Any], fallback: str) -> str:
    addr = r.get("address") or {}
    city = (
        addr.get("city")
        or addr.get("town")
        or addr.get("village")
        or addr.get("state")
        or addr.get("country")
        or r.get("name")
    )
    region = addr.get("state") or addr.get("region") or ""
    country = (addr.get("country_code") or "").upper()
    parts: list[str] = []
    for p in (city, region, country):
        if p and p not in parts:
            parts.append(p)
    return ", ".join(parts) if parts else r.get("display_name", fallback)


def geocode_suggestions(query: str, limit: int = 6) -> list[dict[str, Any]]:
    cleaned = _normalize_query(query)
    if len(cleaned) < 2:
        return []

    cache_key = f"geocode:v2:{cleaned.lower()}:{limit}"
    cached = cache.get(cache_key)
    if cached is not None:
        return cached

    url = f"{settings.NOMINATIM_BASE_URL}/search"
    fetch_limit = max(limit, 8)
    params = {
        "q": cleaned,
        "format": "jsonv2",
        "limit": fetch_limit,
        "addressdetails": 1,
        "accept-language": "en",
    }
    rows: list[dict[str, Any]] = []
    try:
        with httpx.Client(timeout=8.0, headers={"User-Agent": USER_AGENT}) as client:
            res = client.get(url, params=params)
            res.raise_for_status()
            rows = res.json()
    except httpx.HTTPError:
        rows = []

    # Rank by Nominatim importance descending so major cities/countries beat tiny hamlets/roads
    rows.sort(key=lambda r: float(r.get("importance") or 0.0), reverse=True)

    suggestions: list[dict[str, Any]] = []
    seen_labels: set[str] = set()
    for r in rows:
        label = _format_nominatim_label(r, cleaned)
        key = label.lower()
        if key in seen_labels:
            continue
        seen_labels.add(key)
        suggestions.append(
            {
                "label": label,
                "lat": float(r["lat"]),
                "lng": float(r["lon"]),
            }
        )
        if len(suggestions) >= limit:
            break

    # Fallback to Open-Meteo geocoding if Nominatim returned nothing
    if not suggestions:
        try:
            city_part = cleaned.split(",")[0].strip()
            with httpx.Client(timeout=6.0) as client:
                res = client.get(
                    "https://geocoding-api.open-meteo.com/v1/search",
                    params={
                        "name": city_part,
                        "count": limit,
                        "language": "en",
                        "format": "json",
                    },
                )
                res.raise_for_status()
                for item in res.json().get("results") or []:
                    parts = [item.get("name", "")]
                    if item.get("admin1") and item.get("admin1") != item.get("name"):
                        parts.append(item["admin1"])
                    if item.get("country") and item.get("country") not in parts:
                        parts.append(item["country"])
                    label = ", ".join(p for p in parts if p)
                    suggestions.append(
                        {
                            "label": label,
                            "lat": float(item["latitude"]),
                            "lng": float(item["longitude"]),
                        }
                    )
        except httpx.HTTPError:
            pass

    cache.set(cache_key, suggestions, timeout=3600)
    return suggestions


def resolve_place(value: Any) -> Optional[dict[str, Any]]:
    if isinstance(value, dict) and "lat" in value and "lng" in value:
        return {
            "label": str(value.get("label") or f"{value['lat']:.4f}, {value['lng']:.4f}"),
            "lat": float(value["lat"]),
            "lng": float(value["lng"]),
        }
    if isinstance(value, str) and value.strip():
        matches = geocode_suggestions(value, limit=1)
        return matches[0] if matches else None
    return None


def reverse_geocode(lat: float, lng: float) -> str:
    fallback = f"Current Location ({lat:.4f}, {lng:.4f})"
    cache_key = f"revgeo:{lat:.3f}:{lng:.3f}"
    cached = cache.get(cache_key)
    if cached:
        return cached

    url = f"{settings.NOMINATIM_BASE_URL}/reverse"
    params = {"lat": lat, "lon": lng, "format": "jsonv2", "accept-language": "en"}
    try:
        with httpx.Client(timeout=8.0, headers={"User-Agent": USER_AGENT}) as client:
            res = client.get(url, params=params)
            res.raise_for_status()
            data = res.json()
    except httpx.HTTPError:
        return fallback

    addr = data.get("address") or {}
    city = addr.get("city") or addr.get("town") or addr.get("village") or addr.get("county")
    state = addr.get("state") or ""
    country = (addr.get("country_code") or "").upper()
    parts = [p for p in (city, state, country) if p]
    label = ", ".join(parts) if parts else data.get("display_name") or fallback
    cache.set(cache_key, label, timeout=3600)
    return label
