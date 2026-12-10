import { cn } from "@/lib/utils";

interface BrandLogoProps {
  className?: string;
  showBadge?: boolean;
}

export function BrandLogo({ className, showBadge = false }: BrandLogoProps) {
  return (
    <span className={cn("inline-flex items-center gap-2.5 select-none", className)}>
      <span className="relative flex h-8 w-8 items-center justify-center rounded-lg bg-[#0F172A] text-white shadow-xs">
        <svg
          width="18"
          height="18"
          viewBox="0 0 24 24"
          fill="none"
          aria-hidden="true"
        >
          <circle cx="12" cy="12" r="9" stroke="currentColor" strokeOpacity="0.35" strokeWidth="1.75" />
          <circle cx="12" cy="12" r="5" stroke="currentColor" strokeOpacity="0.65" strokeWidth="1.75" />
          <path
            d="M12 12L18.2 5.8"
            stroke="#34D399"
            strokeWidth="2"
            strokeLinecap="round"
          />
          <circle cx="12" cy="12" r="2" fill="#FFFFFF" />
          <circle cx="16.5" cy="7.5" r="1.6" fill="#34D399" />
        </svg>
      </span>
      <span className="flex items-center gap-1.5">
        <span className="text-[16px] font-semibold tracking-tight text-[#0F172A]">
          SubRadar
        </span>
        {showBadge && (
          <span className="rounded-full border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-mono text-[10px] font-medium text-slate-500">
            v1.0
          </span>
        )}
      </span>
    </span>
  );
}
