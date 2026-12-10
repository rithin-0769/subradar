import { NextResponse } from "next/server";
import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { actionDrafts, anomalies, subscriptions, transactions } from "@/db/schema";
import { getSessionUser } from "@/lib/auth";
import { recomputeAnomaliesForUser } from "@/lib/pipeline";
import { normalizeDateToIso } from "@/lib/sanitizer";
import {
  computeMonthlyNormalized,
  computeNextExpectedDate,
  SUBSCRIPTION_CATEGORIES,
} from "@/lib/utils";

export const dynamic = "force-dynamic";

const uuidSchema = z.string().uuid();

const patchSubSchema = z.object({
  canonicalName: z.string().trim().min(1).max(80).optional(),
  category: z.enum(SUBSCRIPTION_CATEGORIES).optional(),
  billingCycle: z.enum(["monthly", "quarterly", "annual", "variable"]).optional(),
  isVariableUtility: z.boolean().optional(),
  currentAmount: z.coerce.number().positive().max(100000).optional(),
  previousAmount: z.coerce.number().positive().max(100000).nullable().optional(),
  lastChargeDate: z.string().optional(),
  status: z.enum(["active", "cancelled", "pending_confirmation", "dismissed"]).optional(),
  supportEmail: z.string().trim().email().optional().or(z.literal("")),
  notes: z.string().trim().max(500).nullable().optional(),
});

