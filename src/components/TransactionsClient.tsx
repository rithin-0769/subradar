"use client";

import { useCallback, useEffect, useState } from "react";
import { CheckCircle2, PlusCircle, Search, ShieldAlert } from "lucide-react";
import { AppShell } from "./AppShell";
import { BrandAvatar } from "./BrandAvatar";
import { cn, formatCurrency, formatDateShort } from "@/lib/utils";
import type { SafeUser } from "@/lib/auth";
import type { Transaction } from "@/db/schema";

interface TransactionsClientProps {
  user: SafeUser;
  openAlertsCount: number;
}

interface Counts {
  all: number;
  subscription: number;
  non_subscription: number;
  netted_refund: number;
  pii_redacted: number;
}

export function TransactionsClient({
  user,
  openAlertsCount,
}: TransactionsClientProps) {
  const [rows, setRows] = useState<Transaction[]>([]);
  const [counts, setCounts] = useState<Counts>({
    all: 0,
    subscription: 0,
    non_subscription: 0,
    netted_refund: 0,
    pii_redacted: 0,
  });
  const [filter, setFilter] = useState<string>("all");
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [promotingId, setPromotingId] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((p) => (p === msg ? null : p)), 3200);
  };

  const fetchRows = useCallback(async () => {
    try {
      const qs = new URLSearchParams();
      if (filter !== "all") qs.set("filter", filter);
      if (search.trim()) qs.set("search", search.trim());
      const res = await fetch(`/api/transactions?${qs.toString()}`, {
        cache: "no-store",
      });
      if (res.ok) {
        const json = (await res.json()) as {
          transactions: Transaction[];
          counts: Counts;
        };
        setRows(json.transactions);
        setCounts(json.counts);
      }
    } finally {
      setLoading(false);
    }
  }, [filter, search]);

  useEffect(() => {
    let cancelled = false;
    const qs = new URLSearchParams();
    if (filter !== "all") qs.set("filter", filter);
    if (search.trim()) qs.set("search", search.trim());

    fetch(`/api/transactions?${qs.toString()}`, { cache: "no-store" })
      .then(async (res) => {
        if (cancelled || !res.ok) return;
        const json = (await res.json()) as {
          transactions: Transaction[];
          counts: Counts;
        };
        if (cancelled) return;
        setRows(json.transactions);
        setCounts(json.counts);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [filter, search]);

  async function handlePromote(tx: Transaction) {
    setPromotingId(tx.id);
    try {
      const res = await fetch("/api/transactions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ transactionId: tx.id, billingCycle: "monthly" }),
      });
      if (res.ok) {
        await fetchRows();
        showToast(`Now tracking ${tx.canonicalName} as an active subscription.`);
      }
    } finally {
      setPromotingId(null);
    }
  }

  const tabs = [
    { key: "all", label: "All Rows", count: counts.all },
    { key: "subscription", label: "Subscriptions", count: counts.subscription },
    { key: "non_subscription", label: "Filtered Non-Subs", count: counts.non_subscription },
    { key: "netted_refund", label: "Netted Refunds (14d)", count: counts.netted_refund },
    { key: "pii_redacted", label: "PII Redacted", count: counts.pii_redacted },
  ];

  return (
    <AppShell
      user={user}
      openAlertsCount={openAlertsCount}
      onDataReset={fetchRows}
    >
      {toast && (
        <div className="fixed bottom-5 right-5 z-50 flex items-center gap-2 rounded-xl border border-slate-800 bg-slate-900 px-4 py-2.5 text-xs font-medium text-white shadow-lg">
          <CheckCircle2 className="h-4 w-4 text-emerald-400" />
          {toast}
        </div>
      )}

      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
          Sanitized Transaction Ledger
        </h1>
        <p className="mt-0.5 text-sm text-slate-500">
          Audit how raw descriptors were redacted, normalized into canonical brands, paired against 14-day refunds, and SHA-256 hashed.
        </p>
      </div>

      <div className="mt-6 space-y-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {tabs.map((t) => (
            <button
              key={t.key}
              type="button"
              onClick={() => setFilter(t.key)}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors",
                filter === t.key
                  ? "bg-slate-900 text-white"
                  : "border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 hover:text-slate-900"
              )}
            >
              {t.label}
              <span
                className={cn(
                  "rounded-full px-1.5 py-0.5 font-mono text-[10px] tabular-nums",
                  filter === t.key
                    ? "bg-white/20 text-white"
                    : "bg-slate-100 text-slate-500"
                )}
              >
                {t.count}
              </span>
            </button>
          ))}
        </div>

        <div className="relative max-w-md">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search raw descriptor or normalized brand..."
            className="w-full rounded-lg border border-slate-200 bg-white py-2 pl-8 pr-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none"
          />
        </div>
      </div>

      <div className="mt-4 overflow-hidden rounded-2xl border border-slate-200/90 bg-white">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200/80 bg-slate-50/70 text-[11px] font-medium text-slate-500">
              <tr>
                <th className="py-3 pl-4 pr-3">Date</th>
                <th className="px-3 py-3">Sanitized Raw Descriptor</th>
                <th className="px-3 py-3">Normalized Brand</th>
                <th className="px-3 py-3">Classification</th>
                <th className="px-3 py-3">SHA-256 Hash</th>
                <th className="py-3 pl-3 pr-4 text-right">Amount</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                Array.from({ length: 6 }).map((_, i) => (
                  <tr key={i}>
                    <td colSpan={6} className="px-4 py-3.5">
                      <div className="h-4 w-full animate-pulse rounded bg-slate-100" />
                    </td>
                  </tr>
                ))
              ) : rows.length === 0 ? (
                <tr>
                  <td
                    colSpan={6}
                    className="px-4 py-12 text-center text-xs text-slate-500"
                  >
                    No transactions match this filter.
                  </td>
                </tr>
              ) : (
                rows.map((tx) => {
                  const amt = Number.parseFloat(tx.amount);
                  return (
                    <tr
                      key={tx.id}
                      className={cn(
                        "hover:bg-slate-50/70",
                        tx.isRefundNetted && "bg-slate-50/40"
                      )}
                    >
                      <td className="whitespace-nowrap py-2.5 pl-4 pr-3 font-mono text-[11px] text-slate-500">
                        {formatDateShort(tx.txDate)}
                      </td>
                      <td className="max-w-[260px] px-3 py-2.5">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate font-mono text-[11px] text-slate-700">
                            {tx.rawDescription}
                          </span>
                          {tx.piiRedacted && (
                            <span
                              className="inline-flex shrink-0 items-center gap-0.5 rounded bg-emerald-50 px-1 py-0.5 text-[9.5px] font-medium text-emerald-700 ring-1 ring-inset ring-emerald-200"
                              title="Sensitive PII stripped before storage"
                            >
                              <ShieldAlert className="h-2.5 w-2.5" />
                              PII
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5">
                        <div className="flex items-center gap-2">
                          <BrandAvatar name={tx.canonicalName} size="sm" />
                          <span className="font-medium text-slate-900">
                            {tx.canonicalName}
                          </span>
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5">
                        {tx.isRefundNetted ? (
                          <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-600">
                            Netted Refund
                          </span>
                        ) : tx.subscriptionId ? (
                          <span className="rounded-full bg-indigo-50 px-2 py-0.5 text-[10px] font-medium text-indigo-700 ring-1 ring-inset ring-indigo-200">
                            Recurring
                          </span>
                        ) : (
                          <div className="flex items-center gap-2">
                            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-500">
                              Non-Sub
                            </span>
                            {amt > 0 && (
                              <button
                                type="button"
                                disabled={promotingId === tx.id}
                                onClick={() => handlePromote(tx)}
                                className="inline-flex items-center gap-0.5 text-[10.5px] font-medium text-indigo-600 hover:underline disabled:opacity-50"
                              >
                                <PlusCircle className="h-3 w-3" />
                                Track
                              </button>
                            )}
                          </div>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 font-mono text-[10px] text-slate-400">
                        {tx.txHash.slice(0, 10)}…
                      </td>
                      <td
                        className={cn(
                          "whitespace-nowrap py-2.5 pl-3 pr-4 text-right font-mono font-medium tabular-nums",
                          tx.isRefundNetted
                            ? "text-slate-400 line-through"
                            : amt < 0
                              ? "text-emerald-700"
                              : "text-slate-900"
                        )}
                      >
                        {formatCurrency(amt)}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </AppShell>
  );
}
