import NumberFlow, { type Format } from "@number-flow/react";
import { cn } from "@/lib/utils";

export interface KpiCardProps {
  label: string;
  value: number;
  format?: Format;
  prefix?: string;
  suffix?: string;
  delta?: string;
  deltaTone?: "positive" | "negative" | "neutral";
  caption?: string;
  className?: string;
}

/**
 * Flat, semantic KPI metric card powered by NumberFlow for smooth per-digit
 * transitions with tabular-nums and automatic prefers-reduced-motion support.
 */
export function KpiCard({
  label,
  value,
  format,
  prefix,
  suffix,
  delta,
  deltaTone = "neutral",
  caption,
  className,
}: KpiCardProps) {
  return (
    <div
      className={cn(
        "rounded-[var(--ui-radius-card,12px)] border border-border bg-card p-4 text-card-foreground shadow-[var(--ui-shadow-card)]",
        className
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-muted-foreground">
          {label}
        </span>
        {delta && (
          <span
            className={cn(
              "inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium tabular-nums",
              deltaTone === "positive" &&
                "bg-positive text-positive-foreground",
              deltaTone === "negative" &&
                "bg-alert text-alert-foreground",
              deltaTone === "neutral" && "bg-muted text-muted-foreground"
            )}
          >
            {delta}
          </span>
        )}
      </div>

      <div className="mt-2 text-2xl font-medium tracking-tight tabular-nums text-foreground">
        <NumberFlow
          value={value}
          format={format}
          prefix={prefix}
          suffix={suffix}
          transformTiming={{ duration: 240, easing: "ease-out" }}
          spinTiming={{ duration: 240, easing: "ease-out" }}
        />
      </div>

      {caption && (
        <p className="mt-1 truncate text-xs text-muted-foreground" title={caption}>
          {caption}
        </p>
      )}
    </div>
  );
}
