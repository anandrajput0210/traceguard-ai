import React from 'react';
import { Line, LineChart, ResponsiveContainer } from 'recharts';

export default function Sparkline({
  data = [],
  color = '#10B981',
  height = 36,
  strokeWidth = 2,
}) {
  const chartData = data.map((val, idx) =>
    typeof val === 'number' ? { idx, val } : { idx, val: val?.value ?? 0 }
  );

  if (chartData.length === 0) {
    return <div style={{ height }} className="w-full opacity-20" />;
  }

  return (
    <div style={{ height }} className="w-full">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={chartData}>
          <Line
            type="monotone"
            dataKey="val"
            stroke={color}
            strokeWidth={strokeWidth}
            dot={false}
            isAnimationActive={false}
          />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
