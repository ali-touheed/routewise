import React, { useMemo } from 'react';
import { Pause, Play, ChevronDown } from 'lucide-react';
import type { HeatmapLayerMode } from '../types';

interface TimelineDockProps {
  hourOffset: number;
  onHourChange: (hour: number) => void;
  isPlaying: boolean;
  onTogglePlay: () => void;
  layerMode: HeatmapLayerMode;
  onLayerChange: (mode: HeatmapLayerMode) => void;
  baseTimestampUtc: string | null;
  loadingHeatmap?: boolean;
  className?: string;
}

const TICKS = [0, 12, 24, 36, 48];

const LAYER_LABELS: Record<HeatmapLayerMode, string> = {
  overall: 'Overall risk',
  wind: 'Wind',
  rain: 'Rain',
  snow: 'Snow',
};

export const TimelineDock: React.FC<TimelineDockProps> = ({
  hourOffset,
  onHourChange,
  isPlaying,
  onTogglePlay,
  layerMode,
  onLayerChange,
  baseTimestampUtc,
  loadingHeatmap = false,
  className = '',
}) => {
  const formattedTime = useMemo(() => {
    const base = baseTimestampUtc ? new Date(baseTimestampUtc) : new Date();
    const t = new Date(base.getTime() + hourOffset * 3600 * 1000);
    const dayStr = t.toLocaleDateString('en-US', { weekday: 'short' });
    const timeStr = t.toLocaleTimeString('en-US', {
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    });
    return `${dayStr} ${timeStr}`;
  }, [baseTimestampUtc, hourOffset]);

  const pct = (hourOffset / 48) * 100;

  return (
    <div
      className={`bg-white border border-[#E5E9EF] rounded-[20px] shadow-[0_8px_28px_rgba(15,23,42,0.12)] px-4 py-3 flex items-center gap-4 select-none ${className}`}
    >
      {/* Play / Pause Forecast Preview */}
      <button
        type="button"
        onClick={onTogglePlay}
        aria-label={isPlaying ? 'Pause weather forecast preview' : 'Preview 48-hour weather forecast'}
        title={isPlaying ? 'Pause weather forecast preview' : 'Preview 48-hour weather forecast'}
        className="w-9 h-9 rounded-full bg-[#F0F4F8] border border-[#12304F]/20 text-[#12304F] flex items-center justify-center shrink-0 hover:bg-[#12304F] hover:text-white active:scale-95 transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#12304F] focus-visible:ring-offset-2"
      >
        {isPlaying ? (
          <Pause className="w-4 h-4 fill-current" />
        ) : (
          <Play className="w-4 h-4 fill-current ml-0.5" />
        )}
      </button>

      {/* Current forecast time readout */}
      <div className="shrink-0 min-w-[126px] hidden sm:block">
        <div className="text-[10px] uppercase tracking-[0.06em] font-semibold text-[#8B95A5] leading-tight">
          Weather preview {hourOffset === 0 ? '· +0h' : `· +${hourOffset}h`}
        </div>
        <div className="font-mono text-[13px] font-medium text-[#0F172A] tabular-nums leading-tight mt-0.5">
          {formattedTime}
        </div>
      </div>

      {/* Slider with cleanly spaced 12h ticks and floating tooltip above thumb */}
      <div className="flex-1 min-w-[180px] relative pt-1 pb-4">
        {/* Tooltip positioned over thumb */}
        <div
          className="absolute -top-7 pointer-events-none transition-[left] duration-75"
          style={{
            left: `calc(${pct}% + ${8 - pct * 0.16}px)`,
            transform: 'translateX(-50%)',
          }}
        >
          <div className="bg-white border border-[#E5E9EF] shadow-[0_4px_12px_rgba(15,23,42,0.12)] rounded-md px-2 py-0.5 font-mono text-[11px] font-medium text-[#0F172A] whitespace-nowrap tabular-nums">
            {hourOffset === 0 ? 'Now' : `+${hourOffset}h`} · {formattedTime.split(' ').slice(1).join(' ')}
          </div>
        </div>

        {/* Track */}
        <div className="relative flex items-center h-5">
          <div className="absolute left-0 right-0 h-1 bg-[#E5E9EF] rounded-full overflow-hidden">
            <div
              className="h-full bg-[#12304F] rounded-full"
              style={{ width: `${pct}%` }}
            />
          </div>

          <input
            type="range"
            min={0}
            max={48}
            step={1}
            value={hourOffset}
            onChange={(e) => onHourChange(Number(e.target.value))}
            aria-label="Weather forecast preview hour offset from 0 to 48 hours"
            className="rw-slider relative z-10 w-full m-0"
          />
        </div>

        {/* Cleanly spaced 12h tick labels — zero overlap */}
        <div className="absolute bottom-0 left-0 right-0 flex justify-between px-[2px] pointer-events-none">
          {TICKS.map((t) => (
            <span
              key={t}
              className={`font-mono text-[10px] tabular-nums leading-none whitespace-nowrap ${
                t === hourOffset ? 'text-[#12304F] font-semibold' : 'text-[#8B95A5]'
              }`}
            >
              {t === 0 ? 'Now' : `+${t}h`}
            </span>
          ))}
        </div>
      </div>

      {/* Divider */}
      <div className="h-7 w-px bg-[#E5E9EF] shrink-0 hidden sm:block" />

      {/* Layer dropdown */}
      <div className="relative shrink-0">
        <select
          value={layerMode}
          onChange={(e) => onLayerChange(e.target.value as HeatmapLayerMode)}
          aria-label="Weather heatmap layer"
          className="appearance-none bg-[#F6F8FA] hover:bg-[#EDF1F5] border border-[#E5E9EF] text-[#0F172A] text-[13px] font-medium rounded-xl pl-3 pr-8 h-9 cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#12304F]"
        >
          {(Object.keys(LAYER_LABELS) as HeatmapLayerMode[]).map((mode) => (
            <option key={mode} value={mode}>
              {LAYER_LABELS[mode]}
            </option>
          ))}
        </select>
        <ChevronDown className="w-3.5 h-3.5 text-[#5B6778] pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2" />
      </div>

      {loadingHeatmap && (
        <span className="sr-only">Loading 48-hour weather corridor</span>
      )}
    </div>
  );
};
