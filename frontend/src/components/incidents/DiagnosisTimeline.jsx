import React from 'react';
import { formatTimeShort } from '../../utils/formatters';

export default function DiagnosisTimeline({ events = [], onSelectEvidence }) {
  if (!events.length) return null;

  return (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between text-xs font-medium text-slate-500">
        <span>Incident Timeline &amp; Signal Strip</span>
        <span>Click any flagged marker to inspect telemetry</span>
      </div>

      {/* Horizontal strip matching Image 3's version history strip */}
      <div className="flex h-9 w-full overflow-hidden rounded-lg border border-slate-200 bg-slate-100">
        {events.map((ev) => {
          const tone =
            ev.status === 'critical'
              ? 'bg-fuchsia-600 text-white hover:bg-fuchsia-700'
              : ev.status === 'warning'
              ? 'bg-amber-400 text-amber-950 hover:bg-amber-500'
              : ev.status === 'ai'
              ? 'bg-indigo-600 text-white hover:bg-indigo-700'
              : 'bg-slate-200/80 text-slate-700 hover:bg-slate-300/80';

          return (
            <button
              key={ev.id}
              type="button"
              onClick={() => ev.evidenceId && onSelectEvidence?.(ev.evidenceId)}
              title={`${ev.label}: ${ev.detail} (${formatTimeShort(ev.time)})`}
              className={`flex flex-1 items-center justify-center border-r border-white/50 px-2 text-[11px] font-semibold transition last:border-r-0 ${tone} ${
                ev.evidenceId ? 'cursor-pointer' : 'cursor-default'
              }`}
            >
              <span className="truncate">{ev.label}</span>
            </button>
          );
        })}
      </div>

      {/* Legend chips */}
      <div className="flex flex-wrap gap-2">
        {events.map((ev) => (
          <button
            key={ev.id}
            type="button"
            disabled={!ev.evidenceId}
            onClick={() => ev.evidenceId && onSelectEvidence?.(ev.evidenceId)}
            className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-[11px] transition ${
              ev.evidenceId
                ? 'border-slate-200 bg-white text-slate-700 hover:border-fuchsia-300 hover:bg-fuchsia-50'
                : 'border-slate-200 bg-slate-50 text-slate-500 cursor-default'
            }`}
          >
            <span
              className={`h-2 w-2 rounded-sm ${
                ev.status === 'critical'
                  ? 'bg-fuchsia-600'
                  : ev.status === 'warning'
                  ? 'bg-amber-500'
                  : ev.status === 'ai'
                  ? 'bg-indigo-600'
                  : 'bg-slate-400'
              }`}
            />
            <span className="font-mono">{formatTimeShort(ev.time)}</span>
            <span className="font-medium">{ev.label}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
