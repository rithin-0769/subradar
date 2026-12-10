export const maxDuration = 60;
export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { z } from "zod";
import { getSessionUser } from "@/lib/auth";
import { normalizeDateToIso } from "@/lib/sanitizer";
import { getDashboardTelemetry, ingestTransactionsForUser } from "@/lib/pipeline";
import type { RawParsedRow } from "@/lib/parser";

const transactionItemSchema = z
  .object({
    date: z.string().min(1, "Transaction date is required"),
    raw_description: z.string().min(1).max(300).optional(),
    description: z.string().min(1).max(300).optional(),
    amount_cents: z.number().int().min(-100_000_000).max(100_000_000).optional(),
    amount: z.number().finite().min(-1_000_000).max(1_000_000).optional(),
    pii_redacted: z.boolean().optional(),
  })
  .refine((row) => Boolean(row.raw_description ?? row.description), {
    message: "Each transaction must include raw_description.",
  })
  .refine(
    (row) =>
      (typeof row.amount_cents === "number" && row.amount_cents !== 0) ||
      (typeof row.amount === "number" && row.amount !== 0),
    {
      message: "Each transaction must include a non-zero amount_cents (or amount).",
    }
  );

const analyzeRequestSchema = z.object({
  transactions: z
    .array(transactionItemSchema)
    .min(1, "Provide at least one sanitized transaction.")
    .max(5000, "Maximum 5,000 transactions per batch."),
  fileName: z.string().trim().min(1).max(180).optional().default("browser_upload.csv"),
  fileType: z.enum(["csv", "pdf", "demo"]).optional().default("csv"),
  clientPiiRedactedCount: z.number().int().min(0).max(50000).optional().default(0),
});

/**
 * POST /api/analyze
 * Accepts a client-sanitized JSON transaction array (with integer `amount_cents`),
 * computes deterministic SHA-256 dedup hashes (`ON CONFLICT DO NOTHING`),
 * batches deduplicated unique merchant descriptors through the structured-JSON LLM agent,
 * and runs the deterministic refund-netting, recurrence, price-hike, and overlap engine.
 */
export async function POST(req: Request) {
  try {
    const user = await getSessionUser();
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    let rawBody: unknown;
    try {
      rawBody = await req.json();
    } catch {
      return NextResponse.json({ error: "Invalid JSON request body." }, { status: 400 });
    }

    // Allow either { transactions: [...] } or a top-level [...] array
    const normalizedInput = Array.isArray(rawBody)
      ? { transactions: rawBody }
      : rawBody;

    const parsed = analyzeRequestSchema.safeParse(normalizedInput);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? "Invalid transaction payload." },
        { status: 400 }
      );
    }

    const rows: RawParsedRow[] = [];
    let skippedRows = 0;

    for (const item of parsed.data.transactions) {
      const isoDate = normalizeDateToIso(item.date);
      const desc = (item.raw_description ?? item.description ?? "").trim();
      const amountCents =
        typeof item.amount_cents === "number"
          ? Math.round(item.amount_cents)
          : Math.round((item.amount ?? 0) * 100);

      if (!isoDate || !desc || !Number.isFinite(amountCents) || amountCents === 0) {
        skippedRows++;
        continue;
      }

      rows.push({
        date: isoDate,
        description: desc,
        amount: amountCents / 100,
        amountCents,
        piiRedacted: Boolean(item.pii_redacted),
      });
    }

    if (rows.length === 0) {
      return NextResponse.json(
        {
          error:
            "No valid transactions remained after date and amount_cents validation. Check your column mapping.",
          skippedRows,
        },
        { status: 422 }
      );
    }

    const summary = await ingestTransactionsForUser({
      userId: user.id,
      fileName: parsed.data.fileName,
      fileType: parsed.data.fileType,
      rows,
      clientPiiRedactedCount: parsed.data.clientPiiRedactedCount,
    });

    const telemetry = await getDashboardTelemetry(user.id);

    return NextResponse.json(
      {
        summary,
        skippedRows,
        dedup_hash_algorithm: "sha256",
        telemetry,
      },
      { status: 201 }
    );
  } catch (err) {
    console.error("POST /api/analyze error:", err);
    return NextResponse.json(
      { error: "Failed to analyze transactions." },
      { status: 500 }
    );
  }
}
