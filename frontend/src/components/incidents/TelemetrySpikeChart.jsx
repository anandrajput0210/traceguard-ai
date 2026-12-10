import React from 'react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ReferenceArea,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';

export default function TelemetrySpikeChart({ series = [] }) {
  const firstPt = series[0] || {};
  const metricName = firstPt.metricName || 'metric_value';
  const unit = firstPt.unit === 'percent' ? '%' : firstPt.unit ? ` ${firstPt.unit}` : '';
  const threshold = firstPt.threshold;

  const anomalyPoints = series.filter((pt) => pt.isAnomaly);
  const x1 = anomalyPoints[0]?.time;
  const x2 = anomalyPoints[anomalyPoints.length - 1]?.time;

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="text-xs font-semibold text-slate-700">
          Metric Series: <span className="font-mono text-pink-700">{metricName}</span>
          {threshold !== undefined && (
            <span className="ml-2 font-mono text-slate-400">
              (threshold: {threshold}
              {unit})
            </span>
          )}
        </div>
      </div>

      <div className="h-56 w-full">
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart data={series} margin={{ top: 10, right: 12, left: -12, bottom: 0 }}>
            <defs>
              <linearGradient id="anomalyPink" x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor="#EC4899" stopOpacity={0.35} />
                <stop offset="95%" stopColor="#EC4899" stopOpacity={0.04} />
              </linearGradient>
            </defs>
            <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
            <XAxis
              dataKey="time"
              tick={{ fontSize: 11, fill: '#64748B' }}
              axisLine={{ stroke: '#CBD5E1' }}
              tickLine={false}
            />
            <YAxis
              tick={{ fontSize: 11, fill: '#64748B' }}
              axisLine={false}
              tickLine={false}
              unit={unit}
            />
            <Tooltip
              contentStyle={{
                backgroundColor: '#0F172A',
                borderColor: '#334155',
                borderRadius: '0.5rem',
                color: '#F8FAFC',
                fontSize: '12px',
              }}
              formatter={(value) => [`${value}${unit}`, metricName]}
            />
            {threshold !== undefined && (
              <ReferenceLine
                y={threshold}
                stroke="#F59E0B"
                strokeDasharray="3 3"
                label={{ value: `Threshold ${threshold}${unit}`, position: 'insideTopRight', fill: '#D97706', fontSize: 10 }}
              />
            )}
            {x1 && x2 && (
              <ReferenceArea
                x1={x1}
                x2={x2}
                stroke="#DB2777"
                strokeDasharray="4 4"
                fill="#FDF2F8"
                fillOpacity={0.65}
              />
            )}
            <Area
              type="monotone"
              dataKey="value"
              stroke="#E11D48"
              strokeWidth={2.2}
              fill="url(#anomalyPink)"
            />
          </AreaChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}
