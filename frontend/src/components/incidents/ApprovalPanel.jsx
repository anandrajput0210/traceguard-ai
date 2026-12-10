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
    <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-4">
        <div>
          <h3 className="text-base font-bold text-slate-900">
            Engineer Review &amp; Human-in-the-Loop Approval
          </h3>
          <p className="text-xs text-slate-500">
            Step 1 confirms or rejects the investigation ({investigation?.id || '—'}). Step 2 records an immutable APPROVE or BLOCK decision.
          </p>
        </div>
        <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-200 bg-amber-50 px-3 py-1 text-xs font-semibold text-amber-800">
          <Lock className="h-3.5 w-3.5" />
          Autonomous Execution Disabled
        </span>
      </div>

      {errorMessage && (
        <div className="flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-800">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
          <span>{errorMessage}</span>
        </div>
      )}

      {/* Operator Identity & Audit Note */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div>
          <label className="block text-xs font-semibold text-slate-700">
            Reviewer / Operator Name (required)
          </label>
          <input
            type="text"
            value={reviewerName}
            onChange={(e) => setReviewerName(e.target.value)}
            placeholder="e.g. demo-operator"
            className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-800 focus:border-indigo-500 focus:outline-none"
          />
        </div>
        <div>
          <label className="block text-xs font-semibold text-slate-700">
            Audit Note (optional, attached to action decision)
          </label>
          <input
            type="text"
            value={auditNote}
            onChange={(e) => setAuditNote(e.target.value)}
            placeholder="Reason or verification reference..."
            className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-800 focus:border-indigo-500 focus:outline-none"
          />
        </div>
      </div>

      {/* Step 1: Diagnosis Verification */}
      <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-bold uppercase tracking-wider text-slate-700">
            Step 1 — Investigation Review ({investigation?.id || 'No Investigation'})
          </span>
          {investigation && (invStatus === 'CONFIRMED' || invStatus === 'REJECTED') && (
            <span
              className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                invStatus === 'CONFIRMED'
                  ? 'bg-emerald-100 text-emerald-800'
                  : 'bg-rose-100 text-rose-800'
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
          <p className="text-xs text-slate-500">
            Run an investigation first to review the diagnosis.
          </p>
        ) : invStatus === 'INSUFFICIENT_EVIDENCE' ? (
          <p className="text-xs text-amber-800">
            Investigation abstained with <span className="font-mono font-semibold">INSUFFICIENT_EVIDENCE</span>; no diagnosis to confirm and no actions proposed.
          </p>
        ) : invStatus === 'CONFIRMED' || invStatus === 'REJECTED' ? (
          <div className="text-xs text-slate-600">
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
              className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 bg-white px-4 py-2 text-xs font-semibold text-rose-700 transition hover:bg-rose-50 disabled:opacity-50"
            >
              <ThumbsDown className="h-3.5 w-3.5" />
              Reject Diagnosis
            </button>
          </div>
        )}
      </div>

      {/* Step 2: Proposed Remediation Actions */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-bold uppercase tracking-wider text-slate-700">
            Step 2 — Proposed Remediation Actions ({actions.length})
          </span>
          {!isConfirmed && actions.length > 0 && (
            <span className="text-[11px] font-medium text-amber-700">
              Confirm investigation in Step 1 to unlock APPROVE (BLOCK is always allowed)
            </span>
          )}
        </div>

        <div className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900">
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
          <span>
            <strong>Human approval required</strong> — Decisions are append-only and immutable once APPROVED or BLOCKED.
          </span>
        </div>

        {actions.length === 0 ? (
          <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-500">
            No remediation actions proposed for this incident.
          </div>
        ) : (
          <div className="space-y-3">
            {actions.map((action) => {
              const decided = action.approvalStatus === 'APPROVED' || action.approvalStatus === 'BLOCKED';
              const execution = executionMap[action.id];

              return (
                <div
                  key={action.id}
                  className="rounded-xl border border-slate-200 bg-white p-4 space-y-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-xs font-bold text-slate-700">
                        {action.id}
                      </span>
                      <span className="text-sm font-bold text-slate-900">{action.title}</span>
                    </div>
                    <span
                      className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                        action.approvalStatus === 'APPROVED'
                          ? 'bg-emerald-100 text-emerald-800'
                          : action.approvalStatus === 'BLOCKED'
                          ? 'bg-rose-100 text-rose-800'
                          : 'bg-amber-100 text-amber-800'
                      }`}
                    >
                      {action.approvalStatus}
                    </span>
                  </div>

                  <div className="flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-900 px-3 py-2 font-mono text-xs text-emerald-300">
                    <Terminal className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                    <span className="overflow-x-auto whitespace-nowrap">{action.dryRunCommand}</span>
                  </div>

                  {decided ? (
                    <div className="space-y-2">
                      <div
                        className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3.5 py-2.5 text-xs font-medium ${
                          action.approvalStatus === 'APPROVED'
                            ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                            : 'border-rose-200 bg-rose-50 text-rose-900'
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
                        <div className="rounded-lg border border-indigo-200 bg-indigo-50 px-3.5 py-2 text-xs text-indigo-900">
                          <strong>Sandbox Execution ({execution.status}):</strong> {execution.detail}
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-center gap-2.5">
                      <button
                        type="button"
                        disabled={!isConfirmed || !reviewerName.trim()}
                        onClick={() => setModalTarget({ action, decision: 'APPROVE' })}
                        title={
                          isConfirmed
                            ? 'Approve and execute dry-run rollback against sandbox'
                            : 'Investigation must be CONFIRMED first'
                        }
                        className="inline-flex items-center gap-1.5 rounded-lg bg-[#0B66FF] px-4 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-45"
                      >
                        <ShieldCheck className="h-4 w-4" />
                        Approve Proposed Action
                      </button>
                      <button
                        type="button"
                        disabled={!reviewerName.trim()}
                        onClick={() => setModalTarget({ action, decision: 'BLOCK' })}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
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
            ? `Approving executes "${modalTarget?.action?.dryRunCommand?.replace(' --dry-run', '')}" against the sandbox and writes an immutable APPROVED audit record.`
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
