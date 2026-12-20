import React, { useEffect, useRef, useState } from 'react';
import {
  AlertOctagon,
  ArrowUpDown,
  AlertTriangle,
  Ban,
  CalendarClock,
  Car,
  ChevronRight,
  CloudLightning,
  ExternalLink,
  Fuel,
  Loader2,
  LocateFixed,
  Navigation,
  Search,
  Square,
  Table2,
  TrafficCone,
} from 'lucide-react';
import {
  CORRIDOR_PRESETS,
  INCIDENT_COLORS,
  INCIDENT_LABELS,
  RISK_COLORS,
  RISK_LABELS,
  RISK_ORDER,
  type AnalyzedRoute,
  type AnalyzeResponse,
  type CheckpointInterval,
  type IncidentsResponse,
  type PlaceSuggestion,
  type RoadIncident,
} from '../types';
import { RiskGlyph } from './RiskGlyph';

interface TripSidebarProps {
  origin: string;
  destination: string;
  departureLocal: string;
  loadLb: string;
  intervalMi: CheckpointInterval;
  onOriginChange: (val: string) => void;
  onDestinationChange: (val: string) => void;
  onOriginSelect: (place: PlaceSuggestion) => void;
  onDestinationSelect: (place: PlaceSuggestion) => void;
  onSwap: () => void;
  onDepartureChange: (val: string) => void;
  onLoadChange: (val: string) => void;
  onIntervalChange: (val: CheckpointInterval) => void;
  onSubmit: () => void;
  onClearTrip: () => void;
  onSelectPreset: (presetIndex: number) => void;
  isLoading: boolean;
  loadingStep: 0 | 1 | 2;
  error: string | null;
  fieldErrors: Record<string, string>;
  analysis: AnalyzeResponse | null;
  selectedRouteId: string | null;
  hoveredRouteId: string | null;
  onSelectRoute: (routeId: string) => void;
  onHoverRoute: (routeId: string | null) => void;
  onOpenComparison: () => void;
  onShiftDepartureHours: (hours: number) => void;
  incidentsData?: IncidentsResponse | null;
  loadingIncidents?: boolean;
  onSelectIncident?: (inc: RoadIncident) => void;
  isDriving?: boolean;
  onStartDrive?: () => void;
  onStopDrive?: () => void;
  compactMobile?: boolean;
}

function formatDuration(min: number): string {
  const h = Math.floor(min / 60);
  const m = Math.round(min % 60);
  return `${h}h ${m.toString().padStart(2, '0')}m`;
}

function usePlaceAutocomplete(query: string, enabled: boolean) {
  const [items, setItems] = useState<PlaceSuggestion[]>([]);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!enabled || query.trim().length < 2) {
      setItems([]);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      try {
        const res = await fetch(
          `/api/geocode?q=${encodeURIComponent(query.trim())}`
        );
        if (!res.ok) return;
        const data = (await res.json()) as { suggestions?: PlaceSuggestion[] };
        if (!cancelled) {
          setItems(data.suggestions ?? []);
        }
      } catch {
        // Ignore transient autocomplete error
      }
    }, 220);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [query, enabled]);

  return { items, open, setOpen };
}

const LOADING_STEPS = ['Finding routes', 'Fetching weather', 'Scoring risk'];

