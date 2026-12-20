import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Crosshair,
  Flame,
  History,
  Info,
  Map as MapIcon,
  Minus,
  Mountain,
  Navigation,
  Plus,
  Satellite as SatelliteIcon,
  TrafficCone,
  X,
} from 'lucide-react';
import {
  CORRIDOR_PRESETS,
  RISK_COLORS,
  RISK_LABELS,
  type AnalyzeResponse,
  type Checkpoint,
  type CheckpointInterval,
  type HeatmapLayerMode,
  type HeatmapResponse,
  type IncidentsResponse,
  type LatLng,
  type PlaceSuggestion,
  type RoadIncident,
} from './types';
import {
  SatelliteMap,
  type LiveTruckRenderState,
  type MapViewMode,
} from './components/SatelliteMap';
import { TripSidebar } from './components/TripSidebar';
import { TimelineDock } from './components/TimelineDock';
import {
  LiveDriveHud,
  type DriveSpeedMultiplier,
  type NavigationMode,
} from './components/LiveDriveHud';
import { ComparisonModal } from './components/ComparisonModal';
import {
  SavedTripsDrawer,
  type LocalTripRecord,
} from './components/SavedTripsDrawer';
import { ErrorBoundary } from './components/ErrorBoundary';
import { RiskGlyph } from './components/RiskGlyph';
import {
  buildRouteMetrics,
  computeDynamicTruckSpeed,
  getCheckpointAtMile,
  getNextUpcomingIncident,
  interpolateAtMile,
  snapGpsToMile,
} from './lib/routeMath';

const RECENT_TRIPS_KEY = 'routewise_recent_trips_v1';

