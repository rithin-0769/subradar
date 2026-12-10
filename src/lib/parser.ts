import Papa from "papaparse";
import { extractText } from "unpdf";
import { normalizeDateToIso, parseAmountValue } from "./sanitizer";

export interface RawParsedRow {
  date: string; // YYYY-MM-DD
  description: string;
  amount: number; // positive = expense/charge, negative = refund/credit
  amountCents?: number; // exact integer cents when normalized client-side
  piiRedacted?: boolean; // true when scrubbed client-side prior to upload
}

export type SignConvention = "auto" | "positive_expense" | "negative_expense";

export interface CsvColumnMapping {
  dateColumn: string;
  descriptionColumn: string;
  amountColumn?: string;
  debitColumn?: string;
  creditColumn?: string;
  signConvention?: SignConvention;
}

export interface CsvPreviewResult {
  headers: string[];
  sampleRows: Record<string, string>[];
  totalRows: number;
  suggestedMapping: CsvColumnMapping;
  confidence: "high" | "low";
  detectedSignConvention: "positive_expense" | "negative_expense";
}

const DATE_HEADER_PATTERNS = [
  /^transaction\s*date$/i,
  /^posting\s*date$/i,
  /^post\s*date$/i,
  /^date$/i,
  /^tx[\s_-]*date$/i,
  /^booked\s*date$/i,
  /^value\s*date$/i,
  /date/i,
];

const DESC_HEADER_PATTERNS = [
  /^description$/i,
  /^merchant$/i,
  /^merchant\s*name$/i,
  /^raw[\s_-]*description$/i,
  /^payee$/i,
  /^name$/i,
  /^memo$/i,
  /^particulars$/i,
  /^narration$/i,
  /^details$/i,
  /desc|merchant|payee|vendor/i,
];

const AMOUNT_HEADER_PATTERNS = [
  /^amount$/i,
  /^amount\s*\(usd\)$/i,
  /^transaction\s*amount$/i,
  /^usd$/i,
  /^total$/i,
  /amount/i,
];

const DEBIT_HEADER_PATTERNS = [/^debit$/i, /^withdrawal/i, /^outflow$/i, /^charge/i, /debit/i];
const CREDIT_HEADER_PATTERNS = [/^credit$/i, /^deposit/i, /^inflow$/i, /^refund/i, /credit/i];

function matchHeader(headers: string[], patterns: RegExp[], exclude: Set<string>): string | undefined {
  for (const pattern of patterns) {
    const found = headers.find((h) => !exclude.has(h) && pattern.test(h.trim()));
    if (found) return found;
  }
  return undefined;
}

function detectSignConvention(
  rows: Record<string, string>[],
  amountCol?: string,
  descCol?: string
): "positive_expense" | "negative_expense" {
  if (!amountCol) return "positive_expense";
  let posCount = 0;
  let negCount = 0;
  let refundPos = 0;
  let refundNeg = 0;

  for (const row of rows.slice(0, 200)) {
    const val = parseAmountValue(row[amountCol] ?? "");
    if (val === null || val === 0) continue;
    const desc = (descCol ? row[descCol] : "")?.toLowerCase() ?? "";
    if (val > 0) {
      posCount++;
      if (/refund|reversal|credit|payment thank|payroll|deposit/.test(desc)) refundPos++;
    } else {
      negCount++;
      if (/refund|reversal|credit|payment thank/.test(desc)) refundNeg++;
    }
  }

  if (negCount > posCount * 1.3) return "negative_expense";
  if (refundPos > refundNeg && negCount > 0 && negCount >= posCount) return "negative_expense";
  return "positive_expense";
}

