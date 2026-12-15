import { type RawParsedRow } from "./parser";

function isoDateMonthsAgo(monthsAgo: number, dayOfMonth: number, anchor?: Date): string {
  const base = anchor ?? new Date();
  const y = base.getUTCFullYear();
  const m = base.getUTCMonth() - monthsAgo;
  const safeDay = Math.min(Math.max(1, dayOfMonth), 28);
  const dt = new Date(Date.UTC(y, m, safeDay));
  // Keep dates at or before today when monthsAgo === 0
  if (dt.getTime() > base.getTime()) {
    const prev = new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth(), Math.min(base.getUTCDate(), 28)));
    return prev.toISOString().slice(0, 10);
  }
  return dt.toISOString().slice(0, 10);
}

/**
 * Generates a realistic 6-month Indian bank/UPI AutoPay statement dataset (~92 rows)
 * engineered to showcase every SubRadar MVP requirement and edge case in INR:
 * - Silent price hikes (>2%): Netflix (+15.4%), Adobe Creative Cloud (+14.3%)
 * - Overlapping narrow categories:
 *     * Music Streaming: Spotify + Apple Music
 *     * Cloud Storage: Google One + Dropbox + iCloud+ (3 providers!)
 *     * AI Tools: ChatGPT Plus + Claude Pro
 * - Quarterly billing cycle (90 days apart): Cult.fit (₹3,499/qtr)
 * - Healthy fixed monthly plans: Amazon Prime, Notion, JioHotstar
 * - Variable Utility/Usage bills:
 *     * Airtel Black / Fiber (+5.1% fluctuation -> suppressed, NO false price hike!)
 *     * Amazon Web Services (+52.6% jump -> flagged as >25% Usage Spike!)
 * - Single-charge annual renewals in short statement window:
 *     * Microsoft 365 (₹4,899) -> "Potential Annual Renewal — Confirm?"
 *     * Times Prime (₹1,199) -> "Potential Annual Renewal — Confirm?"
 * - 14-day opposite-sign refund/reversal pairs (netted out of active burn):
 *     * SonyLIV (₹999.00 charge + -₹999.00 refund 4 days later)
 *     * ZEE5 (₹699.00 charge + -₹699.00 refund 3 days later)
 * - Frequent non-subscriptions (correctly excluded from subscriptions):
 *     * Starbucks weekly coffee runs
 *     * Swiggy, Zomato, Blinkit, Uber one-off orders
 * - PII strings in raw descriptors (CARD *4821, ACCT #8841209) stripped before persistence
 */
