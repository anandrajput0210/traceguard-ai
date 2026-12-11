import { useCallback } from 'react';
import { fetchIncidents } from '../services/incidentApi';
import { usePolling } from './usePolling';
import { POLL_INTERVAL_MS } from '../utils/constants';

export function useIncidents(pollInterval = POLL_INTERVAL_MS, traceId = '') {
  const fetcher = useCallback(() => fetchIncidents({ traceId }), [traceId]);
  const state = usePolling(fetcher, pollInterval, true);

  const incidents = Array.isArray(state.data) ? state.data : [];
  const unresolvedCount = incidents.filter((inc) => inc.status !== 'RESOLVED').length;
  const criticalCount = incidents.filter(
    (inc) => inc.status !== 'RESOLVED' && inc.severity === 'P1'
  ).length;

  return {
    ...state,
    incidents,
    unresolvedCount,
    criticalCount,
  };
}
