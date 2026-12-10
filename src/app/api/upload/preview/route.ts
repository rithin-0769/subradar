import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { parsePdfStatement, previewCsv } from "@/lib/parser";

const MAX_FILE_BYTES = 10 * 1024 * 1024; // 10 MB in-memory limit

export async function POST(req: Request) {
  try {
    const user = await getSessionUser();
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const formData = await req.formData();
    const file = formData.get("file");
    if (!(file instanceof File)) {
      return NextResponse.json({ error: "Please select a CSV or PDF file." }, { status: 400 });
    }

    if (file.size === 0) {
      return NextResponse.json({ error: "Uploaded file is empty." }, { status: 400 });
    }
    if (file.size > MAX_FILE_BYTES) {
      return NextResponse.json(
        { error: "File exceeds the 10 MB in-memory limit." },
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
        { error: "Unsupported file type. Please upload a .csv or text-based .pdf statement." },
        { status: 400 }
      );
    }

    if (isPdf) {
      const buffer = await file.arrayBuffer();
      const result = await parsePdfStatement(buffer);
      return NextResponse.json({
        fileType: "pdf",
        fileName: file.name,
        totalRows: result.rows.length,
        pageCount: result.pageCount,
        confidence: result.rows.length > 0 ? "high" : "low",
        sampleRows: result.rows.slice(0, 5),
      });
    }

    const text = await file.text();
    const preview = previewCsv(text);
    if (preview.headers.length === 0) {
      return NextResponse.json(
        { error: "Could not detect any CSV columns in this file." },
        { status: 400 }
      );
    }

    return NextResponse.json({
      fileType: "csv",
      fileName: file.name,
      ...preview,
    });
  } catch (err) {
    console.error("POST /api/upload/preview error:", err);
    return NextResponse.json(
      { error: "Failed to preview file. Ensure it is a valid CSV or text-based PDF." },
      { status: 500 }
    );
  }
}
