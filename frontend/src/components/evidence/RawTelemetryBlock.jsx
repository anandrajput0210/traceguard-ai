import React, { useState } from 'react';
import { Check, Copy } from 'lucide-react';

export default function RawTelemetryBlock({ data }) {
  const [copied, setCopied] = useState(false);
  const formatted = typeof data === 'string' ? data : JSON.stringify(data || {}, null, 2);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(formatted);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard fallback ignored
    }
  };

  return (
    <div className="overflow-hidden rounded-xl border border-slate-800 bg-[#0B0E14]">
      <div className="flex items-center justify-between border-b border-slate-800 bg-slate-900/70 px-3.5 py-2">
        <span className="font-mono text-[11px] font-medium uppercase tracking-wider text-slate-400">
          Raw Telemetry JSON
        </span>
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs font-medium text-slate-200 hover:bg-slate-700"
        >
          {copied ? (
            <>
              <Check className="h-3.5 w-3.5 text-emerald-400" />
              <span>Copied</span>
            </>
          ) : (
            <>
              <Copy className="h-3.5 w-3.5" />
              <span>Copy JSON</span>
            </>
          )}
        </button>
      </div>
      <pre className="max-h-[380px] overflow-auto p-4 font-mono text-xs leading-relaxed text-emerald-300">
        <code>{formatted}</code>
      </pre>
    </div>
  );
}
