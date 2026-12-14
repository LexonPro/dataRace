import type * as React from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

interface ChartCardProps {
  title: string;
  description?: string;
  headerAction?: React.ReactNode;
  isSampleData?: boolean;
  children: React.ReactNode;
  className?: string;
}

export function ChartCard({
  title,
  description,
  headerAction,
  isSampleData = true,
  children,
  className,
}: ChartCardProps) {
  return (
    <Card className={cn("min-w-0", className)}>
      <CardHeader className="flex flex-row items-start justify-between gap-3 space-y-0 pb-3">
        <div className="min-w-0 space-y-1">
          <div className="flex items-center gap-2">
            <CardTitle>{title}</CardTitle>
            {isSampleData && (
              <Badge variant="secondary" className="text-[10px] px-1.5 py-0">
                Sample Data
              </Badge>
            )}
          </div>
          {description && <CardDescription>{description}</CardDescription>}
        </div>
        {headerAction && <div className="shrink-0">{headerAction}</div>}
      </CardHeader>
      <CardContent className="min-w-0">{children}</CardContent>
    </Card>
  );
}
