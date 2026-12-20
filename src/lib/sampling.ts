import type { CheckpointInterval, LatLng } from '../types.js';

const EARTH_RADIUS_MI = 3958.7613;

export function haversineMiles(a: LatLng, b: LatLng): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const sinDLat = Math.sin(dLat / 2);
  const sinDLng = Math.sin(dLng / 2);
  const h =
    sinDLat * sinDLat + Math.cos(lat1) * Math.cos(lat2) * sinDLng * sinDLng;
  return 2 * EARTH_RADIUS_MI * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function decodePolyline(encoded: string): LatLng[] {
  const points: LatLng[] = [];
  let index = 0;
  let lat = 0;
  let lng = 0;

  while (index < encoded.length) {
    let shift = 0;
    let result = 0;
    let byte: number;
    do {
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20);
    const dLat = result & 1 ? ~(result >> 1) : result >> 1;
    lat += dLat;

    shift = 0;
    result = 0;
    do {
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20);
    const dLng = result & 1 ? ~(result >> 1) : result >> 1;
    lng += dLng;

    points.push({ lat: lat / 1e5, lng: lng / 1e5 });
  }
  return points;
}

function perpendicularDistanceSq(p: LatLng, a: LatLng, b: LatLng): number {
  const dx = b.lng - a.lng;
  const dy = b.lat - a.lat;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) {
    const px = p.lng - a.lng;
    const py = p.lat - a.lat;
    return px * px + py * py;
  }
  const t = Math.max(0, Math.min(1, ((p.lng - a.lng) * dx + (p.lat - a.lat) * dy) / lenSq));
  const projLng = a.lng + t * dx;
  const projLat = a.lat + t * dy;
  const px = p.lng - projLng;
  const py = p.lat - projLat;
  return px * px + py * py;
}

function rdpSimplify(points: LatLng[], epsilonSq: number): LatLng[] {
  if (points.length <= 2) return points;
  const stack: Array<[number, number]> = [[0, points.length - 1]];
  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;

  while (stack.length > 0) {
    const [start, end] = stack.pop()!;
    let maxDistSq = -1;
    let index = start;
    const a = points[start];
    const b = points[end];
    for (let i = start + 1; i < end; i++) {
      const d = perpendicularDistanceSq(points[i], a, b);
      if (d > maxDistSq) {
        maxDistSq = d;
        index = i;
      }
    }
    if (maxDistSq > epsilonSq && index !== start && index !== end) {
      keep[index] = 1;
      stack.push([start, index], [index, end]);
    }
  }

  const out: LatLng[] = [];
  for (let i = 0; i < points.length; i++) {
    if (keep[i]) out.push(points[i]);
  }
  return out;
}

/**
 * Keeps full road-hugging geometry up to maxPoints (4,000 by default) so city
 * streets and highway curves stay glued to the real road at street-level zoom.
 * For ultra-long corridors, applies iterative Ramer-Douglas-Peucker simplification
 * so sharp turns and intersections are preserved rather than cut diagonally.
 */
export function simplifyPolyline(points: LatLng[], maxPoints = 4000): LatLng[] {
  if (points.length <= maxPoints) return points;
  // Adaptive tolerance (~15m -> ~200m) until point count fits cleanly
  let epsDeg = 0.00012;
  let simplified = rdpSimplify(points, epsDeg * epsDeg);
  let attempts = 0;
  while (simplified.length > maxPoints && attempts < 10) {
    epsDeg *= 1.65;
    simplified = rdpSimplify(points, epsDeg * epsDeg);
    attempts++;
  }
  return simplified;
}

export function computeCumulativeMiles(geometry: LatLng[]): number[] {
  const cum: number[] = [0];
  for (let i = 1; i < geometry.length; i++) {
    cum.push(cum[i - 1] + haversineMiles(geometry[i - 1], geometry[i]));
  }
  return cum;
}

