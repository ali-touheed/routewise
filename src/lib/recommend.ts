import type {
  AnalyzedRoute,
  Checkpoint,
  LatLng,
  MilesByLevel,
  RiskLevel,
} from '../types.js';
import { formatLocalEtaForLng } from './sampling.js';

export interface UnrankedRouteInput {
  id: string;
  label: string;
  distance_mi: number;
  duration_min: number;
  static_duration_min?: number;
  traffic_delay_min?: number;
  arrival_utc: string;
  geometry: LatLng[];
  checkpoints: Checkpoint[];
}

const SEVERITY_ORDER: RiskLevel[] = [
  'unknown',
  'low',
  'moderate',
  'high',
  'severe',
  'no_travel',
];

const MILE_TOLERANCE = 0.5;
const AVG_RISK_TOLERANCE = 0.01;

export function computeRouteStats(input: UnrankedRouteInput) {
  const miles_by_level: MilesByLevel = {
    low: 0,
    moderate: 0,
    high: 0,
    severe: 0,
    no_travel: 0,
    unknown: 0,
  };

  const checkpoints_by_level: Record<RiskLevel, number> = {
    low: 0,
    moderate: 0,
    high: 0,
    severe: 0,
    no_travel: 0,
    unknown: 0,
  };

  let weightedScoreSum = 0;
  let knownMilesSum = 0;
  let worstRank = 0;
  let worst_level: RiskLevel = 'low';

  for (const cp of input.checkpoints) {
    miles_by_level[cp.level] += cp.segment_miles;
    checkpoints_by_level[cp.level] += 1;

    if (cp.level !== 'unknown' && cp.score !== null) {
      weightedScoreSum += cp.segment_miles * cp.score;
      knownMilesSum += cp.segment_miles;
    }

    const r = SEVERITY_ORDER.indexOf(cp.level);
    if (r > worstRank) {
      worstRank = r;
      worst_level = cp.level;
    }
  }

  // Round mileage nicely to 1 decimal
  (Object.keys(miles_by_level) as Array<keyof MilesByLevel>).forEach((k) => {
    miles_by_level[k] = Number(miles_by_level[k].toFixed(1));
  });

  const avg_risk =
    knownMilesSum > 0
      ? Number((weightedScoreSum / knownMilesSum).toFixed(2))
      : null;

  const has_no_travel = checkpoints_by_level.no_travel > 0;
  const endPt = input.geometry[input.geometry.length - 1] ?? {
    lat: 41.8781,
    lng: -87.6298,
  };
  const { eta_local: arrival_local, tz_label: arrival_tz } =
    formatLocalEtaForLng(input.arrival_utc, endPt.lng);

  return {
    miles_by_level,
    checkpoints_by_level,
    avg_risk,
    worst_level,
    has_no_travel,
    arrival_local,
    arrival_tz,
  };
}

function compareWithTolerance(a: number, b: number, tol: number): number {
  if (Math.abs(a - b) <= tol) return 0;
  return a < b ? -1 : 1;
}

/**
 * Lexicographic route ranking per PRD section 5:
 * 0. Any route with >= 1 No Travel checkpoint is non-viable and ranked below all viable routes.
 *    Among all-No-Travel routes, fewer No Travel miles wins first.
 * 1. Fewest Severe miles (0.5 mi tolerance)
 * 2. Fewest High miles (0.5 mi tolerance)
 * 3. Lowest weighted average risk score (0.01 tolerance)
 * 4. Shortest travel time (minutes)
 */
