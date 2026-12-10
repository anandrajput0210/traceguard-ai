import React, { useEffect, useState } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import {
  Activity,
  BarChart3,
  ChevronLeft,
  ChevronRight,
  FileSearch,
  FlaskConical,
  LayoutDashboard,
  Server,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { subscribeConnectionMode } from '../../services/api';
import { API_BASE_URL } from '../../utils/constants';

export default function Sidebar({
  collapsed,
  onToggleCollapse,
  openIncidentsCount = 0,
  latestIncidentId = 'INC-001',
}) {
  const [connectionMode, setConnectionMode] = useState('checking');
  const location = useLocation();

  useEffect(() => {
    return subscribeConnectionMode(setConnectionMode);
  }, []);

  const navItems = [
    {
      to: '/',
      label: 'Dashboard',
      icon: LayoutDashboard,
      end: true,
    },
    {
      to: '/incidents',
      label: 'Incidents',
      icon: ShieldAlert,
      badge: openIncidentsCount > 0 ? openIncidentsCount : null,
      end: true,
    },
    {
      to: `/incidents/${latestIncidentId}`,
      label: 'Incident Details',
      icon: FileSearch,
      activeMatch: location.pathname.startsWith('/incidents/') && location.pathname !== '/incidents',
    },
    {
      to: '/services',
      label: 'Services',
      icon: Server,
    },
    {
      to: '/sandbox',
      label: 'Sandbox',
      icon: FlaskConical,
    },
    {
      to: '/evaluation',
      label: 'Evaluation',
      icon: BarChart3,
    },
  ];

  const apiHostLabel = API_BASE_URL.replace(/^https?:\/\//, '');

  return (
    <aside
      className={`flex h-screen shrink-0 flex-col border-r border-slate-800/90 bg-[#0B1120] text-slate-200 transition-all duration-200 ${
        collapsed ? 'w-[72px]' : 'w-60'
      }`}
    >
      {/* Brand Header */}
      <div className="flex h-16 items-center justify-between border-b border-slate-800/80 px-4">
        <div className="flex items-center gap-2.5 overflow-hidden">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-500 to-cyan-500 shadow-lg shadow-indigo-500/20">
            <ShieldCheck className="h-5 w-5 text-white" />
          </div>
          {!collapsed && (
            <div className="truncate">
              <div className="text-sm font-bold tracking-tight text-white">
                TraceGuard <span className="text-indigo-400">AI</span>
              </div>
              <div className="text-[11px] text-slate-400">Round 2 Observability</div>
            </div>
          )}
        </div>
        <button
          type="button"
          onClick={onToggleCollapse}
          className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
          title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
        >
          {collapsed ? (
            <ChevronRight className="h-4 w-4" />
          ) : (
            <ChevronLeft className="h-4 w-4" />
          )}
        </button>
      </div>

      {/* Navigation */}
      <nav className="flex-1 space-y-1 overflow-y-auto px-3 py-4">
        {!collapsed && (
          <div className="mb-2 px-2.5 text-[10px] font-semibold uppercase tracking-widest text-slate-500">
            Workspace
          </div>
        )}
        {navItems.map((item) => {
          const Icon = item.icon;
          return (
            <NavLink
              key={item.label}
              to={item.to}
              end={item.end}
              className={({ isActive }) => {
                const active = item.activeMatch !== undefined ? item.activeMatch : isActive;
                return `group flex items-center justify-between rounded-xl px-3 py-2.5 text-sm font-medium transition-all ${
                  active
                    ? 'bg-indigo-600/90 text-white shadow-md shadow-indigo-600/20'
                    : 'text-slate-400 hover:bg-slate-800/70 hover:text-slate-100'
                }`;
              }}
              title={collapsed ? item.label : undefined}
            >
              <div className="flex items-center gap-3 overflow-hidden">
                <Icon className="h-[18px] w-[18px] shrink-0" />
                {!collapsed && <span className="truncate">{item.label}</span>}
              </div>
              {!collapsed && item.badge && (
                <span className="ml-2 inline-flex min-w-[20px] items-center justify-center rounded-full bg-rose-500/90 px-1.5 py-0.5 text-[11px] font-bold text-white">
                  {item.badge}
                </span>
              )}
            </NavLink>
          );
        })}
      </nav>

      {/* Bottom Connection Status */}
      <div className="border-t border-slate-800/80 p-3">
        <div
          className={`flex items-center gap-2.5 rounded-xl border px-3 py-2.5 ${
            connectionMode === 'live'
              ? 'border-emerald-500/25 bg-emerald-500/10 text-emerald-300'
              : 'border-amber-500/25 bg-amber-500/10 text-amber-300'
          }`}
          title={
            connectionMode === 'live'
              ? `Connected to Express backend at ${API_BASE_URL}`
              : 'Backend unreachable — serving interactive Demo Data'
          }
        >
          <span className="relative flex h-2.5 w-2.5 shrink-0">
            <span
              className={`absolute inline-flex h-full w-full animate-ping rounded-full opacity-75 ${
                connectionMode === 'live' ? 'bg-emerald-400' : 'bg-amber-400'
              }`}
            />
            <span
              className={`relative inline-flex h-2.5 w-2.5 rounded-full ${
                connectionMode === 'live' ? 'bg-emerald-500' : 'bg-amber-500'
              }`}
            />
          </span>
          {!collapsed && (
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between text-xs font-semibold">
                <span className="truncate">
                  {connectionMode === 'live' ? 'Live Backend' : 'Demo Data'}
                </span>
                <Activity className="h-3.5 w-3.5 opacity-75" />
              </div>
              <div className="truncate text-[10px] opacity-75">
                {connectionMode === 'live' ? apiHostLabel : 'Fallback Mode Active'}
              </div>
            </div>
          )}
        </div>
      </div>
    </aside>
  );
}
