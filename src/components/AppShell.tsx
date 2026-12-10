"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  Activity,
  FileUp,
  Layers,
  ListChecks,
  LogOut,
  Menu,
  ReceiptText,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  X,
} from "lucide-react";
import { BrandLogo } from "./BrandLogo";
import { cn } from "@/lib/utils";
import type { SafeUser } from "@/lib/auth";

interface AppShellProps {
  user: SafeUser;
  openAlertsCount?: number;
  isStatelessDemo?: boolean;
  children: ReactNode;
  onDataReset?: () => void;
}

const NAV_ITEMS = [
  { href: "/dashboard", label: "Dashboard", icon: Activity },
  { href: "/upload", label: "Upload Statement", icon: FileUp },
  { href: "/subscriptions", label: "Subscriptions", icon: Layers },
  { href: "/action-center", label: "Action Center", icon: ListChecks, showBadge: true },
  { href: "/transactions", label: "Transactions", icon: ReceiptText },
];

export function AppShell({
  user,
  openAlertsCount = 0,
  isStatelessDemo = false,
  children,
  onDataReset,
}: AppShellProps) {
  const pathname = usePathname();
  const router = useRouter();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);

  async function handleLogout() {
    setLoggingOut(true);
    try {
      await fetch("/api/auth/logout", { method: "POST" });
      router.push("/");
      router.refresh();
    } finally {
      setLoggingOut(false);
    }
  }

  async function handleResetDemo() {
    if (isStatelessDemo) {
      if (onDataReset) onDataReset();
      return;
    }
    setResetting(true);
    try {
      const res = await fetch("/api/auth/demo", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reset: true }),
      });
      if (res.ok) {
        if (onDataReset) {
          onDataReset();
        } else {
          router.refresh();
          window.location.reload();
        }
      }
    } finally {
      setResetting(false);
    }
  }

  const sidebarContent = (
    <div className="flex h-full flex-col justify-between bg-white">
      <div>
        <div className="flex h-16 items-center justify-between border-b border-slate-200/80 px-5">
          <Link href="/" className="focus:outline-none">
            <BrandLogo showBadge />
          </Link>
          <button
            type="button"
            onClick={() => setMobileOpen(false)}
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 lg:hidden"
            aria-label="Close menu"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <nav className="space-y-1 p-3" aria-label="Workspace navigation">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active =
              pathname === item.href || pathname.startsWith(`${item.href}/`);
            return (
              <Link
                key={item.href}
                href={
                  isStatelessDemo && item.href === "/dashboard"
                    ? "/dashboard?demo=true"
                    : item.href
                }
                onClick={() => setMobileOpen(false)}
                className={cn(
                  "flex items-center justify-between rounded-lg px-3 py-2 text-[13.5px] font-medium transition-colors",
                  active
                    ? "bg-slate-900 text-white shadow-xs"
                    : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                )}
              >
                <span className="flex items-center gap-2.5">
                  <Icon
                    className={cn(
                      "h-4 w-4 shrink-0",
                      active ? "text-emerald-400" : "text-slate-400"
                    )}
                    strokeWidth={1.75}
                  />
                  {item.label}
                </span>
                {item.showBadge && openAlertsCount > 0 && (
                  <span
                    className={cn(
                      "inline-flex min-w-[20px] items-center justify-center rounded-full px-1.5 py-0.5 font-mono text-[11px] font-semibold tabular-nums",
                      active
                        ? "bg-rose-500 text-white"
                        : "bg-rose-50 text-rose-700 ring-1 ring-inset ring-rose-200"
                    )}
                  >
                    {openAlertsCount}
                  </span>
                )}
              </Link>
            );
          })}
        </nav>

        <div className="mx-3 mt-4 rounded-xl border border-slate-200/80 bg-slate-50/70 p-3.5">
          <div className="flex items-center gap-2 text-xs font-medium text-slate-800">
            <ShieldCheck className="h-4 w-4 text-emerald-600" strokeWidth={1.75} />
            Privacy-First Audit
          </div>
          <p className="mt-1 text-[11.5px] leading-relaxed text-slate-500">
            Statements are parsed strictly in memory. PII is stripped before storage and no bank passwords are used.
          </p>
        </div>
      </div>

      <div className="border-t border-slate-200/80 p-3.5">
        <div className="flex items-center gap-2.5 rounded-lg px-2 py-1.5">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-indigo-50 font-mono text-xs font-semibold text-indigo-700 ring-1 ring-inset ring-indigo-200/70">
            {user.name
              .split(" ")
              .map((p) => p[0])
              .slice(0, 2)
              .join("")
              .toUpperCase()}
          </div>
          <div className="min-w-0 flex-1">
            <p className="truncate text-[13px] font-medium text-slate-900">
              {user.name}
            </p>
            <p className="truncate text-[11px] text-slate-500">
              {user.isDemo ? "Isolated Demo Sandbox" : user.email}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={handleLogout}
          disabled={loggingOut}
          className="mt-2 flex w-full items-center justify-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-600 transition-colors hover:bg-slate-50 hover:text-slate-900 disabled:opacity-50"
        >
          <LogOut className="h-3.5 w-3.5" />
          {loggingOut ? "Signing out..." : user.isDemo ? "Exit Demo" : "Sign Out"}
        </button>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen bg-[#F8FAFC] text-slate-900">
      {/* Desktop Sidebar */}
      <aside className="hidden w-[248px] shrink-0 border-r border-slate-200/90 bg-white lg:fixed lg:inset-y-0 lg:left-0 lg:block lg:z-30">
        {sidebarContent}
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-slate-900/30 backdrop-blur-[1px]"
            onClick={() => setMobileOpen(false)}
          />
          <aside className="relative z-10 w-[264px] max-w-[85vw] border-r border-slate-200 shadow-xl">
            {sidebarContent}
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col lg:pl-[248px]">
        {/* Mobile top bar */}
        <header className="sticky top-0 z-20 flex h-14 items-center justify-between border-b border-slate-200 bg-white/95 px-4 backdrop-blur lg:hidden">
          <button
            type="button"
            onClick={() => setMobileOpen(true)}
            className="rounded-lg p-2 text-slate-600 hover:bg-slate-100"
            aria-label="Open menu"
          >
            <Menu className="h-5 w-5" />
          </button>
          <Link href="/dashboard">
            <BrandLogo />
          </Link>
          <div className="w-9" />
        </header>

        {/* Subtle Demo Mode Banner */}
        {user.isDemo && (
          <div className="border-b border-indigo-200/70 bg-indigo-50/70 px-4 py-2 sm:px-6 lg:px-8">
            <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2 text-indigo-900">
                <Sparkles className="h-3.5 w-3.5 shrink-0 text-indigo-600" />
                <span>
                  <strong className="font-semibold">Demo Mode active.</strong>{" "}
                  Pre-loaded with 6 months of synthetic bank transactions in an isolated workspace.
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleResetDemo}
                  disabled={resetting}
                  className="inline-flex items-center gap-1 rounded-md border border-indigo-200 bg-white px-2.5 py-1 text-[11.5px] font-medium text-indigo-800 transition-colors hover:bg-indigo-100/60 disabled:opacity-50"
                >
                  <RotateCcw className={cn("h-3 w-3", resetting && "animate-spin")} />
                  {resetting ? "Resetting..." : "Reset Data"}
                </button>
                <Link
                  href={isStatelessDemo ? "/auth?mode=register" : "/auth?mode=register&convert=1"}
                  className="inline-flex items-center rounded-md bg-indigo-600 px-2.5 py-1 text-[11.5px] font-medium text-white transition-colors hover:bg-indigo-700"
                >
                  {isStatelessDemo ? "Sign Up Free" : "Save Account"}
                </Link>
              </div>
            </div>
          </div>
        )}

        <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
          {children}
        </main>
      </div>
    </div>
  );
}
