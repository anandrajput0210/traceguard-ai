import React from 'react';
import {
  Activity,
  Bot,
  Boxes,
  CreditCard,
  Database,
  Pause,
  Play,
  RefreshCw,
  ShoppingBag,
  Sparkles,
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useServicesHealth } from '../hooks/useServicesHealth';
import { POLL_INTERVAL_MS } from '../utils/constants';
import { formatDurationMs } from '../utils/formatters';
import Sparkline from '../components/common/Sparkline';
import LoadingSkeleton from '../components/common/LoadingSkeleton';

const SERVICE_ICONS = {
  'order-service': ShoppingBag,
  'payment-service': CreditCard,
  'inventory-service': Boxes,
  'postgres-db': Database,
  'telemetry-collector': Activity,
  'gemini-investigator': Bot,
};

function getStatusVisuals(status) {
  const s = String(status || 'Running').toLowerCase();
  if (s === 'unavailable' || s === 'down') {
    return {
      label: 'Unavailable',
      topGlow: 'from-rose-500 via-red-500 to-rose-500',
      border: 'border-rose-500/40 hover:border-rose-400/70',
      shadow: 'shadow-[0_0_24px_rgba(244,63,94,0.12)]',
      iconColor: 'text-rose-400',
      dot: 'bg-rose-500 animate-pulse',
      textColor: 'text-rose-400',
    };
  }
  if (s === 'degraded') {
    return {
      label: 'Degraded',
      topGlow: 'from-amber-400 via-orange-400 to-amber-400',
      border: 'border-amber-500/45 hover:border-amber-400/75',
      shadow: 'shadow-[0_0_24px_rgba(245,158,11,0.14)]',
      iconColor: 'text-amber-400',
      dot: 'bg-amber-400 animate-pulse',
      textColor: 'text-amber-400',
    };
  }
  return {
    label: 'Running',
    topGlow: 'from-emerald-400 via-teal-400 to-emerald-400',
    border: 'border-emerald-500/35 hover:border-emerald-400/65',
    shadow: 'shadow-[0_0_24px_rgba(16,185,129,0.10)]',
    iconColor: 'text-emerald-400',
    dot: 'bg-emerald-400',
    textColor: 'text-emerald-400',
  };
}

