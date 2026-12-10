import React from 'react';
import { ChevronLeft, ChevronRight, MessageSquareText } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import SeverityBadge from '../common/SeverityBadge';
import StatusBadge from '../common/StatusBadge';
import { formatRelativeTime, formatTimestamp } from '../../utils/formatters';

export default function IncidentTable({
  incidents = [],
  page = 1,
  pageSize = 7,
  onPageChange,
}) {
  const navigate = useNavigate();
  const totalPages = Math.max(1, Math.ceil(incidents.length / pageSize));
  const currentPage = Math.min(page, totalPages);
  const startIdx = (currentPage - 1) * pageSize;
  const paged = incidents.slice(startIdx, startIdx + pageSize);

  return (
    <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
      <div className="overflow-x-auto">
        <table className="min-w-full divide-y divide-slate-200 text-left">
          <thead className="bg-slate-50/90">
            <tr className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              <th className="px-5 py-3.5">Brief Description</th>
              <th className="px-4 py-3.5">Blast Radius</th>
              <th className="px-4 py-3.5 text-center">Alerts</th>
              <th className="px-4 py-3.5">Started</th>
              <th className="px-4 py-3.5">Investigation Status</th>
              <th className="px-4 py-3.5">Severity</th>
              <th className="w-10 px-3 py-3.5" />
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 text-sm text-slate-700">
            {paged.map((inc) => (
              <tr
                key={inc.id}
                onClick={() => navigate(`/incidents/${inc.id}`)}
                className="cursor-pointer transition-colors hover:bg-blue-50/50"
              >
                <td className="px-5 py-4">
                  <div className="font-medium text-slate-900">{inc.title}</div>
                  <div className="mt-0.5 flex items-center gap-2 font-mono text-[11px] text-slate-400">
                    <span>{inc.id}</span>
                    <span>·</span>
                    <span>{inc.status}</span>
                  </div>
                </td>

                <td className="px-4 py-4">
                  <div className="flex flex-wrap gap-1.5">
                    {(inc.affectedServices || []).length > 0 ? (
                      inc.affectedServices.map((svc) => (
                        <span
                          key={svc}
                          className="rounded-md border border-slate-200 bg-slate-100 px-2 py-0.5 font-mono text-[11px] font-medium text-slate-700"
                        >
                          {svc}
                        </span>
                      ))
                    ) : (
                      <span className="text-xs text-slate-400">—</span>
                    )}
                  </div>
                </td>

                <td className="px-4 py-4 text-center">
                  <span className="inline-flex items-center gap-1 font-mono text-xs font-medium text-slate-600">
                    {inc.alertCount ?? 0}
                    <MessageSquareText className="h-3.5 w-3.5 text-slate-400" />
                  </span>
                </td>

                <td
                  className="px-4 py-4 text-xs text-slate-600 whitespace-nowrap"
                  title={formatTimestamp(inc.startedAt || inc.createdAt)}
                >
                  {formatRelativeTime(inc.startedAt || inc.createdAt)}
                </td>

                <td className="px-4 py-4">
                  <StatusBadge status={inc.investigationStatus} theme="light" />
                </td>

                <td className="px-4 py-4">
                  <SeverityBadge severity={inc.severity} showLabel theme="light" />
                </td>

                <td className="px-3 py-4 text-right text-slate-400">
                  <ChevronRight className="h-4 w-4 inline-block" />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Pagination Footer */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-white px-5 py-3 text-xs text-slate-500">
        <div>
          Showing <strong className="text-slate-800">{paged.length}</strong> of{' '}
          <strong className="text-slate-800">{incidents.length}</strong> incidents
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            disabled={currentPage <= 1}
            onClick={() => onPageChange(currentPage - 1)}
            className="rounded-md border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-50 disabled:opacity-40"
            aria-label="Previous page"
          >
            <ChevronLeft className="h-3.5 w-3.5" />
          </button>
          {Array.from({ length: totalPages }).map((_, idx) => {
            const p = idx + 1;
            return (
              <button
                key={p}
                type="button"
                onClick={() => onPageChange(p)}
                className={`min-w-[28px] rounded-md px-2 py-1 text-xs font-semibold ${
                  p === currentPage
                    ? 'border border-blue-200 bg-blue-50 text-blue-700'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                {p}
              </button>
            );
          })}
          <button
            type="button"
            disabled={currentPage >= totalPages}
            onClick={() => onPageChange(currentPage + 1)}
            className="rounded-md border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-50 disabled:opacity-40"
            aria-label="Next page"
          >
            <ChevronRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
}
