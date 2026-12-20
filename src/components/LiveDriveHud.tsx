import React from 'react';
import {
  AlertOctagon,
  Ban,
  Car,
  CloudLightning,
  Crosshair,
  Gauge,
  Navigation,
  Pause,
  Play,
  RotateCcw,
  Square,
  TrafficCone,
  Wind,
} from 'lucide-react';
import {
  INCIDENT_COLORS,
  RISK_LABELS,
  type AnalyzedRoute,
  type Checkpoint,
  type RoadIncident,
} from '../types';
import { RiskGlyph } from './RiskGlyph';

export type DriveSpeedMultiplier = 1 | 10 | 60 | 300;
export type NavigationMode = 'gps' | 'sim';

interface LiveDriveHudProps {
  route: AnalyzedRoute;
  mode: NavigationMode;
  currentMile: number;
  currentSpeedMph: number;
  speedReason: string | null;
  currentCheckpoint: Checkpoint | null;
  upcomingAlert: { incident: RoadIncident; distanceAheadMi: number } | null;
  isPaused: boolean;
  isFinished: boolean;
  speedMultiplier: DriveSpeedMultiplier;
  autoFollow: boolean;
  gpsStatus: 'locating' | 'active' | 'off_route' | 'denied' | 'error';
  gpsAccuracyM?: number | null;
  gpsDistOffRouteMi?: number | null;
  elapsedSec: number;
  onTogglePause: () => void;
  onStop: () => void;
  onReset: () => void;
  onChangeMultiplier: (m: DriveSpeedMultiplier) => void;
  onToggleFollow: () => void;
  onChangeMode: (mode: NavigationMode) => void;
  onSeekMile: (mile: number) => void;
  className?: string;
}

function formatRemainingTime(milesLeft: number, speedMph: number, fallbackDurationMin: number, totalMi: number): string {
  if (milesLeft <= 0.15) return 'Arrived';
  const effectiveSpeed = speedMph >= 5 ? speedMph : Math.max(35, totalMi / Math.max(fallbackDurationMin / 60, 0.25));
  const hours = milesLeft / effectiveSpeed;
  const totalMin = Math.round(hours * 60);
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  if (h === 0) return `${m}m`;
  return `${h}h ${m.toString().padStart(2, '0')}m`;
}

function formatElapsed(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
  return `${m}:${String(r).padStart(2, '0')}`;
}

function IncidentMiniIcon({ type }: { type: RoadIncident['type'] }) {
  const color = INCIDENT_COLORS[type];
  const cls = 'w-3.5 h-3.5 shrink-0';
  if (type === 'accident') return <AlertOctagon className={cls} style={{ color }} />;
  if (type === 'construction') return <TrafficCone className={cls} style={{ color }} />;
  if (type === 'closure') return <Ban className={cls} style={{ color }} />;
  if (type === 'traffic_jam') return <Car className={cls} style={{ color }} />;
  return <CloudLightning className={cls} style={{ color }} />;
}

