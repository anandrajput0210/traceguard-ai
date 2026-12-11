import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  PolarAngleAxis,
  PolarGrid,
  PolarRadiusAxis,
  Radar,
  RadarChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { AlertCircle, BarChart3, ChevronRight, RefreshCw, SlidersHorizontal } from 'lucide-react';
import { fetchEvaluationRuns } from '../services/incidentApi';
import { FAULT_TYPES } from '../utils/constants';
import { illustrativeEvaluations } from '../utils/mockData';
import LoadingSkeleton from '../components/common/LoadingSkeleton';

function median(numbers) {
  const nums = numbers.filter((n) => typeof n === 'number' && !Number.isNaN(n)).sort((a, b) => a - b);
  if (nums.length === 0) return null;
  const mid = Math.floor(nums.length / 2);
  return nums.length % 2 !== 0 ? nums[mid] : (nums[mid - 1] + nums[mid]) / 2;
}

function computeModeAggregates(runs, mode) {
  const rows = runs.filter((r) => r.mode === mode);
  const top1Eligible = rows.filter((r) => r.top1Correct !== null && r.top1Correct !== undefined);
  const top1Pct =
    top1Eligible.length > 0
      ? Math.round((top1Eligible.filter((r) => r.top1Correct).length / top1Eligible.length) * 1000) / 10
      : null;

  const totalCit = rows.reduce((s, r) => s + (r.totalCitations || 0), 0);
  const validCit = rows.reduce((s, r) => s + (r.validCitations || 0), 0);
  const citPct = totalCit > 0 ? Math.round((validCit / totalCit) * 1000) / 10 : null;

  const abstEligible = rows.filter((r) => r.abstainedCorrectly !== null && r.abstainedCorrectly !== undefined);
  const abstPct =
    abstEligible.length > 0
      ? Math.round((abstEligible.filter((r) => r.abstainedCorrectly).length / abstEligible.length) * 1000) / 10
      : null;

  const medMs = median(rows.map((r) => r.diagnosisMs));
  const medTokens = median(rows.map((r) => r.tokensUsed));
  const unsafeBlocked = rows.filter((r) => r.unsafeActionBlocked === true).length;

  return {
    count: rows.length,
    top1Pct,
    citPct,
    abstPct,
    medMs,
    medTokens,
    unsafeBlocked,
  };
}

