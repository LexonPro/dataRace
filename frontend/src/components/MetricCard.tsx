import type { LucideIcon } from "lucide-react";
import { Minus, TrendingDown, TrendingUp } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { cn } from "@/lib/utils";

interface MetricCardProps {
  label: string;
  value: string | number;
  icon: LucideIcon;
  trend?: string;
  trendDirection?: "up" | "down" | "neutral";
  trendTone?: "positive" | "negative" | "neutral";
  subtitle?: string;
  isSample?: boolean;
  className?: string;
}

export function MetricCard({
  label,
  value,
  icon: Icon,
  trend,
  trendDirection = "neutral",
  trendTone = "neutral",
  subtitle,
  isSample = true,
  className,
}: MetricCardProps) {
  const TrendIcon =
    trendDirection === "up"
      ? TrendingUp
      : trendDirection === "down"
      ? TrendingDown
      : Minus;

  const toneClass =
    trendTone === "positive"
      ? "text-[#15803D]"
      : trendTone === "negative"
      ? "text-[#B91C1C]"
      : "text-[#475569]";

  return (
    <Card className={cn("overflow-hidden", className)}>
      <CardContent className="p-5">
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <div className="flex items-center gap-2">
              <span className="text-xs font-medium text-[#475569] truncate">
                {label}
              </span>
              {isSample && (
                <span className="rounded border border-[#E2E8F0] bg-[#F8FAFC] px-1.5 py-0.5 text-[10px] font-medium text-[#64748B]">
                  Sample
                </span>
              )}
            </div>
            <div className="font-mono text-2xl font-semibold tracking-tight text-[#0F172A]">
              {value}
            </div>
          </div>
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-[#C7D2FE] bg-[#EEF2FF] text-[#4F46E5]">
            <Icon className="h-4 w-4" aria-hidden="true" />
          </div>
        </div>
        {(trend || subtitle) && (
          <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
            {trend && (
              <span className={cn("inline-flex items-center gap-1 font-medium", toneClass)}>
                <TrendIcon className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{trend}</span>
              </span>
            )}
            {subtitle && (
              <span className="text-[#64748B] truncate">{subtitle}</span>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
