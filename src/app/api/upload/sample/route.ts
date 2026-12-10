import { NextResponse } from "next/server";
import { buildSampleCsv, buildSamplePdfBuffer } from "@/lib/demo-data";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const type = searchParams.get("type") ?? "standard";

  if (type === "pdf") {
    const pdf = buildSamplePdfBuffer();
    return new NextResponse(new Uint8Array(pdf), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": 'attachment; filename="subradar_sample_statement.pdf"',
        "Cache-Control": "no-store",
      },
    });
  }

  if (type === "messy_headers") {
    const csv = buildSampleCsv("messy_headers");
    return new NextResponse(csv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": 'attachment; filename="subradar_messy_headers.csv"',
        "Cache-Control": "no-store",
      },
    });
  }

  if (type === "overlap_month") {
    const csv = buildSampleCsv("overlap_month");
    return new NextResponse(csv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": 'attachment; filename="subradar_overlapping_month.csv"',
        "Cache-Control": "no-store",
      },
    });
  }

  const csv = buildSampleCsv("standard");
  return new NextResponse(csv, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": 'attachment; filename="subradar_sample_6mo.csv"',
      "Cache-Control": "no-store",
    },
  });
}
