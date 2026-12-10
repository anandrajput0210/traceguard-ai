import React from 'react';
import { SEVERITY_META } from '../../utils/constants';
import { normalizeSeverity } from '../../utils/formatters';

export default function SeverityBadge({
  severity,
  showLabel = true,
  theme = 'light',
  className = '',
}) {
  const key = normalizeSeverity(severity);
  const meta = SEVERITY_META[key] || SEVERITY_META.P2;
  const style = theme === 'dark' ? meta.darkBadgeClass : meta.badgeClass;

  return (
    <span
      className={`inline-flex items-center justify-center gap-1.5 rounded-md border px-2.5 py-0.5 text-xs font-semibold tracking-wide whitespace-nowrap ${style} ${className}`}
    >
      <span>{meta.code}</span>
      {showLabel && <span className="opacity-90 font-medium">· {meta.label}</span>}
    </span>
  );
}
