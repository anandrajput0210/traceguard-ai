import React from 'react';
import { Menu } from 'lucide-react';

export default function TopBar({ onOpenMobileNav, title }) {
  return (
    <header className="flex h-12 items-center justify-between border-b border-slate-800/60 bg-[#0B1120] px-4 text-slate-200 lg:hidden">
      <button
        type="button"
        onClick={onOpenMobileNav}
        className="rounded-lg p-1.5 text-slate-300 hover:bg-slate-800"
        aria-label="Toggle navigation"
      >
        <Menu className="h-5 w-5" />
      </button>
      <span className="text-sm font-semibold tracking-tight text-white">
        {title || 'TraceGuard AI'}
      </span>
      <div className="w-8" />
    </header>
  );
}
