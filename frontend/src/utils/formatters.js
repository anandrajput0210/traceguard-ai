export function formatDurationMs(ms) {
  if (ms === null || ms === undefined || Number.isNaN(Number(ms))) return '0ms';
  const num = Number(ms);
  if (num >= 1000) {
    return `${(num / 1000).toFixed(2)}s`;
  }
  return `${Math.round(num)}ms`;
}

export function formatRelativeTime(isoString) {
  if (!isoString) return 'just now';
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return String(isoString);
  const diffSec = Math.max(0, Math.floor((Date.now() - date.getTime()) / 1000));
  if (diffSec < 10) return 'just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  return `${diffDay}d ago`;
}

export function formatTimestamp(isoString) {
  if (!isoString) return '—';
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return String(isoString);
  return date.toLocaleString('en-US', {
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
}

export function formatTimeShort(isoString) {
  if (!isoString) return '—';
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return String(isoString);
  return date.toLocaleTimeString('en-US', {
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
}

export function formatCurrency(amount) {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 2,
  }).format(Number(amount || 0));
}

export function formatCompactNumber(value) {
  const num = Number(value || 0);
  if (num >= 1000000) return `${(num / 1000000).toFixed(2)}M`;
  if (num >= 10000) return `${(num / 1000).toFixed(1)}K`;
  return num.toLocaleString('en-US');
}

export function normalizeSeverity(sev) {
  const val = String(sev || 'P2').toUpperCase();
  if (val === 'P0' || val === 'P1' || val === 'CRITICAL') return 'P1';
  if (val === 'P2' || val === 'HIGH' || val === 'MEDIUM') return 'P2';
  if (val === 'P3' || val === 'LOW') return 'P3';
  return 'P2';
}

export function normalizeInvestigationStatus(status) {
  if (!status) return 'UNINVESTIGATED';
  const val = String(status).toUpperCase().replace(/[\s-]+/g, '_');
  if (val === 'HYPOTHESIS' || val === 'AI_DIAGNOSED' || val === 'PENDING_APPROVAL') return 'HYPOTHESIS';
  if (val === 'INSUFFICIENT_EVIDENCE') return 'INSUFFICIENT_EVIDENCE';
  if (val === 'CONFIRMED') return 'CONFIRMED';
  if (val === 'REJECTED') return 'REJECTED';
  return 'UNINVESTIGATED';
}

export function parseServicesList(blastRadius, fallback = []) {
  if (Array.isArray(blastRadius)) return blastRadius;
  if (typeof blastRadius === 'string' && blastRadius.trim()) {
    return blastRadius
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
  }
  return fallback;
}
