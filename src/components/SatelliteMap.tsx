import React, { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import {
  X,
  Wind,
  CloudRain,
  Snowflake,
  Gauge,
  AlertOctagon,
  TrafficCone,
  Car,
  Ban,
  CloudLightning,
  Fuel,
  ExternalLink,
} from 'lucide-react';
import {
  INCIDENT_COLORS,
  INCIDENT_LABELS,
  RISK_COLORS,
  RISK_LABELS,
  type AnalyzedRoute,
  type Checkpoint,
  type HeatmapLayerMode,
  type HeatmapResponse,
  type IncidentType,
  type LatLng,
  type PlaceSuggestion,
  type RoadIncident,
} from '../types';
import { RiskGlyph } from './RiskGlyph';
import { DafTruck3DMarker } from './DafTruck3DMarker';
import { buildRouteMetrics } from '../lib/routeMath';

function lightenHex(hex: string, amount = 0.56): string {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return '#A8CEC0';
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  const nr = Math.round(r + (255 - r) * amount);
  const ng = Math.round(g + (255 - g) * amount);
  const nb = Math.round(b + (255 - b) * amount);
  return `#${nr.toString(16).padStart(2, '0')}${ng
    .toString(16)
    .padStart(2, '0')}${nb.toString(16).padStart(2, '0')}`;
}

function getDominantRouteColor(route: AnalyzedRoute | undefined): string {
  if (!route) return RISK_COLORS.low;
  const levels = ['low', 'moderate', 'high', 'severe', 'no_travel'] as const;
  let bestLevel: (typeof levels)[number] = 'low';
  let bestMiles = -1;
  for (const lvl of levels) {
    const miles = route.miles_by_level[lvl] ?? 0;
    if (miles > bestMiles) {
      bestMiles = miles;
      bestLevel = lvl;
    }
  }
  return RISK_COLORS[bestLevel] ?? RISK_COLORS.low;
}

export interface LiveTruckRenderState {
  lat: number;
  lng: number;
  headingDeg: number;
  drivenPath: LatLng[];
  speedMph: number;
  isMoving: boolean;
}

export type MapViewMode = 'roadmap' | 'hybrid' | 'terrain';

interface SatelliteMapProps {
  routes: AnalyzedRoute[];
  mapTypeId?: MapViewMode;
  selectedRouteId: string | null;
  hoveredRouteId: string | null;
  origin: PlaceSuggestion | null;
  destination: PlaceSuggestion | null;
  heatmap: HeatmapResponse | null;
  hourOffset: number;
  layerMode: HeatmapLayerMode;
  selectedCheckpoint: Checkpoint | null;
  onSelectCheckpoint: (cp: Checkpoint | null) => void;
  onSelectRoute: (routeId: string) => void;
  incidents?: RoadIncident[];
  showIncidents?: boolean;
  selectedIncident?: RoadIncident | null;
  onSelectIncident?: (inc: RoadIncident | null) => void;
  truckState?: LiveTruckRenderState | null;
  userGpsPos?: { lat: number; lng: number; accuracyM?: number } | null;
  autoFollowTruck?: boolean;
  onUserPan?: () => void;
  fitTrigger: number;
  leftInsetPx?: number;
  bottomInsetPx?: number;
  onMapReady?: (api: {
    zoomIn: () => void;
    zoomOut: () => void;
    fitSelected: () => void;
    panToTruck: (pos: LatLng, minZoom?: number) => void;
  }) => void;
}

const DEFAULT_CENTER: [number, number] = [40.9, -96.2];
const DEFAULT_ZOOM = 5;

function getColorForValue(
  layer: HeatmapLayerMode,
  wind: number | null,
  rain: number | null,
  snow: number | null,
  score: number | null
): { r: number; g: number; b: number; intensity: number } | null {
  if (layer === 'overall') {
    if (score === null) return null;
    if (score >= 4) return { r: 110, g: 29, b: 42, intensity: 0.92 };
    if (score >= 3) return { r: 200, g: 75, b: 69, intensity: 0.85 };
    if (score >= 2) return { r: 224, g: 135, b: 58, intensity: 0.78 };
    if (score >= 1) return { r: 217, g: 180, b: 74, intensity: 0.68 };
    return { r: 76, g: 154, b: 122, intensity: 0.45 };
  }

  if (layer === 'wind') {
    if (wind === null) return null;
    if (wind >= 55) return { r: 110, g: 29, b: 42, intensity: 0.95 };
    if (wind >= 45) return { r: 200, g: 75, b: 69, intensity: 0.85 };
    if (wind >= 35) return { r: 224, g: 135, b: 58, intensity: 0.76 };
    if (wind >= 25) return { r: 217, g: 180, b: 74, intensity: 0.64 };
    if (wind >= 12) return { r: 76, g: 154, b: 122, intensity: 0.42 };
    return { r: 76, g: 154, b: 122, intensity: 0.22 };
  }

  if (layer === 'rain') {
    if (rain === null || rain < 0.01) return null;
    if (rain > 1.0) return { r: 110, g: 29, b: 42, intensity: 0.92 };
    if (rain >= 0.5) return { r: 200, g: 75, b: 69, intensity: 0.82 };
    if (rain >= 0.25) return { r: 224, g: 135, b: 58, intensity: 0.72 };
    if (rain >= 0.1) return { r: 217, g: 180, b: 74, intensity: 0.6 };
    return { r: 76, g: 154, b: 122, intensity: 0.42 };
  }

  if (snow === null || snow < 0.02) return null;
  if (snow > 3.0) return { r: 110, g: 29, b: 42, intensity: 0.92 };
  if (snow >= 2.0) return { r: 200, g: 75, b: 69, intensity: 0.82 };
  if (snow >= 1.0) return { r: 224, g: 135, b: 58, intensity: 0.74 };
  if (snow >= 0.5) return { r: 217, g: 180, b: 74, intensity: 0.62 };
  return { r: 130, g: 175, b: 205, intensity: 0.45 };
}

const IncidentBadgeIcon: React.FC<{ type: IncidentType; size?: number }> = ({
  type,
  size = 12,
}) => {
  switch (type) {
    case 'accident':
      return <AlertOctagon style={{ width: size, height: size }} />;
    case 'construction':
      return <TrafficCone style={{ width: size, height: size }} />;
    case 'traffic_jam':
      return <Car style={{ width: size, height: size }} />;
    case 'closure':
      return <Ban style={{ width: size, height: size }} />;
    case 'weather':
      return <CloudLightning style={{ width: size, height: size }} />;
    case 'rest_area':
      return <Fuel style={{ width: size, height: size }} />;
  }
};

const IncidentPopupCard: React.FC<{
  incident: RoadIncident;
  onClose: () => void;
}> = ({ incident, onClose }) => {
  const color = INCIDENT_COLORS[incident.type];
  return (
    <div
      className="w-[260px] bg-white rounded-2xl border border-[#E5E9EF] shadow-[0_12px_32px_rgba(15,23,42,0.2)] p-3.5 text-[#0F172A] rw-fade-in pointer-events-auto"
      onClick={(e) => e.stopPropagation()}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span
            className="w-6 h-6 rounded-lg flex items-center justify-center text-white shrink-0"
            style={{ backgroundColor: color }}
          >
            <IncidentBadgeIcon type={incident.type} size={13} />
          </span>
          <div className="min-w-0">
            <div className="text-[11px] font-semibold uppercase tracking-[0.05em]" style={{ color }}>
              {INCIDENT_LABELS[incident.type]}
            </div>
            <div className="font-mono text-[10px] text-[#8B95A5] tabular-nums">
              {incident.mile !== null ? `Mile ${incident.mile.toFixed(0)}` : 'Corridor'}
              {incident.highway ? ` · ${incident.highway}` : ''}
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close incident details"
          className="w-6 h-6 rounded-lg flex items-center justify-center text-[#8B95A5] hover:text-[#0F172A] hover:bg-[#F6F8FA] shrink-0"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      <h3 className="text-[13px] font-semibold text-[#0F172A] mt-2 leading-snug">
        {incident.title}
      </h3>
      <p className="text-[11px] leading-[1.45] text-[#5B6778] mt-1">
        {incident.description}
      </p>

      <div className="mt-2.5 pt-2 border-t border-[#F0F3F7] flex items-center justify-between text-[10px]">
        <span
          className={`px-1.5 py-0.5 rounded font-semibold uppercase tracking-[0.04em] ${
            incident.severity === 'high'
              ? 'bg-[#FEE2E2] text-[#991B1B]'
              : incident.severity === 'moderate'
              ? 'bg-[#FEF3C7] text-[#92400E]'
              : 'bg-[#F1F5F9] text-[#475569]'
          }`}
        >
          {incident.severity}
        </span>

        {incident.source_url ? (
          <a
            href={incident.source_url}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-[#12304F] font-medium hover:underline truncate max-w-[140px]"
          >
            {incident.source_title || 'Source'}
            <ExternalLink className="w-2.5 h-2.5 shrink-0" />
          </a>
        ) : (
          <span className="text-[#8B95A5] font-mono">
            {incident.source === 'google_traffic'
              ? 'Live Traffic'
              : incident.source === 'weather'
              ? 'Open-Meteo'
              : incident.source_title || 'Live'}
          </span>
        )}
      </div>
    </div>
  );
};

const CheckpointPopupCard: React.FC<{
  checkpoint: Checkpoint;
  onClose: () => void;
}> = ({ checkpoint, onClose }) => {
  const dominantLabel =
    checkpoint.dominant === 'none'
      ? 'all clear'
      : checkpoint.dominant === 'unknown'
      ? 'unavailable'
      : checkpoint.dominant;

  return (
    <div
      className="w-[248px] bg-white rounded-2xl border border-[#E5E9EF] shadow-[0_12px_32px_rgba(15,23,42,0.18)] p-3.5 text-[#0F172A] rw-fade-in pointer-events-auto"
      onClick={(e) => e.stopPropagation()}
    >
      <div className="flex items-start justify-between gap-2 pb-2.5 border-b border-[#F0F3F7]">
        <div>
          <div className="font-mono text-[11px] uppercase tracking-[0.06em] font-semibold text-[#8B95A5] tabular-nums">
            Mile {checkpoint.mile.toFixed(0)}
          </div>
          <div className="font-mono text-[13px] font-medium text-[#0F172A] tabular-nums mt-0.5">
            {checkpoint.eta_local}
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close checkpoint details"
          className="w-6 h-6 rounded-lg flex items-center justify-center text-[#8B95A5] hover:text-[#0F172A] hover:bg-[#F6F8FA]"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      <div className="flex items-center justify-between py-2.5 border-b border-[#F0F3F7]">
        <div className="inline-flex items-center gap-1.5">
          <RiskGlyph level={checkpoint.level} size={12} />
          <span
            className="text-[13px] font-semibold"
            style={{ color: RISK_COLORS[checkpoint.level] }}
          >
            {RISK_LABELS[checkpoint.level]}
          </span>
        </div>
        <span className="text-[11px] text-[#5B6778]">
          Driven by: <strong className="font-semibold text-[#0F172A]">{dominantLabel}</strong>
        </span>
      </div>

      <div className="grid grid-cols-3 gap-2 pt-2.5">
        <div className="bg-[#F6F8FA] rounded-lg p-2">
          <div className="flex items-center gap-1 text-[10px] text-[#8B95A5] uppercase tracking-[0.04em]">
            <Wind className="w-3 h-3" />
            Wind
          </div>
          <div className="font-mono text-[13px] font-semibold text-[#0F172A] tabular-nums mt-0.5">
            {checkpoint.wind_mph !== null ? `${checkpoint.wind_mph.toFixed(0)}` : '—'}
          </div>
          <div className="font-mono text-[10px] text-[#8B95A5]">mph</div>
        </div>

        <div className="bg-[#F6F8FA] rounded-lg p-2">
          <div className="flex items-center gap-1 text-[10px] text-[#8B95A5] uppercase tracking-[0.04em]">
            <CloudRain className="w-3 h-3" />
            Rain
          </div>
          <div className="font-mono text-[13px] font-semibold text-[#0F172A] tabular-nums mt-0.5">
            {checkpoint.rain_in_hr !== null ? checkpoint.rain_in_hr.toFixed(2) : '—'}
          </div>
          <div className="font-mono text-[10px] text-[#8B95A5]">in/hr</div>
        </div>

        <div className="bg-[#F6F8FA] rounded-lg p-2">
          <div className="flex items-center gap-1 text-[10px] text-[#8B95A5] uppercase tracking-[0.04em]">
            <Snowflake className="w-3 h-3" />
            Snow
          </div>
          <div className="font-mono text-[13px] font-semibold text-[#0F172A] tabular-nums mt-0.5">
            {checkpoint.snow_in_hr !== null ? checkpoint.snow_in_hr.toFixed(2) : '—'}
          </div>
          <div className="font-mono text-[10px] text-[#8B95A5]">in/hr</div>
        </div>
      </div>

      {checkpoint.wind_gusts_mph !== null && (
        <div className="flex items-center gap-1.5 mt-2 text-[11px] text-[#5B6778]">
          <Gauge className="w-3 h-3 text-[#8B95A5]" />
          <span className="font-mono tabular-nums">
            Gusts up to {checkpoint.wind_gusts_mph.toFixed(0)} mph
          </span>
        </div>
      )}

      <p className="mt-2 text-[11px] leading-[1.4] text-[#5B6778]">
        {checkpoint.reason}
      </p>
    </div>
  );
};

export const SatelliteMap: React.FC<SatelliteMapProps> = ({
  routes,
  mapTypeId = 'roadmap',
  selectedRouteId,
  hoveredRouteId,
  origin,
  destination,
  heatmap,
  hourOffset,
  layerMode,
  selectedCheckpoint,
  onSelectCheckpoint,
  onSelectRoute,
  incidents = [],
  showIncidents = true,
  selectedIncident = null,
  onSelectIncident,
  truckState = null,
  userGpsPos = null,
  autoFollowTruck = false,
  onUserPan,
  fitTrigger,
  leftInsetPx = 432,
  bottomInsetPx = 110,
  onMapReady,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const heatmapCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const tileLayersRef = useRef<L.TileLayer[]>([]);
  const routeLayerGroupRef = useRef<L.LayerGroup | null>(null);
  const markerLayerGroupRef = useRef<L.LayerGroup | null>(null);
  const trailLayerRef = useRef<L.Polyline | null>(null);
  const [, setViewportTick] = useState(0);

  const selectedRoute = useMemo(
    () => routes.find((r) => r.id === selectedRouteId) ?? null,
    [routes, selectedRouteId]
  );

  const visibleCheckpoints = useMemo(() => {
    if (!selectedRoute) return [];
    const cps = selectedRoute.checkpoints;
    if (cps.length <= 44) return cps;
    const step = Math.ceil(cps.length / 40);
    return cps.filter(
      (cp, idx) =>
        idx === 0 ||
        idx === cps.length - 1 ||
        idx % step === 0 ||
        cp.level === 'severe' ||
        cp.level === 'no_travel'
    );
  }, [selectedRoute]);

  const callbacksRef = useRef({
    onSelectCheckpoint,
    onSelectIncident,
    onSelectRoute,
    onUserPan,
    onMapReady,
  });
  callbacksRef.current = {
    onSelectCheckpoint,
    onSelectIncident,
    onSelectRoute,
    onUserPan,
    onMapReady,
  };

  const routesStateRef = useRef({ routes, selectedRouteId, leftInsetPx, bottomInsetPx });
  routesStateRef.current = { routes, selectedRouteId, leftInsetPx, bottomInsetPx };

  const fitSelectedRoute = () => {
    const map = mapRef.current;
    if (!map) return;
    const { routes: rs, selectedRouteId: selId, leftInsetPx: lPad, bottomInsetPx: bPad } =
      routesStateRef.current;
    const target = rs.find((r) => r.id === selId) ?? rs[0];
    if (!target || target.geometry.length < 2) return;
    const bounds = L.latLngBounds(target.geometry.map((p) => [p.lat, p.lng] as [number, number]));
    map.fitBounds(bounds, {
      paddingTopLeft: [Math.min(lPad + 20, Math.floor(map.getSize().x * 0.45)), 64],
      paddingBottomRight: [80, Math.min(bPad + 20, Math.floor(map.getSize().y * 0.35))],
      animate: true,
    });
  };

  // Initialize Leaflet map once
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = L.map(containerRef.current, {
      center: DEFAULT_CENTER,
      zoom: DEFAULT_ZOOM,
      zoomControl: false,
      attributionControl: true,
    });

    routeLayerGroupRef.current = L.layerGroup().addTo(map);
    markerLayerGroupRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;

    const bump = () => setViewportTick((t) => t + 1);
    map.on('move', bump);
    map.on('zoom', bump);
    map.on('resize', bump);
    map.on('dragstart', () => callbacksRef.current.onUserPan?.());
    map.on('click', () => {
      callbacksRef.current.onSelectCheckpoint(null);
      callbacksRef.current.onSelectIncident?.(null);
    });

    callbacksRef.current.onMapReady?.({
      zoomIn: () => map.zoomIn(),
      zoomOut: () => map.zoomOut(),
      fitSelected: fitSelectedRoute,
      panToTruck: (pos: LatLng, minZoom?: number) => {
        const currentZoom = map.getZoom();
        if (minZoom && currentZoom < minZoom) {
          map.setView([pos.lat, pos.lng], minZoom, { animate: true });
        } else {
          map.panTo([pos.lat, pos.lng], { animate: true });
        }
      },
    });

    return () => {
      map.remove();
      mapRef.current = null;
    };
  }, []);

  // Switch free tile layers (Default OSM / Esri Satellite / OpenTopoMap Terrain)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    tileLayersRef.current.forEach((tl) => tl.remove());
    tileLayersRef.current = [];

    if (mapTypeId === 'hybrid') {
      const sat = L.tileLayer(
        'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
        {
          attribution: 'Tiles &copy; Esri',
          maxZoom: 19,
        }
      ).addTo(map);
      const labels = L.tileLayer(
        'https://{s}.basemaps.cartocdn.com/light_only_labels/{z}/{x}/{y}{r}.png',
        {
          attribution: '&copy; CARTO',
          subdomains: 'abcd',
          maxZoom: 19,
        }
      ).addTo(map);
      tileLayersRef.current = [sat, labels];
    } else if (mapTypeId === 'terrain') {
      const topo = L.tileLayer('https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png', {
        attribution: 'Map data: &copy; OpenStreetMap, SRTM | &copy; OpenTopoMap',
        maxZoom: 17,
      }).addTo(map);
      tileLayersRef.current = [topo];
    } else {
      const osm = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '&copy; OpenStreetMap contributors',
        maxZoom: 19,
      }).addTo(map);
      tileLayersRef.current = [osm];
    }
  }, [mapTypeId]);

  // Draw route polylines (unselected alternatives + selected per-segment risk colors)
  useEffect(() => {
    const group = routeLayerGroupRef.current;
    if (!group) return;
    group.clearLayers();

    if (routes.length === 0) return;

    for (const route of routes) {
      if (route.id === selectedRouteId) continue;
      const isHovered = route.id === hoveredRouteId;
      const latlngs = route.geometry.map((p) => [p.lat, p.lng] as [number, number]);
      const baseColor = getDominantRouteColor(route);

      const casing = L.polyline(latlngs, {
        color: '#FFFFFF',
        opacity: isHovered ? 0.92 : 0.72,
        weight: isHovered ? 7 : 5,
      }).addTo(group);

      const line = L.polyline(latlngs, {
        color: isHovered ? baseColor : lightenHex(baseColor, 0.45),
        opacity: isHovered ? 0.95 : 0.8,
        weight: isHovered ? 4 : 3,
      }).addTo(group);

      const onClick = (e: L.LeafletMouseEvent) => {
        L.DomEvent.stopPropagation(e);
        callbacksRef.current.onSelectRoute(route.id);
      };
      casing.on('click', onClick);
      line.on('click', onClick);
    }

    const selected = routes.find((r) => r.id === selectedRouteId);
    if (selected && selected.geometry.length >= 2) {
      const fullLatLngs = selected.geometry.map((p) => [p.lat, p.lng] as [number, number]);
      L.polyline(fullLatLngs, {
        color: '#FFFFFF',
        opacity: 0.95,
        weight: 10,
      }).addTo(group);

      const cps = selected.checkpoints;
      if (cps.length >= 2) {
        const metrics = buildRouteMetrics(selected);
        const geom = selected.geometry;
        let cursor = 0;

        for (let i = 0; i < cps.length - 1; i++) {
          const a = cps[i];
          const b = cps[i + 1];
          const segColor =
            a.level === 'no_travel' || b.level === 'no_travel'
              ? RISK_COLORS.no_travel
              : RISK_COLORS[a.level];

          const targetEndRaw = b.mile / metrics.scaleToRouteMiles;
          const segPts: [number, number][] = [[a.lat, a.lng]];
          while (cursor < geom.length && metrics.cumMiles[cursor] <= targetEndRaw) {
            if (metrics.cumMiles[cursor] >= a.mile / metrics.scaleToRouteMiles) {
              segPts.push([geom[cursor].lat, geom[cursor].lng]);
            }
            cursor++;
          }
          segPts.push([b.lat, b.lng]);

          L.polyline(segPts, {
            color: segColor,
            opacity: 0.96,
            weight: 6,
          }).addTo(group);
        }
      } else {
        L.polyline(fullLatLngs, {
          color: '#12304F',
          opacity: 1,
          weight: 6,
        }).addTo(group);
      }
    }
  }, [routes, selectedRouteId, hoveredRouteId]);

  // Fit bounds when analysis completes or fitTrigger increments
  useEffect(() => {
    if (fitTrigger === 0 || routes.length === 0) return;
    fitSelectedRoute();
  }, [fitTrigger, routes.length, selectedRouteId]);

  // Render driven truck trail
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (!truckState || truckState.drivenPath.length < 2) {
      if (trailLayerRef.current) {
        trailLayerRef.current.remove();
        trailLayerRef.current = null;
      }
      return;
    }

    const latlngs = truckState.drivenPath.map((p) => [p.lat, p.lng] as [number, number]);
    if (!trailLayerRef.current) {
      trailLayerRef.current = L.polyline(latlngs, {
        color: '#12304F',
        opacity: 0.9,
        weight: 5,
      }).addTo(map);
    } else {
      trailLayerRef.current.setLatLngs(latlngs);
    }
  }, [truckState?.drivenPath]);

  // Auto-follow moving truck
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !truckState || !autoFollowTruck) return;
    map.panTo([truckState.lat, truckState.lng], { animate: true });
  }, [truckState?.lat, truckState?.lng, autoFollowTruck]);

  // Render checkpoints, origin/dest pins, incidents, and GPS dot via Leaflet markers
  useEffect(() => {
    const group = markerLayerGroupRef.current;
    if (!group) return;
    group.clearLayers();

    for (const cp of visibleCheckpoints) {
      const isActive =
        selectedCheckpoint?.index === cp.index && selectedCheckpoint?.mile === cp.mile;
      const color = cp.level === 'no_travel' ? '#6E1D2A' : RISK_COLORS[cp.level];
      const m = L.circleMarker([cp.lat, cp.lng], {
        radius: isActive ? 7 : 6,
        color: '#FFFFFF',
        weight: 2,
        fillColor: color,
        fillOpacity: 1,
      }).addTo(group);
      m.bindTooltip(`Mile ${cp.mile.toFixed(0)} — ${RISK_LABELS[cp.level]} (${cp.dominant})`, {
        direction: 'top',
        offset: [0, -6],
      });
      m.on('click', (e) => {
        L.DomEvent.stopPropagation(e);
        callbacksRef.current.onSelectIncident?.(null);
        callbacksRef.current.onSelectCheckpoint(cp);
      });
    }

    if (origin) {
      L.marker([origin.lat, origin.lng], {
        icon: L.divIcon({
          className: '',
          iconSize: [28, 28],
          iconAnchor: [14, 14],
          html: `<div style="width:28px;height:28px;border-radius:9999px;background:#12304F;color:#fff;border:2px solid #fff;box-shadow:0 4px 12px rgba(15,23,42,0.35);display:flex;align-items:center;justify-content:center;font-family:var(--font-mono);font-size:12px;font-weight:600;">A</div>`,
        }),
      }).addTo(group);
    }

    if (destination) {
      L.marker([destination.lat, destination.lng], {
        icon: L.divIcon({
          className: '',
          iconSize: [28, 28],
          iconAnchor: [14, 14],
          html: `<div style="width:28px;height:28px;border-radius:9999px;background:#fff;color:#12304F;border:2px solid #12304F;box-shadow:0 4px 12px rgba(15,23,42,0.35);display:flex;align-items:center;justify-content:center;font-family:var(--font-mono);font-size:12px;font-weight:600;">B</div>`,
        }),
      }).addTo(group);
    }

    if (showIncidents) {
      for (const inc of incidents) {
        if (inc.lat === null || inc.lng === null || inc.type === 'weather') continue;
        const isActive = selectedIncident?.id === inc.id;
        const bg = INCIDENT_COLORS[inc.type];
        const size = inc.type === 'rest_area' ? 18 : 22;
        const m = L.circleMarker([inc.lat, inc.lng], {
          radius: size / 2,
          color: isActive ? '#12304F' : '#FFFFFF',
          weight: 2,
          fillColor: bg,
          fillOpacity: 1,
        }).addTo(group);
        m.bindTooltip(`${INCIDENT_LABELS[inc.type]}: ${inc.title}`, {
          direction: 'top',
          offset: [0, -8],
        });
        m.on('click', (e) => {
          L.DomEvent.stopPropagation(e);
          callbacksRef.current.onSelectCheckpoint(null);
          callbacksRef.current.onSelectIncident?.(inc);
        });
      }
    }

    if (userGpsPos) {
      L.marker([userGpsPos.lat, userGpsPos.lng], {
        icon: L.divIcon({
          className: '',
          iconSize: [18, 18],
          iconAnchor: [9, 9],
          html: `<div style="width:16px;height:16px;border-radius:9999px;background:#2563EB;border:2px solid #fff;box-shadow:0 2px 8px rgba(37,99,235,0.55);"></div>`,
        }),
      }).addTo(group);
    }
  }, [
    visibleCheckpoints,
    selectedCheckpoint,
    origin,
    destination,
    showIncidents,
    incidents,
    selectedIncident,
    userGpsPos,
  ]);

  // Draw 0-48h weather heatmap canvas synced to Leaflet container coordinates
  useEffect(() => {
    const map = mapRef.current;
    const canvas = heatmapCanvasRef.current;
    if (!map || !canvas) return;

    const size = map.getSize();
    const dpr = window.devicePixelRatio || 1;
    if (canvas.width !== size.x * dpr || canvas.height !== size.y * dpr) {
      canvas.width = size.x * dpr;
      canvas.height = size.y * dpr;
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, size.x, size.y);

    if (!heatmap || heatmap.points.length === 0) return;

    const zoom = map.getZoom();
    const radiusPx = Math.max(36, Math.min(115, 22 * Math.pow(1.22, zoom - 4)));
    const hIdx = Math.max(0, Math.min(heatmap.hours - 1, Math.round(hourOffset)));

    for (const pt of heatmap.points) {
      const col = getColorForValue(
        layerMode,
        pt.wind_mph[hIdx] ?? null,
        pt.rain_in_hr[hIdx] ?? null,
        pt.snow_in_hr[hIdx] ?? null,
        pt.score[hIdx] ?? null
      );
      if (!col) continue;

      const px = map.latLngToContainerPoint([pt.lat, pt.lng]);
      if (
        px.x < -radiusPx ||
        px.y < -radiusPx ||
        px.x > size.x + radiusPx ||
        px.y > size.y + radiusPx
      ) {
        continue;
      }

      const grad = ctx.createRadialGradient(px.x, px.y, 0, px.x, px.y, radiusPx);
      grad.addColorStop(0, `rgba(${col.r}, ${col.g}, ${col.b}, ${col.intensity * 0.56})`);
      grad.addColorStop(0.55, `rgba(${col.r}, ${col.g}, ${col.b}, ${col.intensity * 0.28})`);
      grad.addColorStop(1, `rgba(${col.r}, ${col.g}, ${col.b}, 0)`);

      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(px.x, px.y, radiusPx, 0, Math.PI * 2);
      ctx.fill();
    }
  });

  const projectPoint = (lat: number, lng: number) => {
    const map = mapRef.current;
    if (!map) return null;
    return map.latLngToContainerPoint([lat, lng]);
  };

  const truckScreenPt = truckState ? projectPoint(truckState.lat, truckState.lng) : null;
  const cpPopupPt = selectedCheckpoint
    ? projectPoint(selectedCheckpoint.lat, selectedCheckpoint.lng)
    : null;
  const incPopupPt =
    selectedIncident && selectedIncident.lat !== null && selectedIncident.lng !== null
      ? projectPoint(selectedIncident.lat, selectedIncident.lng)
      : null;

  return (
    <div className="w-full h-full relative bg-[#CFD8E3] overflow-hidden isolate">
      <div ref={containerRef} className="w-full h-full z-0" />

      {/* 0-48h Weather Heatmap Canvas */}
      <canvas
        ref={heatmapCanvasRef}
        className="absolute inset-0 w-full h-full pointer-events-none z-[450]"
      />

      {/* Live 3D Truck Marker Overlay */}
      {truckState && truckScreenPt && (
        <div
          className="absolute pointer-events-none z-[550]"
          style={{
            left: truckScreenPt.x,
            top: truckScreenPt.y,
            transform: 'translate(-50%, -50%)',
          }}
        >
          <DafTruck3DMarker
            headingDeg={truckState.headingDeg}
            isMoving={truckState.isMoving}
          />
        </div>
      )}

      {/* Selected Checkpoint Popup */}
      {selectedCheckpoint && cpPopupPt && (
        <div
          className="absolute z-[650] pointer-events-none"
          style={{
            left: cpPopupPt.x,
            top: cpPopupPt.y,
            transform: 'translate(-50%, calc(-100% - 14px))',
          }}
        >
          <CheckpointPopupCard
            checkpoint={selectedCheckpoint}
            onClose={() => onSelectCheckpoint(null)}
          />
        </div>
      )}

      {/* Selected Incident Popup */}
      {selectedIncident && incPopupPt && (
        <div
          className="absolute z-[660] pointer-events-none"
          style={{
            left: incPopupPt.x,
            top: incPopupPt.y,
            transform: 'translate(-50%, calc(-100% - 16px))',
          }}
        >
          <IncidentPopupCard
            incident={selectedIncident}
            onClose={() => onSelectIncident?.(null)}
          />
        </div>
      )}
    </div>
  );
};
