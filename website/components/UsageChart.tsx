"use client";

import {
  CartesianGrid, Line, LineChart, ReferenceArea, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from "recharts";
import { CIP_STAGES, COLORS } from "@/lib/config";
import { LOCAL_OFFSET_MS as OFFSET_MS, formatDateTime, formatDay, formatNumber, formatScore, formatTime, formatUsage } from "@/lib/format";
import type { ChartPoint as Point, CipSegment } from "@/lib/types";

const stageInfo = (stage: CipSegment["stage"]) => CIP_STAGES.find((s) => s.stage === stage)!;

type DotProps = { cx?: number; cy?: number; index?: number; payload?: Point };

// Draws a red marker only on readings the Isolation Forest flagged.
function renderDot({ cx, cy, index, payload }: DotProps) {
  if (!payload?.isAnomaly || cx == null || cy == null) return <g key={`dot-${index}`} />;
  return (
    <circle key={`dot-${index}`} cx={cx} cy={cy} r={5} fill={COLORS.alert} stroke="#fff" strokeWidth={2} />
  );
}

type TooltipProps = { active?: boolean; payload?: ReadonlyArray<{ payload?: Point }>; cip?: CipSegment[] };

function ChartTooltip({ active, payload, cip = [] }: TooltipProps) {
  const point = active ? payload?.[0]?.payload : undefined;
  if (!point) return null;
  const cleaning = cip.find((s) => point.t >= s.start && point.t < s.end);
  return (
    <div className="tooltip">
      <div className="tooltip__time">
        {point.count > 1 ? `From ${formatDateTime(point.t)}` : formatDateTime(point.t)}
      </div>
      <div className="tooltip__value">{formatUsage(point.usage)}</div>
      {point.count > 1 && <div className="tooltip__time">Average of {point.count} readings</div>}
      {point.baseline !== null && (
        <div className="tooltip__time">Usual{cleaning ? " during this cleaning stage" : " at this hour"}: {formatUsage(point.baseline)}</div>
      )}
      {cleaning && (
        <div className="tooltip__cip">
          <span className="swatch-block" style={{ background: stageInfo(cleaning.stage).color }} aria-hidden="true" />
          CIP cleaning: {stageInfo(cleaning.stage).label}
        </div>
      )}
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

// Ticks at round local times across the data, at most 8 of them. Views showing days tick at midnight.
export function buildTicks(points: { t: number }[], showsDays: boolean): number[] | undefined {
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

// Rounds a step up to 1, 2, 2.5 or 5 times a power of ten, so axis labels stay tidy.
function niceStep(raw: number): number {
  const power = 10 ** Math.floor(Math.log10(raw));
  const m = raw / power;
  return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 2.5 ? 2.5 : m <= 5 ? 5 : 10) * power;
}

// Y axis range fitted to the readings on screen (and the baseline line), with a little headroom,
// so small changes stay visible instead of being squashed against a fixed zero baseline.
function buildYAxis(points: Point[]): { domain: [number, number]; ticks: number[] } | undefined {
  if (points.length === 0) return undefined;
  let min = points[0].usage;
  let max = points[0].usage;
  for (const p of points) {
    for (const v of [p.usage, p.baseline]) {
      if (v === null) continue;
      if (v < min) min = v;
      if (v > max) max = v;
    }
  }
  const span = max - min || Math.abs(max) || 1;
  const step = niceStep(span / 5);
  let lo = Math.floor((min - span * 0.05) / step) * step;
  const hi = Math.ceil((max + span * 0.05) / step) * step;
  if (min >= 0 && lo < 0) lo = 0; // usage can't be negative
  const ticks: number[] = [];
  for (let i = 0; lo + i * step <= hi + step / 1e6; i++) ticks.push(Number((lo + i * step).toPrecision(12)));
  return { domain: [lo, hi], ticks };
}

type Props = { points: Point[]; cip?: CipSegment[] };

export default function UsageChart({ points, cip = [] }: Props) {
  const axisTick = { fill: COLORS.muted, fontSize: 12 };
  // Label dates once the data spans two days or more (the 7- and 30-day views); times otherwise.
  const yAxis = buildYAxis(points);
  const showsDays = points.length > 1 && points[points.length - 1].t - points[0].t >= 2 * 86_400_000;

  return (
    <div className="chart">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={points} margin={{ top: 12, right: 8, bottom: 0, left: 0 }}>
          {/* CIP cleaning stages, drawn behind the line as tinted bands */}
          {cip.map((s) => (
            <ReferenceArea
              key={`${s.stage}-${s.start}`}
              x1={s.start}
              x2={s.end}
              fill={stageInfo(s.stage).color}
              fillOpacity={0.18}
              stroke="none"
              ifOverflow="hidden"
            />
          ))}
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
          <YAxis
            type="number"
            domain={yAxis?.domain ?? ["auto", "auto"]}
            ticks={yAxis?.ticks}
            allowDataOverflow={false}
            tickFormatter={formatNumber} tick={axisTick} axisLine={false} tickLine={false} width={44} />
          <Tooltip content={<ChartTooltip cip={cip} />} cursor={{ stroke: COLORS.rule }} isAnimationActive={false} />
          {/* Baseline: usual use for the hour, stepping up while CIP cleaning runs */}
          <Line
            type="stepAfter"
            dataKey="baseline"
            stroke={COLORS.deep}
            strokeWidth={2}
            strokeOpacity={0.55}
            dot={false}
            activeDot={false}
            connectNulls
            isAnimationActive={false}
          />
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
