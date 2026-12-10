"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  Check,
  Copy,
  ExternalLink,
  Loader2,
  Mail,
  Sparkles,
  X,
  XCircle,
} from "lucide-react";
import { BrandAvatar } from "./BrandAvatar";
import { cn, formatCurrency, formatDateShort } from "@/lib/utils";

export interface DraftModalTarget {
  subscriptionId: string;
  canonicalName: string;
  category: string;
  currentAmount: string;
  lastChargeDate: string;
  supportEmail: string | null;
  status: string;
  anomalyId?: string | null;
  anomalyType?: "price_hike" | "overlap" | "usage_spike" | "potential_annual";
  anomalyTitle?: string;
  existingSubject?: string | null;
  existingBody?: string | null;
}

interface DraftEmailModalProps {
  target: DraftModalTarget;
  isStatelessDemo: boolean;
  onClose: () => void;
  onDraftSaved?: (anomalyId: string | null, subject: string, body: string) => void;
  onMarkCancelled?: (subscriptionId: string, canonicalName: string) => Promise<void> | void;
}

function defaultActionForAnomaly(
  type?: DraftModalTarget["anomalyType"]
): "cancel" | "refund" | "downgrade" {
  if (type === "price_hike") return "refund";
  if (type === "usage_spike") return "downgrade";
  return "cancel";
}

