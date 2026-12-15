import Papa from "papaparse";

export type ClientSignConvention = "auto" | "positive_expense" | "negative_expense";

export interface ClientCsvMapping {
  dateColumn: string;
  descriptionColumn: string;
  amountColumn?: string;
  debitColumn?: string;
  creditColumn?: string;
  signConvention?: ClientSignConvention;
}

export interface SanitizedClientTransaction {
  date: string; // YYYY-MM-DD
  raw_description: string;
  amount_cents: number; // integer cents: >0 expense, <0 refund/credit
  pii_redacted: boolean;
}

export interface ClientCsvPreview {
  headers: string[];
  sampleRows: Record<string, string>[];
  allRows: Record<string, string>[];
  totalRows: number;
  suggestedMapping: ClientCsvMapping;
  confidence: "high" | "low";
  detectedSignConvention: "positive_expense" | "negative_expense";
}

const CLIENT_PII_PATTERNS: Array<{ regex: RegExp; replacement: string }> = [
  // Email addresses
  {
    regex: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g,
    replacement: "[REDACTED-EMAIL]",
  },
  // SSN patterns
  {
    regex: /\b\d{3}-\d{2}-\d{4}\b/g,
    replacement: "[REDACTED-ID]",
  },
  // Full credit/debit card numbers (13-19 digits)
  {
    regex: /\b(?:\d[ -]*?){13,19}\b/g,
    replacement: "[REDACTED-CARD]",
  },
  // Masked card last-4 digits: CARD *4821, VISA 4821, XXXX-4821, ****4821, ENDING IN 4821
  {
    regex: /\b(?:CARD|CRD|VISA|MC|AMEX|DEBIT)\s*(?:ENDING\s+(?:IN\s+)?)?[*#xX-]*\d{4}\b/gi,
    replacement: "[REDACTED-CARD]",
  },
  {
    regex: /(?:\*{4,}|[xX]{4,})[- ]?\d{4}\b/g,
    replacement: "[REDACTED-CARD]",
  },
  {
    regex: /\bENDING\s+(?:IN\s+)?\d{4}\b/gi,
    replacement: "[REDACTED-CARD]",
  },
  // Account / routing numbers
  {
    regex: /\b(?:ACCT|ACCOUNT|A\/C|IBAN|ROUTING)\s*(?:NO\.?|NUM\.?|#|:)?\s*[*#xX-]*[A-Z0-9]{4,20}\b/gi,
    replacement: "[REDACTED-ACCT]",
  },
  // Street addresses
  {
    regex:
      /\b\d{1,5}\s+[A-Z][A-Z0-9\s]{1,24}\s+(?:ST|STREET|AVE|AVENUE|BLVD|RD|ROAD|DR|DRIVE|LN|LANE|WAY|CT|COURT|APT|SUITE|STE)\b\.?/gi,
    replacement: "[REDACTED-ADDR]",
  },
];

/**
 * Strips card last-4 digits, account numbers, emails, SSNs, and street addresses
 * directly in the user's browser before any payload hits the network.
 */
export function redactPiiInBrowser(raw: string): {
  sanitized: string;
  redactionCount: number;
  wasRedacted: boolean;
} {
  let text = (raw ?? "").replace(/\s+/g, " ").trim();
  let redactionCount = 0;

  for (const { regex, replacement } of CLIENT_PII_PATTERNS) {
    text = text.replace(regex, () => {
      redactionCount += 1;
      return replacement;
    });
  }

  text = text.replace(/\s{2,}/g, " ").trim();
  if (text.length > 240) {
    text = text.slice(0, 240).trim();
  }

  return {
    sanitized: text,
    redactionCount,
    wasRedacted: redactionCount > 0,
  };
}

const MONTH_MAP: Record<string, number> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

function validateIso(year: number, month: number, day: number): string | null {
  if (year < 2000 || year > 2050 || month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() !== month - 1 ||
    dt.getUTCDate() !== day
  ) {
    return null;
  }
  return dt.toISOString().slice(0, 10);
}

export function normalizeClientDate(raw: string): string | null {
  const s = (raw ?? "").trim().replace(/^["']|["']$/g, "");
  if (!s) return null;

  const isoMatch = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[T\s].*)?$/);
  if (isoMatch) {
    return validateIso(Number(isoMatch[1]), Number(isoMatch[2]), Number(isoMatch[3]));
  }

  const slashMatch = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/);
  if (slashMatch) {
    const a = Number(slashMatch[1]);
    const b = Number(slashMatch[2]);
    let year = Number(slashMatch[3]);
    if (year < 100) year += year >= 70 ? 1900 : 2000;
    if (b <= 12) return validateIso(year, b, a);
    return validateIso(year, a, b);
  }

  const mdyText = s.match(/^([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})$/);
  if (mdyText) {
    const month = MONTH_MAP[mdyText[1].toLowerCase()];
    if (month) return validateIso(Number(mdyText[3]), month, Number(mdyText[2]));
  }

  const dmyText = s.match(/^(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]{3,9})\.?,?\s+(\d{4})$/);
  if (dmyText) {
    const month = MONTH_MAP[dmyText[2].toLowerCase()];
    if (month) return validateIso(Number(dmyText[3]), month, Number(dmyText[1]));
  }

  return null;
}

