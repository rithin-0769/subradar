"use client";

import { useState, type FormEvent } from "react";
import { X } from "lucide-react";
import { SUBSCRIPTION_CATEGORIES } from "@/lib/utils";

export interface EditableSubscription {
  id?: string;
  canonicalName: string;
  category: string;
  billingCycle: "monthly" | "quarterly" | "annual" | "variable";
  isVariableUtility: boolean;
  currentAmount: string | number;
  previousAmount?: string | number | null;
  lastChargeDate: string;
  supportEmail?: string | null;
  notes?: string | null;
}

interface SubscriptionModalProps {
  open: boolean;
  initial?: EditableSubscription | null;
  onClose: () => void;
  onSaved: () => void;
}

export function SubscriptionModal({
  open,
  initial,
  onClose,
  onSaved,
}: SubscriptionModalProps) {
  const isEditing = Boolean(initial?.id);
  const todayIso = new Date().toISOString().slice(0, 10);

  const [canonicalName, setCanonicalName] = useState(initial?.canonicalName ?? "");
  const [category, setCategory] = useState(
    initial?.category ?? "Productivity & SaaS"
  );
  const [billingCycle, setBillingCycle] = useState<
    "monthly" | "quarterly" | "annual" | "variable"
  >(initial?.billingCycle ?? "monthly");
  const [isVariableUtility, setIsVariableUtility] = useState(
    Boolean(initial?.isVariableUtility || initial?.billingCycle === "variable")
  );
  const [currentAmount, setCurrentAmount] = useState(
    initial?.currentAmount !== undefined ? String(initial.currentAmount) : ""
  );
  const [previousAmount, setPreviousAmount] = useState(
    initial?.previousAmount != null ? String(initial.previousAmount) : ""
  );
  const [lastChargeDate, setLastChargeDate] = useState(
    initial?.lastChargeDate?.slice(0, 10) ?? todayIso
  );
  const [supportEmail, setSupportEmail] = useState(initial?.supportEmail ?? "");
  const [notes, setNotes] = useState(initial?.notes ?? "");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);

    try {
      const payload = {
        canonicalName: canonicalName.trim(),
        category,
        billingCycle: isVariableUtility ? "variable" : billingCycle,
        isVariableUtility,
        currentAmount: Number.parseFloat(currentAmount),
        previousAmount: previousAmount.trim()
          ? Number.parseFloat(previousAmount)
          : null,
        lastChargeDate,
        supportEmail: supportEmail.trim(),
        notes: notes.trim() || undefined,
      };

      const url = isEditing
        ? `/api/subscriptions/${initial!.id}`
        : "/api/subscriptions";
      const method = isEditing ? "PATCH" : "POST";

      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = (await res.json()) as { error?: string };

      if (!res.ok) {
        setError(json.error ?? "Could not save subscription.");
        return;
      }

      onSaved();
      onClose();
    } catch {
      setError("Network error while saving subscription.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div
        className="fixed inset-0 bg-slate-900/40 backdrop-blur-[1px]"
        onClick={onClose}
      />
      <div className="relative z-10 w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-6 shadow-xl">
        <div className="flex items-start justify-between">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              {isEditing ? "Edit Subscription" : "Add Subscription Manually"}
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              {isEditing
                ? "Update classification, pricing, or variable-bill threshold."
                : "Track cash, UPI, or recurring payments not present in your CSV/PDF."}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
            aria-label="Close modal"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          {error && (
            <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700">
              {error}
            </div>
          )}

          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700">
                Brand / Merchant Name *
              </label>
              <input
                type="text"
                required
                placeholder="e.g., Linear, Local Gym, JioFiber"
                value={canonicalName}
                onChange={(e) => setCanonicalName(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/15"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700">
                Category *
              </label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/15"
              >
                {SUBSCRIPTION_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700">
                Billing Cycle *
              </label>
              <select
                value={isVariableUtility ? "variable" : billingCycle}
                onChange={(e) => {
                  const v = e.target.value as
                    | "monthly"
                    | "quarterly"
                    | "annual"
                    | "variable";
                  setBillingCycle(v);
                  setIsVariableUtility(v === "variable");
                }}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/15"
              >
                <option value="monthly">Monthly (27–33 days)</option>
                <option value="quarterly">Quarterly (85–95 days)</option>
                <option value="annual">Annual (360–370 days)</option>
                <option value="variable">Variable Utility / Usage</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700">
                Current Charge (INR) *
              </label>
              <input
                type="number"
                step="0.01"
                min="0.01"
                required
                placeholder="649.00"
                value={currentAmount}
                onChange={(e) => setCurrentAmount(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-sm tabular-nums text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/15"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700">
                Prior Charge (INR, optional)
              </label>
              <input
                type="number"
                step="0.01"
                min="0.01"
                placeholder="499.00"
                value={previousAmount}
                onChange={(e) => setPreviousAmount(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-sm tabular-nums text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/15"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700">
                Last Charge Date *
              </label>
              <input
                type="date"
                required
                value={lastChargeDate}
                onChange={(e) => setLastChargeDate(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-sm text-slate-900 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/15"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700">
                Support Email (optional)
              </label>
              <input
                type="email"
                placeholder="support@vendor.com"
                value={supportEmail}
                onChange={(e) => setSupportEmail(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/15"
              />
            </div>
          </div>

          <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-slate-200 bg-slate-50/80 p-3">
            <input
              type="checkbox"
              checked={isVariableUtility}
              onChange={(e) => {
                setIsVariableUtility(e.target.checked);
                if (e.target.checked) setBillingCycle("variable");
                else if (billingCycle === "variable") setBillingCycle("monthly");
              }}
              className="mt-0.5 h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
            />
            <span className="text-xs leading-relaxed text-slate-600">
              <strong className="font-medium text-slate-900">
                Variable Utility / Usage bill
              </strong>{" "}
              (e.g., Airtel Fiber, JioFiber, AWS, Vercel). Tracks monthly cadence without false price-hike alerts unless spend spikes by more than 25%.
            </span>
          </label>

          <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-slate-200 bg-slate-50/80 p-3">
            <input
              type="checkbox"
              checked={notes.includes("[GST-Eligible]")}
              onChange={(e) => {
                if (e.target.checked) {
                  setNotes((prev) =>
                    prev.includes("[GST-Eligible]")
                      ? prev
                      : prev.trim()
                        ? `${prev.trim()} [GST-Eligible]`
                        : "[GST-Eligible]"
                  );
                } else {
                  setNotes((prev) => prev.replace(/\s*\[GST-Eligible\]/g, "").trim());
                }
              }}
              className="mt-0.5 h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
            />
            <span className="text-xs leading-relaxed text-slate-600">
              <strong className="font-medium text-slate-900">
                GST / Business Expense
              </strong>{" "}
              Tag this subscription for 18% GST Input Tax Credit (ITC) and business expense tracking.
            </span>
          </label>

          <div>
            <label className="block text-xs font-medium text-slate-700">
              Notes (optional)
            </label>
            <input
              type="text"
              placeholder="e.g., Shared household plan, paid via UPI autopay"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/15"
            />
          </div>

          <div className="flex items-center justify-end gap-2.5 border-t border-slate-100 pt-4">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-slate-800 disabled:opacity-50"
            >
              {submitting
                ? "Saving..."
                : isEditing
                  ? "Save Changes"
                  : "Add Subscription"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
