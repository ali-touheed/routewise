import type { AnalyzedRoute, Checkpoint, LatLng, RoadIncident } from '../types';

const EARTH_RADIUS_MI = 3958.7613;

function haversineMiles(a: LatLng, b: LatLng): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_MI * Math.asin(Math.min(1, Math.sqrt(h)));
}

export interface RouteMetrics {
  cumMiles: number[];
  totalGeomMiles: number;
  scaleToRouteMiles: number;
}

export function buildRouteMetrics(route: AnalyzedRoute): RouteMetrics {
  const geom = route.geometry;
  const cumMiles: number[] = [0];
  for (let i = 1; i < geom.length; i++) {
    cumMiles.push(cumMiles[i - 1] + haversineMiles(geom[i - 1], geom[i]));
  }
  const totalGeomMiles = Math.max(0.01, cumMiles[cumMiles.length - 1] ?? 0.01);
  const scaleToRouteMiles =
    route.distance_mi > 0 ? route.distance_mi / totalGeomMiles : 1;
  return { cumMiles, totalGeomMiles, scaleToRouteMiles };
}

/**
 * Geographic forward azimuth (bearing) in degrees clockwise from true North (0..360).
 */
export function bearingDegrees(a: LatLng, b: LatLng): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const toDeg = (rad: number) => (rad * 180) / Math.PI;
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const dLng = toRad(b.lng - a.lng);
  const y = Math.sin(dLng) * Math.cos(lat2);
  const x =
    Math.cos(lat1) * Math.sin(lat2) -
    Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng);
  const brng = (toDeg(Math.atan2(y, x)) + 360) % 360;
  return Number.isFinite(brng) ? brng : 0;
}

/**
 * Interpolates exact position and heading along the route polyline for a given mile marker.
 */
export function interpolateAtMile(
  route: AnalyzedRoute,
  metrics: RouteMetrics,
  mile: number
): {
  lat: number;
  lng: number;
  headingDeg: number;
  segmentIndex: number;
  drivenPath: LatLng[];
} {
  const geom = route.geometry;
  if (geom.length === 0) {
    return { lat: 0, lng: 0, headingDeg: 0, segmentIndex: 0, drivenPath: [] };
  }
  if (geom.length === 1) {
    return {
      lat: geom[0].lat,
      lng: geom[0].lng,
      headingDeg: 0,
      segmentIndex: 0,
      drivenPath: [geom[0]],
    };
  }

  const clampedMi = Math.max(0, Math.min(route.distance_mi, mile));
  const targetGeomMi = clampedMi / metrics.scaleToRouteMiles;

  // Binary search for segment
  let lo = 0;
  let hi = metrics.cumMiles.length - 2;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (metrics.cumMiles[mid] <= targetGeomMi) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }

  const segStartMi = metrics.cumMiles[lo];
  const segEndMi = metrics.cumMiles[lo + 1];
  const segLen = Math.max(1e-6, segEndMi - segStartMi);
  const t = Math.max(0, Math.min(1, (targetGeomMi - segStartMi) / segLen));

  const a = geom[lo];
  const b = geom[lo + 1];
  const lat = a.lat + (b.lat - a.lat) * t;
  const lng = a.lng + (b.lng - a.lng) * t;
  const headingDeg = bearingDegrees(a, b);

  // Build driven trail up to current truck coordinates
  const drivenPath = geom.slice(0, lo + 1);
  drivenPath.push({ lat, lng });

  return { lat, lng, headingDeg, segmentIndex: lo, drivenPath };
}

/**
 * Finds the nearest checkpoint at or just around a given mile marker.
 */
export function getCheckpointAtMile(
  route: AnalyzedRoute,
  mile: number
): Checkpoint | null {
  const cps = route.checkpoints;
  if (cps.length === 0) return null;
  let best = cps[0];
  let bestDiff = Math.abs(cps[0].mile - mile);
  for (let i = 1; i < cps.length; i++) {
    const d = Math.abs(cps[i].mile - mile);
    if (d < bestDiff) {
      bestDiff = d;
      best = cps[i];
    }
  }
  return best;
}

/**
 * Snaps arbitrary real GPS coordinates onto the nearest route mile marker.
 */
export function snapGpsToMile(
  route: AnalyzedRoute,
  metrics: RouteMetrics,
  pos: LatLng
): { mile: number; distOffRouteMi: number } {
  const geom = route.geometry;
  let bestDist = Infinity;
  let bestIdx = 0;
  for (let i = 0; i < geom.length; i++) {
    const d = haversineMiles(pos, geom[i]);
    if (d < bestDist) {
      bestDist = d;
      bestIdx = i;
    }
  }
  const mile = metrics.cumMiles[bestIdx] * metrics.scaleToRouteMiles;
  return {
    mile: Math.max(0, Math.min(route.distance_mi, mile)),
    distOffRouteMi: bestDist,
  };
}

/**
 * Computes realistic truck cruise speed (mph) given current weather risk and nearby real incidents.
 */
export function computeDynamicTruckSpeed(
  baseCruiseMph: number,
  currentCp: Checkpoint | null,
  incidents: RoadIncident[],
  currentMile: number
): { speedMph: number; reason: string | null } {
  let speed = baseCruiseMph;
  let reason: string | null = null;

  // Weather risk adjustment
  if (currentCp) {
    if (currentCp.level === 'no_travel') {
      speed = Math.min(speed, 18);
      reason = `Severe ${currentCp.dominant} hazard`;
    } else if (currentCp.level === 'severe') {
      speed = Math.min(speed, 35);
      reason = `Severe ${currentCp.dominant} slowdown`;
    } else if (currentCp.level === 'high') {
      speed = Math.min(speed, 48);
      reason = `High ${currentCp.dominant} caution`;
    } else if (currentCp.level === 'moderate') {
      speed = Math.min(speed, 58);
    }
  }

  // Real road incident proximity adjustment (within 10 miles ahead or 4 miles behind)
  for (const inc of incidents) {
    if (inc.mile === null || inc.type === 'rest_area' || inc.type === 'weather') continue;
    const delta = inc.mile - currentMile;
    if (delta >= -4 && delta <= 10) {
      if (inc.type === 'closure') {
        speed = Math.min(speed, 15);
        reason = 'Approaching closure / detour';
      } else if (inc.type === 'accident') {
        speed = Math.min(speed, 22);
        reason = 'Slowing for accident ahead';
      } else if (inc.type === 'traffic_jam') {
        speed = Math.min(speed, 28);
        reason = 'Live traffic congestion';
      } else if (inc.type === 'construction') {
        speed = Math.min(speed, 42);
        reason = 'Work zone speed limit';
      }
    }
  }

  return { speedMph: Math.max(12, Math.round(speed)), reason };
}

/**
 * Returns the nearest actionable upcoming incident ahead of the truck.
 */
export function getNextUpcomingIncident(
  incidents: RoadIncident[],
  currentMile: number
): { incident: RoadIncident; distanceAheadMi: number } | null {
  let best: { incident: RoadIncident; distanceAheadMi: number } | null = null;
  for (const inc of incidents) {
    if (inc.mile === null || inc.type === 'rest_area') continue;
    const ahead = inc.mile - currentMile;
    if (ahead >= -1.5 && ahead <= 120) {
      if (!best || ahead < best.distanceAheadMi) {
        best = { incident: inc, distanceAheadMi: Math.max(0, ahead) };
      }
    }
  }
  return best;
}
