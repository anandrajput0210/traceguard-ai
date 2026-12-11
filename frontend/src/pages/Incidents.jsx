import React, { useEffect, useMemo, useRef, useState } from 'react';
import { FileText, FlaskConical, Hash, RefreshCw, ShieldCheck } from 'lucide-react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useIncidents } from '../hooks/useIncidents';
import { POLL_INTERVAL_MS } from '../utils/constants';
import { normalizeInvestigationStatus, normalizeSeverity } from '../utils/formatters';
import IncidentFilters from '../components/incidents/IncidentFilters';
import IncidentTable from '../components/incidents/IncidentTable';
import LoadingSkeleton from '../components/common/LoadingSkeleton';
import EmptyState from '../components/common/EmptyState';

export default function Incidents() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const initialService = searchParams.get('service') || 'all';
  const initialTraceId = searchParams.get('traceId') || '';

  const [traceIdInput, setTraceIdInput] = useState(initialTraceId);
  const [traceIdFilter, setTraceIdFilter] = useState(initialTraceId);
  const { incidents, loading, refreshing, refreshNow } = useIncidents(
    POLL_INTERVAL_MS,
    traceIdFilter
  );
  const previousTraceId = useRef(traceIdFilter);

  useEffect(() => {
    const timer = window.setTimeout(() => setTraceIdFilter(traceIdInput.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [traceIdInput]);

  useEffect(() => {
    if (previousTraceId.current === traceIdFilter) return;
    previousTraceId.current = traceIdFilter;
    refreshNow();
  }, [traceIdFilter, refreshNow]);

  const [activeTab, setActiveTab] = useState('unresolved'); // 'unresolved' | 'resolved'
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedSeverity, setSelectedSeverity] = useState('all');
  const [selectedService, setSelectedService] = useState(initialService);
  const [selectedStatus, setSelectedStatus] = useState('all');
  const [timeRange, setTimeRange] = useState('all');
  const [page, setPage] = useState(1);

  const unresolvedList = useMemo(
    () => incidents.filter((inc) => inc.status !== 'RESOLVED'),
    [incidents]
  );
  const resolvedList = useMemo(
    () => incidents.filter((inc) => inc.status === 'RESOLVED'),
    [incidents]
  );

  const filteredIncidents = useMemo(() => {
    const base = activeTab === 'unresolved' ? unresolvedList : resolvedList;
    const q = searchQuery.trim().toLowerCase();
    const nowMs = Date.now();
    const cutoffMs =
      timeRange === '15m'
        ? 15 * 60 * 1000
        : timeRange === '1h'
        ? 60 * 60 * 1000
        : timeRange === '24h'
        ? 24 * 60 * 60 * 1000
        : null;

    return base.filter((inc) => {
      if (q) {
        const matchesQuery =
          inc.title?.toLowerCase().includes(q) ||
          inc.id?.toLowerCase().includes(q) ||
          (inc.blastRadius || '').toLowerCase().includes(q);
        if (!matchesQuery) return false;
      }

      if (selectedSeverity !== 'all' && normalizeSeverity(inc.severity) !== selectedSeverity) {
        return false;
      }

      if (
        selectedService !== 'all' &&
        !(inc.affectedServices || []).includes(selectedService) &&
        !(inc.blastRadius || '').includes(selectedService)
      ) {
        return false;
      }

      if (
        selectedStatus !== 'all' &&
        normalizeInvestigationStatus(inc.investigationStatus) !== selectedStatus
      ) {
        return false;
      }

      if (cutoffMs && (inc.startedAt || inc.createdAt)) {
        const age = nowMs - new Date(inc.startedAt || inc.createdAt).getTime();
        if (age > cutoffMs) return false;
      }

      return true;
    });
  }, [
    activeTab,
    unresolvedList,
    resolvedList,
    searchQuery,
    selectedSeverity,
    selectedService,
    selectedStatus,
    timeRange,
  ]);

  const handleClearFilters = () => {
    setSearchQuery('');
    setSelectedSeverity('all');
    setSelectedService('all');
    setSelectedStatus('all');
    setTimeRange('all');
    setTraceIdInput('');
    setPage(1);
  };

  return (
    <div className="min-h-full bg-slate-950 px-4 py-6 text-slate-100 sm:px-8">
      <div className="mx-auto max-w-7xl space-y-5">
        {/* Top Header */}
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-slate-800 bg-slate-900 text-cyan-400">
              <FileText className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-xl font-bold tracking-tight text-white">Incidents</h1>
              <p className="text-xs text-slate-400">
                TraceGuard automated detection &amp; RCA queue (<code className="font-mono text-slate-300">GET /api/incidents</code>)
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={refreshNow}
              disabled={refreshing}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs font-semibold text-slate-200 shadow-sm hover:bg-slate-800"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              Refresh
            </button>

            <button
              type="button"
              onClick={() => navigate('/sandbox')}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#0B66FF] px-3.5 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-blue-700"
            >
              <FlaskConical className="h-3.5 w-3.5" />
              Go to Sandbox
            </button>
          </div>
        </div>

        {/* Status Tabs */}
        <div className="flex items-center gap-6 border-b border-slate-800">
          <button
            type="button"
            onClick={() => {
              setActiveTab('unresolved');
              setPage(1);
            }}
            className={`relative pb-3 text-sm font-semibold transition ${
              activeTab === 'unresolved'
                ? 'text-cyan-300'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Unresolved Incidents
            <span
              className={`ml-2 rounded-full px-2 py-0.5 text-xs ${
                activeTab === 'unresolved'
                  ? 'bg-cyan-500/15 text-cyan-300'
                  : 'bg-slate-800 text-slate-400'
              }`}
            >
              {unresolvedList.length}
            </span>
            {activeTab === 'unresolved' && (
              <span className="absolute inset-x-0 bottom-0 h-0.5 rounded-full bg-cyan-400" />
            )}
          </button>

          <button
            type="button"
            onClick={() => {
              setActiveTab('resolved');
              setPage(1);
            }}
            className={`relative pb-3 text-sm font-semibold transition ${
              activeTab === 'resolved'
                ? 'text-cyan-300'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Resolved Incidents
            <span
              className={`ml-2 rounded-full px-2 py-0.5 text-xs ${
                activeTab === 'resolved'
                  ? 'bg-cyan-500/15 text-cyan-300'
                  : 'bg-slate-800 text-slate-400'
              }`}
            >
              {resolvedList.length}
            </span>
            {activeTab === 'resolved' && (
              <span className="absolute inset-x-0 bottom-0 h-0.5 rounded-full bg-cyan-400" />
            )}
          </button>
        </div>

        <label className="flex max-w-xl items-center gap-2 rounded-lg border border-slate-800 bg-slate-900 px-3 py-2 text-slate-400 focus-within:border-cyan-500">
          <Hash className="h-4 w-4 shrink-0" />
          <span className="shrink-0 text-xs font-semibold">Trace ID</span>
          <input
            type="search"
            value={traceIdInput}
            onChange={(event) => {
              setTraceIdInput(event.target.value);
              setPage(1);
            }}
            placeholder="Filter incidents by x-trace-id"
            className="min-w-0 flex-1 bg-transparent text-sm text-slate-100 outline-none placeholder:text-slate-500"
            aria-label="Filter incidents by trace ID"
          />
        </label>

        {/* Filter Toolbar */}
        <IncidentFilters
          searchQuery={searchQuery}
          onSearchChange={(val) => {
            setSearchQuery(val);
            setPage(1);
          }}
          selectedSeverity={selectedSeverity}
          onSeverityChange={(val) => {
            setSelectedSeverity(val);
            setPage(1);
          }}
          selectedService={selectedService}
          onServiceChange={(val) => {
            setSelectedService(val);
            setPage(1);
          }}
          selectedStatus={selectedStatus}
          onStatusChange={(val) => {
            setSelectedStatus(val);
            setPage(1);
          }}
          timeRange={timeRange}
          onTimeRangeChange={(val) => {
            setTimeRange(val);
            setPage(1);
          }}
          onClearAll={handleClearFilters}
        />

        {/* Table / Loading / Empty */}
        {loading && incidents.length === 0 ? (
          <LoadingSkeleton variant="table" rows={5} dark />
        ) : filteredIncidents.length === 0 ? (
          <EmptyState
            icon={ShieldCheck}
            title="No matching incidents"
            description="Adjust your filters or inject a fault scenario in Sandbox to trigger new TraceGuard detections."
            dark
            action={
              <button
                type="button"
                onClick={handleClearFilters}
                className="rounded-lg border border-slate-700 bg-slate-900 px-4 py-2 text-xs font-semibold text-slate-200 hover:bg-slate-800"
              >
                Reset Filters
              </button>
            }
          />
        ) : (
          <IncidentTable
            incidents={filteredIncidents}
            page={page}
            pageSize={7}
            onPageChange={setPage}
          />
        )}
      </div>
    </div>
  );
}
