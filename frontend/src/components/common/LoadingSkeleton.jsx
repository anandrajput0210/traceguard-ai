import React from 'react';

export default function LoadingSkeleton({ variant = 'card', rows = 4, dark = true }) {
  const bg = dark ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-200';
  const pulse = dark ? 'bg-slate-800/80' : 'bg-slate-200/80';

  if (variant === 'table') {
    return (
      <div className={`rounded-xl border p-4 space-y-3 ${bg}`}>
        {Array.from({ length: rows }).map((_, idx) => (
          <div key={idx} className="flex items-center gap-4 animate-pulse">
            <div className={`h-4 w-2/5 rounded ${pulse}`} />
            <div className={`h-4 w-1/5 rounded ${pulse}`} />
            <div className={`h-4 w-1/6 rounded ${pulse}`} />
            <div className={`h-6 w-16 rounded-md ml-auto ${pulse}`} />
          </div>
        ))}
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
      {Array.from({ length: rows }).map((_, idx) => (
        <div key={idx} className={`rounded-xl border p-5 space-y-3 animate-pulse ${bg}`}>
          <div className={`h-3.5 w-1/3 rounded ${pulse}`} />
          <div className={`h-7 w-1/2 rounded ${pulse}`} />
          <div className={`h-3 w-2/3 rounded ${pulse}`} />
        </div>
      ))}
    </div>
  );
}
