import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export const SUBSCRIPTION_CATEGORIES = [
  "Music Streaming",
  "Video Streaming",
  "Cloud Storage",
  "AI Tools",
  "Design & Creative",
  "Productivity & SaaS",
  "Developer Cloud",
  "News & Media",
  "Security & Privacy",
  "Fitness & Wellness",
  "Shopping Membership",
  "Utilities & Telecom",
  "Education & Learning",
  "Other",
] as const;

export const NARROW_OVERLAP_CATEGORIES = new Set<string>([
  "Music Streaming",
  "Video Streaming",
  "Cloud Storage",
  "AI Tools",
  "Design & Creative",
  "Security & Privacy",
  "News & Media",
  "Fitness & Wellness",
]);

export const CATEGORY_COLORS: Record<string, string> = {
  "AI Tools": "#4F46E5",
  "Cloud Storage": "#0284C7",
  "Video Streaming": "#E11D48",
  "Music Streaming": "#059669",
  "Design & Creative": "#7C3AED",
  "Productivity & SaaS": "#2563EB",
  "Developer Cloud": "#0D9488",
  "News & Media": "#475569",
  "Security & Privacy": "#0F766E",
  "Fitness & Wellness": "#D97706",
  "Shopping Membership": "#EA580C",
  "Utilities & Telecom": "#64748B",
  "Education & Learning": "#9333EA",
  Other: "#94A3B8",
};

export function getCategoryColor(category: string): string {
  return CATEGORY_COLORS[category] ?? "#64748B";
}

export function formatCurrency(
  value: number | string | null | undefined,
  options?: { compact?: boolean; showSign?: boolean }
): string {
  const num = typeof value === "string" ? Number.parseFloat(value) : (value ?? 0);
  const safe = Number.isFinite(num) ? num : 0;
  const formatted = new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    minimumFractionDigits: options?.compact && Math.abs(safe) >= 100 ? 0 : 2,
    maximumFractionDigits: options?.compact && Math.abs(safe) >= 100 ? 0 : 2,
  }).format(Math.abs(safe));

  if (safe < 0) return `-${formatted}`;
  if (options?.showSign && safe > 0) return `+${formatted}`;
  return formatted;
}

export function formatDateShort(dateStr: string | null | undefined): string {
  if (!dateStr) return "—";
  const parts = dateStr.slice(0, 10).split("-");
  if (parts.length !== 3) return dateStr;
  const dt = new Date(Date.UTC(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2])));
  if (Number.isNaN(dt.getTime())) return dateStr;
  return new Intl.DateTimeFormat("en-IN", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    timeZone: "Asia/Kolkata",
  }).format(dt);
}

export function formatMonthLabel(ym: string): string {
  const [y, m] = ym.split("-");
  if (!y || !m) return ym;
  const dt = new Date(Date.UTC(Number(y), Number(m) - 1, 1));
  return new Intl.DateTimeFormat("en-IN", {
    month: "short",
    year: "2-digit",
    timeZone: "Asia/Kolkata",
  }).format(dt);
}

export function computeMonthlyNormalized(amount: number, cycle: string): number {
  if (!Number.isFinite(amount) || amount < 0) return 0;
  switch (cycle) {
    case "quarterly":
      return Math.round((amount / 3) * 100) / 100;
    case "annual":
      return Math.round((amount / 12) * 100) / 100;
    case "monthly":
    case "variable":
    default:
      return Math.round(amount * 100) / 100;
  }
}

export function computeNextExpectedDate(lastDateStr: string, cycle: string): string {
  const [y, m, d] = lastDateStr.slice(0, 10).split("-").map(Number);
  if (!y || !m || !d) return lastDateStr;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (cycle === "quarterly") {
    dt.setUTCMonth(dt.getUTCMonth() + 3);
  } else if (cycle === "annual") {
    dt.setUTCFullYear(dt.getUTCFullYear() + 1);
  } else {
    dt.setUTCMonth(dt.getUTCMonth() + 1);
  }
  return dt.toISOString().slice(0, 10);
}

export function getCycleLabel(cycle: string, isVariable?: boolean): string {
  if (isVariable || cycle === "variable") return "Variable";
  switch (cycle) {
    case "monthly":
      return "Monthly";
    case "quarterly":
      return "Quarterly";
    case "annual":
      return "Annual";
    default:
      return cycle;
  }
}

export function getCycleSuffix(cycle: string): string {
  switch (cycle) {
    case "quarterly":
      return "/qtr";
    case "annual":
      return "/yr";
    default:
      return "/mo";
  }
}

export function getBrandInitials(name: string): string {
  const cleaned = name.replace(/[^a-zA-Z0-9\s]/g, " ").trim();
  const words = cleaned.split(/\s+/).filter(Boolean);
  if (words.length === 0) return "SR";
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return (words[0][0] + words[1][0]).toUpperCase();
}

export function getBrandBadgeStyle(name: string): { bg: string; text: string } {
  const lower = name.toLowerCase();
  if (lower.includes("netflix")) return { bg: "#FEE2E2", text: "#B91C1C" };
  if (lower.includes("spotify")) return { bg: "#DCFCE7", text: "#15803D" };
  if (lower.includes("apple") || lower.includes("icloud")) return { bg: "#F1F5F9", text: "#0F172A" };
  if (lower.includes("google") || lower.includes("youtube")) return { bg: "#DBEAFE", text: "#1D4ED8" };
  if (lower.includes("dropbox")) return { bg: "#E0F2FE", text: "#0369A1" };
  if (lower.includes("adobe")) return { bg: "#FFE4E6", text: "#BE123C" };
  if (lower.includes("chatgpt") || lower.includes("openai")) return { bg: "#D1FAE5", text: "#047857" };
  if (lower.includes("claude") || lower.includes("anthropic")) return { bg: "#FFEDD5", text: "#C2410C" };
  if (lower.includes("amazon") || lower.includes("aws")) return { bg: "#FEF3C7", text: "#B45309" };
  if (lower.includes("microsoft")) return { bg: "#E0E7FF", text: "#3730A3" };
  if (lower.includes("1password")) return { bg: "#E0F2FE", text: "#075985" };
  if (lower.includes("notion")) return { bg: "#F1F5F9", text: "#1E293B" };
  if (lower.includes("figma") || lower.includes("canva")) return { bg: "#EDE9FE", text: "#6D28D9" };
  const palette = [
    { bg: "#EEF2FF", text: "#4338CA" },
    { bg: "#ECFDF5", text: "#047857" },
    { bg: "#F0F9FF", text: "#0369A1" },
    { bg: "#FFFBEB", text: "#B45309" },
    { bg: "#F5F3FF", text: "#6D28D9" },
    { bg: "#F1F5F9", text: "#334155" },
  ];
  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = (hash * 31 + name.charCodeAt(i)) | 0;
  }
  return palette[Math.abs(hash) % palette.length];
}
