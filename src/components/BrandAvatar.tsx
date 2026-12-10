import { cn, getBrandBadgeStyle, getBrandInitials } from "@/lib/utils";

interface BrandAvatarProps {
  name: string;
  size?: "sm" | "md" | "lg";
  className?: string;
}

export function BrandAvatar({ name, size = "md", className }: BrandAvatarProps) {
  const style = getBrandBadgeStyle(name);
  const initials = getBrandInitials(name);
  const sizeClass =
    size === "sm"
      ? "h-7 w-7 text-[11px] rounded-md"
      : size === "lg"
        ? "h-10 w-10 text-xs rounded-xl"
        : "h-8 w-8 text-[11px] rounded-lg";

  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center justify-center font-mono font-semibold tracking-tight ring-1 ring-inset ring-black/5",
        sizeClass,
        className
      )}
      style={{ backgroundColor: style.bg, color: style.text }}
      aria-hidden="true"
    >
      {initials}
    </span>
  );
}
