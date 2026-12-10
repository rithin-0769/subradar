import { NextResponse } from "next/server";
import { desc, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { uploadBatches } from "@/db/schema";
import { getSessionUser } from "@/lib/auth";
import {
  parseCsvWithMapping,
  parsePdfStatement,
  previewCsv,
  type CsvColumnMapping,
} from "@/lib/parser";
import { ingestTransactionsForUser } from "@/lib/pipeline";

export const dynamic = "force-dynamic";

const MAX_FILE_BYTES = 10 * 1024 * 1024; // 10 MB

const mappingSchema = z.object({
  dateColumn: z.string().min(1),
  descriptionColumn: z.string().min(1),
  amountColumn: z.string().optional(),
  debitColumn: z.string().optional(),
  creditColumn: z.string().optional(),
  signConvention: z.enum(["auto", "positive_expense", "negative_expense"]).optional(),
});

export async function GET() {
  try {
    const user = await getSessionUser();
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const batches = await db
      .select()
      .from(uploadBatches)
      .where(eq(uploadBatches.userId, user.id))
      .orderBy(desc(uploadBatches.createdAt))
      .limit(30);

    return NextResponse.json({ batches });
  } catch (err) {
    console.error("GET /api/upload error:", err);
    return NextResponse.json({ error: "Failed to load upload history." }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const user = await getSessionUser();
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const formData = await req.formData();
    const file = formData.get("file");
    if (!(file instanceof File)) {
      return NextResponse.json({ error: "Please attach a CSV or PDF file." }, { status: 400 });
    }
    if (file.size === 0 || file.size > MAX_FILE_BYTES) {
      return NextResponse.json(
        { error: "File must be between 1 byte and 10 MB." },
        { status: 400 }
      );
    }

    const lowerName = file.name.toLowerCase();
    const isPdf = lowerName.endsWith(".pdf") || file.type === "application/pdf";
    const isCsv =
      lowerName.endsWith(".csv") ||
      file.type === "text/csv" ||
      file.type === "application/vnd.ms-excel";

    if (!isPdf && !isCsv) {
      return NextResponse.json(
        { error: "Only .csv and text-based .pdf statements are supported." },
        { status: 400 }
      );
    }

    if (isPdf) {
      const buffer = await file.arrayBuffer();
      const parsed = await parsePdfStatement(buffer);
      if (parsed.rows.length === 0) {
        return NextResponse.json(
          {
            error:
              "No structured transaction rows found in this PDF. Scanned image PDFs are out of scope for MVP — please upload a text-based PDF or CSV export.",
          },
          { status: 422 }
        );
      }

      const summary = await ingestTransactionsForUser({
        userId: user.id,
        fileName: file.name,
        fileType: "pdf",
        rows: parsed.rows,
      });

      return NextResponse.json({ summary }, { status: 201 });
    }

    // CSV ingestion
    const csvText = await file.text();
    const mappingRaw = formData.get("mapping");
    let mapping: CsvColumnMapping;

    if (typeof mappingRaw === "string" && mappingRaw.trim().length > 0) {
      let json: unknown;
      try {
        json = JSON.parse(mappingRaw);
      } catch {
        return NextResponse.json({ error: "Invalid mapping JSON." }, { status: 400 });
      }
      const parsedMap = mappingSchema.safeParse(json);
      if (!parsedMap.success) {
        return NextResponse.json(
          { error: "Invalid column mapping. Provide Date, Description, and Amount/Debit." },
          { status: 400 }
        );
      }
      if (!parsedMap.data.amountColumn && !parsedMap.data.debitColumn) {
        return NextResponse.json(
          { error: "Please map either an Amount column or a Debit column." },
          { status: 400 }
        );
      }
      mapping = parsedMap.data;
    } else {
      const preview = previewCsv(csvText);
      if (preview.confidence === "low") {
        return NextResponse.json(
          {
            error: "Could not automatically map CSV headers with high confidence. Please map columns.",
            requiresMapping: true,
            preview,
          },
          { status: 422 }
        );
      }
      mapping = preview.suggestedMapping;
    }

    const { rows, skippedRows } = parseCsvWithMapping(csvText, mapping);
    if (rows.length === 0) {
      return NextResponse.json(
        {
          error:
            "No valid transactions could be parsed using the selected column mapping. Check Date and Amount columns.",
          skippedRows,
        },
        { status: 422 }
      );
    }

    const summary = await ingestTransactionsForUser({
      userId: user.id,
      fileName: file.name,
      fileType: "csv",
      rows,
    });

    return NextResponse.json({ summary, skippedRows }, { status: 201 });
  } catch (err) {
    console.error("POST /api/upload error:", err);
    return NextResponse.json(
      { error: "Statement processing failed. Please verify the file format." },
      { status: 500 }
    );
  }
}
