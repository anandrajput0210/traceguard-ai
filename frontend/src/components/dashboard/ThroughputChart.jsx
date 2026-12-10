import React from 'react';
import { TrendingUp } from 'lucide-react';
import {
  Bar,
  BarChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
} from 'recharts';

export default function ThroughputChart({ throughput }) {
  const currentRpm = throughput?.currentRpm ?? 0;
  const deltaPercent = throughput?.deltaPercent ?? 0;
  const peakRpm = throughput?.peakRpm ?? 0;
  const peakTime = throughput?.peakTime ?? '16:12';
  const series = throughput?.series || [];

  return (
    <div className="flex flex-col justify-between rounded-xl border border-[#23293A] bg-[#131722] p-5">
      <div className="flex items-start justify-between">
        <div className="flex items-start gap-2.5">
          <div className="flex h-7 w-7 items-center justify-center rounded-lg border border-indigo-500/30 bg-indigo-500/15 text-indigo-300">
            <TrendingUp className="h-4 w-4" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-white">Throughput</h2>
            <p className="text-xs text-slate-400">Requests per minute</p>
          </div>
        </div>

        <div className="text-right">
          <div className="text-xl font-extrabold text-white">{currentRpm}</div>
          <div
            className={`text-xs font-medium ${
              deltaPercent >= 0 ? 'text-emerald-400' : 'text-rose-400'
            }`}
          >
            {deltaPercent >= 0 ? '↗' : '↘'} {Math.abs(deltaPercent).toFixed(1)}%
          </div>
        </div>
      </div>

      <div className="my-3 h-24 w-full">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={series} barCategoryGap={6}>
            <XAxis dataKey="label" hide />
            <Tooltip
              cursor={{ fill: 'rgba(99, 102, 241, 0.1)' }}
              contentStyle={{
                backgroundColor: '#0B0E14',
                borderColor: '#23293A',
                borderRadius: '0.5rem',
                fontSize: '12px',
                color: '#F8FAFC',
              }}
              formatter={(value) => [`${value} req/min`, 'Throughput']}
            />
            <Bar dataKey="rpm" fill="#5468FF" radius={[4, 4, 0, 0]} />
          </BarChart>
        </ResponsiveContainer>
      </div>

      <div className="flex items-center justify-between border-t border-[#23293A] pt-3 text-xs text-slate-400">
        <span>
          Peak: <strong className="text-slate-200">{peakRpm}/min</strong>
        </span>
        <span>at {peakTime}</span>
      </div>
    </div>
  );
}