export async function GET(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getSessionUser();
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { id } = await context.params;
    if (!uuidSchema.safeParse(id).success) {
      return NextResponse.json({ error: "Invalid subscription ID." }, { status: 400 });
    }

    const [sub] = await db
      .select()
      .from(subscriptions)
      .where(and(eq(subscriptions.id, id), eq(subscriptions.userId, user.id)))
      .limit(1);

    if (!sub) {
      return NextResponse.json({ error: "Subscription not found." }, { status: 404 });
    }

    const [subTxs, subAnomalies, subDrafts] = await Promise.all([
      db
        .select()
        .from(transactions)
        .where(and(eq(transactions.userId, user.id), eq(transactions.subscriptionId, sub.id)))
        .orderBy(desc(transactions.txDate)),
      db
        .select()
        .from(anomalies)
        .where(and(eq(anomalies.userId, user.id), eq(anomalies.subscriptionId, sub.id)))
        .orderBy(desc(anomalies.createdAt)),
      db
        .select()
        .from(actionDrafts)
        .where(and(eq(actionDrafts.userId, user.id), eq(actionDrafts.subscriptionId, sub.id)))
        .orderBy(desc(actionDrafts.createdAt)),
    ]);

    return NextResponse.json({
      subscription: sub,
      transactions: subTxs,
      anomalies: subAnomalies,
      drafts: subDrafts,
    });
  } catch (err) {
    console.error("GET /api/subscriptions/[id] error:", err);
    return NextResponse.json({ error: "Failed to load subscription details." }, { status: 500 });
  }
}

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getSessionUser();
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { id } = await context.params;
    if (!uuidSchema.safeParse(id).success) {
      return NextResponse.json({ error: "Invalid subscription ID." }, { status: 400 });
    }

    const [existing] = await db
      .select()
      .from(subscriptions)
      .where(and(eq(subscriptions.id, id), eq(subscriptions.userId, user.id)))
      .limit(1);

    if (!existing) {
      return NextResponse.json({ error: "Subscription not found." }, { status: 404 });
    }

    const body = await req.json();
    const parsed = patchSubSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? "Invalid update payload" },
        { status: 400 }
      );
    }

    const data = parsed.data;
    const nextName = data.canonicalName ?? existing.canonicalName;

    if (nextName !== existing.canonicalName) {
      const conflict = await db
        .select({ id: subscriptions.id })
        .from(subscriptions)
        .where(and(eq(subscriptions.userId, user.id), eq(subscriptions.canonicalName, nextName)))
        .limit(1);
      if (conflict.length > 0 && conflict[0].id !== existing.id) {
        return NextResponse.json(
          { error: `Another subscription named "${nextName}" already exists.` },
          { status: 409 }
        );
      }
    }

    const nextDate = data.lastChargeDate
      ? normalizeDateToIso(data.lastChargeDate)
      : existing.lastChargeDate;
    if (!nextDate) {
      return NextResponse.json({ error: "Invalid last charge date." }, { status: 400 });
    }

    const nextIsVariable =
      data.isVariableUtility !== undefined
        ? data.isVariableUtility
        : data.billingCycle === "variable"
          ? true
          : data.billingCycle !== undefined
            ? false
            : existing.isVariableUtility;

    const nextCycle =
      data.billingCycle ??
      (nextIsVariable
        ? "variable"
        : existing.billingCycle === "variable"
          ? "monthly"
          : existing.billingCycle);

    const nextAmount =
      data.currentAmount !== undefined
        ? data.currentAmount
        : Number.parseFloat(existing.currentAmount);

    const nextPrevAmount =
      data.previousAmount !== undefined
        ? data.previousAmount !== null
          ? data.previousAmount.toFixed(2)
          : null
        : existing.previousAmount;

    const nextMonthlyNorm = computeMonthlyNormalized(nextAmount, nextCycle);
    const nextExpected = computeNextExpectedDate(nextDate, nextCycle);
    const nextStatus = data.status ?? existing.status;

    const cancelledAt =
      nextStatus === "cancelled"
        ? existing.cancelledAt ?? new Date()
        : null;

    const [updated] = await db
      .update(subscriptions)
      .set({
        canonicalName: nextName,
        category: data.category ?? existing.category,
        billingCycle: nextCycle,
        isVariableUtility: nextIsVariable,
        userOverriddenCategory:
          data.category !== undefined ? true : existing.userOverriddenCategory,
        userOverriddenVariable:
          data.isVariableUtility !== undefined || data.billingCycle !== undefined
            ? true
            : existing.userOverriddenVariable,
        currentAmount: nextAmount.toFixed(2),
        previousAmount: nextPrevAmount,
        monthlyNormalizedAmount: nextMonthlyNorm.toFixed(2),
        lastChargeDate: nextDate,
        nextExpectedDate: nextExpected,
        status: nextStatus,
        supportEmail:
          data.supportEmail !== undefined
            ? data.supportEmail || null
            : existing.supportEmail,
        notes: data.notes !== undefined ? data.notes : existing.notes,
        cancelledAt,
        updatedAt: new Date(),
      })
      .where(and(eq(subscriptions.id, id), eq(subscriptions.userId, user.id)))
      .returning();

    // If cancelled or dismissed, mark its open anomalies as resolved before recalculating overlaps
    if (nextStatus === "cancelled" || nextStatus === "dismissed") {
      await db
        .update(anomalies)
        .set({ status: "resolved" })
        .where(
          and(
            eq(anomalies.userId, user.id),
            eq(anomalies.subscriptionId, id),
            eq(anomalies.status, "open")
          )
        );
    }

    await recomputeAnomaliesForUser(user.id);

    return NextResponse.json({ subscription: updated });
  } catch (err) {
    console.error("PATCH /api/subscriptions/[id] error:", err);
    return NextResponse.json({ error: "Failed to update subscription." }, { status: 500 });
  }
}

export async function DELETE(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getSessionUser();
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { id } = await context.params;
    if (!uuidSchema.safeParse(id).success) {
      return NextResponse.json({ error: "Invalid subscription ID." }, { status: 400 });
    }

    const deleted = await db
      .delete(subscriptions)
      .where(and(eq(subscriptions.id, id), eq(subscriptions.userId, user.id)))
      .returning({ id: subscriptions.id });

    if (deleted.length === 0) {
      return NextResponse.json({ error: "Subscription not found." }, { status: 404 });
    }

    await recomputeAnomaliesForUser(user.id);

    return NextResponse.json({ ok: true, id: deleted[0].id });
  } catch (err) {
    console.error("DELETE /api/subscriptions/[id] error:", err);
    return NextResponse.json({ error: "Failed to delete subscription." }, { status: 500 });
  }
}
