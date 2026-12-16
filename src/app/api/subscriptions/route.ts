import { NextResponse } from "next/server";
import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { anomalies, subscriptions } from "@/db/schema";
import { getSessionUser } from "@/lib/auth";
import { getStaticDemoBundle, STATIC_DEMO_USER } from "@/lib/demoData";
import { recomputeAnomaliesForUser } from "@/lib/pipeline";
import { normalizeDateToIso } from "@/lib/sanitizer";
import {
  computeMonthlyNormalized,
  computeNextExpectedDate,
  SUBSCRIPTION_CATEGORIES,
} from "@/lib/utils";

export const dynamic = "force-dynamic";

const createSubSchema = z.object({
  canonicalName: z.string().trim().min(1, "Merchant name is required").max(80),
  category: z.enum(SUBSCRIPTION_CATEGORIES),
  billingCycle: z.enum(["monthly", "quarterly", "annual", "variable"]),
  isVariableUtility: z.boolean().optional().default(false),
  currentAmount: z.coerce.number().positive("Amount must be greater than 0").max(100000),
  previousAmount: z.coerce.number().positive().max(100000).nullable().optional(),
  lastChargeDate: z.string().min(1, "Last charge date is required"),
  supportEmail: z.string().trim().email().optional().or(z.literal("")),
  notes: z.string().trim().max(500).optional(),
});

export async function GET(req: Request) {
  try {
    const user = await getSessionUser();
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { searchParams } = new URL(req.url);
    const statusFilter = searchParams.get("status") ?? "all";
    const categoryFilter = searchParams.get("category") ?? "all";
    const search = (searchParams.get("search") ?? "").trim().toLowerCase();

    const [subs, userAnomalies] =
      user.id === STATIC_DEMO_USER.id
        ? (() => {
            const demo = getStaticDemoBundle();
            return [demo.subscriptions, demo.anomalies.filter((a) => a.status === "open")] as const;
          })()
        : await Promise.all([
            db
              .select()
              .from(subscriptions)
              .where(eq(subscriptions.userId, user.id))
              .orderBy(desc(subscriptions.monthlyNormalizedAmount)),
            db
              .select()
              .from(anomalies)
              .where(and(eq(anomalies.userId, user.id), eq(anomalies.status, "open"))),
          ]);

    const anomaliesBySub = new Map<string, typeof userAnomalies>();
    for (const a of userAnomalies) {
      const arr = anomaliesBySub.get(a.subscriptionId) ?? [];
      arr.push(a);
      anomaliesBySub.set(a.subscriptionId, arr);
    }

    // Track peer names per active category for rich overlap display
    const categoryPeers = new Map<string, string[]>();
    for (const s of subs) {
      if (s.status !== "active") continue;
      const arr = categoryPeers.get(s.category) ?? [];
      arr.push(s.canonicalName);
      categoryPeers.set(s.category, arr);
    }

    const enriched = subs.map((s) => ({
      ...s,
      anomalies: anomaliesBySub.get(s.id) ?? [],
      categoryPeers: (categoryPeers.get(s.category) ?? []).filter(
        (n) => n !== s.canonicalName
      ),
    }));

    const filtered = enriched.filter((s) => {
      if (statusFilter === "active" && s.status !== "active") return false;
      if (statusFilter === "cancelled" && s.status !== "cancelled") return false;
      if (statusFilter === "pending_confirmation" && s.status !== "pending_confirmation")
        return false;
      if (statusFilter === "flagged" && s.anomalies.length === 0) return false;
      if (statusFilter === "variable" && !(s.isVariableUtility || s.billingCycle === "variable"))
        return false;
      if (statusFilter === "all" && s.status === "dismissed") return false;
      if (categoryFilter !== "all" && s.category !== categoryFilter) return false;
      if (search) {
        const hay =
          `${s.canonicalName} ${s.category} ${s.sampleDescriptor ?? ""} ${s.notes ?? ""}`.toLowerCase();
        if (!hay.includes(search)) return false;
      }
      return true;
    });

    return NextResponse.json({
      subscriptions: filtered,
      counts: {
        all: enriched.filter((s) => s.status !== "dismissed").length,
        active: enriched.filter((s) => s.status === "active").length,
        flagged: enriched.filter((s) => s.anomalies.length > 0).length,
        pending_confirmation: enriched.filter((s) => s.status === "pending_confirmation").length,
        variable: enriched.filter(
          (s) => s.status !== "dismissed" && (s.isVariableUtility || s.billingCycle === "variable")
        ).length,
        cancelled: enriched.filter((s) => s.status === "cancelled").length,
      },
    });
  } catch (err) {
    console.error("GET /api/subscriptions error:", err);
    return NextResponse.json({ error: "Failed to load subscriptions." }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const user = await getSessionUser();
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await req.json();
    const parsed = createSubSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? "Invalid subscription payload" },
        { status: 400 }
      );
    }

    const isoDate = normalizeDateToIso(parsed.data.lastChargeDate);
    if (!isoDate) {
      return NextResponse.json({ error: "Invalid last charge date." }, { status: 400 });
    }

    const isVar = parsed.data.isVariableUtility || parsed.data.billingCycle === "variable";
    const cycle = isVar ? "variable" : parsed.data.billingCycle;
    const monthlyNorm = computeMonthlyNormalized(parsed.data.currentAmount, cycle);
    const nextExpected = computeNextExpectedDate(isoDate, cycle);

    // Check duplicate canonicalName for this user
    const existing = await db
      .select({ id: subscriptions.id })
      .from(subscriptions)
      .where(
        and(
          eq(subscriptions.userId, user.id),
          eq(subscriptions.canonicalName, parsed.data.canonicalName)
        )
      )
      .limit(1);

    if (existing.length > 0) {
      return NextResponse.json(
        {
          error: `A subscription named "${parsed.data.canonicalName}" already exists. Edit the existing entry instead.`,
        },
        { status: 409 }
      );
    }

    const slug =
      parsed.data.canonicalName.toLowerCase().replace(/[^a-z0-9]/g, "") || "merchant";

    const [created] = await db
      .insert(subscriptions)
      .values({
        userId: user.id,
        canonicalName: parsed.data.canonicalName,
        category: parsed.data.category,
        billingCycle: cycle,
        isVariableUtility: isVar,
        isManual: true,
        userOverriddenCategory: true,
        userOverriddenVariable: true,
        currentAmount: parsed.data.currentAmount.toFixed(2),
        previousAmount:
          parsed.data.previousAmount != null ? parsed.data.previousAmount.toFixed(2) : null,
        monthlyNormalizedAmount: monthlyNorm.toFixed(2),
        lastChargeDate: isoDate,
        nextExpectedDate: nextExpected,
        status: "active",
        confidenceScore: 100,
        transactionCount: 1,
        sampleDescriptor: "MANUAL ENTRY (CASH / UPI / CARD)",
        supportEmail: parsed.data.supportEmail || `support@${slug}.com`,
        notes: parsed.data.notes || null,
      })
      .returning();

    await recomputeAnomaliesForUser(user.id);

    return NextResponse.json({ subscription: created }, { status: 201 });
  } catch (err) {
    console.error("POST /api/subscriptions error:", err);
    return NextResponse.json({ error: "Failed to add subscription." }, { status: 500 });
  }
}
