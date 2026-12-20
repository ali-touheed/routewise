import assert from 'node:assert/strict';
import {
  classifyCheckpoint,
  classifyRain,
  classifySnow,
  classifyWindWithLoad,
  cmPerHrToInPerHr,
  mmPerHrToInPerHr,
} from './riskEngine.js';
import { rankAndRecommendRoutes } from './recommend.js';
import { sampleCheckpoints } from './sampling.js';

// --- 1. Worked examples table from PRD pages 6-7 ---
const workedCases: Array<{
  wind: number;
  rain: number;
  snow: number;
  load: number;
  expected: string;
  desc: string;
}> = [
  { wind: 20, rain: 0.05, snow: 0.0, load: 45000, expected: 'low', desc: 'All below Moderate' },
  { wind: 30, rain: 0.0, snow: 0.0, load: 20000, expected: 'moderate', desc: 'Wind 25-34' },
  { wind: 38, rain: 0.0, snow: 0.0, load: 35000, expected: 'high', desc: 'Wind 35-44 load <= 40k' },
  { wind: 38, rain: 0.0, snow: 0.0, load: 42000, expected: 'severe', desc: 'Load rule 3' },
  { wind: 50, rain: 0.0, snow: 0.0, load: 28000, expected: 'severe', desc: 'Wind 45-54 load <= 30k' },
  { wind: 50, rain: 0.0, snow: 0.0, load: 32000, expected: 'no_travel', desc: 'Load rule 2' },
  { wind: 55, rain: 0.0, snow: 0.0, load: 5000, expected: 'no_travel', desc: 'Load rule 1' },
  { wind: 10, rain: 0.6, snow: 0.0, load: 10000, expected: 'severe', desc: 'Rain 0.50-1.00' },
  { wind: 10, rain: 0.2, snow: 2.5, load: 10000, expected: 'severe', desc: 'Snow highest factor' },
  { wind: 10, rain: 1.2, snow: 0.0, load: 10000, expected: 'no_travel', desc: 'Rain > 1.00' },
];

for (const c of workedCases) {
  const res = classifyCheckpoint(c.wind, c.rain, c.snow, c.load);
  assert.equal(res.level, c.expected, `Failed worked case: ${c.desc}`);
}

// --- 2. Boundary values ---
assert.equal(classifyWindWithLoad(24.9, 20000).level, 'low');
assert.equal(classifyWindWithLoad(25, 20000).level, 'moderate');
assert.equal(classifyWindWithLoad(34.9, 20000).level, 'moderate');
assert.equal(classifyWindWithLoad(35, 40000).level, 'high');
assert.equal(classifyWindWithLoad(35, 40001).level, 'severe');
assert.equal(classifyWindWithLoad(44.9, 40000).level, 'high');
assert.equal(classifyWindWithLoad(45, 30000).level, 'severe');
assert.equal(classifyWindWithLoad(45, 30001).level, 'no_travel');
assert.equal(classifyWindWithLoad(54.9, 10000).level, 'severe');
assert.equal(classifyWindWithLoad(55, 0).level, 'no_travel');

assert.equal(classifyRain(0.09).level, 'low');
assert.equal(classifyRain(0.1).level, 'moderate');
assert.equal(classifyRain(0.249).level, 'moderate');
assert.equal(classifyRain(0.25).level, 'high');
assert.equal(classifyRain(0.499).level, 'high');
assert.equal(classifyRain(0.5).level, 'severe');
assert.equal(classifyRain(1.0).level, 'severe');
assert.equal(classifyRain(1.01).level, 'no_travel');

assert.equal(classifySnow(0.49).level, 'low');
assert.equal(classifySnow(0.5).level, 'moderate');
assert.equal(classifySnow(0.99).level, 'moderate');
assert.equal(classifySnow(1.0).level, 'high');
assert.equal(classifySnow(1.99).level, 'high');
assert.equal(classifySnow(2.0).level, 'severe');
assert.equal(classifySnow(3.0).level, 'severe');
assert.equal(classifySnow(3.01).level, 'no_travel');

// Missing weather -> unknown
assert.equal(classifyCheckpoint(null, 0, 0, 30000).level, 'unknown');
assert.equal(classifyCheckpoint(15, undefined, 0, 30000).score, null);