export const LiveDriveHud: React.FC<LiveDriveHudProps> = ({
  route,
  mode,
  currentMile,
  currentSpeedMph,
  speedReason,
  currentCheckpoint,
  upcomingAlert,
  isPaused,
  isFinished,
  speedMultiplier,
  autoFollow,
  gpsStatus,
  gpsAccuracyM = null,
  gpsDistOffRouteMi = null,
  elapsedSec,
  onTogglePause,
  onStop,
  onReset,
  onChangeMultiplier,
  onToggleFollow,
  onChangeMode,
  onSeekMile,
  className = '',
}) => {
  const pct = Math.min(100, Math.max(0, (currentMile / Math.max(route.distance_mi, 1)) * 100));
  const remainingMi = Math.max(0, route.distance_mi - currentMile);
  const multipliers: DriveSpeedMultiplier[] = [1, 10, 60, 300];
  const isRealGps = mode === 'gps';

  const statusText = isFinished
    ? 'Arrived at destination'
    : isRealGps
    ? gpsStatus === 'locating'
      ? 'Requesting live GPS...'
      : gpsStatus === 'denied'
      ? 'GPS permission denied'
      : gpsStatus === 'error'
      ? 'GPS unavailable'
      : gpsStatus === 'off_route'
      ? currentSpeedMph < 2
        ? `Stationary at your location${gpsDistOffRouteMi ? ` (${gpsDistOffRouteMi.toFixed(0)} mi from route)` : ''}`
        : `Live GPS (${gpsDistOffRouteMi ? `${gpsDistOffRouteMi.toFixed(0)} mi off route` : 'tracking'})`
      : currentSpeedMph < 2
      ? 'Live GPS · Stationary (0 mph)'
      : 'Live GPS tracking'
    : isPaused
    ? `Demo paused · ${speedMultiplier}×`
    : speedMultiplier === 1
    ? 'Real-time preview (1×)'
    : `Demo preview (${speedMultiplier}×)`;

  const displaySpeed = isFinished || (!isRealGps && isPaused) ? 0 : Math.round(currentSpeedMph);

  return (
    <div
      className={`bg-white border border-[#E5E9EF] rounded-[22px] shadow-[0_12px_40px_rgba(15,23,42,0.18)] px-4 py-3 text-[#0F172A] rw-fade-in ${className}`}
    >
      {/* Main Google Maps–style bottom bar */}
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-3 min-w-0">
          {/* Speedometer */}
          <div className="flex items-baseline gap-1 shrink-0 min-w-[66px]">
            <span className="font-mono text-[26px] font-semibold leading-none tracking-[-0.03em] tabular-nums text-[#0F172A]">
              {displaySpeed}
            </span>
            <span className="font-mono text-[10px] uppercase text-[#8B95A5]">mph</span>
          </div>

          <div className="h-7 w-px bg-[#E5E9EF] hidden sm:block" />

          {/* Status, Route & Real Clock */}
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span
                className={`w-2 h-2 rounded-full shrink-0 ${
                  isRealGps && (gpsStatus === 'active' || gpsStatus === 'off_route')
                    ? 'bg-[#2563EB] animate-pulse'
                    : isRealGps && (gpsStatus === 'denied' || gpsStatus === 'error')
                    ? 'bg-[#C84B45]'
                    : isPaused
                    ? 'bg-[#D9B44A]'
                    : 'bg-[#4C9A7A] animate-pulse'
                }`}
              />
              <span className="text-[13px] font-semibold text-[#0F172A] truncate">
                {statusText}
              </span>
            </div>
            <div className="font-mono text-[11px] text-[#5B6778] tabular-nums truncate">
              {isRealGps && gpsStatus === 'off_route' ? (
                <>
                  Real time {formatElapsed(elapsedSec)}
                  {gpsAccuracyM ? ` · ±${Math.round(gpsAccuracyM)}m GPS` : ''}
                  {' · '}Route: {route.distance_mi.toFixed(0)} mi
                </>
              ) : (
                <>
                  {remainingMi.toFixed(1)} mi left · ETA{' '}
                  {formatRemainingTime(remainingMi, currentSpeedMph, route.duration_min, route.distance_mi)}
                  {' · '}
                  {formatElapsed(elapsedSec)} elapsed
                </>
              )}
            </div>
          </div>
        </div>

        {/* Right Controls */}
        <div className="flex items-center gap-1.5 shrink-0 flex-wrap justify-end">
          {/* Live GPS vs Demo Mode toggle */}
          <div className="flex items-center bg-[#F6F8FA] border border-[#E5E9EF] rounded-lg p-0.5">
            <button
              type="button"
              onClick={() => onChangeMode('gps')}
              className={`h-7 px-2.5 rounded-md text-[11px] font-semibold inline-flex items-center gap-1 transition-colors ${
                isRealGps
                  ? 'bg-[#12304F] text-white shadow-[0_1px_2px_rgba(15,23,42,0.12)]'
                  : 'text-[#5B6778] hover:text-[#0F172A]'
              }`}
            >
              <Navigation className="w-3 h-3" />
              Live GPS
            </button>
            <button
              type="button"
              onClick={() => onChangeMode('sim')}
              className={`h-7 px-2.5 rounded-md text-[11px] font-semibold transition-colors ${
                !isRealGps
                  ? 'bg-[#12304F] text-white shadow-[0_1px_2px_rgba(15,23,42,0.12)]'
                  : 'text-[#5B6778] hover:text-[#0F172A]'
              }`}
            >
              Simulate
            </button>
          </div>

          {/* Demo Controls (only shown in Simulate mode) */}
          {!isRealGps && (
            <>
              <button
                type="button"
                onClick={isFinished ? onReset : onTogglePause}
                aria-label={isFinished ? 'Restart preview' : isPaused ? 'Play preview' : 'Pause preview'}
                className="w-8 h-8 rounded-lg bg-[#12304F] text-white flex items-center justify-center hover:bg-[#0E2640] active:scale-95 transition-all shrink-0"
              >
                {isFinished ? (
                  <RotateCcw className="w-3.5 h-3.5" />
                ) : isPaused ? (
                  <Play className="w-3.5 h-3.5 ml-0.5" />
                ) : (
                  <Pause className="w-3.5 h-3.5" />
                )}
              </button>

              <div
                className="hidden sm:flex items-center bg-[#F6F8FA] border border-[#E5E9EF] rounded-lg p-0.5"
                title="Preview playback speed (1× is real-time driving)"
              >
                {multipliers.map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => onChangeMultiplier(m)}
                    className={`px-1.5 py-1 rounded-md font-mono text-[10px] font-semibold tabular-nums transition-colors ${
                      speedMultiplier === m
                        ? 'bg-white text-[#12304F] shadow-[0_1px_2px_rgba(15,23,42,0.1)]'
                        : 'text-[#5B6778] hover:text-[#0F172A]'
                    }`}
                  >
                    {m}×
                  </button>
                ))}
              </div>
            </>
          )}

          {/* Re-center on truck */}
          <button
            type="button"
            onClick={onToggleFollow}
            title={autoFollow ? 'Camera locked to truck' : 'Re-center on truck'}
            aria-label="Re-center camera on truck"
            className={`h-8 w-8 rounded-lg border flex items-center justify-center transition-colors ${
              autoFollow
                ? 'bg-[#F0F4F8] text-[#12304F] border-[#12304F]/35'
                : 'bg-white text-[#5B6778] border-[#E5E9EF] hover:bg-[#F6F8FA]'
            }`}
          >
            <Crosshair className="w-3.5 h-3.5" />
          </button>

          {/* Exit navigation */}
          <button
            type="button"
            onClick={onStop}
            className="h-8 px-3 rounded-lg bg-[#FDF4F3] border border-[#C84B45]/35 hover:bg-[#FEE2E2] text-[#991B1B] text-[11px] font-semibold inline-flex items-center gap-1 transition-colors"
          >
            <Square className="w-3 h-3 fill-current" />
            Exit
          </button>
        </div>
      </div>

      {/* Scrubbable Route Progress (in Simulate mode or when on route) */}
      {(!isRealGps || gpsStatus === 'active') && (
        <div className="mt-2.5 flex items-center gap-2.5">
          <div className="relative flex-1 h-4 flex items-center">
            <div className="absolute inset-x-0 h-1.5 rounded-full bg-[#E5E9EF]" />
            <div
              className="absolute left-0 h-1.5 rounded-full bg-[#12304F] transition-[width] duration-75"
              style={{ width: `${pct}%` }}
            />
            {!isRealGps && (
              <input
                type="range"
                min={0}
                max={route.distance_mi}
                step={Math.max(0.2, route.distance_mi / 500)}
                value={currentMile}
                onChange={(e) => onSeekMile(Number(e.target.value))}
                aria-label="Scrub truck position along route"
                className="rw-slider relative z-10 w-full opacity-0 hover:opacity-100 cursor-pointer"
              />
            )}
          </div>
          <span className="font-mono text-[10px] font-semibold text-[#5B6778] tabular-nums w-9 text-right">
            {Math.round(pct)}%
          </span>
        </div>
      )}

      {/* Conditions & Upcoming Alert Row */}
      <div className="mt-2 pt-2 border-t border-[#F0F3F7] flex items-center justify-between gap-2 flex-wrap text-[11px]">
        <div className="flex items-center gap-3 min-w-0 flex-wrap">
          {currentCheckpoint && (
            <div className="inline-flex items-center gap-1.5 text-[#0F172A]">
              <RiskGlyph level={currentCheckpoint.level} size={9} />
              <span className="font-medium">{RISK_LABELS[currentCheckpoint.level]}</span>
              {currentCheckpoint.wind_mph !== null && (
                <span className="font-mono text-[#5B6778] inline-flex items-center gap-0.5 tabular-nums">
                  <Wind className="w-3 h-3 text-[#8B95A5]" />
                  {Math.round(currentCheckpoint.wind_mph)} mph
                </span>
              )}
            </div>
          )}

          {!isRealGps && speedReason && !isPaused && !isFinished && (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#FBF4E6] border border-[#D97706]/30 text-[#92400E] font-medium">
              <Gauge className="w-3 h-3" />
              {speedReason}
            </span>
          )}
        </div>

        {upcomingAlert ? (
          <div className="inline-flex items-center gap-1.5 text-[#0F172A] min-w-0 max-w-[340px]">
            <IncidentMiniIcon type={upcomingAlert.incident.type} />
            <span className="truncate font-medium">{upcomingAlert.incident.title}</span>
            <span className="font-mono text-[10px] text-[#5B6778] tabular-nums shrink-0">
              {upcomingAlert.distanceAheadMi < 0.3
                ? 'NOW'
                : `${upcomingAlert.distanceAheadMi.toFixed(1)} mi`}
            </span>
          </div>
        ) : (
          <span className="text-[#4C9A7A] font-medium">
            {isRealGps && gpsStatus === 'off_route'
              ? 'Switch to Simulate to preview truck on corridor'
              : 'No alerts ahead'}
          </span>
        )}
      </div>
    </div>
  );
};
