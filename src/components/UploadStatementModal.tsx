"use client";

import { useMemo, useRef, useState, type DragEvent } from "react";
import Link from "next/link";
import {
  AlertCircle,
  CheckCircle2,
  FileSpreadsheet,
  FileText,
  FileUp,
  Loader2,
  Lock,
  ShieldCheck,
  Sparkles,
  X,
} from "lucide-react";
import {
  buildSanitizedTransactionsInBrowser,
  parseCsvPreviewInBrowser,
  type ClientCsvMapping,
  type ClientCsvPreview,
  type ClientSignConvention,
} from "@/lib/client-csv";
import { cn, formatCurrency } from "@/lib/utils";
import type { DashboardTelemetry, IngestSummary } from "@/lib/pipeline";

interface UploadStatementModalProps {
  open: boolean;
  isAuthenticated: boolean;
  onClose: () => void;
  onComplete: (result: {
    summary: IngestSummary;
    telemetry?: DashboardTelemetry;
    createdGuestSession: boolean;
  }) => void;
}

interface PdfPreviewState {
  file: File;
  fileName: string;
  totalRows: number;
  pageCount: number;
  sampleRows: Array<{ date: string; description: string; amount: number }>;
}

export function UploadStatementModal({
  open,
  isAuthenticated,
  onClose,
  onComplete,
}: UploadStatementModalProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [inspecting, setInspecting] = useState(false);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [csvFileName, setCsvFileName] = useState<string | null>(null);
  const [csvPreview, setCsvPreview] = useState<ClientCsvPreview | null>(null);
  const [pdfPreview, setPdfPreview] = useState<PdfPreviewState | null>(null);

  // 1-step fallback header mapper state
  const [dateColumn, setDateColumn] = useState("");
  const [descriptionColumn, setDescriptionColumn] = useState("");
  const [amountMode, setAmountMode] = useState<"single" | "split">("single");
  const [amountColumn, setAmountColumn] = useState("");
  const [debitColumn, setDebitColumn] = useState("");
  const [creditColumn, setCreditColumn] = useState("");
  const [signConvention, setSignConvention] = useState<ClientSignConvention>("auto");

  const sanitizedResult = useMemo(() => {
    if (!csvPreview || !dateColumn || !descriptionColumn) return null;
    if (amountMode === "single" && !amountColumn) return null;
    if (amountMode === "split" && !debitColumn) return null;

    const mapping: ClientCsvMapping = {
      dateColumn,
      descriptionColumn,
      ...(amountMode === "single"
        ? { amountColumn, signConvention }
        : { debitColumn, creditColumn: creditColumn || undefined }),
    };
    return buildSanitizedTransactionsInBrowser(csvPreview.allRows, mapping);
  }, [
    csvPreview,
    dateColumn,
    descriptionColumn,
    amountMode,
    amountColumn,
    debitColumn,
    creditColumn,
    signConvention,
  ]);

  if (!open) return null;

  function resetSelection() {
    setCsvFileName(null);
    setCsvPreview(null);
    setPdfPreview(null);
    setError(null);
  }

  async function ensureSessionIfNeeded(): Promise<boolean> {
    if (isAuthenticated) return false;
    const res = await fetch("/api/auth/demo", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ empty: true }),
    });
    if (!res.ok) {
      throw new Error("Could not initialize an isolated sandbox workspace.");
    }
    return true;
  }

  async function handleFile(file: File) {
    setError(null);
    setCsvPreview(null);
    setPdfPreview(null);
    setCsvFileName(null);

    const lower = file.name.toLowerCase();
    const isPdf = lower.endsWith(".pdf") || file.type === "application/pdf";
    const isCsv =
      lower.endsWith(".csv") ||
      file.type === "text/csv" ||
      file.type === "application/vnd.ms-excel";

    if (!isCsv && !isPdf) {
      setError("Please drop a .csv or text-based .pdf bank statement.");
      return;
    }

    if (file.size === 0) {
      setError("Selected file is empty.");
      return;
    }

    setInspecting(true);
    try {
      if (isCsv) {
        // Parse CSV & scrub PII 100% client-side in the browser with PapaParse
        const text = await file.text();
        const preview = parseCsvPreviewInBrowser(text);
        if (preview.headers.length === 0) {
          setError("No CSV header columns detected in this file.");
          return;
        }
        setCsvFileName(file.name);
        setCsvPreview(preview);
        setDateColumn(preview.suggestedMapping.dateColumn);
        setDescriptionColumn(preview.suggestedMapping.descriptionColumn);
        if (preview.suggestedMapping.debitColumn && !preview.suggestedMapping.amountColumn) {
          setAmountMode("split");
          setDebitColumn(preview.suggestedMapping.debitColumn);
          setCreditColumn(preview.suggestedMapping.creditColumn ?? "");
          setAmountColumn("");
        } else {
          setAmountMode("single");
          setAmountColumn(preview.suggestedMapping.amountColumn ?? "");
          setDebitColumn("");
          setCreditColumn("");
        }
        setSignConvention(preview.detectedSignConvention);
      } else {
        // PDF statements use in-memory server-side extraction via unpdf
        await ensureSessionIfNeeded();
        const fd = new FormData();
        fd.append("file", file);
        const res = await fetch("/api/upload/preview", { method: "POST", body: fd });
        const json = (await res.json()) as {
          totalRows?: number;
          pageCount?: number;
          sampleRows?: Array<{ date: string; description: string; amount: number }>;
          error?: string;
        };
        if (!res.ok) {
          setError(json.error ?? "Failed to inspect PDF statement.");
          return;
        }
        setPdfPreview({
          file,
          fileName: file.name,
          totalRows: json.totalRows ?? 0,
          pageCount: json.pageCount ?? 1,
          sampleRows: json.sampleRows ?? [],
        });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to read statement.");
    } finally {
      setInspecting(false);
    }
  }

  async function handleLoadSample(
    type: "standard" | "messy_headers" | "overlap_month",
    filename: string
  ) {
    setError(null);
    setInspecting(true);
    try {
      const res = await fetch(`/api/upload/sample?type=${type}`);
      const text = await res.text();
      const file = new File([text], filename, { type: "text/csv" });
      await handleFile(file);
    } catch {
      setError("Could not load sample CSV.");
      setInspecting(false);
    }
  }

  function handleDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setDragActive(false);
    const file = e.dataTransfer.files?.[0];
    if (file) void handleFile(file);
  }

  async function handleRunAudit() {
    setError(null);
    setRunning(true);
    try {
      const createdGuestSession = await ensureSessionIfNeeded();

      if (csvPreview && sanitizedResult) {
        if (sanitizedResult.transactions.length === 0) {
          setError(
            "No valid transactions matched your selected columns. Please adjust Date, Description, and Amount mappings."
          );
          setRunning(false);
          return;
        }

        // Send only browser-sanitized JSON transactions with integer amount_cents to POST /api/analyze
        const res = await fetch("/api/analyze", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            fileName: csvFileName ?? "statement.csv",
            fileType: "csv",
            clientPiiRedactedCount: sanitizedResult.piiRedactedCount,
            transactions: sanitizedResult.transactions,
          }),
        });
        const json = (await res.json()) as {
          summary?: IngestSummary;
          telemetry?: DashboardTelemetry;
          error?: string;
        };
        if (!res.ok || !json.summary) {
          setError(json.error ?? "Audit failed.");
          return;
        }
        onComplete({
          summary: json.summary,
          telemetry: json.telemetry,
          createdGuestSession,
        });
        return;
      }

      if (pdfPreview) {
        const fd = new FormData();
        fd.append("file", pdfPreview.file);
        const res = await fetch("/api/upload", { method: "POST", body: fd });
        const json = (await res.json()) as {
          summary?: IngestSummary;
          error?: string;
        };
        if (!res.ok || !json.summary) {
          setError(json.error ?? "PDF audit failed.");
          return;
        }
        onComplete({
          summary: json.summary,
          createdGuestSession,
        });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Network error during audit.");
    } finally {
      setRunning(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div
        className="fixed inset-0 bg-slate-900/45 backdrop-blur-[1px]"
        onClick={running ? undefined : onClose}
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Upload CSV or PDF bank statement"
        className="relative z-10 flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-slate-100 px-6 py-4">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-base font-semibold text-slate-900">
                Upload CSV or PDF Statement
              </h2>
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-medium text-emerald-700 ring-1 ring-inset ring-emerald-200">
                <Lock className="h-2.5 w-2.5" />
                Client-Side CSV Scrubbing
              </span>
            </div>
            <p className="mt-0.5 text-xs text-slate-500">
              CSVs are parsed locally in your browser with PapaParse. Card digits &amp; account numbers are stripped and amounts normalized to integer cents before calling{" "}
              <span className="font-mono text-[11px] text-slate-700">/api/analyze</span>.
            </p>
          </div>
          <button
            type="button"
            disabled={running}
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 disabled:opacity-40"
            aria-label="Close upload modal"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Content */}
        <div className="overflow-y-auto px-6 py-5">
          {error && (
            <div className="mb-4 flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-700">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span className="flex-1">{error}</span>
            </div>
          )}

          {!csvPreview && !pdfPreview ? (
            <>
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragActive(true);
                }}
                onDragLeave={() => setDragActive(false)}
                onDrop={handleDrop}
                onClick={() => inputRef.current?.click()}
                className={cn(
                  "cursor-pointer rounded-2xl border-2 border-dashed p-10 text-center transition-all",
                  dragActive
                    ? "border-indigo-500 bg-indigo-50/50"
                    : "border-slate-300 bg-slate-50/40 hover:border-slate-400 hover:bg-slate-50"
                )}
              >
                <input
                  ref={inputRef}
                  type="file"
                  accept=".csv,.pdf,text/csv,application/pdf"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) void handleFile(file);
                    e.target.value = "";
                  }}
                />
                <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-2xl bg-slate-900 text-white">
                  {inspecting ? (
                    <Loader2 className="h-5 w-5 animate-spin text-emerald-400" />
                  ) : (
                    <FileUp className="h-5 w-5 text-emerald-400" />
                  )}
                </div>
                <p className="mt-3.5 text-sm font-semibold text-slate-900">
                  {inspecting
                    ? "Parsing statement in browser..."
                    : "Drag & drop your .CSV or .PDF statement here"}
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  or click to browse · raw CSV files never leave your device
                </p>
                <div className="mt-4 flex flex-wrap items-center justify-center gap-4 text-[11px] text-slate-500">
                  <span className="inline-flex items-center gap-1">
                    <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-600" />
                    Browser PapaParse + amount_cents
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <FileText className="h-3.5 w-3.5 text-indigo-600" />
                    Text-based PDF support
                  </span>
                </div>
              </div>

              {/* Quick Sample Test Pills */}
              <div className="mt-4">
                <p className="text-[11px] font-medium text-slate-500">
                  Or test browser-side parsing immediately with a sample CSV:
                </p>
                <div className="mt-2 flex flex-wrap gap-2">
                  {[
                    {
                      type: "standard" as const,
                      label: "6-Month Standard CSV (106 rows)",
                      file: "subradar_sample_6mo.csv",
                    },
                    {
                      type: "messy_headers" as const,
                      label: "Messy Headers CSV (mapper test)",
                      file: "subradar_messy_headers.csv",
                    },
                    {
                      type: "overlap_month" as const,
                      label: "Overlapping Month (SHA-256 dedup)",
                      file: "subradar_overlapping_month.csv",
                    },
                  ].map((s) => (
                    <button
                      key={s.type}
                      type="button"
                      disabled={inspecting}
                      onClick={() => void handleLoadSample(s.type, s.file)}
                      className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11.5px] font-medium text-slate-700 transition-colors hover:border-indigo-300 hover:bg-indigo-50/50 hover:text-indigo-800 disabled:opacity-50"
                    >
                      {s.label}
                    </button>
                  ))}
                </div>
              </div>
            </>
          ) : csvPreview ? (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50/80 px-3.5 py-2.5">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="font-semibold text-slate-900">{csvFileName}</span>
                  <span
                    className={cn(
                      "rounded-full px-2 py-0.5 text-[10px] font-semibold ring-1 ring-inset",
                      csvPreview.confidence === "high"
                        ? "bg-emerald-50 text-emerald-700 ring-emerald-200"
                        : "bg-amber-50 text-amber-700 ring-amber-200"
                    )}
                  >
                    {csvPreview.confidence === "high"
                      ? "Headers auto-matched"
                      : "Map non-standard columns"}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={resetSelection}
                  className="text-[11px] font-medium text-slate-500 hover:text-slate-900"
                >
                  Change file
                </button>
              </div>

              {/* 1-Step Column Mapper */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <div>
                  <label className="block text-[11px] font-medium text-slate-700">
                    Date Column *
                  </label>
                  <select
                    value={dateColumn}
                    onChange={(e) => setDateColumn(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-indigo-500 focus:outline-none"
                  >
                    {csvPreview.headers.map((h) => (
                      <option key={h} value={h}>
                        {h}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-medium text-slate-700">
                    Description Column *
                  </label>
                  <select
                    value={descriptionColumn}
                    onChange={(e) => setDescriptionColumn(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-indigo-500 focus:outline-none"
                  >
                    {csvPreview.headers.map((h) => (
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
                        <label className="block text-[11px] font-medium text-slate-700">
                          Amount Column *
                        </label>
                        <button
                          type="button"
                          onClick={() => setAmountMode("split")}
                          className="text-[10px] font-medium text-indigo-600 hover:underline"
                        >
                          Debit/Credit
                        </button>
                      </div>
                      <select
                        value={amountColumn}
                        onChange={(e) => setAmountColumn(e.target.value)}
                        className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-indigo-500 focus:outline-none"
                      >
                        {csvPreview.headers.map((h) => (
                          <option key={h} value={h}>
                            {h}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="block text-[11px] font-medium text-slate-700">
                        Sign Convention
                      </label>
                      <select
                        value={signConvention}
                        onChange={(e) =>
                          setSignConvention(e.target.value as ClientSignConvention)
                        }
                        className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-indigo-500 focus:outline-none"
                      >
                        <option value="auto">Auto-detect</option>
                        <option value="positive_expense">Positive = Expense</option>
                        <option value="negative_expense">Negative = Expense</option>
                      </select>
                    </div>
                  </>
                ) : (
                  <>
                    <div>
                      <div className="flex items-center justify-between">
                        <label className="block text-[11px] font-medium text-slate-700">
                          Debit Column *
                        </label>
                        <button
                          type="button"
                          onClick={() => setAmountMode("single")}
                          className="text-[10px] font-medium text-indigo-600 hover:underline"
                        >
                          Single Amt
                        </button>
                      </div>
                      <select
                        value={debitColumn}
                        onChange={(e) => setDebitColumn(e.target.value)}
                        className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-indigo-500 focus:outline-none"
                      >
                        <option value="">Select debit...</option>
                        {csvPreview.headers.map((h) => (
                          <option key={h} value={h}>
                            {h}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="block text-[11px] font-medium text-slate-700">
                        Credit Column
                      </label>
                      <select
                        value={creditColumn}
                        onChange={(e) => setCreditColumn(e.target.value)}
                        className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-indigo-500 focus:outline-none"
                      >
                        <option value="">None</option>
                        {csvPreview.headers.map((h) => (
                          <option key={h} value={h}>
                            {h}
                          </option>
                        ))}
                      </select>
                    </div>
                  </>
                )}
              </div>

              {/* Client-side sanitization summary strip */}
              {sanitizedResult && (
                <div className="flex flex-wrap items-center gap-3 rounded-xl border border-emerald-200/80 bg-emerald-50/60 px-3.5 py-2 text-[11.5px] text-emerald-900">
                  <span className="inline-flex items-center gap-1 font-medium">
                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                    {sanitizedResult.transactions.length} rows ready
                  </span>
                  <span className="text-emerald-300">·</span>
                  <span className="inline-flex items-center gap-1">
                    <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
                    {sanitizedResult.piiRedactedCount} PII tokens stripped in browser
                  </span>
                  {sanitizedResult.skippedRows > 0 && (
                    <>
                      <span className="text-emerald-300">·</span>
                      <span>{sanitizedResult.skippedRows} non-tx rows skipped</span>
                    </>
                  )}
                </div>
              )}

              {/* Live preview of the sanitized payload (showing integer amount_cents) */}
              <div className="overflow-x-auto rounded-xl border border-slate-200">
                <table className="w-full text-left text-[11px]">
                  <thead className="bg-slate-50 font-medium text-slate-500">
                    <tr>
                      <th className="px-3 py-2">date</th>
                      <th className="px-3 py-2">raw_description (sanitized)</th>
                      <th className="px-3 py-2 text-right">amount_cents</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 font-mono text-slate-700">
                    {(sanitizedResult?.transactions ?? []).slice(0, 5).map((tx, i) => (
                      <tr key={i}>
                        <td className="whitespace-nowrap px-3 py-1.5">{tx.date}</td>
                        <td className="max-w-[290px] truncate px-3 py-1.5">
                          {tx.raw_description}
                        </td>
                        <td className="whitespace-nowrap px-3 py-1.5 text-right tabular-nums">
                          {tx.amount_cents}
                          <span className="ml-1.5 font-sans text-[10px] text-slate-400">
                            ({formatCurrency(tx.amount_cents / 100)})
                          </span>
                        </td>
                      </tr>
                    ))}
                    {(!sanitizedResult || sanitizedResult.transactions.length === 0) && (
                      <tr>
                        <td
                          colSpan={3}
                          className="px-3 py-4 text-center font-sans text-xs text-amber-700"
                        >
                          Select valid Date, Description, and Amount columns above to preview sanitized rows.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          ) : pdfPreview ? (
            <div className="space-y-3">
              <div className="flex items-center justify-between rounded-xl border border-slate-200 bg-slate-50/80 px-3.5 py-2.5 text-xs">
                <span>
                  <strong className="font-semibold text-slate-900">
                    {pdfPreview.fileName}
                  </strong>{" "}
                  · {pdfPreview.totalRows} rows across {pdfPreview.pageCount} page(s)
                </span>
                <button
                  type="button"
                  onClick={resetSelection}
                  className="text-[11px] font-medium text-slate-500 hover:text-slate-900"
                >
                  Change file
                </button>
              </div>
              <div className="overflow-x-auto rounded-xl border border-slate-200">
                <table className="w-full text-left text-[11px]">
                  <thead className="bg-slate-50 font-medium text-slate-500">
                    <tr>
                      <th className="px-3 py-2">Date</th>
                      <th className="px-3 py-2">Descriptor</th>
                      <th className="px-3 py-2 text-right">Amount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 font-mono text-slate-700">
                    {pdfPreview.sampleRows.map((r, i) => (
                      <tr key={i}>
                        <td className="px-3 py-1.5">{r.date}</td>
                        <td className="px-3 py-1.5">{r.description}</td>
                        <td className="px-3 py-1.5 text-right tabular-nums">
                          {formatCurrency(r.amount)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : null}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 bg-slate-50/80 px-6 py-3.5">
          {isAuthenticated ? (
            <Link
              href="/upload"
              onClick={onClose}
              className="text-xs font-medium text-slate-500 hover:text-indigo-600"
            >
              Open full Upload &amp; Batch History →
            </Link>
          ) : (
            <span className="text-[11px] text-slate-500">
              Creates a private guest sandbox automatically — no signup required.
            </span>
          )}

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={running}
              onClick={onClose}
              className="rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              Cancel
            </button>
            {(csvPreview || pdfPreview) && (
              <button
                type="button"
                disabled={
                  running ||
                  (csvPreview !== null &&
                    (!sanitizedResult || sanitizedResult.transactions.length === 0)) ||
                  (pdfPreview !== null && pdfPreview.totalRows === 0)
                }
                onClick={() => void handleRunAudit()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white shadow-xs transition-colors hover:bg-slate-800 disabled:opacity-50"
              >
                {running ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-emerald-400" />
                ) : (
                  <Sparkles className="h-3.5 w-3.5 text-emerald-400" />
                )}
                {running
                  ? "Running Audit..."
                  : `Run Audit (${csvPreview ? (sanitizedResult?.transactions.length ?? 0) : (pdfPreview?.totalRows ?? 0)} rows)`}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
