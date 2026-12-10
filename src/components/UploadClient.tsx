"use client";

import { useCallback, useMemo, useRef, useState, type DragEvent } from "react";
import Link from "next/link";
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  FileText,
  FileUp,
  Loader2,
  Lock,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  X,
} from "lucide-react";
import { AppShell } from "./AppShell";
import {
  buildSanitizedTransactionsInBrowser,
  parseCsvPreviewInBrowser,
  type ClientCsvMapping,
  type ClientSignConvention,
} from "@/lib/client-csv";
import { cn, formatCurrency } from "@/lib/utils";
import type { SafeUser } from "@/lib/auth";
import type { UploadBatch } from "@/db/schema";
import type { RawParsedRow } from "@/lib/parser";
import type { IngestSummary } from "@/lib/pipeline";

interface UploadClientProps {
  user: SafeUser;
  initialBatches: UploadBatch[];
  openAlertsCount: number;
}

interface CsvPreviewPayload {
  fileType: "csv";
  fileName: string;
  headers: string[];
  sampleRows: Record<string, string>[];
  allRows: Record<string, string>[];
  totalRows: number;
  suggestedMapping: ClientCsvMapping;
  confidence: "high" | "low";
  detectedSignConvention: "positive_expense" | "negative_expense";
}

interface PdfPreviewPayload {
  fileType: "pdf";
  fileName: string;
  totalRows: number;
  pageCount: number;
  confidence: "high" | "low";
  sampleRows: RawParsedRow[];
}

const PIPELINE_STEPS = [
  "Parsing statement & redacting PII in memory",
  "Deduplicating & normalizing unique merchant descriptors",
  "Enforcing SHA-256 hashes & netting 14-day refund pairs",
  "Detecting billing cycles, price hikes & category overlaps",
];

