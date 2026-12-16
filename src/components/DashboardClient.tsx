"use client";

import { useCallback, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  ArrowRight,
  Calendar,
  Check,
  CheckCircle2,
  Copy,
  FileUp,
  Layers,
  Mail,
  Plus,
  ShieldCheck,
  Sparkles,
  TrendingUp,
  X,
  Zap,
} from "lucide-react";
import { AppShell } from "./AppShell";
import { BrandAvatar } from "./BrandAvatar";
import { DraftEmailModal, type DraftModalTarget } from "./DraftEmailModal";
import { SubscriptionModal } from "./SubscriptionModal";
import {
  BurnRateTimelineChart,
  CategoryBreakdownChart,
} from "./TelemetryCharts";
import { UploadStatementModal } from "./UploadStatementModal";
import {
  cn,
  formatCurrency,
  formatDateShort,
  getCycleLabel,
  getCycleSuffix,
} from "@/lib/utils";
import type { SafeUser } from "@/lib/auth";
import type { DashboardTelemetry } from "@/lib/pipeline";

interface DashboardClientProps {
  initialUser: SafeUser;
  initialData: DashboardTelemetry;
  isStatelessDemo?: boolean;
}

function recalcStatelessKpis(
  prev: DashboardTelemetry,
  nextSubs: DashboardTelemetry["detectedSubscriptions"],
  nextAnomalies: DashboardTelemetry["openAnomalies"]
): DashboardTelemetry {
  const activeSubs = nextSubs.filter((s) => s.status === "active");
  const pendingSubs = nextSubs.filter((s) => s.status === "pending_confirmation");
  const cancelledSubs = nextSubs.filter((s) => s.status === "cancelled");

  let fixedMonthlyBurn = 0;
  let variableMonthlyBurn = 0;
  for (const s of activeSubs) {
    const m = Number.parseFloat(s.monthlyNormalizedAmount) || 0;
    if (s.isVariableUtility || s.billingCycle === "variable") variableMonthlyBurn += m;
    else fixedMonthlyBurn += m;
  }
  fixedMonthlyBurn = Math.round(fixedMonthlyBurn * 100) / 100;
  variableMonthlyBurn = Math.round(variableMonthlyBurn * 100) / 100;
  const monthlyBurn = Math.round((fixedMonthlyBurn + variableMonthlyBurn) * 100) / 100;
  const annualProjection = Math.round(monthlyBurn * 12 * 100) / 100;

  const potentialMonthlySavings =
    Math.round(
      nextAnomalies.reduce(
        (acc, a) => acc + (Number.parseFloat(a.monthlySavingsImpact) || 0),
        0
      ) * 100
    ) / 100;
  const realizedMonthlySavings =
    Math.round(
      cancelledSubs.reduce(
        (acc, s) => acc + (Number.parseFloat(s.monthlyNormalizedAmount) || 0),
        0
      ) * 100
    ) / 100;

  return {
    ...prev,
    detectedSubscriptions: nextSubs,
    openAnomalies: nextAnomalies,
    kpis: {
      ...prev.kpis,
      monthlyBurn,
      fixedMonthlyBurn,
      variableMonthlyBurn,
      annualProjection,
      potentialMonthlySavings,
      potentialAnnualSavings: Math.round(potentialMonthlySavings * 12 * 100) / 100,
      realizedMonthlySavings,
      realizedAnnualSavings: Math.round(realizedMonthlySavings * 12 * 100) / 100,
      activeSubscriptionsCount: activeSubs.length,
      pendingConfirmationsCount: pendingSubs.length,
      cancelledSubscriptionsCount: cancelledSubs.length,
      openAlertsCount: nextAnomalies.length,
      priceHikesCount: nextAnomalies.filter((a) => a.type === "price_hike").length,
      overlapsCount: nextAnomalies.filter((a) => a.type === "overlap").length,
      usageSpikesCount: nextAnomalies.filter((a) => a.type === "usage_spike").length,
    },
  };
}

