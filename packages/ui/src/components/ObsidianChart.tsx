import React, { useEffect, useRef } from 'react';
import * as echarts from 'echarts';
import { cn } from '../utils';

export interface ObsidianChartProps {
  chartType: 'line' | 'bar' | 'area' | 'donut';
  labels: string[];
  series: Array<{ name: string; data: number[]; color?: string }>;
  height?: number;
  className?: string;
}

const MONOCHROME_PALETTE = ['#FFFFFF', '#A1A1AA', '#60A5FA', '#22C55E', '#F59E0B', '#52525B'];

export function ObsidianChart({
  chartType,
  labels,
  series,
  height = 260,
  className,
}: ObsidianChartProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const chart = echarts.init(el);

    const option: echarts.EChartsOption =
      chartType === 'donut'
        ? {
            backgroundColor: 'transparent',
            color: MONOCHROME_PALETTE,
            tooltip: {
              trigger: 'item',
              backgroundColor: '#19191D',
              borderColor: '#29292E',
              textStyle: { color: '#F4F4F5', fontSize: 12 },
            },
            legend: {
              bottom: 0,
              textStyle: { color: '#A1A1AA', fontSize: 11 },
              itemWidth: 10,
              itemHeight: 10,
            },
            series: [
              {
                name: series[0]?.name ?? 'Composição',
                type: 'pie',
                radius: ['54%', '78%'],
                center: ['50%', '43%'],
                itemStyle: { borderColor: '#141417', borderWidth: 2 },
                label: { show: false },
                data: labels.map((label, idx) => ({
                  name: label,
                  value: series[0]?.data[idx] ?? 0,
                })),
              },
            ],
          }
        : {
            backgroundColor: 'transparent',
            color: MONOCHROME_PALETTE,
            tooltip: {
              trigger: 'axis',
              backgroundColor: '#19191D',
              borderColor: '#29292E',
              textStyle: { color: '#F4F4F5', fontSize: 12 },
            },
            legend: {
              top: 0,
              right: 0,
              textStyle: { color: '#A1A1AA', fontSize: 11 },
              itemWidth: 10,
              itemHeight: 10,
            },
            grid: {
              left: 12,
              right: 12,
              top: 32,
              bottom: 12,
              containLabel: true,
            },
            xAxis: {
              type: 'category',
              data: labels,
              axisLine: { lineStyle: { color: '#29292E' } },
              axisLabel: { color: '#71717A', fontSize: 11 },
            },
            yAxis: {
              type: 'value',
              splitLine: { lineStyle: { color: '#29292E', type: 'dashed' } },
              axisLabel: { color: '#71717A', fontSize: 11 },
            },
            series: series.map((s, idx) => ({
              name: s.name,
              type: chartType === 'bar' ? 'bar' : 'line',
              smooth: chartType !== 'bar',
              symbolSize: 5,
              barMaxWidth: 28,
              itemStyle: { color: s.color ?? MONOCHROME_PALETTE[idx % MONOCHROME_PALETTE.length], borderRadius: chartType === 'bar' ? [3, 3, 0, 0] : 0 },
              lineStyle: { width: 2, color: s.color ?? MONOCHROME_PALETTE[idx % MONOCHROME_PALETTE.length] },
              areaStyle:
                chartType === 'area'
                  ? {
                      color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
                        { offset: 0, color: idx === 0 ? 'rgba(244,244,245,0.16)' : 'rgba(113,113,122,0.12)' },
                        { offset: 1, color: 'rgba(9,9,11,0)' },
                      ]),
                    }
                  : undefined,
              data: s.data,
            })),
          };

    chart.setOption(option);

    const observer = new ResizeObserver(() => chart.resize());
    observer.observe(el);

    return () => {
      observer.disconnect();
      chart.dispose();
    };
  }, [chartType, labels, series]);

  return <div ref={containerRef} style={{ height }} className={cn('w-full', className)} />;
}