/**
 * Parses a raw currency cell into exact integer cents (e.g., "$17.99" -> 1799, "($15.00)" -> -1500).
 */
export function parseAmountToCents(raw: string): number | null {
  let s = (raw ?? "").trim().replace(/^["']|["']$/g, "");
  if (!s || s === "-" || s === "—") return null;

  let negative = false;
  if (/^\(.*\)$/.test(s)) {
    negative = true;
    s = s.slice(1, -1).trim();
  }
  if (/\bCR\b$/i.test(s)) {
    negative = true;
    s = s.replace(/\bCR\b$/i, "").trim();
  } else if (/\bDR\b$/i.test(s)) {
    s = s.replace(/\bDR\b$/i, "").trim();
  }
  if (s.startsWith("-")) {
    negative = true;
    s = s.slice(1).trim();
  } else if (s.startsWith("+")) {
    s = s.slice(1).trim();
  } else if (s.endsWith("-")) {
    negative = true;
    s = s.slice(0, -1).trim();
  }

  s = s.replace(/[$\u20AC\u00A3\u20B9\u00A5,\s]/g, "");
  if (!/^\d+(?:\.\d+)?$/.test(s)) return null;

  const num = Number.parseFloat(s);
  if (!Number.isFinite(num)) return null;
  const cents = Math.round(num * 100);
  return negative ? -cents : cents;
}

const DATE_PATTERNS = [
  /^transaction\s*date$/i,
  /^posting\s*date$/i,
  /^post\s*date$/i,
  /^date$/i,
  /^tx[\s_-]*date$/i,
  /^booked\s*date$/i,
  /^value\s*date$/i,
  /date/i,
];

const DESC_PATTERNS = [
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

const AMOUNT_PATTERNS = [
  /^amount$/i,
  /^amount\s*\(inr\)$/i,
  /^amount\s*\(usd\)$/i,
  /^transaction\s*amount$/i,
  /^inr$/i,
  /^rupees?$/i,
  /^usd$/i,
  /^total$/i,
  /amount/i,
];

const DEBIT_PATTERNS = [/^debit$/i, /^withdrawal/i, /^outflow$/i, /^charge/i, /debit/i];
const CREDIT_PATTERNS = [/^credit$/i, /^deposit/i, /^inflow$/i, /^refund/i, /credit/i];

function findHeader(headers: string[], patterns: RegExp[], used: Set<string>): string | undefined {
  for (const p of patterns) {
    const match = headers.find((h) => !used.has(h) && p.test(h.trim()));
    if (match) return match;
  }
  return undefined;
}

function detectClientSignConvention(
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
    const cents = parseAmountToCents(row[amountCol] ?? "");
    if (cents === null || cents === 0) continue;
    const desc = (descCol ? row[descCol] : "")?.toLowerCase() ?? "";
    if (cents > 0) {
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

/**
 * Parses raw CSV text completely client-side with PapaParse and proposes column mappings.
 */
export function parseCsvPreviewInBrowser(csvText: string): ClientCsvPreview {
  const cleaned = csvText.replace(/^\uFEFF/, "").trim();
  const parsed = Papa.parse<Record<string, string>>(cleaned, {
    header: true,
    skipEmptyLines: "greedy",
    transformHeader: (h) => h.trim(),
  });

  const headers = (parsed.meta.fields ?? []).filter((h) => h.length > 0);
  const allRows = parsed.data.filter((row) =>
    Object.values(row).some((v) => String(v ?? "").trim().length > 0)
  );

  const used = new Set<string>();
  const dateCol = findHeader(headers, DATE_PATTERNS, used);
  if (dateCol) used.add(dateCol);
  const descCol = findHeader(headers, DESC_PATTERNS, used);
  if (descCol) used.add(descCol);
  const amountCol = findHeader(headers, AMOUNT_PATTERNS, used);
  if (amountCol) used.add(amountCol);
  const debitCol = !amountCol ? findHeader(headers, DEBIT_PATTERNS, used) : undefined;
  if (debitCol) used.add(debitCol);
  const creditCol = debitCol ? findHeader(headers, CREDIT_PATTERNS, used) : undefined;

  const detectedSignConvention = detectClientSignConvention(allRows, amountCol, descCol);

  let validSample = 0;
  const checkRows = allRows.slice(0, 5);
  for (const r of checkRows) {
    const okDate = dateCol ? normalizeClientDate(r[dateCol] ?? "") !== null : false;
    const okDesc = descCol ? (r[descCol] ?? "").trim().length > 0 : false;
    const okAmt = amountCol
      ? parseAmountToCents(r[amountCol] ?? "") !== null
      : debitCol
        ? parseAmountToCents(r[debitCol] ?? "") !== null ||
          (creditCol ? parseAmountToCents(r[creditCol] ?? "") !== null : false)
        : false;
    if (okDate && okDesc && okAmt) validSample++;
  }

  const hasCore = Boolean(dateCol && descCol && (amountCol || debitCol));
  const confidence: "high" | "low" =
    hasCore && checkRows.length > 0 && validSample >= Math.ceil(checkRows.length * 0.6)
      ? "high"
      : "low";

  return {
    headers,
    sampleRows: allRows.slice(0, 5),
    allRows,
    totalRows: allRows.length,
    suggestedMapping: {
      dateColumn: dateCol ?? headers[0] ?? "",
      descriptionColumn: descCol ?? headers[1] ?? "",
      amountColumn: amountCol ?? (!debitCol ? headers[2] ?? "" : undefined),
      debitColumn: debitCol,
      creditColumn: creditCol,
      signConvention: detectedSignConvention,
    },
    confidence,
    detectedSignConvention,
  };
}

/**
 * Applies the selected column mapping, strips PII via browser regex,
 * and normalizes all valid transaction rows into integer cents (`amount_cents`).
 */
export function buildSanitizedTransactionsInBrowser(
  allRows: Record<string, string>[],
  mapping: ClientCsvMapping
): {
  transactions: SanitizedClientTransaction[];
  skippedRows: number;
  piiRedactedCount: number;
  signConventionUsed: "positive_expense" | "negative_expense";
} {
  const signConventionUsed: "positive_expense" | "negative_expense" =
    !mapping.signConvention || mapping.signConvention === "auto"
      ? detectClientSignConvention(allRows, mapping.amountColumn, mapping.descriptionColumn)
      : mapping.signConvention;

  const transactions: SanitizedClientTransaction[] = [];
  let skippedRows = 0;
  let piiRedactedCount = 0;

  for (const row of allRows) {
    const isoDate = normalizeClientDate(row[mapping.dateColumn] ?? "");
    const rawDesc = (row[mapping.descriptionColumn] ?? "").trim();

    if (!isoDate || !rawDesc) {
      skippedRows++;
      continue;
    }

    if (
      /^(?:PAYMENT\s+THANK\s+YOU|AUTOMATIC\s+PAYMENT|AUTOPAY\s+PAYMENT|BALANCE\s+FORWARD|OPENING\s+BALANCE|CLOSING\s+BALANCE)/i.test(
        rawDesc
      )
    ) {
      skippedRows++;
      continue;
    }

    let cents: number | null = null;
    if (mapping.debitColumn && !mapping.amountColumn) {
      const debit = parseAmountToCents(row[mapping.debitColumn] ?? "");
      const credit = mapping.creditColumn
        ? parseAmountToCents(row[mapping.creditColumn] ?? "")
        : null;
      if (debit !== null && debit !== 0) {
        cents = Math.abs(debit);
      } else if (credit !== null && credit !== 0) {
        cents = -Math.abs(credit);
      }
    } else if (mapping.amountColumn) {
      const parsedCents = parseAmountToCents(row[mapping.amountColumn] ?? "");
      if (parsedCents !== null && parsedCents !== 0) {
        cents = signConventionUsed === "negative_expense" ? -parsedCents : parsedCents;
      }
    }

    if (cents === null || cents === 0) {
      skippedRows++;
      continue;
    }

    const scrubbed = redactPiiInBrowser(rawDesc);
    piiRedactedCount += scrubbed.redactionCount;

    transactions.push({
      date: isoDate,
      raw_description: scrubbed.sanitized,
      amount_cents: cents,
      pii_redacted: scrubbed.wasRedacted,
    });
  }

  return {
    transactions,
    skippedRows,
    piiRedactedCount,
    signConventionUsed,
  };
}
