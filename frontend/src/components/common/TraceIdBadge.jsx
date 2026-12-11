import React, { useEffect, useState } from 'react';
import { Check, Copy } from 'lucide-react';

export default function TraceIdBadge({ traceId, dark = false }) {
  const [copyState, setCopyState] = useState('idle');

  useEffect(() => {
    if (copyState === 'idle') return undefined;
    const timer = window.setTimeout(() => setCopyState('idle'), 1600);
    return () => window.clearTimeout(timer);
  }, [copyState]);

  if (!traceId) return null;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(traceId);
      setCopyState('copied');
    } catch {
      setCopyState('failed');
    }
  };

  const colors = dark
    ? 'border-cyan-500/30 bg-cyan-500/10 text-cyan-200 hover:bg-cyan-500/20'
    : 'border-cyan-700/20 bg-cyan-50 text-cyan-800 hover:bg-cyan-100';

  return (
    <button
      type="button"
      onClick={handleCopy}
      title={`Copy x-trace-id ${traceId}`}
      aria-label={`Copy x-trace-id ${traceId}`}
      className={`inline-flex max-w-full items-center gap-1.5 rounded-md border px-2 py-1 font-mono text-[11px] transition ${colors}`}
    >
      <span className="shrink-0 text-[9px] font-bold uppercase tracking-wide opacity-70">
        x-trace-id
      </span>
      <span className="max-w-[13rem] truncate">{traceId}</span>
      {copyState === 'copied' ? (
        <Check className="h-3 w-3 shrink-0 text-emerald-500" />
      ) : (
        <Copy className="h-3 w-3 shrink-0" />
      )}
      <span className="sr-only">
        {copyState === 'copied' ? 'Copied' : copyState === 'failed' ? 'Copy failed' : ''}
      </span>
    </button>
  );
}
