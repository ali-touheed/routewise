import React from 'react';
import { X } from 'lucide-react';
import {
  RISK_COLORS,
  RISK_LABELS,
  type AnalyzedRoute,
} from '../types';
import { RiskGlyph } from './RiskGlyph';

interface ComparisonModalProps {
  open: boolean;
  onClose: () => void;
  routes: AnalyzedRoute[];
  selectedRouteId: string | null;
  onSelectRoute: (routeId: string) => void;
}

function formatDuration(min: number): string {
  const h = Math.floor(min / 60);
  const m = Math.round(min % 60);
  return `${h}h ${m.toString().padStart(2, '0')}m`;
}

export const ComparisonModal: React.FC<ComparisonModalProps> = ({
  open,
  onClose,
  routes,
  selectedRouteId,
  onSelectRoute,
}) => {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/25"
      role="dialog"
      aria-modal="true"
      aria-label="Route comparison table"
      onClick={onClose}
    >
      <div
        className="bg-white border border-[#E5E9EF] rounded-2xl shadow-[0_16px_48px_rgba(15,23,42,0.18)] w-full max-w-[960px] max-h-[88vh] flex flex-col overflow-hidden rw-fade-in"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-6 py-4 border-b border-[#E5E9EF]">
          <div>
            <h2 className="text-[18px] font-semibold text-[#0F172A] tracking-[-0.01em]">
              Route comparison
            </h2>
            <p className="text-[13px] text-[#5B6778] mt-0.5">
              Ranked strictly by No Travel exclusion, Severe miles, High miles, weighted risk score, and travel time.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close comparison table"
            className="w-9 h-9 rounded-xl border border-[#E5E9EF] flex items-center justify-center text-[#5B6778] hover:text-[#0F172A] hover:bg-[#F6F8FA] transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="overflow-x-auto rw-scroll">
          <table className="w-full text-left border-collapse min-w-[780px]">
            <thead>
              <tr className="border-b border-[#E5E9EF] bg-[#F6F8FA]">
                <th className="py-3 pl-6 pr-3 text-[11px] uppercase tracking-[0.06em] font-semibold text-[#5B6778]">
                  Route
                </th>
                <th className="py-3 px-3 text-right text-[11px] uppercase tracking-[0.06em] font-semibold text-[#5B6778]">
                  Distance
                </th>
                <th className="py-3 px-3 text-right text-[11px] uppercase tracking-[0.06em] font-semibold text-[#5B6778]">
                  Duration
                </th>
                <th className="py-3 px-3 text-right text-[11px] uppercase tracking-[0.06em] font-semibold text-[#5B6778]">
                  Arrival
                </th>
                <th className="py-3 px-3 text-right text-[11px] uppercase tracking-[0.06em] font-semibold text-[#4C9A7A]">
                  Low mi
                </th>
                <th className="py-3 px-3 text-right text-[11px] uppercase tracking-[0.06em] font-semibold text-[#9F8020]">
                  Mod mi
                </th>
                <th className="py-3 px-3 text-right text-[11px] uppercase tracking-[0.06em] font-semibold text-[#B96219]">
                  High mi
                </th>
                <th className="py-3 px-3 text-right text-[11px] uppercase tracking-[0.06em] font-semibold text-[#A63530]">
                  Severe mi
                </th>
                <th className="py-3 px-3 text-right text-[11px] uppercase tracking-[0.06em] font-semibold text-[#6E1D2A]">
                  No Travel mi
                </th>
                <th className="py-3 pl-3 pr-6 text-right text-[11px] uppercase tracking-[0.06em] font-semibold text-[#5B6778]">
                  Avg risk
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5E9EF]">
              {routes.map((route) => {
                const isSelected = route.id === selectedRouteId;
                return (
                  <tr
                    key={route.id}
                    onClick={() => {
                      onSelectRoute(route.id);
                      onClose();
                    }}
                    className={`cursor-pointer transition-colors ${
                      isSelected
                        ? 'bg-[#F4F7FA] shadow-[inset_3px_0_0_#12304F]'
                        : 'hover:bg-[#F6F8FA]'
                    }`}
                  >
                    <td className="py-4 pl-6 pr-3">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-[14px] font-semibold text-[#0F172A]">
                          {route.label}
                        </span>
                        {route.recommended && (
                          <span className="text-[10px] uppercase tracking-[0.05em] font-semibold bg-[#12304F] text-white px-1.5 py-0.5 rounded">
                            Recommended
                          </span>
                        )}
                        {route.fastest && !route.recommended && (
                          <span className="text-[10px] uppercase tracking-[0.05em] font-semibold border border-[#12304F]/40 text-[#12304F] px-1.5 py-0.5 rounded">
                            Fastest
                          </span>
                        )}
                        {route.has_no_travel && (
                          <span className="text-[10px] uppercase tracking-[0.05em] font-semibold bg-[#6E1D2A] text-white px-1.5 py-0.5 rounded">
                            No Travel
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5 mt-1 text-[12px] text-[#5B6778]">
                        <RiskGlyph level={route.worst_level} size={10} />
                        <span>Worst: {RISK_LABELS[route.worst_level]}</span>
                        <span aria-hidden="true">·</span>
                        <span>{route.explanation}</span>
                      </div>
                    </td>
                    <td className="py-4 px-3 text-right font-mono text-[13px] text-[#0F172A] tabular-nums whitespace-nowrap">
                      {route.distance_mi.toLocaleString(undefined, {
                        maximumFractionDigits: 0,
                      })}{' '}
                      mi
                    </td>
                    <td className="py-4 px-3 text-right font-mono text-[13px] text-[#0F172A] tabular-nums whitespace-nowrap">
                      {formatDuration(route.duration_min)}
                    </td>
                    <td className="py-4 px-3 text-right font-mono text-[12px] text-[#5B6778] tabular-nums whitespace-nowrap">
                      {route.arrival_local}
                    </td>
                    <td className="py-4 px-3 text-right font-mono text-[13px] tabular-nums text-[#0F172A]">
                      {route.miles_by_level.low.toFixed(0)}
                    </td>
                    <td className="py-4 px-3 text-right font-mono text-[13px] tabular-nums text-[#0F172A]">
                      {route.miles_by_level.moderate.toFixed(0)}
                    </td>
                    <td
                      className="py-4 px-3 text-right font-mono text-[13px] tabular-nums font-medium"
                      style={{
                        color:
                          route.miles_by_level.high > 0
                            ? RISK_COLORS.high
                            : '#8B95A5',
                      }}
                    >
                      {route.miles_by_level.high.toFixed(0)}
                    </td>
                    <td
                      className="py-4 px-3 text-right font-mono text-[13px] tabular-nums font-medium"
                      style={{
                        color:
                          route.miles_by_level.severe > 0
                            ? RISK_COLORS.severe
                            : '#8B95A5',
                      }}
                    >
                      {route.miles_by_level.severe.toFixed(0)}
                    </td>
                    <td
                      className="py-4 px-3 text-right font-mono text-[13px] tabular-nums font-semibold"
                      style={{
                        color:
                          route.miles_by_level.no_travel > 0
                            ? RISK_COLORS.no_travel
                            : '#8B95A5',
                      }}
                    >
                      {route.miles_by_level.no_travel.toFixed(0)}
                    </td>
                    <td className="py-4 pl-3 pr-6 text-right font-mono text-[13px] font-semibold text-[#0F172A] tabular-nums">
                      {route.avg_risk !== null ? route.avg_risk.toFixed(2) : 'N/A'}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <div className="px-6 py-3 border-t border-[#E5E9EF] bg-[#F6F8FA] flex items-center justify-between text-[12px] text-[#5B6778]">
          <span>Click any row to select and fit that route on the map.</span>
          <span className="font-mono tabular-nums">Scale: 0.00 (Low) – 4.00 (No Travel)</span>
        </div>
      </div>
    </div>
  );
};