// Dominant factor check
assert.equal(classifyCheckpoint(10, 0.2, 2.5, 10000).dominant, 'snow');
assert.equal(classifyCheckpoint(10, 0.6, 0.0, 10000).dominant, 'rain');
assert.equal(classifyCheckpoint(48, 0.1, 0.0, 35000).dominant, 'wind');

// Unit conversion checks
assert.equal(mmPerHrToInPerHr(25.4), 1);
assert.equal(cmPerHrToInPerHr(2.54), 1);

// --- 3. Sampling tests ---
const line = [
  { lat: 39.7392, lng: -104.9903 },
  { lat: 41.2565, lng: -95.9345 },
  { lat: 41.8781, lng: -87.6298 },
];
const pts = sampleCheckpoints(line, 100, 120, '2026-12-21T12:00:00Z', 25);
assert.equal(pts.length, 5); // 0, 25, 50, 75, 100
assert.equal(pts[0].mile, 0);
assert.equal(pts[pts.length - 1].mile, 100);
const sumSeg = pts.reduce((acc, p) => acc + p.segment_miles, 0);
assert.ok(Math.abs(sumSeg - 100) < 0.1, `Segment sum mismatch: ${sumSeg}`);
for (let i = 1; i < pts.length; i++) {
  assert.ok(
    new Date(pts[i].eta_utc).getTime() > new Date(pts[i - 1].eta_utc).getTime(),
    'ETAs must increase monotonically'
  );
}

// Short trip (< interval) returns only origin & destination
const shortPts = sampleCheckpoints(
  [line[0], line[1]],
  12,
  18,
  '2026-12-21T12:00:00Z',
  25
);
assert.equal(shortPts.length, 2);

// --- 4. Recommender lexicographic tests ---
const makeCp = (level: 'low' | 'high' | 'severe' | 'no_travel', score: number, seg: number, i: number) => ({
  index: i,
  lat: 40,
  lng: -95,
  mile: i * seg,
  segment_miles: seg,
  eta_utc: '2026-12-21T12:00:00Z',
  eta_local: 'Mon 6:00 AM CST',
  tz_label: 'CST',
  wind_mph: 20,
  wind_gusts_mph: 25,
  rain_in_hr: 0,
  snow_in_hr: 0,
  level,
  score,
  dominant: 'wind' as const,
  reason: 'test',
});

const ranked = rankAndRecommendRoutes([
  {
    id: 'fast_severe',
    label: 'Fast Severe',
    distance_mi: 100,
    duration_min: 100,
    arrival_utc: '2026-12-21T13:40:00Z',
    geometry: line,
    checkpoints: [makeCp('severe', 3, 25, 0), makeCp('low', 0, 75, 1)],
  },
  {
    id: 'slow_safe',
    label: 'Slow Safe',
    distance_mi: 110,
    duration_min: 130,
    arrival_utc: '2026-12-21T14:10:00Z',
    geometry: line,
    checkpoints: [makeCp('high', 2, 20, 0), makeCp('low', 0, 90, 1)],
  },
  {
    id: 'has_no_travel',
    label: 'No Travel Route',
    distance_mi: 90,
    duration_min: 95,
    arrival_utc: '2026-12-21T13:35:00Z',
    geometry: line,
    checkpoints: [makeCp('no_travel', 4, 10, 0), makeCp('low', 0, 80, 1)],
  },
]);

assert.equal(ranked.recommended_route_id, 'slow_safe');
assert.equal(ranked.fastest_route_id, 'has_no_travel');
assert.equal(ranked.all_no_travel, false);
assert.equal(ranked.routes[2].id, 'has_no_travel');

// All No Travel case
const allBad = rankAndRecommendRoutes([
  {
    id: 'bad_more',
    label: 'More NT',
    distance_mi: 100,
    duration_min: 100,
    arrival_utc: '2026-12-21T13:40:00Z',
    geometry: line,
    checkpoints: [makeCp('no_travel', 4, 40, 0), makeCp('low', 0, 60, 1)],
  },
  {
    id: 'bad_less',
    label: 'Less NT',
    distance_mi: 100,
    duration_min: 120,
    arrival_utc: '2026-12-21T14:00:00Z',
    geometry: line,
    checkpoints: [makeCp('no_travel', 4, 15, 0), makeCp('low', 0, 85, 1)],
  },
]);
assert.equal(allBad.all_no_travel, true);
assert.equal(allBad.recommended_route_id, 'bad_less');

console.log('ALL RISK ENGINE, SAMPLING & RECOMMENDER TESTS PASSED');
