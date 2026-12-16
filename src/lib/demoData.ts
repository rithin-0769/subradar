import type { Anomaly, Subscription, Transaction, UploadBatch } from "@/db/schema";
import type { SafeUser } from "./auth";
import type { DashboardTelemetry } from "./pipeline";
import { buildDemoStatementRows } from "./demo-data";
import { classifyMerchantDeterministic } from "./merchant-agent";
import { sanitizeDescription } from "./sanitizer";
import {
  computeMonthlyNormalized,
  computeNextExpectedDate,
  formatCurrency,
  formatDateShort,
  formatMonthLabel,
  getCategoryColor,
  NARROW_OVERLAP_CATEGORIES,
} from "./utils";

// Re-export core canonical TypeScript interfaces for clean imports across the app
export type { Transaction, Subscription, Anomaly };

export const STATIC_DEMO_USER: SafeUser = {
  id: "00000000-0000-4000-8000-000000000001",
  email: "demo@sandbox.subradar.app",
  name: "Aarav Sharma (Demo)",
  isDemo: true,
  authProvider: "demo",
  createdAt: "2026-01-01T00:00:00.000Z",
};

function demoUuid(prefix: "8100" | "8200" | "8300" | "8400", idx: number): string {
  return `00000000-0000-4000-${prefix}-${String(idx + 1).padStart(12, "0")}`;
}

function daysBetweenIso(a: string, b: string): number {
  const ta = Date.parse(`${a.slice(0, 10)}T00:00:00Z`);
  const tb = Date.parse(`${b.slice(0, 10)}T00:00:00Z`);
  return Math.round((tb - ta) / (1000 * 60 * 60 * 24));
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 0 ? (s[mid - 1] + s[mid]) / 2 : s[mid];
}

const NON_SUB_BLOCKLIST = new Set([
  "Starbucks",
  "Coffee Shop",
  "Blue Bottle Coffee",
  "Dunkin'",
  "Amazon Marketplace",
  "Trader Joe's",
  "Whole Foods Market",
  "Safeway",
  "Grocery & Retail",
  "Uber",
  "Lyft",
  "DoorDash",
  "Chipotle",
  "Sweetgreen",
  "Dining",
  "Fuel Station",
  "Food & Quick Commerce",
]);

export interface StaticDemoBundle {
  telemetry: DashboardTelemetry;
  subscriptions: Subscription[];
  transactions: Transaction[];
  anomalies: Anomaly[];
  batches: UploadBatch[];
}

/**
 * Generates instant, database-free telemetry for public `/dashboard?demo=true` visits
 * using the exact same deterministic sanitization, refund-netting, recurrence, and anomaly rules
 * as the live PostgreSQL pipeline.
 */