function loadRecentTrips(): LocalTripRecord[] {
  try {
    const raw = window.localStorage.getItem(RECENT_TRIPS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.slice(0, 20) : [];
  } catch {
    return [];
  }
}

function saveRecentTrips(items: LocalTripRecord[]) {
  try {
    window.localStorage.setItem(RECENT_TRIPS_KEY, JSON.stringify(items.slice(0, 20)));
  } catch {
    // Ignore storage quota errors
  }
}

function toDatetimeLocalValue(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(
    date.getDate()
  )}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function getDefaultDepartureLocal(): string {
  const d = new Date();
  d.setMinutes(0, 0, 0);
  d.setHours(d.getHours() + 1);
  return toDatetimeLocalValue(d);
}

const LEGEND_ITEMS: Array<{
  level: 'low' | 'moderate' | 'high' | 'severe' | 'no_travel';
  wind: string;
  rain: string;
  snow: string;
  meaning: string;
}> = [
  { level: 'low', wind: '<25 mph', rain: '<0.10"', snow: '<0.5"', meaning: 'Safe normal travel' },
  { level: 'moderate', wind: '25–34 mph', rain: '0.10–0.25"', snow: '0.5–1.0"', meaning: 'Use caution' },
  { level: 'high', wind: '35–44 mph', rain: '0.25–0.50"', snow: '1.0–2.0"', meaning: 'Severe if >40k lb' },
  { level: 'severe', wind: '45–54 mph', rain: '0.50–1.00"', snow: '2.0–3.0"', meaning: 'No Travel if >30k lb' },
  { level: 'no_travel', wind: '≥55 mph', rain: '>1.00"', snow: '>3.0"', meaning: 'Do not travel' },
];

function RoutewiseShell() {
  // Trip form state
  const [originText, setOriginText] = useState(CORRIDOR_PRESETS[0].origin.label);
  const [destText, setDestText] = useState(CORRIDOR_PRESETS[0].destination.label);
  const [originPlace, setOriginPlace] = useState<PlaceSuggestion | null>(
    CORRIDOR_PRESETS[0].origin
  );
  const [destPlace, setDestPlace] = useState<PlaceSuggestion | null>(
    CORRIDOR_PRESETS[0].destination
  );
  const [departureLocal, setDepartureLocal] = useState<string>(
    getDefaultDepartureLocal
  );
  const [loadLb, setLoadLb] = useState<string>('38000');
  const [intervalMi, setIntervalMi] = useState<CheckpointInterval>(25);

  // Analysis & map state
  const [analysis, setAnalysis] = useState<AnalyzeResponse | null>(null);
  const [heatmap, setHeatmap] = useState<HeatmapResponse | null>(null);
  const [loadingHeatmap, setLoadingHeatmap] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [loadingStep, setLoadingStep] = useState<0 | 1 | 2>(0);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const [selectedRouteId, setSelectedRouteId] = useState<string | null>(null);
  const [hoveredRouteId, setHoveredRouteId] = useState<string | null>(null);
  const [selectedCheckpoint, setSelectedCheckpoint] =
    useState<Checkpoint | null>(null);
  const [fitTrigger, setFitTrigger] = useState(0);

  // Weather Forecast Preview Dock state (0-48h slider — completely separate from live navigation)
  const [hourOffset, setHourOffset] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [layerMode, setLayerMode] = useState<HeatmapLayerMode>('overall');

  // Modal & drawer state
  const [comparisonOpen, setComparisonOpen] = useState(false);
  const [tripsDrawerOpen, setTripsDrawerOpen] = useState(false);
  const [recentTrips, setRecentTrips] = useState<LocalTripRecord[]>(loadRecentTrips);

  // Live traffic, map view mode (defaults to OSM roadmap), heatmap & road incidents state
  const [mapViewMode, setMapViewMode] = useState<MapViewMode>('roadmap');
  const [showHeatmap, setShowHeatmap] = useState(true);
  const [showColorGuide, setShowColorGuide] = useState(false);
  const [showTrafficLayer, setShowTrafficLayer] = useState(true);
  const [showIncidents, setShowIncidents] = useState(true);
  const [incidentsData, setIncidentsData] = useState<IncidentsResponse | null>(null);
  const [loadingIncidents, setLoadingIncidents] = useState(false);
  const [selectedIncident, setSelectedIncident] = useState<RoadIncident | null>(null);

  // Full-screen Google Maps–style Live Navigation state
  const [isDriving, setIsDriving] = useState(false);
  const [navMode, setNavMode] = useState<NavigationMode>('gps');
  const [isDrivePaused, setIsDrivePaused] = useState(false);
  const [currentMile, setCurrentMile] = useState(0);
  const [speedMultiplier, setSpeedMultiplier] = useState<DriveSpeedMultiplier>(1);
  const [autoFollowTruck, setAutoFollowTruck] = useState(true);
  const [elapsedSec, setElapsedSec] = useState(0);

  // Real device GPS telemetry state
  const [gpsStatus, setGpsStatus] = useState<
    'locating' | 'active' | 'off_route' | 'denied' | 'error'
  >('locating');
  const [userGpsPos, setUserGpsPos] = useState<{
    lat: number;
    lng: number;
    accuracyM?: number;
    headingDeg: number;
    speedMph: number;
    distOffRouteMi: number;
  } | null>(null);
  const gpsFocusedRef = useRef(false);
  const lastFrameRef = useRef<number>(0);

  // Mobile draggable bottom sheet state
  const [sheetHeightPct, setSheetHeightPct] = useState(46);
  const dragStartRef = useRef<{ y: number; pct: number } | null>(null);

  const mapApiRef = useRef<{
    zoomIn: () => void;
    zoomOut: () => void;
    fitSelected: () => void;
    panToTruck: (pos: LatLng, minZoom?: number) => void;
  } | null>(null);

  const selectedRoute = useMemo(
    () => analysis?.routes.find((r) => r.id === selectedRouteId) ?? null,
    [analysis, selectedRouteId]
  );

  const selectedRouteMetrics = useMemo(
    () => (selectedRoute ? buildRouteMetrics(selectedRoute) : null),
    [selectedRoute]
  );

  const currentTruckCheckpoint = useMemo(
    () => (selectedRoute ? getCheckpointAtMile(selectedRoute, currentMile) : null),
    [selectedRoute, currentMile]
  );

  const dynamicSpeed = useMemo(
    () =>
      computeDynamicTruckSpeed(
        65,
        currentTruckCheckpoint,
        incidentsData?.incidents ?? [],
        currentMile
      ),
    [currentTruckCheckpoint, incidentsData, currentMile]
  );

  const upcomingAlert = useMemo(
    () => getNextUpcomingIncident(incidentsData?.incidents ?? [], currentMile),
    [incidentsData, currentMile]
  );

  const isDriveFinished = useMemo(
    () =>
      navMode === 'sim' &&
      Boolean(selectedRoute && currentMile >= selectedRoute.distance_mi - 0.1),
    [navMode, selectedRoute, currentMile]
  );

  const activeSpeedMph = useMemo(() => {
    if (navMode === 'gps') {
      return userGpsPos?.speedMph ?? 0;
    }
    return isDrivePaused || isDriveFinished ? 0 : dynamicSpeed.speedMph;
  }, [navMode, userGpsPos, isDrivePaused, isDriveFinished, dynamicSpeed.speedMph]);

  const truckRenderState: LiveTruckRenderState | null = useMemo(() => {
    if (!isDriving || !selectedRoute || !selectedRouteMetrics) return null;

    if (navMode === 'gps' && userGpsPos) {
      if (gpsStatus === 'off_route') {
        // Place the real 3D DAF XF105 truck at the user's actual GPS location (e.g. home/street)
        return {
          lat: userGpsPos.lat,
          lng: userGpsPos.lng,
          headingDeg: userGpsPos.headingDeg,
          drivenPath: [],
          speedMph: userGpsPos.speedMph,
          isMoving: userGpsPos.speedMph >= 2,
        };
      }
      const interp = interpolateAtMile(selectedRoute, selectedRouteMetrics, currentMile);
      return {
        lat: interp.lat,
        lng: interp.lng,
        headingDeg:
          userGpsPos.speedMph >= 2 && Number.isFinite(userGpsPos.headingDeg)
            ? userGpsPos.headingDeg
            : interp.headingDeg,
        drivenPath: interp.drivenPath,
        speedMph: userGpsPos.speedMph,
        isMoving: userGpsPos.speedMph >= 2,
      };
    }

    const interp = interpolateAtMile(selectedRoute, selectedRouteMetrics, currentMile);
    return {
      lat: interp.lat,
      lng: interp.lng,
      headingDeg: interp.headingDeg,
      drivenPath: interp.drivenPath,
      speedMph: activeSpeedMph,
      isMoving: navMode === 'sim' && !isDrivePaused && !isDriveFinished,
    };
  }, [
    isDriving,
    selectedRoute,
    selectedRouteMetrics,
    navMode,
    userGpsPos,
    gpsStatus,
    currentMile,
    activeSpeedMph,
    isDrivePaused,
    isDriveFinished,
  ]);

  // Weather Forecast Preview playback loop (steps 0-48h every 0.85s)
  useEffect(() => {
    if (!isPlaying) return;
    const id = window.setInterval(() => {
      setHourOffset((prev) => (prev >= 48 ? 0 : prev + 1));
    }, 850);
    return () => window.clearInterval(id);
  }, [isPlaying]);

  // Real wall-clock elapsed timer during live navigation (1 real second = 1 second)
  useEffect(() => {
    if (!isDriving) {
      setElapsedSec(0);
      return;
    }
    const id = window.setInterval(() => {
      setElapsedSec((prev) => prev + 1);
    }, 1000);
    return () => window.clearInterval(id);
  }, [isDriving]);

  // Fetch live road incidents for selected route
  useEffect(() => {
    if (!analysis || !selectedRoute) {
      setIncidentsData(null);
      setSelectedIncident(null);
      return;
    }
    let cancelled = false;
    setLoadingIncidents(true);
    setSelectedIncident(null);
    void (async () => {
      try {
        const res = await fetch('/api/incidents', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            route_id: selectedRoute.id,
            route_label: selectedRoute.label,
            origin_label: analysis.origin.label,
            destination_label: analysis.destination.label,
            distance_mi: selectedRoute.distance_mi,
            traffic_delay_min: selectedRoute.traffic_delay_min ?? 0,
            geometry: selectedRoute.geometry,
            checkpoints: selectedRoute.checkpoints,
          }),
        });
        if (!res.ok) return;
        const data = (await res.json()) as IncidentsResponse;
        if (!cancelled) setIncidentsData(data);
      } catch {
        // Non-fatal
      } finally {
        if (!cancelled) setLoadingIncidents(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [analysis, selectedRoute?.id]);

  // Optional Simulate mode cruise loop (defaults to REAL-TIME 1x speed!)
  useEffect(() => {
    if (!isDriving || navMode !== 'sim' || isDrivePaused || !selectedRoute) {
      lastFrameRef.current = 0;
      return;
    }
    let rafId = 0;
    lastFrameRef.current = performance.now();

    const tick = (now: number) => {
      const dtSec = Math.min(0.1, Math.max(0, (now - lastFrameRef.current) / 1000));
      lastFrameRef.current = now;
      const milesDelta = (dynamicSpeed.speedMph / 3600) * speedMultiplier * dtSec;
      setCurrentMile((prev) => {
        const next = prev + milesDelta;
        if (next >= selectedRoute.distance_mi) {
          setIsDrivePaused(true);
          return selectedRoute.distance_mi;
        }
        return next;
      });
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isDriving, navMode, isDrivePaused, selectedRoute, speedMultiplier, dynamicSpeed.speedMph]);

  // Real-time Device GPS watchPosition (default mode during live navigation!)
  useEffect(() => {
    if (!isDriving || navMode !== 'gps' || !selectedRoute || !selectedRouteMetrics) {
      return;
    }
    if (!('geolocation' in navigator)) {
      setGpsStatus('error');
      return;
    }
    setGpsStatus('locating');
    gpsFocusedRef.current = false;

    const watchId = navigator.geolocation.watchPosition(
      (pos) => {
        const lat = pos.coords.latitude;
        const lng = pos.coords.longitude;
        const rawSpeedMs = pos.coords.speed;
        const speedMph =
          typeof rawSpeedMs === 'number' && Number.isFinite(rawSpeedMs) && rawSpeedMs > 0.3
            ? rawSpeedMs * 2.23694
            : 0;
        const headingDeg =
          typeof pos.coords.heading === 'number' && Number.isFinite(pos.coords.heading)
            ? pos.coords.heading
            : 0;

        const snapped = snapGpsToMile(selectedRoute, selectedRouteMetrics, { lat, lng });
        const isOnRoute = snapped.distOffRouteMi <= 15;

        setGpsStatus(isOnRoute ? 'active' : 'off_route');
        setUserGpsPos({
          lat,
          lng,
          accuracyM: pos.coords.accuracy,
          headingDeg,
          speedMph,
          distOffRouteMi: snapped.distOffRouteMi,
        });

        if (isOnRoute) {
          setCurrentMile(snapped.mile);
        }

        if (!gpsFocusedRef.current) {
          gpsFocusedRef.current = true;
          mapApiRef.current?.panToTruck({ lat, lng }, isOnRoute ? 15 : 16);
        }
      },
      (err) => {
        setGpsStatus(err.code === err.PERMISSION_DENIED ? 'denied' : 'error');
      },
      { enableHighAccuracy: true, maximumAge: 1000, timeout: 15000 }
    );

    return () => navigator.geolocation.clearWatch(watchId);
  }, [isDriving, navMode, selectedRoute, selectedRouteMetrics]);

  const handleStartNavigation = useCallback(() => {
    if (!selectedRoute) return;
    setIsPlaying(false); // Stop weather preview slider immediately
    setSelectedCheckpoint(null);
    setSelectedIncident(null);
    setCurrentMile(0);
    setElapsedSec(0);
    setNavMode('gps');
    setSpeedMultiplier(1); // Real-time 1x by default — never fast-forward silently
    setIsDrivePaused(false);
    setAutoFollowTruck(true);
    setUserGpsPos(null);
    setGpsStatus('locating');
    setIsDriving(true);

    const startPt = selectedRoute.geometry[0];
    if (startPt) {
      mapApiRef.current?.panToTruck(startPt, 13);
    }
  }, [selectedRoute]);

  const handleStopNavigation = useCallback(() => {
    setIsDriving(false);
    setIsDrivePaused(false);
    setAutoFollowTruck(false);
    setUserGpsPos(null);
    setCurrentMile(0);
    setElapsedSec(0);
    setFitTrigger((c) => c + 1);
  }, []);

  const handleChangeNavMode = useCallback(
    (nextMode: NavigationMode) => {
      setNavMode(nextMode);
      setAutoFollowTruck(true);
      if (nextMode === 'sim') {
        setIsDrivePaused(false);
        if (selectedRoute && selectedRouteMetrics) {
          const pt = interpolateAtMile(selectedRoute, selectedRouteMetrics, currentMile);
          mapApiRef.current?.panToTruck({ lat: pt.lat, lng: pt.lng }, 12);
        }
      } else {
        setUserGpsPos(null);
        setGpsStatus('locating');
      }
    },
    [selectedRoute, selectedRouteMetrics, currentMile]
  );

  const handleSelectIncidentFromSidebar = useCallback((inc: RoadIncident) => {
    setSelectedCheckpoint(null);
    setSelectedIncident(inc);
    setAutoFollowTruck(false);
    if (inc.lat !== null && inc.lng !== null) {
      mapApiRef.current?.panToTruck({ lat: inc.lat, lng: inc.lng });
    }
  }, []);

  const fetchHeatmapForAnalysis = useCallback(async (data: AnalyzeResponse) => {
    setLoadingHeatmap(true);
    try {
      const res = await fetch('/api/heatmap', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          routes: data.routes.map((r) => ({
            geometry: r.geometry,
            distance_mi: r.distance_mi,
          })),
          departure_time: data.departure_utc,
          load_lb: data.load_lb,
        }),
      });
      if (!res.ok) return;
      const hm = (await res.json()) as HeatmapResponse;
      setHeatmap(hm);
    } catch {
      // Non-fatal
    } finally {
      setLoadingHeatmap(false);
    }
  }, []);

  const recordLocalTrip = useCallback((data: AnalyzeResponse) => {
    const recRoute =
      data.routes.find((r) => r.id === data.recommended_route_id) ?? data.routes[0];
    if (!recRoute) return;
    const entry: LocalTripRecord = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      originLabel: data.origin.label,
      originLat: data.origin.lat,
      originLng: data.origin.lng,
      destLabel: data.destination.label,
      destLat: data.destination.lat,
      destLng: data.destination.lng,
      routeLabel: recRoute.label,
      distanceMi: recRoute.distance_mi,
      durationMin: recRoute.duration_min,
      loadLb: data.load_lb,
      intervalMi: data.interval_mi,
      worstLevel: recRoute.worst_level,
      savedAtMs: Date.now(),
    };
    setRecentTrips((prev) => {
      const deduped = prev.filter(
        (t) =>
          !(
            t.originLabel === entry.originLabel &&
            t.destLabel === entry.destLabel &&
            t.loadLb === entry.loadLb
          )
      );
      const next = [entry, ...deduped].slice(0, 20);
      saveRecentTrips(next);
      return next;
    });
  }, []);

  const runAnalysis = useCallback(
    async (overrides?: {
      origin?: string | PlaceSuggestion;
      destination?: string | PlaceSuggestion;
      departureLocal?: string;
      loadLb?: string;
      intervalMi?: CheckpointInterval;
    }) => {
      const oInput = overrides?.origin ?? originPlace ?? originText;
      const dInput = overrides?.destination ?? destPlace ?? destText;
      const depVal = overrides?.departureLocal ?? departureLocal;
      const loadVal = Number(overrides?.loadLb ?? loadLb);
      const intVal = overrides?.intervalMi ?? intervalMi;

      const localErrs: Record<string, string> = {};
      const oStr = typeof oInput === 'string' ? oInput : oInput.label;
      const dStr = typeof dInput === 'string' ? dInput : dInput.label;
      if (!oStr.trim()) localErrs.origin = 'Enter an origin.';
      if (!dStr.trim()) localErrs.destination = 'Enter a destination.';
      if (
        oStr.trim() &&
        dStr.trim() &&
        oStr.trim().toLowerCase() === dStr.trim().toLowerCase()
      ) {
        localErrs.destination = 'Destination must differ from origin.';
      }
      if (Number.isNaN(loadVal) || loadVal < 0 || loadVal > 80000) {
        localErrs.load_lb = '0 to 80,000 lb.';
      }
      if (Object.keys(localErrs).length > 0) {
        setFieldErrors(localErrs);
        return;
      }

      setFieldErrors({});
      setError(null);
      setIsLoading(true);
      setSelectedCheckpoint(null);
      setLoadingStep(0);

      try {
        setLoadingStep(1);
        const stepTimer = window.setTimeout(() => setLoadingStep(2), 700);

        const res = await fetch('/api/analyze', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            origin: oInput,
            destination: dInput,
            departure_time: depVal
              ? new Date(depVal).toISOString()
              : new Date().toISOString(),
            load_lb: loadVal,
            interval_mi: intVal,
          }),
        });
        window.clearTimeout(stepTimer);

        const payload = await res.json();
        if (!res.ok) {
          if (payload.fields) setFieldErrors(payload.fields);
          throw new Error(payload.error || 'Unable to analyze routes.');
        }

        const data = payload as AnalyzeResponse;
        setAnalysis(data);
        setSelectedRouteId(
          data.recommended_route_id ?? data.routes[0]?.id ?? null
        );
        setFitTrigger((c) => c + 1);
        setHourOffset(0);
        setIsPlaying(false);
        recordLocalTrip(data);
        void fetchHeatmapForAnalysis(data);
      } catch (err) {
        setError(
          err instanceof Error
            ? err.message
            : 'Unable to analyze routes. Please try again.'
        );
      } finally {
        setIsLoading(false);
      }
    },
    [
      originPlace,
      originText,
      destPlace,
      destText,
      departureLocal,
      loadLb,
      intervalMi,
      fetchHeatmapForAnalysis,
      recordLocalTrip,
    ]
  );

  // Auto-load Denver CO -> Chicago IL on first mount
  const bootedRef = useRef(false);
  useEffect(() => {
    if (bootedRef.current) return;
    bootedRef.current = true;
    void runAnalysis({
      origin: CORRIDOR_PRESETS[0].origin,
      destination: CORRIDOR_PRESETS[0].destination,
      loadLb: '38000',
      intervalMi: 25,
    });
  }, [runAnalysis]);

  const handleSwap = () => {
    const tmpText = originText;
    const tmpPlace = originPlace;
    setOriginText(destText);
    setOriginPlace(destPlace);
    setDestText(tmpText);
    setDestPlace(tmpPlace);
  };

  const handleClearTrip = () => {
    setAnalysis(null);
    setHeatmap(null);
    setIncidentsData(null);
    setSelectedIncident(null);
    setIsDriving(false);
    setIsDrivePaused(false);
    setCurrentMile(0);
    setSelectedRouteId(null);
    setSelectedCheckpoint(null);
    setError(null);
    setFieldErrors({});
  };

  const handleLoadLocalTrip = useCallback(
    (trip: LocalTripRecord) => {
      const o: PlaceSuggestion = {
        label: trip.originLabel,
        lat: trip.originLat,
        lng: trip.originLng,
      };
      const d: PlaceSuggestion = {
        label: trip.destLabel,
        lat: trip.destLat,
        lng: trip.destLng,
      };
      setOriginText(trip.originLabel);
      setOriginPlace(o);
      setDestText(trip.destLabel);
      setDestPlace(d);
      setLoadLb(String(trip.loadLb));
      setIntervalMi(trip.intervalMi);
      setIsDriving(false);
      setCurrentMile(0);
      setTripsDrawerOpen(false);
      void runAnalysis({
        origin: o,
        destination: d,
        loadLb: String(trip.loadLb),
        intervalMi: trip.intervalMi,
      });
    },
    [runAnalysis]
  );

  const handleDeleteLocalTrip = useCallback((tripId: string) => {
    setRecentTrips((prev) => {
      const next = prev.filter((t) => t.id !== tripId);
      saveRecentTrips(next);
      return next;
    });
  }, []);

  const handleClearAllLocalTrips = useCallback(() => {
    setRecentTrips([]);
    saveRecentTrips([]);
  }, []);

  const handleSelectPreset = (idx: number) => {
    const p = CORRIDOR_PRESETS[idx];
    if (!p) return;
    setOriginText(p.origin.label);
    setOriginPlace(p.origin);
    setDestText(p.destination.label);
    setDestPlace(p.destination);
    setLoadLb(String(p.load_lb));
    void runAnalysis({
      origin: p.origin,
      destination: p.destination,
      loadLb: String(p.load_lb),
    });
  };

  const handleShiftDeparture = (hours: number) => {
    const base = departureLocal ? new Date(departureLocal) : new Date();
    base.setHours(base.getHours() + hours);
    const nextVal = toDatetimeLocalValue(base);
    setDepartureLocal(nextVal);
    void runAnalysis({ departureLocal: nextVal });
  };

  const handleSheetPointerDown = (e: React.PointerEvent) => {
    dragStartRef.current = { y: e.clientY, pct: sheetHeightPct };
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
  };

  const handleSheetPointerMove = (e: React.PointerEvent) => {
    if (!dragStartRef.current) return;
    const dy = dragStartRef.current.y - e.clientY;
    const deltaPct = (dy / window.innerHeight) * 100;
    const next = Math.max(18, Math.min(82, dragStartRef.current.pct + deltaPct));
    setSheetHeightPct(next);
  };

  const handleSheetPointerUp = () => {
    if (!dragStartRef.current) return;
    if (sheetHeightPct < 30) setSheetHeightPct(22);
    else if (sheetHeightPct < 62) setSheetHeightPct(48);
    else setSheetHeightPct(78);
    dragStartRef.current = null;
  };

  return (
    <div className="relative w-screen h-screen overflow-hidden bg-[#CFD8E3]">
      {/* FULL-VIEWPORT LEAFLET MAP (Default OSM / Esri Satellite / OpenTopoMap Terrain) */}
      <div className="absolute inset-0 z-0 isolate">
        <SatelliteMap
          routes={analysis?.routes ?? []}
          mapTypeId={mapViewMode}
          selectedRouteId={selectedRouteId}
          hoveredRouteId={hoveredRouteId}
          origin={analysis?.origin ?? originPlace}
          destination={analysis?.destination ?? destPlace}
          heatmap={showHeatmap ? heatmap : null}
          hourOffset={hourOffset}
          layerMode={layerMode}
          selectedCheckpoint={selectedCheckpoint}
          onSelectCheckpoint={(cp) => {
            setSelectedIncident(null);
            setSelectedCheckpoint(cp);
          }}
          onSelectRoute={(id) => {
            setSelectedRouteId(id);
            setSelectedCheckpoint(null);
            setSelectedIncident(null);
            setIsDriving(false);
            setCurrentMile(0);
            setFitTrigger((c) => c + 1);
          }}
          showTrafficLayer={showTrafficLayer}
          incidents={incidentsData?.incidents ?? []}
          showIncidents={showIncidents}
          selectedIncident={selectedIncident}
          onSelectIncident={(inc) => {
            setSelectedCheckpoint(null);
            setSelectedIncident(inc);
          }}
          truckState={truckRenderState}
          userGpsPos={
            isDriving && navMode === 'gps' && userGpsPos
              ? {
                  lat: userGpsPos.lat,
                  lng: userGpsPos.lng,
                  accuracyM: userGpsPos.accuracyM,
                }
              : null
          }
          autoFollowTruck={autoFollowTruck}
          onUserPan={() => setAutoFollowTruck(false)}
          fitTrigger={fitTrigger}
          leftInsetPx={isDriving ? 24 : 432}
          bottomInsetPx={isDriving ? 152 : 115}
          onMapReady={(api) => {
            mapApiRef.current = api;
          }}
        />
      </div>

      {/* ================================================================= */}
      {/* FULL-SCREEN NAVIGATION MODE: Google Maps–style top banner         */}
      {/* (Sidebar, legend, buttons, and bottom sheet are all hidden!)      */}
      {/* ================================================================= */}
      {isDriving && selectedRoute && (
        <div className="fixed top-4 left-4 right-4 z-30 flex justify-center pointer-events-none rw-fade-in">
          <div className="pointer-events-auto w-full max-w-[680px] bg-[#12304F] text-white rounded-2xl shadow-[0_12px_36px_rgba(15,23,42,0.32)] px-4 py-3 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-9 h-9 rounded-xl bg-white/15 flex items-center justify-center shrink-0">
                <Navigation className="w-5 h-5 text-white" />
              </div>
              <div className="min-w-0">
                <div className="text-[11px] uppercase tracking-[0.06em] text-white/70 font-semibold truncate">
                  {navMode === 'gps'
                    ? gpsStatus === 'active'
                      ? 'Live GPS Navigation'
                      : gpsStatus === 'off_route'
                      ? 'Live GPS (At Your Location)'
                      : gpsStatus === 'locating'
                      ? 'Connecting GPS...'
                      : 'GPS Unavailable'
                    : `Route Preview · ${speedMultiplier}×`}
                </div>
                <div className="text-[15px] font-semibold leading-tight truncate">
                  {upcomingAlert
                    ? `${upcomingAlert.incident.title} in ${upcomingAlert.distanceAheadMi.toFixed(1)} mi`
                    : `${selectedRoute.label} → ${analysis?.destination.label.split(',')[0] ?? 'Destination'}`}
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={handleStopNavigation}
              aria-label="Exit live navigation"
              className="w-9 h-9 rounded-xl bg-white/15 hover:bg-white/25 flex items-center justify-center shrink-0 transition-colors"
            >
              <X className="w-4 h-4 text-white" />
            </button>
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* PLANNING MODE: Left Sidebar, Top-Right Controls & Legend          */}
      {/* (Automatically hidden once live navigation starts!)               */}
      {/* ================================================================= */}
      {!isDriving && (
        <>
          <aside className="hidden md:block fixed top-4 left-4 bottom-4 z-20 w-[400px]">
            <TripSidebar
              origin={originText}
              destination={destText}
              departureLocal={departureLocal}
              loadLb={loadLb}
              intervalMi={intervalMi}
              onOriginChange={(val) => {
                setOriginText(val);
                setOriginPlace(null);
              }}
              onDestinationChange={(val) => {
                setDestText(val);
                setDestPlace(null);
              }}
              onOriginSelect={(place) => {
                setOriginText(place.label);
                setOriginPlace(place);
              }}
              onDestinationSelect={(place) => {
                setDestText(place.label);
                setDestPlace(place);
              }}
              onSwap={handleSwap}
              onDepartureChange={setDepartureLocal}
              onLoadChange={setLoadLb}
              onIntervalChange={setIntervalMi}
              onSubmit={() => void runAnalysis()}
              onClearTrip={handleClearTrip}
              onSelectPreset={handleSelectPreset}
              isLoading={isLoading}
              loadingStep={loadingStep}
              error={error}
              fieldErrors={fieldErrors}
              analysis={analysis}
              selectedRouteId={selectedRouteId}
              hoveredRouteId={hoveredRouteId}
              onSelectRoute={(id) => {
                setSelectedRouteId(id);
                setSelectedCheckpoint(null);
                setSelectedIncident(null);
                setFitTrigger((c) => c + 1);
              }}
              onHoverRoute={setHoveredRouteId}
              onOpenComparison={() => setComparisonOpen(true)}
              onShiftDepartureHours={handleShiftDeparture}
              incidentsData={incidentsData}
              loadingIncidents={loadingIncidents}
              onSelectIncident={handleSelectIncidentFromSidebar}
              isDriving={isDriving}
              onStartDrive={handleStartNavigation}
              onStopDrive={handleStopNavigation}
            />
          </aside>

          {/* Top-right Controls & Risk Legend */}
          <div className="fixed top-4 right-4 z-20 flex flex-col items-end gap-2.5">
            <div className="flex items-center gap-1.5 flex-wrap justify-end">
              <div className="inline-flex items-center rounded-xl border border-[#E5E9EF] bg-white shadow-[0_4px_16px_rgba(15,23,42,0.1)] overflow-hidden">
                <button
                  type="button"
                  role="switch"
                  aria-checked={showHeatmap}
                  onClick={() => {
                    setShowHeatmap((v) => {
                      const next = !v;
                      if (next) setShowColorGuide(true);
                      return next;
                    });
                  }}
                  title="Toggle weather heatmap overlay"
                  className={`h-9 px-2.5 text-[12px] font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                    showHeatmap
                      ? 'bg-[#12304F] text-white'
                      : 'bg-white text-[#0F172A] hover:bg-[#F6F8FA]'
                  }`}
                >
                  <Flame className="w-3.5 h-3.5" />
                  Heatmap
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${
                      showHeatmap ? 'bg-[#4C9A7A]' : 'bg-[#8B95A5]'
                    }`}
                  />
                </button>
                <button
                  type="button"
                  onClick={() => setShowColorGuide((v) => !v)}
                  title="Show heatmap & risk color meanings"
                  aria-label="Show heatmap & risk color meanings"
                  className={`h-9 px-2 border-l transition-colors inline-flex items-center justify-center ${
                    showHeatmap
                      ? 'border-white/15 bg-[#12304F] text-white/90 hover:text-white'
                      : 'border-[#E5E9EF] bg-white text-[#5B6778] hover:text-[#0F172A] hover:bg-[#F6F8FA]'
                  }`}
                >
                  <Info className="w-3.5 h-3.5" />
                </button>
              </div>
              <button
                type="button"
                onClick={() => setShowTrafficLayer((v) => !v)}
                className={`h-9 px-2.5 rounded-xl border shadow-[0_4px_16px_rgba(15,23,42,0.1)] text-[12px] font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                  showTrafficLayer
                    ? 'bg-[#12304F] text-white border-[#12304F]'
                    : 'bg-white text-[#0F172A] border-[#E5E9EF] hover:bg-[#F6F8FA]'
                }`}
              >
                <Activity className="w-3.5 h-3.5" />
                Traffic
              </button>
              <button
                type="button"
                onClick={() => setShowIncidents((v) => !v)}
                className={`h-9 px-2.5 rounded-xl border shadow-[0_4px_16px_rgba(15,23,42,0.1)] text-[12px] font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                  showIncidents
                    ? 'bg-[#12304F] text-white border-[#12304F]'
                    : 'bg-white text-[#0F172A] border-[#E5E9EF] hover:bg-[#F6F8FA]'
                }`}
              >
                <TrafficCone className="w-3.5 h-3.5" />
                Alerts
              </button>
              <button
                type="button"
                onClick={() => setTripsDrawerOpen(true)}
                className="h-9 px-3 rounded-xl bg-white border border-[#E5E9EF] shadow-[0_4px_16px_rgba(15,23,42,0.1)] text-[12px] font-medium text-[#0F172A] hover:bg-[#F6F8FA] inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
              >
                <History className="w-3.5 h-3.5 text-[#12304F]" />
                History{recentTrips.length > 0 ? ` (${recentTrips.length})` : ''}
              </button>
            </div>

            {/* Map View Switcher (Google Maps: Default / Satellite / Terrain) */}
            <div
              className="bg-white border border-[#E5E9EF] rounded-xl shadow-[0_4px_16px_rgba(15,23,42,0.1)] p-0.5 inline-flex items-center gap-0.5"
              role="radiogroup"
              aria-label="Map view type"
            >
              {(
                [
                  { id: 'roadmap', label: 'Default', Icon: MapIcon },
                  { id: 'hybrid', label: 'Satellite', Icon: SatelliteIcon },
                  { id: 'terrain', label: 'Terrain', Icon: Mountain },
                ] as const
              ).map(({ id, label, Icon }) => {
                const active = mapViewMode === id;
                return (
                  <button
                    key={id}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => setMapViewMode(id)}
                    className={`h-7 px-2.5 rounded-lg text-[11px] font-medium inline-flex items-center gap-1 transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-[#12304F] text-white'
                        : 'text-[#5B6778] hover:text-[#0F172A] hover:bg-[#F6F8FA]'
                    }`}
                  >
                    <Icon className="w-3 h-3" />
                    {label}
                  </button>
                );
              })}
            </div>

            <div
              className={`${
                showColorGuide ? 'block w-[248px]' : 'hidden sm:block w-[184px]'
              } bg-white border border-[#E5E9EF] rounded-2xl shadow-[0_6px_24px_rgba(15,23,42,0.12)] px-3.5 py-2.5 transition-all`}
            >
              <button
                type="button"
                onClick={() => setShowColorGuide((v) => !v)}
                className="w-full flex items-center justify-between text-[10px] uppercase tracking-[0.08em] font-semibold text-[#8B95A5] mb-2 hover:text-[#0F172A]"
              >
                <span>
                  {layerMode === 'overall'
                    ? 'Risk & Heatmap Scale'
                    : `${layerMode} Heatmap Scale`}
                </span>
                <span className="text-[10px] font-medium normal-case tracking-normal text-[#12304F]">
                  {showColorGuide ? 'Hide' : 'Details'}
                </span>
              </button>
              <div className="space-y-1.5">
                {LEGEND_ITEMS.map((item) => {
                  const range =
                    layerMode === 'rain'
                      ? item.rain
                      : layerMode === 'snow'
                      ? item.snow
                      : item.wind;
                  return (
                    <div key={item.level} className="space-y-0.5">
                      <div className="flex items-center justify-between text-[12px]">
                        <div className="flex items-center gap-2 min-w-0">
                          {item.level === 'no_travel' ? (
                            <span
                              className="w-3 h-3 rounded-[3px] hatch-no-travel shrink-0 border border-[#6E1D2A]"
                              aria-hidden="true"
                            />
                          ) : (
                            <RiskGlyph level={item.level} size={11} />
                          )}
                          <span
                            className="font-medium text-[#0F172A] truncate"
                            style={
                              item.level === 'no_travel'
                                ? { color: RISK_COLORS.no_travel }
                                : undefined
                            }
                          >
                            {RISK_LABELS[item.level]}
                          </span>
                        </div>
                        <span className="font-mono text-[10px] text-[#8B95A5] tabular-nums ml-1 shrink-0">
                          {range}
                        </span>
                      </div>
                      {showColorGuide && (
                        <div className="text-[10px] text-[#5B6778] pl-5">
                          {item.meaning}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
              {showColorGuide && (
                <div className="mt-2 pt-2 border-t border-[#F0F3F7] text-[10px] leading-[1.4] text-[#5B6778]">
                  Colors apply to both route segments and the 0–48h weather heatmap.
                </div>
              )}
            </div>

            <div className="bg-white border border-[#E5E9EF] rounded-xl shadow-[0_6px_20px_rgba(15,23,42,0.12)] flex flex-col overflow-hidden">
              <button
                type="button"
                onClick={() => mapApiRef.current?.zoomIn()}
                aria-label="Zoom in"
                className="w-9 h-9 flex items-center justify-center text-[#0F172A] hover:bg-[#F6F8FA] transition-colors border-b border-[#E5E9EF]"
              >
                <Plus className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => mapApiRef.current?.zoomOut()}
                aria-label="Zoom out"
                className="w-9 h-9 flex items-center justify-center text-[#0F172A] hover:bg-[#F6F8FA] transition-colors border-b border-[#E5E9EF]"
              >
                <Minus className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => mapApiRef.current?.fitSelected()}
                aria-label="Fit selected route"
                title="Fit selected route"
                className="w-9 h-9 flex items-center justify-center text-[#0F172A] hover:bg-[#F6F8FA] transition-colors"
              >
                <Crosshair className="w-4 h-4" />
              </button>
            </div>
          </div>
        </>
      )}

      {/* Minimal Map Type Switcher & Zoom Controls during Full-Screen Navigation */}
      {isDriving && (
        <div className="fixed right-4 bottom-44 md:bottom-40 z-20 flex flex-col items-end gap-2">
          <div
            className="bg-white border border-[#E5E9EF] rounded-xl shadow-[0_6px_20px_rgba(15,23,42,0.14)] flex flex-col overflow-hidden"
            role="radiogroup"
            aria-label="Map view type"
          >
            {(
              [
                { id: 'roadmap', label: 'Default map', Icon: MapIcon },
                { id: 'hybrid', label: 'Satellite view', Icon: SatelliteIcon },
                { id: 'terrain', label: 'Terrain view', Icon: Mountain },
              ] as const
            ).map(({ id, label, Icon }, idx) => {
              const active = mapViewMode === id;
              return (
                <button
                  key={id}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  title={label}
                  aria-label={label}
                  onClick={() => setMapViewMode(id)}
                  className={`w-9 h-9 flex items-center justify-center transition-colors ${
                    idx < 2 ? 'border-b border-[#E5E9EF]' : ''
                  } ${
                    active
                      ? 'bg-[#12304F] text-white'
                      : 'text-[#0F172A] hover:bg-[#F6F8FA]'
                  }`}
                >
                  <Icon className="w-4 h-4" />
                </button>
              );
            })}
          </div>

          <div className="bg-white border border-[#E5E9EF] rounded-xl shadow-[0_6px_20px_rgba(15,23,42,0.14)] flex flex-col overflow-hidden">
            <button
              type="button"
              onClick={() => mapApiRef.current?.zoomIn()}
              aria-label="Zoom in"
              className="w-9 h-9 flex items-center justify-center text-[#0F172A] hover:bg-[#F6F8FA] transition-colors border-b border-[#E5E9EF]"
            >
              <Plus className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => mapApiRef.current?.zoomOut()}
              aria-label="Zoom out"
              className="w-9 h-9 flex items-center justify-center text-[#0F172A] hover:bg-[#F6F8FA] transition-colors"
            >
              <Minus className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* BOTTOM CENTER: Full-screen Live Navigation HUD OR Forecast Preview Dock */}
      {isDriving && selectedRoute ? (
        <div className="fixed bottom-4 left-3 right-3 z-30 flex justify-center pointer-events-none">
          <LiveDriveHud
            route={selectedRoute}
            mode={navMode}
            currentMile={currentMile}
            currentSpeedMph={activeSpeedMph}
            speedReason={dynamicSpeed.reason}
            currentCheckpoint={currentTruckCheckpoint}
            upcomingAlert={upcomingAlert}
            isPaused={isDrivePaused}
            isFinished={isDriveFinished}
            speedMultiplier={speedMultiplier}
            autoFollow={autoFollowTruck}
            gpsStatus={gpsStatus}
            gpsAccuracyM={userGpsPos?.accuracyM ?? null}
            gpsDistOffRouteMi={userGpsPos?.distOffRouteMi ?? null}
            elapsedSec={elapsedSec}
            onTogglePause={() => setIsDrivePaused((v) => !v)}
            onStop={handleStopNavigation}
            onReset={() => {
              setCurrentMile(0);
              setIsDrivePaused(false);
              setAutoFollowTruck(true);
            }}
            onChangeMultiplier={setSpeedMultiplier}
            onToggleFollow={() => {
              setAutoFollowTruck((v) => {
                const next = !v;
                if (next && truckRenderState) {
                  mapApiRef.current?.panToTruck(
                    { lat: truckRenderState.lat, lng: truckRenderState.lng },
                    navMode === 'gps' ? 16 : 12
                  );
                }
                return next;
              });
            }}
            onChangeMode={handleChangeNavMode}
            onSeekMile={(m) => {
              setCurrentMile(m);
              if (selectedRoute && selectedRouteMetrics && autoFollowTruck) {
                const pt = interpolateAtMile(selectedRoute, selectedRouteMetrics, m);
                mapApiRef.current?.panToTruck({ lat: pt.lat, lng: pt.lng });
              }
            }}
            className="pointer-events-auto w-full max-w-[780px]"
          />
        </div>
      ) : (
        <>
          {/* Desktop Forecast Preview Dock */}
          <div className="hidden md:flex fixed bottom-5 left-[432px] right-4 z-20 justify-center pointer-events-none">
            <TimelineDock
              hourOffset={hourOffset}
              onHourChange={setHourOffset}
              isPlaying={isPlaying}
              onTogglePlay={() => setIsPlaying((v) => !v)}
              layerMode={layerMode}
              onLayerChange={setLayerMode}
              baseTimestampUtc={heatmap?.departure_utc ?? analysis?.departure_utc ?? null}
              loadingHeatmap={loadingHeatmap}
              className="pointer-events-auto w-full max-w-[760px]"
            />
          </div>

          {/* Mobile Forecast Preview Dock */}
          <div
            className="md:hidden fixed left-3 right-3 z-20"
            style={{ bottom: `calc(${sheetHeightPct}% + 10px)` }}
          >
            <TimelineDock
              hourOffset={hourOffset}
              onHourChange={setHourOffset}
              isPlaying={isPlaying}
              onTogglePlay={() => setIsPlaying((v) => !v)}
              layerMode={layerMode}
              onLayerChange={setLayerMode}
              baseTimestampUtc={heatmap?.departure_utc ?? analysis?.departure_utc ?? null}
              loadingHeatmap={loadingHeatmap}
              className="w-full px-3 py-2 gap-2.5"
            />
          </div>

          {/* Mobile Draggable Bottom Sheet (Hidden during Live Navigation!) */}
          <div
            className="md:hidden fixed left-0 right-0 bottom-0 z-30 bg-white rounded-t-[20px] border-t border-[#E5E9EF] shadow-[0_-8px_32px_rgba(15,23,42,0.16)] flex flex-col overflow-hidden"
            style={{ height: `${sheetHeightPct}%` }}
          >
            <div
              onPointerDown={handleSheetPointerDown}
              onPointerMove={handleSheetPointerMove}
              onPointerUp={handleSheetPointerUp}
              onPointerCancel={handleSheetPointerUp}
              className="pt-2.5 pb-2 px-5 flex flex-col items-center gap-1.5 border-b border-[#F0F3F7] touch-none cursor-grab active:cursor-grabbing shrink-0"
            >
              <div className="w-10 h-1 rounded-full bg-[#CBD4E1]" />
              <div className="w-full flex items-center justify-between">
                <span className="text-[15px] font-semibold text-[#0F172A]">
                  Routewise
                </span>
                <span className="font-mono text-[11px] text-[#8B95A5]">
                  {analysis ? `${analysis.routes.length} routes` : 'Trip planner'}
                </span>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto rw-scroll">
              <TripSidebar
                origin={originText}
                destination={destText}
                departureLocal={departureLocal}
                loadLb={loadLb}
                intervalMi={intervalMi}
                onOriginChange={(val) => {
                  setOriginText(val);
                  setOriginPlace(null);
                }}
                onDestinationChange={(val) => {
                  setDestText(val);
                  setDestPlace(null);
                }}
                onOriginSelect={(place) => {
                  setOriginText(place.label);
                  setOriginPlace(place);
                }}
                onDestinationSelect={(place) => {
                  setDestText(place.label);
                  setDestPlace(place);
                }}
                onSwap={handleSwap}
                onDepartureChange={setDepartureLocal}
                onLoadChange={setLoadLb}
                onIntervalChange={setIntervalMi}
                onSubmit={() => void runAnalysis()}
                onClearTrip={handleClearTrip}
                onSelectPreset={handleSelectPreset}
                isLoading={isLoading}
                loadingStep={loadingStep}
                error={error}
                fieldErrors={fieldErrors}
                analysis={analysis}
                selectedRouteId={selectedRouteId}
                hoveredRouteId={hoveredRouteId}
                onSelectRoute={(id) => {
                  setSelectedRouteId(id);
                  setSelectedCheckpoint(null);
                  setSelectedIncident(null);
                  setFitTrigger((c) => c + 1);
                }}
                onHoverRoute={setHoveredRouteId}
                onOpenComparison={() => setComparisonOpen(true)}
                onShiftDepartureHours={handleShiftDeparture}
                incidentsData={incidentsData}
                loadingIncidents={loadingIncidents}
                onSelectIncident={handleSelectIncidentFromSidebar}
                isDriving={isDriving}
                onStartDrive={handleStartNavigation}
                onStopDrive={handleStopNavigation}
                compactMobile
              />
            </div>
          </div>
        </>
      )}

      {/* Comparison Table Modal */}
      <ComparisonModal
        open={comparisonOpen}
        onClose={() => setComparisonOpen(false)}
        routes={analysis?.routes ?? []}
        selectedRouteId={selectedRouteId}
        onSelectRoute={(id) => {
          setSelectedRouteId(id);
          setSelectedCheckpoint(null);
          setFitTrigger((c) => c + 1);
        }}
      />

      {/* Instant Zero-Auth Recent Trips Drawer (localStorage) */}
      <SavedTripsDrawer
        open={tripsDrawerOpen}
        onClose={() => setTripsDrawerOpen(false)}
        trips={recentTrips}
        onLoadTrip={handleLoadLocalTrip}
        onDeleteTrip={handleDeleteLocalTrip}
        onClearAll={handleClearAllLocalTrips}
      />
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <RoutewiseShell />
    </ErrorBoundary>
  );
}
