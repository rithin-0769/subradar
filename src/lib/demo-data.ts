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
 * Generates a realistic 6-month bank statement dataset (~92 rows) engineered to showcase
 * every SubRadar MVP requirement and edge case:
 * - Silent price hikes (>2%): Netflix (+16.1%), Adobe Creative Cloud (+9.1%)
 * - Overlapping narrow categories:
 *     * Music Streaming: Spotify + Apple Music
 *     * Cloud Storage: Google One + Dropbox + iCloud+ (3 providers!)
 *     * AI Tools: ChatGPT Plus + Claude Pro
 * - Quarterly billing cycle (90 days apart): Headspace ($29.99/qtr)
 * - Healthy fixed monthly plans: Amazon Prime, Notion, The New York Times
 * - Variable Utility/Usage bills:
 *     * PG&E Electric (+5.1% fluctuation -> suppressed, NO false price hike!)
 *     * Amazon Web Services (+52.7% jump -> flagged as >25% Usage Spike!)
 * - Single-charge annual renewals in short statement window:
 *     * Microsoft 365 ($99.99) -> "Potential Annual Renewal — Confirm?"
 *     * 1Password ($35.88) -> "Potential Annual Renewal — Confirm?"
 * - 14-day opposite-sign refund/reversal pairs (netted out of active burn):
 *     * Skillshare ($168.00 charge + -$168.00 refund 4 days later)
 *     * Hulu ($18.99 charge + -$18.99 refund 3 days later)
 * - Frequent non-subscriptions (correctly excluded from subscriptions):
 *     * Starbucks weekly coffee runs
 *     * AMZN MKTP US*2K9 one-off marketplace purchases
 *     * Trader Joe's, Uber *Trip, Chipotle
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

  // 1. Netflix — Silent Price Hike: $15.49 -> $17.99 (+16.1%) on latest cycle
  const netflixAmounts = [15.49, 15.49, 15.49, 15.49, 15.49, 17.99];
  netflixAmounts.forEach((amt, idx) => {
    const m = 5 - idx;
    rows.push({
      date: d(m, 4),
      description:
        idx === 5
          ? "NETFLIX.COM 866-579-7172 CARD *4821"
          : "NETFLIX.COM 866-579-7172",
      amount: amt,
    });
  });

  // 2. Adobe Creative Cloud — Silent Price Hike: $54.99 -> $59.99 (+9.1%) on latest cycle
  const adobeAmounts = [54.99, 54.99, 54.99, 54.99, 54.99, 59.99];
  adobeAmounts.forEach((amt, idx) => {
    const m = 5 - idx;
    rows.push({
      date: d(m, 11),
      description: `ADOBE *CREATIVE CLD 800-833-6687${idx === 5 ? " ACCT #8841209" : ""}`,
      amount: amt,
    });
  });

  // 3. Music Streaming Overlap: Spotify ($11.99) + Apple Music ($10.99)
  for (let m = 5; m >= 0; m--) {
    rows.push({ date: d(m, 7), description: "SPOTIFY USA 877-770-7684", amount: 11.99 });
  }
  for (let m = 4; m >= 0; m--) {
    rows.push({
      date: d(m, 16),
      description: "APPLE.COM/BILL MUSIC 866-752-7753",
      amount: 10.99,
    });
  }

  // 4. Cloud Storage Overlap (3 providers!): Dropbox ($11.99) + Google One ($9.99) + iCloud+ ($2.99)
  for (let m = 5; m >= 0; m--) {
    rows.push({ date: d(m, 9), description: "DROPBOX*849201 SF CA", amount: 11.99 });
    rows.push({
      date: d(m, 14),
      description: m === 0 ? "GOOGLE *SVCS ONE CARD *4821" : "GOOGLE *SVCS ONE",
      amount: 9.99,
    });
    rows.push({ date: d(m, 21), description: "APPLE.COM/BILL ICLOUD STORAGE", amount: 2.99 });
  }

  // 5. AI Tools Overlap: ChatGPT Plus ($20.00) + Claude Pro ($20.00, added 3 months ago)
  for (let m = 5; m >= 0; m--) {
    rows.push({ date: d(m, 6), description: "OPENAI *CHATGPT SUBSCR", amount: 20.0 });
  }
  for (let m = 3; m >= 0; m--) {
    rows.push({ date: d(m, 18), description: "ANTHROPIC.COM CLAUDE PRO", amount: 20.0 });
  }

  // 6. Healthy Fixed Monthly Subscriptions
  for (let m = 5; m >= 0; m--) {
    rows.push({ date: d(m, 3), description: "AMAZON PRIME*4H2 AMZN.COM/BILL", amount: 14.99 });
    rows.push({ date: d(m, 12), description: "NOTION LABS INC SAN FRANCISCO", amount: 10.0 });
    // Tiny <2% FX fluctuation check on NYT ($12.00 vs $12.10 = +0.8%, must NOT trigger price hike!)
    rows.push({
      date: d(m, 19),
      description: "NYT DIGITAL*SUB 800-591-9233",
      amount: m === 0 ? 12.1 : 12.0,
    });
  }

  // 7. Quarterly Subscription (90 days apart): Headspace ($29.99/qtr)
  rows.push({ date: d(3, 15), description: "HEADSPACE INC QTR SUBSCR", amount: 29.99 });
  rows.push({ date: d(0, 15), description: "HEADSPACE INC QTR SUBSCR", amount: 29.99 });

  // 8. Variable Utility — Normal fluctuation (+5.1% -> NO false price hike alert!)
  const pgeAmounts = [81.4, 85.2, 83.9, 86.4, 89.5, 94.1];
  pgeAmounts.forEach((amt, idx) => {
    rows.push({
      date: d(5 - idx, 22),
      description: idx === 5 ? "PG&E ELECTRIC SVC ACCT #5519023" : "PG&E ELECTRIC SVC",
      amount: amt,
    });
  });

  // 9. Variable Cloud Usage — Spike (+52.7% > 25% threshold -> triggers Usage Spike alert!)
  const awsAmounts = [23.8, 24.5, 25.1, 26.2, 25.8, 39.4];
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
    amount: 99.99,
  });
  rows.push({
    date: d(1, 17),
    description: "1PASSWORD.COM*ANNUAL",
    amount: 35.88,
  });

  // 11. 14-Day Opposite-Sign Refunds & Reversals (must be netted out of active burn!)
  rows.push({ date: d(1, 8), description: "SKILLSHARE*TRIAL RENEWAL", amount: 168.0 });
  rows.push({ date: d(1, 12), description: "SKILLSHARE*TRIAL REFUND", amount: -168.0 });
  rows.push({ date: d(0, 5), description: "HULU LLC 877-824-4858", amount: 18.99 });
  rows.push({ date: d(0, 8), description: "HULU LLC 877-824-4858 REFUND", amount: -18.99 });

  // 12. Frequent Non-Subscriptions (must NOT be misclassified as subscriptions!)
  const starbucksAmounts = [5.75, 6.45, 5.25, 7.8, 6.1, 5.95, 8.2, 6.35];
  starbucksAmounts.forEach((amt, idx) => {
    const m = idx < 4 ? 1 : 0;
    const day = 3 + (idx % 4) * 6;
    rows.push({
      date: d(m, day),
      description: `STARBUCKS STORE #4921${idx === 0 ? " CARD *4821" : ""}`,
      amount: amt,
    });
  });

  // AMZN MKTP US*2K9 (one-off retail purchases, distinct from Amazon Prime!)
  rows.push({ date: d(3, 9), description: "AMZN MKTP US*2K981F", amount: 34.82 });
  rows.push({ date: d(2, 19), description: "AMZN MKTP US*7L204A", amount: 67.15 });
  rows.push({ date: d(1, 23), description: "AMZN MKTP US*9P118B", amount: 19.44 });
  rows.push({ date: d(0, 13), description: "AMZN MKTP US*2K944C", amount: 52.9 });

  // Groceries, Dining, Rideshare
  rows.push({ date: d(1, 6), description: "TRADER JOE'S #108", amount: 74.32 });
  rows.push({ date: d(0, 10), description: "TRADER JOE'S #108", amount: 88.64 });
  rows.push({ date: d(1, 14), description: "UBER *TRIP HELP.UBER.COM", amount: 21.4 });
  rows.push({ date: d(0, 16), description: "UBER *TRIP HELP.UBER.COM", amount: 16.85 });
  rows.push({ date: d(0, 20), description: "CHIPOTLE 2941 742 EVERGREEN AVE", amount: 15.62 });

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
    const header = "Ref_Code,Booked_On,Counterparty_Memo,Ledger_USD";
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
        amount: 15.0,
      },
      {
        date: isoDateMonthsAgo(1, 13),
        description: "FIGMA INC. SAN FRANCISCO CA",
        amount: 15.0,
      },
      {
        date: isoDateMonthsAgo(2, 24),
        description: "VERCEL INC. PRO HOSTING",
        amount: 20.0,
      },
      {
        date: isoDateMonthsAgo(1, 24),
        description: "VERCEL INC. PRO HOSTING",
        amount: 21.8,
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
    { date: isoDateMonthsAgo(3, 5), description: "DISNEY PLUS SUBSCRIPTION", amount: 13.99 },
    { date: isoDateMonthsAgo(2, 5), description: "DISNEY PLUS SUBSCRIPTION", amount: 13.99 },
    { date: isoDateMonthsAgo(1, 5), description: "DISNEY PLUS SUBSCRIPTION", amount: 15.99 },
    { date: isoDateMonthsAgo(3, 12), description: "PERPLEXITY AI PRO CARD *9012", amount: 20.0 },
    { date: isoDateMonthsAgo(2, 12), description: "PERPLEXITY AI PRO", amount: 20.0 },
    { date: isoDateMonthsAgo(1, 12), description: "PERPLEXITY AI PRO", amount: 20.0 },
    { date: isoDateMonthsAgo(2, 18), description: "CANVA*04821 SYDNEY AU", amount: 14.99 },
    { date: isoDateMonthsAgo(1, 18), description: "CANVA*04821 SYDNEY AU", amount: 14.99 },
    { date: isoDateMonthsAgo(1, 21), description: "STARBUCKS STORE #1140", amount: 6.45 },
    { date: isoDateMonthsAgo(1, 22), description: "DUOLINGO SUPER ANNUAL", amount: 83.99 },
  ];

  const lines: string[] = [
    "SUBRADAR SAMPLE CREDIT CARD STATEMENT",
    "Account Holder: Alex Morgan   ACCT #77410982",
    "------------------------------------------------------------",
    "Date         Description                               Amount",
    ...sampleRows.map((r) => `${r.date}   ${r.description}   $${r.amount.toFixed(2)}`),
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
