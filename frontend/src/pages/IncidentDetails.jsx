import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  FileSearch,
  RefreshCw,
  ShieldAlert,
  ShieldQuestion,
  Sparkles,
} from 'lucide-react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  decideAction,
  fetchIncidentById,
  reviewInvestigation,
  triggerGeminiInvestigation,
} from '../services/incidentApi';
import { extractApiError } from '../services/api';
import CausalFlowBanner from '../components/incidents/CausalFlowBanner';
import DiagnosisTimeline from '../components/incidents/DiagnosisTimeline';
import TelemetrySpikeChart from '../components/incidents/TelemetrySpikeChart';
import ApprovalPanel from '../components/incidents/ApprovalPanel';
import EvidenceCitationChip from '../components/evidence/EvidenceCitationChip';
import EvidenceViewerDrawer from '../components/evidence/EvidenceViewerDrawer';
import SeverityBadge from '../components/common/SeverityBadge';
import StatusBadge from '../components/common/StatusBadge';
import LoadingSkeleton from '../components/common/LoadingSkeleton';
import { formatDurationMs, formatTimestamp } from '../utils/formatters';

export default function IncidentDetails() {
  const { id } = useParams();
  const navigate = useNavigate();

  const [detail, setDetail] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const [actionError, setActionError] = useState(null);
  const [investigating, setInvestigating] = useState(false);
  const [forceFallback, setForceFallback] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [executionMap, setExecutionMap] = useState({});

  // Evidence Drawer state
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [activeEvidenceId, setActiveEvidenceId] = useState(null);

  const loadIncident = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await fetchIncidentById(id);
      setDetail(res.data);
    } catch (err) {
      setLoadError(extractApiError(err));
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    loadIncident();
  }, [loadIncident]);

  const handleSelectEvidence = (evidenceId) => {
    setActiveEvidenceId(evidenceId);
    setDrawerOpen(true);
  };

  const handleCopyLink = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleRunInvestigation = async () => {
    setInvestigating(true);
    setActionError(null);
    try {
      await triggerGeminiInvestigation(id, { forceFallback });
      await loadIncident();
    } catch (err) {
      setActionError(extractApiError(err));
    } finally {
      setInvestigating(false);
    }
  };

  const handleReviewInvestigation = async (investigationId, { decision, reviewedBy }) => {
    setActionError(null);
    try {
      await reviewInvestigation(investigationId, { decision, reviewedBy });
      await loadIncident();
    } catch (err) {
      setActionError(extractApiError(err));
    }
  };

  const handleDecideAction = async (actionId, { decision, decidedBy, auditNote }) => {
    setActionError(null);
    try {
      const res = await decideAction(actionId, { decision, decidedBy, auditNote });
      if (res?.data?.execution) {
        setExecutionMap((prev) => ({ ...prev, [actionId]: res.data.execution }));
      }
      await loadIncident();
    } catch (err) {
      setActionError(extractApiError(err));
    }
  };

  if (loading && !detail) {
    return (
      <div className="min-h-full bg-[#F8FAFC] p-6 sm:p-8">
        <div className="mx-auto max-w-6xl">
          <LoadingSkeleton variant="card" rows={4} dark={false} />
        </div>
      </div>
    );
  }

  if (loadError || !detail?.incident) {
    return (
      <div className="min-h-full bg-[#F8FAFC] p-8 text-slate-800">
        <div className="mx-auto max-w-3xl rounded-2xl border border-slate-200 bg-white p-8 text-center">
          <h2 className="text-lg font-bold">Incident not available</h2>
          <p className="mt-1 text-sm text-slate-500">
            {loadError || `Could not locate incident ${id}.`}
          </p>
          <button
            type="button"
            onClick={() => navigate('/incidents')}
            className="mt-4 rounded-lg bg-[#0B66FF] px-4 py-2 text-xs font-semibold text-white"
          >
            Back to Incidents
          </button>
        </div>
      </div>
    );
  }

  const { incident, evidence = [], investigation, actions = [], evidenceMap = {}, spikeSeries = [], timelineEvents = [] } = detail;
  const citations = investigation?.citations || [];
  const activeEvidence = activeEvidenceId ? evidenceMap[activeEvidenceId] || null : null;
  const activeCitation = citations.find((c) => c.evidenceId === activeEvidenceId) || null;
  const allDrawerItems = citations.length > 0 ? citations : evidence.map((e) => ({ evidenceId: e.id, verified: true }));

  const isFallback = investigation?.provider === 'NON_AI_FALLBACK';
  const isAbstained = investigation?.status === 'INSUFFICIENT_EVIDENCE';

  return (
    <div className="min-h-full bg-[#F8FAFC] px-4 py-6 text-slate-900 sm:px-8">
      <div className="mx-auto max-w-6xl space-y-6">
        {/* Top Action Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-sm">
          <div className="flex flex-wrap items-center gap-2.5">
            <span
              className={`rounded-md px-2.5 py-1 text-xs font-bold uppercase tracking-wider ${
                incident.status === 'RESOLVED'
                  ? 'bg-emerald-100 text-emerald-800'
                  : incident.status === 'INVESTIGATING'
                  ? 'bg-amber-100 text-amber-800'
                  : 'bg-rose-100 text-rose-800'
              }`}
            >
              {incident.status}
            </span>
            <StatusBadge status={investigation?.status ?? null} theme="light" />
            <SeverityBadge severity={incident.severity} theme="light" />
            <span className="inline-flex items-center gap-1.5 text-xs text-slate-500">
              <Clock className="h-3.5 w-3.5" />
              Started {formatTimestamp(incident.startedAt)}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-700">
              <input
                type="checkbox"
                checked={forceFallback}
                onChange={(e) => setForceFallback(e.target.checked)}
                className="rounded border-slate-300 text-indigo-600"
              />
              <span>Force Fallback</span>
            </label>

            <button
              type="button"
              onClick={handleCopyLink}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              {copiedLink ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-600" />
                  Copied
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" />
                  Copy Link
                </>
              )}
            </button>

            <button
              type="button"
              onClick={handleRunInvestigation}
              disabled={investigating}
              className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-100 disabled:opacity-60"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${investigating ? 'animate-spin' : ''}`} />
              {investigating
                ? 'Running Investigation...'
                : investigation
                ? 'Re-run Investigation'
                : 'Run Investigation'}
            </button>

            <button
              type="button"
              onClick={() => navigate('/incidents')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Back to Incidents
            </button>
          </div>
        </div>

        {/* Incident Title */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-xs font-bold text-slate-500">{incident.id}</span>
              {investigation?.id && (
                <span className="rounded bg-indigo-50 px-2 py-0.5 font-mono text-[11px] font-semibold text-indigo-700">
                  {investigation.id}
                </span>
              )}
              {incident.blastRadius && (
                <span className="rounded bg-slate-200/70 px-2 py-0.5 font-mono text-[11px] font-medium text-slate-700">
                  blastRadius: {incident.blastRadius}
                </span>
              )}
            </div>
            <h1 className="mt-1 text-xl font-bold tracking-tight text-slate-900 sm:text-2xl">
              {incident.title}
            </h1>
          </div>
          <div className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-600">
            Detected: <strong className="text-slate-900">{formatTimestamp(incident.detectedAt)}</strong>
          </div>
        </div>

        {/* 3-Step Causal Flow Cards */}
        <CausalFlowBanner
          incident={incident}
          investigation={investigation}
          evidence={evidence}
        />

        {/* Root Cause & Evidence Citations Section */}
        <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-start gap-3">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-pink-50 text-pink-600">
                {isAbstained ? (
                  <ShieldQuestion className="h-5 w-5 text-amber-600" />
                ) : (
                  <Sparkles className="h-5 w-5" />
                )}
              </div>
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  {isAbstained ? 'Investigation Abstained (Insufficient Evidence)' : 'Root Cause Diagnosis'}
                </h2>
                <p className="mt-1 text-sm font-medium text-slate-700">
                  {!investigation
                    ? 'Click "Run Investigation" above to execute POST /api/incidents/:id/investigate.'
                    : isAbstained
                    ? investigation.uncertainty || 'No causal change could be verified in the telemetry window.'
                    : investigation.hypothesis}
                </p>
              </div>
            </div>

            {evidence.length > 0 && (
              <button
                type="button"
                onClick={() => handleSelectEvidence(citations[0]?.evidenceId || evidence[0]?.id)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 shadow-sm hover:bg-slate-50"
              >
                <FileSearch className="h-3.5 w-3.5 text-indigo-600" />
                Inspect Raw Evidence ({evidence.length})
              </button>
            )}
          </div>

          {/* Interactive Citation Claims */}
          {citations.length > 0 && (
            <div className="space-y-2.5">
              <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Verified &amp; Rejected Citations (Click any citation to inspect raw telemetry)
              </div>
              <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
                {citations.map((c) => (
                  <div
                    key={c.id}
                    onClick={() => handleSelectEvidence(c.evidenceId)}
                    className={`cursor-pointer rounded-xl border p-3.5 transition ${
                      c.verified
                        ? 'border-emerald-200/80 bg-emerald-50/40 hover:border-emerald-400'
                        : 'border-amber-300 bg-amber-50/60 hover:border-amber-500'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <EvidenceCitationChip
                          citationId={c.evidenceId}
                          verified={c.verified}
                          failedRules={c.failedRules}
                          active={activeEvidenceId === c.evidenceId}
                          onClick={handleSelectEvidence}
                        />
                        <span className="rounded bg-white px-1.5 py-0.5 font-mono text-[10px] font-bold text-slate-600 border border-slate-200">
                          {c.role}
                        </span>
                      </div>
                      {c.verified ? (
                        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700">
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          Verified
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-800">
                          <AlertTriangle className="h-3.5 w-3.5" />
                          {(c.failedRules || []).join(' + ') || 'Rejected'}
                        </span>
                      )}
                    </div>
                    <p className="mt-2 text-xs leading-relaxed text-slate-700">{c.claimText}</p>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Horizontal Evidence Timeline Strip */}
          <DiagnosisTimeline
            events={timelineEvents}
            onSelectEvidence={handleSelectEvidence}
          />
        </div>

        {/* Downward Flow Arrow */}
        <div className="flex justify-center">
          <div className="flex h-10 w-10 items-center justify-center rounded-full border border-pink-200 bg-pink-50 text-pink-600 shadow-sm">
            <ArrowDown className="h-5 w-5 stroke-[2.5]" />
          </div>
        </div>

        {/* Critical Failure Telemetry Section */}
        <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm space-y-4">
          <div className="flex items-start gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-fuchsia-50 text-fuchsia-700">
              <AlertTriangle className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900">Critical Failure Telemetry</h2>
              <p className="mt-0.5 text-xs text-slate-500">
                Captured metric threshold breach &amp; signal window from incident evidence
              </p>
            </div>
          </div>

          <TelemetrySpikeChart series={spikeSeries} />
        </div>

        {/* Uncertainty, Provider Telemetry & Fallback Banner */}
        {investigation && (
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-4">
            {isFallback && (
              <div className="flex items-start gap-3 rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-xs text-amber-900">
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                <div>
                  <div className="font-bold">Non-AI Rule-Based Fallback Active (provider: NON_AI_FALLBACK)</div>
                  <p className="mt-0.5">
                    Investigation ran using the deterministic heuristic engine without Gemini tokens.
                  </p>
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
              <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3">
                <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  Provider &amp; Latency
                </div>
                <div className="mt-1 font-mono text-sm font-bold text-slate-900">
                  {investigation.provider} · {formatDurationMs(investigation.latencyMs ?? 0)}
                </div>
                <div className="mt-0.5 text-xs text-slate-500">
                  Tokens: {investigation.tokensUsed ?? 'N/A (non-AI)'}
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 md:col-span-2">
                <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  Uncertainty &amp; Limitations
                </div>
                <p className="mt-1 text-xs leading-relaxed text-slate-700">
                  {investigation.uncertainty || 'No uncertainty notes reported.'}
                </p>
              </div>
            </div>
          </div>
        )}

        {/* Engineer Review & Explicit Human-in-the-Loop Approval */}
        <ApprovalPanel
          investigation={investigation}
          actions={actions}
          onReviewInvestigation={handleReviewInvestigation}
          onDecideAction={handleDecideAction}
          executionMap={executionMap}
          errorMessage={actionError}
        />
      </div>

      {/* Clickable Evidence Viewer Drawer */}
      <EvidenceViewerDrawer
        isOpen={drawerOpen}
        evidenceId={activeEvidenceId}
        evidence={activeEvidence}
        citation={activeCitation}
        allCitations={allDrawerItems}
        onSelectCitation={handleSelectEvidence}
        onClose={() => setDrawerOpen(false)}
      />
    </div>
  );
}
