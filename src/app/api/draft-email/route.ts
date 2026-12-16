export const maxDuration = 60;
export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { actionDrafts, anomalies, subscriptions } from "@/db/schema";
import { getSessionUser } from "@/lib/auth";
import { getStaticDemoTelemetry, STATIC_DEMO_USER } from "@/lib/demoData";
import { draftActionEmail } from "@/lib/merchant-agent";

const draftEmailSchema = z
  .object({
    subscription_id: z.string().uuid().optional(),
    subscriptionId: z.string().uuid().optional(),
    anomaly_id: z.string().uuid().optional(),
    anomalyId: z.string().uuid().optional(),
    anomaly_type: z
      .enum(["price_hike", "overlap", "usage_spike", "potential_annual"])
      .optional(),
    anomalyType: z
      .enum(["price_hike", "overlap", "usage_spike", "potential_annual"])
      .optional(),
    action_type: z.enum(["cancel", "refund", "downgrade"]).optional(),
    actionType: z.enum(["cancel", "refund", "downgrade"]).optional(),
    tone: z.enum(["polite", "firm", "concise"]).optional().default("polite"),
  })
  .refine((v) => Boolean(v.subscription_id ?? v.subscriptionId), {
    message: "subscription_id is required.",
  });

function resolveDefaultActionType(
  anomalyType?: string
): "cancel" | "refund" | "downgrade" {
  switch (anomalyType) {
    case "price_hike":
      return "refund";
    case "usage_spike":
      return "downgrade";
    case "overlap":
    case "potential_annual":
    default:
      return "cancel";
  }
}

/**
 * POST /api/draft-email
 * Takes `subscription_id` and optional `anomaly_type` / `action_type` / `tone`,
 * generates a concise cancellation, refund, or downgrade email on demand,
 * saves the result to `anomalies.drafted_email` (and `action_drafts` history),
 * and returns the ready-to-send email payload to the modal.
 */
