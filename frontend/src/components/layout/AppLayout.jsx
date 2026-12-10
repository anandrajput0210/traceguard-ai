import React, { useState } from 'react';
import { Outlet } from 'react-router-dom';
import Sidebar from './Sidebar';
import TopBar from './TopBar';
import { useIncidents } from '../../hooks/useIncidents';

export default function AppLayout() {
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const { incidents, unresolvedCount } = useIncidents(10000);

  const latestIncidentId =
    incidents.find((inc) => inc.status !== 'RESOLVED')?.id ||
    incidents[0]?.id ||
    'INC-001';

  return (
    <div className="flex h-screen w-full overflow-hidden bg-[#0B0E14]">
      {/* Desktop Sidebar */}
      <div className="hidden lg:block">
        <Sidebar
          collapsed={collapsed}
          onToggleCollapse={() => setCollapsed((prev) => !prev)}
          openIncidentsCount={unresolvedCount}
          latestIncidentId={latestIncidentId}
        />
      </div>

      {/* Mobile Drawer Sidebar */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-slate-950/70 backdrop-blur-sm"
            onClick={() => setMobileOpen(false)}
          />
          <div className="relative z-10">
            <Sidebar
              collapsed={false}
              onToggleCollapse={() => setMobileOpen(false)}
              openIncidentsCount={unresolvedCount}
              latestIncidentId={latestIncidentId}
            />
          </div>
        </div>
      )}

      {/* Main Content Viewport */}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <TopBar onOpenMobileNav={() => setMobileOpen(true)} />
        <main className="flex-1 overflow-y-auto">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
