import { AlertTriangle, Clock, Lock, Pencil, Play, SearchCheck, ShieldAlert } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import type { ConflictEdge, OpType, Operation, Transaction } from "@/types/datarace";

interface TransactionTimelineProps {
  transactions: Transaction[];
  conflicts?: ConflictEdge[];
  selectedOpId?: string | null;
  activeStepSeq?: number | null;
  onSelectOperation?: (op: Operation) => void;
  className?: string;
}

function getOpVisual(op: Operation) {
  if (op.status === "ERROR") {
    return {
      icon: ShieldAlert,
      pillClass: "border-[#EF4444]/60 bg-[#EF4444]/15 text-[#FCA5A5]",
      label: "ERROR",
    };
  }
  if (op.status === "WAITING" || op.opType === "WAIT") {
    return {
      icon: Clock,
      pillClass: "border-[#F59E0B]/60 bg-[#F59E0B]/15 text-[#FCD34D]",
      label: "WAIT",
    };
  }
  const styles: Record<OpType, { icon: typeof Play; pillClass: string; label: string }> = {
    BEGIN: {
      icon: Play,
      pillClass: "border-[#32405C] bg-[#101522] text-[#94A3B8]",
      label: "BEGIN",
    },
    READ: {
      icon: SearchCheck,
      pillClass: "border-[#6366F1]/50 bg-[#6366F1]/12 text-[#C7D2FE]",
      label: "READ",
    },
    LOCK: {
      icon: Lock,
      pillClass: "border-[#22C55E]/50 bg-[#22C55E]/12 text-[#86EFAC]",
      label: "LOCK",
    },
    WRITE: {
      icon: Pencil,
      pillClass: "border-[#F59E0B]/50 bg-[#F59E0B]/12 text-[#FCD34D]",
      label: "WRITE",
    },
    WAIT: {
      icon: Clock,
      pillClass: "border-[#F59E0B]/60 bg-[#F59E0B]/15 text-[#FCD34D]",
      label: "WAIT",
    },
    COMMIT: {
      icon: Play,
      pillClass: "border-[#22C55E]/40 bg-[#22C55E]/10 text-[#86EFAC]",
      label: "COMMIT",
    },
    ABORT: {
      icon: ShieldAlert,
      pillClass: "border-[#EF4444]/50 bg-[#EF4444]/12 text-[#FCA5A5]",
      label: "ABORT",
    },
  };
  return styles[op.opType];
}

