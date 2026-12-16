import { NextResponse } from "next/server";
import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { subscriptions, transactions } from "@/db/schema";
import { getSessionUser } from "@/lib/auth";
import { getStaticDemoBundle, STATIC_DEMO_USER } from "@/lib/demoData";
import { recomputeAnomaliesForUser } from "@/lib/pipeline";
import {
  computeMonthlyNormalized,
  computeNextExpectedDate,
  SUBSCRIPTION_CATEGORIES,
} from "@/lib/utils";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    const user = await getSessionUser();
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { searchParams } = new URL(req.url);
    const filter = searchParams.get("filter") ?? "all";
    const search = (searchParams.get("search") ?? "").trim().toLowerCase();

    const rows =
      user.id === STATIC_DEMO_USER.id
        ? getStaticDemoBundle().transactions
        : await db
            .select()
            .from(transactions)
            .where(eq(transactions.userId, user.id))
            .orderBy(desc(transactions.txDate), desc(transactions.createdAt))
            .limit(500);

    const counts = {
      all: rows.length,
      subscription: rows.filter((r) => Boolean(r.subscriptionId) && !r.isRefundNetted).length,
      non_subscription: rows.filter((r) => !r.subscriptionId && !r.isRefundNetted).length,
      netted_refund: rows.filter((r) => r.isRefundNetted).length,
      pii_redacted: rows.filter((r) => r.piiRedacted).length,
    };

    const filtered = rows.filter((r) => {
      if (filter === "subscription" && !(r.subscriptionId && !r.isRefundNetted)) return false;
      if (filter === "non_subscription" && !(!r.subscriptionId && !r.isRefundNetted)) return false;
      if (filter === "netted_refund" && !r.isRefundNetted) return false;
      if (filter === "pii_redacted" && !r.piiRedacted) return false;
      if (search) {
        const hay = `${r.rawDescription} ${r.canonicalName} ${r.category}`.toLowerCase();
        if (!hay.includes(search)) return false;
      }
      return true;
    });

    return NextResponse.json({ transactions: filtered, counts });
  } catch (err) {
    console.error("GET /api/transactions error:", err);
    return NextResponse.json({ error: "Failed to load transactions." }, { status: 500 });
  }
}

const promoteSchema = z.object({
  transactionId: z.string().uuid(),
  billingCycle: z.enum(["monthly", "quarterly", "annual", "variable"]).default("monthly"),
  category: z.enum(SUBSCRIPTION_CATEGORIES).optional(),
});

/**
 * Promotes a filtered non-subscription transaction into a tracked subscription.
 */
export async function POST(req: Request) {
  try {
    const user = await getSessionUser();
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await req.json();
    const parsed = promoteSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid request." }, { status: 400 });
    }

    const [tx] = await db
      .select()
      .from(transactions)
      .where(
        and(eq(transactions.id, parsed.data.transactionId), eq(transactions.userId, user.id))
      )
      .limit(1);

    if (!tx) {
      return NextResponse.json({ error: "Transaction not found." }, { status: 404 });
    }

    const amt = Math.abs(Number.parseFloat(tx.amount));
    const category =
      parsed.data.category ??
      ((SUBSCRIPTION_CATEGORIES as readonly string[]).includes(tx.category)
        ? tx.category
        : "Other");
    const cycle = parsed.data.billingCycle;
    const isVar = cycle === "variable";

    const existing = await db
      .select()
      .from(subscriptions)
      .where(
        and(
          eq(subscriptions.userId, user.id),
          eq(subscriptions.canonicalName, tx.canonicalName)
        )
      )
      .limit(1);

    if (existing.length > 0) {
      const [updated] = await db
        .update(subscriptions)
        .set({ status: "active", updatedAt: new Date() })
        .where(eq(subscriptions.id, existing[0].id))
        .returning();
      await db
        .update(transactions)
        .set({ subscriptionId: updated.id })
        .where(and(eq(transactions.id, tx.id), eq(transactions.userId, user.id)));
      await recomputeAnomaliesForUser(user.id);
      return NextResponse.json({ subscription: updated });
    }

    const [created] = await db
      .insert(subscriptions)
      .values({
        userId: user.id,
        canonicalName: tx.canonicalName,
        category,
        billingCycle: cycle,
        isVariableUtility: isVar,
        isManual: true,
        userOverriddenCategory: true,
        userOverriddenVariable: isVar,
        currentAmount: amt.toFixed(2),
        previousAmount: null,
        monthlyNormalizedAmount: computeMonthlyNormalized(amt, cycle).toFixed(2),
        lastChargeDate: tx.txDate,
        nextExpectedDate: computeNextExpectedDate(tx.txDate, cycle),
        status: "active",
        confidenceScore: 100,
        transactionCount: 1,
        sampleDescriptor: tx.rawDescription,
        supportEmail: tx.supportEmailHint ?? null,
      })
      .returning();

    await db
      .update(transactions)
      .set({ subscriptionId: created.id })
      .where(and(eq(transactions.id, tx.id), eq(transactions.userId, user.id)));

    await recomputeAnomaliesForUser(user.id);

    return NextResponse.json({ subscription: created }, { status: 201 });
  } catch (err) {
    console.error("POST /api/transactions error:", err);
    return NextResponse.json({ error: "Failed to track transaction." }, { status: 500 });
  }
}
