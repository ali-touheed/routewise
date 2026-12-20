import type { DominantFactor, RiskLevel } from '../types.js';

export type KnownRiskLevel = Exclude<RiskLevel, 'unknown'>;

const LEVEL_SCORE: Record<KnownRiskLevel, number> = {
  low: 0,
  moderate: 1,
  high: 2,
  severe: 3,
  no_travel: 4,
};

const SCORE_LEVEL: KnownRiskLevel[] = [
  'low',
  'moderate',
  'high',
  'severe',
  'no_travel',
];

export function scoreForLevel(level: KnownRiskLevel): number {
  return LEVEL_SCORE[level];
}

export function levelFromScore(score: number): KnownRiskLevel {
  return SCORE_LEVEL[Math.max(0, Math.min(4, Math.round(score)))];
}

/**
 * Base wind thresholds (mph):
 * - Low: < 25
 * - Moderate: 25 <= w < 35
 * - High: 35 <= w < 45
 * - Severe: 45 <= w < 55
 * - No Travel: >= 55
 */
export function classifyBaseWind(windMph: number): KnownRiskLevel {
  if (windMph >= 55) return 'no_travel';
  if (windMph >= 45) return 'severe';
  if (windMph >= 35) return 'high';
  if (windMph >= 25) return 'moderate';
  return 'low';
}

/**
 * Wind-only load rules applied after the base wind classification:
 * 1. Wind >= 55 mph is No Travel for any load.
 * 2. Wind 45 <= w < 55 mph with load > 30,000 lb becomes No Travel (otherwise Severe).
 * 3. Wind 35 <= w < 45 mph with load > 40,000 lb becomes Severe (otherwise High).
 */
export function classifyWindWithLoad(
  windMph: number,
  loadLb: number
): { level: KnownRiskLevel; reason: string } {
  if (windMph >= 55) {
    return { level: 'no_travel', reason: 'Load rule 1: wind >= 55 mph' };
  }
  if (windMph >= 45) {
    if (loadLb > 30000) {
      return {
        level: 'no_travel',
        reason: 'Load rule 2: wind 45-54 mph with load > 30,000 lb',
      };
    }
    return {
      level: 'severe',
      reason: 'Wind 45-54 mph (load not above 30,000 lb)',
    };
  }
  if (windMph >= 35) {
    if (loadLb > 40000) {
      return {
        level: 'severe',
        reason: 'Load rule 3: wind 35-44 mph with load > 40,000 lb',
      };
    }
    return {
      level: 'high',
      reason: 'Wind 35-44 mph (load not above 40,000 lb)',
    };
  }
  if (windMph >= 25) {
    return { level: 'moderate', reason: 'Wind 25-34 mph' };
  }
  return { level: 'low', reason: 'Wind below 25 mph' };
}

/**
 * Rain thresholds (in/hr):
 * - Low: < 0.10
 * - Moderate: 0.10 <= r < 0.25
 * - High: 0.25 <= r < 0.50
 * - Severe: 0.50 <= r <= 1.00
 * - No Travel: > 1.00
 * Note: rain is NOT load-adjusted per PRD.
 */
export function classifyRain(rainInHr: number): {
  level: KnownRiskLevel;
  reason: string;
} {
  if (rainInHr > 1.0) {
    return { level: 'no_travel', reason: 'Rain above 1.00 in/hr' };
  }
  if (rainInHr >= 0.5) {
    return { level: 'severe', reason: 'Rain 0.50-1.00 in/hr' };
  }
  if (rainInHr >= 0.25) {
    return { level: 'high', reason: 'Rain 0.25-0.49 in/hr' };
  }
  if (rainInHr >= 0.1) {
    return { level: 'moderate', reason: 'Rain 0.10-0.24 in/hr' };
  }
  return { level: 'low', reason: 'Rain below 0.10 in/hr' };
}

/**
 * Snow thresholds (in/hr):
 * - Low: < 0.5
 * - Moderate: 0.5 <= s < 1.0
 * - High: 1.0 <= s < 2.0
 * - Severe: 2.0 <= s <= 3.0
 * - No Travel: > 3.0
 * Note: snow is NOT load-adjusted per PRD.
 */
