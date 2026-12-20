export type RiskLevel =
  | 'low'
  | 'moderate'
  | 'high'
  | 'severe'
  | 'no_travel'
  | 'unknown';

export type DominantFactor = 'wind' | 'rain' | 'snow' | 'none' | 'unknown';

export type CheckpointInterval = 10 | 25 | 50;

export type HeatmapLayerMode = 'overall' | 'wind' | 'rain' | 'snow';

export interface LatLng {
  lat: number;
  lng: number;
}

export interface PlaceSuggestion {
  label: string;
  lat: number;
  lng: number;
  placeId?: string;
}

export interface Checkpoint {
  index: number;
  lat: number;
  lng: number;
  mile: number;
  segment_miles: number;
  eta_utc: string;
  eta_local: string;
  tz_label: string;
  wind_mph: number | null;
  wind_gusts_mph: number | null;
  rain_in_hr: number | null;
  snow_in_hr: number | null;
  level: RiskLevel;
  score: number | null;
  dominant: DominantFactor;
  reason: string;
  forecast_unavailable?: boolean;
}

export interface MilesByLevel {
  low: number;
  moderate: number;
  high: number;
  severe: number;
  no_travel: number;
  unknown: number;
}

export interface RouteRawInput {
  id: string;
  label: string;
  distance_mi: number;
  duration_min: number;
  static_duration_min?: number;
  traffic_delay_min?: number;
  elevation_m?: number[];
  geometry: LatLng[];
}

export interface AnalyzedRoute {
  id: string;
  label: string;
  distance_mi: number;
  duration_min: number;
  static_duration_min?: number;
  traffic_delay_min?: number;
  arrival_utc: string;
  arrival_local: string;
  arrival_tz: string;
  geometry: LatLng[];
  miles_by_level: MilesByLevel;
  checkpoints_by_level: Record<RiskLevel, number>;
  avg_risk: number | null;
  worst_level: RiskLevel;
  has_no_travel: boolean;
  checkpoints: Checkpoint[];
  rank: number;
  recommended: boolean;
  fastest: boolean;
  explanation: string;
  time_delta_min: number;
}

export interface AnalyzeResponse {
  origin: PlaceSuggestion;
  destination: PlaceSuggestion;
  departure_utc: string;
  load_lb: number;
  interval_mi: CheckpointInterval;
  routes: AnalyzedRoute[];
  recommended_route_id: string | null;
  fastest_route_id: string | null;
  all_no_travel: boolean;
  warnings: string[];
  data_source: 'google_routes' | 'osrm' | 'fallback';
}

export interface HeatmapPoint {
  lat: number;
  lng: number;
  // Length 49 arrays: index 0..48 hours from departure
  wind_mph: (number | null)[];
  rain_in_hr: (number | null)[];
  snow_in_hr: (number | null)[];
  level: RiskLevel[];
  score: (number | null)[];
}

export interface HeatmapResponse {
  departure_utc: string;
  hours: number;
  timestamps_utc: string[];
  points: HeatmapPoint[];
  warnings: string[];
}

export type IncidentType =
  | 'accident'
  | 'construction'
  | 'traffic_jam'
  | 'closure'
  | 'weather'
  | 'rest_area';

export type IncidentSeverity = 'low' | 'moderate' | 'high';

export interface RoadIncident {
  id: string;
  type: IncidentType;
  severity: IncidentSeverity;
  title: string;
  description: string;
  highway?: string;
  lat: number | null;
  lng: number | null;
  mile: number | null;
  source: 'osm' | 'web_search' | 'weather' | 'google_traffic';
  source_title?: string;
  source_url?: string;
  updated_at: string;
}

export interface IncidentsResponse {
  route_id: string;
  incidents: RoadIncident[];
  corridor_summary: string | null;
  sources: Array<{ title?: string; url: string }>;
  fetched_at: string;
  warnings: string[];
}

export const INCIDENT_COLORS: Record<IncidentType, string> = {
  accident: '#B91C1C',
  construction: '#D97706',
  traffic_jam: '#C84B45',
  closure: '#6E1D2A',
  weather: '#12304F',
  rest_area: '#4C9A7A',
};

export const INCIDENT_LABELS: Record<IncidentType, string> = {
  accident: 'Accident',
  construction: 'Construction',
  traffic_jam: 'Traffic Jam',
  closure: 'Road Closure',
  weather: 'Weather Hazard',
  rest_area: 'Rest / Fuel',
};

export const RISK_COLORS: Record<RiskLevel, string> = {
  low: '#4C9A7A',
  moderate: '#D9B44A',
  high: '#E0873A',
  severe: '#C84B45',
  no_travel: '#6E1D2A',
  unknown: '#94A3B8',
};

export const RISK_LABELS: Record<RiskLevel, string> = {
  low: 'Low',
  moderate: 'Moderate',
  high: 'High',
  severe: 'Severe',
  no_travel: 'No Travel',
  unknown: 'Unknown',
};

export const RISK_SHORT_LABELS: Record<RiskLevel, string> = {
  low: 'Low',
  moderate: 'Mod',
  high: 'High',
  severe: 'Sev',
  no_travel: 'No Travel',
  unknown: 'N/A',
};

export const RISK_ORDER: RiskLevel[] = [
  'low',
  'moderate',
  'high',
  'severe',
  'no_travel',
  'unknown',
];

export const RISK_SCORES: Record<Exclude<RiskLevel, 'unknown'>, number> = {
  low: 0,
  moderate: 1,
  high: 2,
  severe: 3,
  no_travel: 4,
};

export const CORRIDOR_PRESETS: Array<{
  label: string;
  origin: PlaceSuggestion;
  destination: PlaceSuggestion;
  load_lb: number;
}> = [
  {
    label: 'Denver → Chicago',
    origin: { label: 'Denver, CO, USA', lat: 39.7392, lng: -104.9903 },
    destination: { label: 'Chicago, IL, USA', lat: 41.8781, lng: -87.6298 },
    load_lb: 38000,
  },
  {
    label: 'Rotterdam → Milan',
    origin: { label: 'Rotterdam, Netherlands', lat: 51.9244, lng: 4.4777 },
    destination: { label: 'Milan, Italy', lat: 45.4642, lng: 9.19 },
    load_lb: 40000,
  },
  {
    label: 'Tokyo → Osaka',
    origin: { label: 'Tokyo, Japan', lat: 35.6762, lng: 139.6503 },
    destination: { label: 'Osaka, Japan', lat: 34.6937, lng: 135.5023 },
    load_lb: 32000,
  },
  {
    label: 'Sydney → Melbourne',
    origin: { label: 'Sydney, Australia', lat: -33.8688, lng: 151.2093 },
    destination: { label: 'Melbourne, Australia', lat: -37.8136, lng: 144.9631 },
    load_lb: 36000,
  },
];