const RouteCard: React.FC<{
  route: AnalyzedRoute;
  isSelected: boolean;
  isHovered: boolean;
  onSelect: () => void;
  onHoverStart: () => void;
  onHoverEnd: () => void;
}> = React.memo(
  ({ route, isSelected, isHovered, onSelect, onHoverStart, onHoverEnd }) => {
    const total = Math.max(route.distance_mi, 1);

    return (
      <button
        type="button"
        onClick={onSelect}
        onMouseEnter={onHoverStart}
        onMouseLeave={onHoverEnd}
        className={`w-full text-left rounded-xl border bg-white p-3.5 transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#12304F] ${
          isSelected
            ? 'border-[#12304F]/40 shadow-[inset_3px_0_0_#12304F,0_4px_16px_rgba(15,23,42,0.09)]'
            : isHovered
            ? 'border-[#CBD4E1] shadow-[0_2px_10px_rgba(15,23,42,0.07)]'
            : 'border-[#E5E9EF] hover:border-[#CBD4E1]'
        }`}
      >
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="text-[14px] font-semibold text-[#0F172A] truncate">
                {route.label}
              </span>
              {route.recommended && (
                <span className="text-[10px] uppercase tracking-[0.06em] font-semibold bg-[#12304F] text-white px-1.5 py-[2px] rounded whitespace-nowrap shrink-0">
                  Recommended
                </span>
              )}
              {route.fastest && (
                <span className="text-[10px] uppercase tracking-[0.06em] font-semibold border border-[#12304F]/35 text-[#12304F] px-1.5 py-[1px] rounded whitespace-nowrap shrink-0">
                  Fastest
                </span>
              )}
              {route.has_no_travel && (
                <span className="text-[10px] uppercase tracking-[0.06em] font-semibold bg-[#6E1D2A] text-white px-1.5 py-[2px] rounded whitespace-nowrap shrink-0">
                  No Travel
                </span>
              )}
            </div>
          </div>
          <span className="font-mono text-[13px] font-semibold text-[#0F172A] tabular-nums shrink-0">
            {formatDuration(route.duration_min)}
          </span>
        </div>

        {/* Distance, Traffic Delay & Arrival */}
        <div className="flex items-center justify-between gap-2 mt-1.5 text-[12px] text-[#5B6778]">
          <div className="flex items-center gap-1.5 font-mono tabular-nums">
            <span>
              {route.distance_mi.toLocaleString(undefined, {
                maximumFractionDigits: 0,
              })}{' '}
              mi
            </span>
            {typeof route.traffic_delay_min === 'number' && route.traffic_delay_min >= 5 && (
              <span className="text-[10px] font-semibold px-1.5 py-[1px] rounded bg-[#FEF3C7] text-[#92400E]">
                +{Math.round(route.traffic_delay_min)}m traffic
              </span>
            )}
          </div>
          <span className="font-mono tabular-nums text-[11px] truncate">
            ETA {route.arrival_local}
          </span>
        </div>

        {/* Segmented bar of miles by risk level */}
        <div
          className="mt-3 h-2 w-full rounded-full overflow-hidden flex bg-[#F0F3F7] gap-[1px] rw-bar-animate"
          role="img"
          aria-label={`Risk breakdown: ${RISK_ORDER.filter(
            (l) => route.miles_by_level[l] > 0
          )
            .map((l) => `${Math.round(route.miles_by_level[l])} mi ${RISK_LABELS[l]}`)
            .join(', ')}`}
        >
          {RISK_ORDER.map((lvl) => {
            const miles = route.miles_by_level[lvl];
            if (!miles || miles <= 0) return null;
            const pct = (miles / total) * 100;
            return (
              <div
                key={lvl}
                title={`${RISK_LABELS[lvl]}: ${miles.toFixed(0)} mi`}
                className={lvl === 'no_travel' ? 'hatch-no-travel h-full' : 'h-full'}
                style={{
                  width: `${Math.max(pct, 1.5)}%`,
                  backgroundColor: lvl === 'no_travel' ? undefined : RISK_COLORS[lvl],
                }}
              />
            );
          })}
        </div>

        {/* Compact risk summary row */}
        <div className="mt-2 flex items-center justify-between text-[11px] text-[#5B6778]">
          <div className="flex items-center gap-2 font-mono tabular-nums">
            {route.miles_by_level.no_travel > 0 && (
              <span className="text-[#6E1D2A] font-semibold">
                {Math.round(route.miles_by_level.no_travel)} NT
              </span>
            )}
            <span>
              {Math.round(route.miles_by_level.severe)}{' '}
              <span className="text-[#8B95A5]">Sev</span>
            </span>
            <span>
              {Math.round(route.miles_by_level.high)}{' '}
              <span className="text-[#8B95A5]">High</span>
            </span>
            <span>
              {Math.round(route.miles_by_level.moderate)}{' '}
              <span className="text-[#8B95A5]">Mod</span>
            </span>
          </div>
          <div className="flex items-center gap-1">
            <RiskGlyph level={route.worst_level} size={9} />
            <span className="font-mono tabular-nums text-[#5B6778]">
              {route.avg_risk !== null ? route.avg_risk.toFixed(2) : 'N/A'}
            </span>
          </div>
        </div>

        {/* One-sentence reasoning on the recommended card */}
        {route.recommended && (
          <p className="mt-2.5 pt-2.5 border-t border-[#F0F3F7] text-[12px] leading-[1.45] text-[#5B6778]">
            {route.explanation}
          </p>
        )}
      </button>
    );
  }
);

RouteCard.displayName = 'RouteCard';

