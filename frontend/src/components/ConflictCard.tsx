import { ArrowRight, GitBranch, Table2 } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  DetectionStatusBadge,
  IsolationBadge,
  SeverityBadge,
} from "@/components/StatusBadge";
import type { Conflict } from "@/types/datarace";
import { cn } from "@/lib/utils";

interface ConflictCardProps {
  conflict: Conflict;
  selected?: boolean;
  onSelect?: (conflict: Conflict) => void;
  className?: string;
}

const CONFLICT_TYPE_LABELS: Record<Conflict["conflictType"], string> = {
  LOST_UPDATE: "Lost Update",
  WRITE_SKEW: "Write Skew",
  NON_REPEATABLE_READ: "Non-Repeatable Read",
  PHANTOM_READ: "Phantom Read",
  INVENTORY_OVERSELLING: "Inventory Overselling",
};

export function ConflictCard({
  conflict,
  selected = false,
  onSelect,
  className,
}: ConflictCardProps) {
  return (
    <Card
      onClick={onSelect ? () => onSelect(conflict) : undefined}
      className={cn(
        "transition-colors",
        onSelect && "cursor-pointer hover:border-[#CBD5E1]",
        selected && "border-[#4F46E5] bg-[#EEF2FF]/60 ring-1 ring-[#4F46E5]/30",
        className
      )}
    >
      <CardContent className="p-4 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="space-y-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-xs text-[#64748B]">
                {conflict.conflictId}
              </span>
              <Badge variant="accent">
                {CONFLICT_TYPE_LABELS[conflict.conflictType]}
              </Badge>
            </div>
            <h4 className="text-sm font-semibold text-[#0F172A] leading-snug">
              {conflict.title}
            </h4>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <SeverityBadge severity={conflict.severity} />
            <DetectionStatusBadge status={conflict.detectionStatus} />
          </div>
        </div>

        <p className="text-xs text-[#475569] leading-relaxed line-clamp-2">
          {conflict.plainExplanation}
        </p>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#E2E8F0] text-xs text-[#475569]">
          <div className="flex flex-wrap items-center gap-3">
            <span className="inline-flex items-center gap-1 font-mono">
              <Table2 className="h-3.5 w-3.5 text-[#4F46E5]" aria-hidden="true" />
              {conflict.recordKey}
            </span>
            <span className="inline-flex items-center gap-1 font-mono">
              <GitBranch className="h-3.5 w-3.5 text-[#64748B]" aria-hidden="true" />
              {conflict.transactions.join(" ↔ ")}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <IsolationBadge level={conflict.isolationLevel} />
            {onSelect && (
              <ArrowRight className="h-3.5 w-3.5 text-[#64748B]" aria-hidden="true" />
            )}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
