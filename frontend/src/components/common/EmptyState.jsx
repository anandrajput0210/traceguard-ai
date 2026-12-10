import React from 'react';
import { CheckCircle2 } from 'lucide-react';

export default function EmptyState({
  icon: Icon = CheckCircle2,
  title = 'No records found',
  description = 'Everything looks healthy right now.',
  action,
  dark = false,
}) {
  return (
    <div
      className={`flex flex-col items-center justify-center rounded-2xl border px-6 py-12 text-center ${
        dark
          ? 'border-[#23293A] bg-[#131722] text-slate-300'
          : 'border-slate-200 bg-white text-slate-700'
      }`}
    >
      <div
        className={`mb-3 flex h-12 w-12 items-center justify-center rounded-2xl ${
          dark ? 'bg-slate-800 text-emerald-400' : 'bg-slate-100 text-slate-500'
        }`}
      >
        <Icon className="h-6 w-6" />
      </div>
      <h3 className={`text-base font-semibold ${dark ? 'text-white' : 'text-slate-900'}`}>
        {title}
      </h3>
      <p className={`mt-1 max-w-md text-sm ${dark ? 'text-slate-400' : 'text-slate-500'}`}>
        {description}
      </p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}
