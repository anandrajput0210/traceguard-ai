import React from 'react';
import { AlertTriangle, FileCode2, ShieldCheck } from 'lucide-react';

export default function EvidenceCitationChip({
  citationId,
  verified = true,
  failedRules = [],
  active = false,
  onClick,
}) {
  return (
    <button
      type="button"
      onClick={() => onClick?.(citationId)}
      title={
        verified
          ? `Verified evidence ${citationId}`
          : `Flagged (${failedRules.join(', ') || 'Unverified'}) — click to inspect`
      }
      className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-mono text-xs font-semibold transition-all ${
        active
          ? 'border-fuchsia-500 bg-fuchsia-600 text-white shadow-sm'
          : verified
          ? 'border-indigo-500/30 bg-indigo-500/10 text-indigo-300 hover:border-indigo-400/70 hover:bg-indigo-500/20'
          : 'border-amber-500/30 bg-amber-500/10 text-amber-300 hover:border-amber-400/70 hover:bg-amber-500/20'
      }`}
    >
      <FileCode2 className="h-3 w-3" />
      <span>[{citationId}]</span>
      {verified ? (
        <ShieldCheck className="h-3 w-3 text-emerald-400" />
      ) : (
        <AlertTriangle className="h-3 w-3 text-amber-400" />
      )}
    </button>
  );
}
