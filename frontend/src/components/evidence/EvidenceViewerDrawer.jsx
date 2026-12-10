import React from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Cpu,
  FileSearch,
  Hash,
  ShieldAlert,
  X,
} from 'lucide-react';
import RawTelemetryBlock from './RawTelemetryBlock';
import { formatTimestamp } from '../../utils/formatters';

export default function EvidenceViewerDrawer({
  isOpen,
  evidenceId,
  evidence,
  citation,
  allCitations = [],
  onSelectCitation,
  onClose,
}) {
  if (!isOpen) return null;

  const isVerified = citation ? citation.verified : Boolean(evidence);
  const failedRules = citation?.failedRules || [];

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-950/60 backdrop-blur-[2px]">
      <div className="flex h-full w-full max-w-xl flex-col border-l border-slate-200 bg-white text-slate-900 shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600">
              <FileSearch className="h-5 w-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-base font-bold text-slate-900">
                  Telemetry Evidence Viewer
                </h3>
                {evidenceId && (
                  <span className="rounded-md bg-slate-100 px-2 py-0.5 font-mono text-xs font-semibold text-slate-700">
                    {evidenceId}
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-500">
                Grounded verification against captured LOG, METRIC, and CHANGE records
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            aria-label="Close evidence drawer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Switcher strip for all citations */}
        {allCitations.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 border-b border-slate-100 bg-slate-50 px-6 py-2.5">
            <span className="mr-1 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              Evidence:
            </span>
            {allCitations.map((c) => {
              const cid = typeof c === 'string' ? c : c.evidenceId;
              const verified = typeof c === 'string' ? true : c.verified;
              return (
                <button
                  key={cid}
                  type="button"
                  onClick={() => onSelectCitation?.(cid)}
                  className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 font-mono text-xs font-semibold transition ${
                    cid === evidenceId
                      ? 'bg-indigo-600 text-white shadow-sm'
                      : verified
                      ? 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-100'
                      : 'bg-amber-50 text-amber-800 border border-amber-300 hover:bg-amber-100'
                  }`}
                >
                  {cid}
                </button>
              );
            })}
          </div>
        )}

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-5">
          {/* Verification Badge Banner */}
          <div
            className={`flex items-start gap-3 rounded-xl border p-4 ${
              isVerified
                ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                : 'border-amber-300 bg-amber-50 text-amber-900'
            }`}
          >
            {isVerified ? (
              <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" />
            ) : (
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
            )}
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-semibold">
                  {isVerified ? 'Verified against Telemetry' : 'Unverified / Flagged by Verifier'}
                </span>
                {citation?.role && (
                  <span className="rounded bg-white/80 px-1.5 py-0.5 font-mono text-[11px] font-bold">
                    {citation.role}
                  </span>
                )}
              </div>
              {citation?.claimText && (
                <p className="text-xs opacity-90">{citation.claimText}</p>
              )}
              {failedRules.length > 0 && (
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {failedRules.map((rule) => (
                    <span
                      key={rule}
                      className="rounded border border-amber-400 bg-amber-100 px-1.5 py-0.5 font-mono text-[10px] font-bold text-amber-900"
                    >
                      FAILED RULE: {rule}
                    </span>
                  ))}
                </div>
              )}
            </div>
          </div>

          {!evidence ? (
            <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
              Evidence record <span className="font-mono font-bold">{evidenceId}</span> was not found in the incident evidence slice (flagged <span className="font-mono font-bold">NOT_FOUND</span>).
            </div>
          ) : (
            <>
              {/* Summary & Redaction Notice */}
              <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    Summary ({evidence.type})
                  </span>
                  {evidence.redacted && (
                    <span className="inline-flex items-center gap-1 rounded bg-slate-200 px-2 py-0.5 text-[10px] font-semibold text-slate-700">
                      <ShieldAlert className="h-3 w-3" />
                      PII Redacted
                    </span>
                  )}
                </div>
                <p className="mt-1 text-sm font-medium text-slate-900">{evidence.summary}</p>
              </div>

              {/* Metadata Grid */}
              <div className="grid grid-cols-2 gap-3">
                <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3">
                  <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    <Cpu className="h-3.5 w-3.5" />
                    Service
                  </div>
                  <div className="mt-1 font-mono text-xs font-semibold text-slate-900">
                    {evidence.service}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3">
                  <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    <Hash className="h-3.5 w-3.5" />
                    Trace ID
                  </div>
                  <div className="mt-1 font-mono text-xs font-semibold text-indigo-700">
                    {evidence.traceId || evidence.payload?.traceId || '—'}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3">
                  <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    <Clock className="h-3.5 w-3.5" />
                    Timestamp
                  </div>
                  <div className="mt-1 text-xs font-medium text-slate-800">
                    {formatTimestamp(evidence.timestamp)}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    Evidence Type
                  </div>
                  <div className="mt-1 font-mono text-xs font-bold text-slate-800">
                    {evidence.type} · {evidence.id}
                  </div>
                </div>
              </div>

              {/* Raw Payload JSON */}
              <RawTelemetryBlock data={evidence.payload || evidence} />
            </>
          )}
        </div>
      </div>
    </div>
  );
}
