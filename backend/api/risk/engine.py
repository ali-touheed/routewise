"""Pure, deterministic weather risk classification engine.

Thresholds & boundary convention (lower bound inclusive, upper bound exclusive,
except No Travel which matches explicit operators):
- Wind (mph): Low <25, Moderate 25-34, High 35-44, Severe 45-54, No Travel >=55
- Rain (in/hr): Low <0.10, Moderate 0.10-0.25, High 0.25-0.50, Severe 0.50-1.00, No Travel >1.00
- Snow (in/hr): Low <0.5, Moderate 0.5-1.0, High 1.0-2.0, Severe 2.0-3.0, No Travel >3.0

Load rules (wind only; rain and snow are not load-adjusted):
1. Wind >= 55 mph -> No Travel for any load
2. Wind 45-54 mph with load > 30,000 lb -> No Travel (else Severe)
3. Wind 35-44 mph with load > 40,000 lb -> Severe (else High)
"""
from dataclasses import dataclass
import math
from typing import Optional

LEVEL_SCORE = {
    "low": 0,
    "moderate": 1,
    "high": 2,
    "severe": 3,
    "no_travel": 4,
}

SCORE_LEVEL = ["low", "moderate", "high", "severe", "no_travel"]


def score_for_level(level: str) -> int:
    return LEVEL_SCORE[level]


def level_from_score(score: float) -> str:
    idx = max(0, min(4, round(score)))
    return SCORE_LEVEL[idx]


def mm_per_hr_to_in_per_hr(mm: Optional[float]) -> Optional[float]:
    if mm is None or (isinstance(mm, float) and math.isnan(mm)):
        return None
    return round(max(0.0, float(mm)) / 25.4, 3)


def cm_per_hr_to_in_per_hr(cm: Optional[float]) -> Optional[float]:
    if cm is None or (isinstance(cm, float) and math.isnan(cm)):
        return None
    return round(max(0.0, float(cm)) / 2.54, 3)


def classify_base_wind(wind_mph: float) -> str:
    if wind_mph >= 55:
        return "no_travel"
    if wind_mph >= 45:
        return "severe"
    if wind_mph >= 35:
        return "high"
    if wind_mph >= 25:
        return "moderate"
    return "low"


def classify_wind_with_load(wind_mph: float, load_lb: float) -> tuple[str, str]:
    if wind_mph >= 55:
        return "no_travel", "Load rule 1: wind >= 55 mph"
    if wind_mph >= 45:
        if load_lb > 30000:
            return "no_travel", "Load rule 2: wind 45-54 mph with load > 30,000 lb"
        return "severe", "Wind 45-54 mph (load not above 30,000 lb)"
    if wind_mph >= 35:
        if load_lb > 40000:
            return "severe", "Load rule 3: wind 35-44 mph with load > 40,000 lb"
        return "high", "Wind 35-44 mph (load not above 40,000 lb)"
    if wind_mph >= 25:
        return "moderate", "Wind 25-34 mph"
    return "low", "Wind below 25 mph"


def classify_rain(rain_in_hr: float) -> tuple[str, str]:
    if rain_in_hr > 1.0:
        return "no_travel", "Rain above 1.00 in/hr"
    if rain_in_hr >= 0.5:
        return "severe", "Rain 0.50-1.00 in/hr"
    if rain_in_hr >= 0.25:
        return "high", "Rain 0.25-0.49 in/hr"
    if rain_in_hr >= 0.1:
        return "moderate", "Rain 0.10-0.24 in/hr"
    return "low", "Rain below 0.10 in/hr"


def classify_snow(snow_in_hr: float) -> tuple[str, str]:
    if snow_in_hr > 3.0:
        return "no_travel", "Snow above 3.0 in/hr"
    if snow_in_hr >= 2.0:
        return "severe", "Snow 2.0-3.0 in/hr"
    if snow_in_hr >= 1.0:
        return "high", "Snow 1.0-1.9 in/hr"
    if snow_in_hr >= 0.5:
        return "moderate", "Snow 0.5-0.9 in/hr"
    return "low", "Snow below 0.5 in/hr"


@dataclass(frozen=True)
class CheckpointRiskResult:
    level: str
    score: Optional[int]
    dominant: str
    reason: str


def classify_checkpoint(
    wind_mph: Optional[float],
    rain_in_hr: Optional[float],
    snow_in_hr: Optional[float],
    load_lb: float,
) -> CheckpointRiskResult:
    """Evaluate wind (load-adjusted), rain, and snow; return the highest risk."""
    for val in (wind_mph, rain_in_hr, snow_in_hr):
        if val is None or (isinstance(val, float) and math.isnan(val)):
            return CheckpointRiskResult(
                level="unknown",
                score=None,
                dominant="unknown",
                reason="Weather data unavailable",
            )

    safe_wind = max(0.0, float(wind_mph))
    safe_rain = max(0.0, float(rain_in_hr))
    safe_snow = max(0.0, float(snow_in_hr))

    wind_level, wind_reason = classify_wind_with_load(safe_wind, load_lb)
    rain_level, rain_reason = classify_rain(safe_rain)
    snow_level, snow_reason = classify_snow(safe_snow)

    candidates = [
        (LEVEL_SCORE[wind_level], safe_wind / 55.0, "wind", wind_level, wind_reason),
        (LEVEL_SCORE[rain_level], safe_rain / 1.0, "rain", rain_level, rain_reason),
        (LEVEL_SCORE[snow_level], safe_snow / 3.0, "snow", snow_level, snow_reason),
    ]
    candidates.sort(key=lambda c: (c[0], c[1]), reverse=True)

    top_score, top_ratio, top_factor, top_level, top_reason = candidates[0]
    if top_score == 0:
        return CheckpointRiskResult(
            level="low",
            score=0,
            dominant=top_factor if top_ratio > 0 else "none",
            reason="All below Moderate thresholds",
        )

    return CheckpointRiskResult(
        level=top_level,
        score=top_score,
        dominant=top_factor,
        reason=top_reason,
    )