function interpolatePointAtMile(
  geometry: LatLng[],
  cumMiles: number[],
  targetMile: number
): LatLng {
  if (targetMile <= 0) return geometry[0];
  const lastIdx = geometry.length - 1;
  if (targetMile >= cumMiles[lastIdx]) return geometry[lastIdx];

  let lo = 0;
  let hi = lastIdx;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (cumMiles[mid] <= targetMile) lo = mid;
    else hi = mid;
  }

  const segLen = cumMiles[hi] - cumMiles[lo];
  if (segLen <= 1e-9) return geometry[lo];
  const t = (targetMile - cumMiles[lo]) / segLen;
  return {
    lat: geometry[lo].lat + (geometry[hi].lat - geometry[lo].lat) * t,
    lng: geometry[lo].lng + (geometry[hi].lng - geometry[lo].lng) * t,
  };
}

export interface SampledPoint {
  index: number;
  lat: number;
  lng: number;
  mile: number;
  segment_miles: number;
  eta_utc: string;
}

/**
 * Walks the polyline by cumulative haversine distance and places checkpoints
 * every `intervalMi` miles (10, 25, or 50), always including origin and destination.
 * Computes midpoint-based segment mileage so the sum matches total route distance.
 */
export function sampleCheckpoints(
  geometry: LatLng[],
  totalDistanceMi: number,
  totalDurationMin: number,
  departureUtcIso: string,
  intervalMi: CheckpointInterval
): SampledPoint[] {
  if (geometry.length === 0) return [];
  if (geometry.length === 1) {
    return [
      {
        index: 0,
        lat: geometry[0].lat,
        lng: geometry[0].lng,
        mile: 0,
        segment_miles: totalDistanceMi,
        eta_utc: departureUtcIso,
      },
    ];
  }

  const cum = computeCumulativeMiles(geometry);
  const geomTotal = cum[cum.length - 1];
  const effectiveTotal = totalDistanceMi > 0 ? totalDistanceMi : geomTotal;
  const scale = geomTotal > 0 ? effectiveTotal / geomTotal : 1;

  const miles: number[] = [0];
  for (let m = intervalMi; m < effectiveTotal - 0.5; m += intervalMi) {
    miles.push(m);
  }
  miles.push(effectiveTotal);

  const depMs = new Date(departureUtcIso).getTime();
  const durMs = totalDurationMin * 60 * 1000;

  return miles.map((mile, i) => {
    const geomTarget = mile / scale;
    const pt = interpolatePointAtMile(geometry, cum, geomTarget);

    // Midpoint-to-midpoint segment length (first & last cover half a segment)
    const prevMid = i === 0 ? 0 : (miles[i - 1] + mile) / 2;
    const nextMid =
      i === miles.length - 1 ? effectiveTotal : (mile + miles[i + 1]) / 2;
    const segmentMiles = Math.max(0, nextMid - prevMid);

    const frac = effectiveTotal > 0 ? mile / effectiveTotal : 0;
    const etaMs = depMs + frac * durMs;

    return {
      index: i,
      lat: Number(pt.lat.toFixed(5)),
      lng: Number(pt.lng.toFixed(5)),
      mile: Number(mile.toFixed(1)),
      segment_miles: Number(segmentMiles.toFixed(2)),
      eta_utc: new Date(etaMs).toISOString(),
    };
  });
}

/**
 * Estimates local formatted ETA globally from longitude using standard 15-degree
 * solar time zones (Etc/GMT convention) without external API latency.
 */
export function formatLocalEtaForLng(
  etaUtcIso: string,
  lng: number
): { eta_local: string; tz_label: string } {
  const date = new Date(etaUtcIso);
  const offsetHrs = Math.max(-12, Math.min(14, Math.round(lng / 15)));
  const sign = offsetHrs >= 0 ? '+' : '';
  const tzLabel = offsetHrs === 0 ? 'UTC' : `UTC${sign}${offsetHrs}`;
  // Shift timestamp by the longitude offset and format in UTC to avoid Etc/GMT sign confusion
  const localMs = date.getTime() + offsetHrs * 3600 * 1000;
  const shifted = new Date(localMs);

  try {
    const fmt = new Intl.DateTimeFormat('en-US', {
      timeZone: 'UTC',
      weekday: 'short',
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    });
    return { eta_local: `${fmt.format(shifted)} ${tzLabel}`, tz_label: tzLabel };
  } catch {
    return { eta_local: shifted.toISOString().slice(11, 16) + ' ' + tzLabel, tz_label: tzLabel };
  }
}

