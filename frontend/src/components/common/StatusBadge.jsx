import React from 'react';
import { INVESTIGATION_STATUS_META } from '../../utils/constants';
import { normalizeInvestigationStatus } from '../../utils/formatters';

export default function StatusBadge({ status, theme = 'light', className = '' }) {
  const key = normalizeInvestigationStatus(status);
  const meta = INVESTIGATION_STATUS_META[key] || INVESTIGATION_STATUS_META.UNINVESTIGATED;
  const style = theme === 'dark' ? meta.darkClass : meta.lightClass;

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium whitespace-nowrap ${style} ${className}`}
    >
      <span
        className={`h-1.5 w-1.5 rounded-full ${
          key === 'CONFIRMED'
            ? 'bg-emerald-500'
            : key === 'REJECTED'
            ? 'bg-rose-500'
            : key === 'INSUFFICIENT_EVIDENCE'
            ? 'bg-amber-500'
            : key === 'HYPOTHESIS'
            ? 'bg-purple-500'
            : 'bg-slate-400'
        }`}
      />
      {meta.label}
    </span>
  );
}
