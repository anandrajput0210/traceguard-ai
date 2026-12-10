import React from 'react';
import {
  Activity,
  BarChart2,
  Check,
  Info,
  Package,
  XCircle,
  Zap,
} from 'lucide-react';
import { formatCompactNumber } from '../../utils/formatters';

export default function KpiCardRow({ metrics }) {
  const healthScore = metrics?.healthScore ?? 96;
  const healthGrade = metrics?.healthGrade ?? 'A';
  const activeServices = metrics?.activeServices ?? 3;
  const totalServices = metrics?.totalServices ?? 3;
  const totalTraces = metrics?.totalTraces ?? 0;
  const totalErrors = metrics?.totalErrors ?? 0;
  const errorRatePercent = metrics?.errorRatePercent ?? 0;
  const avgResponseMs = metrics?.avgResponseMs ?? 0;
  const responseStatus = metrics?.responseStatus ?? 'GOOD';

  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
      {/* 1. HEALTH SCORE */}
      <div className="flex flex-col justify-between rounded-xl border border-[#23293A] bg-[#131722] p-4 transition hover:border-slate-600/80">
        <div className="flex items-start justify-between">
          <div
            className={`flex h-10 w-10 items-center justify-center rounded-xl text-lg font-extrabold text-white shadow-inner ${
              healthGrade === 'A'
                ? 'bg-emerald-600'
                : healthGrade === 'B'
                ? 'bg-amber-500'
                : 'bg-rose-600'
            }`}
          >
            {healthGrade}
          </div>
          <span
            title="Composite score across service availability, latency SLA, and error budget"
            className="text-slate-500 hover:text-slate-300"
          >
            <Info className="h-4 w-4" />
          </span>
        </div>
        <div className="mt-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            HEALTH SCORE
          </div>
          <div
            className={`mt-1 text-2xl font-extrabold ${
              healthScore >= 90
                ? 'text-emerald-400'
                : healthScore >= 75
                ? 'text-amber-400'
                : 'text-rose-400'
            }`}
          >
            {healthScore}%
          </div>
          <div className="mt-1 text-[11px] text-slate-500">Last 24 hours</div>
        </div>
      </div>

      {/* 2. SERVICES */}
      <div className="flex flex-col justify-between rounded-xl border border-[#23293A] bg-[#131722] p-4 transition hover:border-slate-600/80">
        <div className="flex items-start justify-between">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-slate-700/80 bg-slate-800/80 text-indigo-300">
            <Package className="h-5 w-5" />
          </div>
          <span className="rounded-md border border-cyan-500/30 bg-cyan-500/15 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-cyan-300">
            ACTIVE
          </span>
        </div>
        <div className="mt-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            SERVICES
          </div>
          <div className="mt-1 text-2xl font-extrabold text-white">
            {activeServices}/{totalServices}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">Monitored microservices</div>
        </div>
      </div>

      {/* 3. TOTAL TRACES */}
      <div className="flex flex-col justify-between rounded-xl border border-[#23293A] bg-[#131722] p-4 transition hover:border-slate-600/80">
        <div className="flex items-start justify-between">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-indigo-500/30 bg-indigo-500/10 text-indigo-400">
            <BarChart2 className="h-5 w-5" />
          </div>
          <span className="inline-flex items-center gap-1.5 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-emerald-300">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-pulse" />
            LIVE
          </span>
        </div>
        <div className="mt-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            TOTAL TRACES
          </div>
          <div className="mt-1 text-2xl font-extrabold tracking-tight text-white">
            {formatCompactNumber(totalTraces)}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">OTel spans ingested</div>
        </div>
      </div>

      {/* 4. ERRORS */}
      <div className="flex flex-col justify-between rounded-xl border border-[#23293A] bg-[#131722] p-4 transition hover:border-slate-600/80">
        <div className="flex items-start justify-between">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-rose-500/30 bg-rose-500/15 text-rose-400">
            <XCircle className="h-5 w-5" />
          </div>
          <span className="rounded-md border border-amber-500/30 bg-amber-500/15 px-2 py-0.5 text-[10px] font-bold text-amber-300">
            {errorRatePercent}%
          </span>
        </div>
        <div className="mt-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            ERRORS
          </div>
          <div className="mt-1 text-2xl font-extrabold text-rose-400">
            {formatCompactNumber(totalErrors)}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">5xx &amp; timeout signals</div>
        </div>
      </div>

      {/* 5. AVG RESPONSE */}
      <div className="flex flex-col justify-between rounded-xl border border-[#23293A] bg-[#131722] p-4 transition hover:border-slate-600/80">
        <div className="flex items-start justify-between">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-amber-500/30 bg-amber-500/15 text-amber-400">
            <Zap className="h-5 w-5" />
          </div>
          <span
            className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider ${
              responseStatus === 'GOOD'
                ? 'border-indigo-500/35 bg-indigo-500/15 text-indigo-300'
                : 'border-rose-500/35 bg-rose-500/15 text-rose-300'
            }`}
          >
            {responseStatus === 'GOOD' ? <Check className="h-3 w-3" /> : <Activity className="h-3 w-3" />}
            {responseStatus}
          </span>
        </div>
        <div className="mt-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            AVG RESPONSE
          </div>
          <div className="mt-1 text-2xl font-extrabold text-white">
            {Math.round(avgResponseMs)}ms
          </div>
          <div className="mt-1 text-[11px] text-slate-500">Mean service latency</div>
        </div>
      </div>
    </div>
  );
}
