"use client";

import { useState } from "react";
import Link from "next/link";
import Image from "next/image";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  CheckCircle2,
  Cpu,
  FileSpreadsheet,
  Fingerprint,
  Layers,
  Loader2,
  Lock,
  MailCheck,
  RefreshCcw,
  ShieldCheck,
  Sparkles,
  TrendingUp,
} from "lucide-react";
import { BrandLogo } from "./BrandLogo";
import { UploadStatementModal } from "./UploadStatementModal";
import type { SafeUser } from "@/lib/auth";

interface LandingClientProps {
  initialUser: SafeUser | null;
}

const PREVIEW_ROWS = [
  {
    raw: "NETFLIX.COM 866-579-7172 [REDACTED-CARD]",
    brand: "Netflix",
    category: "Video Streaming",
    amount: "$17.99/mo",
    badge: "+16.1% Hike",
    badgeTone: "rose" as const,
  },
  {
    raw: "GOOGLE *SVCS ONE / DROPBOX*849201",
    brand: "Cloud Storage (3x)",
    category: "Overlap Cluster",
    amount: "$24.97/mo",
    badge: "Overlap",
    badgeTone: "amber" as const,
  },
  {
    raw: "MICROSOFT*365 PERS ANNUAL",
    brand: "Microsoft 365",
    category: "Productivity & SaaS",
    amount: "$99.99/yr",
    badge: "Confirm Annual",
    badgeTone: "indigo" as const,
  },
  {
    raw: "PG&E ELECTRIC SVC [REDACTED-ACCT]",
    brand: "PG&E Electric",
    category: "Variable Utility",
    amount: "$94.10/mo",
    badge: "Normal (+5.1%)",
    badgeTone: "emerald" as const,
  },
  {
    raw: "SKILLSHARE*TRIAL + -$168.00 REFUND",
    brand: "Skillshare",
    category: "14-Day Reversal",
    amount: "$0.00 net",
    badge: "Netted Out",
    badgeTone: "slate" as const,
  },
  {
    raw: "STARBUCKS STORE #4921 / AMZN MKTP US*2K9",
    brand: "Non-Subscription",
    category: "Excluded from Burn",
    amount: "Filtered",
    badge: "No False Pos.",
    badgeTone: "slate" as const,
  },
];

const BADGE_CLASSES = {
  rose: "bg-rose-50 text-rose-700 ring-rose-200",
  amber: "bg-amber-50 text-amber-700 ring-amber-200",
  indigo: "bg-indigo-50 text-indigo-700 ring-indigo-200",
  emerald: "bg-emerald-50 text-emerald-700 ring-emerald-200",
  slate: "bg-slate-100 text-slate-600 ring-slate-200",
};

