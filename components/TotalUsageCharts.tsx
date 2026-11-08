"use client";

import {
  Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, LabelList, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from "recharts";
import { COLORS } from "@/lib/config";
import {
  formatCompact, formatDateTime, formatDay, formatDayHour, formatTime, formatUsage, formatWeekdayDay,
} from "@/lib/format";
import type { UsageBucket } from "@/lib/totals";
import { buildTicks } from "./UsageChart";

const axisTick = { fill: COLORS.muted, fontSize: 12 };

type RunningPoint = { t: number; total: number };

function RunningTooltip({ active, payload }: { active?: boolean; payload?: ReadonlyArray<{ payload?: RunningPoint }> }) {
  const point = active ? payload?.[0]?.payload : undefined;
  if (!point) return null;
  return (
    <div className="tooltip">
      <div className="tooltip__time">Up to {formatDateTime(point.t)}</div>
      <div className="tooltip__value">{formatUsage(point.total)}</div>
    </div>
  );
}

/** Water used since the start of the period, rising over time. */
export function RunningTotalChart({ points }: { points: RunningPoint[] }) {
  const showsDays = points.length > 1 && points[points.length - 1].t - points[0].t >= 2 * 86_400_000;
  return (
    <div className="chart">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={points} margin={{ top: 12, right: 8, bottom: 0, left: 0 }}>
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
          <YAxis tickFormatter={formatCompact} tick={axisTick} axisLine={false} tickLine={false} width={52} />
          <Tooltip content={<RunningTooltip />} cursor={{ stroke: COLORS.rule }} isAnimationActive={false} />
          <Area
            type="monotone"
            dataKey="total"
            stroke={COLORS.flow}
            strokeWidth={2}
            fill={COLORS.mist}
            fillOpacity={1}
            activeDot={{ r: 4, fill: COLORS.flow, stroke: "#fff", strokeWidth: 2 }}
            isAnimationActive={false}
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

type LabelProps = { x?: number | string; y?: number | string; width?: number | string; value?: unknown; index?: number };

// Red dot above a bar when that hour or day includes an unusual reading.
function renderUnusualMarker({ x, y, width, value, index }: LabelProps) {
  if (!value || Number(value) <= 0) return <g key={`m-${index}`} />;
  const cx = Number(x) + Number(width) / 2;
  return <circle key={`m-${index}`} cx={cx} cy={Number(y) - 9} r={5} fill={COLORS.alert} stroke="#fff" strokeWidth={2} />;
}

export const bucketLabel = (b: UsageBucket, perHour: boolean) =>
  perHour ? formatDayHour(b.t) : formatWeekdayDay(b.t);

function BucketTooltip({ active, payload, perHour }: {
  active?: boolean; payload?: ReadonlyArray<{ payload?: UsageBucket }>; perHour: boolean;
}) {
  const b = active ? payload?.[0]?.payload : undefined;
  if (!b) return null;
  return (
    <div className="tooltip">
      <div className="tooltip__time">{bucketLabel(b, perHour)}{b.partial && " (part only)"}</div>
      <div className="tooltip__value">{formatUsage(b.total)}</div>
      {b.unusual > 0 && (
        <div className="tooltip__flag">{b.unusual} unusual {b.unusual === 1 ? "reading" : "readings"}</div>
      )}
    </div>
  );
}

/**
 * Water used per local hour or day. A red dot sits on bars that include an unusual reading;
 * bars covering only part of their hour or day are lighter.
 */
export function UsageBarChart({ buckets, perHour }: { buckets: UsageBucket[]; perHour: boolean }) {
  return (
    <div className="chart chart--short">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={buckets} margin={{ top: 12, right: 8, bottom: 0, left: 0 }}>
          <CartesianGrid stroke={COLORS.rule} vertical={false} />
          <XAxis
            dataKey="t"
            tickFormatter={(t: number) => (perHour ? formatTime(t) : formatDay(t))}
            tick={axisTick}
            axisLine={{ stroke: COLORS.rule }}
            tickLine={false}
            tickMargin={8}
            minTickGap={12}
          />
          <YAxis tickFormatter={formatCompact} tick={axisTick} axisLine={false} tickLine={false} width={52} />
          <Tooltip content={<BucketTooltip perHour={perHour} />} cursor={{ fill: COLORS.mist }} isAnimationActive={false} />
          <Bar dataKey="total" radius={[3, 3, 0, 0]} maxBarSize={56} isAnimationActive={false}>
            {buckets.map((b) => (
              <Cell
                key={b.t}
                fill={COLORS.flow}
                fillOpacity={b.partial ? 0.45 : 1}
              />
            ))}
            <LabelList dataKey="unusual" content={renderUnusualMarker} />
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
