import React, { useState } from 'react';
import { Calendar, ChevronDown, Filter, Search, X } from 'lucide-react';
import { MICROSERVICES } from '../../utils/constants';

export default function IncidentFilters({
  searchQuery,
  onSearchChange,
  selectedSeverity,
  onSeverityChange,
  selectedService,
  onServiceChange,
  selectedStatus,
  onStatusChange,
  timeRange,
  onTimeRangeChange,
  onClearAll,
}) {
  const [dropdownOpen, setDropdownOpen] = useState(false);

  const activeFilterCount =
    (selectedSeverity !== 'all' ? 1 : 0) +
    (selectedService !== 'all' ? 1 : 0) +
    (selectedStatus !== 'all' ? 1 : 0);

  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      {/* Search + Active Filter Chips */}
      <div className="flex flex-wrap items-center gap-2.5 flex-1 min-w-[240px]">
        <div className="relative flex-1 max-w-sm">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Search incident title, ID, or blast radius..."
            className="w-full rounded-lg border border-slate-200 bg-white py-2 pl-9 pr-3 text-sm text-slate-800 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
          />
        </div>

        {selectedSeverity !== 'all' && (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-blue-200 bg-blue-50 px-2.5 py-1 text-xs font-medium text-blue-700">
            Severity: {selectedSeverity}
            <button type="button" onClick={() => onSeverityChange('all')}>
              <X className="h-3 w-3" />
            </button>
          </span>
        )}
        {selectedService !== 'all' && (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-blue-200 bg-blue-50 px-2.5 py-1 text-xs font-medium text-blue-700">
            Service: {selectedService}
            <button type="button" onClick={() => onServiceChange('all')}>
              <X className="h-3 w-3" />
            </button>
          </span>
        )}
        {selectedStatus !== 'all' && (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-blue-200 bg-blue-50 px-2.5 py-1 text-xs font-medium text-blue-700">
            Status: {selectedStatus}
            <button type="button" onClick={() => onStatusChange('all')}>
              <X className="h-3 w-3" />
            </button>
          </span>
        )}
      </div>

      {/* Right Controls: Add Filters + Date Range */}
      <div className="flex items-center gap-2.5">
        <div className="relative">
          <button
            type="button"
            onClick={() => setDropdownOpen((o) => !o)}
            className="inline-flex items-center gap-2 rounded-lg bg-[#0B66FF] px-3.5 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-blue-700"
          >
            <Filter className="h-3.5 w-3.5" />
            <span>Add Filters{activeFilterCount > 0 ? ` (${activeFilterCount})` : ''}</span>
            <ChevronDown className="h-3.5 w-3.5" />
          </button>

          {dropdownOpen && (
            <div className="absolute right-0 z-30 mt-2 w-72 rounded-xl border border-slate-200 bg-white p-4 shadow-xl text-slate-800 space-y-3">
              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  Severity
                </label>
                <select
                  value={selectedSeverity}
                  onChange={(e) => onSeverityChange(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-800"
                >
                  <option value="all">All Severities</option>
                  <option value="P1">P1 · Critical</option>
                  <option value="P2">P2 · High</option>
                  <option value="P3">P3 · Low</option>
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  Service
                </label>
                <select
                  value={selectedService}
                  onChange={(e) => onServiceChange(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-800"
                >
                  <option value="all">All Services</option>
                  {MICROSERVICES.map((svc) => (
                    <option key={svc.id} value={svc.id}>
                      {svc.id}
                    </option>
                  ))}
                  <option value="postgres">postgres</option>
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  Investigation Status
                </label>
                <select
                  value={selectedStatus}
                  onChange={(e) => onStatusChange(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-800"
                >
                  <option value="all">All Statuses</option>
                  <option value="UNINVESTIGATED">Uninvestigated</option>
                  <option value="HYPOTHESIS">AI Hypothesis</option>
                  <option value="INSUFFICIENT_EVIDENCE">Abstained (Insufficient Evidence)</option>
                  <option value="CONFIRMED">Confirmed</option>
                  <option value="REJECTED">Rejected</option>
                </select>
              </div>

              <div className="flex items-center justify-between border-t border-slate-100 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    onClearAll();
                    setDropdownOpen(false);
                  }}
                  className="text-xs font-medium text-slate-500 hover:text-slate-800"
                >
                  Reset filters
                </button>
                <button
                  type="button"
                  onClick={() => setDropdownOpen(false)}
                  className="rounded-md bg-slate-900 px-3 py-1 text-xs font-semibold text-white"
                >
                  Done
                </button>
              </div>
            </div>
          )}
        </div>

        <div className="relative flex items-center">
          <Calendar className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-slate-400" />
          <select
            value={timeRange}
            onChange={(e) => onTimeRangeChange(e.target.value)}
            className="rounded-lg border border-slate-200 bg-white py-2 pl-8 pr-3 text-xs font-medium text-slate-700 focus:border-blue-500 focus:outline-none"
          >
            <option value="all">All Time Range</option>
            <option value="15m">Last 15 minutes</option>
            <option value="1h">Last 1 hour</option>
            <option value="24h">Last 24 hours</option>
          </select>
        </div>
      </div>
    </div>
  );
}