export function getStaticDemoBundle(): StaticDemoBundle {
  const now = new Date();
  const rawRows = buildDemoStatementRows(now);
  const batchId = demoUuid("8400", 0);

  let piiRedactedCount = 0;
  const uniqueMerchantSet = new Set<string>();

  const txs: Transaction[] = rawRows.map((r, i) => {
    const clean = sanitizeDescription(r.description);
    piiRedactedCount += clean.redactionCount;
    const norm = classifyMerchantDeterministic(clean.sanitized);
    uniqueMerchantSet.add(norm.canonicalName);
    const cents = Math.round(r.amount * 100);
    return {
      id: demoUuid("8100", i),
      userId: STATIC_DEMO_USER.id,
      batchId,
      subscriptionId: null,
      txDate: r.date,
      rawDescription: clean.sanitized,
      canonicalName: norm.canonicalName,
      category: norm.category,
      amount: (cents / 100).toFixed(2),
      amountCents: cents,
      isLikelySubscription: norm.isLikelySubscription,
      isVariableHint: norm.isVariableUtility,
      isKnownAnnualHint: norm.isKnownAnnual,
      isRefundNetted: false,
      pairedTransactionId: null,
      piiRedacted: clean.wasRedacted,
      supportEmailHint: norm.supportEmail,
      txHash: `demo-sha256-${String(i + 1).padStart(4, "0")}`,
      createdAt: now,
    };
  });

  // Group by canonical merchant & net opposite-sign refunds within 14 days
  const byMerchant = new Map<string, Transaction[]>();
  for (const tx of txs) {
    const list = byMerchant.get(tx.canonicalName) ?? [];
    list.push(tx);
    byMerchant.set(tx.canonicalName, list);
  }

  let refundPairsNetted = 0;
  for (const [, list] of byMerchant) {
    const charges = list.filter((t) => t.amountCents > 0);
    const refunds = list.filter((t) => t.amountCents < 0);
    for (const ref of refunds) {
      const match = charges.find(
        (c) =>
          !c.isRefundNetted &&
          Math.abs(c.amountCents - Math.abs(ref.amountCents)) <= 2 &&
          daysBetweenIso(c.txDate, ref.txDate) >= -2 &&
          daysBetweenIso(c.txDate, ref.txDate) <= 14
      );
      if (match) {
        match.isRefundNetted = true;
        ref.isRefundNetted = true;
        match.pairedTransactionId = ref.id;
        ref.pairedTransactionId = match.id;
        refundPairsNetted++;
      }
    }
  }

  const subs: Subscription[] = [];
  let subIdx = 0;
  for (const [canonicalName, list] of byMerchant) {
    if (NON_SUB_BLOCKLIST.has(canonicalName)) continue;
    const activeCharges = list
      .filter((t) => !t.isRefundNetted && t.amountCents > 0)
      .sort((a, b) => a.txDate.localeCompare(b.txDate));
    if (activeCharges.length === 0) continue;

    const latest = activeCharges[activeCharges.length - 1];
    const prev = activeCharges.length >= 2 ? activeCharges[activeCharges.length - 2] : null;
    const latestAmt = latest.amountCents / 100;
    const prevAmt = prev ? prev.amountCents / 100 : null;
    const anyVariable = activeCharges.some((t) => t.isVariableHint);
    const anyLikely = activeCharges.some((t) => t.isLikelySubscription);
    const anyAnnual = activeCharges.some((t) => t.isKnownAnnualHint);

    let cycle: "monthly" | "quarterly" | "annual" | "variable" | null = null;
    let status: "active" | "pending_confirmation" = "active";

    if (activeCharges.length >= 2 && anyLikely) {
      const intervals: number[] = [];
      for (let i = 1; i < activeCharges.length; i++) {
        intervals.push(daysBetweenIso(activeCharges[i - 1].txDate, activeCharges[i].txDate));
      }
      const med = median(intervals);
      if (med >= 85 && med <= 95) cycle = "quarterly";
      else if (med >= 360 && med <= 370) cycle = "annual";
      else if (med >= 27 && med <= 33) cycle = anyVariable ? "variable" : "monthly";
    } else if (activeCharges.length === 1 && anyAnnual && latestAmt >= 25) {
      cycle = "annual";
      status = "pending_confirmation";
    }

    if (!cycle) continue;

    const id = demoUuid("8200", subIdx++);
    for (const t of list) t.subscriptionId = id;

    subs.push({
      id,
      userId: STATIC_DEMO_USER.id,
      canonicalName,
      category: latest.category,
      billingCycle: cycle,
      isVariableUtility: anyVariable || cycle === "variable",
      isManual: false,
      userOverriddenCategory: false,
      userOverriddenVariable: false,
      currentAmount: latestAmt.toFixed(2),
      previousAmount: prevAmt !== null ? prevAmt.toFixed(2) : null,
      monthlyNormalizedAmount: computeMonthlyNormalized(latestAmt, cycle).toFixed(2),
      currency: "INR",
      lastChargeDate: latest.txDate,
      nextExpectedDate: computeNextExpectedDate(latest.txDate, cycle),
      status,
      confidenceScore: status === "pending_confirmation" ? 84 : 97,
      transactionCount: activeCharges.length,
      sampleDescriptor: latest.rawDescription,
      supportEmail: latest.supportEmailHint,
      notes: null,
      cancelledAt: null,
      createdAt: now,
      updatedAt: now,
    });
  }

  subs.sort(
    (a, b) =>
      Number.parseFloat(b.monthlyNormalizedAmount) -
      Number.parseFloat(a.monthlyNormalizedAmount)
  );

  // Detect anomalies
  const anomalyList: Anomaly[] = [];
  let anomIdx = 0;
  for (const sub of subs) {
    if (sub.status === "pending_confirmation" && sub.billingCycle === "annual") {
      const amt = Number.parseFloat(sub.currentAmount);
      const monthly = computeMonthlyNormalized(amt, "annual");
      anomalyList.push({
        id: demoUuid("8300", anomIdx++),
        userId: STATIC_DEMO_USER.id,
        subscriptionId: sub.id,
        type: "potential_annual",
        severity: "low",
        title: "Potential Annual Renewal — Confirm?",
        details: `Single ${formatCurrency(amt)} charge detected for ${sub.canonicalName} on ${formatDateShort(sub.lastChargeDate)}. Confirm if this is a recurring annual plan (~${formatCurrency(monthly)}/mo equivalent).`,
        deltaPercent: null,
        monthlySavingsImpact: "0.00",
        relatedSubscriptionNames: null,
        draftedSubject: null,
        draftedEmail: null,
        status: "open",
        detectedAt: sub.lastChargeDate,
        createdAt: now,
      });
      continue;
    }
    if (sub.status !== "active" || !sub.previousAmount) continue;
    const curr = Number.parseFloat(sub.currentAmount);
    const prev = Number.parseFloat(sub.previousAmount);
    if (prev <= 0) continue;
    const pct = ((curr - prev) / prev) * 100;
    const diffMonthly = computeMonthlyNormalized(Math.max(0, curr - prev), sub.billingCycle);

    if (sub.isVariableUtility && pct > 25) {
      anomalyList.push({
        id: demoUuid("8300", anomIdx++),
        userId: STATIC_DEMO_USER.id,
        subscriptionId: sub.id,
        type: "usage_spike",
        severity: pct >= 40 ? "high" : "medium",
        title: `Usage Spike (+${pct.toFixed(1)}%)`,
        details: `${sub.canonicalName} jumped from ${formatCurrency(prev)} to ${formatCurrency(curr)} (+${formatCurrency(curr - prev)}), exceeding the 25% variable-bill threshold.`,
        deltaPercent: pct.toFixed(2),
        monthlySavingsImpact: diffMonthly.toFixed(2),
        relatedSubscriptionNames: null,
        draftedSubject: null,
        draftedEmail: null,
        status: "open",
        detectedAt: sub.lastChargeDate,
        createdAt: now,
      });
    } else if (!sub.isVariableUtility && pct > 2) {
      anomalyList.push({
        id: demoUuid("8300", anomIdx++),
        userId: STATIC_DEMO_USER.id,
        subscriptionId: sub.id,
        type: "price_hike",
        severity: pct >= 10 ? "high" : "medium",
        title: `Silent Price Hike (+${pct.toFixed(1)}%)`,
        details: `${sub.canonicalName} increased from ${formatCurrency(prev)} to ${formatCurrency(curr)} (+${formatCurrency(curr - prev)} per billing cycle).`,
        deltaPercent: pct.toFixed(2),
        monthlySavingsImpact: diffMonthly.toFixed(2),
        relatedSubscriptionNames: null,
        draftedSubject: null,
        draftedEmail: null,
        status: "open",
        detectedAt: sub.lastChargeDate,
        createdAt: now,
      });
    }
  }

  const activeByCat = new Map<string, Subscription[]>();
  for (const sub of subs) {
    if (sub.status !== "active" || !NARROW_OVERLAP_CATEGORIES.has(sub.category)) continue;
    const arr = activeByCat.get(sub.category) ?? [];
    arr.push(sub);
    activeByCat.set(sub.category, arr);
  }

  for (const [category, group] of activeByCat) {
    if (group.length < 2) continue;
    const sorted = [...group].sort((a, b) => {
      const diff =
        Number.parseFloat(b.monthlyNormalizedAmount) -
        Number.parseFloat(a.monthlyNormalizedAmount);
      return Math.abs(diff) > 0.001 ? diff : a.canonicalName.localeCompare(b.canonicalName);
    });
    for (let i = 1; i < sorted.length; i++) {
      const sub = sorted[i];
      const peers = sorted.filter((s) => s.id !== sub.id).map((s) => s.canonicalName);
      const subMonthly = Number.parseFloat(sub.monthlyNormalizedAmount);
      anomalyList.push({
        id: demoUuid("8300", anomIdx++),
        userId: STATIC_DEMO_USER.id,
        subscriptionId: sub.id,
        type: "overlap",
        severity: group.length >= 3 ? "high" : "medium",
        title: `Overlapping ${category}`,
        details: `You have ${group.length} active ${category} plans. ${sub.canonicalName} (${formatCurrency(subMonthly)}/mo) overlaps with ${peers.join(", ")}.`,
        deltaPercent: null,
        monthlySavingsImpact: subMonthly.toFixed(2),
        relatedSubscriptionNames: peers.join(", "),
        draftedSubject: null,
        draftedEmail: null,
        status: "open",
        detectedAt: sub.lastChargeDate,
        createdAt: now,
      });
    }
  }

  const activeSubs = subs.filter((s) => s.status === "active");
  const pendingSubs = subs.filter((s) => s.status === "pending_confirmation");
  let fixedMonthlyBurn = 0;
  let variableMonthlyBurn = 0;
  for (const s of activeSubs) {
    const m = Number.parseFloat(s.monthlyNormalizedAmount);
    if (s.isVariableUtility) variableMonthlyBurn += m;
    else fixedMonthlyBurn += m;
  }
  fixedMonthlyBurn = Math.round(fixedMonthlyBurn * 100) / 100;
  variableMonthlyBurn = Math.round(variableMonthlyBurn * 100) / 100;
  const monthlyBurn = Math.round((fixedMonthlyBurn + variableMonthlyBurn) * 100) / 100;
  const annualProjection = Math.round(monthlyBurn * 12 * 100) / 100;

  const potentialMonthlySavings =
    Math.round(
      anomalyList.reduce((acc, a) => acc + Number.parseFloat(a.monthlySavingsImpact), 0) * 100
    ) / 100;
  const potentialAnnualSavings = Math.round(potentialMonthlySavings * 12 * 100) / 100;

  const subMap = new Map(subs.map((s) => [s.id, s]));
  const activeSubIds = new Set(activeSubs.map((s) => s.id));
  const spendByMonth = new Map<string, number>();
  const txMonths = new Set<string>();

  for (const tx of txs) {
    if (tx.isRefundNetted || tx.amountCents <= 0 || !tx.subscriptionId) continue;
    if (!activeSubIds.has(tx.subscriptionId)) continue;
    const sub = subMap.get(tx.subscriptionId);
    const amt = tx.amountCents / 100;
    const ym = tx.txDate.slice(0, 7);
    txMonths.add(ym);
    const [ty, tm] = ym.split("-").map(Number);
    if (sub?.billingCycle === "quarterly") {
      for (let k = 0; k < 3; k++) {
        const dt = new Date(Date.UTC(ty, tm - 1 - k, 1));
        const kym = `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}`;
        spendByMonth.set(kym, (spendByMonth.get(kym) ?? 0) + amt / 3);
      }
    } else {
      spendByMonth.set(ym, (spendByMonth.get(ym) ?? 0) + amt);
    }
  }

  const sortedMonths = Array.from(txMonths).sort();
  const anchorYm = sortedMonths[sortedMonths.length - 1] ?? now.toISOString().slice(0, 7);
  const [anchorY, anchorM] = anchorYm.split("-").map(Number);

  const anomaliesByMonth = new Map<
    string,
    Array<{ merchant: string; type: string; title: string; amount: number }>
  >();
  for (const a of anomalyList) {
    if (a.type === "overlap") continue;
    const sub = subMap.get(a.subscriptionId);
    if (!sub) continue;
    const ym = a.detectedAt.slice(0, 7);
    const arr = anomaliesByMonth.get(ym) ?? [];
    arr.push({
      merchant: sub.canonicalName,
      type: a.type,
      title: a.title,
      amount: Number.parseFloat(sub.currentAmount),
    });
    anomaliesByMonth.set(ym, arr);
  }

  const optimizedMonthly = Math.max(
    0,
    Math.round((monthlyBurn - potentialMonthlySavings) * 100) / 100
  );
  const timeline: DashboardTelemetry["timeline"] = [];
  for (let offset = -5; offset <= 6; offset++) {
    const dt = new Date(Date.UTC(anchorY, anchorM - 1 + offset, 1));
    const ym = `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}`;
    const mAnoms = anomaliesByMonth.get(ym) ?? [];
    if (offset < 0) {
      const actual = Math.round((spendByMonth.get(ym) ?? 0) * 100) / 100;
      timeline.push({
        month: ym,
        label: formatMonthLabel(ym),
        actualSpend: actual,
        projectedSpend: null,
        optimizedSpend: null,
        isProjected: false,
        anomalyCount: mAnoms.length,
        anomalies: mAnoms,
      });
    } else if (offset === 0) {
      timeline.push({
        month: ym,
        label: formatMonthLabel(ym),
        actualSpend: monthlyBurn,
        projectedSpend: monthlyBurn,
        optimizedSpend: optimizedMonthly,
        isProjected: false,
        anomalyCount: mAnoms.length,
        anomalies: mAnoms,
      });
    } else {
      timeline.push({
        month: ym,
        label: formatMonthLabel(ym),
        actualSpend: null,
        projectedSpend: monthlyBurn,
        optimizedSpend: optimizedMonthly,
        isProjected: true,
        anomalyCount: 0,
        anomalies: [],
      });
    }
  }

  const catMap = new Map<string, { amount: number; count: number; merchants: string[] }>();
  for (const s of activeSubs) {
    const info = catMap.get(s.category) ?? { amount: 0, count: 0, merchants: [] };
    info.amount += Number.parseFloat(s.monthlyNormalizedAmount);
    info.count += 1;
    info.merchants.push(s.canonicalName);
    catMap.set(s.category, info);
  }

  const categories = Array.from(catMap.entries())
    .map(([category, info]) => {
      const monthlyAmount = Math.round(info.amount * 100) / 100;
      return {
        category,
        monthlyAmount,
        annualAmount: Math.round(monthlyAmount * 12 * 100) / 100,
        percentage:
          monthlyBurn > 0 ? Math.round((monthlyAmount / monthlyBurn) * 1000) / 10 : 0,
        count: info.count,
        hasOverlap: NARROW_OVERLAP_CATEGORIES.has(category) && info.count >= 2,
        color: getCategoryColor(category),
        merchants: info.merchants,
      };
    })
    .sort((a, b) => b.monthlyAmount - a.monthlyAmount);

  const sevRank: Record<string, number> = { high: 3, medium: 2, low: 1 };
  const openAnomalies = anomalyList
    .map((a) => {
      const sub = subMap.get(a.subscriptionId)!;
      return {
        ...a,
        subscription: {
          id: sub.id,
          canonicalName: sub.canonicalName,
          category: sub.category,
          billingCycle: sub.billingCycle,
          currentAmount: sub.currentAmount,
          previousAmount: sub.previousAmount,
          monthlyNormalizedAmount: sub.monthlyNormalizedAmount,
          lastChargeDate: sub.lastChargeDate,
          supportEmail: sub.supportEmail,
          isVariableUtility: sub.isVariableUtility,
          status: sub.status,
        },
      };
    })
    .sort((a, b) => {
      const diff = (sevRank[b.severity] ?? 0) - (sevRank[a.severity] ?? 0);
      return diff !== 0
        ? diff
        : Number.parseFloat(b.monthlySavingsImpact) - Number.parseFloat(a.monthlySavingsImpact);
    });

  const todayIso = now.toISOString().slice(0, 10);
  const upcomingRenewals = activeSubs
    .filter((s) => Boolean(s.nextExpectedDate))
    .map((s) => ({
      id: s.id,
      canonicalName: s.canonicalName,
      category: s.category,
      billingCycle: s.billingCycle,
      isVariableUtility: s.isVariableUtility,
      currentAmount: Number.parseFloat(s.currentAmount),
      nextExpectedDate: s.nextExpectedDate!,
      daysUntil: daysBetweenIso(todayIso, s.nextExpectedDate!),
    }))
    .sort((a, b) => a.nextExpectedDate.localeCompare(b.nextExpectedDate))
    .slice(0, 8);

  const latestBatch: UploadBatch = {
    id: batchId,
    userId: STATIC_DEMO_USER.id,
    fileName: "hdfc_statement_6mo_demo.csv",
    fileType: "demo",
    totalRows: txs.length,
    insertedRows: txs.length,
    duplicateRows: 0,
    piiRedactedCount,
    uniqueMerchants: uniqueMerchantSet.size,
    refundPairsNetted,
    subscriptionsDetected: subs.length,
    anomaliesFound: anomalyList.length,
    processingMs: 12,
    engineMode: "static-demo-snapshot",
    status: "completed",
    createdAt: now,
  };

  const telemetry: DashboardTelemetry = {
    kpis: {
      monthlyBurn,
      fixedMonthlyBurn,
      variableMonthlyBurn,
      annualProjection,
      potentialMonthlySavings,
      potentialAnnualSavings,
      realizedMonthlySavings: 0,
      realizedAnnualSavings: 0,
      activeSubscriptionsCount: activeSubs.length,
      pendingConfirmationsCount: pendingSubs.length,
      cancelledSubscriptionsCount: 0,
      openAlertsCount: openAnomalies.length,
      priceHikesCount: openAnomalies.filter((a) => a.type === "price_hike").length,
      overlapsCount: openAnomalies.filter((a) => a.type === "overlap").length,
      usageSpikesCount: openAnomalies.filter((a) => a.type === "usage_spike").length,
      nettedRefundsCount: refundPairsNetted,
      filteredNonSubsCount: txs.filter(
        (t) => !t.isRefundNetted && !t.subscriptionId && t.amountCents > 0
      ).length,
    },
    timeline,
    categories,
    openAnomalies,
    upcomingRenewals,
    detectedSubscriptions: subs.map((s) => ({
      ...s,
      anomalies: anomalyList.filter((a) => a.subscriptionId === s.id),
    })),
    latestBatch,
    totalTransactions: txs.length,
  };

  return {
    telemetry,
    subscriptions: subs,
    transactions: [...txs].sort((a, b) => b.txDate.localeCompare(a.txDate)),
    anomalies: anomalyList,
    batches: [latestBatch],
  };
}

export function getStaticDemoTelemetry(): DashboardTelemetry {
  return getStaticDemoBundle().telemetry;
}