export function previewCsv(csvText: string): CsvPreviewResult {
  // Strip UTF-8 BOM if present
  const cleaned = csvText.replace(/^\uFEFF/, "").trim();
  const parsed = Papa.parse<Record<string, string>>(cleaned, {
    header: true,
    skipEmptyLines: "greedy",
    transformHeader: (h) => h.trim(),
  });

  const headers = (parsed.meta.fields ?? []).filter((h) => h.length > 0);
  const data = parsed.data.filter((row) =>
    Object.values(row).some((v) => String(v ?? "").trim().length > 0)
  );

  const used = new Set<string>();
  const dateCol = matchHeader(headers, DATE_HEADER_PATTERNS, used);
  if (dateCol) used.add(dateCol);
  const descCol = matchHeader(headers, DESC_HEADER_PATTERNS, used);
  if (descCol) used.add(descCol);
  const amountCol = matchHeader(headers, AMOUNT_HEADER_PATTERNS, used);
  if (amountCol) used.add(amountCol);
  const debitCol = !amountCol ? matchHeader(headers, DEBIT_HEADER_PATTERNS, used) : undefined;
  if (debitCol) used.add(debitCol);
  const creditCol = debitCol ? matchHeader(headers, CREDIT_HEADER_PATTERNS, used) : undefined;

  const detectedSign = detectSignConvention(data, amountCol, descCol);

  // Verify date and amount parseability on first 5 rows for confidence
  let validSampleCount = 0;
  const checkRows = data.slice(0, 5);
  for (const r of checkRows) {
    const hasDate = dateCol ? normalizeDateToIso(r[dateCol] ?? "") !== null : false;
    const hasDesc = descCol ? (r[descCol] ?? "").trim().length > 0 : false;
    const hasAmt = amountCol
      ? parseAmountValue(r[amountCol] ?? "") !== null
      : debitCol
        ? parseAmountValue(r[debitCol] ?? "") !== null ||
          (creditCol ? parseAmountValue(r[creditCol] ?? "") !== null : false)
        : false;
    if (hasDate && hasDesc && hasAmt) validSampleCount++;
  }

  const hasCoreColumns = Boolean(dateCol && descCol && (amountCol || debitCol));
  const confidence: "high" | "low" =
    hasCoreColumns && checkRows.length > 0 && validSampleCount >= Math.ceil(checkRows.length * 0.6)
      ? "high"
      : "low";

  return {
    headers,
    sampleRows: data.slice(0, 5),
    totalRows: data.length,
    suggestedMapping: {
      dateColumn: dateCol ?? headers[0] ?? "",
      descriptionColumn: descCol ?? headers[1] ?? "",
      amountColumn: amountCol ?? (!debitCol ? headers[2] ?? "" : undefined),
      debitColumn: debitCol,
      creditColumn: creditCol,
      signConvention: detectedSign,
    },
    confidence,
    detectedSignConvention: detectedSign,
  };
}

export function parseCsvWithMapping(
  csvText: string,
  mapping: CsvColumnMapping
): { rows: RawParsedRow[]; skippedRows: number; signConventionUsed: "positive_expense" | "negative_expense" } {
  const cleaned = csvText.replace(/^\uFEFF/, "").trim();
  const parsed = Papa.parse<Record<string, string>>(cleaned, {
    header: true,
    skipEmptyLines: "greedy",
    transformHeader: (h) => h.trim(),
  });

  const data = parsed.data.filter((row) =>
    Object.values(row).some((v) => String(v ?? "").trim().length > 0)
  );

  const signConventionUsed: "positive_expense" | "negative_expense" =
    !mapping.signConvention || mapping.signConvention === "auto"
      ? detectSignConvention(data, mapping.amountColumn, mapping.descriptionColumn)
      : mapping.signConvention;

  const rows: RawParsedRow[] = [];
  let skippedRows = 0;

  for (const record of data) {
    const rawDate = record[mapping.dateColumn] ?? "";
    const rawDesc = (record[mapping.descriptionColumn] ?? "").trim();
    const isoDate = normalizeDateToIso(rawDate);

    if (!isoDate || !rawDesc) {
      skippedRows++;
      continue;
    }

    // Skip obvious bank card payment / payroll / transfer summary rows if clearly marked
    if (/^(?:PAYMENT\s+THANK\s+YOU|AUTOMATIC\s+PAYMENT|AUTOPAY\s+PAYMENT|BALANCE\s+FORWARD|OPENING\s+BALANCE|CLOSING\s+BALANCE)/i.test(rawDesc)) {
      skippedRows++;
      continue;
    }

    let amount: number | null = null;
    if (mapping.debitColumn && !mapping.amountColumn) {
      const debit = parseAmountValue(record[mapping.debitColumn] ?? "");
      const credit = mapping.creditColumn
        ? parseAmountValue(record[mapping.creditColumn] ?? "")
        : null;
      if (debit !== null && debit !== 0) {
        amount = Math.abs(debit);
      } else if (credit !== null && credit !== 0) {
        amount = -Math.abs(credit);
      }
    } else if (mapping.amountColumn) {
      const rawAmt = parseAmountValue(record[mapping.amountColumn] ?? "");
      if (rawAmt !== null && rawAmt !== 0) {
        amount = signConventionUsed === "negative_expense" ? -rawAmt : rawAmt;
      }
    }

    if (amount === null || amount === 0) {
      skippedRows++;
      continue;
    }

    rows.push({
      date: isoDate,
      description: rawDesc,
      amount: Math.round(amount * 100) / 100,
    });
  }

  return { rows, skippedRows, signConventionUsed };
}

