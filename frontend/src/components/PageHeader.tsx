import type * as React from "react";
import { Database } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

interface PageHeaderProps {
  title: string;
  description?: string;
  actions?: React.ReactNode;
  isSampleData?: boolean;
  className?: string;
}

export function PageHeader({
  title,
  description,
  actions,
  isSampleData = false,
  className,
}: PageHeaderProps) {
  return (
    <div
      className={cn(
        "flex flex-col gap-3 border-b border-[#E2E8F0] pb-5 sm:flex-row sm:items-center sm:justify-between",
        className
      )}
    >
      <div className="min-w-0 space-y-1">
        <div className="flex flex-wrap items-center gap-2.5">
          <h1 className="text-xl font-semibold tracking-tight text-[#0F172A] sm:text-2xl">
            {title}
          </h1>
          {isSampleData && (
            <Badge variant="secondary" className="text-[11px]">
              <Database className="h-3 w-3 text-[#64748B]" aria-hidden="true" />
              <span>Sample Data</span>
            </Badge>
          )}
        </div>
        {description && (
          <p className="text-sm text-[#475569] max-w-2xl leading-relaxed">
            {description}
          </p>
        )}
      </div>
      {actions && (
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {actions}
        </div>
      )}
    </div>
  );
}