export function DraftEmailModal({
  target,
  isStatelessDemo,
  onClose,
  onDraftSaved,
  onMarkCancelled,
}: DraftEmailModalProps) {
  const hasSavedDraft = Boolean(target.existingBody);
  const [actionType, setActionType] = useState<"cancel" | "refund" | "downgrade">(
    defaultActionForAnomaly(target.anomalyType)
  );
  const [tone, setTone] = useState<"polite" | "firm" | "concise">("polite");
  const [recipient, setRecipient] = useState(
    target.supportEmail ??
      `support@${target.canonicalName.toLowerCase().replace(/[^a-z0-9]/g, "") || "merchant"}.com`
  );
  const [subject, setSubject] = useState(target.existingSubject ?? "");
  const [body, setBody] = useState(target.existingBody ?? "");
  const [engineMode, setEngineMode] = useState<string | null>(
    hasSavedDraft ? "saved-in-db" : null
  );
  const [loading, setLoading] = useState(!hasSavedDraft);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [cancelling, setCancelling] = useState(false);

  // Auto-generate draft on initial mount if none was already saved to anomalies.drafted_email
  useEffect(() => {
    if (hasSavedDraft) return;
    let cancelled = false;
    const endpoint = isStatelessDemo ? "/api/draft-email?demo=true" : "/api/draft-email";
    const initialAction = defaultActionForAnomaly(target.anomalyType);

    fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        subscription_id: target.subscriptionId,
        anomaly_id: target.anomalyId ?? undefined,
        anomaly_type: target.anomalyType,
        action_type: initialAction,
        tone: "polite",
      }),
    })
      .then(async (res) => {
        const json = (await res.json()) as {
          recipient_email?: string;
          subject?: string;
          body?: string;
          anomaly_id?: string | null;
          engine_mode?: string;
          error?: string;
        };
        if (cancelled) return;
        if (!res.ok || !json.body) {
          setError(json.error ?? "Failed to draft email.");
          return;
        }
        setRecipient(json.recipient_email ?? "");
        setSubject(json.subject ?? "");
        setBody(json.body);
        setEngineMode(json.engine_mode ?? null);
        if (onDraftSaved && json.subject && json.body) {
          onDraftSaved(json.anomaly_id ?? target.anomalyId ?? null, json.subject, json.body);
        }
      })
      .catch(() => {
        if (!cancelled) setError("Network error while generating email draft.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
    // Run only once per modal mount (parent passes a unique key per target)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function regenerate(
    nextAction: "cancel" | "refund" | "downgrade",
    nextTone: "polite" | "firm" | "concise"
  ) {
    setError(null);
    setLoading(true);
    try {
      const endpoint = isStatelessDemo ? "/api/draft-email?demo=true" : "/api/draft-email";
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          subscription_id: target.subscriptionId,
          anomaly_id: target.anomalyId ?? undefined,
          anomaly_type: target.anomalyType,
          action_type: nextAction,
          tone: nextTone,
        }),
      });
      const json = (await res.json()) as {
        recipient_email?: string;
        subject?: string;
        body?: string;
        anomaly_id?: string | null;
        engine_mode?: string;
        error?: string;
      };
      if (!res.ok || !json.body) {
        setError(json.error ?? "Could not regenerate email draft.");
        return;
      }
      setRecipient(json.recipient_email ?? recipient);
      setSubject(json.subject ?? "");
      setBody(json.body);
      setEngineMode(json.engine_mode ?? null);
      if (onDraftSaved && json.subject && json.body) {
        onDraftSaved(json.anomaly_id ?? target.anomalyId ?? null, json.subject, json.body);
      }
    } catch {
      setError("Network error while generating draft.");
    } finally {
      setLoading(false);
    }
  }

  async function handleCopy() {
    if (!subject && !body) return;
    await navigator.clipboard.writeText(`Subject: ${subject}\n\n${body}`);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  async function handleCancelSub() {
    if (!onMarkCancelled) return;
    setCancelling(true);
    try {
      await onMarkCancelled(target.subscriptionId, target.canonicalName);
      onClose();
    } finally {
      setCancelling(false);
    }
  }

  const mailtoHref = `mailto:${encodeURIComponent(recipient)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div
        className="fixed inset-0 bg-slate-900/40 backdrop-blur-[1px]"
        onClick={onClose}
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Draft email for ${target.canonicalName}`}
        className="relative z-10 flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-slate-100 px-6 py-4">
          <div className="flex items-center gap-3">
            <BrandAvatar name={target.canonicalName} size="lg" />
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base font-semibold text-slate-900">
                  Draft Email · {target.canonicalName}
                </h2>
                {target.anomalyTitle && (
                  <span className="rounded-full bg-rose-50 px-2 py-0.5 text-[10.5px] font-medium text-rose-700 ring-1 ring-inset ring-rose-200">
                    {target.anomalyTitle}
                  </span>
                )}
              </div>
              <p className="mt-0.5 text-xs text-slate-500">
                Last charge{" "}
                <span className="font-mono font-medium text-slate-800">
                  {formatCurrency(target.currentAmount)}
                </span>{" "}
                on {formatDateShort(target.lastChargeDate)} · {target.category}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            aria-label="Close modal"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="overflow-y-auto px-6 py-4">
          {/* Controls */}
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-xs font-medium">
                {(
                  [
                    ["cancel", "Cancellation"],
                    ["refund", "Refund"],
                    ["downgrade", "Downgrade"],
                  ] as const
                ).map(([val, label]) => (
                  <button
                    key={val}
                    type="button"
                    disabled={loading}
                    onClick={() => {
                      setActionType(val);
                      void regenerate(val, tone);
                    }}
                    className={cn(
                      "rounded-md px-2.5 py-1 transition-colors disabled:opacity-50",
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
                disabled={loading}
                onChange={(e) => {
                  const next = e.target.value as "polite" | "firm" | "concise";
                  setTone(next);
                  void regenerate(actionType, next);
                }}
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 focus:border-indigo-500 focus:outline-none disabled:opacity-50"
              >
                <option value="polite">Tone: Polite</option>
                <option value="firm">Tone: Firm</option>
                <option value="concise">Tone: Concise</option>
              </select>
            </div>

            <button
              type="button"
              disabled={loading}
              onClick={() => void regenerate(actionType, tone)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-medium text-indigo-700 hover:bg-indigo-100 disabled:opacity-50"
            >
              {loading ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Sparkles className="h-3.5 w-3.5" />
              )}
              Regenerate
            </button>
          </div>

          {error && (
            <div className="mt-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700">
              {error}
            </div>
          )}

          {loading ? (
            <div className="mt-5 flex flex-col items-center justify-center rounded-xl border border-slate-200 bg-slate-50/60 py-14 text-center">
              <Loader2 className="h-6 w-6 animate-spin text-indigo-600" />
              <p className="mt-2.5 text-xs font-medium text-slate-700">
                Drafting tailored {actionType} email via /api/draft-email...
              </p>
            </div>
          ) : (
            <div className="mt-4 space-y-3">
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div className="min-w-[240px] flex-1">
                  <label className="block text-[11px] font-medium text-slate-500">
                    To (Support Email)
                  </label>
                  <input
                    type="email"
                    value={recipient}
                    onChange={(e) => setRecipient(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-1.5 font-mono text-xs text-slate-900 focus:border-indigo-500 focus:bg-white focus:outline-none"
                  />
                </div>
                {engineMode && (
                  <span className="rounded-md bg-slate-100 px-2 py-1 font-mono text-[10px] text-slate-500">
                    {engineMode === "saved-in-db"
                      ? "Saved in anomalies.drafted_email"
                      : isStatelessDemo
                        ? `Preview · ${engineMode}`
                        : `Saved · ${engineMode}`}
                  </span>
                )}
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-500">
                  Subject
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
                  Body (editable)
                </label>
                <textarea
                  rows={8}
                  value={body}
                  onChange={(e) => setBody(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-slate-200 bg-white p-3 text-xs leading-relaxed text-slate-800 focus:border-indigo-500 focus:outline-none"
                />
              </div>
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 bg-slate-50/80 px-6 py-3.5">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={loading || !body}
              onClick={() => void handleCopy()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-slate-800 disabled:opacity-50"
            >
              {copied ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-400" />
                  Copied!
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" />
                  Copy Email
                </>
              )}
            </button>

            <a
              href={mailtoHref}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-800 transition-colors hover:bg-slate-50",
                (loading || !body) && "pointer-events-none opacity-50"
              )}
            >
              <Mail className="h-3.5 w-3.5 text-indigo-600" />
              Open in Mail (mailto:)
            </a>

            {onMarkCancelled && target.status !== "cancelled" && (
              <button
                type="button"
                disabled={cancelling}
                onClick={() => void handleCancelSub()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-800 hover:bg-emerald-100 disabled:opacity-50"
              >
                <XCircle className="h-3.5 w-3.5" />
                {cancelling ? "Saving..." : "Mark Cancelled"}
              </button>
            )}
          </div>

          {!isStatelessDemo && (
            <Link
              href={`/action-center?sub=${target.subscriptionId}`}
              className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-indigo-600"
            >
              Action Center
              <ExternalLink className="h-3 w-3" />
            </Link>
          )}
        </div>
      </div>
    </div>
  );
}
