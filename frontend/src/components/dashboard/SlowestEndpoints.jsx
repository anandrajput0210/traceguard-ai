import React from 'react';
import { Gauge } from 'lucide-react';
import { formatDurationMs } from '../../utils/formatters';

export default function SlowestEndpoints({ endpoints = [] }) {
  return (
    <div className="rounded-xl border border-[#23293A] bg-[#131722] p-5">
      <div className="mb-4 flex items-center gap-2.5">
        <Gauge className="h-5 w-5 text-amber-400" />
        <div>
          <h3 className="text-sm font-semibold text-white">Slowest Endpoints</h3>
          <p className="text-xs text-slate-400">Last 5 minutes (min 5 requests)</p>
        </div>
      </div>

      <div className="divide-y divide-[#23293A]">
        {endpoints.map((ep) => (
          <div
            key={`${ep.service}-${ep.endpoint}`}
            className="flex items-center justify-between gap-3 py-3 first:pt-1 last:pb-1"
          >
            <div className="min-w-0 flex-1">
              <div className="truncate font-mono text-xs font-bold text-white">
                {ep.endpoint}
              </div>
              <div className="mt-0.5 text-xs text-slate-400">{ep.service}</div>
              <div className="mt-1 text-[11px] text-slate-500">
                P95: <span className="font-mono text-slate-300">{formatDurationMs(ep.p95Ms)}</span>
              </div>
            </div>

            <div className="hidden text-center text-xs text-slate-400 sm:block">
              <span className="font-medium text-slate-300">{ep.requests}</span> requests
            </div>

            <div className="shrink-0 text-right">
              <div className="font-mono text-sm font-bold text-indigo-400">
                {formatDurationMs(ep.avgMs)}
              </div>
              <div
                className={`text-[11px] font-medium ${
                  Number(ep.errorRate) > 1 ? 'text-rose-400' : 'text-slate-400'
                }`}
              >
                {Number(ep.errorRate).toFixed(1)}% errors
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
