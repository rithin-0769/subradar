import crypto from "node:crypto";

export interface SanitizationResult {
  sanitized: string;
  redactionCount: number;
  wasRedacted: boolean;
}

const PII_PATTERNS: Array<{ regex: RegExp; replacement: string }> = [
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
  // Full credit/debit card numbers (13-19 digits, optional spaces/dashes)
  {
    regex: /\b(?:\d[ -]*?){13,19}\b/g,
    replacement: "[REDACTED-CARD]",
  },
  // Masked card last-4 patterns: CARD *4821, CARD 4821, XXXX-4821, ****4821, ENDING IN 4821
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
  // Street address fragments (e.g., "1234 OAK ST", "742 EVERGREEN AVE")
  {
    regex:
      /\b\d{1,5}\s+[A-Z][A-Z0-9\s]{1,24}\s+(?:ST|STREET|AVE|AVENUE|BLVD|RD|ROAD|DR|DRIVE|LN|LANE|WAY|CT|COURT|APT|SUITE|STE)\b\.?/gi,
    replacement: "[REDACTED-ADDR]",
  },
];

export function sanitizeDescription(raw: string): SanitizationResult {
  let text = (raw ?? "").replace(/\s+/g, " ").trim();
  let redactionCount = 0;

  for (const { regex, replacement } of PII_PATTERNS) {
    text = text.replace(regex, () => {
      redactionCount += 1;
      return replacement;
    });
  }

  // Collapse duplicate whitespace after redaction
  text = text.replace(/\s{2,}/g, " ").trim();

  // Safety cap for extremely long bank memos
  if (text.length > 240) {
    text = text.slice(0, 240).trim();
  }

  return {
    sanitized: text,
    redactionCount,
    wasRedacted: redactionCount > 0,
  };
}

/**
 * Produces a canonical key for grouping similar merchant descriptors before calling the LLM,
 * drastically reducing token usage and latency on 500+ row statements.
 */
export function buildMerchantDedupKey(sanitizedDesc: string): string {
  return sanitizedDesc
    .toUpperCase()
    .replace(/\[REDACTED-[A-Z]+\]/g, " ")
    // Strip trailing dates or transaction ref numbers after * or #
    .replace(/\b\d{2}\/\d{2}(?:\/\d{2,4})?\b/g, " ")
    .replace(/[#*][A-Z0-9]{4,}\b/g, (match) => {
      // Keep meaningful product words like *CHATGPT, *CREATIVE, *ONE, *SVCS, *CLOUD, *ANNUAL, *MUSIC, *ICLOUD
      const word = match.slice(1);
      if (/^[A-Z]{3,}$/.test(word)) return ` ${word}`;
      return " ";
    })
    .replace(/\b(?:800|844|855|866|877|888)[- ]?\d{3}[- ]?\d{4}\b/g, " ")
    .replace(/\b\d{4,}\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Deterministic SHA-256 hash of user_id + date + amount + raw_description.
 * Used with a PostgreSQL UNIQUE constraint (ON CONFLICT DO NOTHING) to prevent duplicate uploads.
 */
export function computeTransactionHash(
  userId: string,
  isoDate: string,
  amount: number,
  sanitizedDescription: string
): string {
  const normalizedAmount = (Math.round(amount * 100) / 100).toFixed(2);
  const normalizedDesc = sanitizedDescription.toUpperCase().replace(/\s+/g, " ").trim();
  const payload = `${userId}|${isoDate}|${normalizedAmount}|${normalizedDesc}`;
  return crypto.createHash("sha256").update(payload, "utf8").digest("hex");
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

export function normalizeDateToIso(raw: string): string | null {
  const s = (raw ?? "").trim().replace(/^["']|["']$/g, "");
  if (!s) return null;

  // ISO: YYYY-MM-DD or YYYY/MM/DD (with optional timestamp)
  const isoMatch = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[T\s].*)?$/);
  if (isoMatch) {
    return validateAndFormatDate(Number(isoMatch[1]), Number(isoMatch[2]), Number(isoMatch[3]));
  }

  // MM/DD/YYYY or MM-DD-YYYY or MM/DD/YY (also handles DD/MM/YYYY if first > 12)
  const slashMatch = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/);
  if (slashMatch) {
    const a = Number(slashMatch[1]);
    const b = Number(slashMatch[2]);
    let year = Number(slashMatch[3]);
    if (year < 100) year += year >= 70 ? 1900 : 2000;
    if (a > 12 && b <= 12) {
      return validateAndFormatDate(year, b, a);
    }
    return validateAndFormatDate(year, a, b);
  }

  // "Jan 15, 2026" or "15 Jan 2026" or "January 15 2026"
  const mdyText = s.match(/^([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})$/);
  if (mdyText) {
    const month = MONTH_MAP[mdyText[1].toLowerCase()];
    if (month) return validateAndFormatDate(Number(mdyText[3]), month, Number(mdyText[2]));
  }

  const dmyText = s.match(/^(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]{3,9})\.?,?\s+(\d{4})$/);
  if (dmyText) {
    const month = MONTH_MAP[dmyText[2].toLowerCase()];
    if (month) return validateAndFormatDate(Number(dmyText[3]), month, Number(dmyText[1]));
  }

  return null;
}

function validateAndFormatDate(year: number, month: number, day: number): string | null {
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

export function parseAmountValue(raw: string): number | null {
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

  // Strip currency symbols and thousands commas
  s = s.replace(/[$\u20AC\u00A3\u20B9\u00A5,\s]/g, "");
  if (!/^\d+(?:\.\d+)?$/.test(s)) return null;

  const num = Number.parseFloat(s);
  if (!Number.isFinite(num)) return null;
  const rounded = Math.round(num * 100) / 100;
  return negative ? -rounded : rounded;
}
