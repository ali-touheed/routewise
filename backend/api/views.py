"""Thin Django REST Framework API controllers matching the React frontend contract."""
from datetime import datetime, timedelta, timezone
import httpx
from rest_framework import status
from rest_framework.decorators import api_view
from rest_framework.response import Response

from api.risk.engine import classify_checkpoint
from api.risk.recommend import rank_and_recommend_routes
from api.serializers import (
    AnalyzeRequestSerializer,
    HeatmapRequestSerializer,
    IncidentsRequestSerializer,
)
from api.services.geocoding import geocode_suggestions, resolve_place, reverse_geocode
from api.services.incidents import build_route_incidents
from api.services.routing import UnroutablePairError, fetch_routes
from api.services.sampling import (
    build_corridor_grid,
    closest_hour_index,
    format_iso_utc,
    format_local_eta_for_lng,
    parse_iso_utc,
    sample_checkpoints,
)
from api.services.weather import fetch_hourly_weather_batch


@api_view(["GET"])
def health_view(_request):
    return Response({"status": "ok", "backend": "django"})


@api_view(["GET"])
def geocode_view(request):
    q = str(request.query_params.get("q", "")).strip()
    if len(q) < 2:
        return Response({"suggestions": []})
    return Response({"suggestions": geocode_suggestions(q)})


@api_view(["GET"])
def reverse_geocode_view(request):
    try:
        lat = float(request.query_params.get("lat", ""))
        lng = float(request.query_params.get("lng", ""))
    except ValueError:
        return Response(
            {"error": "Valid numeric lat and lng query parameters are required."},
            status=status.HTTP_400_BAD_REQUEST,
        )
    return Response({"label": reverse_geocode(lat, lng), "lat": lat, "lng": lng})


@api_view(["POST"])
def analyze_view(request):
    serializer = AnalyzeRequestSerializer(data=request.data)
    if not serializer.is_valid():
        return Response(
            {"error": "Invalid trip parameters.", "fields": serializer.errors},
            status=status.HTTP_400_BAD_REQUEST,
        )

    data = serializer.validated_data
    load_lb = float(data["load_lb"])
    interval_mi = int(data["interval_mi"])

    origin = resolve_place(data["origin"])
    if not origin:
        return Response(
            {"error": "Could not geocode origin.", "fields": {"origin": "Origin not found."}},
            status=status.HTTP_400_BAD_REQUEST,
        )

    destination = resolve_place(data["destination"])
    if not destination:
        return Response(
            {
                "error": "Could not geocode destination.",
                "fields": {"destination": "Destination not found."},
            },
            status=status.HTTP_400_BAD_REQUEST,
        )

    now_utc = datetime.now(timezone.utc)
    raw_dep = data.get("departure_time") or ""
    warnings: list[str] = []
    if raw_dep:
        try:
            dep_dt = parse_iso_utc(raw_dep)
        except ValueError:
            dep_dt = now_utc
    else:
        dep_dt = now_utc

    if dep_dt < now_utc - timedelta(minutes=10):
        dep_dt = now_utc
        warnings.append("Departure time was in the past; clamped to current time.")

    dep_iso = format_iso_utc(dep_dt)

    # Fetch up to 3 routes (allow optional client routes_override from Google Routes SDK)
    routes_raw = data.get("routes_override")
    if not routes_raw:
        try:
            routes_raw = fetch_routes(origin, destination)
        except UnroutablePairError:
            return Response(
                {
                    "error": (
                        f"No drivable truck route found between {origin['label']} "
                        f"and {destination['label']}. Try selecting a specific city from the suggestions."
                    )
                },
                status=status.HTTP_400_BAD_REQUEST,
            )
        except httpx.HTTPError as exc:
            return Response(
                {"error": f"Routing service temporarily unavailable: {exc}"},
                status=status.HTTP_502_BAD_GATEWAY,
            )

    if not routes_raw:
        return Response(
            {"error": "No driving routes found between those locations."},
            status=status.HTTP_502_BAD_GATEWAY,
        )

    if len(routes_raw) < 3:
        warnings.append(f"Routing API returned {len(routes_raw)} distinct route option(s).")

    # Sample checkpoints & fetch batched hourly weather
    all_coords: list[dict[str, float]] = []
    sampled_by_route: list[list[dict]] = []

    for r in routes_raw[:3]:
        cps = sample_checkpoints(
            geometry=r["geometry"],
            total_distance_mi=float(r["distance_mi"]),
            total_duration_min=float(r["duration_min"]),
            departure_utc_iso=dep_iso,
            interval_mi=interval_mi,
        )
        sampled_by_route.append(cps)
        all_coords.extend({"lat": c["lat"], "lng": c["lng"]} for c in cps)

    weather_results = fetch_hourly_weather_batch(all_coords, forecast_days=4)

    cursor = 0
    unknown_count = 0
    unranked_routes = []

    for route_obj, sampled_pts in zip(routes_raw[:3], sampled_by_route):
        enriched_cps = []
        for cp in sampled_pts:
            series = weather_results[cursor]
            cursor += 1

            wind_mph = rain_in_hr = snow_in_hr = gusts_mph = None
            if series and series["times"]:
                h_idx = closest_hour_index(cp["eta_utc"], series["times"])
                wind_mph = series["wind_mph"][h_idx] if h_idx < len(series["wind_mph"]) else None
                gusts_mph = (
                    series["wind_gusts_mph"][h_idx]
                    if h_idx < len(series["wind_gusts_mph"])
                    else None
                )
                rain_in_hr = (
                    series["rain_in_hr"][h_idx] if h_idx < len(series["rain_in_hr"]) else None
                )
                snow_in_hr = (
                    series["snow_in_hr"][h_idx] if h_idx < len(series["snow_in_hr"]) else None
                )

            risk = classify_checkpoint(wind_mph, rain_in_hr, snow_in_hr, load_lb)
            if risk.level == "unknown":
                unknown_count += 1

            eta_local, tz_label = format_local_eta_for_lng(cp["eta_utc"], cp["lng"])
            enriched_cps.append(
                {
                    **cp,
                    "eta_local": eta_local,
                    "tz_label": tz_label,
                    "wind_mph": wind_mph,
                    "wind_gusts_mph": gusts_mph,
                    "rain_in_hr": rain_in_hr,
                    "snow_in_hr": snow_in_hr,
                    "level": risk.level,
                    "score": risk.score,
                    "dominant": risk.dominant,
                    "reason": risk.reason,
                }
            )

        arrival_dt = dep_dt + timedelta(minutes=float(route_obj["duration_min"]))
        unranked_routes.append(
            {
                "id": route_obj["id"],
                "label": route_obj["label"],
                "distance_mi": float(route_obj["distance_mi"]),
                "duration_min": float(route_obj["duration_min"]),
                "static_duration_min": route_obj.get("static_duration_min"),
                "traffic_delay_min": route_obj.get("traffic_delay_min"),
                "arrival_utc": format_iso_utc(arrival_dt),
                "geometry": route_obj["geometry"],
                "checkpoints": enriched_cps,
            }
        )

    if unknown_count > 0:
        warnings.append(
            f"Weather unavailable for {unknown_count} checkpoint(s); marked Unknown and excluded from averages."
        )

    ranked = rank_and_recommend_routes(unranked_routes)
    return Response(
        {
            "origin": origin,
            "destination": destination,
            "departure_utc": dep_iso,
            "load_lb": load_lb,
            "interval_mi": interval_mi,
            "warnings": warnings,
            **ranked,
        }
    )


