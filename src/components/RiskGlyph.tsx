import React from 'react';
import { RISK_COLORS, type RiskLevel } from '../types';

interface RiskGlyphProps {
  level: RiskLevel;
  size?: number;
  className?: string;
}

/**
 * Accessible shape marker paired with risk color so color is never the sole signal:
 * - low: filled circle
 * - moderate: filled diamond
 * - high: upward triangle
 * - severe: filled square
 * - no_travel: diagonal-hatched burgundy octagon/box with white X
 * - unknown: hollow dashed circle
 */
export const RiskGlyph: React.FC<RiskGlyphProps> = ({
  level,
  size = 12,
  className = '',
}) => {
  const color = RISK_COLORS[level];

  if (level === 'low') {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 12 12"
        className={`shrink-0 ${className}`}
        aria-hidden="true"
      >
        <circle cx="6" cy="6" r="4.5" fill={color} />
      </svg>
    );
  }

  if (level === 'moderate') {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 12 12"
        className={`shrink-0 ${className}`}
        aria-hidden="true"
      >
        <polygon points="6,1 11,6 6,11 1,6" fill={color} />
      </svg>
    );
  }

  if (level === 'high') {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 12 12"
        className={`shrink-0 ${className}`}
        aria-hidden="true"
      >
        <polygon points="6,1.2 11.2,10.5 0.8,10.5" fill={color} />
      </svg>
    );
  }

  if (level === 'severe') {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 12 12"
        className={`shrink-0 ${className}`}
        aria-hidden="true"
      >
        <rect x="1.5" y="1.5" width="9" height="9" rx="1.5" fill={color} />
      </svg>
    );
  }

  if (level === 'no_travel') {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 12 12"
        className={`shrink-0 ${className}`}
        aria-hidden="true"
      >
        <defs>
          <pattern
            id="nt-hatch-glyph"
            width="4"
            height="4"
            patternUnits="userSpaceOnUse"
            patternTransform="rotate(45)"
          >
            <rect width="4" height="4" fill={color} />
            <line
              x1="0"
              y1="0"
              x2="0"
              y2="4"
              stroke="rgba(255,255,255,0.45)"
              strokeWidth="1.2"
            />
          </pattern>
        </defs>
        <polygon
          points="3.6,0.8 8.4,0.8 11.2,3.6 11.2,8.4 8.4,11.2 3.6,11.2 0.8,8.4 0.8,3.6"
          fill="url(#nt-hatch-glyph)"
        />
        <path
          d="M4.2 4.2L7.8 7.8M7.8 4.2L4.2 7.8"
          stroke="#FFFFFF"
          strokeWidth="1.2"
          strokeLinecap="round"
        />
      </svg>
    );
  }

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 12 12"
      className={`shrink-0 ${className}`}
      aria-hidden="true"
    >
      <circle
        cx="6"
        cy="6"
        r="4.2"
        fill="none"
        stroke={color}
        strokeWidth="1.5"
        strokeDasharray="2 1.8"
      />
    </svg>
  );
};