export function rankAndRecommendRoutes(inputs: UnrankedRouteInput[]): {
  routes: AnalyzedRoute[];
  recommended_route_id: string | null;
  fastest_route_id: string | null;
  all_no_travel: boolean;
} {
  if (inputs.length === 0) {
    return {
      routes: [],
      recommended_route_id: null,
      fastest_route_id: null,
      all_no_travel: false,
    };
  }

  const enriched = inputs.map((r) => ({
    ...r,
    ...computeRouteStats(r),
  }));

  const fastest = enriched.reduce((best, curr) =>
    curr.duration_min < best.duration_min ? curr : best
  );

  const sorted = [...enriched].sort((a, b) => {
    // No Travel demotion
    if (a.has_no_travel !== b.has_no_travel) {
      return a.has_no_travel ? 1 : -1;
    }
    if (a.has_no_travel && b.has_no_travel) {
      const ntCmp = compareWithTolerance(
        a.miles_by_level.no_travel,
        b.miles_by_level.no_travel,
        MILE_TOLERANCE
      );
      if (ntCmp !== 0) return ntCmp;
    }

    // 1. Fewest Severe miles
    const sevCmp = compareWithTolerance(
      a.miles_by_level.severe,
      b.miles_by_level.severe,
      MILE_TOLERANCE
    );
    if (sevCmp !== 0) return sevCmp;

    // 2. Fewest High miles
    const highCmp = compareWithTolerance(
      a.miles_by_level.high,
      b.miles_by_level.high,
      MILE_TOLERANCE
    );
    if (highCmp !== 0) return highCmp;

    // 3. Lowest average risk score (unknown treated as worst among null/value)
    const aRisk = a.avg_risk ?? 99;
    const bRisk = b.avg_risk ?? 99;
    const riskCmp = compareWithTolerance(aRisk, bRisk, AVG_RISK_TOLERANCE);
    if (riskCmp !== 0) return riskCmp;

    // 4. Shortest travel time
    return a.duration_min - b.duration_min;
  });

  const all_no_travel = sorted.every((r) => r.has_no_travel);
  const winner = sorted[0];
  const runnerUp = sorted[1];

  const finalRoutes: AnalyzedRoute[] = sorted.map((r, idx) => {
    const timeDelta = Math.round(r.duration_min - fastest.duration_min);
    const isRecommended = idx === 0;
    const isFastest = r.id === fastest.id;

    let explanation = '';
    if (all_no_travel && isRecommended) {
      explanation = `Least-exposed option with ${Math.round(r.miles_by_level.no_travel)} No Travel miles. Consider delaying departure.`;
    } else if (r.has_no_travel) {
      explanation = `${Math.round(r.miles_by_level.no_travel)} No Travel miles detected along this corridor.`;
    } else if (isRecommended) {
      const sevText = `${Math.round(r.miles_by_level.severe)} Severe miles`;
      const highText = `${Math.round(r.miles_by_level.high)} High miles`;
      let vsText = '';
      if (runnerUp) {
        if (runnerUp.has_no_travel) {
          vsText = `, avoiding ${Math.round(runnerUp.miles_by_level.no_travel)} No Travel mi on ${runnerUp.label}.`;
        } else if (runnerUp.miles_by_level.severe > r.miles_by_level.severe + MILE_TOLERANCE) {
          vsText = `, vs. ${Math.round(runnerUp.miles_by_level.severe)} Severe on ${runnerUp.label}.`;
        } else if (runnerUp.miles_by_level.high > r.miles_by_level.high + MILE_TOLERANCE) {
          vsText = `, vs. ${Math.round(runnerUp.miles_by_level.high)} High on ${runnerUp.label}.`;
        } else {
          vsText = '.';
        }
      } else {
        vsText = '.';
      }
      const timeText =
        timeDelta === 0
          ? ' Also the fastest route.'
          : ` Only ${timeDelta} min slower than the fastest.`;
      explanation = `${sevText}, ${highText}${vsText}${timeText}`;
    } else {
      const parts: string[] = [];
      if (r.miles_by_level.severe > winner.miles_by_level.severe + MILE_TOLERANCE) {
        parts.push(
          `${Math.round(r.miles_by_level.severe - winner.miles_by_level.severe)} more Severe mi`
        );
      } else if (r.miles_by_level.high > winner.miles_by_level.high + MILE_TOLERANCE) {
        parts.push(
          `${Math.round(r.miles_by_level.high - winner.miles_by_level.high)} more High mi`
        );
      } else if ((r.avg_risk ?? 0) > (winner.avg_risk ?? 0) + AVG_RISK_TOLERANCE) {
        parts.push(
          `higher avg risk (${(r.avg_risk ?? 0).toFixed(2)} vs ${(winner.avg_risk ?? 0).toFixed(2)})`
        );
      } else {
        parts.push(`${timeDelta > 0 ? timeDelta + ' min slower' : 'higher overall exposure'}`);
      }
      explanation = `Ranked #${idx + 1}: ${parts.join(', ')} than ${winner.label}.`;
    }

    return {
      id: r.id,
      label: r.label,
      distance_mi: Number(r.distance_mi.toFixed(1)),
      duration_min: Math.round(r.duration_min),
      arrival_utc: r.arrival_utc,
      arrival_local: r.arrival_local,
      arrival_tz: r.arrival_tz,
      geometry: r.geometry,
      miles_by_level: r.miles_by_level,
      checkpoints_by_level: r.checkpoints_by_level,
      avg_risk: r.avg_risk,
      worst_level: r.worst_level,
      has_no_travel: r.has_no_travel,
      checkpoints: r.checkpoints,
      rank: idx + 1,
      recommended: isRecommended,
      fastest: isFastest,
      explanation,
      time_delta_min: timeDelta,
    };
  });

  return {
    routes: finalRoutes,
    recommended_route_id: winner.id,
    fastest_route_id: fastest.id,
    all_no_travel,
  };
}
