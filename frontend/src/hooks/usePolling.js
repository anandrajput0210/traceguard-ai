import { useCallback, useEffect, useRef, useState } from 'react';
import { POLL_INTERVAL_MS } from '../utils/constants';

export function usePolling(fetcher, intervalMs = POLL_INTERVAL_MS, immediate = true) {
  const [data, setData] = useState(null);
  const [source, setSource] = useState('checking');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState(null);
  const [isPaused, setIsPaused] = useState(false);
  const [lastUpdated, setLastUpdated] = useState(null);
  const [secondsAgo, setSecondsAgo] = useState(0);

  const fetcherRef = useRef(fetcher);
  fetcherRef.current = fetcher;

  const execute = useCallback(async (isManual = false) => {
    try {
      if (isManual) setRefreshing(true);
      const res = await fetcherRef.current();
      if (res && typeof res === 'object' && 'data' in res && 'source' in res) {
        setData(res.data);
        setSource(res.source);
      } else {
        setData(res);
      }
      setLastUpdated(Date.now());
      setSecondsAgo(0);
      setError(null);
    } catch (err) {
      setError(err?.message || 'Failed to fetch telemetry');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    if (immediate) {
      execute(false);
    }
  }, [execute, immediate]);

  useEffect(() => {
    if (isPaused) return undefined;
    const id = setInterval(() => {
      execute(false);
    }, intervalMs);
    return () => clearInterval(id);
  }, [execute, intervalMs, isPaused]);

  useEffect(() => {
    const tick = setInterval(() => {
      if (lastUpdated) {
        setSecondsAgo(Math.max(0, Math.floor((Date.now() - lastUpdated) / 1000)));
      }
    }, 1000);
    return () => clearInterval(tick);
  }, [lastUpdated]);

  const togglePause = useCallback(() => {
    setIsPaused((prev) => !prev);
  }, []);

  const refreshNow = useCallback(() => {
    return execute(true);
  }, [execute]);

  return {
    data,
    source,
    loading,
    refreshing,
    error,
    isPaused,
    secondsAgo,
    togglePause,
    refreshNow,
  };
}
