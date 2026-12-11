import React, { useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Lock,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  ThumbsDown,
  ThumbsUp,
  XCircle,
} from 'lucide-react';
import ConfirmModal from '../common/ConfirmModal';
import { formatTimestamp } from '../../utils/formatters';

function AuditTrail({ entries = [] }) {
  if (!Array.isArray(entries) || entries.length === 0) return null;

  return (
    <ol className="space-y-2 border-l border-slate-700 pl-3">
      {entries.map((entry, index) => (
        <li key={`${entry.timestamp}-${index}`} className="text-xs">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="font-semibold text-slate-200">{entry.actor || 'Operator'}</span>
            <span className="font-mono text-cyan-300">
              {entry.previousStatus} → {entry.newStatus}
            </span>
            <time className="text-slate-500">{formatTimestamp(entry.timestamp)}</time>
          </div>
          {entry.reason && <p className="mt-1 text-slate-400">{entry.reason}</p>}
        </li>
      ))}
    </ol>
  );
}

export default function ApprovalPanel({
  investigation,
  actions = [],
  onReviewInvestigation,
  onDecideAction,
  executionMap = {},
  errorMessage = null,
}) {
  const [reviewerName, setReviewerName] = useState('on-call-engineer');
  const [auditNote, setAuditNote] = useState('');
  const [submittingReview, setSubmittingReview] = useState(false);
  const [modalTarget, setModalTarget] = useState(null); // { action, decision: 'APPROVE' | 'BLOCK' }
  const [submittingDecision, setSubmittingDecision] = useState(false);

  const invStatus = investigation?.status;
  const canReview = invStatus === 'HYPOTHESIS';
  const isConfirmed = invStatus === 'CONFIRMED';

  const handleReview = async (decision) => {
    if (!investigation?.id || !reviewerName.trim()) return;
    setSubmittingReview(true);
    try {
      await onReviewInvestigation?.(investigation.id, {
        decision,
        reviewedBy: reviewerName.trim(),
      });
    } finally {
      setSubmittingReview(false);
    }
  };

  const handleConfirmModal = async () => {
    if (!modalTarget) return;
    setSubmittingDecision(true);
    try {
      await onDecideAction?.(modalTarget.action.id, {
        decision: modalTarget.decision,
        decidedBy: reviewerName.trim() || 'on-call-engineer',
        auditNote: auditNote.trim() || undefined,
      });
      setModalTarget(null);
    } finally {
      setSubmittingDecision(false);
    }
  };

  return (
    <div className="space-y-6 rounded-2xl border border-slate-800 bg-slate-900 p-6 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-4">
        <div>
          <h3 className="text-base font-bold text-white">
            Engineer Review &amp; Human-in-the-Loop Approval
          </h3>
          <p className="text-xs text-slate-400">
            Step 1 confirms or rejects the investigation ({investigation?.id || '—'}). Step 2 records an immutable APPROVE or BLOCK decision.
          </p>
        </div>
        <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/30 bg-amber-500/10 px-3 py-1 text-xs font-semibold text-amber-200">
          <Lock className="h-3.5 w-3.5" />
          Autonomous Execution Disabled
        </span>
      </div>

      {errorMessage && (
        <div className="flex items-start gap-2.5 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs font-medium text-rose-200">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
          <span>{errorMessage}</span>
        </div>
      )}

      {/* Operator Identity & Audit Note */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div>
          <label className="block text-xs font-semibold text-slate-300">
            Reviewer / Operator Name (required)
          </label>
          <input
            type="text"
            value={reviewerName}
            onChange={(e) => setReviewerName(e.target.value)}
            placeholder="e.g. demo-operator"
            className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 focus:border-indigo-500 focus:outline-none"
          />
        </div>
        <div>
          <label className="block text-xs font-semibold text-slate-300">
            Audit Note (optional, attached to action decision)
          </label>
          <input
            type="text"
            value={auditNote}
            onChange={(e) => setAuditNote(e.target.value)}
            placeholder="Reason or verification reference..."
            className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 focus:border-indigo-500 focus:outline-none"
          />
        </div>
      </div>

      {/* Step 1: Diagnosis Verification */}
      <div className="space-y-3 rounded-xl border border-slate-800 bg-slate-950 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-bold uppercase tracking-wider text-slate-300">
            Step 1 — Investigation Review ({investigation?.id || 'No Investigation'})
          </span>
          {investigation && (invStatus === 'CONFIRMED' || invStatus === 'REJECTED') && (
            <span
              className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                invStatus === 'CONFIRMED'
                  ? 'bg-emerald-500/15 text-emerald-300'
                  : 'bg-rose-500/15 text-rose-300'
              }`}
            >
              {invStatus === 'CONFIRMED' ? (
                <CheckCircle2 className="h-3.5 w-3.5" />
              ) : (
                <XCircle className="h-3.5 w-3.5" />
              )}
              {invStatus}
            </span>
          )}
        </div>

        {!investigation ? (
          <p className="text-xs text-slate-400">
            Run an investigation first to review the diagnosis.
          </p>
        ) : invStatus === 'INSUFFICIENT_EVIDENCE' ? (
          <p className="text-xs text-amber-300">
            Investigation abstained with <span className="font-mono font-semibold">INSUFFICIENT_EVIDENCE</span>; no diagnosis to confirm and no actions proposed.
          </p>
        ) : invStatus === 'CONFIRMED' || invStatus === 'REJECTED' ? (
          <div className="text-xs text-slate-400">
            Reviewed by <strong>{investigation.reviewedBy || 'Operator'}</strong> at{' '}
            {formatTimestamp(investigation.reviewedAt)}
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              disabled={!canReview || submittingReview || !reviewerName.trim()}
              onClick={() => handleReview('CONFIRM')}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-emerald-700 disabled:opacity-50"
            >
              <ThumbsUp className="h-3.5 w-3.5" />
              Confirm Diagnosis
            </button>
            <button
              type="button"
              disabled={!canReview || submittingReview || !reviewerName.trim()}
              onClick={() => handleReview('REJECT')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/30 bg-slate-900 px-4 py-2 text-xs font-semibold text-rose-300 transition hover:bg-rose-500/10 disabled:opacity-50"
            >
              <ThumbsDown className="h-3.5 w-3.5" />
              Reject Diagnosis
            </button>
          </div>
        )}
        {investigation && <AuditTrail entries={investigation.auditTrail} />}
      </div>

      {/* Step 2: Proposed Remediation Actions */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-bold uppercase tracking-wider text-slate-300">
            Step 2 — Proposed Remediation Actions ({actions.length})
          </span>
          {!isConfirmed && actions.length > 0 && (
            <span className="text-[11px] font-medium text-amber-300">
              Confirm investigation in Step 1 to unlock APPROVE (BLOCK is always allowed)
            </span>
          )}
        </div>

        <div className="flex items-start gap-2.5 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-200">
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
          <span>
            <strong>Human approval required</strong> — Decisions are append-only and immutable once APPROVED_DRY_RUN or BLOCKED.
          </span>
        </div>

        {actions.length === 0 ? (
          <div className="rounded-xl border border-slate-800 bg-slate-950 px-4 py-3 text-xs text-slate-400">
            No remediation actions proposed for this incident.
          </div>
        ) : (
          <div className="space-y-3">
            {actions.map((action) => {
              const isApproved = ['APPROVED', 'APPROVED_DRY_RUN'].includes(action.approvalStatus);
              const decided = isApproved || action.approvalStatus === 'BLOCKED';
              const execution = executionMap[action.id];

              return (
                <div
                  key={action.id}
                  className="space-y-3 rounded-xl border border-slate-800 bg-slate-950 p-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="rounded bg-slate-800 px-2 py-0.5 font-mono text-xs font-bold text-slate-300">
                        {action.id}
                      </span>
                      <span className="text-sm font-bold text-white">{action.title}</span>
                    </div>
                    <span
                      className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                        isApproved
                          ? 'bg-emerald-500/15 text-emerald-300'
                          : action.approvalStatus === 'BLOCKED'
                          ? 'bg-rose-500/15 text-rose-300'
                          : 'bg-amber-500/15 text-amber-300'
                      }`}
                    >
                      {action.approvalStatus}
                    </span>
                  </div>

                  <div className="flex items-center gap-2 rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 font-mono text-xs text-emerald-300">
                    <Terminal className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                    <span className="overflow-x-auto whitespace-nowrap">{action.dryRunCommand}</span>
                  </div>

                  {decided ? (
                    <div className="space-y-2">
                      <div
                        className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3.5 py-2.5 text-xs font-medium ${
                          isApproved
                            ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
                            : 'border-rose-500/30 bg-rose-500/10 text-rose-200'
                        }`}
                      >
                        <span>
                          <strong>{action.approvalStatus}</strong> by{' '}
                          {action.decidedBy || 'Operator'}
                          {action.auditNote ? ` — "${action.auditNote}"` : ''}
                        </span>
                        <span>{formatTimestamp(action.decidedAt)}</span>
                      </div>
                      {execution && (
                        <div className="rounded-lg border border-indigo-500/30 bg-indigo-500/10 px-3.5 py-2 text-xs text-indigo-200">
                          <strong>Sandbox Execution ({execution.status}):</strong> {execution.detail}
                        </div>
                      )}
                      <AuditTrail entries={action.auditTrail} />
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-center gap-2.5">
                      <button
                        type="button"
                        disabled={!isConfirmed || !reviewerName.trim()}
                        onClick={() => setModalTarget({ action, decision: 'APPROVE' })}
                        title={
                          isConfirmed
                            ? 'Record APPROVED_DRY_RUN and preview the rollback'
                            : 'Investigation must be CONFIRMED first'
                        }
                        className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-600 px-4 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-cyan-500 disabled:cursor-not-allowed disabled:opacity-45"
                      >
                        <ShieldCheck className="h-4 w-4" />
                        Approve Proposed Action
                      </button>
                      <button
                        type="button"
                        disabled={!reviewerName.trim()}
                        onClick={() => setModalTarget({ action, decision: 'BLOCK' })}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-4 py-2 text-xs font-semibold text-slate-200 transition hover:bg-slate-800 disabled:opacity-50"
                      >
                        <XCircle className="h-4 w-4 text-rose-500" />
                        Block Action
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      <ConfirmModal
        isOpen={Boolean(modalTarget)}
        variant={modalTarget?.decision === 'BLOCK' ? 'danger' : 'primary'}
        title={
          modalTarget?.decision === 'APPROVE'
            ? `Approve ${modalTarget?.action?.id}?`
            : `Block ${modalTarget?.action?.id}?`
        }
        description={
          modalTarget?.decision === 'APPROVE'
            ? `Approving records an immutable APPROVED_DRY_RUN decision and returns a preview for "${modalTarget?.action?.dryRunCommand}". No live infrastructure changes are applied.`
            : `Blocking "${modalTarget?.action?.title}" writes an immutable BLOCKED audit record. Nothing will be executed.`
        }
        confirmLabel={
          modalTarget?.decision === 'APPROVE'
            ? 'Confirm & Approve Action'
            : 'Confirm & Block Action'
        }
        loading={submittingDecision}
        onConfirm={handleConfirmModal}
        onCancel={() => setModalTarget(null)}
      />
    </div>
  );
}
