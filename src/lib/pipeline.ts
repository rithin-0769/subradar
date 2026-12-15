import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import {
  anomalies,
  subscriptions,
  transactions,
  uploadBatches,
  type Anomaly,
  type Subscription,
  type Transaction,
  type UploadBatch,
} from "@/db/schema";
import { computeTransactionHash, sanitizeDescription } from "./sanitizer";
import { normalizeMerchantBatch } from "./merchant-agent";
import { type RawParsedRow } from "./parser";
import {
  computeMonthlyNormalized,
  computeNextExpectedDate,
  formatCurrency,
  formatDateShort,
  formatMonthLabel,
  getCategoryColor,
  NARROW_OVERLAP_CATEGORIES,
} from "./utils";

function daysBetween(isoA: string, isoB: string): number {
  const a = Date.parse(`${isoA.slice(0, 10)}T00:00:00Z`);
  const b = Date.parse(`${isoB.slice(0, 10)}T00:00:00Z`);
  return Math.round((b - a) / (1000 * 60 * 60 * 24));
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

function coefficientOfVariation(values: number[]): number {
  if (values.length < 2) return 0;
  const mean = values.reduce((acc, v) => acc + v, 0) / values.length;
  if (mean === 0) return 0;
  const variance = values.reduce((acc, v) => acc + (v - mean) ** 2, 0) / values.length;
  return Math.sqrt(variance) / Math.abs(mean);
}

export interface IngestSummary {
  batchId: string;
  fileName: string;
  fileType: string;
  totalRows: number;
  insertedRows: number;
  duplicateRows: number;
  piiRedactedCount: number;
  uniqueMerchants: number;
  refundPairsNetted: number;
  subscriptionsDetected: number;
  anomaliesFound: number;
  processingMs: number;
  engineMode: string;
}

export async function ingestTransactionsForUser(params: {
  userId: string;
  fileName: string;
  fileType: "csv" | "pdf" | "demo";
  rows: RawParsedRow[];
  clientPiiRedactedCount?: number;
}): Promise<IngestSummary> {
  const startedAt = Date.now();
  const { userId, fileName, fileType, rows, clientPiiRedactedCount = 0 } = params;

  // Step 1: Defensive server-side PII sanitization in memory (stacks cleanly with client-side scrubbing)
  let piiRedactedCount = Math.max(0, Math.floor(clientPiiRedactedCount));
  const sanitizedRows = rows.map((row) => {
    const res = sanitizeDescription(row.description);
    piiRedactedCount += res.redactionCount;
    const amountCents =
      typeof row.amountCents === "number" && Number.isFinite(row.amountCents)
        ? Math.round(row.amountCents)
        : Math.round(row.amount * 100);
    const amount = amountCents / 100;
    const txHash = computeTransactionHash(userId, row.date, amount, res.sanitized);
    return {
      date: row.date,
      rawDescription: res.sanitized,
      piiRedacted: Boolean(row.piiRedacted || res.wasRedacted || /\[REDACTED-[A-Z]+\]/.test(res.sanitized)),
      amount,
      amountCents,
      txHash,
    };
  });

  // Step 2: Deduplicated Merchant Normalization Agent
  const norm = await normalizeMerchantBatch(sanitizedRows.map((r) => r.rawDescription));

  // Create upload batch record
  const [batch] = await db
    .insert(uploadBatches)
    .values({
      userId,
      fileName,
      fileType,
      totalRows: rows.length,
      insertedRows: 0,
      duplicateRows: 0,
      piiRedactedCount,
      uniqueMerchants: norm.uniqueMerchantCount,
      engineMode: norm.engineMode,
      status: "processing",
    })
    .returning();

  // Step 3: Insert sanitized transactions with deterministic SHA-256 deduplication
  let insertedRows = 0;
  const valuesToInsert = sanitizedRows.map((r) => {
    const merchant = norm.byDescription.get(r.rawDescription)!;
    return {
      userId,
      batchId: batch.id,
      txDate: r.date,
      rawDescription: r.rawDescription,
      canonicalName: merchant.canonicalName,
      category: merchant.category,
      amount: r.amount.toFixed(2),
      amountCents: r.amountCents,
      isLikelySubscription: merchant.isLikelySubscription,
      isVariableHint: merchant.isVariableUtility,
      isKnownAnnualHint: merchant.isKnownAnnual,
      piiRedacted: r.piiRedacted,
      supportEmailHint: merchant.supportEmail,
      txHash: r.txHash,
    };
  });

  const chunkSize = 150;
  for (let i = 0; i < valuesToInsert.length; i += chunkSize) {
    const chunk = valuesToInsert.slice(i, i + chunkSize);
    if (chunk.length === 0) continue;
    const inserted = await db
      .insert(transactions)
      .values(chunk)
      .onConflictDoNothing({ target: transactions.txHash })
      .returning({ id: transactions.id });
    insertedRows += inserted.length;
  }

  const duplicateRows = Math.max(0, rows.length - insertedRows);

  // Step 4: Recompute refund netting, recurrence detection, and anomalies
  const telemetryResult = await recomputeUserTelemetry(userId);
  const processingMs = Math.max(12, Date.now() - startedAt);

  await db
    .update(uploadBatches)
    .set({
      insertedRows,
      duplicateRows,
      refundPairsNetted: telemetryResult.refundPairsNetted,
      subscriptionsDetected: telemetryResult.subscriptionsDetected,
      anomaliesFound: telemetryResult.openAnomaliesCount,
      processingMs,
      status: "completed",
    })
    .where(eq(uploadBatches.id, batch.id));

  return {
    batchId: batch.id,
    fileName,
    fileType,
    totalRows: rows.length,
    insertedRows,
    duplicateRows,
    piiRedactedCount,
    uniqueMerchants: norm.uniqueMerchantCount,
    refundPairsNetted: telemetryResult.refundPairsNetted,
    subscriptionsDetected: telemetryResult.subscriptionsDetected,
    anomaliesFound: telemetryResult.openAnomaliesCount,
    processingMs,
    engineMode: norm.engineMode,
  };
}

/**
 * Re-runs deterministic 14-day refund/reversal pairing, recurrence detection (27-33 / 85-95 / 360-370),
 * potential annual renewal surfacing, >2% price hike (or >25% variable spike), and category overlap flagging.
 */
export async function recomputeUserTelemetry(userId: string): Promise<{
  refundPairsNetted: number;
  subscriptionsDetected: number;
  openAnomaliesCount: number;
}> {
  const allTxs = await db
    .select()
    .from(transactions)
    .where(eq(transactions.userId, userId))
    .orderBy(asc(transactions.txDate), asc(transactions.createdAt));

  // ---- Step A: Pair opposite-sign transactions within 14 days for the same canonical merchant ----
  const byMerchant = new Map<string, Transaction[]>();
  for (const tx of allTxs) {
    const arr = byMerchant.get(tx.canonicalName) ?? [];
    arr.push(tx);
    byMerchant.set(tx.canonicalName, arr);
  }

  const nettedIds = new Map<string, string>(); // txId -> pairedTxId
  let refundPairsNetted = 0;

  for (const [, list] of byMerchant) {
    const charges = list.filter((t) => Number.parseFloat(t.amount) > 0);
    const refunds = list.filter((t) => Number.parseFloat(t.amount) < 0);
    if (refunds.length === 0 || charges.length === 0) continue;

    const usedCharges = new Set<string>();
    for (const refund of refunds) {
      const refundMag = Math.abs(Number.parseFloat(refund.amount));
      let bestCharge: Transaction | null = null;
      let bestGap = 999;

      for (const charge of charges) {
        if (usedCharges.has(charge.id)) continue;
        const chargeAmt = Number.parseFloat(charge.amount);
        if (Math.abs(chargeAmt - refundMag) > 0.02) continue;
        const gap = daysBetween(charge.txDate, refund.txDate);
        // Refund typically follows charge within 0..14 days (allow -2..14 for bank posting lag)
        if (gap >= -2 && gap <= 14 && Math.abs(gap) < bestGap) {
          bestGap = Math.abs(gap);
          bestCharge = charge;
        }
      }

      if (bestCharge) {
        usedCharges.add(bestCharge.id);
        nettedIds.set(bestCharge.id, refund.id);
        nettedIds.set(refund.id, bestCharge.id);
        refundPairsNetted++;
      }
    }
  }

  // Persist refund netting flags where changed
  for (const tx of allTxs) {
    const pairedId = nettedIds.get(tx.id) ?? null;
    const shouldBeNetted = pairedId !== null;
    if (tx.isRefundNetted !== shouldBeNetted || tx.pairedTransactionId !== pairedId) {
      await db
        .update(transactions)
        .set({
          isRefundNetted: shouldBeNetted,
          pairedTransactionId: pairedId,
        })
        .where(and(eq(transactions.id, tx.id), eq(transactions.userId, userId)));
    }
  }

  // Compute statement date span for single-charge annual renewal heuristic
  const allDates = allTxs.map((t) => t.txDate).sort();
  const statementSpanDays =
    allDates.length >= 2 ? daysBetween(allDates[0], allDates[allDates.length - 1]) : 0;

  // Fetch existing subscriptions to preserve user edits/status/manual items
  const existingSubs = await db
    .select()
    .from(subscriptions)
    .where(eq(subscriptions.userId, userId));
  const existingByName = new Map<string, Subscription>(
    existingSubs.map((s) => [s.canonicalName, s])
  );

  // ---- Step B: Recurrence Detection per canonical merchant ----
  const matchedSubIds = new Set<string>();
  const txToSubId = new Map<string, string>();

  for (const [canonicalName, list] of byMerchant) {
    const activeCharges = list
      .filter((t) => !nettedIds.has(t.id) && Number.parseFloat(t.amount) > 0)
      .sort((a, b) => a.txDate.localeCompare(b.txDate));

    if (activeCharges.length === 0) continue;

    const existing = existingByName.get(canonicalName);
    const anyLikelySub = activeCharges.some((t) => t.isLikelySubscription);
    const anyVariableHint = activeCharges.some((t) => t.isVariableHint);
    const anyKnownAnnualHint = activeCharges.some((t) => t.isKnownAnnualHint);
    const latestTx = activeCharges[activeCharges.length - 1];
    const prevTx = activeCharges.length >= 2 ? activeCharges[activeCharges.length - 2] : null;
    const amounts = activeCharges.map((t) => Number.parseFloat(t.amount));
    const latestAmt = amounts[amounts.length - 1];
    const prevAmt = prevTx ? Number.parseFloat(prevTx.amount) : null;
    const cv = coefficientOfVariation(amounts);

    let detectedCycle: "monthly" | "quarterly" | "annual" | "variable" | null = null;
    let detectedStatus: "active" | "pending_confirmation" = "active";
    let confidence = 88;

    if (activeCharges.length >= 2) {
      const intervals: number[] = [];
      for (let i = 1; i < activeCharges.length; i++) {
        intervals.push(daysBetween(activeCharges[i - 1].txDate, activeCharges[i].txDate));
      }
      const medInterval = median(intervals);
      const monthlyMatches = intervals.filter((d) => d >= 27 && d <= 33).length;
      const quarterlyMatches = intervals.filter((d) => d >= 85 && d <= 95).length;
      const annualMatches = intervals.filter((d) => d >= 360 && d <= 370).length;
      const recentInterval = intervals[intervals.length - 1];

      const isMonthly =
        monthlyMatches >= Math.max(1, Math.floor(intervals.length * 0.5)) ||
        (medInterval >= 27 && medInterval <= 33) ||
        (recentInterval >= 27 && recentInterval <= 33 && anyLikelySub);
      const isQuarterly =
        quarterlyMatches >= Math.max(1, Math.floor(intervals.length * 0.5)) ||
        (medInterval >= 85 && medInterval <= 95);
      const isAnnual =
        annualMatches >= Math.max(1, Math.floor(intervals.length * 0.5)) ||
        (medInterval >= 360 && medInterval <= 370);

      // Guard against frequent non-subscriptions (e.g., weekly Starbucks, Trader Joe's, Uber, AMZN MKTP)
      const explicitNonSub = new Set([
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
      ]).has(canonicalName);
      const isTooFrequent = medInterval < 20 && !anyLikelySub;
      // Unknown merchants require near-identical amounts (<=3% CV) to avoid false positives;
      // known subscriptions allow up to 25% CV so silent price hikes don't break detection.
      const isExactFixedAmount = cv <= 0.03 && !explicitNonSub;
      const isLowVariance = cv <= 0.25;

      if (!isTooFrequent && !explicitNonSub) {
        if (isMonthly && (anyLikelySub || anyVariableHint || isExactFixedAmount)) {
          detectedCycle = anyVariableHint ? "variable" : "monthly";
          confidence = anyLikelySub && monthlyMatches === intervals.length ? 97 : 88;
        } else if (isQuarterly && (anyLikelySub || isExactFixedAmount)) {
          detectedCycle = "quarterly";
          confidence = anyLikelySub ? 95 : 85;
        } else if (isAnnual && (anyLikelySub || isExactFixedAmount)) {
          detectedCycle = "annual";
          confidence = anyLikelySub ? 96 : 87;
        } else if (
          anyLikelySub &&
          medInterval >= 55 &&
          medInterval <= 66 &&
          (isLowVariance || anyVariableHint)
        ) {
          // Handles a missed month in a statement upload for a known subscription
          detectedCycle = anyVariableHint ? "variable" : "monthly";
          confidence = 82;
        }
      }
    } else if (activeCharges.length === 1) {
      // Edge case: Single charge for known annual / high-ticket SaaS in a < 365-day CSV
      if (
        statementSpanDays < 365 &&
        ((anyKnownAnnualHint && latestAmt >= 25) || (anyLikelySub && !anyVariableHint && latestAmt >= 89))
      ) {
        detectedCycle = "annual";
        detectedStatus = "pending_confirmation";
        confidence = anyKnownAnnualHint ? 84 : 74;
      }
    }

    if (!detectedCycle) continue;

    const finalCategory =
      existing && existing.userOverriddenCategory ? existing.category : latestTx.category;
    const finalIsVariable =
      existing && existing.userOverriddenVariable
        ? existing.isVariableUtility
        : anyVariableHint || detectedCycle === "variable";
    const finalCycle =
      existing && existing.isManual
        ? existing.billingCycle
        : finalIsVariable && detectedCycle === "monthly"
          ? "variable"
          : detectedCycle;

    // Preserve user's explicit status decisions (cancelled, dismissed, or confirmed active)
    let finalStatus: string = detectedStatus;
    if (existing) {
      if (existing.status === "cancelled" || existing.status === "dismissed") {
        finalStatus = existing.status;
      } else if (existing.status === "active") {
        finalStatus = "active";
      }
    }

    const monthlyNorm = computeMonthlyNormalized(latestAmt, finalCycle);
    const nextExpected = computeNextExpectedDate(latestTx.txDate, finalCycle);

    if (existing) {
      await db
        .update(subscriptions)
        .set({
          category: finalCategory,
          billingCycle: finalCycle,
          isVariableUtility: finalIsVariable,
          currentAmount: latestAmt.toFixed(2),
          previousAmount: prevAmt !== null ? prevAmt.toFixed(2) : existing.previousAmount,
          monthlyNormalizedAmount: monthlyNorm.toFixed(2),
          lastChargeDate: latestTx.txDate,
          nextExpectedDate: nextExpected,
          status: finalStatus,
          confidenceScore: confidence,
          transactionCount: activeCharges.length,
          sampleDescriptor: latestTx.rawDescription,
          supportEmail: existing.supportEmail || latestTx.supportEmailHint || null,
          updatedAt: new Date(),
        })
        .where(and(eq(subscriptions.id, existing.id), eq(subscriptions.userId, userId)));

      matchedSubIds.add(existing.id);
      for (const tx of list) txToSubId.set(tx.id, existing.id);
    } else {
      const [created] = await db
        .insert(subscriptions)
        .values({
          userId,
          canonicalName,
          category: finalCategory,
          billingCycle: finalCycle,
          isVariableUtility: finalIsVariable,
          isManual: false,
          currentAmount: latestAmt.toFixed(2),
          previousAmount: prevAmt !== null ? prevAmt.toFixed(2) : null,
          monthlyNormalizedAmount: monthlyNorm.toFixed(2),
          lastChargeDate: latestTx.txDate,
          nextExpectedDate: nextExpected,
          status: finalStatus,
          confidenceScore: confidence,
          transactionCount: activeCharges.length,
          sampleDescriptor: latestTx.rawDescription,
          supportEmail: latestTx.supportEmailHint || null,
        })
        .returning();

      matchedSubIds.add(created.id);
      for (const tx of list) txToSubId.set(tx.id, created.id);
    }
  }

  // Also link transactions matching any manual subscriptions
  for (const sub of existingSubs) {
    if (sub.isManual && !matchedSubIds.has(sub.id)) {
      const list = byMerchant.get(sub.canonicalName);
      if (list) {
        for (const tx of list) txToSubId.set(tx.id, sub.id);
      }
    }
  }

  // Link subscriptionId on transactions in batches
  const subToTxIds = new Map<string, string[]>();
  const unlinkTxIds: string[] = [];
  for (const tx of allTxs) {
    const targetSubId = txToSubId.get(tx.id) ?? null;
    if (tx.subscriptionId !== targetSubId) {
      if (targetSubId) {
        const arr = subToTxIds.get(targetSubId) ?? [];
        arr.push(tx.id);
        subToTxIds.set(targetSubId, arr);
      } else {
        unlinkTxIds.push(tx.id);
      }
    }
  }
  for (const [subId, ids] of subToTxIds) {
    await db
      .update(transactions)
      .set({ subscriptionId: subId })
      .where(and(eq(transactions.userId, userId), inArray(transactions.id, ids)));
  }
  if (unlinkTxIds.length > 0) {
    await db
      .update(transactions)
      .set({ subscriptionId: null })
      .where(and(eq(transactions.userId, userId), inArray(transactions.id, unlinkTxIds)));
  }

  // ---- Step C: Recompute Anomalies ----
  const openAnomaliesCount = await recomputeAnomaliesForUser(userId);
  const finalSubs = await db
    .select({ id: subscriptions.id, status: subscriptions.status })
    .from(subscriptions)
    .where(eq(subscriptions.userId, userId));

  const subscriptionsDetected = finalSubs.filter(
    (s) => s.status === "active" || s.status === "pending_confirmation"
  ).length;

  return {
    refundPairsNetted,
    subscriptionsDetected,
    openAnomaliesCount,
  };
}

export async function recomputeAnomaliesForUser(userId: string): Promise<number> {
  const userSubs = await db
    .select()
    .from(subscriptions)
    .where(eq(subscriptions.userId, userId));

  const existingAnomalies = await db
    .select()
    .from(anomalies)
    .where(eq(anomalies.userId, userId));

  // Keep track of anomalies the user explicitly dismissed so they don't pop back up
  const dismissedKeys = new Set<string>(
    existingAnomalies
      .filter((a) => a.status === "dismissed")
      .map((a) => `${a.subscriptionId}:${a.type}`)
  );

  // Preserve previously drafted emails attached to open anomalies across recomputations
  const savedDraftsByKey = new Map<
    string,
    { draftedSubject: string | null; draftedEmail: string | null }
  >();
  for (const a of existingAnomalies) {
    if (a.draftedEmail) {
      savedDraftsByKey.set(`${a.subscriptionId}:${a.type}`, {
        draftedSubject: a.draftedSubject ?? null,
        draftedEmail: a.draftedEmail,
      });
    }
  }

  // Remove old open anomalies before generating fresh deterministic set
  await db
    .delete(anomalies)
    .where(and(eq(anomalies.userId, userId), eq(anomalies.status, "open")));

  const newAnomalies: Array<typeof anomalies.$inferInsert> = [];

  // 1) Price Hike (>2% on fixed) & Usage Spike (>25% on variable utility/usage)
  for (const sub of userSubs) {
    if (sub.status === "pending_confirmation" && sub.billingCycle === "annual") {
      if (!dismissedKeys.has(`${sub.id}:potential_annual`)) {
        const amt = Number.parseFloat(sub.currentAmount);
        const monthly = computeMonthlyNormalized(amt, "annual");
        newAnomalies.push({
          userId,
          subscriptionId: sub.id,
          type: "potential_annual",
          severity: "low",
          title: `Potential Annual Renewal — Confirm?`,
          details: `Single ${formatCurrency(amt)} charge detected for ${sub.canonicalName} on ${formatDateShort(sub.lastChargeDate)}. Confirm if this is a recurring annual plan (~${formatCurrency(monthly)}/mo equivalent).`,
          deltaPercent: null,
          monthlySavingsImpact: "0.00",
          relatedSubscriptionNames: null,
          status: "open",
          detectedAt: sub.lastChargeDate,
        });
      }
      continue;
    }

    if (sub.status !== "active") continue;
    if (!sub.previousAmount) continue;

    const curr = Number.parseFloat(sub.currentAmount);
    const prev = Number.parseFloat(sub.previousAmount);
    if (!Number.isFinite(curr) || !Number.isFinite(prev) || prev <= 0) continue;

    const pct = ((curr - prev) / prev) * 100;
    const diffMonthly = computeMonthlyNormalized(Math.max(0, curr - prev), sub.billingCycle);

    if (sub.isVariableUtility || sub.billingCycle === "variable") {
      // Variable Utility/Usage: suppress normal fluctuation noise; only flag > 25% spike
      if (pct > 25 && !dismissedKeys.has(`${sub.id}:usage_spike`)) {
        newAnomalies.push({
          userId,
          subscriptionId: sub.id,
          type: "usage_spike",
          severity: pct >= 40 ? "high" : "medium",
          title: `Usage Spike (+${pct.toFixed(1)}%)`,
          details: `${sub.canonicalName} jumped from ${formatCurrency(prev)} to ${formatCurrency(curr)} (+${formatCurrency(curr - prev)}), exceeding the 25% variable-bill threshold.`,
          deltaPercent: pct.toFixed(2),
          monthlySavingsImpact: diffMonthly.toFixed(2),
          relatedSubscriptionNames: null,
          status: "open",
          detectedAt: sub.lastChargeDate,
        });
      }
    } else {
      // Fixed subscription: flag > 2% silent price hike (filters out minor FX noise)
      if (pct > 2 && !dismissedKeys.has(`${sub.id}:price_hike`)) {
        newAnomalies.push({
          userId,
          subscriptionId: sub.id,
          type: "price_hike",
          severity: pct >= 10 ? "high" : "medium",
          title: `Silent Price Hike (+${pct.toFixed(1)}%)`,
          details: `${sub.canonicalName} increased from ${formatCurrency(prev)} to ${formatCurrency(curr)} (+${formatCurrency(curr - prev)} per billing cycle).`,
          deltaPercent: pct.toFixed(2),
          monthlySavingsImpact: diffMonthly.toFixed(2),
          relatedSubscriptionNames: null,
          status: "open",
          detectedAt: sub.lastChargeDate,
        });
      }
    }
  }

  // 2) Duplicate / Overlap Flag: 2+ active subscriptions sharing a narrow category
  const activeByCategory = new Map<string, Subscription[]>();
  for (const sub of userSubs) {
    if (sub.status !== "active") continue;
    if (!NARROW_OVERLAP_CATEGORIES.has(sub.category)) continue;
    const arr = activeByCategory.get(sub.category) ?? [];
    arr.push(sub);
    activeByCategory.set(sub.category, arr);
  }

  for (const [category, group] of activeByCategory) {
    if (group.length < 2) continue;
    // Sort highest monthly cost first: keep index 0 as "primary", assign savings to redundant N-1 plans
    const sorted = [...group].sort((a, b) => {
      const diff =
        Number.parseFloat(b.monthlyNormalizedAmount) -
        Number.parseFloat(a.monthlyNormalizedAmount);
      if (Math.abs(diff) > 0.001) return diff;
      return a.canonicalName.localeCompare(b.canonicalName);
    });

    for (let i = 1; i < sorted.length; i++) {
      const sub = sorted[i];
      if (dismissedKeys.has(`${sub.id}:overlap`)) continue;
      const peers = sorted.filter((s) => s.id !== sub.id).map((s) => s.canonicalName);
      const subMonthly = Number.parseFloat(sub.monthlyNormalizedAmount);
      newAnomalies.push({
        userId,
        subscriptionId: sub.id,
        type: "overlap",
        severity: group.length >= 3 ? "high" : "medium",
        title: `Overlapping ${category}`,
        details: `You have ${group.length} active ${category} plans. ${sub.canonicalName} (${formatCurrency(subMonthly)}/mo) overlaps with ${peers.join(", ")}.`,
        deltaPercent: null,
        monthlySavingsImpact: subMonthly.toFixed(2),
        relatedSubscriptionNames: peers.join(", "),
        status: "open",
        detectedAt: sub.lastChargeDate,
      });
    }
  }

  if (newAnomalies.length > 0) {
    const hydratedAnomalies = newAnomalies.map((item) => {
      const priorDraft = savedDraftsByKey.get(`${item.subscriptionId}:${item.type}`);
      if (!priorDraft) return item;
      return {
        ...item,
        draftedSubject: priorDraft.draftedSubject,
        draftedEmail: priorDraft.draftedEmail,
      };
    });
    await db.insert(anomalies).values(hydratedAnomalies);
  }

  return newAnomalies.length;
}

export interface DashboardTelemetry {
  kpis: {
    monthlyBurn: number;
    fixedMonthlyBurn: number;
    variableMonthlyBurn: number;
    annualProjection: number;
    potentialMonthlySavings: number;
    potentialAnnualSavings: number;
    realizedMonthlySavings: number;
    realizedAnnualSavings: number;
    activeSubscriptionsCount: number;
    pendingConfirmationsCount: number;
    cancelledSubscriptionsCount: number;
    openAlertsCount: number;
    priceHikesCount: number;
    overlapsCount: number;
    usageSpikesCount: number;
    nettedRefundsCount: number;
    filteredNonSubsCount: number;
  };
  timeline: Array<{
    month: string; // YYYY-MM
    label: string;
    actualSpend: number | null;
    projectedSpend: number | null;
    optimizedSpend: number | null;
    isProjected: boolean;
    anomalyCount: number;
    anomalies: Array<{
      merchant: string;
      type: string;
      title: string;
      amount: number;
    }>;
  }>;
  categories: Array<{
    category: string;
    monthlyAmount: number;
    annualAmount: number;
    percentage: number;
    count: number;
    hasOverlap: boolean;
    color: string;
    merchants: string[];
  }>;
  openAnomalies: Array<
    Anomaly & {
      subscription: {
        id: string;
        canonicalName: string;
        category: string;
        billingCycle: string;
        currentAmount: string;
        previousAmount: string | null;
        monthlyNormalizedAmount: string;
        lastChargeDate: string;
        supportEmail: string | null;
        isVariableUtility: boolean;
        status: string;
      };
    }
  >;
  upcomingRenewals: Array<{
    id: string;
    canonicalName: string;
    category: string;
    billingCycle: string;
    isVariableUtility: boolean;
    currentAmount: number;
    nextExpectedDate: string;
    daysUntil: number;
  }>;
  detectedSubscriptions: Array<
    Subscription & {
      anomalies: Anomaly[];
    }
  >;
  latestBatch: UploadBatch | null;
  totalTransactions: number;
}

export async function getDashboardTelemetry(userId: string): Promise<DashboardTelemetry> {
  const [userSubs, userAnomalies, userTxs, batches] = await Promise.all([
    db
      .select()
      .from(subscriptions)
      .where(eq(subscriptions.userId, userId))
      .orderBy(desc(subscriptions.monthlyNormalizedAmount)),
    db
      .select()
      .from(anomalies)
      .where(and(eq(anomalies.userId, userId), eq(anomalies.status, "open")))
      .orderBy(desc(anomalies.monthlySavingsImpact), desc(anomalies.detectedAt)),
    db
      .select()
      .from(transactions)
      .where(eq(transactions.userId, userId))
      .orderBy(asc(transactions.txDate)),
    db
      .select()
      .from(uploadBatches)
      .where(eq(uploadBatches.userId, userId))
      .orderBy(desc(uploadBatches.createdAt))
      .limit(1),
  ]);

  const subMap = new Map<string, Subscription>(userSubs.map((s) => [s.id, s]));
  const activeSubs = userSubs.filter((s) => s.status === "active");
  const pendingSubs = userSubs.filter((s) => s.status === "pending_confirmation");
  const cancelledSubs = userSubs.filter((s) => s.status === "cancelled");

  let fixedMonthlyBurn = 0;
  let variableMonthlyBurn = 0;
  for (const s of activeSubs) {
    const m = Number.parseFloat(s.monthlyNormalizedAmount) || 0;
    if (s.isVariableUtility || s.billingCycle === "variable") {
      variableMonthlyBurn += m;
    } else {
      fixedMonthlyBurn += m;
    }
  }
  const monthlyBurn = Math.round((fixedMonthlyBurn + variableMonthlyBurn) * 100) / 100;
  fixedMonthlyBurn = Math.round(fixedMonthlyBurn * 100) / 100;
  variableMonthlyBurn = Math.round(variableMonthlyBurn * 100) / 100;
  const annualProjection = Math.round(monthlyBurn * 12 * 100) / 100;

  let potentialMonthlySavings = 0;
  for (const a of userAnomalies) {
    potentialMonthlySavings += Number.parseFloat(a.monthlySavingsImpact) || 0;
  }
  potentialMonthlySavings = Math.round(potentialMonthlySavings * 100) / 100;
  const potentialAnnualSavings = Math.round(potentialMonthlySavings * 12 * 100) / 100;

  let realizedMonthlySavings = 0;
  for (const s of cancelledSubs) {
    realizedMonthlySavings += Number.parseFloat(s.monthlyNormalizedAmount) || 0;
  }
  realizedMonthlySavings = Math.round(realizedMonthlySavings * 100) / 100;
  const realizedAnnualSavings = Math.round(realizedMonthlySavings * 12 * 100) / 100;

  const priceHikesCount = userAnomalies.filter((a) => a.type === "price_hike").length;
  const overlapsCount = userAnomalies.filter((a) => a.type === "overlap").length;
  const usageSpikesCount = userAnomalies.filter((a) => a.type === "usage_spike").length;

  const nettedRefundsCount = Math.floor(userTxs.filter((t) => t.isRefundNetted).length / 2);
  const filteredNonSubsCount = userTxs.filter(
    (t) => !t.isRefundNetted && !t.subscriptionId && Number.parseFloat(t.amount) > 0
  ).length;

  // ---- Build Category Breakdown ----
  const catMap = new Map<
    string,
    { amount: number; count: number; merchants: string[] }
  >();
  for (const s of activeSubs) {
    const curr = catMap.get(s.category) ?? { amount: 0, count: 0, merchants: [] };
    curr.amount += Number.parseFloat(s.monthlyNormalizedAmount) || 0;
    curr.count += 1;
    curr.merchants.push(s.canonicalName);
    catMap.set(s.category, curr);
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

  // ---- Build Historical + Projected Burn-Rate Timeline ----
  const activeOrCancelledSubIds = new Set(
    userSubs.filter((s) => s.status === "active" || s.status === "cancelled").map((s) => s.id)
  );
  const spendByMonth = new Map<string, number>();
  const actualTxMonths = new Set<string>();

  for (const tx of userTxs) {
    if (tx.isRefundNetted) continue;
    const amt = Number.parseFloat(tx.amount);
    if (amt <= 0) continue;
    if (!tx.subscriptionId || !activeOrCancelledSubIds.has(tx.subscriptionId)) continue;
    const sub = subMap.get(tx.subscriptionId);
    const ym = tx.txDate.slice(0, 7);
    actualTxMonths.add(ym);
    const [ty, tm] = ym.split("-").map(Number);
    if (sub && sub.billingCycle === "quarterly") {
      // Spread quarterly billing evenly across the 3-month cycle (backwards 2 months + billing month)
      const perMonth = amt / 3;
      for (let k = 0; k < 3; k++) {
        const dt = new Date(Date.UTC(ty, tm - 1 - k, 1));
        const kym = `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}`;
        spendByMonth.set(kym, (spendByMonth.get(kym) ?? 0) + perMonth);
      }
    } else if (sub && sub.billingCycle === "annual") {
      // Amortize annual charge backwards & forwards across nearby months; anchor stays on actualTxMonths
      const perMonth = amt / 12;
      for (let k = 0; k < 12; k++) {
        const dt = new Date(Date.UTC(ty, tm - 1 + k, 1));
        const kym = `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}`;
        spendByMonth.set(kym, (spendByMonth.get(kym) ?? 0) + perMonth);
      }
    } else {
      spendByMonth.set(ym, (spendByMonth.get(ym) ?? 0) + amt);
    }
  }

  const now = new Date();
  const currentYm = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`;

  // Determine anchor month from actual transaction months (never future amortized months)
  const sortedDataMonths = Array.from(actualTxMonths).sort();
  const anchorYm =
    sortedDataMonths.length > 0 ? sortedDataMonths[sortedDataMonths.length - 1] : currentYm;
  const [anchorY, anchorM] = anchorYm.split("-").map(Number);

  // Map anomaly markers by YYYY-MM (price_hike, usage_spike, potential_annual)
  const anomaliesByMonth = new Map<
    string,
    Array<{ merchant: string; type: string; title: string; amount: number }>
  >();
  for (const a of userAnomalies) {
    if (a.type === "overlap") continue;
    const sub = subMap.get(a.subscriptionId);
    if (!sub) continue;
    const ym = a.detectedAt.slice(0, 7);
    const arr = anomaliesByMonth.get(ym) ?? [];
    arr.push({
      merchant: sub.canonicalName,
      type: a.type,
      title: a.title,
      amount: Number.parseFloat(sub.currentAmount) || 0,
    });
    anomaliesByMonth.set(ym, arr);
  }

  // Also detect historical mid-series price increases in transactions for richer timeline markers
  for (const sub of activeSubs) {
    if (sub.isVariableUtility) continue;
    const subTxs = userTxs
      .filter((t) => t.subscriptionId === sub.id && !t.isRefundNetted && Number.parseFloat(t.amount) > 0)
      .sort((a, b) => a.txDate.localeCompare(b.txDate));
    for (let i = 1; i < subTxs.length; i++) {
      const p = Number.parseFloat(subTxs[i - 1].amount);
      const c = Number.parseFloat(subTxs[i].amount);
      if (p > 0 && (c - p) / p > 0.02) {
        const ym = subTxs[i].txDate.slice(0, 7);
        const pct = (((c - p) / p) * 100).toFixed(1);
        const existing = anomaliesByMonth.get(ym) ?? [];
        if (!existing.some((e) => e.merchant === sub.canonicalName && e.type === "price_hike")) {
          existing.push({
            merchant: sub.canonicalName,
            type: "price_hike",
            title: `Price Hike (+${pct}%)`,
            amount: c,
          });
          anomaliesByMonth.set(ym, existing);
        }
      }
    }
  }

  // Build 6 historical months + 6 projected months (12 total points)
  const timeline: DashboardTelemetry["timeline"] = [];
  const optimizedMonthly = Math.max(
    0,
    Math.round((monthlyBurn - potentialMonthlySavings) * 100) / 100
  );

  for (let offset = -5; offset <= 6; offset++) {
    const dt = new Date(Date.UTC(anchorY, anchorM - 1 + offset, 1));
    const ym = `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}`;
    const label = formatMonthLabel(ym);
    const monthAnomalies = anomaliesByMonth.get(ym) ?? [];

    if (offset < 0) {
      const rawVal = spendByMonth.get(ym);
      const actual =
        rawVal !== undefined
          ? Math.round(rawVal * 100) / 100
          : sortedDataMonths.length === 0 && monthlyBurn > 0
            ? monthlyBurn
            : 0;
      timeline.push({
        month: ym,
        label,
        actualSpend: actual > 0 ? actual : sortedDataMonths.length > 0 ? 0 : null,
        projectedSpend: null,
        optimizedSpend: null,
        isProjected: false,
        anomalyCount: monthAnomalies.length,
        anomalies: monthAnomalies,
      });
    } else if (offset === 0) {
      const rawVal = spendByMonth.get(ym);
      const actual =
        monthlyBurn > 0
          ? Math.max(Math.round((rawVal ?? 0) * 100) / 100, monthlyBurn)
          : Math.round((rawVal ?? 0) * 100) / 100;
      timeline.push({
        month: ym,
        label,
        actualSpend: actual,
        projectedSpend: monthlyBurn,
        optimizedSpend: optimizedMonthly,
        isProjected: false,
        anomalyCount: monthAnomalies.length,
        anomalies: monthAnomalies,
      });
    } else {
      timeline.push({
        month: ym,
        label,
        actualSpend: null,
        projectedSpend: monthlyBurn,
        optimizedSpend: optimizedMonthly,
        isProjected: true,
        anomalyCount: 0,
        anomalies: [],
      });
    }
  }

  // ---- Enrich open anomalies ----
  const severityRank: Record<string, number> = { high: 3, medium: 2, low: 1 };
  const openAnomalies = userAnomalies
    .map((a) => {
      const sub = subMap.get(a.subscriptionId);
      if (!sub) return null;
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
    .filter((x): x is NonNullable<typeof x> => x !== null)
    .sort((a, b) => {
      const r = (severityRank[b.severity] ?? 0) - (severityRank[a.severity] ?? 0);
      if (r !== 0) return r;
      return Number.parseFloat(b.monthlySavingsImpact) - Number.parseFloat(a.monthlySavingsImpact);
    });

  // ---- Upcoming Renewals ----
  const todayIso = now.toISOString().slice(0, 10);
  const upcomingRenewals = activeSubs
    .filter((s) => Boolean(s.nextExpectedDate))
    .map((s) => ({
      id: s.id,
      canonicalName: s.canonicalName,
      category: s.category,
      billingCycle: s.billingCycle,
      isVariableUtility: s.isVariableUtility,
      currentAmount: Number.parseFloat(s.currentAmount) || 0,
      nextExpectedDate: s.nextExpectedDate!,
      daysUntil: daysBetween(todayIso, s.nextExpectedDate!),
    }))
    .sort((a, b) => a.nextExpectedDate.localeCompare(b.nextExpectedDate))
    .slice(0, 8);

  return {
    kpis: {
      monthlyBurn,
      fixedMonthlyBurn,
      variableMonthlyBurn,
      annualProjection,
      potentialMonthlySavings,
      potentialAnnualSavings,
      realizedMonthlySavings,
      realizedAnnualSavings,
      activeSubscriptionsCount: activeSubs.length,
      pendingConfirmationsCount: pendingSubs.length,
      cancelledSubscriptionsCount: cancelledSubs.length,
      openAlertsCount: openAnomalies.length,
      priceHikesCount,
      overlapsCount,
      usageSpikesCount,
      nettedRefundsCount,
      filteredNonSubsCount,
    },
    timeline,
    categories,
    openAnomalies,
    upcomingRenewals,
    detectedSubscriptions: userSubs
      .filter((s) => s.status !== "dismissed")
      .map((s) => ({
        ...s,
        anomalies: userAnomalies.filter((a) => a.subscriptionId === s.id),
      })),
    latestBatch: batches[0] ?? null,
    totalTransactions: userTxs.length,
  };
}