export function UploadClient({
  user,
  initialBatches,
  openAlertsCount: initialAlerts,
}: UploadClientProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [batches, setBatches] = useState<UploadBatch[]>(initialBatches);
  const [alertsCount, setAlertsCount] = useState(initialAlerts);
  const [dragActive, setDragActive] = useState(false);

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<CsvPreviewPayload | PdfPreviewPayload | null>(
    null
  );
  const [previewing, setPreviewing] = useState(false);

  // CSV column mapping state
  const [dateColumn, setDateColumn] = useState("");
  const [descriptionColumn, setDescriptionColumn] = useState("");
  const [amountMode, setAmountMode] = useState<"single" | "split">("single");
  const [amountColumn, setAmountColumn] = useState("");
  const [debitColumn, setDebitColumn] = useState("");
  const [creditColumn, setCreditColumn] = useState("");
  const [signConvention, setSignConvention] = useState<ClientSignConvention>("auto");

  const clientSanitized = useMemo(() => {
    if (!preview || preview.fileType !== "csv" || !dateColumn || !descriptionColumn) {
      return null;
    }
    if (amountMode === "single" && !amountColumn) return null;
    if (amountMode === "split" && !debitColumn) return null;
    const mapping: ClientCsvMapping = {
      dateColumn,
      descriptionColumn,
      ...(amountMode === "single"
        ? { amountColumn, signConvention }
        : { debitColumn, creditColumn: creditColumn || undefined }),
    };
    return buildSanitizedTransactionsInBrowser(preview.allRows, mapping);
  }, [
    preview,
    dateColumn,
    descriptionColumn,
    amountMode,
    amountColumn,
    debitColumn,
    creditColumn,
    signConvention,
  ]);

  const [processing, setProcessing] = useState(false);
  const [activeStep, setActiveStep] = useState(0);
  const [summary, setSummary] = useState<IngestSummary | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refreshBatches = useCallback(async () => {
    const [bRes, dRes] = await Promise.all([
      fetch("/api/upload", { cache: "no-store" }),
      fetch("/api/dashboard", { cache: "no-store" }),
    ]);
    if (bRes.ok) {
      const bj = (await bRes.json()) as { batches: UploadBatch[] };
      setBatches(bj.batches);
    }
    if (dRes.ok) {
      const dj = (await dRes.json()) as { kpis?: { openAlertsCount: number } };
      if (dj.kpis) setAlertsCount(dj.kpis.openAlertsCount);
    }
  }, []);

  async function inspectFile(file: File) {
    setError(null);
    setSummary(null);
    setSelectedFile(file);
    setPreview(null);
    setPreviewing(true);

    try {
      const lowerName = file.name.toLowerCase();
      const isCsv =
        lowerName.endsWith(".csv") ||
        file.type === "text/csv" ||
        file.type === "application/vnd.ms-excel";

      if (isCsv) {
        // Parse CSV & scrub PII directly in the browser via PapaParse
        const text = await file.text();
        const parsed = parseCsvPreviewInBrowser(text);
        if (parsed.headers.length === 0) {
          setError("Could not detect any CSV columns in this file.");
          setSelectedFile(null);
          return;
        }
        setPreview({
          fileType: "csv",
          fileName: file.name,
          ...parsed,
        });
        setDateColumn(parsed.suggestedMapping.dateColumn ?? "");
        setDescriptionColumn(parsed.suggestedMapping.descriptionColumn ?? "");
        if (parsed.suggestedMapping.debitColumn && !parsed.suggestedMapping.amountColumn) {
          setAmountMode("split");
          setDebitColumn(parsed.suggestedMapping.debitColumn);
          setCreditColumn(parsed.suggestedMapping.creditColumn ?? "");
          setAmountColumn("");
        } else {
          setAmountMode("single");
          setAmountColumn(parsed.suggestedMapping.amountColumn ?? "");
          setDebitColumn("");
          setCreditColumn("");
        }
        setSignConvention(parsed.detectedSignConvention);
        return;
      }

      const fd = new FormData();
      fd.append("file", file);
      const res = await fetch("/api/upload/preview", {
        method: "POST",
        body: fd,
      });
      const json = (await res.json()) as PdfPreviewPayload | { error?: string };

      if (!res.ok || !("fileType" in json)) {
        setError(("error" in json && json.error) || "Could not preview this file.");
        setSelectedFile(null);
        return;
      }

      setPreview(json);
    } catch {
      setError("Network error while inspecting file.");
      setSelectedFile(null);
    } finally {
      setPreviewing(false);
    }
  }

  function handleDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setDragActive(false);
    const file = e.dataTransfer.files?.[0];
    if (file) void inspectFile(file);
  }

  async function handleRunPipeline() {
    if (!selectedFile || !preview) return;
    setError(null);
    setProcessing(true);
    setActiveStep(0);

    const timer = setInterval(() => {
      setActiveStep((prev) => (prev < 3 ? prev + 1 : prev));
    }, 320);

    try {
      let res: Response;
      if (preview.fileType === "csv") {
        if (!clientSanitized || clientSanitized.transactions.length === 0) {
          clearInterval(timer);
          setError(
            "No valid transactions could be parsed using the selected column mapping. Check Date and Amount columns."
          );
          setProcessing(false);
          return;
        }
        // Send only browser-sanitized JSON transactions with integer amount_cents to POST /api/analyze
        res = await fetch("/api/analyze", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            fileName: preview.fileName,
            fileType: "csv",
            clientPiiRedactedCount: clientSanitized.piiRedactedCount,
            transactions: clientSanitized.transactions,
          }),
        });
      } else {
        const fd = new FormData();
        fd.append("file", selectedFile);
        res = await fetch("/api/upload", {
          method: "POST",
          body: fd,
        });
      }

      const json = (await res.json()) as {
        summary?: IngestSummary;
        error?: string;
      };

      clearInterval(timer);
      if (!res.ok || !json.summary) {
        setError(json.error ?? "Failed to process statement.");
        setProcessing(false);
        return;
      }

      setActiveStep(4);
      setSummary(json.summary);
      setSelectedFile(null);
      setPreview(null);
      await refreshBatches();
    } catch {
      clearInterval(timer);
      setError("Network error while processing statement.");
    } finally {
      setProcessing(false);
    }
  }

  async function handleQuickTestSample(
    type: "standard" | "messy_headers" | "overlap_month" | "pdf",
    filename: string
  ) {
    setError(null);
    setPreviewing(true);
    try {
      const res = await fetch(`/api/upload/sample?type=${type}`);
      const blob = await res.blob();
      const file = new File([blob], filename, {
        type: type === "pdf" ? "application/pdf" : "text/csv",
      });
      await inspectFile(file);
    } catch {
      setError("Could not load sample file.");
      setPreviewing(false);
    }
  }

  return (
    <AppShell
      user={user}
      openAlertsCount={alertsCount}
      onDataReset={refreshBatches}
    >
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            Upload Bank Statement
          </h1>
          <p className="mt-0.5 text-sm text-slate-500">
            Drag and drop a CSV or text-based PDF export. Raw files are parsed in memory and discarded immediately.
          </p>
        </div>
        <div className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50/80 px-3 py-1 text-xs font-medium text-emerald-700">
          <Lock className="h-3.5 w-3.5" />
          Zero Raw File Retention
        </div>
      </div>

      {error && (
        <div className="mt-5 flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-700">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span className="flex-1">{error}</span>
          <button
            type="button"
            onClick={() => setError(null)}
            className="text-rose-400 hover:text-rose-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Post-Upload Summary Banner */}
      {summary && (
        <div className="mt-6 rounded-2xl border border-emerald-200 bg-white p-6 shadow-xs">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-start gap-3">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600">
                <CheckCircle2 className="h-5 w-5" />
              </span>
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  Audit complete · {summary.fileName}
                </h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  Processed in{" "}
                  <span className="font-mono font-medium text-slate-800">
                    {summary.processingMs}ms
                  </span>{" "}
                  via <span className="font-mono">{summary.engineMode}</span>. Raw file buffer discarded.
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <Link
                href="/dashboard"
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-medium text-white hover:bg-slate-800"
              >
                View Dashboard
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
              <Link
                href="/action-center"
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Action Center ({summary.anomaliesFound})
              </Link>
            </div>
          </div>

          <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
            {[
              { label: "New Rows", value: summary.insertedRows, tone: "slate" },
              {
                label: "Duplicates Skipped",
                value: summary.duplicateRows,
                tone: summary.duplicateRows > 0 ? "indigo" : "slate",
              },
              { label: "Unique Merchants", value: summary.uniqueMerchants, tone: "slate" },
              { label: "PII Redacted", value: summary.piiRedactedCount, tone: "emerald" },
              { label: "Refunds Netted", value: summary.refundPairsNetted, tone: "emerald" },
              { label: "Active / Flagged", value: `${summary.subscriptionsDetected} / ${summary.anomaliesFound}`, tone: "rose" },
            ].map((stat) => (
              <div
                key={stat.label}
                className="rounded-xl border border-slate-200/80 bg-slate-50/70 px-3.5 py-2.5"
              >
                <p className="text-[10.5px] font-medium text-slate-500">{stat.label}</p>
                <p
                  className={cn(
                    "mt-1 font-mono text-lg font-semibold tabular-nums",
                    stat.tone === "emerald" && "text-emerald-700",
                    stat.tone === "indigo" && "text-indigo-700",
                    stat.tone === "rose" && "text-rose-700",
                    stat.tone === "slate" && "text-slate-900"
                  )}
                >
                  {stat.value}
                </p>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Dropzone */}
      {!preview && !processing && (
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragActive(true);
          }}
          onDragLeave={() => setDragActive(false)}
          onDrop={handleDrop}
          onClick={() => inputRef.current?.click()}
          className={cn(
            "mt-6 cursor-pointer rounded-2xl border-2 border-dashed bg-white p-10 text-center transition-all sm:p-14",
            dragActive
              ? "border-indigo-500 bg-indigo-50/40"
              : "border-slate-300 hover:border-slate-400 hover:bg-slate-50/50"
          )}
        >
          <input
            ref={inputRef}
            type="file"
            accept=".csv,.pdf,text/csv,application/pdf"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void inspectFile(file);
              e.target.value = "";
            }}
          />

          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-900 text-white shadow-xs">
            {previewing ? (
              <Loader2 className="h-5 w-5 animate-spin text-emerald-400" />
            ) : (
              <FileUp className="h-5 w-5 text-emerald-400" />
            )}
          </div>
          <p className="mt-4 text-sm font-semibold text-slate-900">
            {previewing
              ? "Inspecting statement columns in memory..."
              : "Drop your CSV or PDF bank statement here, or click to browse"}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Supports Chase, Amex, Capital One, Bank of America, Apple Card, and any custom CSV/text-PDF up to 10 MB.
          </p>
          <div className="mt-4 flex flex-wrap items-center justify-center gap-4 text-[11px] text-slate-400">
            <span className="inline-flex items-center gap-1">
              <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-600" />
              Auto-detects CSV headers &amp; +/- signs
            </span>
            <span className="inline-flex items-center gap-1">
              <FileText className="h-3.5 w-3.5 text-indigo-600" />
              Text-based PDF table parser
            </span>
            <span className="inline-flex items-center gap-1">
              <ShieldCheck className="h-3.5 w-3.5 text-slate-500" />
              SHA-256 overlap deduplication
            </span>
          </div>
        </div>
      )}

      {/* 1-Step Header Mapping & Preview UI */}
      {preview && !processing && (
        <div className="mt-6 rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-4">
            <div className="flex items-center gap-3">
              <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600">
                <SlidersHorizontal className="h-5 w-5" />
              </span>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-sm font-semibold text-slate-900">
                    {preview.fileName}
                  </h2>
                  <span
                    className={cn(
                      "rounded-full px-2 py-0.5 text-[10.5px] font-medium ring-1 ring-inset",
                      preview.confidence === "high"
                        ? "bg-emerald-50 text-emerald-700 ring-emerald-200"
                        : "bg-amber-50 text-amber-700 ring-amber-200"
                    )}
                  >
                    {preview.confidence === "high"
                      ? "Auto-detected"
                      : "Manual mapping recommended"}
                  </span>
                </div>
                <p className="mt-0.5 text-xs text-slate-500">
                  {preview.fileType === "csv"
                    ? `${preview.totalRows} rows detected across ${preview.headers.length} columns. Verify mapping before running the audit agent.`
                    : `${preview.totalRows} transaction rows extracted from ${preview.pageCount} PDF page(s).`}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                setPreview(null);
                setSelectedFile(null);
              }}
              className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
            >
              Choose Different File
            </button>
          </div>

          {preview.fileType === "csv" && (
            <>
              <div className="mt-4 grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    Date Column *
                  </label>
                  <select
                    value={dateColumn}
                    onChange={(e) => setDateColumn(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-indigo-500 focus:outline-none"
                  >
                    {preview.headers.map((h) => (
                      <option key={h} value={h}>
                        {h}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    Description / Merchant *
                  </label>
                  <select
                    value={descriptionColumn}
                    onChange={(e) => setDescriptionColumn(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-indigo-500 focus:outline-none"
                  >
                    {preview.headers.map((h) => (
                      <option key={h} value={h}>
                        {h}
                      </option>
                    ))}
                  </select>
                </div>

                {amountMode === "single" ? (
                  <>
                    <div>
                      <div className="flex items-center justify-between">
                        <label className="block text-xs font-medium text-slate-700">
                          Amount Column *
                        </label>
                        <button
                          type="button"
                          onClick={() => setAmountMode("split")}
                          className="text-[10.5px] font-medium text-indigo-600 hover:underline"
                        >
                          Use Debit/Credit
                        </button>
                      </div>
                      <select
                        value={amountColumn}
                        onChange={(e) => setAmountColumn(e.target.value)}
                        className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-indigo-500 focus:outline-none"
                      >
                        {preview.headers.map((h) => (
                          <option key={h} value={h}>
                            {h}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-slate-700">
                        Expense Sign Convention
                      </label>
                      <select
                        value={signConvention}
                        onChange={(e) =>
                          setSignConvention(e.target.value as ClientSignConvention)
                        }
                        className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-indigo-500 focus:outline-none"
                      >
                        <option value="auto">Auto-detect</option>
                        <option value="positive_expense">
                          Positive = Expense (15.99)
                        </option>
                        <option value="negative_expense">
                          Negative = Expense (-15.99)
                        </option>
                      </select>
                    </div>
                  </>
                ) : (
                  <>
                    <div>
                      <div className="flex items-center justify-between">
                        <label className="block text-xs font-medium text-slate-700">
                          Debit Column *
                        </label>
                        <button
                          type="button"
                          onClick={() => setAmountMode("single")}
                          className="text-[10.5px] font-medium text-indigo-600 hover:underline"
                        >
                          Single Amount
                        </button>
                      </div>
                      <select
                        value={debitColumn}
                        onChange={(e) => setDebitColumn(e.target.value)}
                        className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-indigo-500 focus:outline-none"
                      >
                        <option value="">Select debit column...</option>
                        {preview.headers.map((h) => (
                          <option key={h} value={h}>
                            {h}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-slate-700">
                        Credit Column (optional)
                      </label>
                      <select
                        value={creditColumn}
                        onChange={(e) => setCreditColumn(e.target.value)}
                        className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-indigo-500 focus:outline-none"
                      >
                        <option value="">None</option>
                        {preview.headers.map((h) => (
                          <option key={h} value={h}>
                            {h}
                          </option>
                        ))}
                      </select>
                    </div>
                  </>
                )}
              </div>

              <div className="mt-4 overflow-x-auto rounded-xl border border-slate-200">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 text-[11px] font-medium text-slate-500">
                    <tr>
                      {preview.headers.map((h) => (
                        <th key={h} className="whitespace-nowrap px-3 py-2">
                          <span>{h}</span>
                          {h === dateColumn && (
                            <span className="ml-1.5 rounded bg-indigo-100 px-1 py-0.5 text-[9.5px] font-semibold text-indigo-700">
                              DATE
                            </span>
                          )}
                          {h === descriptionColumn && (
                            <span className="ml-1.5 rounded bg-emerald-100 px-1 py-0.5 text-[9.5px] font-semibold text-emerald-700">
                              DESC
                            </span>
                          )}
                          {amountMode === "single" && h === amountColumn && (
                            <span className="ml-1.5 rounded bg-amber-100 px-1 py-0.5 text-[9.5px] font-semibold text-amber-700">
                              AMT
                            </span>
                          )}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 font-mono text-[11px] text-slate-700">
                    {preview.sampleRows.map((row, i) => (
                      <tr key={i}>
                        {preview.headers.map((h) => (
                          <td key={h} className="max-w-[240px] truncate px-3 py-2">
                            {row[h] ?? ""}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}

          {preview.fileType === "pdf" && preview.sampleRows.length > 0 && (
            <div className="mt-4 overflow-x-auto rounded-xl border border-slate-200">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-[11px] font-medium text-slate-500">
                  <tr>
                    <th className="px-3 py-2">Date</th>
                    <th className="px-3 py-2">Extracted Descriptor</th>
                    <th className="px-3 py-2 text-right">Amount</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-mono text-[11px] text-slate-700">
                  {preview.sampleRows.map((r, idx) => (
                    <tr key={idx}>
                      <td className="px-3 py-2">{r.date}</td>
                      <td className="px-3 py-2">{r.description}</td>
                      <td className="px-3 py-2 text-right tabular-nums">
                        {formatCurrency(r.amount)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <div className="mt-5 flex items-center justify-between gap-3">
            <p className="text-[11.5px] text-slate-500">
              {preview.fileType === "csv" && clientSanitized
                ? `Browser-sanitized: ${clientSanitized.transactions.length} rows normalized to amount_cents · ${clientSanitized.piiRedactedCount} PII tokens stripped locally.`
                : "PII (card last-4, account numbers, emails, street addresses) is stripped before normalization."}
            </p>
            <button
              type="button"
              onClick={handleRunPipeline}
              disabled={
                preview.totalRows === 0 ||
                (preview.fileType === "csv" &&
                  (!clientSanitized || clientSanitized.transactions.length === 0))
              }
              className="inline-flex shrink-0 items-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-xs font-medium text-white shadow-xs transition-colors hover:bg-slate-800 disabled:opacity-50"
            >
              <Sparkles className="h-3.5 w-3.5 text-emerald-400" />
              Run Audit (
              {preview.fileType === "csv"
                ? (clientSanitized?.transactions.length ?? 0)
                : preview.totalRows}{" "}
              rows)
            </button>
          </div>
        </div>
      )}

      {/* Active Pipeline Progress */}
      {processing && (
        <div className="mt-6 rounded-2xl border border-slate-200 bg-white p-8">
          <div className="mx-auto max-w-md">
            <div className="flex items-center gap-2.5 text-sm font-semibold text-slate-900">
              <Loader2 className="h-4 w-4 animate-spin text-indigo-600" />
              Running SubRadar Audit Pipeline...
            </div>
            <ol className="mt-5 space-y-3">
              {PIPELINE_STEPS.map((label, idx) => {
                const done = idx < activeStep;
                const current = idx === activeStep;
                return (
                  <li
                    key={label}
                    className={cn(
                      "flex items-center gap-3 rounded-lg border px-3.5 py-2.5 text-xs transition-colors",
                      done && "border-emerald-200 bg-emerald-50/60 text-emerald-900",
                      current && "border-indigo-200 bg-indigo-50/70 font-medium text-indigo-900",
                      !done && !current && "border-slate-100 bg-slate-50/50 text-slate-400"
                    )}
                  >
                    {done ? (
                      <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
                    ) : current ? (
                      <Loader2 className="h-4 w-4 shrink-0 animate-spin text-indigo-600" />
                    ) : (
                      <span className="h-2 w-2 shrink-0 rounded-full bg-slate-300" />
                    )}
                    {label}
                  </li>
                );
              })}
            </ol>
          </div>
        </div>
      )}

      {/* Sample Test Files Strip */}
      <div className="mt-6 rounded-2xl border border-slate-200/90 bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Sample Statements for Testing
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Load directly into the uploader or download to inspect header mapping, SHA-256 deduplication, and PDF parsing
            </p>
          </div>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {[
            {
              type: "overlap_month" as const,
              title: "Overlapping Month CSV",
              desc: "20 duplicate demo rows + new Figma & Vercel charges",
              filename: "subradar_overlapping_month.csv",
            },
            {
              type: "messy_headers" as const,
              title: "Messy Headers CSV",
              desc: "Custom column names + negative expense signs",
              filename: "subradar_messy_headers.csv",
            },
            {
              type: "pdf" as const,
              title: "Sample Card PDF",
              desc: "Text-based PDF with Disney+ hike, Perplexity & Canva",
              filename: "subradar_sample_statement.pdf",
            },
            {
              type: "standard" as const,
              title: "Full 6-Month CSV",
              desc: "Complete synthetic statement (106 rows + refunds)",
              filename: "subradar_sample_6mo.csv",
            },
          ].map((item) => (
            <div
              key={item.type}
              className="flex flex-col justify-between rounded-xl border border-slate-200/90 bg-slate-50/60 p-3.5"
            >
              <div>
                <p className="text-xs font-semibold text-slate-900">{item.title}</p>
                <p className="mt-1 text-[11px] leading-relaxed text-slate-500">
                  {item.desc}
                </p>
              </div>
              <div className="mt-3 flex items-center gap-2">
                <button
                  type="button"
                  disabled={previewing || processing}
                  onClick={() => handleQuickTestSample(item.type, item.filename)}
                  className="inline-flex flex-1 items-center justify-center rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-800 hover:bg-slate-100 disabled:opacity-50"
                >
                  Load in Uploader
                </button>
                <a
                  href={`/api/upload/sample?type=${item.type}`}
                  className="inline-flex items-center justify-center rounded-lg border border-slate-200 bg-white p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-800"
                  title={`Download ${item.filename}`}
                  aria-label={`Download ${item.filename}`}
                >
                  <Download className="h-3.5 w-3.5" />
                </a>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Upload Batch History */}
      <div className="mt-6 rounded-2xl border border-slate-200/90 bg-white p-5">
        <h2 className="text-sm font-semibold text-slate-900">Audit Batch History</h2>
        {batches.length === 0 ? (
          <p className="mt-4 text-xs text-slate-400">No statements uploaded yet.</p>
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-100 text-[11px] font-medium text-slate-500">
                <tr>
                  <th className="py-2 pr-4">File</th>
                  <th className="px-3 py-2">Type</th>
                  <th className="px-3 py-2 text-right">Inserted</th>
                  <th className="px-3 py-2 text-right">SHA-256 Skipped</th>
                  <th className="px-3 py-2 text-right">PII Stripped</th>
                  <th className="px-3 py-2 text-right">Merchants</th>
                  <th className="px-3 py-2 text-right">Latency</th>
                  <th className="py-2 pl-3 text-right">Engine</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {batches.map((b) => (
                  <tr key={b.id} className="hover:bg-slate-50/70">
                    <td className="max-w-[200px] truncate py-2.5 pr-4 font-medium text-slate-900">
                      {b.fileName}
                    </td>
                    <td className="px-3 py-2.5">
                      <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase text-slate-600">
                        {b.fileType}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-900">
                      {b.insertedRows}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums text-indigo-700">
                      {b.duplicateRows}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums text-emerald-700">
                      {b.piiRedactedCount}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-700">
                      {b.uniqueMerchants}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-500">
                      {b.processingMs}ms
                    </td>
                    <td className="py-2.5 pl-3 text-right font-mono text-[10.5px] text-slate-500">
                      {b.engineMode}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </AppShell>
  );
}