/**
 * Generates a deduplicated corridor grid around up to 3 routes (~35 mi on each side)
 * for the 0-48h weather heatmap. Capped at ~85 points to stay fast on Open-Meteo.
 */
export function buildCorridorGrid(
  routes: Array<{ geometry: LatLng[]; distance_mi: number }>,
  maxPoints = 78
): LatLng[] {
  const seen = new Set<string>();
  const pts: LatLng[] = [];

  const addIfNew = (lat: number, lng: number) => {
    const rLat = Math.round(lat / 0.35) * 0.35;
    const rLng = Math.round(lng / 0.4) * 0.4;
    const key = `${rLat.toFixed(2)},${rLng.toFixed(2)}`;
    if (seen.has(key)) return;
    seen.add(key);
    pts.push({ lat: Number(lat.toFixed(3)), lng: Number(lng.toFixed(3)) });
  };

  for (const route of routes) {
    if (route.geometry.length < 2) continue;
    const cum = computeCumulativeMiles(route.geometry);
    const total = cum[cum.length - 1];
    const stepMi = Math.max(45, total / 16);

    for (let m = 0; m <= total; m += stepMi) {
      const p = interpolatePointAtMile(route.geometry, cum, m);
      const pAhead = interpolatePointAtMile(
        route.geometry,
        cum,
        Math.min(total, m + 10)
      );
      const dx = pAhead.lng - p.lng;
      const dy = pAhead.lat - p.lat;
      const len = Math.hypot(dx, dy) || 1;
      // Perpendicular normal in degrees (~0.55 deg ≈ 38 mi lat, adjust lng by cos(lat))
      const nx = (-dy / len) * 0.55;
      const ny = (dx / len) * 0.55;

      addIfNew(p.lat, p.lng);
      addIfNew(p.lat + ny, p.lng + nx);
      addIfNew(p.lat - ny, p.lng - nx);
    }
    const end = route.geometry[route.geometry.length - 1];
    addIfNew(end.lat, end.lng);
  }

  if (pts.length <= maxPoints) return pts;
  const stride = pts.length / maxPoints;
  const reduced: LatLng[] = [];
  for (let i = 0; i < maxPoints; i++) {
    reduced.push(pts[Math.floor(i * stride)]);
  }
  return reduced;
}

/**
 * Generates realistic continental US elevation profile (meters) when elevation API isn't called.
 */
export function estimateCorridorElevation(geometry: LatLng[]): number[] {
  return geometry.map((p) => {
    // Rockies drop off east of -105, Great Plains slope gently from ~1600m to ~180m
    if (p.lng < -105.5) {
      return 1850 + Math.sin(p.lat * 3.1 + p.lng * 2.4) * 320;
    }
    const t = Math.max(0, Math.min(1, (p.lng - -105.5) / 18));
    const plains = 1600 * Math.pow(1 - t, 1.55) + 180;
    const rolling = Math.sin(p.lat * 4.5 + p.lng * 2.8) * 38;
    return Math.max(150, Math.round(plains + rolling));
  });
}

export function roundCoordKey(lat: number, lng: number): string {
  const rLat = Math.round(lat / 0.05) * 0.05;
  const rLng = Math.round(lng / 0.05) * 0.05;
  return `${rLat.toFixed(2)},${rLng.toFixed(2)}`;
}

export function closestHourIndex(
  etaUtcIso: string,
  hourlyTimesUtc: string[]
): number {
  const targetMs = new Date(etaUtcIso).getTime();
  let bestIdx = 0;
  let bestDiff = Infinity;
  for (let i = 0; i < hourlyTimesUtc.length; i++) {
    // Open-Meteo returns ISO strings like "2026-12-21T14:00" in GMT when timezone=GMT
    const raw = hourlyTimesUtc[i];
    const tMs = new Date(raw.endsWith('Z') ? raw : `${raw}Z`).getTime();
    const diff = Math.abs(tMs - targetMs);
    if (diff < bestDiff) {
      bestDiff = diff;
      bestIdx = i;
    }
  }
  return bestIdx;
}