export function buildDemoStatementRows(anchorDate?: Date): RawParsedRow[] {
  const anchor = anchorDate ?? new Date();
  // Shift anchor to end of previous month if we are very early in the month so all 6 months have full billing days
  const ref =
    anchor.getUTCDate() < 24
      ? new Date(Date.UTC(anchor.getUTCFullYear(), anchor.getUTCMonth(), 0))
      : anchor;

  const d = (monthsAgo: number, day: number) => isoDateMonthsAgo(monthsAgo, day, ref);
  const rows: RawParsedRow[] = [];

  // 1. Netflix — Silent Price Hike: ₹649 -> ₹749 (+15.4%) on latest cycle
  const netflixAmounts = [649, 649, 649, 649, 649, 749];
  netflixAmounts.forEach((amt, idx) => {
    const m = 5 - idx;
    rows.push({
      date: d(m, 4),
      description:
        idx === 5
          ? "UPI/NETFLIX.COM MUMBAI CARD *4821"
          : "UPI/NETFLIX.COM MUMBAI",
      amount: amt,
    });
  });

  // 2. Adobe Creative Cloud — Silent Price Hike: ₹1,675 -> ₹1,915 (+14.3%) on latest cycle
  const adobeAmounts = [1675, 1675, 1675, 1675, 1675, 1915];
  adobeAmounts.forEach((amt, idx) => {
    const m = 5 - idx;
    rows.push({
      date: d(m, 11),
      description: `ADOBE *CREATIVE CLD INDIA${idx === 5 ? " ACCT #8841209" : ""}`,
      amount: amt,
    });
  });

  // 3. Music Streaming Overlap: Spotify (₹119) + Apple Music (₹99)
  for (let m = 5; m >= 0; m--) {
    rows.push({ date: d(m, 7), description: "UPI/SPOTIFY INDIA AUTOPAY", amount: 119 });
  }
  for (let m = 4; m >= 0; m--) {
    rows.push({
      date: d(m, 16),
      description: "APPLE.COM/BILL MUSIC INDIA",
      amount: 99,
    });
  }

  // 4. Cloud Storage Overlap (3 providers!): Dropbox (₹829) + Google One (₹130) + iCloud+ (₹75)
  for (let m = 5; m >= 0; m--) {
    rows.push({ date: d(m, 9), description: "DROPBOX*849201 INTL", amount: 829 });
    rows.push({
      date: d(m, 14),
      description: m === 0 ? "GOOGLE *SVCS ONE CARD *4821" : "GOOGLE *SVCS ONE",
      amount: 130,
    });
    rows.push({ date: d(m, 21), description: "APPLE.COM/BILL ICLOUD STORAGE", amount: 75 });
  }

  // 5. AI Tools Overlap: ChatGPT Plus (₹1,950) + Claude Pro (₹1,800, added 3 months ago)
  for (let m = 5; m >= 0; m--) {
    rows.push({ date: d(m, 6), description: "OPENAI *CHATGPT SUBSCR", amount: 1950 });
  }
  for (let m = 3; m >= 0; m--) {
    rows.push({ date: d(m, 18), description: "ANTHROPIC.COM CLAUDE PRO", amount: 1800 });
  }

  // 6. Healthy Fixed Monthly Subscriptions
  for (let m = 5; m >= 0; m--) {
    rows.push({ date: d(m, 3), description: "AMAZON PRIME*IN AUTOPAY", amount: 299 });
    rows.push({ date: d(m, 12), description: "NOTION LABS INC", amount: 850 });
    // Tiny <2% FX/GST rounding check on JioHotstar (₹299 vs ₹301 = +0.7%, must NOT trigger price hike!)
    rows.push({
      date: d(m, 19),
      description: "UPI/JIOHOTSTAR PREMIUM",
      amount: m === 0 ? 301 : 299,
    });
  }

  // 7. Quarterly Subscription (90 days apart): Cult.fit (₹3,499/qtr)
  rows.push({ date: d(3, 15), description: "CULT.FIT QTR MEMBERSHIP", amount: 3499 });
  rows.push({ date: d(0, 15), description: "CULT.FIT QTR MEMBERSHIP", amount: 3499 });

  // 8. Variable Telecom/Broadband — Normal fluctuation (+5.1% -> NO false price hike alert!)
  const airtelAmounts = [1179, 1215, 1199, 1235, 1236, 1299];
  airtelAmounts.forEach((amt, idx) => {
    rows.push({
      date: d(5 - idx, 22),
      description: idx === 5 ? "BHARTI AIRTEL FIBER ACCT #5519023" : "BHARTI AIRTEL FIBER",
      amount: amt,
    });
  });

  // 9. Variable Cloud Usage — Spike (+52.6% > 25% threshold -> triggers Usage Spike alert!)
  const awsAmounts = [1950, 2010, 2080, 2150, 2130, 3250];
  awsAmounts.forEach((amt, idx) => {
    rows.push({
      date: d(5 - idx, 2),
      description: "AWS.AMAZON.COM*CLOUD BILLING",
      amount: amt,
    });
  });

  // 10. Single-charge Potential Annual Renewals (in < 12 month statement)
  rows.push({
    date: d(2, 10),
    description: "MICROSOFT*365 PERS ANNUAL",
    amount: 4899,
  });
  rows.push({
    date: d(1, 17),
    description: "TIMES PRIME ANNUAL MEMBERSHIP",
    amount: 1199,
  });

  // 11. 14-Day Opposite-Sign Refunds & Reversals (must be netted out of active burn!)
  rows.push({ date: d(1, 8), description: "SONYLIV*TRIAL RENEWAL", amount: 999 });
  rows.push({ date: d(1, 12), description: "SONYLIV*TRIAL REFUND", amount: -999 });
  rows.push({ date: d(0, 5), description: "ZEE5 ANNUAL PLAN", amount: 699 });
  rows.push({ date: d(0, 8), description: "ZEE5 ANNUAL PLAN REFUND", amount: -699 });

  // 12. Frequent Non-Subscriptions (must NOT be misclassified as subscriptions!)
  const starbucksAmounts = [340, 415, 325, 480, 360, 395, 450, 380];
  starbucksAmounts.forEach((amt, idx) => {
    const m = idx < 4 ? 1 : 0;
    const day = 3 + (idx % 4) * 6;
    rows.push({
      date: d(m, day),
      description: `TATA STARBUCKS BENGALURU${idx === 0 ? " CARD *4821" : ""}`,
      amount: amt,
    });
  });

  // Swiggy, Zomato, Blinkit, Uber one-off orders
  rows.push({ date: d(3, 9), description: "UPI/SWIGGY ORDER #2K981F", amount: 285 });
  rows.push({ date: d(2, 19), description: "UPI/SWIGGY ORDER #7L204A", amount: 440 });
  rows.push({ date: d(1, 23), description: "UPI/ZOMATO ORDER #9P118B", amount: 365 });
  rows.push({ date: d(0, 13), description: "UPI/ZOMATO ORDER #2K944C", amount: 510 });
  rows.push({ date: d(1, 6), description: "UPI/BLINKIT GROCERIES", amount: 685 });
  rows.push({ date: d(0, 10), description: "UPI/BLINKIT GROCERIES", amount: 740 });
  rows.push({ date: d(1, 14), description: "UBER *TRIP HELP.UBER.COM", amount: 215 });
  rows.push({ date: d(0, 16), description: "UBER *TRIP HELP.UBER.COM", amount: 185 });

  return rows.sort((a, b) => a.date.localeCompare(b.date));
}

