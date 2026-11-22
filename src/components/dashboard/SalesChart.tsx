'use client';

import React, { useMemo, useState } from 'react';
import { BarChart3 } from 'lucide-react';
import { useLanguage } from '@/context/LanguageContext';
import { StorageService } from '@/lib/storage';
import { ChartTimeRange } from '@/lib/types';

function ChartSkeleton() {
  return (
    <div className="bg-white dark:bg-slate-900 rounded-xl p-4 border border-slate-200 dark:border-slate-800 shadow-xs animate-pulse">
      <div className="h-4 bg-slate-200 dark:bg-slate-700 rounded w-36 mb-4" />
      <div className="h-56 bg-slate-100 dark:bg-slate-800 rounded-lg" />
    </div>
  );
}

interface SalesChartProps {
  loading: boolean;
}

export function SalesChart({ loading }: SalesChartProps) {
  const { formatCurrency } = useLanguage();
  const [timeRange, setTimeRange] = useState<ChartTimeRange>('7d');
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);

  const chartData = useMemo(() => {
    const days = timeRange === '7d' ? 7 : timeRange === '30d' ? 30 : 90;
    const now = new Date();
    const sales = StorageService.getSalesTransactions();

    const data: { label: string; dateStr: string; value: number }[] = [];

    for (let i = days - 1; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
      const dayStart = d.getTime();
      const dayEnd = dayStart + 86400000;

      // Calculate real total sales recorded on this exact calendar day
      const daySales = sales
        .filter((s) => s.created_at >= dayStart && s.created_at < dayEnd)
        .reduce((sum, s) => sum + (Number(s.total_amount) || 0), 0);

      const dayLabel =
        days <= 7
          ? d.toLocaleDateString('en-IN', { weekday: 'short' })
          : days <= 30
          ? `${d.getDate()} ${d.toLocaleDateString('en-IN', { month: 'short' })}`
          : d.toLocaleDateString('en-IN', { month: 'short', day: 'numeric' });

      const dateStr = d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });

      data.push({ label: dayLabel, dateStr, value: daySales });
    }

    return data;
  }, [timeRange]);

  if (loading) {
    return <ChartSkeleton />;
  }

  const maxValue = Math.max(...chartData.map((d) => d.value), 0);
  const effectiveMax = maxValue > 0 ? maxValue : 1000; // Baseline scale when no sales yet
  const totalPeriodSales = chartData.reduce((acc, d) => acc + d.value, 0);
  const avgDailySales = Math.round(totalPeriodSales / chartData.length);
  const hasAnySales = totalPeriodSales > 0;

  // SVG dimensions
  const svgWidth = 640;
  const svgHeight = 220;
  const padding = { top: 20, right: 16, bottom: 32, left: 48 };
  const plotWidth = svgWidth - padding.left - padding.right;
  const plotHeight = svgHeight - padding.top - padding.bottom;

  const barCount = chartData.length;
  const slotWidth = plotWidth / barCount;
  const barWidth = Math.max(4, Math.min(28, slotWidth * (barCount <= 7 ? 0.45 : 0.65)));

  // Y axis ticks (0, 50%, 100%)
  const yTicks = [
    { value: 0, y: padding.top + plotHeight },
    { value: Math.round(effectiveMax * 0.5), y: padding.top + plotHeight * 0.5 },
    { value: effectiveMax, y: padding.top },
  ];

  const rangeOptions: { key: ChartTimeRange; label: string }[] = [
    { key: '7d', label: '7D' },
    { key: '30d', label: '30D' },
    { key: '90d', label: '90D' },
  ];

  const activePoint = hoveredIndex !== null ? chartData[hoveredIndex] : chartData[chartData.length - 1];

  return (
    <div className="bg-white dark:bg-slate-900 rounded-xl p-4 border border-slate-200 dark:border-slate-800 shadow-xs flex flex-col justify-between">
      {/* Header */}
      <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800 flex-wrap gap-2">
        <div className="flex items-baseline gap-3">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-[#1E293B] dark:text-white">
            <BarChart3 className="w-3.5 h-3.5 text-[#14532D] dark:text-emerald-400 stroke-[1.5px]" />
            <span>Counter Sales Ledger</span>
          </div>
          <span className="text-[11px] font-mono text-[#64748B] dark:text-slate-400">
            Avg: {formatCurrency(avgDailySales)}/day
          </span>
        </div>

        {/* Range Controls */}
        <div className="flex items-center bg-slate-50 dark:bg-slate-800 p-0.5 rounded-lg border border-slate-200 dark:border-slate-700">
          {rangeOptions.map((opt) => (
            <button
              key={opt.key}
              type="button"
              onClick={() => {
                setTimeRange(opt.key);
                setHoveredIndex(null);
              }}
              className={`px-2.5 py-1 rounded text-[11px] font-mono font-medium transition-colors ${
                timeRange === opt.key
                  ? 'bg-[#14532D] text-white shadow-2xs font-semibold'
                  : 'text-[#64748B] dark:text-slate-400 hover:text-[#1E293B] dark:hover:text-white'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {/* Metric highlight */}
      <div className="pt-3 pb-1 flex items-baseline justify-between">
        <div className="flex items-baseline gap-2">
          <span className="text-xl font-semibold text-[#1E293B] dark:text-white font-mono tabular-nums">
            {formatCurrency(activePoint?.value || 0)}
          </span>
          <span className="text-xs text-[#64748B] dark:text-slate-400">
            {activePoint?.dateStr} {hoveredIndex === null ? '(Today)' : ''}
          </span>
        </div>
        <span className="text-[10px] font-mono text-slate-400 dark:text-slate-500">
          Total: {formatCurrency(totalPeriodSales)}
        </span>
      </div>

      {/* SVG Bar Chart */}
      <div className="w-full overflow-hidden mt-2 relative">
        {!hasAnySales && (
          <div className="absolute inset-0 flex items-center justify-center pointer-events-none z-10">
            <span className="text-xs font-medium text-slate-400 dark:text-slate-300 bg-white/80 dark:bg-slate-800/90 px-3 py-1 rounded-md border border-slate-100 dark:border-slate-700 shadow-2xs">
              No sales recorded yet. Use New Bill (F1) to record sales.
            </span>
          </div>
        )}

        <svg
          viewBox={`0 0 ${svgWidth} ${svgHeight}`}
          className="w-full h-auto"
          preserveAspectRatio="xMidYMid meet"
          role="img"
          aria-label="Daily sales ledger chart"
        >
          {/* Muted horizontal gridlines */}
          {yTicks.map((tick, i) => (
            <g key={i}>
              <line
                x1={padding.left}
                x2={svgWidth - padding.right}
                y1={tick.y}
                y2={tick.y}
                stroke="currentColor"
                className="text-slate-100 dark:text-slate-800"
                strokeWidth="1"
              />
              <text
                x={padding.left - 6}
                y={tick.y + 3}
                textAnchor="end"
                className="text-slate-400 dark:text-slate-500 fill-current font-mono text-[9px]"
              >
                ₹{tick.value >= 1000 ? `${Math.round(tick.value / 1000)}k` : tick.value}
              </text>
            </g>
          ))}

          {/* Bars */}
          {chartData.map((d, i) => {
            const isLast = i === chartData.length - 1;
            const isHovered = hoveredIndex === i;
            // Bar height: if value is 0, height is 0 (or subtle 1px baseline tick)
            const barHeight = d.value > 0 ? Math.max(4, (d.value / effectiveMax) * plotHeight) : 1;
            const x = padding.left + i * slotWidth + (slotWidth - barWidth) / 2;
            const y = padding.top + plotHeight - barHeight;

            const showLabel =
              barCount <= 7 ||
              (barCount <= 30 && i % 5 === 0) ||
              (barCount > 30 && i % 15 === 0) ||
              isLast;

            return (
              <g
                key={i}
                className="cursor-pointer"
                onMouseEnter={() => setHoveredIndex(i)}
                onMouseLeave={() => setHoveredIndex(null)}
              >
                {/* Hit area for hover */}
                <rect
                  x={padding.left + i * slotWidth}
                  y={padding.top}
                  width={slotWidth}
                  height={plotHeight}
                  fill="transparent"
                />

                {/* Solid bar without gradients */}
                <rect
                  x={x}
                  y={y}
                  width={barWidth}
                  height={barHeight}
                  rx="2"
                  className={`transition-colors duration-100 ${
                    d.value > 0 && (isLast || isHovered)
                      ? 'fill-[#14532D] dark:fill-emerald-500'
                      : d.value > 0
                      ? 'fill-slate-300 dark:fill-slate-700 hover:fill-slate-400 dark:hover:fill-slate-600'
                      : 'fill-slate-200 dark:fill-slate-800'
                  }`}
                />

                {/* X axis labels */}
                {showLabel && (
                  <text
                    x={x + barWidth / 2}
                    y={svgHeight - 10}
                    textAnchor="middle"
                    className="text-slate-400 dark:text-slate-500 fill-current font-mono text-[9px]"
                  >
                    {d.label}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
}
