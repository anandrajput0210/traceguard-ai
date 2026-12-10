import React from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Pause,
  Play,
  RefreshCw,
  Siren,
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';

export default function AlertBanner({
  criticalCount = 0,
  secondsAgo = 0,
  isPaused = false,
  refreshing = false,
  onTogglePause,
  onRefresh,
}) {
  const navigate = useNavigate();
  const hasAlerts = criticalCount > 0;

  return (
    <div className="space-y-6">
      {/* Top Alert Hero */}
      <div className="flex flex-col items-center text-center pt-2">
        <div className="flex items-center justify-center gap-3">
          {hasAlerts ? (
            <AlertTriangle className="h-8 w-8 text-amber-400 drop-shadow-[0_0_12px_rgba(251,191,36,0.4)]" />
          ) : (
            <CheckCircle2 className="h-8 w-8 text-emerald-400 drop-shadow-[0_0_12px_rgba(52,211,153,0.4)]" />
          )}
          <h1
            className={`text-3xl font-extrabold tracking-tight sm:text-4xl ${
              hasAlerts
                ? 'bg-gradient-to-r from-amber-300 via-orange-400 to-rose-400 bg-clip-text text-transparent'
                : 'bg-gradient-to-r from-emerald-300 to-cyan-300 bg-clip-text text-transparent'
            }`}
          >
            {hasAlerts ? 'Attention Required!' : 'All Systems Healthy'}
          </h1>
        </div>

        <p className="mt-2 text-sm text-slate-300">
          {hasAlerts ? (
            <>
              You have{' '}
              <span className="font-bold text-rose-400">
                {criticalCount} critical {criticalCount === 1 ? 'alert' : 'alerts'}
              </span>{' '}
              that need immediate action
            </>
          ) : (
            'All monitored microservices are operating within nominal latency and error thresholds.'
          )}
        </p>

        {/* Live Polling Control Pills */}
        <div className="mt-4 flex flex-wrap items-center justify-center gap-2.5">
          <span className="inline-flex items-center gap-2 rounded-full border border-[#23293A] bg-[#131722] px-3.5 py-1.5 text-xs font-medium text-slate-300">
            <span
              className={`h-2 w-2 rounded-full ${
                isPaused ? 'bg-amber-400' : 'bg-emerald-400 animate-pulse'
              }`}
            />
            {isPaused ? 'Paused' : `Updated ${secondsAgo}s ago`}
          </span>

          <button
            type="button"
            onClick={onTogglePause}
            className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-semibold tracking-wide transition ${
              isPaused
                ? 'border-amber-500/35 bg-amber-500/15 text-amber-300 hover:bg-amber-500/25'
                : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20'
            }`}
          >
            {isPaused ? (
              <>
                <Play className="h-3 w-3 fill-current" />
                RESUME
              </>
            ) : (
              <>
                <Pause className="h-3 w-3 fill-current" />
                PAUSE
              </>
            )}
          </button>

          <button
            type="button"
            onClick={onRefresh}
            disabled={refreshing}
            className="inline-flex items-center gap-1.5 rounded-full border border-indigo-500/35 bg-indigo-500/15 px-3.5 py-1.5 text-xs font-semibold tracking-wide text-indigo-300 transition hover:bg-indigo-500/25 disabled:opacity-60"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            REFRESH
          </button>
        </div>
      </div>

      {/* Active Alerts Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-[#23293A] bg-[#131722] px-5 py-3.5 shadow-lg shadow-black/25">
        <div className="flex items-center gap-3.5">
          <div
            className={`flex h-9 w-9 items-center justify-center rounded-lg border ${
              hasAlerts
                ? 'border-rose-500/30 bg-rose-500/15 text-rose-400'
                : 'border-emerald-500/30 bg-emerald-500/15 text-emerald-400'
            }`}
          >
            {hasAlerts ? <Siren className="h-5 w-5" /> : <CheckCircle2 className="h-5 w-5" />}
          </div>
          <div>
            <div className="text-sm font-semibold text-white">
              {hasAlerts ? 'Active Alerts' : 'Monitoring Active'}
            </div>
            <div className="text-xs text-slate-400">
              {hasAlerts
                ? 'Requires immediate attention'
                : 'No unresolved critical incidents in current window'}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-3">
          {hasAlerts ? (
            <span className="inline-flex items-center gap-2 rounded-full border border-rose-500/35 bg-rose-950/60 px-3 py-1 text-xs font-bold tracking-wider text-rose-300">
              <span className="h-2 w-2 rounded-full bg-rose-500 animate-pulse" />
              {criticalCount} CRITICAL
            </span>
          ) : (
            <span className="inline-flex items-center gap-2 rounded-full border border-emerald-500/35 bg-emerald-950/60 px-3 py-1 text-xs font-bold tracking-wider text-emerald-300">
              <span className="h-2 w-2 rounded-full bg-emerald-500" />
              0 CRITICAL
            </span>
          )}
          <button
            type="button"
            onClick={() => navigate('/incidents')}
            className="inline-flex items-center gap-1.5 rounded-lg bg-white px-3.5 py-1.5 text-xs font-bold tracking-wide text-slate-950 shadow transition hover:bg-slate-200"
          >
            VIEW ALL
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
}