export default function Services() {
  const navigate = useNavigate();
  const {
    data,
    loading,
    refreshing,
    isPaused,
    secondsAgo,
    togglePause,
    refreshNow,
  } = useServicesHealth(POLL_INTERVAL_MS);

  const services = data?.services || [];
  const allRunning = (data?.runningCount ?? 6) === (data?.totalCount ?? 6);

  return (
    <div className="relative min-h-full overflow-hidden bg-[#060913] px-4 py-6 text-slate-100 sm:px-8">
      {/* Subtle Ambient Glowing Backdrop */}
      <div className="pointer-events-none absolute inset-0 overflow-hidden">
        <div className="absolute -left-24 top-1/3 h-80 w-80 rounded-full bg-indigo-600/10 blur-[120px]" />
        <div className="absolute -right-24 top-1/4 h-96 w-96 rounded-full bg-cyan-500/10 blur-[130px]" />
        <svg
          className="absolute inset-x-0 top-1/2 h-48 w-full -translate-y-1/2 opacity-20"
          viewBox="0 0 1200 180"
          fill="none"
          preserveAspectRatio="none"
        >
          <path
            d="M0 130 C160 110, 260 60, 380 85 C500 110, 620 40, 760 95 C900 140, 1020 35, 1200 20"
            stroke="#3B82F6"
            strokeWidth="2.5"
          />
        </svg>
      </div>

      <div className="relative z-10 mx-auto max-w-7xl space-y-6">
        {/* Top Command Header */}
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-widest text-cyan-400">
              <Sparkles className="h-3.5 w-3.5" />
              Mesh &amp; Platform Health
            </div>
            <h1 className="mt-1 text-2xl font-bold tracking-tight text-white">
              Service Topology &amp; Live Telemetry
            </h1>
          </div>

          <div className="flex items-center gap-2.5">
            <span className="inline-flex items-center gap-2 rounded-full border border-slate-800 bg-[#0B1120]/90 px-3 py-1.5 text-xs text-slate-300">
              <span
                className={`h-2 w-2 rounded-full ${
                  isPaused ? 'bg-amber-400' : 'bg-emerald-400 animate-pulse'
                }`}
              />
              {isPaused ? 'Paused' : `Live · ${secondsAgo}s ago`}
            </span>
            <button
              type="button"
              onClick={togglePause}
              className="inline-flex items-center gap-1.5 rounded-full border border-slate-700 bg-slate-900/80 px-3 py-1.5 text-xs font-semibold text-slate-200 hover:bg-slate-800"
            >
              {isPaused ? <Play className="h-3 w-3" /> : <Pause className="h-3 w-3" />}
              {isPaused ? 'Resume' : 'Pause'}
            </button>
            <button
              type="button"
              onClick={refreshNow}
              disabled={refreshing}
              className="inline-flex items-center gap-1.5 rounded-full border border-cyan-500/40 bg-cyan-500/10 px-3 py-1.5 text-xs font-semibold text-cyan-300 hover:bg-cyan-500/20"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>
        </div>

        {loading && !data ? (
          <LoadingSkeleton variant="card" rows={6} dark />
        ) : (
          <div className="grid grid-cols-1 items-center gap-6 xl:grid-cols-12">
            {/* Left Flanking Peripheral Metrics */}
            <div className="grid grid-cols-1 gap-6 sm:grid-cols-3 xl:col-span-2 xl:grid-cols-1">
              <div className="rounded-xl border border-slate-800/70 bg-[#0B1120]/70 p-4 backdrop-blur-md">
                <div className="text-[11px] font-semibold uppercase tracking-widest text-slate-400">
                  SYSTEM HEALTH
                </div>
                <div className="mt-2 flex items-baseline gap-2">
                  <span className="text-3xl font-bold text-white">
                    {data?.systemHealth ?? 98.6}%
                  </span>
                  <span
                    className={`text-xs font-semibold ${
                      String(data?.systemHealthDelta || '').startsWith('-')
                        ? 'text-amber-400'
                        : 'text-emerald-400'
                    }`}
                  >
                    {data?.systemHealthDelta || '+2.4%'}
                  </span>
                </div>
                <div className="mt-2">
                  <Sparkline data={data?.sparklines?.health || []} color="#10B981" height={32} />
                </div>
              </div>

              <div className="rounded-xl border border-slate-800/70 bg-[#0B1120]/70 p-4 backdrop-blur-md">
                <div className="text-[11px] font-semibold uppercase tracking-widest text-slate-400">
                  SERVICES
                </div>
                <div className="mt-2 text-3xl font-bold text-white">
                  {data?.runningCount ?? 6}{' '}
                  <span className="text-lg font-medium text-slate-500">
                    / {data?.totalCount ?? 6}
                  </span>
                </div>
                <div className="mt-2 flex items-center gap-2 text-xs font-medium">
                  <span
                    className={`h-2 w-2 rounded-full ${
                      allRunning ? 'bg-emerald-400' : 'bg-amber-400 animate-pulse'
                    }`}
                  />
                  <span className={allRunning ? 'text-emerald-400' : 'text-amber-400'}>
                    {allRunning ? 'All Running' : 'Degraded'}
                  </span>
                </div>
              </div>

              <div className="rounded-xl border border-slate-800/70 bg-[#0B1120]/70 p-4 backdrop-blur-md">
                <div className="text-[11px] font-semibold uppercase tracking-widest text-slate-400">
                  AVG LATENCY
                </div>
                <div className="mt-2 text-3xl font-bold text-white">
                  {formatDurationMs(data?.avgLatencyMs ?? 120)}
                </div>
                <div className="mt-2">
                  <Sparkline data={data?.sparklines?.latency || []} color="#38BDF8" height={32} />
                </div>
              </div>
            </div>

            {/* Center Glowing Service Health Cards Grid */}
            <div className="xl:col-span-8">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {services.map((svc) => {
                  const visuals = getStatusVisuals(svc.status);
                  const Icon = SERVICE_ICONS[svc.id] || Activity;
                  return (
                    <button
                      key={svc.id}
                      type="button"
                      onClick={() => navigate(`/incidents?service=${encodeURIComponent(svc.id)}`)}
                      className={`group relative overflow-hidden rounded-2xl border bg-[#0B1120]/85 p-5 text-left backdrop-blur-md transition-all duration-200 hover:-translate-y-0.5 ${visuals.border} ${visuals.shadow}`}
                    >
                      {/* Top-edge glow bar */}
                      <div
                        className={`absolute inset-x-4 top-0 h-[2px] rounded-full bg-gradient-to-r opacity-90 ${visuals.topGlow}`}
                      />

                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-3">
                          <div
                            className={`flex h-10 w-10 items-center justify-center rounded-xl border border-slate-800 bg-slate-900/90 ${visuals.iconColor}`}
                          >
                            <Icon className="h-5 w-5" />
                          </div>
                          <div>
                            <div className="text-sm font-bold text-white group-hover:text-cyan-200">
                              {svc.name}
                            </div>
                            <div className="text-xs text-slate-400">{svc.subtitle}</div>
                          </div>
                        </div>
                      </div>

                      {/* Live status & active fault */}
                      <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
                        <div className="inline-flex items-center gap-2 text-xs font-semibold">
                          <span className={`h-2 w-2 rounded-full ${visuals.dot}`} />
                          <span className={visuals.textColor}>{visuals.label}</span>
                        </div>
                        {svc.activeFault && (
                          <span className="rounded-md border border-rose-500/40 bg-rose-500/15 px-2 py-0.5 font-mono text-[10px] font-bold text-rose-300">
                            FAULT: {svc.activeFault}
                          </span>
                        )}
                      </div>

                      {/* Latency & Error Rate */}
                      <div className="mt-4 grid grid-cols-2 gap-2 border-t border-slate-800/80 pt-3 text-xs">
                        <div>
                          <div className="text-[10px] uppercase tracking-wider text-slate-500">
                            Avg Response
                          </div>
                          <div className="mt-0.5 font-mono font-bold text-slate-200">
                            {formatDurationMs(svc.avgLatencyMs)}
                          </div>
                        </div>
                        <div className="text-right">
                          <div className="text-[10px] uppercase tracking-wider text-slate-500">
                            Error Rate
                          </div>
                          <div
                            className={`mt-0.5 font-mono font-bold ${
                              Number(svc.errorRate) > 1 ? 'text-rose-400' : 'text-emerald-400'
                            }`}
                          >
                            {Number(svc.errorRate).toFixed(1)}%
                          </div>
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Right Flanking Peripheral Metrics */}
            <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 xl:col-span-2 xl:grid-cols-1">
              <div className="rounded-xl border border-slate-800/70 bg-[#0B1120]/70 p-4 backdrop-blur-md">
                <div className="text-[11px] font-semibold uppercase tracking-widest text-slate-400">
                  REQUESTS / MIN
                </div>
                <div className="mt-2 flex items-baseline gap-2">
                  <span className="text-3xl font-bold text-white">
                    {data?.requestsPerMin ?? 28}
                  </span>
                  <span className="text-xs font-semibold text-cyan-400">
                    ▲ {data?.requestsDelta || '+12.7%'}
                  </span>
                </div>
                <div className="mt-2">
                  <Sparkline
                    data={data?.sparklines?.throughput || []}
                    color="#60A5FA"
                    height={36}
                  />
                </div>
              </div>

              <div className="rounded-xl border border-slate-800/70 bg-[#0B1120]/70 p-4 backdrop-blur-md">
                <div className="text-[11px] font-semibold uppercase tracking-widest text-slate-400">
                  ERROR RATE
                </div>
                <div className="mt-2 flex items-baseline gap-2">
                  <span className="text-3xl font-bold text-white">
                    {data?.errorRatePercent ?? 0.02}%
                  </span>
                  <span
                    className={`text-xs font-semibold ${
                      String(data?.errorRateDelta || '').startsWith('+')
                        ? 'text-rose-400'
                        : 'text-emerald-400'
                    }`}
                  >
                    {data?.errorRateDelta || '-0.01%'}
                  </span>
                </div>
                <div className="mt-2">
                  <Sparkline data={data?.sparklines?.errors || []} color="#38BDF8" height={36} />
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
