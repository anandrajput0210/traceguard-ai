import React from 'react';
import { Flame } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { formatTimeShort } from '../../utils/formatters';

export default function ErrorHotspots({ hotspots = [] }) {
  const navigate = useNavigate();

  return (
    <div className="rounded-xl border border-[#23293A] bg-[#131722] p-5">
      <div className="mb-4 flex items-center gap-2.5">
        <Flame className="h-5 w-5 text-amber-400" />
        <div>
          <h3 className="text-sm font-semibold text-white">Error Hotspots</h3>
          <p className="text-xs text-slate-400">Most error-prone endpoints</p>
        </div>
      </div>

      <div className="space-y-3">
        {hotspots.map((spot) => (
          <button
            key={spot.id || `${spot.service}-${spot.endpoint}`}
            type="button"
            onClick={() =>
              navigate(spot.incidentId ? `/incidents/${spot.incidentId}` : '/services')
            }
            className="flex w-full items-center justify-between rounded-xl border border-rose-500/25 bg-[#1B141A] px-4 py-3 text-left transition hover:border-rose-400/60 hover:bg-[#231720]"
          >
            <div className="min-w-0 pr-3">
              <div className="truncate font-mono text-xs font-bold text-white">
                {spot.endpoint}
              </div>
              <div className="mt-0.5 text-xs text-slate-400">{spot.service}</div>
              <div className="mt-1.5 flex flex-wrap items-center gap-x-3 text-[11px] text-slate-500">
                <span>{spot.totalRequests} total requests</span>
                <span>Last error: {formatTimeShort(spot.lastErrorAt)}</span>
              </div>
            </div>

            <div className="shrink-0 text-right">
              <div className="text-base font-extrabold text-rose-400">
                {spot.errorCount}
              </div>
              <div className="text-[11px] font-medium text-rose-300/90">
                {Number(spot.errorRate).toFixed(1)}% error rate
              </div>
            </div>
          </button>
        ))}
      </div>
    </div>
  );
}
