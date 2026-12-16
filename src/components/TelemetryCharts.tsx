"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import {
  Area,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Line,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { AlertTriangle, BarChart3, PieChart as PieChartIcon } from "lucide-react";
import { cn, formatCurrency } from "@/lib/utils";
import type { DashboardTelemetry } from "@/lib/pipeline";

interface BurnRateChartProps {
  timeline: DashboardTelemetry["timeline"];
  potentialMonthlySavings: number;
}

interface CustomDotProps {
  cx?: number;
  cy?: number;
  payload?: DashboardTelemetry["timeline"][number];
}

function AnomalyDot({ cx, cy, payload }: CustomDotProps) {
  if (cx === undefined || cy === undefined || !payload || payload.anomalyCount === 0) {
    return null;
  }
  const hasHigh = payload.anomalies.some(
    (a) => a.type === "price_hike" || a.type === "usage_spike"
  );
  const color = hasHigh ? "#E11D48" : "#D97706";
  return (
    <g>
      <circle cx={cx} cy={cy} r={9} fill={color} fillOpacity={0.18} />
      <circle cx={cx} cy={cy} r={4.5} fill={color} stroke="#FFFFFF" strokeWidth={1.75} />
    </g>
  );
}

interface TooltipPayloadItem {
  payload?: DashboardTelemetry["timeline"][number];
}