export const TripSidebar: React.FC<TripSidebarProps> = ({
  origin,
  destination,
  departureLocal,
  loadLb,
  intervalMi,
  onOriginChange,
  onDestinationChange,
  onOriginSelect,
  onDestinationSelect,
  onSwap,
  onDepartureChange,
  onLoadChange,
  onIntervalChange,
  onSubmit,
  onClearTrip,
  onSelectPreset,
  isLoading,
  loadingStep,
  error,
  fieldErrors,
  analysis,
  selectedRouteId,
  hoveredRouteId,
  onSelectRoute,
  onHoverRoute,
  onOpenComparison,
  onShiftDepartureHours,
  incidentsData = null,
  loadingIncidents = false,
  onSelectIncident,
  isDriving = false,
  onStartDrive,
  onStopDrive,
  compactMobile = false,
}) => {
  const departureInputRef = useRef<HTMLInputElement>(null);
  const [originFocused, setOriginFocused] = useState(false);
  const [destFocused, setDestFocused] = useState(false);
  const [showShiftOptions, setShowShiftOptions] = useState(false);
  const [locatingOrigin, setLocatingOrigin] = useState(false);
  const [locateError, setLocateError] = useState<string | null>(null);

  const originAc = usePlaceAutocomplete(origin, originFocused);
  const destAc = usePlaceAutocomplete(destination, destFocused);

  const handleUseCurrentLocation = () => {
    setLocateError(null);
    if (!('geolocation' in navigator)) {
      setLocateError('Geolocation is not supported in this browser.');
      return;
    }
    setLocatingOrigin(true);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const lat = pos.coords.latitude;
        const lng = pos.coords.longitude;
        let label = `Current Location (${lat.toFixed(4)}, ${lng.toFixed(4)})`;
        try {
          const res = await fetch(
            `/api/reverse-geocode?lat=${encodeURIComponent(lat)}&lng=${encodeURIComponent(lng)}`
          );
          if (res.ok) {
            const data = (await res.json()) as { label?: string };
            if (data.label) label = data.label;
          }
        } catch {
          // Keep coordinate fallback label
        }
        onOriginSelect({ label, lat, lng });
        setOriginFocused(false);
        originAc.setOpen(false);
        setLocatingOrigin(false);
      },
      (err) => {
        setLocatingOrigin(false);
        if (err.code === err.PERMISSION_DENIED) {
          setLocateError('Location permission denied. Allow access to use current location.');
        } else {
          setLocateError('Unable to detect current location right now.');
        }
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 }
    );
  };

  const recommendedRoute =
    analysis?.routes.find((r) => r.id === analysis.recommended_route_id) ??
    analysis?.routes[0] ??
    null;

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !originFocused && !destFocused) {
      e.preventDefault();
      onSubmit();
    }
  };

  return (
    <div
      className={`flex flex-col bg-white ${
        compactMobile
          ? 'w-full'
          : 'w-[400px] h-full rounded-[16px] border border-[#E5E9EF] shadow-[0_8px_32px_rgba(15,23,42,0.12)] overflow-hidden'
      }`}
    >
      {/* Header Wordmark */}
      {!compactMobile && (
        <div className="px-5 pt-4 pb-3 border-b border-[#F0F3F7] flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-7 h-7 rounded-lg bg-[#12304F] flex items-center justify-center shrink-0">
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <path
                  d="M3 12.5C3 9.5 6.5 9.5 8 8C9.5 6.5 13 6.5 13 3.5"
                  stroke="#FFFFFF"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                />
                <circle cx="3" cy="12.5" r="1.6" fill="#4C9A7A" />
                <circle cx="13" cy="3.5" r="1.6" fill="#FFFFFF" />
              </svg>
            </div>
            <span className="text-[17px] font-semibold tracking-[-0.02em] text-[#0F172A]">
              Routewise
            </span>
          </div>

          {analysis && (
            <button
              type="button"
              onClick={onClearTrip}
              className="text-[12px] font-medium text-[#5B6778] hover:text-[#0F172A] transition-colors whitespace-nowrap"
            >
              New trip
            </button>
          )}
        </div>
      )}

      {/* Scrollable Body */}
      <div className="flex-1 overflow-y-auto rw-scroll px-5 py-4 space-y-5">
        {/* 1. TRIP FORM */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            onSubmit();
          }}
          onKeyDown={handleKeyDown}
          className="space-y-3"
          noValidate
        >
          {/* Origin + Destination + Swap */}
          <div className="relative space-y-2.5">
            {/* Origin */}
            <div className="relative">
              <div className="flex items-center justify-between mb-1">
                <label
                  htmlFor="rw-origin"
                  className="block text-[11px] uppercase tracking-[0.06em] font-medium text-[#8B95A5]"
                >
                  Origin
                </label>
                <button
                  type="button"
                  onClick={handleUseCurrentLocation}
                  disabled={locatingOrigin}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-[#12304F] hover:underline disabled:opacity-60 transition-opacity"
                >
                  {locatingOrigin ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : (
                    <LocateFixed className="w-3 h-3" />
                  )}
                  {locatingOrigin ? 'Locating...' : 'Use current location'}
                </button>
              </div>
              <div className="relative">
                <Search className="w-4 h-4 text-[#8B95A5] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="rw-origin"
                  type="text"
                  value={origin}
                  onChange={(e) => {
                    setLocateError(null);
                    onOriginChange(e.target.value);
                  }}
                  onFocus={() => {
                    setOriginFocused(true);
                    originAc.setOpen(true);
                  }}
                  onBlur={() => {
                    window.setTimeout(() => {
                      setOriginFocused(false);
                      originAc.setOpen(false);
                    }, 160);
                  }}
                  placeholder="City, address, or current location"
                  autoComplete="off"
                  className={`w-full h-[44px] pl-9 pr-10 rounded-[10px] border bg-white text-[14px] text-[#0F172A] placeholder:text-[#8B95A5] transition-shadow focus:outline-none focus:ring-2 focus:ring-[#12304F]/20 focus:border-[#12304F] ${
                    fieldErrors.origin || locateError ? 'border-[#C84B45]' : 'border-[#E5E9EF]'
                  }`}
                />
              </div>
              {fieldErrors.origin && (
                <p className="text-[12px] text-[#C84B45] mt-1">{fieldErrors.origin}</p>
              )}
              {locateError && !fieldErrors.origin && (
                <p className="text-[12px] text-[#C84B45] mt-1">{locateError}</p>
              )}
              {originAc.open && (
                <ul className="absolute z-30 left-0 right-0 mt-1 bg-white border border-[#E5E9EF] rounded-xl shadow-[0_8px_24px_rgba(15,23,42,0.12)] max-h-56 overflow-y-auto py-1">
                  <li>
                    <button
                      type="button"
                      onMouseDown={(e) => {
                        e.preventDefault();
                        handleUseCurrentLocation();
                      }}
                      className="w-full text-left px-3 py-2 text-[13px] font-medium text-[#12304F] hover:bg-[#F0F4F8] transition-colors flex items-center gap-2 border-b border-[#F0F3F7]"
                    >
                      <LocateFixed className="w-3.5 h-3.5 shrink-0" />
                      <span>Use current location (GPS)</span>
                    </button>
                  </li>
                  {originAc.items.map((item, idx) => (
                    <li key={`${item.label}-${idx}`}>
                      <button
                        type="button"
                        onMouseDown={(e) => {
                          e.preventDefault();
                          onOriginSelect(item);
                          setOriginFocused(false);
                          originAc.setOpen(false);
                        }}
                        className="w-full text-left px-3 py-2 text-[13px] text-[#0F172A] hover:bg-[#F6F8FA] transition-colors flex items-center justify-between"
                      >
                        <span className="truncate">{item.label}</span>
                        <span className="font-mono text-[10px] text-[#8B95A5] ml-2 shrink-0">
                          {item.lat.toFixed(1)}, {item.lng.toFixed(1)}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {/* Destination */}
            <div className="relative">
              <label
                htmlFor="rw-dest"
                className="block text-[11px] uppercase tracking-[0.06em] font-medium text-[#8B95A5] mb-1"
              >
                Destination
              </label>
              <div className="relative">
                <Search className="w-4 h-4 text-[#8B95A5] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="rw-dest"
                  type="text"
                  value={destination}
                  onChange={(e) => onDestinationChange(e.target.value)}
                  onFocus={() => {
                    setDestFocused(true);
                    destAc.setOpen(true);
                  }}
                  onBlur={() => {
                    window.setTimeout(() => {
                      setDestFocused(false);
                      destAc.setOpen(false);
                    }, 160);
                  }}
                  placeholder="City or address"
                  autoComplete="off"
                  className={`w-full h-[44px] pl-9 pr-10 rounded-[10px] border bg-white text-[14px] text-[#0F172A] placeholder:text-[#8B95A5] transition-shadow focus:outline-none focus:ring-2 focus:ring-[#12304F]/20 focus:border-[#12304F] ${
                    fieldErrors.destination ? 'border-[#C84B45]' : 'border-[#E5E9EF]'
                  }`}
                />
              </div>
              {fieldErrors.destination && (
                <p className="text-[12px] text-[#C84B45] mt-1">
                  {fieldErrors.destination}
                </p>
              )}
              {destAc.open && destAc.items.length > 0 && (
                <ul className="absolute z-30 left-0 right-0 mt-1 bg-white border border-[#E5E9EF] rounded-xl shadow-[0_8px_24px_rgba(15,23,42,0.12)] max-h-52 overflow-y-auto py-1">
                  {destAc.items.map((item, idx) => (
                    <li key={`${item.label}-${idx}`}>
                      <button
                        type="button"
                        onMouseDown={(e) => {
                          e.preventDefault();
                          onDestinationSelect(item);
                          setDestFocused(false);
                          destAc.setOpen(false);
                        }}
                        className="w-full text-left px-3 py-2 text-[13px] text-[#0F172A] hover:bg-[#F6F8FA] transition-colors flex items-center justify-between"
                      >
                        <span className="truncate">{item.label}</span>
                        <span className="font-mono text-[10px] text-[#8B95A5] ml-2 shrink-0">
                          {item.lat.toFixed(1)}, {item.lng.toFixed(1)}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {/* Swap Button */}
            <button
              type="button"
              onClick={onSwap}
              aria-label="Swap origin and destination"
              title="Swap origin and destination"
              className="absolute right-2.5 top-[50%] -translate-y-[8px] w-7 h-7 rounded-lg bg-[#F6F8FA] border border-[#E5E9EF] flex items-center justify-center text-[#5B6778] hover:text-[#0F172A] hover:bg-[#EDF1F5] active:scale-95 transition-all z-10"
            >
              <ArrowUpDown className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Departure Date/Time */}
          <div>
            <label
              htmlFor="rw-departure"
              className="block text-[11px] uppercase tracking-[0.06em] font-medium text-[#8B95A5] mb-1"
            >
              Departure
            </label>
            <input
              ref={departureInputRef}
              id="rw-departure"
              type="datetime-local"
              value={departureLocal}
              onChange={(e) => onDepartureChange(e.target.value)}
              className="w-full h-[44px] px-3 rounded-[10px] border border-[#E5E9EF] bg-white font-mono text-[13px] text-[#0F172A] tabular-nums focus:outline-none focus:ring-2 focus:ring-[#12304F]/20 focus:border-[#12304F]"
            />
          </div>

          {/* Load weight + Checkpoint interval */}
          <div className="grid grid-cols-[1fr_1fr] gap-2.5">
            <div>
              <label
                htmlFor="rw-load"
                className="block text-[11px] uppercase tracking-[0.06em] font-medium text-[#8B95A5] mb-1"
              >
                Load weight
              </label>
              <div className="relative">
                <input
                  id="rw-load"
                  type="number"
                  min={0}
                  max={80000}
                  step={500}
                  value={loadLb}
                  onChange={(e) => onLoadChange(e.target.value)}
                  className={`w-full h-[44px] pl-3 pr-9 rounded-[10px] border bg-white font-mono text-[13px] text-[#0F172A] tabular-nums focus:outline-none focus:ring-2 focus:ring-[#12304F]/20 focus:border-[#12304F] ${
                    fieldErrors.load_lb ? 'border-[#C84B45]' : 'border-[#E5E9EF]'
                  }`}
                />
                <span className="font-mono text-[12px] text-[#8B95A5] absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none">
                  lb
                </span>
              </div>
              {fieldErrors.load_lb && (
                <p className="text-[11px] text-[#C84B45] mt-1">{fieldErrors.load_lb}</p>
              )}
            </div>

            <div>
              <span className="block text-[11px] uppercase tracking-[0.06em] font-medium text-[#8B95A5] mb-1">
                Interval (mi)
              </span>
              <div
                className="h-[44px] p-1 rounded-[10px] bg-[#F6F8FA] border border-[#E5E9EF] grid grid-cols-3 gap-1"
                role="radiogroup"
                aria-label="Checkpoint interval in miles"
              >
                {([10, 25, 50] as CheckpointInterval[]).map((val) => {
                  const active = intervalMi === val;
                  return (
                    <button
                      key={val}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      onClick={() => onIntervalChange(val)}
                      className={`rounded-[7px] font-mono text-[13px] font-medium tabular-nums transition-all duration-150 ${
                        active
                          ? 'bg-white text-[#12304F] shadow-[0_1px_3px_rgba(15,23,42,0.1)]'
                          : 'text-[#5B6778] hover:text-[#0F172A]'
                      }`}
                    >
                      {val}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Primary Action */}
          <button
            type="submit"
            disabled={isLoading}
            className="w-full h-[44px] rounded-[10px] bg-[#12304F] text-white text-[14px] font-medium hover:bg-[#0E2640] active:scale-[0.99] disabled:opacity-60 disabled:cursor-not-allowed transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#12304F] focus-visible:ring-offset-2"
          >
            {isLoading ? 'Analyzing corridor...' : 'Analyze routes'}
          </button>
        </form>

        {/* Inline Error */}
        {error && (
          <div
            role="alert"
            className="rounded-xl border border-[#C84B45]/35 bg-[#FDF4F3] p-3 text-[13px] text-[#7A2320] flex items-start justify-between gap-2"
          >
            <div className="flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-[#C84B45]" />
              <span>{error}</span>
            </div>
            <button
              type="button"
              onClick={onSubmit}
              className="text-[12px] font-semibold underline shrink-0"
            >
              Retry
            </button>
          </div>
        )}

        {/* Partial / Warning Notices */}
        {!isLoading && analysis && analysis.warnings.length > 0 && (
          <div className="rounded-xl border border-[#D9B44A]/45 bg-[#FBF8EE] px-3 py-2.5 text-[12px] text-[#6B5414] space-y-1">
            {analysis.warnings.map((w, i) => (
              <p key={i}>{w}</p>
            ))}
          </div>
        )}

        {/* "No safe route" Banner */}
        {!isLoading && analysis?.all_no_travel && (
          <div
            role="alert"
            className="rounded-xl border border-[#6E1D2A]/40 bg-[#FAF2F3] p-3.5 space-y-2.5"
          >
            <div className="flex items-start gap-2.5">
              <RiskGlyph level="no_travel" size={14} className="mt-0.5" />
              <p className="text-[13px] leading-[1.45] font-medium text-[#52141E]">
                Every route has No Travel conditions at this departure time. Try leaving later.
              </p>
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              <button
                type="button"
                onClick={() => {
                  setShowShiftOptions(true);
                  departureInputRef.current?.focus();
                  departureInputRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#6E1D2A] text-white text-[12px] font-medium hover:bg-[#581621] transition-colors"
              >
                <CalendarClock className="w-3.5 h-3.5" />
                Change departure time
              </button>
              {showShiftOptions && (
                <>
                  <button
                    type="button"
                    onClick={() => onShiftDepartureHours(6)}
                    className="px-2.5 py-1.5 rounded-lg border border-[#6E1D2A]/30 bg-white text-[12px] font-mono font-medium text-[#6E1D2A] hover:bg-[#FDF6F7]"
                  >
                    +6h
                  </button>
                  <button
                    type="button"
                    onClick={() => onShiftDepartureHours(12)}
                    className="px-2.5 py-1.5 rounded-lg border border-[#6E1D2A]/30 bg-white text-[12px] font-mono font-medium text-[#6E1D2A] hover:bg-[#FDF6F7]"
                  >
                    +12h
                  </button>
                </>
              )}
            </div>
          </div>
        )}

        {/* LOADING STATE */}
        {isLoading && (
          <div className="space-y-3 pt-1 rw-fade-in">
            <div className="space-y-2">
              <div className="h-1 w-full bg-[#F0F3F7] rounded-full overflow-hidden">
                <div
                  className="h-full bg-[#12304F] rounded-full transition-all duration-500"
                  style={{ width: `${((loadingStep + 1) / 3) * 100}%` }}
                />
              </div>
              <div className="flex items-center justify-between text-[11px] font-medium">
                {LOADING_STEPS.map((label, idx) => (
                  <span
                    key={label}
                    className={
                      idx === loadingStep
                        ? 'text-[#12304F] font-semibold'
                        : idx < loadingStep
                        ? 'text-[#4C9A7A]'
                        : 'text-[#8B95A5]'
                    }
                  >
                    {label}
                  </span>
                ))}
              </div>
            </div>

            {[0, 1, 2].map((i) => (
              <div
                key={i}
                className="rounded-xl border border-[#E5E9EF] p-3.5 space-y-2.5 animate-pulse"
              >
                <div className="flex justify-between">
                  <div className="h-4 w-32 bg-[#EDF1F5] rounded" />
                  <div className="h-4 w-16 bg-[#EDF1F5] rounded" />
                </div>
                <div className="flex justify-between">
                  <div className="h-3 w-16 bg-[#F3F5F8] rounded" />
                  <div className="h-3 w-28 bg-[#F3F5F8] rounded" />
                </div>
                <div className="h-2 w-full bg-[#EDF1F5] rounded-full" />
              </div>
            ))}
          </div>
        )}

        {/* EMPTY STATE */}
        {!isLoading && !analysis && !error && (
          <div className="pt-2 border-t border-[#F0F3F7] space-y-3">
            <p className="text-[13px] leading-[1.5] text-[#5B6778]">
              Enter an origin, destination, and load weight to score weather exposure along up to three highway corridors.
            </p>
            <div className="space-y-1.5">
              <div className="text-[11px] uppercase tracking-[0.06em] font-medium text-[#8B95A5]">
                Sample corridors
              </div>
              {CORRIDOR_PRESETS.map((preset, idx) => (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => onSelectPreset(idx)}
                  className="w-full flex items-center justify-between px-3 py-2.5 rounded-xl border border-[#E5E9EF] bg-[#F6F8FA] hover:bg-white hover:border-[#CBD4E1] transition-colors text-left"
                >
                  <div>
                    <div className="text-[13px] font-medium text-[#0F172A]">
                      {preset.label}
                    </div>
                    <div className="font-mono text-[11px] text-[#5B6778] tabular-nums">
                      {preset.load_lb.toLocaleString()} lb
                    </div>
                  </div>
                  <ChevronRight className="w-4 h-4 text-[#8B95A5]" />
                </button>
              ))}
            </div>
          </div>
        )}

        {/* RESULTS: RECOMMENDED SUMMARY + 3 ROUTE CARDS + COMPARISON TOGGLE */}
        {!isLoading && analysis && recommendedRoute && (
          <div className="space-y-4 pt-1 rw-fade-in">
            {/* Recommended Route Summary */}
            <div className="pt-4 border-t border-[#F0F3F7]">
              <div className="flex items-center justify-between mb-2">
                <span className="text-[11px] uppercase tracking-[0.06em] font-semibold text-[#8B95A5]">
                  Recommended Summary
                </span>
                <span className="font-mono text-[11px] text-[#5B6778] tabular-nums">
                  {analysis.load_lb.toLocaleString()} lb · {analysis.interval_mi} mi steps
                </span>
              </div>
              <div className="grid grid-cols-2 gap-x-4 gap-y-2.5">
                <div>
                  <div className="font-mono text-[26px] font-semibold text-[#0F172A] tracking-[-0.03em] leading-none tabular-nums">
                    {formatDuration(recommendedRoute.duration_min)}
                  </div>
                  <div className="text-[12px] text-[#5B6778] mt-1">
                    {recommendedRoute.distance_mi.toLocaleString(undefined, {
                      maximumFractionDigits: 0,
                    })}{' '}
                    mi · {recommendedRoute.label}
                  </div>
                </div>
                <div className="text-right">
                  <div className="font-mono text-[26px] font-semibold text-[#0F172A] tracking-[-0.03em] leading-none tabular-nums">
                    {recommendedRoute.avg_risk !== null
                      ? recommendedRoute.avg_risk.toFixed(2)
                      : 'N/A'}
                  </div>
                  <div className="text-[12px] text-[#5B6778] mt-1 inline-flex items-center gap-1 justify-end">
                    <RiskGlyph level={recommendedRoute.worst_level} size={10} />
                    Avg risk · {RISK_LABELS[recommendedRoute.worst_level]} max
                  </div>
                </div>
              </div>

              {/* Start / Exit Full-Screen Live Navigation */}
              {onStartDrive && (
                <div className="mt-3.5 space-y-1.5">
                  <button
                    type="button"
                    onClick={isDriving ? onStopDrive : onStartDrive}
                    className={`w-full h-11 rounded-[10px] text-[13px] font-semibold flex items-center justify-center gap-2 transition-all duration-150 ${
                      isDriving
                        ? 'bg-[#FDF4F3] border border-[#C84B45]/40 text-[#991B1B] hover:bg-[#FEE2E2]'
                        : 'bg-[#12304F] text-white hover:bg-[#0E2640] shadow-[0_4px_14px_rgba(18,48,79,0.22)]'
                    }`}
                  >
                    {isDriving ? (
                      <>
                        <Square className="w-3.5 h-3.5 fill-current" />
                        Exit live navigation
                      </>
                    ) : (
                      <>
                        <Navigation className="w-4 h-4" />
                        Start live navigation
                      </>
                    )}
                  </button>
                  {!isDriving && (
                    <p className="text-[11px] text-[#8B95A5] text-center">
                      Full-screen real-time GPS with your 3D DAF XF105 truck
                    </p>
                  )}
                </div>
              )}
            </div>

            {/* Live Road Conditions, Traffic, Construction & Accidents */}
            <div className="pt-3 border-t border-[#F0F3F7] space-y-2.5">
              <div className="flex items-center justify-between">
                <h2 className="text-[11px] uppercase tracking-[0.06em] font-semibold text-[#8B95A5]">
                  Live Road Alerts
                </h2>
                {loadingIncidents ? (
                  <span className="inline-flex items-center gap-1 text-[11px] text-[#5B6778]">
                    <Loader2 className="w-3 h-3 animate-spin" />
                    Scanning...
                  </span>
                ) : (
                  <span className="font-mono text-[10px] text-[#8B95A5] tabular-nums">
                    {incidentsData ? `${incidentsData.incidents.length} items` : ''}
                  </span>
                )}
              </div>

              {incidentsData?.corridor_summary && (
                <p className="text-[12px] leading-[1.45] text-[#475569] bg-[#F6F8FA] border border-[#E5E9EF] rounded-xl px-3 py-2">
                  {incidentsData.corridor_summary}
                </p>
              )}

              {loadingIncidents && !incidentsData && (
                <div className="space-y-2 animate-pulse">
                  <div className="h-11 rounded-xl bg-[#F3F5F8]" />
                  <div className="h-11 rounded-xl bg-[#F3F5F8]" />
                </div>
              )}

              {!loadingIncidents &&
                incidentsData &&
                incidentsData.incidents.length === 0 && (
                  <div className="rounded-xl border border-[#E5E9EF] bg-[#F8FAFC] px-3 py-2.5 text-[12px] text-[#5B6778]">
                    No active accidents, closures, or work zones reported on this route right now. Live traffic colors remain visible on the map.
                  </div>
                )}

              {incidentsData && incidentsData.incidents.length > 0 && (
                <div className="space-y-1.5 max-h-[220px] overflow-y-auto rw-scroll pr-0.5">
                  {incidentsData.incidents.map((inc) => {
                    const color = INCIDENT_COLORS[inc.type];
                    const IconComp =
                      inc.type === 'accident'
                        ? AlertOctagon
                        : inc.type === 'construction'
                        ? TrafficCone
                        : inc.type === 'closure'
                        ? Ban
                        : inc.type === 'traffic_jam'
                        ? Car
                        : inc.type === 'rest_area'
                        ? Fuel
                        : CloudLightning;
                    return (
                      <button
                        key={inc.id}
                        type="button"
                        onClick={() => onSelectIncident?.(inc)}
                        className="w-full text-left flex items-start gap-2.5 px-2.5 py-2 rounded-xl border border-[#E5E9EF] bg-white hover:bg-[#F6F8FA] hover:border-[#CBD4E1] transition-colors"
                      >
                        <span
                          className="w-6 h-6 rounded-full text-white flex items-center justify-center shrink-0 mt-0.5"
                          style={{ backgroundColor: color }}
                        >
                          <IconComp className="w-3 h-3" />
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-1.5">
                            <span
                              className="text-[10px] uppercase tracking-[0.05em] font-semibold"
                              style={{ color }}
                            >
                              {INCIDENT_LABELS[inc.type]}
                            </span>
                            {inc.mile !== null && (
                              <span className="font-mono text-[10px] text-[#8B95A5] tabular-nums shrink-0">
                                Mi {inc.mile.toFixed(0)}
                              </span>
                            )}
                          </div>
                          <div className="text-[12px] font-medium text-[#0F172A] truncate">
                            {inc.title}
                          </div>
                          {inc.source_url && (
                            <span className="inline-flex items-center gap-0.5 text-[10px] text-[#5B6778] mt-0.5">
                              {inc.source_title || 'Report'}
                              <ExternalLink className="w-2.5 h-2.5" />
                            </span>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* 3 Route Cards */}
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <h2 className="text-[11px] uppercase tracking-[0.06em] font-semibold text-[#8B95A5]">
                  Corridor options ({analysis.routes.length})
                </h2>
                <button
                  type="button"
                  onClick={onOpenComparison}
                  className="inline-flex items-center gap-1 text-[12px] font-medium text-[#12304F] hover:underline"
                >
                  <Table2 className="w-3.5 h-3.5" />
                  Compare all
                </button>
              </div>

              {analysis.routes.map((route) => (
                <RouteCard
                  key={route.id}
                  route={route}
                  isSelected={route.id === selectedRouteId}
                  isHovered={route.id === hoveredRouteId}
                  onSelect={() => onSelectRoute(route.id)}
                  onHoverStart={() => onHoverRoute(route.id)}
                  onHoverEnd={() => onHoverRoute(null)}
                />
              ))}
            </div>

            {/* Bottom Compare Table Toggle */}
            <button
              type="button"
              onClick={onOpenComparison}
              className="w-full h-10 rounded-xl border border-[#E5E9EF] bg-[#F6F8FA] hover:bg-[#EDF1F5] text-[13px] font-medium text-[#0F172A] flex items-center justify-center gap-2 transition-colors"
            >
              <Table2 className="w-4 h-4 text-[#5B6778]" />
              Open comparison table
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