@api_view(["POST"])
def heatmap_view(request):
    serializer = HeatmapRequestSerializer(data=request.data)
    if not serializer.is_valid():
        return Response(
            {"error": "Invalid heatmap request.", "fields": serializer.errors},
            status=status.HTTP_400_BAD_REQUEST,
        )

    data = serializer.validated_data
    load_lb = float(data["load_lb"])
    raw_dep = data.get("departure_time") or ""
    dep_dt = parse_iso_utc(raw_dep) if raw_dep else datetime.now(timezone.utc)
    dep_iso = format_iso_utc(dep_dt)

    grid_pts = build_corridor_grid(data["routes"], max_points=78)
    weather_series = fetch_hourly_weather_batch(grid_pts, forecast_days=3)

    hours = 49
    points_out = []
    for pt, series in zip(grid_pts, weather_series):
        if not series or not series["times"]:
            continue
        start_idx = closest_hour_index(dep_iso, series["times"])
        winds = []
        rains = []
        snows = []
        scores = []
        for h in range(hours):
            i = min(len(series["times"]) - 1, start_idx + h)
            w = series["wind_mph"][i] if i < len(series["wind_mph"]) else None
            r = series["rain_in_hr"][i] if i < len(series["rain_in_hr"]) else None
            s = series["snow_in_hr"][i] if i < len(series["snow_in_hr"]) else None
            risk = classify_checkpoint(w, r, s, load_lb)
            winds.append(w)
            rains.append(r)
            snows.append(s)
            scores.append(risk.score)
        points_out.append(
            {
                "lat": pt["lat"],
                "lng": pt["lng"],
                "wind_mph": winds,
                "rain_in_hr": rains,
                "snow_in_hr": snows,
                "score": scores,
            }
        )

    return Response(
        {
            "departure_utc": dep_iso,
            "hours": hours,
            "points": points_out,
        }
    )


@api_view(["POST"])
def incidents_view(request):
    serializer = IncidentsRequestSerializer(data=request.data)
    if not serializer.is_valid():
        return Response(
            {"error": "Route geometry is required.", "fields": serializer.errors},
            status=status.HTTP_400_BAD_REQUEST,
        )
    return Response(build_route_incidents(serializer.validated_data))
