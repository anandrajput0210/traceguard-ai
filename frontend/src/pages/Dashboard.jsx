import React, { useCallback } from 'react';
import { Search } from 'lucide-react';
import { fetchDashboardTelemetry } from '../services/incidentApi';
import { usePolling } from '../hooks/usePolling';
import { POLL_INTERVAL_MS } from '../utils/constants';
import AlertBanner from '../components/dashboard/AlertBanner';
import KpiCardRow from '../components/dashboard/KpiCardRow';
import LatencyCard from '../components/dashboard/LatencyCard';
import ThroughputChart from '../components/dashboard/ThroughputChart';
import ErrorHotspots from '../components/dashboard/ErrorHotspots';
import SlowestEndpoints from '../components/dashboard/SlowestEndpoints';
import LoadingSkeleton from '../components/common/LoadingSkeleton';

export default function Dashboard() {
  const fetcher = useCallback(() => fetchDashboardTelemetry(), []);
  const {
    data,
    loading,
    refreshing,
    isPaused,
    secondsAgo,
    togglePause,
    refreshNow,
  } = usePolling(fetcher, POLL_INTERVAL_MS, true);

  return (
    <div className="min-h-full bg-[#0B0E14] px-4 py-6 text-slate-100 sm:px-8">
      <div className="mx-auto max-w-7xl space-y-6">
        {loading && !data ? (
          <div className="space-y-6 pt-4">
            <LoadingSkeleton variant="card" rows={5} dark />
            <LoadingSkeleton variant="card" rows={2} dark />
          </div>
        ) : (
          <>
            <AlertBanner
              criticalCount={data?.criticalAlertCount ?? 0}
              secondsAgo={secondsAgo}
              isPaused={isPaused}
              refreshing={refreshing}
              onTogglePause={togglePause}
              onRefresh={refreshNow}
            />

            <KpiCardRow metrics={data} />

            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              <LatencyCard distribution={data?.latencyDistribution} />
              <ThroughputChart throughput={data?.throughput} />
            </div>

            <div className="pt-2">
              <div className="mb-4 flex items-center gap-2.5">
                <Search className="h-5 w-5 text-slate-400" />
                <h2 className="text-xl font-bold tracking-tight text-white">
                  Performance Issues
                </h2>
              </div>
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                <ErrorHotspots hotspots={data?.errorHotspots || []} />
                <SlowestEndpoints endpoints={data?.slowestEndpoints || []} />
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