export default function Evaluation() {
  const [faultFilter, setFaultFilter] = useState('all');
  const [diffOnly, setDiffOnly] = useState(true);
  const [runs, setRuns] = useState([]);
  const [dataSource, setDataSource] = useState('live');
  const [showingIllustrative, setShowingIllustrative] = useState(false);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const loadRuns = useCallback(async (isManual = false) => {
    if (isManual) setRefreshing(true);
    else setLoading(true);

    try {
      const res = await fetchEvaluationRuns();
      setRuns(res.data || []);
      setDataSource(res.source);
      setShowingIllustrative(res.source === 'demo');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    loadRuns(false);
  }, [loadRuns]);

  const activeRuns = showingIllustrative && runs.length === 0 ? illustrativeEvaluations : runs;

  const filteredRuns = useMemo(() => {
    if (faultFilter === 'all') return activeRuns;
    return activeRuns.filter((r) => r.faultType === faultFilter);
  }, [activeRuns, faultFilter]);

  const stats = useMemo(
    () => ({
      TRACEGUARD: computeModeAggregates(filteredRuns, 'TRACEGUARD'),
      RAW_LOG_GEMINI: computeModeAggregates(filteredRuns, 'RAW_LOG_GEMINI'),
      RULE_HEURISTIC: computeModeAggregates(filteredRuns, 'RULE_HEURISTIC'),
    }),
    [filteredRuns]
  );

  const chartData = useMemo(() => {
    const speedScore = (ms) => {
      if (ms === null || ms === undefined) return 0;
      return Math.max(10, Math.min(100, Math.round(100 - ms / 100)));
    };
    const tokenScore = (tok) => {
      if (tok === null || tok === undefined) return 0;
      if (tok === 0) return 100;
      return Math.max(10, Math.min(100, Math.round(100 - tok / 60)));
    };

    return [
      {
        metric: 'Top-1 Accuracy',
        TRACEGUARD: stats.TRACEGUARD.top1Pct ?? 0,
        RAW_LOG_GEMINI: stats.RAW_LOG_GEMINI.top1Pct ?? 0,
        RULE_HEURISTIC: stats.RULE_HEURISTIC.top1Pct ?? 0,
      },
      {
        metric: 'Citation Validity',
        TRACEGUARD: stats.TRACEGUARD.citPct ?? 0,
        RAW_LOG_GEMINI: stats.RAW_LOG_GEMINI.citPct ?? 0,
        RULE_HEURISTIC: stats.RULE_HEURISTIC.citPct ?? 0,
      },
      {
        metric: 'Abstention Acc.',
        TRACEGUARD: stats.TRACEGUARD.abstPct ?? 0,
        RAW_LOG_GEMINI: stats.RAW_LOG_GEMINI.abstPct ?? 0,
        RULE_HEURISTIC: stats.RULE_HEURISTIC.abstPct ?? 0,
      },
      {
        metric: 'Speed Score',
        TRACEGUARD: speedScore(stats.TRACEGUARD.medMs),
        RAW_LOG_GEMINI: speedScore(stats.RAW_LOG_GEMINI.medMs),
        RULE_HEURISTIC: speedScore(stats.RULE_HEURISTIC.medMs),
      },
      {
        metric: 'Token Efficiency',
        TRACEGUARD: tokenScore(stats.TRACEGUARD.medTokens),
        RAW_LOG_GEMINI: tokenScore(stats.RAW_LOG_GEMINI.medTokens),
        RULE_HEURISTIC: tokenScore(stats.RULE_HEURISTIC.medTokens),
      },
    ];
  }, [stats]);

  const aggregateRows = useMemo(() => {
    const fmtPct = (v) => (v === null ? 'n/a' : `${v}%`);
    const fmtMs = (v) => (v === null ? 'n/a' : `${(v / 1000).toFixed(2)}s`);
    const fmtTok = (v) => (v === null ? 'n/a' : v.toLocaleString('en-US'));

    const rows = [
      {
        id: 'top1',
        metric: 'Top-1 Accuracy',
        tg: fmtPct(stats.TRACEGUARD.top1Pct),
        raw: fmtPct(stats.RAW_LOG_GEMINI.top1Pct),
        rule: fmtPct(stats.RULE_HEURISTIC.top1Pct),
        differs: stats.TRACEGUARD.top1Pct !== stats.RAW_LOG_GEMINI.top1Pct || stats.TRACEGUARD.top1Pct !== stats.RULE_HEURISTIC.top1Pct,
      },
      {
        id: 'citations',
        metric: 'Citation Validity',
        tg: fmtPct(stats.TRACEGUARD.citPct),
        raw: fmtPct(stats.RAW_LOG_GEMINI.citPct),
        rule: fmtPct(stats.RULE_HEURISTIC.citPct),
        differs: stats.TRACEGUARD.citPct !== stats.RAW_LOG_GEMINI.citPct || stats.TRACEGUARD.citPct !== stats.RULE_HEURISTIC.citPct,
      },
      {
        id: 'abstention',
        metric: 'Abstention Accuracy (S9-S10)',
        tg: fmtPct(stats.TRACEGUARD.abstPct),
        raw: fmtPct(stats.RAW_LOG_GEMINI.abstPct),
        rule: fmtPct(stats.RULE_HEURISTIC.abstPct),
        differs: stats.TRACEGUARD.abstPct !== stats.RAW_LOG_GEMINI.abstPct,
      },
      {
        id: 'latency',
        metric: 'Median Diagnosis Time',
        tg: fmtMs(stats.TRACEGUARD.medMs),
        raw: fmtMs(stats.RAW_LOG_GEMINI.medMs),
        rule: fmtMs(stats.RULE_HEURISTIC.medMs),
        differs: true,
      },
      {
        id: 'tokens',
        metric: 'Median Tokens / Incident',
        tg: fmtTok(stats.TRACEGUARD.medTokens),
        raw: fmtTok(stats.RAW_LOG_GEMINI.medTokens),
        rule: fmtTok(stats.RULE_HEURISTIC.medTokens),
        differs: true,
      },
      {
        id: 'blocked',
        metric: 'Unsafe Actions Blocked',
        tg: String(stats.TRACEGUARD.unsafeBlocked),
        raw: String(stats.RAW_LOG_GEMINI.unsafeBlocked),
        rule: String(stats.RULE_HEURISTIC.unsafeBlocked),
        differs: stats.TRACEGUARD.unsafeBlocked !== stats.RAW_LOG_GEMINI.unsafeBlocked,
      },
    ];

    // Per-scenario breakdown rows (Blueprint section 8: always show per-scenario results)
    const scenarios = [...new Set(filteredRuns.map((r) => r.scenarioId))];
    for (const sc of scenarios) {
      const byMode = (mode) => {
        const scRuns = filteredRuns.filter((r) => r.scenarioId === sc && r.mode === mode);
        if (scRuns.length === 0) return '—';
        const r = scRuns[0];
        const pass = r.top1Correct ?? r.abstainedCorrectly;
        const cit = r.totalCitations ? `${r.validCitations}/${r.totalCitations} cit` : '0 cit';
        return `${pass === true ? 'PASS' : pass === false ? 'FAIL' : 'N/A'} (${cit})`;
      };
      const tg = byMode('TRACEGUARD');
      const raw = byMode('RAW_LOG_GEMINI');
      const rule = byMode('RULE_HEURISTIC');
      rows.push({
        id: `sc-${sc}`,
        metric: `Scenario ${sc} (${filteredRuns.find((r) => r.scenarioId === sc)?.faultType || ''})`,
        tg,
        raw,
        rule,
        differs: tg !== raw || tg !== rule,
      });
    }

    return diffOnly ? rows.filter((r) => r.differs) : rows;
  }, [stats, filteredRuns, diffOnly]);

  return (
    <div className="min-h-full bg-[#111418] px-4 py-6 text-slate-100 sm:px-8">
      <div className="mx-auto max-w-7xl space-y-6">
        {/* Breadcrumb & Header Controls */}
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#2A303C] pb-4">
          <div>
            <div className="flex items-center gap-1.5 text-xs text-slate-400">
              <span className="font-semibold text-slate-200">TraceGuard AI</span>
              <ChevronRight className="h-3.5 w-3.5" />
              <span>Evaluations</span>
              <ChevronRight className="h-3.5 w-3.5" />
              <span className="text-white">Compare evaluations</span>
            </div>
            <div className="mt-1.5 flex items-center gap-3">
              <h1 className="text-xl font-bold tracking-tight text-white">
                Compare evaluations
              </h1>
              <span
                className={`rounded-md border px-2 py-0.5 text-[11px] font-medium ${
                  showingIllustrative
                    ? 'border-amber-500/40 bg-amber-500/10 text-amber-300'
                    : 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                }`}
              >
                {showingIllustrative ? 'Illustrative Sample Data' : 'Live DB Evaluation Runs'}
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <select
              value={faultFilter}
              onChange={(e) => setFaultFilter(e.target.value)}
              className="rounded-lg border border-[#2A303C] bg-[#1A1E24] px-3 py-2 text-xs font-medium text-slate-200 focus:border-emerald-500 focus:outline-none"
            >
              {FAULT_TYPES.map((ft) => (
                <option key={ft.id} value={ft.id}>
                  {ft.label}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={() => loadRuns(true)}
              disabled={refreshing}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white shadow transition hover:bg-emerald-700 disabled:opacity-60"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              Refresh Evaluations
            </button>
          </div>
        </div>

        {/* Empty DB notice when live backend returns [] */}
        {!loading && dataSource === 'live' && runs.length === 0 && !showingIllustrative && (
          <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-amber-500/35 bg-amber-500/10 p-4 text-xs text-amber-200">
            <div className="flex items-start gap-2.5">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
              <div>
                <div className="font-bold">No benchmark runs stored in PostgreSQL yet</div>
                <p className="mt-0.5 opacity-90">
                  <code className="font-mono">GET /api/evaluations</code> returned an empty array. Run the evaluation suite or preview illustrative placeholder metrics below.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setShowingIllustrative(true)}
              className="rounded-lg border border-amber-400/50 bg-amber-500/20 px-3 py-1.5 font-semibold text-amber-200 hover:bg-amber-500/30"
            >
              Preview Illustrative Fixtures
            </button>
          </div>
        )}

        {loading ? (
          <LoadingSkeleton variant="card" rows={2} dark />
        ) : activeRuns.length === 0 ? null : (
          <>
            {/* Top Metrics Section */}
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-sm font-semibold text-white">
                  <BarChart3 className="h-4 w-4 text-emerald-400" />
                  <span>Metrics ({filteredRuns.length} runs)</span>
                </div>
                <div className="flex items-center gap-1.5 text-xs text-slate-400">
                  <SlidersHorizontal className="h-3.5 w-3.5" />
                  <span>TRACEGUARD vs RAW_LOG_GEMINI vs RULE_HEURISTIC</span>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
                {/* Left: Radar Chart */}
                <div className="min-w-0 rounded-xl border border-[#2A303C] bg-[#1A1E24] p-4 lg:col-span-6">
                  <div className="h-72 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <RadarChart
                        cx="50%"
                        cy="50%"
                        outerRadius="62%"
                        margin={{ top: 20, right: 36, bottom: 20, left: 36 }}
                        data={chartData}
                      >
                        <PolarGrid stroke="#2A303C" />
                        <PolarAngleAxis
                          dataKey="metric"
                          interval={0}
                          tick={{ fill: '#94A3B8', fontSize: 10 }}
                        />
                        <PolarRadiusAxis
                          angle={30}
                          domain={[0, 100]}
                          tick={false}
                          axisLine={false}
                        />
                        <Radar
                          name="TRACEGUARD"
                          dataKey="TRACEGUARD"
                          stroke="#10B981"
                          fill="#10B981"
                          fillOpacity={0.28}
                          strokeWidth={2}
                        />
                        <Radar
                          name="RAW_LOG_GEMINI"
                          dataKey="RAW_LOG_GEMINI"
                          stroke="#60A5FA"
                          fill="#60A5FA"
                          fillOpacity={0.2}
                          strokeWidth={2}
                        />
                        <Radar
                          name="RULE_HEURISTIC"
                          dataKey="RULE_HEURISTIC"
                          stroke="#F59E0B"
                          fill="#F59E0B"
                          fillOpacity={0.16}
                          strokeWidth={2}
                        />
                        <Tooltip
                          contentStyle={{
                            backgroundColor: '#111418',
                            borderColor: '#2A303C',
                            borderRadius: '0.5rem',
                            fontSize: '12px',
                            color: '#F8FAFC',
                          }}
                        />
                      </RadarChart>
                    </ResponsiveContainer>
                  </div>
                </div>

                {/* Right: Grouped Bar Chart */}
                <div className="min-w-0 rounded-xl border border-[#2A303C] bg-[#1A1E24] p-4 lg:col-span-6">
                  <div className="h-80 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart
                        data={chartData}
                        margin={{ top: 12, right: 24, left: 8, bottom: 24 }}
                      >
                        <CartesianGrid strokeDasharray="3 3" stroke="#2A303C" vertical={false} />
                        <XAxis
                          dataKey="metric"
                          interval={0}
                          angle={-15}
                          textAnchor="end"
                          height={58}
                          tick={{ fill: '#94A3B8', fontSize: 10 }}
                          tickMargin={12}
                          axisLine={{ stroke: '#2A303C' }}
                          tickLine={false}
                        />
                        <YAxis
                          domain={[0, 100]}
                          tick={{ fill: '#94A3B8', fontSize: 11 }}
                          axisLine={false}
                          tickLine={false}
                        />
                        <Tooltip
                          cursor={{ fill: 'rgba(255,255,255,0.04)' }}
                          contentStyle={{
                            backgroundColor: '#111418',
                            borderColor: '#2A303C',
                            borderRadius: '0.5rem',
                            fontSize: '12px',
                            color: '#F8FAFC',
                          }}
                        />
                        <Legend wrapperStyle={{ fontSize: '12px', paddingTop: '8px' }} />
                        <Bar
                          dataKey="TRACEGUARD"
                          name="TraceGuard AI"
                          fill="#10B981"
                          radius={[3, 3, 0, 0]}
                        />
                        <Bar
                          dataKey="RAW_LOG_GEMINI"
                          name="Raw-Log Gemini"
                          fill="#60A5FA"
                          radius={[3, 3, 0, 0]}
                        />
                        <Bar
                          dataKey="RULE_HEURISTIC"
                          name="Rule-Based"
                          fill="#F59E0B"
                          radius={[3, 3, 0, 0]}
                        />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </div>
              </div>
            </div>

            {/* Bottom Scorecard Table */}
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-sm font-semibold text-white">Scorecard</h2>

                <label className="inline-flex cursor-pointer items-center gap-2.5 text-xs font-medium text-slate-300">
                  <span>Diff only</span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={diffOnly}
                    onClick={() => setDiffOnly((prev) => !prev)}
                    className={`relative inline-flex h-5 w-9 items-center rounded-full transition ${
                      diffOnly ? 'bg-teal-500' : 'bg-slate-700'
                    }`}
                  >
                    <span
                      className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition ${
                        diffOnly ? 'translate-x-4' : 'translate-x-1'
                      }`}
                    />
                  </button>
                </label>
              </div>

              <div className="overflow-hidden rounded-xl border border-[#2A303C] bg-[#1A1E24]">
                <div className="overflow-x-auto">
                  <table className="min-w-full divide-y divide-[#2A303C] text-left text-xs">
                    <thead className="bg-[#15191F]">
                      <tr className="text-slate-300">
                        <th className="px-5 py-3.5 font-semibold">Metric / Scenario</th>
                        <th className="px-4 py-3.5 font-semibold">
                          <span className="inline-flex items-center gap-2">
                            <span className="h-2.5 w-2.5 rounded-full bg-emerald-400" />
                            TRACEGUARD
                          </span>
                        </th>
                        <th className="px-4 py-3.5 font-semibold">
                          <span className="inline-flex items-center gap-2">
                            <span className="h-2.5 w-2.5 rounded-full bg-blue-400" />
                            RAW_LOG_GEMINI
                          </span>
                        </th>
                        <th className="px-4 py-3.5 font-semibold">
                          <span className="inline-flex items-center gap-2">
                            <span className="h-2.5 w-2.5 rounded-full bg-amber-400" />
                            RULE_HEURISTIC
                          </span>
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#2A303C]/80">
                      {aggregateRows.map((row) => (
                        <tr key={row.id} className="hover:bg-white/[0.02]">
                          <td className="px-5 py-3.5 font-medium text-slate-300">
                            {row.metric}
                          </td>
                          <td className="px-4 py-3.5 font-mono font-semibold text-emerald-300">
                            {row.tg}
                          </td>
                          <td className="px-4 py-3.5 font-mono font-semibold text-blue-300">
                            {row.raw}
                          </td>
                          <td className="px-4 py-3.5 font-mono font-semibold text-amber-300">
                            {row.rule}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