export function LandingClient({ initialUser }: LandingClientProps) {
  const router = useRouter();
  const [launchingDemo, setLaunchingDemo] = useState(false);
  const [uploadModalOpen, setUploadModalOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleLaunchDemo() {
    setError(null);
    setLaunchingDemo(true);
    try {
      const res = await fetch("/api/auth/demo", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      if (!res.ok) {
        // Fallback to instant public static demo snapshot
        router.push("/dashboard?demo=true");
        return;
      }
      router.push("/dashboard?demo=true");
      router.refresh();
    } catch {
      router.push("/dashboard?demo=true");
    }
  }

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-slate-900">
      {/* Top Navigation */}
      <header className="sticky top-0 z-30 border-b border-slate-200/80 bg-white/90 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4 sm:px-6 lg:px-8">
          <Link href="/">
            <BrandLogo showBadge />
          </Link>

          <nav className="hidden items-center gap-6 text-[13.5px] font-medium text-slate-600 md:flex">
            <a href="#pipeline" className="transition-colors hover:text-slate-900">
              Agent Pipeline
            </a>
            <a href="#edge-cases" className="transition-colors hover:text-slate-900">
              Precision &amp; Edge Cases
            </a>
            <a href="#privacy" className="transition-colors hover:text-slate-900">
              Privacy
            </a>
          </nav>

          <div className="flex items-center gap-2.5">
            {initialUser ? (
              <Link
                href="/dashboard"
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-slate-800"
              >
                Open Dashboard
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            ) : (
              <>
                <Link
                  href="/auth"
                  className="rounded-lg px-3 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 hover:text-slate-900"
                >
                  Sign In
                </Link>
                <button
                  type="button"
                  onClick={handleLaunchDemo}
                  disabled={launchingDemo}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-medium text-white shadow-xs transition-colors hover:bg-slate-800 disabled:opacity-60"
                >
                  {launchingDemo ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="h-3.5 w-3.5 text-emerald-400" />
                  )}
                  Launch Demo
                </button>
              </>
            )}
          </div>
        </div>
      </header>

      {/* Hero Section */}
      <section className="relative overflow-hidden border-b border-slate-200/80 bg-white">
        <div className="pointer-events-none absolute inset-0 opacity-45">
          <Image
            src="/images/radar-backdrop.png"
            alt=""
            fill
            priority
            className="object-cover object-right"
          />
          <div className="absolute inset-0 bg-gradient-to-r from-white via-white/92 to-white/40" />
        </div>

        <div className="relative mx-auto max-w-6xl px-4 py-14 sm:px-6 lg:px-8 lg:py-20">
          <div className="grid grid-cols-1 items-center gap-12 lg:grid-cols-12">
            <div className="lg:col-span-6">
              <div className="inline-flex items-center gap-2 rounded-full border border-indigo-200/80 bg-indigo-50/80 px-3 py-1 text-xs font-medium text-indigo-700">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                Agentic Spend Telemetry · Zero Bank Credentials
              </div>

              <h1 className="mt-5 text-4xl font-semibold leading-[1.12] tracking-tight text-slate-900 sm:text-[44px]">
                Catch silent subscription creep in{" "}
                <span className="text-indigo-600">under 30 seconds.</span>
              </h1>

              <p className="mt-4 max-w-xl text-[15.5px] leading-relaxed text-slate-600">
                Drop a standard CSV or text-based PDF bank statement. SubRadar strips
                sensitive PII in memory, normalizes messy billing descriptors, flags
                silent price hikes and duplicate plans, and drafts ready-to-send
                cancellation emails.
              </p>

              {error && (
                <div className="mt-4 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
                  {error}
                </div>
              )}

              <div className="mt-7 flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={handleLaunchDemo}
                  disabled={launchingDemo}
                  className="inline-flex items-center gap-2 rounded-xl bg-slate-900 px-5 py-3 text-sm font-medium text-white shadow-sm transition-all hover:bg-slate-800 disabled:opacity-60"
                >
                  {launchingDemo ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Sparkles className="h-4 w-4 text-emerald-400" />
                  )}
                  {launchingDemo ? "Launching Demo Mode..." : "Launch 1-Click Demo Mode"}
                </button>

                <button
                  type="button"
                  onClick={() => setUploadModalOpen(true)}
                  disabled={launchingDemo}
                  className="inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-5 py-3 text-sm font-medium text-slate-800 transition-colors hover:bg-slate-50 disabled:opacity-60"
                >
                  <FileSpreadsheet className="h-4 w-4 text-indigo-600" />
                  Upload CSV / PDF
                </button>
              </div>

              <div className="mt-6 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-slate-500">
                <span className="inline-flex items-center gap-1.5">
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                  No account needed for Demo
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                  In-memory file processing
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                  SHA-256 duplicate protection
                </span>
              </div>
            </div>

            {/* Right-hand interactive normalization preview */}
            <div className="lg:col-span-6">
              <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-lg shadow-slate-900/5">
                <div className="flex items-center justify-between border-b border-slate-100 bg-slate-50/80 px-4 py-3">
                  <div className="flex items-center gap-2">
                    <span className="h-2 w-2 rounded-full bg-emerald-500" />
                    <span className="font-mono text-[11px] font-medium text-slate-600">
                      audit_preview · chase_sapphire_6mo.csv
                    </span>
                  </div>
                  <span className="rounded-md bg-emerald-50 px-2 py-0.5 font-mono text-[10.5px] font-semibold text-emerald-700 ring-1 ring-inset ring-emerald-200">
                    $780.84/yr savings found
                  </span>
                </div>

                <div className="divide-y divide-slate-100">
                  {PREVIEW_ROWS.map((row) => (
                    <div
                      key={row.raw}
                      className="flex items-center justify-between gap-3 px-4 py-2.5 text-xs transition-colors hover:bg-slate-50/70"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-mono text-[10.5px] text-slate-400">
                          {row.raw}
                        </p>
                        <div className="mt-0.5 flex items-center gap-2">
                          <span className="font-semibold text-slate-900">
                            {row.brand}
                          </span>
                          <span className="text-[11px] text-slate-400">·</span>
                          <span className="truncate text-[11px] text-slate-500">
                            {row.category}
                          </span>
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-2.5">
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10.5px] font-medium ring-1 ring-inset ${BADGE_CLASSES[row.badgeTone]}`}
                        >
                          {row.badge}
                        </span>
                        <span className="w-[72px] text-right font-mono text-[11.5px] font-medium tabular-nums text-slate-800">
                          {row.amount}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>

                <div className="flex items-center justify-between border-t border-slate-100 bg-slate-50/70 px-4 py-2.5 text-[11px] text-slate-500">
                  <span>106 rows normalized · 2 refund pairs netted</span>
                  <button
                    type="button"
                    onClick={handleLaunchDemo}
                    className="inline-flex items-center gap-1 font-medium text-indigo-600 hover:text-indigo-700"
                  >
                    Inspect live dashboard
                    <ArrowRight className="h-3 w-3" />
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* 4-Stage Agentic Pipeline */}
      <section id="pipeline" className="mx-auto max-w-6xl px-4 py-16 sm:px-6 lg:px-8">
        <div className="max-w-2xl">
          <p className="font-mono text-xs font-medium uppercase tracking-wider text-indigo-600">
            Deterministic + AI Architecture
          </p>
          <h2 className="mt-2 text-2xl font-semibold tracking-tight text-slate-900 sm:text-3xl">
            From raw bank statement to cancellation email in four stages
          </h2>
        </div>

        <div className="mt-10 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {[
            {
              step: "01",
              icon: ShieldCheck,
              title: "Parse & Redact PII",
              desc: "Extracts Date, Description, and Amount from CSV (with 1-step header mapping) or text-based PDF. Card digits, account numbers, and addresses are stripped in memory.",
            },
            {
              step: "02",
              icon: Cpu,
              title: "Merchant Normalization",
              desc: "Deduplicates unique raw strings into a single batch and maps obscure codes like GOOGLE *SVCS into canonical brands, narrow categories, and subscription likelihood.",
            },
            {
              step: "03",
              icon: TrendingUp,
              title: "Recurrence & Anomalies",
              desc: "Detects Monthly (27–33d), Quarterly (85–95d), and Annual (360–370d) intervals. Flags >2% fixed price hikes, >25% variable spikes, and 2+ category overlaps.",
            },
            {
              step: "04",
              icon: MailCheck,
              title: "Action Drafting Agent",
              desc: "Generates tailored cancellation, refund, or downgrade emails pre-filled with last charge date and amount—ready to copy, open via mailto:, and track as saved.",
            },
          ].map((item) => {
            const Icon = item.icon;
            return (
              <div
                key={item.step}
                className="flex flex-col rounded-2xl border border-slate-200/90 bg-white p-5 transition-shadow hover:shadow-sm"
              >
                <div className="flex items-center justify-between">
                  <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-slate-900 text-white">
                    <Icon className="h-4 w-4 text-emerald-400" strokeWidth={1.75} />
                  </span>
                  <span className="font-mono text-xs font-semibold text-slate-300">
                    {item.step}
                  </span>
                </div>
                <h3 className="mt-4 text-sm font-semibold text-slate-900">
                  {item.title}
                </h3>
                <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
                  {item.desc}
                </p>
              </div>
            );
          })}
        </div>
      </section>

      {/* Edge-Case Precision & Privacy */}
      <section
        id="edge-cases"
        className="border-t border-slate-200/80 bg-white py-16"
      >
        <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
          <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
            <div className="lg:col-span-4">
              <p className="font-mono text-xs font-medium uppercase tracking-wider text-emerald-600">
                Built for Real Statements
              </p>
              <h2 className="mt-2 text-2xl font-semibold tracking-tight text-slate-900">
                Engineered around messy bank-data edge cases
              </h2>
              <p className="mt-3 text-sm leading-relaxed text-slate-600">
                Naive interval scripts flag weekly coffee runs as subscriptions and
                double-count overlapping uploads. SubRadar enforces strict financial
                guardrails on every upload.
              </p>
              <button
                type="button"
                onClick={handleLaunchDemo}
                disabled={launchingDemo}
                className="mt-6 inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-900 transition-colors hover:bg-slate-50"
              >
                Explore all edge cases in Demo
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:col-span-8">
              {[
                {
                  icon: Fingerprint,
                  title: "SHA-256 Duplicate Prevention",
                  desc: "Upload overlapping Oct–Nov and Nov–Dec statements freely. Each row gets a deterministic hash enforced by a PostgreSQL UNIQUE constraint.",
                },
                {
                  icon: RefreshCcw,
                  title: "14-Day Refund & Reversal Netting",
                  desc: "A $168 trial renewal followed by a -$168 refund within 14 days is automatically paired and excluded from your active burn rate.",
                },
                {
                  icon: Layers,
                  title: "Variable Utility & Usage Guard",
                  desc: "Electricity (PG&E) and metered cloud (AWS, Vercel) are tracked on cadence without false alarms unless spend spikes by over 25%.",
                },
                {
                  icon: Lock,
                  title: "Ephemeral In-Memory Processing",
                  desc: "Raw CSV and PDF files are never written to disk. Every database query is strictly isolated to your authenticated session workspace.",
                },
              ].map((card) => {
                const Icon = card.icon;
                return (
                  <div
                    key={card.title}
                    className="rounded-xl border border-slate-200/90 bg-[#F8FAFC] p-4"
                  >
                    <div className="flex items-center gap-2.5">
                      <Icon className="h-4 w-4 text-indigo-600" strokeWidth={1.75} />
                      <h3 className="text-[13.5px] font-semibold text-slate-900">
                        {card.title}
                      </h3>
                    </div>
                    <p className="mt-2 text-xs leading-relaxed text-slate-600">
                      {card.desc}
                    </p>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </section>

      {/* Footer / Privacy strip */}
      <footer
        id="privacy"
        className="border-t border-slate-200/80 bg-[#F8FAFC] py-8"
      >
        <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-4 px-4 text-xs text-slate-500 sm:flex-row sm:px-6 lg:px-8">
          <div className="flex items-center gap-3">
            <BrandLogo />
            <span className="text-slate-300">|</span>
            <span>Privacy-first recurring spend telemetry</span>
          </div>
          <div className="flex items-center gap-4">
            <Link href="/auth" className="hover:text-slate-800">
              Sign In / Register
            </Link>
            <a
              href="/api/upload/sample?type=standard"
              className="hover:text-slate-800"
            >
              Sample CSV
            </a>
            <a href="/api/upload/sample?type=pdf" className="hover:text-slate-800">
              Sample PDF
            </a>
          </div>
        </div>
      </footer>

      <UploadStatementModal
        key={uploadModalOpen ? "upload-open" : "upload-closed"}
        open={uploadModalOpen}
        isAuthenticated={Boolean(initialUser)}
        onClose={() => setUploadModalOpen(false)}
        onComplete={() => {
          setUploadModalOpen(false);
          router.push("/dashboard");
          router.refresh();
        }}
      />
    </div>
  );
}