function escapeCsv(val: string): string {
  if (/[",\n]/.test(val)) {
    return `"${val.replace(/"/g, '""')}"`;
  }
  return val;
}

export function buildSampleCsv(variant: "standard" | "messy_headers" | "overlap_month"): string {
  const rows = buildDemoStatementRows();

  if (variant === "messy_headers") {
    // Unconventional headers + negative expenses to showcase 1-step header mapper & sign detection
    const header = "Ref_Code,Booked_On,Counterparty_Memo,Ledger_INR";
    const lines = rows.slice(-32).map((r, i) => {
      const signed = (-r.amount).toFixed(2); // negative = expense, positive = refund
      return `TX-${1000 + i},${r.date},${escapeCsv(r.description)},${signed}`;
    });
    return [header, ...lines].join("\n");
  }

  if (variant === "overlap_month") {
    // Contains latest 20 rows from standard demo (duplicates!) + 2 brand-new Figma charges to prove SHA-256 dedup
    const header = "Posting Date,Description,Amount";
    const latest = rows.slice(-20);
    const extra: RawParsedRow[] = [
      {
        date: isoDateMonthsAgo(2, 13),
        description: "FIGMA INC. SAN FRANCISCO CA",
        amount: 1250.0,
      },
      {
        date: isoDateMonthsAgo(1, 13),
        description: "FIGMA INC. SAN FRANCISCO CA",
        amount: 1250.0,
      },
      {
        date: isoDateMonthsAgo(2, 24),
        description: "VERCEL INC. PRO HOSTING",
        amount: 1699.0,
      },
      {
        date: isoDateMonthsAgo(1, 24),
        description: "VERCEL INC. PRO HOSTING",
        amount: 1850.0,
      },
    ];
    const combined = [...latest, ...extra].sort((a, b) => a.date.localeCompare(b.date));
    const lines = combined.map(
      (r) => `${r.date},${escapeCsv(r.description)},${r.amount.toFixed(2)}`
    );
    return [header, ...lines].join("\n");
  }

  // Standard clean CSV
  const header = "Transaction Date,Description,Amount";
  const lines = rows.map(
    (r) => `${r.date},${escapeCsv(r.description)},${r.amount.toFixed(2)}`
  );
  return [header, ...lines].join("\n");
}

function escapePdfText(str: string): string {
  return str.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
}

/**
 * Generates a compact, spec-compliant, text-based PDF 1.4 bank statement so evaluators can
 * immediately test drag-and-drop PDF parsing in memory without external binaries.
 */
export function buildSamplePdfBuffer(): Buffer {
  const sampleRows: RawParsedRow[] = [
    { date: isoDateMonthsAgo(3, 5), description: "JIOHOTSTAR PREMIUM SUBSCRIPTION", amount: 299.0 },
    { date: isoDateMonthsAgo(2, 5), description: "JIOHOTSTAR PREMIUM SUBSCRIPTION", amount: 299.0 },
    { date: isoDateMonthsAgo(1, 5), description: "JIOHOTSTAR PREMIUM SUBSCRIPTION", amount: 349.0 },
    { date: isoDateMonthsAgo(3, 12), description: "PERPLEXITY AI PRO CARD *9012", amount: 1699.0 },
    { date: isoDateMonthsAgo(2, 12), description: "PERPLEXITY AI PRO", amount: 1699.0 },
    { date: isoDateMonthsAgo(1, 12), description: "PERPLEXITY AI PRO", amount: 1699.0 },
    { date: isoDateMonthsAgo(2, 18), description: "CANVA PRO INDIA", amount: 499.0 },
    { date: isoDateMonthsAgo(1, 18), description: "CANVA PRO INDIA", amount: 499.0 },
    { date: isoDateMonthsAgo(1, 21), description: "TATA STARBUCKS MUMBAI #1140", amount: 380.0 },
    { date: isoDateMonthsAgo(1, 22), description: "DUOLINGO SUPER ANNUAL", amount: 1199.0 },
  ];

  const lines: string[] = [
    "SUBRADAR SAMPLE INDIAN BANK STATEMENT",
    "Account Holder: Aarav Sharma   ACCT #77410982",
    "------------------------------------------------------------",
    "Date         Description                               Amount",
    ...sampleRows.map((r) => `${r.date}   ${r.description}   INR ${r.amount.toFixed(2)}`),
    "------------------------------------------------------------",
    "End of Statement",
  ];

  const textOps = [
    "BT",
    "/F1 10 Tf",
    "50 750 Td",
    "18 TL",
    ...lines.map((line, idx) =>
      idx === 0 ? `(${escapePdfText(line)}) Tj` : `T* (${escapePdfText(line)}) Tj`
    ),
    "ET",
  ].join("\n");

  const objects = [
    "1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
    "2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n",
    "3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n",
    `4 0 obj\n<< /Length ${Buffer.byteLength(textOps, "utf8")} >>\nstream\n${textOps}\nendstream\nendobj\n`,
    "5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>\nendobj\n",
  ];

  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(pdf, "utf8"));
    pdf += obj;
  }
  const xrefStart = Buffer.byteLength(pdf, "utf8");
  pdf += `xref\n0 ${objects.length + 1}\n`;
  pdf += "0000000000 65535 f \n";
  for (let i = 1; i <= objects.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;

  return Buffer.from(pdf, "utf8");
}
