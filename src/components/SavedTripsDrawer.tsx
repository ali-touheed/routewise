import React from 'react';
import {
  ChevronRight,
  History,
  Trash2,
  X,
} from 'lucide-react';
import { RISK_COLORS, RISK_LABELS, type CheckpointInterval, type RiskLevel } from '../types';

export interface LocalTripRecord {
  id: string;
  originLabel: string;
  originLat: number;
  originLng: number;
  destLabel: string;
  destLat: number;
  destLng: number;
  routeLabel: string;
  distanceMi: number;
  durationMin: number;
  loadLb: number;
  intervalMi: CheckpointInterval;
  worstLevel: RiskLevel;
  savedAtMs: number;
}

interface SavedTripsDrawerProps {
  open: boolean;
  onClose: () => void;
  trips: LocalTripRecord[];
  onLoadTrip: (trip: LocalTripRecord) => void;
  onDeleteTrip: (tripId: string) => void;
  onClearAll: () => void;
}

function formatSavedTime(ms: number): string {
  return new Date(ms).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export const SavedTripsDrawer: React.FC<SavedTripsDrawerProps> = ({
  open,
  onClose,
  trips,
  onLoadTrip,
  onDeleteTrip,
  onClearAll,
}) => {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-[#0F172A]/25"
      onClick={onClose}
    >
      <aside
        className="w-full max-w-[380px] h-full bg-white border-l border-[#E5E9EF] shadow-[-12px_0_40px_rgba(15,23,42,0.16)] flex flex-col rw-fade-in"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-[#E5E9EF] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <History className="w-4 h-4 text-[#12304F]" />
            <div>
              <h2 className="text-[16px] font-semibold text-[#0F172A]">
                Recent Trips
              </h2>
              <p className="text-[11px] text-[#8B95A5]">
                Saved automatically in your browser — no login required
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close recent trips"
            className="w-8 h-8 rounded-lg flex items-center justify-center text-[#5B6778] hover:text-[#0F172A] hover:bg-[#F6F8FA]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto rw-scroll p-4 space-y-2.5">
          {trips.length === 0 ? (
            <div className="py-12 text-center text-[13px] text-[#8B95A5]">
              Analyzed routes are saved here automatically so you can reopen them anytime.
            </div>
          ) : (
            trips.map((trip) => (
              <div
                key={trip.id}
                className="rounded-xl border border-[#E5E9EF] bg-white hover:border-[#CBD4E1] p-3 transition-colors space-y-1.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => onLoadTrip(trip)}
                    className="text-left min-w-0 flex-1 group"
                  >
                    <div className="flex items-center gap-1.5 text-[13px] font-semibold text-[#0F172A] group-hover:text-[#12304F]">
                      <span className="truncate">{trip.originLabel.split(',')[0]}</span>
                      <ChevronRight className="w-3.5 h-3.5 text-[#8B95A5] shrink-0" />
                      <span className="truncate">{trip.destLabel.split(',')[0]}</span>
                    </div>
                    <div className="font-mono text-[11px] text-[#5B6778] tabular-nums mt-0.5">
                      {trip.distanceMi.toFixed(0)} mi · {trip.routeLabel} · {trip.loadLb.toLocaleString()} lb
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => onDeleteTrip(trip.id)}
                    aria-label="Delete trip"
                    className="w-7 h-7 rounded-lg flex items-center justify-center text-[#8B95A5] hover:text-[#B91C1C] hover:bg-[#FDF4F3] shrink-0 transition-colors"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>

                <div className="flex items-center justify-between text-[10px] pt-1 border-t border-[#F0F3F7]">
                  <span
                    className="font-semibold uppercase tracking-[0.04em]"
                    style={{ color: RISK_COLORS[trip.worstLevel] }}
                  >
                    {RISK_LABELS[trip.worstLevel]} max
                  </span>
                  <span className="font-mono text-[#8B95A5] tabular-nums">
                    {formatSavedTime(trip.savedAtMs)}
                  </span>
                </div>
              </div>
            ))
          )}
        </div>

        {trips.length > 0 && (
          <div className="px-5 py-3 border-t border-[#E5E9EF]">
            <button
              type="button"
              onClick={onClearAll}
              className="w-full h-9 rounded-lg border border-[#E5E9EF] text-[12px] font-medium text-[#5B6778] hover:text-[#B91C1C] hover:bg-[#FDF4F3] transition-colors"
            >
              Clear recent history
            </button>
          </div>
        )}
      </aside>
    </div>
  );
};
