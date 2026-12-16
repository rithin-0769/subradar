import { NextResponse } from "next/server";
import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { actionDrafts, anomalies, subscriptions } from "@/db/schema";
import { getSessionUser } from "@/lib/auth";
import { getStaticDemoBundle, STATIC_DEMO_USER } from "@/lib/demoData";
import { draftActionEmail } from "@/lib/merchant-agent";

export const dynamic = "force-dynamic";

const draftSchema = z.object({
  subscriptionId: z.string().uuid("Invalid subscription ID"),
  actionType: z.enum(["cancel", "refund", "downgrade"]).default("cancel"),
  tone: z.enum(["polite", "firm", "concise"]).default("polite"),
});

export async function GET(req: Request) {
  try {
    const user = await getSessionUser();
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    if (user.id === STATIC_DEMO_USER.id) {
      return NextResponse.json({ drafts: [] });
    }

    const { searchParams } = new URL(req.url);
    const subId = searchParams.get("subscriptionId");

    const rows = await db
      .select({
        draft: actionDrafts,
        canonicalName: subscriptions.canonicalName,
        category: subscriptions.category,
      })
      .from(actionDrafts)
      .innerJoin(subscriptions, eq(actionDrafts.subscriptionId, subscriptions.id))
      .where(
        subId && z.string().uuid().safeParse(subId).success
          ? and(eq(actionDrafts.userId, user.id), eq(actionDrafts.subscriptionId, subId))
          : eq(actionDrafts.userId, user.id)
      )
      .orderBy(desc(actionDrafts.createdAt))
      .limit(40);

    return NextResponse.json({
      drafts: rows.map((r) => ({
        ...r.draft,
        canonicalName: r.canonicalName,
        category: r.category,
      })),
    });
  } catch (err) {
    console.error("GET /api/actions/draft error:", err);
    return NextResponse.json({ error: "Failed to load email drafts." }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const user = await getSessionUser();
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    if (user.id === STATIC_DEMO_USER.id) {
      return NextResponse.json({ drafts: [] });
    }

    const body = await req.json();
    const parsed = draftSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? "Invalid draft request" },
        { status: 400 }
      );
    }

    let sub;
    let subAnomalies;

    if (user.id === STATIC_DEMO_USER.id) {
      const demo = getStaticDemoBundle();
      sub = demo.subscriptions.find((s) => s.id === parsed.data.subscriptionId);
      subAnomalies = demo.anomalies
        .filter((a) => a.subscriptionId === parsed.data.subscriptionId)
        .slice(0, 2);
    } else {
      const [dbSub] = await db
        .select()
        .from(subscriptions)
        .where(
          and(eq(subscriptions.id, parsed.data.subscriptionId), eq(subscriptions.userId, user.id))
        )
        .limit(1);
      sub = dbSub;
      subAnomalies = sub
        ? await db
            .select()
            .from(anomalies)
            .where(
              and(
                eq(anomalies.userId, user.id),
                eq(anomalies.subscriptionId, sub.id),
                eq(anomalies.status, "open")
              )
            )
            .limit(2)
        : [];
    }

    if (!sub) {
      return NextResponse.json({ error: "Subscription not found." }, { status: 404 });
    }

    const anomalySummary =
      subAnomalies.length > 0
        ? subAnomalies
            .map((a) =>
              a.relatedSubscriptionNames
                ? `overlapping with ${a.relatedSubscriptionNames}`
                : a.title
            )
            .join("; ")
        : undefined;

    const fallbackSlug = sub.canonicalName.toLowerCase().replace(/[^a-z0-9]/g, "") || "support";
    const recipient = sub.supportEmail || `support@${fallbackSlug}.com`;

    const generated = await draftActionEmail({
      merchantName: sub.canonicalName,
      category: sub.category,
      actionType: parsed.data.actionType,
      tone: parsed.data.tone,
      currentAmount: Number.parseFloat(sub.currentAmount),
      previousAmount: sub.previousAmount ? Number.parseFloat(sub.previousAmount) : null,
      billingCycle: sub.billingCycle === "variable" ? "monthly" : sub.billingCycle,
      lastChargeDate: sub.lastChargeDate,
      recipientEmail: recipient,
      userName: user.isDemo ? "Aarav Sharma" : user.name,
      userEmail: user.isDemo ? "aarav.sharma@example.in" : user.email,
      anomalySummary,
    });

    if (user.id === STATIC_DEMO_USER.id) {
      return NextResponse.json(
        {
          draft: {
            id: `demo-draft-${Date.now()}`,
            userId: user.id,
            subscriptionId: sub.id,
            actionType: parsed.data.actionType,
            tone: parsed.data.tone,
            recipientEmail: generated.recipientEmail,
            subject: generated.subject,
            body: generated.body,
            engineMode: generated.engineMode,
            createdAt: new Date().toISOString(),
            canonicalName: sub.canonicalName,
            category: sub.category,
          },
        },
        { status: 201 }
      );
    }

    const [saved] = await db
      .insert(actionDrafts)
      .values({
        userId: user.id,
        subscriptionId: sub.id,
        actionType: parsed.data.actionType,
        tone: parsed.data.tone,
        recipientEmail: generated.recipientEmail,
        subject: generated.subject,
        body: generated.body,
        engineMode: generated.engineMode,
      })
      .returning();

    return NextResponse.json(
      {
        draft: {
          ...saved,
          canonicalName: sub.canonicalName,
          category: sub.category,
        },
      },
      { status: 201 }
    );
  } catch (err) {
    console.error("POST /api/actions/draft error:", err);
    return NextResponse.json({ error: "Failed to generate email draft." }, { status: 500 });
  }
}