export async function POST(req: Request) {
  try {
    const url = new URL(req.url);
    const isPublicDemoRequest = url.searchParams.get("demo") === "true";
    const user = await getSessionUser();

    if (!user && !isPublicDemoRequest) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    let rawBody: unknown;
    try {
      rawBody = await req.json();
    } catch {
      return NextResponse.json({ error: "Invalid JSON request body." }, { status: 400 });
    }

    const parsed = draftEmailSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? "Invalid draft request." },
        { status: 400 }
      );
    }

    const subId = (parsed.data.subscription_id ?? parsed.data.subscriptionId)!;
    const anomalyIdParam = parsed.data.anomaly_id ?? parsed.data.anomalyId;
    const anomalyTypeParam = parsed.data.anomaly_type ?? parsed.data.anomalyType;
    const explicitAction = parsed.data.action_type ?? parsed.data.actionType;
    const tone = parsed.data.tone;

    // Support unauthenticated or stateless Demo Mode strictly against static demo IDs
    if (!user || user.id === STATIC_DEMO_USER.id) {

      const demoTelemetry = getStaticDemoTelemetry();
      const demoSub = demoTelemetry.detectedSubscriptions.find((s) => s.id === subId);
      if (!demoSub) {
        return NextResponse.json(
          { error: "Demo subscription not found." },
          { status: 404 }
        );
      }

      const matchedDemoAnomaly =
        (anomalyIdParam
          ? demoSub.anomalies.find((a) => a.id === anomalyIdParam)
          : undefined) ??
        (anomalyTypeParam
          ? demoSub.anomalies.find((a) => a.type === anomalyTypeParam)
          : undefined) ??
        demoSub.anomalies[0];

      const actionType =
        explicitAction ??
        resolveDefaultActionType(anomalyTypeParam ?? matchedDemoAnomaly?.type);

      const fallbackSlug =
        demoSub.canonicalName.toLowerCase().replace(/[^a-z0-9]/g, "") || "support";
      const recipient = demoSub.supportEmail || `support@${fallbackSlug}.com`;

      const anomalySummary = matchedDemoAnomaly
        ? matchedDemoAnomaly.relatedSubscriptionNames
          ? `overlapping with ${matchedDemoAnomaly.relatedSubscriptionNames}`
          : matchedDemoAnomaly.title
        : undefined;

      const generated = await draftActionEmail({
        merchantName: demoSub.canonicalName,
        category: demoSub.category,
        actionType,
        tone,
        currentAmount: Number.parseFloat(demoSub.currentAmount),
        previousAmount: demoSub.previousAmount
          ? Number.parseFloat(demoSub.previousAmount)
          : null,
        billingCycle:
          demoSub.billingCycle === "variable" ? "monthly" : demoSub.billingCycle,
        lastChargeDate: demoSub.lastChargeDate,
        recipientEmail: recipient,
        userName: "Aarav Sharma",
        userEmail: "aarav.sharma@example.in",
        anomalySummary,
      });

      const fullDraftedEmail = `Subject: ${generated.subject}\n\n${generated.body}`;

      return NextResponse.json({
        recipient_email: generated.recipientEmail,
        subject: generated.subject,
        body: generated.body,
        drafted_email: fullDraftedEmail,
        anomaly_id: matchedDemoAnomaly?.id ?? null,
        action_type: actionType,
        tone,
        engine_mode: generated.engineMode,
        persisted: false,
      });
    }

    // Authenticated user (either standard account or persistent demo sandbox)
    const [sub] = await db
      .select()
      .from(subscriptions)
      .where(and(eq(subscriptions.id, subId), eq(subscriptions.userId, user.id)))
      .limit(1);

    if (!sub) {
      return NextResponse.json({ error: "Subscription not found." }, { status: 404 });
    }

    const subAnomalies = await db
      .select()
      .from(anomalies)
      .where(and(eq(anomalies.userId, user.id), eq(anomalies.subscriptionId, sub.id)))
      .orderBy(desc(anomalies.createdAt));

    const openAnomalies = subAnomalies.filter((a) => a.status === "open");
    const targetAnomaly =
      (anomalyIdParam
        ? subAnomalies.find((a) => a.id === anomalyIdParam)
        : undefined) ??
      (anomalyTypeParam
        ? openAnomalies.find((a) => a.type === anomalyTypeParam) ??
          subAnomalies.find((a) => a.type === anomalyTypeParam)
        : undefined) ??
      openAnomalies[0] ??
      null;

    const actionType =
      explicitAction ??
      resolveDefaultActionType(anomalyTypeParam ?? targetAnomaly?.type);

    const anomalySummary =
      openAnomalies.length > 0
        ? openAnomalies
            .slice(0, 2)
            .map((a) =>
              a.relatedSubscriptionNames
                ? `overlapping with ${a.relatedSubscriptionNames}`
                : a.title
            )
            .join("; ")
        : undefined;

    const fallbackSlug =
      sub.canonicalName.toLowerCase().replace(/[^a-z0-9]/g, "") || "support";
    const recipient = sub.supportEmail || `support@${fallbackSlug}.com`;

    const generated = await draftActionEmail({
      merchantName: sub.canonicalName,
      category: sub.category,
      actionType,
      tone,
      currentAmount: Number.parseFloat(sub.currentAmount),
      previousAmount: sub.previousAmount ? Number.parseFloat(sub.previousAmount) : null,
      billingCycle: sub.billingCycle === "variable" ? "monthly" : sub.billingCycle,
      lastChargeDate: sub.lastChargeDate,
      recipientEmail: recipient,
      userName: user.isDemo ? "Aarav Sharma" : user.name,
      userEmail: user.isDemo ? "aarav.sharma@example.in" : user.email,
      anomalySummary,
    });

    // Save directly to anomalies.drafted_email & anomalies.drafted_subject when linked to an anomaly
    if (targetAnomaly) {
      await db
        .update(anomalies)
        .set({
          draftedSubject: generated.subject,
          draftedEmail: generated.body,
        })
        .where(
          and(eq(anomalies.id, targetAnomaly.id), eq(anomalies.userId, user.id))
        );
    }

    // Also persist to action_drafts history for the full Action Center workbench
    const [savedDraft] = await db
      .insert(actionDrafts)
      .values({
        userId: user.id,
        subscriptionId: sub.id,
        actionType,
        tone,
        recipientEmail: generated.recipientEmail,
        subject: generated.subject,
        body: generated.body,
        engineMode: generated.engineMode,
      })
      .returning();

    return NextResponse.json(
      {
        recipient_email: generated.recipientEmail,
        subject: generated.subject,
        body: generated.body,
        drafted_email: generated.body,
        anomaly_id: targetAnomaly?.id ?? null,
        action_type: actionType,
        tone,
        engine_mode: generated.engineMode,
        persisted: true,
        draft: {
          ...savedDraft,
          canonicalName: sub.canonicalName,
          category: sub.category,
        },
      },
      { status: 201 }
    );
  } catch (err) {
    console.error("POST /api/draft-email error:", err);
    return NextResponse.json(
      { error: "Failed to generate email draft." },
      { status: 500 }
    );
  }
}