function TimelineTooltip({
  active,
  payload,
}: {
  active?: boolean;
  payload?: TooltipPayloadItem[];
}) {
  if (!active || !payload || payload.length === 0) return null;
  const point = payload[0]?.payload;
  if (!point) return null;

  return (
    <div className="min-w-[210px] rounded-xl border border-slate-200 bg-white p-3 text-xs shadow-lg">
      <div className="flex items-center justify-between border-b border-slate-100 pb-1.5">
        <span className="font-semibold text-slate-900">{point.label}</span>
        <span className="rounded-full bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">
          {point.isProjected ? "Projected" : "Historical"}
        </span>
      </div>

      <div className="mt-2 space-y-1">
        {point.actualSpend !== null && (
          <div className="flex items-center justify-between gap-4">
            <span className="text-slate-500">Recurring Burn</span>
            <span className="font-mono font-semibold tabular-nums text-slate-900">
              {formatCurrency(point.actualSpend)}
            </span>
          </div>
        )}
        {point.projectedSpend !== null && point.isProjected && (
          <div className="flex items-center justify-between gap-4">
            <span className="text-slate-500">Projected Run-Rate</span>
            <span className="font-mono font-semibold tabular-nums text-slate-900">
              {formatCurrency(point.projectedSpend)}
            </span>
          </div>
        )}
        {point.optimizedSpend !== null &&
          point.projectedSpend !== null &&
          point.optimizedSpend < point.projectedSpend && (
            <div className="flex items-center justify-between gap-4">
              <span className="text-emerald-700">If Alerts Resolved</span>
              <span className="font-mono font-semibold tabular-nums text-emerald-700">
                {formatCurrency(point.optimizedSpend)}
              </span>
            </div>
          )}
      </div>

      {point.anomalies.length > 0 && (
        <div className="mt-2.5 space-y-1 border-t border-slate-100 pt-2">
          <div className="flex items-center gap-1 text-[10.5px] font-semibold uppercase tracking-wider text-rose-600">
            <AlertTriangle className="h-3 w-3" />
            {point.anomalies.length} {point.anomalies.length === 1 ? "Anomaly" : "Anomalies"}
          </div>
          {point.anomalies.map((a, idx) => (
            <div key={idx} className="text-[11px] leading-snug text-slate-700">
              <span className="font-medium text-slate-900">{a.merchant}:</span> {a.title}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function BurnRateTimelineChart({
  timeline,
  potentialMonthlySavings,
}: BurnRateChartProps) {
  const [range, setRange] = useState<"12m" | "6m">("12m");
  const visibleData = range === "6m" ? timeline.filter((t) => !t.isProjected) : timeline;

  return (
    <div className="flex h-full flex-col rounded-2xl border border-slate-200/90 bg-white p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">
            Burn-Rate Timeline &amp; Anomaly Markers
          </h2>
          <p className="mt-0.5 text-xs text-slate-500">
            Monthly normalized recurring spend with projected 6-month forecast
          </p>
        </div>

        <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-[11.5px] font-medium">
          <button
            type="button"
            onClick={() => setRange("6m")}
            className={cn(
              "rounded-md px-2.5 py-1 transition-colors",
              range === "6m"
                ? "bg-white text-slate-900 shadow-2xs"
                : "text-slate-500 hover:text-slate-800"
            )}
          >
            6M History
          </button>
          <button
            type="button"
            onClick={() => setRange("12m")}
            className={cn(
              "rounded-md px-2.5 py-1 transition-colors",
              range === "12m"
                ? "bg-white text-slate-900 shadow-2xs"
                : "text-slate-500 hover:text-slate-800"
            )}
          >
            12M + Forecast
          </button>
        </div>
      </div>

      <div className="mt-4 h-[260px] w-full min-w-0">
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart
            data={visibleData}
            margin={{ top: 12, right: 12, left: -8, bottom: 0 }}
          >
            <defs>
              <linearGradient id="burnAreaFill" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#4F46E5" stopOpacity={0.18} />
                <stop offset="100%" stopColor="#4F46E5" stopOpacity={0.01} />
              </linearGradient>
            </defs>
            <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
            <XAxis
              dataKey="label"
              axisLine={false}
              tickLine={false}
              tick={{ fill: "#64748B", fontSize: 11 }}
              dy={6}
            />
            <YAxis
              axisLine={false}
              tickLine={false}
              tick={{ fill: "#64748B", fontSize: 11 }}
              tickFormatter={(v) => `₹${Number(v).toLocaleString("en-IN")}`}
              width={64}
            />
            <Tooltip content={<TimelineTooltip />} />
            <Area
              type="monotone"
              dataKey="actualSpend"
              name="Actual Spend"
              stroke="#4F46E5"
              strokeWidth={2.25}
              fill="url(#burnAreaFill)"
              connectNulls={false}
              dot={<AnomalyDot />}
              activeDot={{ r: 5, fill: "#4F46E5", stroke: "#FFFFFF", strokeWidth: 2 }}
            />
            {range === "12m" && (
              <Line
                type="monotone"
                dataKey="projectedSpend"
                name="Projected Run-Rate"
                stroke="#64748B"
                strokeWidth={2}
                strokeDasharray="5 5"
                dot={false}
                connectNulls={false}
              />
            )}
            {range === "12m" && potentialMonthlySavings > 0 && (
              <Line
                type="monotone"
                dataKey="optimizedSpend"
                name="Optimized Spend"
                stroke="#059669"
                strokeWidth={2}
                strokeDasharray="3 4"
                dot={false}
                connectNulls={false}
              />
            )}
          </ComposedChart>
        </ResponsiveContainer>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-slate-100 pt-3 text-[11px] text-slate-500">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full bg-indigo-600" />
          Historical burn
        </span>
        {range === "12m" && (
          <span className="inline-flex items-center gap-1.5">
            <span className="h-0.5 w-3.5 border-t-2 border-dashed border-slate-500" />
            Projected
          </span>
        )}
        {range === "12m" && potentialMonthlySavings > 0 && (
          <span className="inline-flex items-center gap-1.5">
            <span className="h-0.5 w-3.5 border-t-2 border-dashed border-emerald-600" />
            After resolving alerts
          </span>
        )}
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-full bg-rose-600 ring-2 ring-rose-100" />
          Price hike / spike
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-full bg-amber-500 ring-2 ring-amber-100" />
          Annual candidate
        </span>
      </div>
    </div>
  );
}

interface CategoryBreakdownProps {
  categories: DashboardTelemetry["categories"];
  monthlyBurn: number;
}

export function CategoryBreakdownChart({
  categories,
  monthlyBurn,
}: CategoryBreakdownProps) {
  const [view, setView] = useState<"donut" | "bar">("donut");
  const router = useRouter();

  const handleCategoryClick = (cat: string) => {
    router.push(`/subscriptions?category=${encodeURIComponent(cat)}`);
  };

  return (
    <div className="flex h-full flex-col rounded-2xl border border-slate-200/90 bg-white p-5">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">
            Category Breakdown
          </h2>
          <p className="mt-0.5 text-xs text-slate-500">
            Monthly spend by narrow category
          </p>
        </div>

        <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5">
          <button
            type="button"
            onClick={() => setView("donut")}
            className={cn(
              "rounded-md p-1.5 transition-colors",
              view === "donut"
                ? "bg-white text-slate-900 shadow-2xs"
                : "text-slate-400 hover:text-slate-700"
            )}
            title="Donut chart"
            aria-label="Donut chart"
          >
            <PieChartIcon className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setView("bar")}
            className={cn(
              "rounded-md p-1.5 transition-colors",
              view === "bar"
                ? "bg-white text-slate-900 shadow-2xs"
                : "text-slate-400 hover:text-slate-700"
            )}
            title="Bar chart"
            aria-label="Bar chart"
          >
            <BarChart3 className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {categories.length === 0 ? (
        <div className="flex flex-1 items-center justify-center py-12 text-xs text-slate-400">
          No active subscriptions yet
        </div>
      ) : view === "donut" ? (
        <>
          <div className="relative mt-2 h-[178px] w-full min-w-0">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={categories}
                  dataKey="monthlyAmount"
                  nameKey="category"
                  cx="50%"
                  cy="50%"
                  innerRadius={54}
                  outerRadius={78}
                  paddingAngle={2}
                  stroke="#FFFFFF"
                  strokeWidth={1.5}
                  isAnimationActive={false}
                  onClick={(entry) => {
                    const cat = (entry?.payload as { category?: string } | undefined)?.category;
                    if (cat) handleCategoryClick(cat);
                  }}
                  className="cursor-pointer focus:outline-none"
                >
                  {categories.map((entry) => (
                    <Cell key={entry.category} fill={entry.color} />
                  ))}
                </Pie>
                <Tooltip
                  formatter={(value) => [
                    `${formatCurrency(Number(value ?? 0))}/mo`,
                    "Monthly Spend",
                  ]}
                  contentStyle={{
                    borderRadius: "10px",
                    borderColor: "#E2E8F0",
                    fontSize: "12px",
                    boxShadow: "0 4px 12px rgba(15,23,42,0.08)",
                  }}
                />
              </PieChart>
            </ResponsiveContainer>
            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
              <span className="text-[10px] font-medium uppercase tracking-wider text-slate-400">
                Monthly
              </span>
              <span className="font-mono text-base font-semibold tabular-nums text-slate-900">
                {formatCurrency(monthlyBurn, { compact: true })}
              </span>
            </div>
          </div>

          <div className="mt-2 max-h-[126px] space-y-1.5 overflow-y-auto pr-1">
            {categories.map((cat) => (
              <button
                key={cat.category}
                type="button"
                onClick={() => handleCategoryClick(cat.category)}
                className="flex w-full items-center justify-between rounded-md px-1.5 py-1 text-left text-xs transition-colors hover:bg-slate-50"
              >
                <span className="flex min-w-0 items-center gap-2">
                  <span
                    className="h-2.5 w-2.5 shrink-0 rounded-full"
                    style={{ backgroundColor: cat.color }}
                  />
                  <span className="truncate text-slate-700">{cat.category}</span>
                  {cat.hasOverlap && (
                    <span className="shrink-0 rounded bg-amber-50 px-1 py-0.5 text-[9.5px] font-semibold text-amber-700 ring-1 ring-inset ring-amber-200">
                      {cat.count}x
                    </span>
                  )}
                </span>
                <span className="ml-2 shrink-0 font-mono text-[11.5px] font-medium tabular-nums text-slate-900">
                  {formatCurrency(cat.monthlyAmount)}
                </span>
              </button>
            ))}
          </div>
        </>
      ) : (
        <div className="mt-4 h-[290px] w-full min-w-0">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={categories.slice(0, 8)}
              layout="vertical"
              margin={{ top: 0, right: 16, left: 0, bottom: 0 }}
            >
              <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" horizontal={false} />
              <XAxis
                type="number"
                axisLine={false}
                tickLine={false}
                tick={{ fill: "#64748B", fontSize: 11 }}
                tickFormatter={(v) => `₹${Number(v).toLocaleString("en-IN")}`}
              />
              <YAxis
                type="category"
                dataKey="category"
                axisLine={false}
                tickLine={false}
                tick={{ fill: "#334155", fontSize: 11 }}
                width={116}
              />
              <Tooltip
                formatter={(value) => [
                  `${formatCurrency(Number(value ?? 0))}/mo`,
                  "Monthly Spend",
                ]}
                contentStyle={{
                  borderRadius: "10px",
                  borderColor: "#E2E8F0",
                  fontSize: "12px",
                }}
              />
              <Bar
                dataKey="monthlyAmount"
                radius={[0, 6, 6, 0]}
                barSize={18}
                className="cursor-pointer"
                onClick={(entry) => {
                  const cat = (entry?.payload as { category?: string } | undefined)?.category;
                  if (cat) handleCategoryClick(cat);
                }}
              >
                {categories.slice(0, 8).map((entry) => (
                  <Cell key={entry.category} fill={entry.color} />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
    </div>
  );
}
