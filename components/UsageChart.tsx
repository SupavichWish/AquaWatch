"use client";

import {
  CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from "recharts";
import { COLORS, NAIVE_TIME_OFFSET } from "@/lib/config";
import { formatDateTime, formatDay, formatNumber, formatScore, formatTime, formatUsage } from "@/lib/format";
import type { ChartPoint as Point } from "@/lib/types";

type DotProps = { cx?: number; cy?: number; index?: number; payload?: Point };

// Draws a red marker only on readings the Isolation Forest flagged.
function renderDot({ cx, cy, index, payload }: DotProps) {
  if (!payload?.isAnomaly || cx == null || cy == null) return <g key={`dot-${index}`} />;
  return (
    <circle key={`dot-${index}`} cx={cx} cy={cy} r={5} fill={COLORS.alert} stroke="#fff" strokeWidth={2} />
  );
}

function ChartTooltip({ active, payload }: { active?: boolean; payload?: ReadonlyArray<{ payload?: Point }> }) {
  const point = active ? payload?.[0]?.payload : undefined;
  if (!point) return null;
  return (
    <div className="tooltip">
      <div className="tooltip__time">
        {point.count > 1 ? `From ${formatDateTime(point.t)}` : formatDateTime(point.t)}
      </div>
      <div className="tooltip__value">{formatUsage(point.usage)}</div>
      {point.count > 1 && <div className="tooltip__time">Average of {point.count} readings</div>}
      {point.isAnomaly && (
        <div className="tooltip__flag">
          Unusual reading{point.score !== null ? `, score ${formatScore(point.score)}` : ""}
        </div>
      )}
    </div>
  );
}

// Possible gaps between axis ticks, in minutes. The smallest that gives at most 8 ticks is used.
const TICK_MINUTES = [1, 2, 5, 10, 15, 30, 60, 2 * 60, 3 * 60, 6 * 60, 12 * 60, 24 * 60, 2 * 1440, 4 * 1440, 7 * 1440];

// Local time offset in ms, so ticks land on whole local hours and midnights.
const [, sign, hh, mm] = NAIVE_TIME_OFFSET.match(/([+-])(\d{2}):?(\d{2})/)!;
const OFFSET_MS = (sign === "-" ? -1 : 1) * (Number(hh) * 60 + Number(mm)) * 60_000;

// Ticks at round local times across the data, at most 8 of them. Views showing days tick at midnight.
function buildTicks(points: Point[], showsDays: boolean): number[] | undefined {
  if (points.length < 2) return undefined;
  const first = points[0].t;
  const last = points[points.length - 1].t;
  const options = TICK_MINUTES.filter((m) => !showsDays || m >= 24 * 60);
  const minutes = options.find((m) => (last - first) / (m * 60_000) <= 8) ?? options[options.length - 1];
  const size = minutes * 60_000;
  const ticks: number[] = [];
  for (let t = Math.ceil((first + OFFSET_MS) / size) * size - OFFSET_MS; t <= last; t += size) ticks.push(t);
  return ticks.length >= 2 ? ticks : [first, last];
}

type Props = { points: Point[]; average: number };

export default function UsageChart({ points, average }: Props) {
  const axisTick = { fill: COLORS.muted, fontSize: 12 };
  // Label dates once the data spans two days or more (the 7- and 30-day views); times otherwise.
  const showsDays = points.length > 1 && points[points.length - 1].t - points[0].t >= 2 * 86_400_000;

  return (
    <div className="chart">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={points} margin={{ top: 12, right: 8, bottom: 0, left: 0 }}>
          <CartesianGrid stroke={COLORS.rule} vertical={false} />
          <XAxis
            dataKey="t"
            type="number"
            scale="time"
            domain={["dataMin", "dataMax"]}
            ticks={buildTicks(points, showsDays)}
            tickFormatter={showsDays ? formatDay : formatTime}
            tick={axisTick}
            axisLine={{ stroke: COLORS.rule }}
            tickLine={false}
            tickMargin={8}
            minTickGap={16}
          />
          <YAxis tickFormatter={formatNumber} tick={axisTick} axisLine={false} tickLine={false} width={44} />
          <Tooltip content={<ChartTooltip />} cursor={{ stroke: COLORS.rule }} isAnimationActive={false} />
          <ReferenceLine y={average} stroke={COLORS.muted} strokeDasharray="4 4" />
          <Line
            type="monotone"
            dataKey="usage"
            stroke={COLORS.flow}
            strokeWidth={2}
            dot={renderDot}
            activeDot={{ r: 4, fill: COLORS.flow, stroke: "#fff", strokeWidth: 2 }}
            isAnimationActive={false}
          />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
