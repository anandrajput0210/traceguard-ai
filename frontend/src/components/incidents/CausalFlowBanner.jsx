import React from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Cpu,
  Crosshair,
  Flame,
  GitBranch,
  ShieldQuestion,
  Sparkles,
} from 'lucide-react';

export default function CausalFlowBanner({ incident, investigation, evidence = [] }) {
  const isAbstained = investigation?.status === 'INSUFFICIENT_EVIDENCE';
  const verifiedCount = (investigation?.citations || []).filter((c) => c.verified).length;
  const totalCitations = investigation?.citations?.length || 0;
  const blastServices = incident?.affectedServices || [];

  return (
    <div className="grid grid-cols-1 items-stretch gap-3 lg:grid-cols-[1fr_auto_1fr_auto_1fr]">
      {/* Step 1: ROOT CAUSE */}
      <div className="rounded-xl border border-slate-800 border-l-4 border-l-pink-500 bg-gradient-to-br from-pink-950/30 to-slate-900 p-4 shadow-sm">
        <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-pink-300">
          {isAbstained ? (
            <ShieldQuestion className="h-3.5 w-3.5" />
          ) : (
            <Crosshair className="h-3.5 w-3.5" />
          )}
          ROOT CAUSE
        </div>
        <p className="mt-2 text-sm font-semibold leading-snug text-slate-100">
          {!investigation
            ? 'No investigation has run yet. Click "Run Investigation" to analyze evidence.'
            : isAbstained
            ? 'Abstained (INSUFFICIENT_EVIDENCE) — no verified causal change found.'
            : `${investigation.rootCauseService || 'Unknown service'}: ${
                investigation.hypothesis || 'Root cause identified.'
              }`}
        </p>
      </div>

      {/* Horizontal Arrow */}
      <div className="hidden items-center justify-center lg:flex">
        <ArrowRight className="h-6 w-6 stroke-[2.75] text-pink-400" />
      </div>

      {/* Step 2: CRITICAL FAILURE */}
      <div className="rounded-xl border border-slate-800 border-l-4 border-l-fuchsia-500 bg-gradient-to-br from-fuchsia-950/25 to-slate-900 p-4 shadow-sm">
        <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-fuchsia-300">
          <AlertTriangle className="h-3.5 w-3.5" />
          CRITICAL FAILURE
        </div>
        <p className="mt-2 text-sm font-semibold leading-snug text-slate-100">
          {incident?.title}
        </p>
        <p className="mt-1 font-mono text-xs text-slate-400">
          {evidence.length} captured evidence rows · {incident?.alertCount ?? 0} alerts
        </p>
      </div>

      {/* Horizontal Arrow */}
      <div className="hidden items-center justify-center lg:flex">
        <ArrowRight className="h-6 w-6 stroke-[2.75] text-amber-400" />
      </div>

      {/* Step 3: IMPACT */}
      <div className="rounded-xl border border-slate-800 border-l-4 border-l-amber-500 bg-gradient-to-br from-amber-950/25 to-slate-900 p-4 shadow-sm">
        <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-amber-300">
          <Flame className="h-3.5 w-3.5" />
          IMPACT &amp; GROUNDING
        </div>
        <div className="mt-2.5 flex flex-wrap gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500/15 px-2.5 py-1 text-xs font-semibold text-amber-200">
            <GitBranch className="h-3.5 w-3.5 text-amber-300" />
            {blastServices.length > 0 ? blastServices.join(', ') : 'Single service'}
          </span>
          {investigation && (
            <span className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500/15 px-2.5 py-1 text-xs font-semibold text-emerald-200">
              <Sparkles className="h-3.5 w-3.5 text-emerald-300" />
              {verifiedCount}/{totalCitations} citations verified
            </span>
          )}
          {investigation?.provider && (
            <span className="inline-flex items-center gap-1 rounded-lg bg-slate-800 px-2.5 py-1 font-mono text-[11px] font-semibold text-slate-300">
              <Cpu className="h-3 w-3" />
              {investigation.provider}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
