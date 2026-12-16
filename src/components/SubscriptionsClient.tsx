"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  Check,
  CheckCircle2,
  Download,
  Mail,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Trash2,
  X,
  XCircle,
} from "lucide-react";
import {
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { AppShell } from "./AppShell";
import { BrandAvatar } from "./BrandAvatar";
import {
  SubscriptionModal,
  type EditableSubscription,
} from "./SubscriptionModal";
import {
  cn,
  formatCurrency,
  formatDateShort,
  getCycleLabel,
  getCycleSuffix,
  SUBSCRIPTION_CATEGORIES,
} from "@/lib/utils";
import type { SafeUser } from "@/lib/auth";
import type { Anomaly, Subscription, Transaction } from "@/db/schema";

export type EnrichedSubscription = Subscription & {
  anomalies: Anomaly[];
  categoryPeers: string[];
};

interface SubscriptionsClientProps {
  user: SafeUser;
}

interface Counts {
  all: number;
  active: number;
  flagged: number;
  pending_confirmation: number;
  variable: number;
  cancelled: number;
}

export function SubscriptionsClient({ user }: SubscriptionsClientProps) {
  const searchParams = useSearchParams();
  const initialCategory = searchParams.get("category") ?? "all";

  const [subs, setSubs] = useState<EnrichedSubscription[]>([]);
  const [counts, setCounts] = useState<Counts>({
    all: 0,
    active: 0,
    flagged: 0,
    pending_confirmation: 0,
    variable: 0,
    cancelled: 0,
  });
  const [loading, setLoading] = useState(true);
  const [statusTab, setStatusTab] = useState<string>("all");
  const [categoryFilter, setCategoryFilter] = useState<string>(initialCategory);
  const [search, setSearch] = useState("");
  const [sortBy, setSortBy] = useState<"amount" | "name" | "next">("amount");

  const [modalOpen, setModalOpen] = useState(false);
  const [editingSub, setEditingSub] = useState<EditableSubscription | null>(null);

  // Detail drawer state
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [drawerData, setDrawerData] = useState<{
    subscription: Subscription;
    transactions: Transaction[];
    anomalies: Anomaly[];
  } | null>(null);
  const [drawerLoading, setDrawerLoading] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((p) => (p === msg ? null : p)), 3200);
  };

  const fetchSubscriptions = useCallback(async () => {
    try {
      const qs = new URLSearchParams();
      if (statusTab !== "all") qs.set("status", statusTab);
      if (categoryFilter !== "all") qs.set("category", categoryFilter);
      if (search.trim()) qs.set("search", search.trim());
      const res = await fetch(`/api/subscriptions?${qs.toString()}`, {
        cache: "no-store",
      });
      if (res.ok) {
        const json = (await res.json()) as {
          subscriptions: EnrichedSubscription[];
          counts: Counts;
        };
        setSubs(json.subscriptions);
        setCounts(json.counts);
      }
    } finally {
      setLoading(false);
    }
  }, [statusTab, categoryFilter, search]);

  useEffect(() => {
    let cancelled = false;
    const qs = new URLSearchParams();
    if (statusTab !== "all") qs.set("status", statusTab);
    if (categoryFilter !== "all") qs.set("category", categoryFilter);
    if (search.trim()) qs.set("search", search.trim());

    fetch(`/api/subscriptions?${qs.toString()}`, { cache: "no-store" })
      .then(async (res) => {
        if (cancelled || !res.ok) return;
        const json = (await res.json()) as {
          subscriptions: EnrichedSubscription[];
          counts: Counts;
        };
        if (cancelled) return;
        setSubs(json.subscriptions);
        setCounts(json.counts);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [statusTab, categoryFilter, search]);

  const openDrawer = useCallback(async (id: string) => {
    setSelectedId(id);
    setDrawerLoading(true);
    try {
      const res = await fetch(`/api/subscriptions/${id}`, { cache: "no-store" });
      if (res.ok) {
        const json = (await res.json()) as {
          subscription: Subscription;
          transactions: Transaction[];
          anomalies: Anomaly[];
        };
        setDrawerData(json);
      }
    } finally {
      setDrawerLoading(false);
    }
  }, []);

  const sortedSubs = useMemo(() => {
    const copy = [...subs];
    if (sortBy === "name") {
      copy.sort((a, b) => a.canonicalName.localeCompare(b.canonicalName));
    } else if (sortBy === "next") {
      copy.sort((a, b) =>
        (a.nextExpectedDate ?? "9999").localeCompare(b.nextExpectedDate ?? "9999")
      );
    } else {
      copy.sort(
        (a, b) =>
          Number.parseFloat(b.monthlyNormalizedAmount) -
          Number.parseFloat(a.monthlyNormalizedAmount)
      );
    }
    return copy;
  }, [subs, sortBy]);

  async function updateStatus(
    id: string,
    status: "active" | "cancelled" | "dismissed",
    label: string
  ) {
    const res = await fetch(`/api/subscriptions/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status }),
    });
    if (res.ok) {
      await fetchSubscriptions();
      if (selectedId === id) await openDrawer(id);
      showToast(label);
    }
  }

  async function toggleVariable(sub: Subscription) {
    const nextVal = !sub.isVariableUtility;
    const res = await fetch(`/api/subscriptions/${sub.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        isVariableUtility: nextVal,
        billingCycle: nextVal ? "variable" : "monthly",
      }),
    });
    if (res.ok) {
      await fetchSubscriptions();
      if (selectedId === sub.id) await openDrawer(sub.id);
      showToast(
        nextVal
          ? `${sub.canonicalName} tagged as Variable Utility (>25% spike threshold).`
          : `${sub.canonicalName} set to fixed Monthly (>2% price-hike threshold).`
      );
    }
  }

  async function handleDelete(id: string, name: string) {
    const res = await fetch(`/api/subscriptions/${id}`, { method: "DELETE" });
    if (res.ok) {
      if (selectedId === id) {
        setSelectedId(null);
        setDrawerData(null);
      }
      await fetchSubscriptions();
      showToast(`Removed ${name}.`);
    }
  }

  function handleExportCsv() {
    const header = [
      "Merchant",
      "Category",
      "Billing Cycle",
      "Current Amount",
      "Monthly Equivalent",
      "Status",
      "Last Charge Date",
      "Next Expected Date",
      "Sample Descriptor",
    ].join(",");

    const lines = sortedSubs.map((s) =>
      [
        `"${s.canonicalName.replace(/"/g, '""')}"`,
        `"${s.category}"`,
        getCycleLabel(s.billingCycle, s.isVariableUtility),
        s.currentAmount,
        s.monthlyNormalizedAmount,
        s.status,
        s.lastChargeDate,
        s.nextExpectedDate ?? "",
        `"${(s.sampleDescriptor ?? "").replace(/"/g, '""')}"`,
      ].join(",")
    );

    const blob = new Blob([[header, ...lines].join("\n")], {
      type: "text/csv;charset=utf-8;",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "subradar_subscriptions.csv";
    a.click();
    URL.revokeObjectURL(url);
  }

  const tabs = [
    { key: "all", label: "All", count: counts.all },
    { key: "active", label: "Active", count: counts.active },
    { key: "flagged", label: "Flagged", count: counts.flagged },
    { key: "pending_confirmation", label: "Confirm Annual", count: counts.pending_confirmation },
    { key: "variable", label: "Variable", count: counts.variable },
    { key: "cancelled", label: "Cancelled", count: counts.cancelled },
  ];

  const totalOpenAlerts = counts.flagged;

  return (
    <AppShell
      user={user}
      openAlertsCount={totalOpenAlerts}
      onDataReset={fetchSubscriptions}
    >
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
            Subscriptions
          </h1>
          <p className="mt-0.5 text-sm text-slate-500">
            Normalized recurring inventory. Click any row to inspect charge history or adjust classification.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleExportCsv}
            disabled={sortedSubs.length === 0}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            <Download className="h-3.5 w-3.5" />
            Export CSV
          </button>
          <button
            type="button"
            onClick={() => {
              setEditingSub(null);
              setModalOpen(true);
            }}
            className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-medium text-white hover:bg-slate-800"
          >
            <Plus className="h-3.5 w-3.5 text-emerald-400" />
            Add Subscription
          </button>
        </div>
      </div>

      {/* Filter Bar */}
      <div className="mt-6 space-y-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {tabs.map((t) => (
            <button
              key={t.key}
              type="button"
              onClick={() => setStatusTab(t.key)}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors",
                statusTab === t.key
                  ? "bg-slate-900 text-white"
                  : "border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 hover:text-slate-900"
              )}
            >
              {t.label}
              <span
                className={cn(
                  "rounded-full px-1.5 py-0.5 font-mono text-[10px] tabular-nums",
                  statusTab === t.key
                    ? "bg-white/20 text-white"
                    : "bg-slate-100 text-slate-500"
                )}
              >
                {t.count}
              </span>
            </button>
          ))}
        </div>

        <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search brand name, category, or raw bank descriptor..."
              className="w-full rounded-lg border border-slate-200 bg-white py-2 pl-8 pr-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none"
            />
          </div>

          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-700 focus:border-indigo-500 focus:outline-none"
          >
            <option value="all">All Categories</option>
            {SUBSCRIPTION_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>

          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as "amount" | "name" | "next")}
            className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-700 focus:border-indigo-500 focus:outline-none"
          >
            <option value="amount">Sort: Highest Cost</option>
            <option value="next">Sort: Next Renewal</option>
            <option value="name">Sort: Name (A–Z)</option>
          </select>
        </div>
      </div>

      {/* Subscriptions Table */}
      <div className="mt-4 overflow-hidden rounded-2xl border border-slate-200/90 bg-white">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200/80 bg-slate-50/70 text-[11px] font-medium text-slate-500">
              <tr>
                <th className="py-3 pl-4 pr-3">Merchant</th>
                <th className="px-3 py-3">Category</th>
                <th className="px-3 py-3">Cycle</th>
                <th className="px-3 py-3 text-right">Billed</th>
                <th className="px-3 py-3 text-right">Monthly Eq.</th>
                <th className="px-3 py-3">Next Renewal</th>
                <th className="px-3 py-3">Status / Flags</th>
                <th className="py-3 pl-3 pr-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                Array.from({ length: 5 }).map((_, i) => (
                  <tr key={i}>
                    <td colSpan={8} className="px-4 py-4">
                      <div className="h-5 w-full animate-pulse rounded bg-slate-100" />
                    </td>
                  </tr>
                ))
              ) : sortedSubs.length === 0 ? (
                <tr>
                  <td
                    colSpan={8}
                    className="px-4 py-12 text-center text-xs text-slate-500"
                  >
                    No subscriptions match the current filters.
                  </td>
                </tr>
              ) : (
                sortedSubs.map((sub) => {
                  const curr = Number.parseFloat(sub.currentAmount);
                  const prev = sub.previousAmount
                    ? Number.parseFloat(sub.previousAmount)
                    : null;
                  const hiked =
                    prev !== null &&
                    prev > 0 &&
                    !sub.isVariableUtility &&
                    (curr - prev) / prev > 0.02;

                  return (
                    <tr
                      key={sub.id}
                      onClick={() => openDrawer(sub.id)}
                      className={cn(
                        "cursor-pointer transition-colors hover:bg-slate-50/80",
                        sub.status === "cancelled" && "opacity-60"
                      )}
                    >
                      <td className="py-3 pl-4 pr-3">
                        <div className="flex items-center gap-2.5">
                          <BrandAvatar name={sub.canonicalName} size="sm" />
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <p className="truncate font-semibold text-slate-900">
                                {sub.canonicalName}
                              </p>
                              {sub.notes?.includes("[GST-Eligible]") && (
                                <span className="inline-flex shrink-0 rounded bg-emerald-50 px-1.5 py-0.5 font-mono text-[9.5px] font-semibold text-emerald-700 ring-1 ring-inset ring-emerald-200">
                                  GST ITC
                                </span>
                              )}
                            </div>
                            <p className="max-w-[210px] truncate font-mono text-[10px] text-slate-400">
                              {sub.sampleDescriptor ?? "Manual entry"}
                            </p>
                          </div>
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-3 py-3 text-slate-600">
                        {sub.category}
                      </td>
                      <td className="whitespace-nowrap px-3 py-3">
                        <span
                          className={cn(
                            "inline-flex rounded-md px-2 py-0.5 text-[10.5px] font-medium",
                            sub.isVariableUtility || sub.billingCycle === "variable"
                              ? "bg-slate-100 text-slate-700"
                              : "bg-slate-50 text-slate-600 ring-1 ring-inset ring-slate-200"
                          )}
                        >
                          {getCycleLabel(sub.billingCycle, sub.isVariableUtility)}
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-3 py-3 text-right font-mono tabular-nums">
                        <span className="font-semibold text-slate-900">
                          {formatCurrency(curr)}
                        </span>
                        <span className="text-[10px] text-slate-400">
                          {getCycleSuffix(sub.billingCycle)}
                        </span>
                        {hiked && prev !== null && (
                          <div className="text-[10px] text-slate-400 line-through">
                            {formatCurrency(prev)}
                          </div>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-3 py-3 text-right font-mono font-medium tabular-nums text-slate-700">
                        {formatCurrency(sub.monthlyNormalizedAmount)}
                      </td>
                      <td className="whitespace-nowrap px-3 py-3 font-mono text-[11px] text-slate-500">
                        {sub.status === "cancelled"
                          ? "—"
                          : formatDateShort(sub.nextExpectedDate)}
                      </td>
                      <td className="px-3 py-3">
                        <div className="flex flex-wrap gap-1">
                          {sub.status === "cancelled" ? (
                            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-600">
                              Cancelled
                            </span>
                          ) : sub.status === "pending_confirmation" ? (
                            <span className="rounded-full bg-indigo-50 px-2 py-0.5 text-[10px] font-medium text-indigo-700 ring-1 ring-inset ring-indigo-200">
                              Confirm Annual?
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
                                    ? `+${Number(a.deltaPercent ?? 0).toFixed(0)}% Spike`
                                    : `+${Number(a.deltaPercent ?? 0).toFixed(1)}% Hike`}
                              </span>
                            ))
                          ) : (
                            <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-medium text-emerald-700 ring-1 ring-inset ring-emerald-200/80">
                              Active
                            </span>
                          )}
                        </div>
                      </td>
                      <td
                        className="whitespace-nowrap py-3 pl-3 pr-4 text-right"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="inline-flex items-center gap-1">
                          {sub.status === "pending_confirmation" && (
                            <button
                              type="button"
                              onClick={() =>
                                updateStatus(
                                  sub.id,
                                  "active",
                                  `Confirmed ${sub.canonicalName} as active.`
                                )
                              }
                              className="rounded-md bg-emerald-50 p-1.5 text-emerald-700 hover:bg-emerald-100"
                              title="Confirm annual subscription"
                            >
                              <Check className="h-3.5 w-3.5" />
                            </button>
                          )}
                          <Link
                            href={`/action-center?sub=${sub.id}`}
                            className="rounded-md p-1.5 text-slate-500 hover:bg-indigo-50 hover:text-indigo-700"
                            title="Draft cancellation / refund email"
                          >
                            <Mail className="h-3.5 w-3.5" />
                          </Link>
                          <button
                            type="button"
                            onClick={() => {
                              setEditingSub({
                                id: sub.id,
                                canonicalName: sub.canonicalName,
                                category: sub.category,
                                billingCycle:
                                  sub.billingCycle as EditableSubscription["billingCycle"],
                                isVariableUtility: sub.isVariableUtility,
                                currentAmount: sub.currentAmount,
                                previousAmount: sub.previousAmount,
                                lastChargeDate: sub.lastChargeDate,
                                supportEmail: sub.supportEmail,
                                notes: sub.notes,
                              });
                              setModalOpen(true);
                            }}
                            className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                            title="Edit subscription"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                          {sub.status === "cancelled" ? (
                            <button
                              type="button"
                              onClick={() =>
                                updateStatus(
                                  sub.id,
                                  "active",
                                  `Reactivated ${sub.canonicalName}.`
                                )
                              }
                              className="rounded-md p-1.5 text-slate-500 hover:bg-emerald-50 hover:text-emerald-700"
                              title="Reactivate subscription"
                            >
                              <RotateCcw className="h-3.5 w-3.5" />
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() =>
                                updateStatus(
                                  sub.id,
                                  "cancelled",
                                  `Marked ${sub.canonicalName} as cancelled.`
                                )
                              }
                              className="rounded-md p-1.5 text-slate-500 hover:bg-rose-50 hover:text-rose-700"
                              title="Mark as cancelled"
                            >
                              <XCircle className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Slide-Over Detail Drawer */}
      {selectedId && (
        <div className="fixed inset-0 z-50 flex justify-end">
          <div
            className="fixed inset-0 bg-slate-900/30 backdrop-blur-[1px]"
            onClick={() => {
              setSelectedId(null);
              setDrawerData(null);
            }}
          />
          <aside className="relative z-10 flex h-full w-full max-w-md flex-col border-l border-slate-200 bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
              <h2 className="text-sm font-semibold text-slate-900">
                Subscription Telemetry
              </h2>
              <button
                type="button"
                onClick={() => {
                  setSelectedId(null);
                  setDrawerData(null);
                }}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5">
              {drawerLoading || !drawerData ? (
                <div className="space-y-3">
                  <div className="h-12 animate-pulse rounded-xl bg-slate-100" />
                  <div className="h-36 animate-pulse rounded-xl bg-slate-100" />
                </div>
              ) : (
                <>
                  <div className="flex items-center gap-3">
                    <BrandAvatar
                      name={drawerData.subscription.canonicalName}
                      size="lg"
                    />
                    <div>
                      <h3 className="text-base font-semibold text-slate-900">
                        {drawerData.subscription.canonicalName}
                      </h3>
                      <p className="text-xs text-slate-500">
                        {drawerData.subscription.category} ·{" "}
                        {getCycleLabel(
                          drawerData.subscription.billingCycle,
                          drawerData.subscription.isVariableUtility
                        )}{" "}
                        · {drawerData.subscription.confidenceScore}% confidence
                      </p>
                    </div>
                  </div>

                  <div className="mt-4 grid grid-cols-2 gap-3">
                    <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3">
                      <p className="text-[11px] text-slate-500">Current Charge</p>
                      <p className="mt-0.5 font-mono text-lg font-semibold tabular-nums text-slate-900">
                        {formatCurrency(drawerData.subscription.currentAmount)}
                      </p>
                    </div>
                    <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3">
                      <p className="text-[11px] text-slate-500">Monthly Equivalent</p>
                      <p className="mt-0.5 font-mono text-lg font-semibold tabular-nums text-slate-900">
                        {formatCurrency(
                          drawerData.subscription.monthlyNormalizedAmount
                        )}
                      </p>
                    </div>
                  </div>

                  {/* Variable utility toggle */}
                  <div className="mt-4 flex items-center justify-between rounded-xl border border-slate-200 p-3">
                    <div className="pr-3">
                      <p className="text-xs font-medium text-slate-900">
                        Variable Utility / Usage Tag
                      </p>
                      <p className="text-[11px] text-slate-500">
                        Suppresses price-hike alerts unless bill spikes &gt;25%
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => toggleVariable(drawerData.subscription)}
                      className={cn(
                        "relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors",
                        drawerData.subscription.isVariableUtility
                          ? "bg-indigo-600"
                          : "bg-slate-200"
                      )}
                    >
                      <span
                        className={cn(
                          "inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform",
                          drawerData.subscription.isVariableUtility
                            ? "translate-x-4.5"
                            : "translate-x-1"
                        )}
                      />
                    </button>
                  </div>

                  {/* Open Anomalies */}
                  {drawerData.anomalies.filter((a) => a.status === "open").length > 0 && (
                    <div className="mt-4 space-y-2">
                      <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                        Active Flags
                      </p>
                      {drawerData.anomalies
                        .filter((a) => a.status === "open")
                        .map((a) => (
                          <div
                            key={a.id}
                            className="rounded-xl border border-rose-200 bg-rose-50/70 p-3 text-xs"
                          >
                            <p className="font-semibold text-rose-800">{a.title}</p>
                            <p className="mt-0.5 text-rose-700">{a.details}</p>
                          </div>
                        ))}
                    </div>
                  )}

                  {/* Price History Mini-Chart */}
                  {drawerData.transactions.filter((t) => !t.isRefundNetted && Number(t.amount) > 0)
                    .length >= 2 && (
                    <div className="mt-5">
                      <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                        Charge History Trend
                      </p>
                      <div className="mt-2 h-36 w-full rounded-xl border border-slate-100 bg-slate-50/50 p-2">
                        <ResponsiveContainer width="100%" height="100%">
                          <LineChart
                            data={[...drawerData.transactions]
                              .filter((t) => !t.isRefundNetted && Number(t.amount) > 0)
                              .reverse()
                              .map((t) => ({
                                date: t.txDate.slice(5),
                                amount: Number.parseFloat(t.amount),
                              }))}
                          >
                            <XAxis
                              dataKey="date"
                              tick={{ fontSize: 10, fill: "#64748B" }}
                              axisLine={false}
                              tickLine={false}
                            />
                            <YAxis
                              tick={{ fontSize: 10, fill: "#64748B" }}
                              axisLine={false}
                              tickLine={false}
                              width={40}
                              tickFormatter={(v) => `₹${Number(v).toLocaleString("en-IN")}`}
                            />
                            <Tooltip
                              formatter={(v) => [formatCurrency(Number(v ?? 0)), "Charged"]}
                            />
                            <Line
                              type="monotone"
                              dataKey="amount"
                              stroke="#4F46E5"
                              strokeWidth={2}
                              dot={{ r: 3, fill: "#4F46E5" }}
                            />
                          </LineChart>
                        </ResponsiveContainer>
                      </div>
                    </div>
                  )}

                  {/* Linked Transactions */}
                  <div className="mt-5">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                      Linked Statement Rows ({drawerData.transactions.length})
                    </p>
                    {drawerData.transactions.length === 0 ? (
                      <p className="mt-2 text-xs text-slate-500">
                        Manually added subscription (no bank statement rows attached).
                      </p>
                    ) : (
                      <div className="mt-2 divide-y divide-slate-100 rounded-xl border border-slate-200">
                        {drawerData.transactions.map((tx) => (
                          <div
                            key={tx.id}
                            className="flex items-center justify-between gap-2 px-3 py-2 text-xs"
                          >
                            <div className="min-w-0">
                              <p className="truncate font-mono text-[10.5px] text-slate-700">
                                {tx.rawDescription}
                              </p>
                              <p className="font-mono text-[10px] text-slate-400">
                                {formatDateShort(tx.txDate)}
                              </p>
                            </div>
                            <span
                              className={cn(
                                "shrink-0 font-mono font-medium tabular-nums",
                                Number(tx.amount) < 0
                                  ? "text-emerald-700"
                                  : "text-slate-900"
                              )}
                            >
                              {formatCurrency(tx.amount)}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>

            {drawerData && (
              <div className="flex items-center justify-between gap-2 border-t border-slate-100 bg-slate-50/70 px-5 py-3.5">
                <button
                  type="button"
                  onClick={() =>
                    handleDelete(
                      drawerData.subscription.id,
                      drawerData.subscription.canonicalName
                    )
                  }
                  className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-white px-2.5 py-1.5 text-xs font-medium text-rose-600 hover:bg-rose-50"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Delete
                </button>
                <div className="flex items-center gap-2">
                  <Link
                    href={`/action-center?sub=${drawerData.subscription.id}`}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800"
                  >
                    <Mail className="h-3.5 w-3.5 text-emerald-400" />
                    Draft Email
                  </Link>
                </div>
              </div>
            )}
          </aside>
        </div>
      )}

      <SubscriptionModal
        key={editingSub?.id ?? (modalOpen ? "new" : "closed")}
        open={modalOpen}
        initial={editingSub}
        onClose={() => {
          setModalOpen(false);
          setEditingSub(null);
        }}
        onSaved={() => {
          void fetchSubscriptions();
          if (selectedId) void openDrawer(selectedId);
          showToast(
            editingSub
              ? "Subscription updated and anomalies recalculated."
              : "Subscription added."
          );
        }}
      />
    </AppShell>
  );
}
