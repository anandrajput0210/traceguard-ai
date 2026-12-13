import React from 'react';
import { Zap } from 'lucide-react';
import { formatDurationMs } from '../../utils/formatters';

export default function LatencyCard({ distribution }) {
  const sampleCount = distribution?.sampleCount || '4.2k samples';
  const p50 = distribution?.p50Ms ?? 215;
  const p95 = distribution?.p95Ms ?? 670;
  const p99 = distribution?.p99Ms ?? 1020;
  const minMs = distribution?.minMs ?? 11;
  const maxMs = distribution?.maxMs ?? 3420;

  return (
    <div className="flex flex-col justify-between rounded-xl border border-[#23293A] bg-[#131722] p-5">
      <div className="flex items-start gap-2.5">
        <Zap className="mt-0.5 h-4 w-4 text-amber-400" />
        <div>
          <h2 className="text-sm font-semibold text-white">Latency Distribution</h2>
          <p className="text-xs text-slate-400">Last 5 minutes ({sampleCount}, order-service checkout)</p>
        </div>
      </div>

      <div className="my-6 grid grid-cols-3 gap-4 text-center">
        <div>
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            P50
          </div>
          <div className="mt-1 text-2xl font-extrabold text-indigo-400">
            {formatDurationMs(p50)}
          </div>
        </div>
        <div>
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            P95
          </div>
          <div className="mt-1 text-2xl font-extrabold text-amber-400">
            {formatDurationMs(p95)}
          </div>
        </div>
        <div>
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            P99
          </div>
          <div className="mt-1 text-2xl font-extrabold text-rose-400">
            {formatDurationMs(p99)}
          </div>
        </div>
      </div>

      <div className="flex items-center justify-between border-t border-[#23293A] pt-3 text-xs text-slate-400">
        <span>
          Min: <strong className="font-mono text-slate-200">{formatDurationMs(minMs)}</strong>
        </span>
        <span>
          Max: <strong className="font-mono text-slate-200">{formatDurationMs(maxMs)}</strong>
        </span>
      </div>
    </div>
  );
}
