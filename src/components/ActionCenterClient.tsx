"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import {
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Loader2,
  Mail,
  RotateCcw,
  Sparkles,
  XCircle,
} from "lucide-react";
import { AppShell } from "./AppShell";
import { BrandAvatar } from "./BrandAvatar";
import { cn, formatCurrency, formatDateShort } from "@/lib/utils";
import type { SafeUser } from "@/lib/auth";
import type { ActionDraft } from "@/db/schema";
import type { EnrichedSubscription } from "./SubscriptionsClient";

interface ActionCenterClientProps {
  user: SafeUser;
}

type EnrichedDraft = ActionDraft & {
  canonicalName: string;
  category: string;
};

export function ActionCenterClient({ user }: ActionCenterClientProps) {
  const searchParams = useSearchParams();
  const initialSubParam = searchParams.get("sub");

  const [subs, setSubs] = useState<EnrichedSubscription[]>([]);
  const [drafts, setDrafts] = useState<EnrichedDraft[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedSubId, setSelectedSubId] = useState<string | null>(initialSubParam);

  const [actionType, setActionType] = useState<"cancel" | "refund" | "downgrade">(
    "cancel"
  );
  const [tone, setTone] = useState<"polite" | "firm" | "concise">("polite");
  const [generating, setGenerating] = useState(false);

  const [recipient, setRecipient] = useState("");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [activeEngine, setActiveEngine] = useState<string | null>(null);

  const [copied, setCopied] = useState(false);
  const [updatingStatus, setUpdatingStatus] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((p) => (p === msg ? null : p)), 3200);
  };

  const hydrateComposerForSub = useCallback(
    (sub: EnrichedSubscription | null, draftList: EnrichedDraft[]) => {
      if (!sub) {
        setRecipient("");
        setSubject("");
        setBody("");
        setActiveEngine(null);
        return;
      }
      const existing = draftList.find((d) => d.subscriptionId === sub.id);
      if (existing) {
        setRecipient(existing.recipientEmail);
        setSubject(existing.subject);
        setBody(existing.body);
        setActiveEngine(existing.engineMode);
      } else {
        setRecipient(sub.supportEmail ?? "");
        setSubject("");
        setBody("");
        setActiveEngine(null);
      }
    },
    []
  );

  const loadAll = useCallback(
    async (preferredId?: string | null) => {
      try {
        const [sRes, dRes] = await Promise.all([
          fetch("/api/subscriptions", { cache: "no-store" }),
          fetch("/api/actions/draft", { cache: "no-store" }),
        ]);
        const nextSubs = sRes.ok
          ? ((await sRes.json()) as { subscriptions: EnrichedSubscription[] }).subscriptions
          : [];
        const nextDrafts = dRes.ok
          ? ((await dRes.json()) as { drafts: EnrichedDraft[] }).drafts
          : [];

        setSubs(nextSubs);
        setDrafts(nextDrafts);

        const targetId =
          preferredId && nextSubs.some((s) => s.id === preferredId)
            ? preferredId
            : (nextSubs.find((s) => s.anomalies.length > 0 && s.status !== "cancelled")
                ?.id ??
              nextSubs.find((s) => s.status === "active")?.id ??
              nextSubs[0]?.id ??
              null);

        setSelectedSubId(targetId);
        const targetSub = nextSubs.find((s) => s.id === targetId) ?? null;
        hydrateComposerForSub(targetSub, nextDrafts);
      } finally {
        setLoading(false);
      }
    },
    [hydrateComposerForSub]
  );

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      fetch("/api/subscriptions", { cache: "no-store" }),
      fetch("/api/actions/draft", { cache: "no-store" }),
    ])
      .then(async ([sRes, dRes]) => {
        if (cancelled) return;
        const nextSubs = sRes.ok
          ? ((await sRes.json()) as { subscriptions: EnrichedSubscription[] }).subscriptions
          : [];
        const nextDrafts = dRes.ok
          ? ((await dRes.json()) as { drafts: EnrichedDraft[] }).drafts
          : [];
        if (cancelled) return;
        setSubs(nextSubs);
        setDrafts(nextDrafts);
        const targetId =
          initialSubParam && nextSubs.some((s) => s.id === initialSubParam)
            ? initialSubParam
            : (nextSubs.find((s) => s.anomalies.length > 0 && s.status !== "cancelled")
                ?.id ??
              nextSubs.find((s) => s.status === "active")?.id ??
              nextSubs[0]?.id ??
              null);
        setSelectedSubId(targetId);
        const targetSub = nextSubs.find((s) => s.id === targetId) ?? null;
        hydrateComposerForSub(targetSub, nextDrafts);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [initialSubParam, hydrateComposerForSub]);

  const selectedSub = useMemo(
    () => subs.find((s) => s.id === selectedSubId) ?? null,
    [subs, selectedSubId]
  );

  function handleSelectSub(sub: EnrichedSubscription) {
    setSelectedSubId(sub.id);
    hydrateComposerForSub(sub, drafts);
  }

  async function handleGenerateDraft() {
    if (!selectedSub) return;
    setGenerating(true);
    try {
      const primaryAnomaly = selectedSub.anomalies[0];
      const res = await fetch("/api/draft-email", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          subscription_id: selectedSub.id,
          anomaly_id: primaryAnomaly?.id,
          anomaly_type: primaryAnomaly?.type,
          action_type: actionType,
          tone,
        }),
      });
      if (res.ok) {
        const json = (await res.json()) as {
          draft?: EnrichedDraft;
          recipient_email: string;
          subject: string;
          body: string;
          engine_mode: string;
        };
        setRecipient(json.draft?.recipientEmail ?? json.recipient_email);
        setSubject(json.draft?.subject ?? json.subject);
        setBody(json.draft?.body ?? json.body);
        setActiveEngine(json.draft?.engineMode ?? json.engine_mode);
        if (json.draft) {
          setDrafts((prev) => [json.draft!, ...prev]);
        }
        showToast(`Drafted ${actionType} email for ${selectedSub.canonicalName}.`);
      }
    } finally {
      setGenerating(false);
    }
  }

  async function handleCopy() {
    if (!subject && !body) return;
    const text = `Subject: ${subject}\n\n${body}`;
    await navigator.clipboard.writeText(text);
    setCopied(true);
    showToast("Email draft copied to clipboard.");
    setTimeout(() => setCopied(false), 2000);
  }

  async function handleToggleCancelled() {
    if (!selectedSub) return;
    setUpdatingStatus(true);
    const nextStatus = selectedSub.status === "cancelled" ? "active" : "cancelled";
    try {
      const res = await fetch(`/api/subscriptions/${selectedSub.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: nextStatus }),
      });
      if (res.ok) {
        await loadAll(selectedSub.id);
        showToast(
          nextStatus === "cancelled"
            ? `Marked ${selectedSub.canonicalName} as cancelled — savings updated!`
            : `Reactivated ${selectedSub.canonicalName}.`
        );
      }
    } finally {
      setUpdatingStatus(false);
    }
  }

  const flaggedSubs = useMemo(
    () => subs.filter((s) => s.anomalies.length > 0 && s.status !== "cancelled"),
    [subs]
  );
  const otherSubs = useMemo(
    () => subs.filter((s) => !(s.anomalies.length > 0 && s.status !== "cancelled")),
    [subs]
  );

  const potentialMonthly = useMemo(
    () =>
      flaggedSubs.reduce(
        (sum, s) =>
          sum +
          s.anomalies.reduce(
            (aSum, a) => aSum + (Number.parseFloat(a.monthlySavingsImpact) || 0),
            0
          ),
        0
      ),
    [flaggedSubs]
  );

  const realizedMonthly = useMemo(
    () =>
      subs
        .filter((s) => s.status === "cancelled")
        .reduce((sum, s) => sum + (Number.parseFloat(s.monthlyNormalizedAmount) || 0), 0),
    [subs]
  );

  const openAlertsCount = useMemo(
    () => subs.reduce((sum, s) => sum + s.anomalies.length, 0),
    [subs]
  );

  const mailtoHref = `mailto:${encodeURIComponent(recipient)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;

  return (
    <AppShell
      user={user}
      openAlertsCount={openAlertsCount}
      onDataReset={() => void loadAll(null)}
    >
      {toast && (
        <div className="fixed bottom-5 right-5 z-50 flex items-center gap-2 rounded-xl border border-slate-800 bg-slate-900 px-4 py-2.5 text-xs font-medium text-white shadow-lg">
          <CheckCircle2 className="h-4 w-4 text-emerald-400" />
          {toast}
        </div>
      )}

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            AI Action Center
          </h1>
          <p className="mt-0.5 text-sm text-slate-500">
            Generate tailored cancellation, refund, or downgrade emails in one click and track realized savings.
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <div className="rounded-xl border border-amber-200 bg-amber-50/70 px-3 py-1.5 text-xs">
            <span className="text-amber-800">Potential: </span>
            <span className="font-mono font-semibold tabular-nums text-amber-900">
              {formatCurrency(potentialMonthly)}/mo
            </span>
          </div>
          <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 px-3 py-1.5 text-xs">
            <span className="text-emerald-800">Saved: </span>
            <span className="font-mono font-semibold tabular-nums text-emerald-900">
              {formatCurrency(realizedMonthly)}/mo
            </span>
          </div>
        </div>
      </div>

      {loading && subs.length === 0 ? (
        <div className="mt-6 h-80 animate-pulse rounded-2xl bg-slate-200/60" />
      ) : subs.length === 0 ? (
        <div className="mt-6 rounded-2xl border border-dashed border-slate-300 bg-white p-12 text-center text-sm text-slate-500">
          No subscriptions yet. Upload a statement or add a subscription to draft cancellation emails.
        </div>
      ) : (
        <div className="mt-6 grid grid-cols-1 gap-5 lg:grid-cols-12">
          {/* Left Queue */}
          <div className="space-y-4 lg:col-span-4">
            <div className="rounded-2xl border border-slate-200/90 bg-white p-3">
              <p className="px-2 pb-2 text-[11px] font-semibold uppercase tracking-wider text-rose-600">
                Flagged Subscriptions ({flaggedSubs.length})
              </p>
              {flaggedSubs.length === 0 ? (
                <p className="px-2 py-3 text-xs text-slate-400">
                  No flagged alerts remaining.
                </p>
              ) : (
                <div className="space-y-1">
                  {flaggedSubs.map((sub) => {
                    const active = sub.id === selectedSubId;
                    const primaryAnomaly = sub.anomalies[0];
                    return (
                      <button
                        key={sub.id}
                        type="button"
                        onClick={() => handleSelectSub(sub)}
                        className={cn(
                          "flex w-full items-start justify-between gap-2 rounded-xl px-2.5 py-2.5 text-left transition-colors",
                          active
                            ? "bg-slate-900 text-white"
                            : "hover:bg-slate-50"
                        )}
                      >
                        <div className="flex min-w-0 items-center gap-2.5">
                          <BrandAvatar name={sub.canonicalName} size="sm" />
                          <div className="min-w-0">
                            <p
                              className={cn(
                                "truncate text-xs font-semibold",
                                active ? "text-white" : "text-slate-900"
                              )}
                            >
                              {sub.canonicalName}
                            </p>
                            <p
                              className={cn(
                                "truncate text-[10.5px]",
                                active ? "text-slate-300" : "text-rose-600"
                              )}
                            >
                              {primaryAnomaly?.title}
                            </p>
                          </div>
                        </div>
                        <span
                          className={cn(
                            "shrink-0 font-mono text-[11px] font-semibold tabular-nums",
                            active ? "text-emerald-300" : "text-slate-800"
                          )}
                        >
                          {formatCurrency(sub.monthlyNormalizedAmount)}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {otherSubs.length > 0 && (
              <div className="rounded-2xl border border-slate-200/90 bg-white p-3">
                <p className="px-2 pb-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Other Subscriptions ({otherSubs.length})
                </p>
                <div className="max-h-[260px] space-y-1 overflow-y-auto pr-1">
                  {otherSubs.map((sub) => {
                    const active = sub.id === selectedSubId;
                    return (
                      <button
                        key={sub.id}
                        type="button"
                        onClick={() => handleSelectSub(sub)}
                        className={cn(
                          "flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left transition-colors",
                          active ? "bg-slate-900 text-white" : "hover:bg-slate-50"
                        )}
                      >
                        <div className="flex min-w-0 items-center gap-2">
                          <BrandAvatar name={sub.canonicalName} size="sm" />
                          <span
                            className={cn(
                              "truncate text-xs font-medium",
                              active
                                ? "text-white"
                                : sub.status === "cancelled"
                                  ? "text-slate-400 line-through"
                                  : "text-slate-700"
                            )}
                          >
                            {sub.canonicalName}
                          </span>
                        </div>
                        <span
                          className={cn(
                            "shrink-0 font-mono text-[11px] tabular-nums",
                            active ? "text-slate-300" : "text-slate-500"
                          )}
                        >
                          {formatCurrency(sub.monthlyNormalizedAmount)}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* Right Drafting Workbench */}
          <div className="space-y-4 lg:col-span-8">
            {selectedSub && (
              <div className="rounded-2xl border border-slate-200/90 bg-white p-6">
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-4">
                  <div className="flex items-center gap-3">
                    <BrandAvatar name={selectedSub.canonicalName} size="lg" />
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="text-base font-semibold text-slate-900">
                          {selectedSub.canonicalName}
                        </h2>
                        {selectedSub.status === "cancelled" && (
                          <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10.5px] font-semibold text-emerald-700 ring-1 ring-inset ring-emerald-200">
                            Cancelled · Saved {formatCurrency(selectedSub.monthlyNormalizedAmount)}/mo
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 text-xs text-slate-500">
                        Last charged{" "}
                        <span className="font-mono font-medium text-slate-800">
                          {formatCurrency(selectedSub.currentAmount)}
                        </span>{" "}
                        on {formatDateShort(selectedSub.lastChargeDate)} ·{" "}
                        {selectedSub.category}
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    disabled={updatingStatus}
                    onClick={handleToggleCancelled}
                    className={cn(
                      "inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors disabled:opacity-50",
                      selectedSub.status === "cancelled"
                        ? "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                        : "border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100"
                    )}
                  >
                    {selectedSub.status === "cancelled" ? (
                      <>
                        <RotateCcw className="h-3.5 w-3.5" />
                        Reactivate
                      </>
                    ) : (
                      <>
                        <XCircle className="h-3.5 w-3.5" />
                        Mark as Cancelled
                      </>
                    )}
                  </button>
                </div>

                {/* Controls */}
                <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-xs font-medium">
                      {(
                        [
                          ["cancel", "Cancellation"],
                          ["refund", "Refund Request"],
                          ["downgrade", "Negotiate / Downgrade"],
                        ] as const
                      ).map(([val, label]) => (
                        <button
                          key={val}
                          type="button"
                          onClick={() => setActionType(val)}
                          className={cn(
                            "rounded-md px-2.5 py-1.5 transition-colors",
                            actionType === val
                              ? "bg-white text-slate-900 shadow-2xs"
                              : "text-slate-500 hover:text-slate-800"
                          )}
                        >
                          {label}
                        </button>
                      ))}
                    </div>

                    <select
                      value={tone}
                      onChange={(e) =>
                        setTone(e.target.value as "polite" | "firm" | "concise")
                      }
                      className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 focus:border-indigo-500 focus:outline-none"
                    >
                      <option value="polite">Tone: Polite</option>
                      <option value="firm">Tone: Firm</option>
                      <option value="concise">Tone: Concise</option>
                    </select>
                  </div>

                  <button
                    type="button"
                    onClick={handleGenerateDraft}
                    disabled={generating}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-2 text-xs font-medium text-white shadow-xs transition-colors hover:bg-indigo-700 disabled:opacity-60"
                  >
                    {generating ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Sparkles className="h-3.5 w-3.5" />
                    )}
                    {body ? "Regenerate Draft" : "Generate Email Draft"}
                  </button>
                </div>

                {/* Email Composer Fields */}
                {body ? (
                  <div className="mt-5 space-y-3">
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div>
                        <label className="block text-[11px] font-medium text-slate-500">
                          To (Vendor Support)
                        </label>
                        <input
                          type="email"
                          value={recipient}
                          onChange={(e) => setRecipient(e.target.value)}
                          className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50/60 px-3 py-2 font-mono text-xs text-slate-900 focus:border-indigo-500 focus:bg-white focus:outline-none"
                        />
                      </div>
                      <div className="flex items-end justify-end">
                        {activeEngine && (
                          <span className="rounded-md bg-slate-100 px-2 py-1 font-mono text-[10.5px] text-slate-500">
                            Drafted by {activeEngine}
                          </span>
                        )}
                      </div>
                    </div>

                    <div>
                      <label className="block text-[11px] font-medium text-slate-500">
                        Subject Line
                      </label>
                      <input
                        type="text"
                        value={subject}
                        onChange={(e) => setSubject(e.target.value)}
                        className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-900 focus:border-indigo-500 focus:outline-none"
                      />
                    </div>

                    <div>
                      <label className="block text-[11px] font-medium text-slate-500">
                        Email Body (editable)
                      </label>
                      <textarea
                        rows={9}
                        value={body}
                        onChange={(e) => setBody(e.target.value)}
                        className="mt-1 w-full rounded-xl border border-slate-200 bg-white p-3.5 text-xs leading-relaxed text-slate-800 focus:border-indigo-500 focus:outline-none"
                      />
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={handleCopy}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-medium text-white hover:bg-slate-800"
                        >
                          {copied ? (
                            <>
                              <Check className="h-3.5 w-3.5 text-emerald-400" />
                              Copied!
                            </>
                          ) : (
                            <>
                              <Copy className="h-3.5 w-3.5" />
                              Copy to Clipboard
                            </>
                          )}
                        </button>
                        <a
                          href={mailtoHref}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50"
                        >
                          <ExternalLink className="h-3.5 w-3.5 text-indigo-600" />
                          Open in Mail App
                        </a>
                      </div>
                      <span className="font-mono text-[10.5px] text-slate-400">
                        {body.trim().split(/\s+/).length} words
                      </span>
                    </div>
                  </div>
                ) : (
                  <div className="mt-6 flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-200 bg-slate-50/50 py-12 text-center">
                    <Mail className="h-6 w-6 text-indigo-500" />
                    <p className="mt-2.5 text-sm font-medium text-slate-900">
                      Ready to draft a {actionType} email for{" "}
                      {selectedSub.canonicalName}
                    </p>
                    <p className="mt-1 max-w-sm text-xs text-slate-500">
                      Pre-fills your last charge ({formatCurrency(selectedSub.currentAmount)} on{" "}
                      {formatDateShort(selectedSub.lastChargeDate)}) and any detected price hike or overlap context.
                    </p>
                    <button
                      type="button"
                      onClick={handleGenerateDraft}
                      disabled={generating}
                      className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-60"
                    >
                      {generating ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Sparkles className="h-3.5 w-3.5 text-emerald-400" />
                      )}
                      Generate Ready-to-Send Email
                    </button>
                  </div>
                )}

                <div className="mt-4 rounded-xl border border-indigo-100 bg-indigo-50/60 p-3.5 text-xs text-slate-700">
                  <p className="font-semibold text-indigo-950">
                    RBI e-Mandate &amp; UPI AutoPay Revocation Steps
                  </p>
                  <ul className="mt-1.5 list-disc space-y-1 pl-4 text-[11.5px] text-slate-600">
                    <li>
                      <strong>UPI AutoPay:</strong> Open PhonePe, Google Pay, or Paytm &rarr; <em>Autopay / Mandates</em> &rarr; select {selectedSub.canonicalName} &rarr; tap <strong>Revoke / Pause Mandate</strong>.
                    </li>
                    <li>
                      <strong>Credit / Debit Card (RBI e-Mandate):</strong> Log in to your issuing bank&apos;s e-Mandate portal (e.g. HDFC BillDesk / ICICI / SBI SI Hub) and cancel the standing instruction to block future debits.
                    </li>
                  </ul>
                </div>
              </div>
            )}

            {/* Saved Drafts History */}
            {drafts.length > 0 && (
              <div className="rounded-2xl border border-slate-200/90 bg-white p-5">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                  Recent Saved Drafts ({drafts.length})
                </h3>
                <div className="mt-3 divide-y divide-slate-100">
                  {drafts.slice(0, 6).map((d) => (
                    <button
                      key={d.id}
                      type="button"
                      onClick={() => {
                        setSelectedSubId(d.subscriptionId);
                        setRecipient(d.recipientEmail);
                        setSubject(d.subject);
                        setBody(d.body);
                        setActiveEngine(d.engineMode);
                      }}
                      className="flex w-full items-center justify-between gap-3 py-2.5 text-left text-xs transition-colors hover:bg-slate-50"
                    >
                      <div className="min-w-0">
                        <p className="truncate font-medium text-slate-900">
                          {d.canonicalName}{" "}
                          <span className="ml-1 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium capitalize text-slate-600">
                            {d.actionType} · {d.tone}
                          </span>
                        </p>
                        <p className="truncate text-[11px] text-slate-500">
                          {d.subject}
                        </p>
                      </div>
                      <span className="shrink-0 font-mono text-[10.5px] text-indigo-600">
                        Load
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </AppShell>
  );
}
