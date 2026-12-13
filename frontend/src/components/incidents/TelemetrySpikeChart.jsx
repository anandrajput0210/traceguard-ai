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
import { formatTimeShort } from '../../utils/formatters';

export default function TelemetrySpikeChart({ series = [] }) {
  const firstPt = series[0] || {};
  const metricName = firstPt.metricName || 'metric_value';
  const unit = firstPt.unit === 'percent' ? '%' : firstPt.unit ? ` ${firstPt.unit}` : '';
  const threshold = firstPt.threshold;

  const anomalyPoints = series.filter((pt) => pt.isAnomaly);
  const x1 = anomalyPoints[0]?.timestamp;
  const x2 = anomalyPoints[anomalyPoints.length - 1]?.timestamp;

  return (
    <div className="rounded-xl border border-slate-800 bg-slate-950 p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="text-xs font-semibold text-slate-300">
          Metric Series: <span className="font-mono text-pink-300">{metricName}</span>
          {threshold !== undefined && (
            <span             className="ml-2 font-mono text-slate-500">
              (threshold: {threshold}
              {unit})
            </span>
          )}
        </div>
      </div>

      <div className="h-56 w-full">
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart data={series} margin={{ top: 10, right: 16, left: 0, bottom: 0 }}>
            <defs>
              <linearGradient id="anomalyPink" x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor="#EC4899" stopOpacity={0.35} />
                <stop offset="95%" stopColor="#EC4899" stopOpacity={0.04} />
              </linearGradient>
            </defs>
            <CartesianGrid strokeDasharray="3 3" stroke="#334155" vertical={false} />
            <XAxis
              type="number"
              dataKey="timestamp"
              scale="time"
              domain={['dataMin', 'dataMax']}
              tickFormatter={formatTimeShort}
              minTickGap={28}
              interval="preserveStartEnd"
              tick={{ fontSize: 11, fill: '#94A3B8' }}
              axisLine={{ stroke: '#475569' }}
              tickLine={false}
            />
            <YAxis
              tick={{ fontSize: 11, fill: '#94A3B8' }}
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
              labelFormatter={(value) => formatTimeShort(value)}
              formatter={(value) => [`${value}${unit}`, metricName]}
            />
            {threshold !== undefined && (
              <ReferenceLine
                y={threshold}
                stroke="#F59E0B"
                strokeDasharray="3 3"
                label={{ value: `Threshold ${threshold}${unit}`, position: 'insideTopRight', fill: '#FBBF24', fontSize: 10 }}
              />
            )}
            {x1 && x2 && (
              <ReferenceArea
                x1={x1}
                x2={x2}
                stroke="#DB2777"
                strokeDasharray="4 4"
                fill="#BE185D"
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