/**
 * Extracts tabular transaction lines from a text-based PDF bank/card statement strictly in memory.
 */
export async function parsePdfStatement(buffer: ArrayBuffer): Promise<{
  rows: RawParsedRow[];
  lineCount: number;
  pageCount: number;
}> {
  const uint8 = new Uint8Array(buffer);
  const extracted = await extractText(uint8, { mergePages: false });
  const pages = Array.isArray(extracted.text) ? extracted.text : [String(extracted.text ?? "")];
  const fullText = pages.join("\n");
  const lines = fullText
    .split(/\r?\n/)
    .map((l) => l.replace(/\s+/g, " ").trim())
    .filter(Boolean);

  // Common bank statement row regexes:
  // 1) YYYY-MM-DD  DESCRIPTION   [-]12.99 [CR]
  // 2) MM/DD/YYYY  DESCRIPTION   [-]$12.99
  // 3) Jan 15, 2026  DESCRIPTION  $12.99
  const datePrefix =
    "(\\d{4}[-/]\\d{1,2}[-/]\\d{1,2}|\\d{1,2}[-/]\\d{1,2}[-/]\\d{2,4}|[A-Za-z]{3,9}\\.?\\s+\\d{1,2},?\\s+\\d{4})";
  const amountSuffix = "([+-]?\\(?\\$?\\d{1,3}(?:,\\d{3})*\\.\\d{2}\\)?(?:\\s*(?:CR|DR))?)";
  const lineRegex = new RegExp(`^${datePrefix}\\s+(?:${datePrefix}\\s+)?(.+?)\\s+${amountSuffix}$`, "i");

  const candidates: Array<{ date: string; description: string; rawAmount: number }> = [];

  for (const line of lines) {
    // Also support pipe-delimited PDF lines (e.g. "2026-01-15 | NETFLIX.COM | $17.99")
    const normalizedLine = line.replace(/\s*\|\s*/g, "   ");
    const match = normalizedLine.match(lineRegex);
    if (!match) continue;

    const dateStr = match[1];
    const desc = match[3]?.trim() ?? "";
    const amtStr = match[4]?.trim() ?? "";

    const isoDate = normalizeDateToIso(dateStr);
    const parsedAmt = parseAmountValue(amtStr);
    if (!isoDate || !desc || parsedAmt === null || parsedAmt === 0) continue;
    if (/^(?:OPENING|CLOSING|PREVIOUS|NEW|TOTAL|STATEMENT)\s+BALANCE/i.test(desc)) continue;
    if (/^(?:PAYMENT\s+THANK\s+YOU|AUTOPAY\s+PAYMENT)/i.test(desc)) continue;

    candidates.push({ date: isoDate, description: desc, rawAmount: parsedAmt });
  }

  // Detect sign convention for PDF statement
  let negCount = 0;
  let posCount = 0;
  for (const c of candidates) {
    if (c.rawAmount < 0) negCount++;
    else posCount++;
  }
  const invert = negCount > posCount * 1.3;

  const rows: RawParsedRow[] = candidates.map((c) => ({
    date: c.date,
    description: c.description,
    amount: Math.round((invert ? -c.rawAmount : c.rawAmount) * 100) / 100,
  }));

  return {
    rows,
    lineCount: lines.length,
    pageCount: extracted.totalPages ?? pages.length,
  };
}