export function DashboardClient({
  initialUser,
  initialData,
  isStatelessDemo = false,
}: DashboardClientProps) {
  const router = useRouter();
  const [data, setData] = useState<DashboardTelemetry>(initialData);
  const [feedTab, setFeedTab] = useState<"flagged" | "all" | "variable">("flagged");
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [uploadModalOpen, setUploadModalOpen] = useState(false);
  const [draftTarget, setDraftTarget] = useState<DraftModalTarget | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [loadingSample, setLoadingSample] = useState(false);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((prev) => (prev === msg ? null : prev)), 3500);
  };

  const refreshTelemetry = useCallback(async () => {
    if (isStatelessDemo) {
      setData(initialData);
      showToast("Reset demo snapshot.");
      return;
    }
    const res = await fetch("/api/dashboard", { cache: "no-store" });
    if (res.ok) {
      const json = (await res.json()) as DashboardTelemetry;
      setData(json);
    }
  }, [initialData, isStatelessDemo]);

  const handleDraftSaved = useCallback(
    (anomalyId: string | null, subject: string, body: string) => {
      if (!anomalyId) return;
      setData((prev) => ({
        ...prev,
        openAnomalies: prev.openAnomalies.map((a) =>
          a.id === anomalyId
            ? { ...a, draftedSubject: subject, draftedEmail: body }
            : a
        ),
        detectedSubscriptions: prev.detectedSubscriptions.map((s) => ({
          ...s,
          anomalies: s.anomalies.map((a) =>
            a.id === anomalyId
              ? { ...a, draftedSubject: subject, draftedEmail: body }
              : a
          ),
        })),
      }));
    },
    []
  );

  async function handleConfirmAnnual(subId: string, name: string) {
    if (isStatelessDemo) {
      setData((prev) => {
        const nextAnomalies = prev.openAnomalies.filter(
          (a) => !(a.subscriptionId === subId && a.type === "potential_annual")
        );
        const nextSubs = prev.detectedSubscriptions.map((s) =>
          s.id === subId
            ? {
                ...s,
                status: "active",
                anomalies: s.anomalies.filter((a) => a.type !== "potential_annual"),
              }
            : s
        );
        return recalcStatelessKpis(prev, nextSubs, nextAnomalies);
      });
      showToast(`Confirmed ${name} as an active annual subscription.`);
      return;
    }

    setBusyId(subId);
    try {
      const res = await fetch(`/api/subscriptions/${subId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "active", billingCycle: "annual" }),
      });
      if (res.ok) {
        await refreshTelemetry();
        showToast(`Confirmed ${name} as an active annual subscription.`);
      }
    } finally {
      setBusyId(null);
    }
  }

  async function handleDismissAnnual(subId: string, name: string) {
    if (isStatelessDemo) {
      setData((prev) => {
        const nextAnomalies = prev.openAnomalies.filter(
          (a) => a.subscriptionId !== subId
        );
        const nextSubs = prev.detectedSubscriptions.filter((s) => s.id !== subId);
        return recalcStatelessKpis(prev, nextSubs, nextAnomalies);
      });
      showToast(`Dismissed ${name} from recurring tracking.`);
      return;
    }

    setBusyId(subId);
    try {
      const res = await fetch(`/api/subscriptions/${subId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "dismissed" }),
      });
      if (res.ok) {
        await refreshTelemetry();
        showToast(`Dismissed ${name} from recurring tracking.`);
      }
    } finally {
      setBusyId(null);
    }
  }

  async function handleDismissAnomaly(anomalyId: string) {
    if (isStatelessDemo) {
      setData((prev) => {
        const nextAnomalies = prev.openAnomalies.filter((a) => a.id !== anomalyId);
        const nextSubs = prev.detectedSubscriptions.map((s) => ({
          ...s,
          anomalies: s.anomalies.filter((a) => a.id !== anomalyId),
        }));
        return recalcStatelessKpis(prev, nextSubs, nextAnomalies);
      });
      showToast("Alert dismissed.");
      return;
    }

    setBusyId(anomalyId);
    try {
      const res = await fetch(`/api/anomalies/${anomalyId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "dismissed" }),
      });
      if (res.ok) {
        await refreshTelemetry();
        showToast("Alert dismissed.");
      }
    } finally {
      setBusyId(null);
    }
  }

  async function handleQuickCancel(subId: string, name: string) {
    if (isStatelessDemo) {
      setData((prev) => {
        const nextAnomalies = prev.openAnomalies.filter(
          (a) => a.subscriptionId !== subId
        );
        const nextSubs = prev.detectedSubscriptions.map((s) =>
          s.id === subId ? { ...s, status: "cancelled", anomalies: [] } : s
        );
        return recalcStatelessKpis(prev, nextSubs, nextAnomalies);
      });
      showToast(`Marked ${name} as cancelled and updated burn rate.`);
      return;
    }

    setBusyId(subId);
    try {
      const res = await fetch(`/api/subscriptions/${subId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "cancelled" }),
      });
      if (res.ok) {
        await refreshTelemetry();
        showToast(`Marked ${name} as cancelled and updated burn rate.`);
      }
    } finally {
      setBusyId(null);
    }
  }

  async function handleOpenAddModal() {
    if (isStatelessDemo) {
      // Provision an isolated persistent sandbox session so manual entries persist in PostgreSQL
      setLoadingSample(true);
      try {
        const res = await fetch("/api/auth/demo", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({}),
        });
        if (res.ok) {
          const data = (await res.json()) as { staticDemo?: boolean };
          if (data.staticDemo) {
            setAddModalOpen(true);
          } else {
            router.push("/dashboard");
            router.refresh();
          }
        }
      } finally {
        setLoadingSample(false);
      }
      return;
    }
    setAddModalOpen(true);
  }

  async function handleSeedDemo() {
    setLoadingSample(true);
    try {
      const res = await fetch("/api/auth/demo", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(initialUser.isDemo && !isStatelessDemo ? { reset: true } : {}),
      });
      if (res.ok) {
        if (isStatelessDemo || !initialUser.isDemo) {
          router.push("/dashboard");
          router.refresh();
        } else {
          await refreshTelemetry();
          showToast("Loaded 6-month synthetic demo dataset.");
        }
      }
    } finally {
      setLoadingSample(false);
    }
  }

  const variableSubscriptions = useMemo(
    () =>
      data.detectedSubscriptions.filter(
        (s) => s.isVariableUtility || s.billingCycle === "variable"
      ),
    [data.detectedSubscriptions]
  );

  const { kpis } = data;
  const isEmpty =
    kpis.activeSubscriptionsCount === 0 &&
    kpis.pendingConfirmationsCount === 0 &&
    kpis.cancelledSubscriptionsCount === 0 &&
    data.totalTransactions === 0;

  return (
    <AppShell
      user={initialUser}
      openAlertsCount={kpis.openAlertsCount}
      isStatelessDemo={isStatelessDemo}
      onDataReset={refreshTelemetry}
    >
      {/* Floating Toast */}
      {toast && (
        <div className="fixed bottom-5 right-5 z-50 flex items-center gap-2 rounded-xl border border-slate-800 bg-slate-900 px-4 py-2.5 text-xs font-medium text-white shadow-lg">
          <CheckCircle2 className="h-4 w-4 text-emerald-400" />
          {toast}
        </div>
      )}

      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            Spend Telemetry
          </h1>
          <p className="mt-0.5 text-sm text-slate-500">
            Recurring burn rate, anomaly detection, and 1-click cancellation actions
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => void handleOpenAddModal()}
            disabled={loadingSample}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-800 transition-colors hover:bg-slate-50 disabled:opacity-50"
          >
            <Plus className="h-3.5 w-3.5" />
            Add Subscription
          </button>
          <button
            type="button"
            onClick={() => setUploadModalOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-medium text-white shadow-xs transition-colors hover:bg-slate-800"
          >
            <FileUp className="h-3.5 w-3.5 text-emerald-400" />
            Upload CSV / PDF
          </button>
        </div>
      </div>

      {isEmpty ? (
        <div className="mt-8 rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center sm:p-14">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-indigo-50 text-indigo-600">
            <FileUp className="h-6 w-6" />
          </div>
          <h2 className="mt-4 text-lg font-semibold text-slate-900">
            Ready to audit your first statement
          </h2>
          <p className="mx-auto mt-1.5 max-w-md text-sm text-slate-500">
            Drop a CSV or text-based PDF bank statement. CSVs are parsed and scrubbed for PII directly in your browser before calling the audit agent.
          </p>
          <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => setUploadModalOpen(true)}
              className="inline-flex items-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-xs font-medium text-white hover:bg-slate-800"
            >
              <FileUp className="h-4 w-4 text-emerald-400" />
              Upload CSV / PDF Statement
            </button>
            <button
              type="button"
              onClick={() => setAddModalOpen(true)}
              className="inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-xs font-medium text-slate-800 hover:bg-slate-50"
            >
              <Plus className="h-4 w-4" />
              Add Manually
            </button>
            {initialUser.isDemo && (
              <button
                type="button"
                onClick={handleSeedDemo}
                disabled={loadingSample}
                className="inline-flex items-center gap-2 rounded-xl border border-indigo-200 bg-indigo-50 px-4 py-2.5 text-xs font-medium text-indigo-700 hover:bg-indigo-100 disabled:opacity-50"
              >
                <Sparkles className="h-4 w-4" />
                {loadingSample ? "Loading..." : "Load 6-Month Sample Data"}
              </button>
            )}
          </div>
        </div>
      ) : (
        <>
          {/* Top KPI Row */}
          <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <div className="rounded-2xl border border-slate-200/90 bg-white p-5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-slate-500">
                  Monthly Burn Rate
                </span>
                <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-slate-100 text-slate-600">
                  <Layers className="h-3.5 w-3.5" />
                </span>
              </div>
              <p className="mt-3 font-mono text-2xl font-semibold tracking-tight tabular-nums text-slate-900">
                {formatCurrency(kpis.monthlyBurn)}
              </p>
              <p className="mt-1.5 text-[11.5px] text-slate-500">
                <span className="font-medium text-slate-700">
                  {kpis.activeSubscriptionsCount} active
                </span>{" "}
                · {formatCurrency(kpis.fixedMonthlyBurn, { compact: true })} fixed /{" "}
                {formatCurrency(kpis.variableMonthlyBurn, { compact: true })} variable
              </p>
            </div>

            <div className="rounded-2xl border border-slate-200/90 bg-white p-5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-slate-500">
                  12-Month Projection
                </span>
                <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-indigo-50 text-indigo-600">
                  <TrendingUp className="h-3.5 w-3.5" />
                </span>
              </div>
              <p className="mt-3 font-mono text-2xl font-semibold tracking-tight tabular-nums text-slate-900">
                {formatCurrency(kpis.annualProjection)}
              </p>
              <p className="mt-1.5 text-[11.5px] text-slate-500">
                Annualized run-rate
                {kpis.pendingConfirmationsCount > 0 && (
                  <span className="text-amber-700">
                    {" "}
                    · +{kpis.pendingConfirmationsCount} annual to confirm
                  </span>
                )}
              </p>
            </div>

            <div className="rounded-2xl border border-emerald-200/90 bg-white p-5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-emerald-700">
                  Potential Annual Savings
                </span>
                <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-emerald-50 text-emerald-600">
                  <Zap className="h-3.5 w-3.5" />
                </span>
              </div>
              <p className="mt-3 font-mono text-2xl font-semibold tracking-tight tabular-nums text-emerald-700">
                {formatCurrency(kpis.potentialAnnualSavings)}
                <span className="ml-1 font-sans text-xs font-normal text-emerald-600/90">
                  /yr
                </span>
              </p>
              <p className="mt-1.5 text-[11.5px] text-slate-500">
                <span className="font-mono font-medium tabular-nums text-emerald-700">
                  {formatCurrency(kpis.potentialMonthlySavings)}/mo
                </span>
                {kpis.realizedAnnualSavings > 0 ? (
                  <span className="ml-1.5 text-slate-600">
                    · {formatCurrency(kpis.realizedAnnualSavings, { compact: true })}/yr saved
                  </span>
                ) : (
                  <span> from hikes &amp; overlaps</span>
                )}
              </p>
            </div>

            <div className="rounded-2xl border border-slate-200/90 bg-white p-5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-slate-500">
                  Flagged Anomalies
                </span>
                <span
                  className={cn(
                    "flex h-7 w-7 items-center justify-center rounded-lg",
                    kpis.openAlertsCount > 0
                      ? "bg-rose-50 text-rose-600"
                      : "bg-emerald-50 text-emerald-600"
                  )}
                >
                  {kpis.openAlertsCount > 0 ? (
                    <AlertTriangle className="h-3.5 w-3.5" />
                  ) : (
                    <CheckCircle2 className="h-3.5 w-3.5" />
                  )}
                </span>
              </div>
              <p className="mt-3 font-mono text-2xl font-semibold tracking-tight tabular-nums text-slate-900">
                {kpis.openAlertsCount}
              </p>
              <p className="mt-1.5 text-[11.5px] text-slate-500">
                {kpis.priceHikesCount + kpis.usageSpikesCount} hikes/spikes ·{" "}
                {kpis.overlapsCount} overlaps
                {kpis.pendingConfirmationsCount > 0
                  ? ` · ${kpis.pendingConfirmationsCount} annual`
                  : ""}
              </p>
            </div>
          </div>

          {/* Primary Telemetry Charts */}
          <div className="mt-6 grid grid-cols-1 gap-4 lg:grid-cols-12">
            <div className="lg:col-span-8">
              <BurnRateTimelineChart
                timeline={data.timeline}
                potentialMonthlySavings={kpis.potentialMonthlySavings}
              />
            </div>
            <div className="lg:col-span-4">
              <CategoryBreakdownChart
                categories={data.categories}
                monthlyBurn={kpis.monthlyBurn}
              />
            </div>
          </div>

          {/* Actionable Subscription & Anomaly Feed */}
          <div className="mt-6 rounded-2xl border border-slate-200/90 bg-white p-5">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3.5">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  Actionable Subscription Feed
                </h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  Price hikes (&gt;2%), variable usage spikes (&gt;25%), overlapping categories, and 1-click cancellation emails
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-[11.5px] font-medium">
                  {(
                    [
                      ["flagged", `Flagged (${data.openAnomalies.length})`],
                      ["all", `All (${data.detectedSubscriptions.length})`],
                      ["variable", `Variable (${variableSubscriptions.length})`],
                    ] as const
                  ).map(([tab, label]) => (
                    <button
                      key={tab}
                      type="button"
                      onClick={() => setFeedTab(tab)}
                      className={cn(
                        "rounded-md px-2.5 py-1 transition-colors",
                        feedTab === tab
                          ? "bg-white text-slate-900 shadow-2xs"
                          : "text-slate-500 hover:text-slate-800"
                      )}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                {!isStatelessDemo && (
                  <Link
                    href="/action-center"
                    className="inline-flex items-center gap-1 text-xs font-medium text-indigo-600 hover:text-indigo-700"
                  >
                    Action Center
                    <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                )}
              </div>
            </div>

            {feedTab === "flagged" ? (
              data.openAnomalies.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-8 text-center">
                  <CheckCircle2 className="h-7 w-7 text-emerald-500" />
                  <p className="mt-2 text-sm font-medium text-slate-900">
                    All clear — zero open anomalies
                  </p>
                  <p className="mt-0.5 text-xs text-slate-500">
                    {kpis.realizedMonthlySavings > 0
                      ? `You've locked in ${formatCurrency(kpis.realizedAnnualSavings)}/yr in savings.`
                      : "Every active subscription is within normal pricing and category bounds."}
                  </p>
                </div>
              ) : (
                <div className="divide-y divide-slate-100">
                  {data.openAnomalies.map((anomaly) => {
                    const isHike =
                      anomaly.type === "price_hike" || anomaly.type === "usage_spike";
                    const isOverlap = anomaly.type === "overlap";
                    const isAnnual = anomaly.type === "potential_annual";
                    const savings = Number.parseFloat(anomaly.monthlySavingsImpact) || 0;
                    const busy =
                      busyId === anomaly.id || busyId === anomaly.subscriptionId;
                    const hasDraft = Boolean(anomaly.draftedEmail);

                    return (
                      <div
                        key={anomaly.id}
                        className="flex flex-col gap-3 py-3.5 sm:flex-row sm:items-center sm:justify-between"
                      >
                        <div className="flex min-w-0 items-start gap-3">
                          <BrandAvatar
                            name={anomaly.subscription.canonicalName}
                            className="mt-0.5"
                          />
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-sm font-semibold text-slate-900">
                                {anomaly.subscription.canonicalName}
                              </span>
                              <span
                                className={cn(
                                  "inline-flex items-center rounded-full px-2 py-0.5 text-[10.5px] font-medium ring-1 ring-inset",
                                  isHike && "bg-rose-50 text-rose-700 ring-rose-200",
                                  isOverlap && "bg-amber-50 text-amber-700 ring-amber-200",
                                  isAnnual && "bg-indigo-50 text-indigo-700 ring-indigo-200"
                                )}
                              >
                                {anomaly.type === "price_hike" && anomaly.deltaPercent
                                  ? `+${Number(anomaly.deltaPercent).toFixed(1)}% Hike`
                                  : anomaly.type === "usage_spike" && anomaly.deltaPercent
                                    ? `+${Number(anomaly.deltaPercent).toFixed(1)}% Spike`
                                    : anomaly.type === "overlap"
                                      ? `Overlap · ${anomaly.subscription.category}`
                                      : anomaly.title}
                              </span>
                              {anomaly.subscription.isVariableUtility && (
                                <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-600">
                                  Variable Utility
                                </span>
                              )}
                              {savings > 0 && (
                                <span className="font-mono text-[11px] font-medium tabular-nums text-emerald-700">
                                  Save {formatCurrency(savings)}/mo
                                </span>
                              )}
                            </div>
                            <p className="mt-0.5 text-xs text-slate-600">
                              {anomaly.details}
                            </p>
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-2 pl-11 sm:pl-0">
                          {isAnnual ? (
                            <>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() =>
                                  handleConfirmAnnual(
                                    anomaly.subscriptionId,
                                    anomaly.subscription.canonicalName
                                  )
                                }
                                className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-2.5 py-1.5 text-[11.5px] font-medium text-white hover:bg-slate-800 disabled:opacity-50"
                              >
                                <Check className="h-3 w-3 text-emerald-400" />
                                Confirm Annual
                              </button>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() =>
                                  handleDismissAnnual(
                                    anomaly.subscriptionId,
                                    anomaly.subscription.canonicalName
                                  )
                                }
                                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11.5px] font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-50"
                              >
                                Not Recurring
                              </button>
                            </>
                          ) : (
                            <>
                              <button
                                type="button"
                                onClick={() =>
                                  setDraftTarget({
                                    subscriptionId: anomaly.subscriptionId,
                                    canonicalName: anomaly.subscription.canonicalName,
                                    category: anomaly.subscription.category,
                                    currentAmount: anomaly.subscription.currentAmount,
                                    lastChargeDate: anomaly.subscription.lastChargeDate,
                                    supportEmail: anomaly.subscription.supportEmail,
                                    status: anomaly.subscription.status,
                                    anomalyId: anomaly.id,
                                    anomalyType:
                                      anomaly.type as DraftModalTarget["anomalyType"],
                                    anomalyTitle: anomaly.title,
                                    existingSubject: anomaly.draftedSubject,
                                    existingBody: anomaly.draftedEmail,
                                  })
                                }
                                className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-2.5 py-1.5 text-[11.5px] font-medium text-white hover:bg-indigo-700"
                              >
                                <Mail className="h-3 w-3" />
                                {hasDraft ? "View Draft Email" : "Draft Cancellation Email"}
                              </button>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() =>
                                  handleQuickCancel(
                                    anomaly.subscriptionId,
                                    anomaly.subscription.canonicalName
                                  )
                                }
                                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11.5px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                              >
                                Mark Cancelled
                              </button>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => handleDismissAnomaly(anomaly.id)}
                                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600 disabled:opacity-50"
                                title="Dismiss alert"
                                aria-label="Dismiss alert"
                              >
                                <X className="h-3.5 w-3.5" />
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )
            ) : (
              <div className="divide-y divide-slate-100">
                {(feedTab === "variable"
                  ? variableSubscriptions
                  : data.detectedSubscriptions
                ).map((sub) => {
                  const primaryAnomaly = sub.anomalies[0];
                  return (
                    <div
                      key={sub.id}
                      className={cn(
                        "flex flex-col gap-2.5 py-3 sm:flex-row sm:items-center sm:justify-between",
                        sub.status === "cancelled" && "opacity-60"
                      )}
                    >
                      <div className="flex min-w-0 items-center gap-3">
                        <BrandAvatar name={sub.canonicalName} />
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              className={cn(
                                "text-sm font-semibold text-slate-900",
                                sub.status === "cancelled" && "line-through"
                              )}
                            >
                              {sub.canonicalName}
                            </span>
                            {sub.isVariableUtility && (
                              <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-700 ring-1 ring-inset ring-slate-200">
                                Variable Utility
                              </span>
                            )}
                            {sub.status === "cancelled" ? (
                              <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-medium text-emerald-700">
                                Cancelled
                              </span>
                            ) : sub.status === "pending_confirmation" ? (
                              <span className="rounded-full bg-indigo-50 px-2 py-0.5 text-[10px] font-medium text-indigo-700 ring-1 ring-inset ring-indigo-200">
                                Confirm Annual
                              </span>
                            ) : sub.anomalies.length > 0 ? (
                              sub.anomalies.map((a) => (
                                <span
                                  key={a.id}
                                  className={cn(
                                    "rounded-full px-2 py-0.5 text-[10px] font-medium ring-1 ring-inset",
                                    a.type === "overlap"
                                      ? "bg-amber-50 text-amber-700 ring-amber-200"
                                      : "bg-rose-50 text-rose-700 ring-rose-200"
                                  )}
                                >
                                  {a.type === "overlap"
                                    ? "Overlap"
                                    : a.type === "usage_spike"
                                      ? `+${Number(a.deltaPercent ?? 0).toFixed(1)}% Spike`
                                      : `+${Number(a.deltaPercent ?? 0).toFixed(1)}% Hike`}
                                </span>
                              ))
                            ) : (
                              <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-medium text-emerald-700 ring-1 ring-inset ring-emerald-200/80">
                                Normal
                              </span>
                            )}
                          </div>
                          <p className="mt-0.5 truncate text-xs text-slate-500">
                            {sub.category} ·{" "}
                            <span className="font-mono text-[10.5px] text-slate-400">
                              {sub.sampleDescriptor ?? "Manual entry"}
                            </span>
                          </p>
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center gap-3 pl-11 sm:pl-0">
                        <div className="text-right">
                          <span className="font-mono text-xs font-semibold tabular-nums text-slate-900">
                            {formatCurrency(sub.currentAmount)}
                          </span>
                          <span className="font-mono text-[10px] text-slate-400">
                            {getCycleSuffix(sub.billingCycle)}
                          </span>
                        </div>

                        {sub.status !== "cancelled" && (
                          <button
                            type="button"
                            onClick={() =>
                              setDraftTarget({
                                subscriptionId: sub.id,
                                canonicalName: sub.canonicalName,
                                category: sub.category,
                                currentAmount: sub.currentAmount,
                                lastChargeDate: sub.lastChargeDate,
                                supportEmail: sub.supportEmail,
                                status: sub.status,
                                anomalyId: primaryAnomaly?.id ?? null,
                                anomalyType:
                                  primaryAnomaly?.type as DraftModalTarget["anomalyType"],
                                anomalyTitle: primaryAnomaly?.title,
                                existingSubject: primaryAnomaly?.draftedSubject,
                                existingBody: primaryAnomaly?.draftedEmail,
                              })
                            }
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11.5px] font-medium text-slate-700 hover:border-indigo-200 hover:bg-indigo-50 hover:text-indigo-700"
                          >
                            <Mail className="h-3 w-3" />
                            Draft Email
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Bottom Row: Upcoming Renewals + Latest Audit Telemetry */}
          <div className="mt-6 grid grid-cols-1 gap-4 lg:grid-cols-12">
            <div className="rounded-2xl border border-slate-200/90 bg-white p-5 lg:col-span-7">
              <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                <div className="flex items-center gap-2">
                  <Calendar className="h-4 w-4 text-slate-400" />
                  <h2 className="text-sm font-semibold text-slate-900">
                    Expected Next Renewals
                  </h2>
                </div>
                {!isStatelessDemo ? (
                  <Link
                    href="/subscriptions"
                    className="text-xs font-medium text-indigo-600 hover:text-indigo-700"
                  >
                    View all {kpis.activeSubscriptionsCount}
                  </Link>
                ) : (
                  <button
                    type="button"
                    onClick={() => setFeedTab("all")}
                    className="text-xs font-medium text-indigo-600 hover:text-indigo-700"
                  >
                    Show all {kpis.activeSubscriptionsCount}
                  </button>
                )}
              </div>

              <div className="mt-1 divide-y divide-slate-100">
                {data.upcomingRenewals.slice(0, 6).map((sub) => (
                  <div
                    key={sub.id}
                    className="flex items-center justify-between py-2.5 text-xs"
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <BrandAvatar name={sub.canonicalName} size="sm" />
                      <div className="min-w-0">
                        <p className="truncate font-medium text-slate-900">
                          {sub.canonicalName}
                        </p>
                        <p className="text-[11px] text-slate-500">
                          {sub.category} ·{" "}
                          {getCycleLabel(sub.billingCycle, sub.isVariableUtility)}
                        </p>
                      </div>
                    </div>
                    <div className="text-right">
                      <p className="font-mono font-semibold tabular-nums text-slate-900">
                        {formatCurrency(sub.currentAmount)}
                      </p>
                      <p className="font-mono text-[10.5px] text-slate-400">
                        {formatDateShort(sub.nextExpectedDate)}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="rounded-2xl border border-slate-200/90 bg-white p-5 lg:col-span-5">
              <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                <div className="flex items-center gap-2">
                  <ShieldCheck className="h-4 w-4 text-emerald-600" />
                  <h2 className="text-sm font-semibold text-slate-900">
                    Pipeline Integrity Summary
                  </h2>
                </div>
                {!isStatelessDemo && (
                  <Link
                    href="/transactions"
                    className="text-xs font-medium text-indigo-600 hover:text-indigo-700"
                  >
                    Inspect ledger
                  </Link>
                )}
              </div>

              <dl className="mt-3 space-y-2.5 text-xs">
                <div className="flex items-center justify-between rounded-lg bg-slate-50 px-3 py-2">
                  <dt className="text-slate-600">Total sanitized rows</dt>
                  <dd className="font-mono font-semibold tabular-nums text-slate-900">
                    {data.totalTransactions}
                  </dd>
                </div>
                <div className="flex items-center justify-between rounded-lg bg-slate-50 px-3 py-2">
                  <dt className="text-slate-600">Non-subscriptions filtered</dt>
                  <dd className="font-mono font-semibold tabular-nums text-slate-900">
                    {kpis.filteredNonSubsCount} rows
                  </dd>
                </div>
                <div className="flex items-center justify-between rounded-lg bg-slate-50 px-3 py-2">
                  <dt className="text-slate-600">14-day refund pairs netted</dt>
                  <dd className="font-mono font-semibold tabular-nums text-emerald-700">
                    {kpis.nettedRefundsCount} pairs
                  </dd>
                </div>
                {data.latestBatch && (
                  <>
                    <div className="flex items-center justify-between rounded-lg bg-slate-50 px-3 py-2">
                      <dt className="text-slate-600">PII tokens redacted (last run)</dt>
                      <dd className="font-mono font-semibold tabular-nums text-slate-900">
                        {data.latestBatch.piiRedactedCount}
                      </dd>
                    </div>
                    <div className="flex items-center justify-between rounded-lg bg-slate-50 px-3 py-2">
                      <dt className="text-slate-600">Unique merchants batched</dt>
                      <dd className="font-mono font-semibold tabular-nums text-slate-900">
                        {data.latestBatch.uniqueMerchants} ({data.latestBatch.processingMs}ms)
                      </dd>
                    </div>
                  </>
                )}
                {kpis.realizedMonthlySavings > 0 && (
                  <div className="flex items-center justify-between rounded-lg border border-emerald-200 bg-emerald-50/70 px-3 py-2">
                    <dt className="font-medium text-emerald-800">
                      Realized Savings ({kpis.cancelledSubscriptionsCount} cancelled)
                    </dt>
                    <dd className="font-mono font-semibold tabular-nums text-emerald-800">
                      {formatCurrency(kpis.realizedMonthlySavings)}/mo
                    </dd>
                  </div>
                )}
              </dl>

              {data.latestBatch && (
                <p className="mt-3 flex items-center gap-1.5 truncate font-mono text-[10.5px] text-slate-400">
                  <Copy className="h-3 w-3 shrink-0" />
                  Last batch: {data.latestBatch.fileName} · {data.latestBatch.engineMode}
                </p>
              )}
            </div>
          </div>
        </>
      )}

      {/* Inline Draft Cancellation / Refund Email Modal */}
      {draftTarget && (
        <DraftEmailModal
          key={`${draftTarget.subscriptionId}:${draftTarget.anomalyId ?? "none"}`}
          target={draftTarget}
          isStatelessDemo={isStatelessDemo}
          onClose={() => setDraftTarget(null)}
          onDraftSaved={handleDraftSaved}
          onMarkCancelled={handleQuickCancel}
        />
      )}

      {/* Drag-and-Drop Client-Side CSV & PDF Upload Modal */}
      <UploadStatementModal
        key={uploadModalOpen ? "dash-upload-open" : "dash-upload-closed"}
        open={uploadModalOpen}
        isAuthenticated={!isStatelessDemo}
        onClose={() => setUploadModalOpen(false)}
        onComplete={({ summary, telemetry, createdGuestSession }) => {
          setUploadModalOpen(false);
          if (createdGuestSession) {
            if (telemetry) setData(telemetry);
            router.push("/dashboard");
            router.refresh();
            return;
          }
          if (telemetry) {
            setData(telemetry);
          } else {
            void refreshTelemetry();
          }
          showToast(
            `Audit complete: ${summary.insertedRows} inserted, ${summary.duplicateRows} duplicates skipped.`
          );
        }}
      />

      <SubscriptionModal
        key={addModalOpen ? "open" : "closed"}
        open={addModalOpen}
        onClose={() => setAddModalOpen(false)}
        onSaved={() => {
          void refreshTelemetry();
          showToast("Subscription added and telemetry updated.");
        }}
      />
    </AppShell>
  );
}
