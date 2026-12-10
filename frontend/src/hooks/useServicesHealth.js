import { useCallback } from 'react';
import { fetchServicesHealth } from '../services/incidentApi';
import { usePolling } from './usePolling';
import { POLL_INTERVAL_MS } from '../utils/constants';

export function useServicesHealth(pollInterval = POLL_INTERVAL_MS) {
  const fetcher = useCallback(() => fetchServicesHealth(), []);
  return usePolling(fetcher, pollInterval, true);
}