export function TransactionTimeline({
  transactions,
  conflicts = [],
  selectedOpId,
  activeStepSeq = null,
  onSelectOperation,
  className,
}: TransactionTimelineProps) {
  const allOps = transactions
    .flatMap((tx) => tx.operations)
    .sort((a, b) => a.seq - b.seq);
  const seqSteps = Array.from(new Set(allOps.map((o) => o.seq))).sort(
    (a, b) => a - b
  );
  const conflictingIds = new Set<string>();
  for (const edge of conflicts) {
    conflictingIds.add(edge.sourceOpId);
    conflictingIds.add(edge.targetOpId);
  }
  for (const op of allOps) {
    if (op.conflictsWithOpIds && op.conflictsWithOpIds.length > 0) {
      conflictingIds.add(op.opId);
    }
  }

  return (
    <div
      className={cn(
        "rounded-lg border border-[#232D42] bg-[#171F2E] overflow-hidden",
        className
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#232D42] bg-[#101522] px-4 py-2.5 text-xs text-[#94A3B8]">
        <span>Shared Execution Sequence Axis (ordered by observed step)</span>
        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-1 text-[#C7D2FE]">
            <SearchCheck className="h-3 w-3" /> Read
          </span>
          <span className="inline-flex items-center gap-1 text-[#FCD34D]">
            <Pencil className="h-3 w-3" /> Write
          </span>
          <span className="inline-flex items-center gap-1 text-[#86EFAC]">
            <Lock className="h-3 w-3" /> Lock
          </span>
          <span className="inline-flex items-center gap-1 text-[#FCA5A5]">
            <AlertTriangle className="h-3 w-3" /> Conflict / Error
          </span>
        </div>
      </div>

      <div className="overflow-x-auto">
        <div
          className="min-w-[680px]"
          style={{
            display: "grid",
            gridTemplateColumns: `190px repeat(${Math.max(seqSteps.length, 1)}, minmax(120px, 1fr))`,
          }}
        >
          {/* Time axis header */}
          <div className="border-b border-r border-[#232D42] bg-[#151B29] px-3 py-2 text-xs font-medium text-[#94A3B8]">
            Transaction Lane
          </div>
          {seqSteps.map((seq) => {
            const stepOp = allOps.find((o) => o.seq === seq);
            const isStepActive = activeStepSeq !== null && seq === activeStepSeq;
            return (
              <div
                key={`hdr-${seq}`}
                className={cn(
                  "border-b border-r border-[#232D42]/80 px-2.5 py-2 text-center font-mono text-[11px]",
                  isStepActive
                    ? "bg-[#6366F1]/18 text-[#F8FAFC] font-semibold"
                    : "bg-[#151B29] text-[#94A3B8]"
                )}
              >
                <div>Step #{seq}</div>
                {stepOp && (
                  <div className="text-[10px] opacity-80">
                    +{stepOp.startOffsetMs.toFixed(1)} ms
                  </div>
                )}
              </div>
            );
          })}

          {/* Transaction rows */}
          {transactions.map((tx) => (
            <div key={tx.txId} className="contents">
              <div className="border-b border-r border-[#232D42] bg-[#101522]/60 px-3 py-3 flex flex-col justify-center gap-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-xs font-semibold text-[#F8FAFC]">
                    {tx.txId}
                  </span>
                  <Badge
                    variant={tx.status === "ABORTED" ? "error" : "success"}
                    className="text-[10px] px-1.5 py-0"
                  >
                    {tx.status}
                  </Badge>
                </div>
                <span className="text-xs text-[#94A3B8] truncate">{tx.name}</span>
              </div>

              {seqSteps.map((seq) => {
                const op = tx.operations.find((o) => o.seq === seq);
                const isStepActive = activeStepSeq !== null && seq === activeStepSeq;
                const isDimmed =
                  activeStepSeq !== null && seq > activeStepSeq;

                if (!op) {
                  return (
                    <div
                      key={`${tx.txId}-${seq}`}
                      className={cn(
                        "border-b border-r border-[#232D42]/50 px-2 py-3 flex items-center justify-center",
                        isStepActive && "bg-[#6366F1]/8"
                      )}
                    >
                      <span className="h-px w-full bg-[#232D42]/60" />
                    </div>
                  );
                }

                const visual = getOpVisual(op);
                const OpIcon = visual.icon;
                const isSelected = selectedOpId === op.opId;
                const isConflictNode = conflictingIds.has(op.opId);

                return (
                  <div
                    key={op.opId}
                    className={cn(
                      "border-b border-r border-[#232D42]/50 p-2 flex items-center justify-center transition-opacity",
                      isStepActive && "bg-[#6366F1]/10",
                      isDimmed && "opacity-40"
                    )}
                  >
                    <button
                      type="button"
                      onClick={() => onSelectOperation?.(op)}
                      className={cn(
                        "w-full rounded-md border px-2 py-1.5 text-left transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#6366F1]",
                        visual.pillClass,
                        isConflictNode &&
                          "ring-1 ring-[#EF4444]/80",
                        isSelected &&
                          "ring-2 ring-[#6366F1] shadow-md bg-[#1A2336]"
                      )}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="inline-flex items-center gap-1 font-mono text-[11px] font-semibold">
                          <OpIcon className="h-3 w-3 shrink-0" />
                          {visual.label}
                        </span>
                        {isConflictNode && (
                          <AlertTriangle
                            className="h-3 w-3 text-[#EF4444] shrink-0"
                            aria-label="Conflicting operation"
                          />
                        )}
                      </div>
                      <div className="mt-0.5 truncate font-mono text-[10px] opacity-85">
                        {op.table ?? op.sql.split(" ")[0]}
                      </div>
                    </button>
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      </div>

      {conflicts.length > 0 && (
        <div className="border-t border-[#232D42] bg-[#101522]/80 px-4 py-2.5 space-y-1">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[#94A3B8]">
            Detected Conflict Dependencies
          </div>
          <div className="flex flex-wrap gap-2">
            {conflicts.map((edge) => (
              <div
                key={`${edge.sourceOpId}-${edge.targetOpId}`}
                className="inline-flex items-center gap-1.5 rounded border border-[#EF4444]/35 bg-[#EF4444]/10 px-2.5 py-1 text-xs text-[#FCA5A5]"
              >
                <span className="font-mono font-semibold">{edge.depType}</span>
                <span className="font-mono">
                  {edge.sourceTx} → {edge.targetTx}
                </span>
                <span className="text-[#94A3B8]">({edge.itemKey})</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