export function classifySnow(snowInHr: number): {
  level: KnownRiskLevel;
  reason: string;
} {
  if (snowInHr > 3.0) {
    return { level: 'no_travel', reason: 'Snow above 3.0 in/hr' };
  }
  if (snowInHr >= 2.0) {
    return { level: 'severe', reason: 'Snow 2.0-3.0 in/hr' };
  }
  if (snowInHr >= 1.0) {
    return { level: 'high', reason: 'Snow 1.0-1.9 in/hr' };
  }
  if (snowInHr >= 0.5) {
    return { level: 'moderate', reason: 'Snow 0.5-0.9 in/hr' };
  }
  return { level: 'low', reason: 'Snow below 0.5 in/hr' };
}

export interface CheckpointRiskResult {
  level: RiskLevel;
  score: number | null;
  dominant: DominantFactor;
  reason: string;
}

/**
 * Pure, deterministic checkpoint classifier.
 * Evaluates wind (with load rules), rain, and snow separately, then picks the
 * highest severity level. Returns "unknown" when weather data is missing.
 */
export function classifyCheckpoint(
  windMph: number | null | undefined,
  rainInHr: number | null | undefined,
  snowInHr: number | null | undefined,
  loadLb: number
): CheckpointRiskResult {
  if (
    windMph === null ||
    windMph === undefined ||
    Number.isNaN(windMph) ||
    rainInHr === null ||
    rainInHr === undefined ||
    Number.isNaN(rainInHr) ||
    snowInHr === null ||
    snowInHr === undefined ||
    Number.isNaN(snowInHr)
  ) {
    return {
      level: 'unknown',
      score: null,
      dominant: 'unknown',
      reason: 'Weather data unavailable',
    };
  }

  const safeWind = Math.max(0, windMph);
  const safeRain = Math.max(0, rainInHr);
  const safeSnow = Math.max(0, snowInHr);

  const wind = classifyWindWithLoad(safeWind, loadLb);
  const rain = classifyRain(safeRain);
  const snow = classifySnow(safeSnow);

  const candidates: Array<{
    factor: 'wind' | 'rain' | 'snow';
    level: KnownRiskLevel;
    score: number;
    reason: string;
    ratio: number;
  }> = [
    {
      factor: 'wind',
      level: wind.level,
      score: LEVEL_SCORE[wind.level],
      reason: wind.reason,
      ratio: safeWind / 55,
    },
    {
      factor: 'rain',
      level: rain.level,
      score: LEVEL_SCORE[rain.level],
      reason: rain.reason,
      ratio: safeRain / 1.0,
    },
    {
      factor: 'snow',
      level: snow.level,
      score: LEVEL_SCORE[snow.level],
      reason: snow.reason,
      ratio: safeSnow / 3.0,
    },
  ];

  // Pick highest score; on ties, pick the one closest to its No Travel threshold
  candidates.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return b.ratio - a.ratio;
  });

  const top = candidates[0];
  if (top.score === 0) {
    return {
      level: 'low',
      score: 0,
      dominant: top.ratio > 0 ? top.factor : 'none',
      reason: 'All below Moderate thresholds',
    };
  }

  return {
    level: top.level,
    score: top.score,
    dominant: top.factor,
    reason: top.reason,
  };
}

/**
 * Unit conversion helpers from Open-Meteo metrics to PRD US units.
 * - Wind is requested directly in mph (`wind_speed_unit=mph`).
 * - Rain arrives in mm/hr -> in/hr = mm / 25.4
 * - Snowfall arrives in cm/hr (depth) -> in/hr = cm / 2.54
 */
export function mmPerHrToInPerHr(mm: number | null | undefined): number | null {
  if (mm === null || mm === undefined || Number.isNaN(mm)) return null;
  return Number((Math.max(0, mm) / 25.4).toFixed(3));
}

export function cmPerHrToInPerHr(cm: number | null | undefined): number | null {
  if (cm === null || cm === undefined || Number.isNaN(cm)) return null;
  return Number((Math.max(0, cm) / 2.54).toFixed(3));
}
