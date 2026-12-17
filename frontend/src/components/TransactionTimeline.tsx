import * as React from "react";
import {
  AlertTriangle,
  Clock,
  Lock,
  Pencil,
  Play,
  SearchCheck,
  ShieldAlert,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import type { ConflictEdge, OpType, Operation, Transaction } from "@/types/datarace";

interface TransactionTimelineProps {
  transactions: Transaction[];
  conflicts?: ConflictEdge[];
  selectedOpId?: string | null;
  selectedEdgeKey?: string | null;
  activeStepSeq?: number | null;
  onSelectOperation?: (op: Operation) => void;
  onSelectEdge?: (edge: ConflictEdge) => void;
  className?: string;
}

interface MeasuredConnector {
  key: string;
  edge: ConflictEdge;
  path: string;
  labelX: number;
  labelY: number;
}

function edgeKey(edge: ConflictEdge): string {
  return `${edge.sourceOpId}->${edge.targetOpId}:${edge.depType}`;
}

function getOpVisual(op: Operation) {
  if (op.status === "ERROR") {
    return {
      icon: ShieldAlert,
      pillClass: "border-[#FCA5A5] bg-[#FEF2F2] text-[#B91C1C]",
      label: "ERROR",
    };
  }
  if (op.status === "WAITING" || op.opType === "WAIT") {
    return {
      icon: Clock,
      pillClass: "border-[#FCD34D] bg-[#FFFBEB] text-[#B45309]",
      label: "WAIT",
    };
  }
  const styles: Record<OpType, { icon: typeof Play; pillClass: string; label: string }> = {
    BEGIN: {
      icon: Play,
      pillClass: "border-[#CBD5E1] bg-[#F8FAFC] text-[#475569]",
      label: "BEGIN",
    },
    READ: {
      icon: SearchCheck,
      pillClass: "border-[#C7D2FE] bg-[#EEF2FF] text-[#4338CA]",
      label: "READ",
    },
    LOCK: {
      icon: Lock,
      pillClass: "border-[#BBF7D0] bg-[#F0FDF4] text-[#15803D]",
      label: "LOCK",
    },
    WRITE: {
      icon: Pencil,
      pillClass: "border-[#FCD34D] bg-[#FFFBEB] text-[#B45309]",
      label: "WRITE",
    },
    WAIT: {
      icon: Clock,
      pillClass: "border-[#FCD34D] bg-[#FFFBEB] text-[#B45309]",
      label: "WAIT",
    },
    COMMIT: {
      icon: Play,
      pillClass: "border-[#BBF7D0] bg-[#F0FDF4] text-[#15803D]",
      label: "COMMIT",
    },
    ABORT: {
      icon: ShieldAlert,
      pillClass: "border-[#FCA5A5] bg-[#FEF2F2] text-[#B91C1C]",
      label: "ABORT",
    },
  };
  return styles[op.opType];
}

export function TransactionTimeline({
  transactions,
  conflicts = [],
  selectedOpId,
  selectedEdgeKey = null,
  activeStepSeq = null,
  onSelectOperation,
  onSelectEdge,
  className,
}: TransactionTimelineProps) {
  const gridContainerRef = React.useRef<HTMLDivElement | null>(null);
  const opNodeMapRef = React.useRef<Map<string, HTMLButtonElement>>(new Map());
  const [connectors, setConnectors] = React.useState<MeasuredConnector[]>([]);
  const [svgSize, setSvgSize] = React.useState<{ width: number; height: number }>({
    width: 0,
    height: 0,
  });

  const allOps = React.useMemo(
    () => transactions.flatMap((tx) => tx.operations).sort((a, b) => a.seq - b.seq),
    [transactions]
  );

  const seqSteps = React.useMemo(
    () => Array.from(new Set(allOps.map((o) => o.seq))).sort((a, b) => a - b),
    [allOps]
  );

  const conflictingIds = React.useMemo(() => {
    const ids = new Set<string>();
    for (const edge of conflicts) {
      ids.add(edge.sourceOpId);
      ids.add(edge.targetOpId);
    }
    for (const op of allOps) {
      if (op.conflictsWithOpIds && op.conflictsWithOpIds.length > 0) {
        ids.add(op.opId);
      }
    }
    return ids;
  }, [conflicts, allOps]);

  const highlightedEdgeEndpointIds = React.useMemo(() => {
    const ids = new Set<string>();
    for (const edge of conflicts) {
      const k = edgeKey(edge);
      if (
        k === selectedEdgeKey ||
        edge.sourceOpId === selectedOpId ||
        edge.targetOpId === selectedOpId
      ) {
        ids.add(edge.sourceOpId);
        ids.add(edge.targetOpId);
      }
    }
    return ids;
  }, [conflicts, selectedEdgeKey, selectedOpId]);

  const registerOpNode = React.useCallback(
    (opId: string) => (el: HTMLButtonElement | null) => {
      if (el) opNodeMapRef.current.set(opId, el);
      else opNodeMapRef.current.delete(opId);
    },
    []
  );

  const measureConnectors = React.useCallback(() => {
    const container = gridContainerRef.current;
    if (!container) return;

    const containerRect = container.getBoundingClientRect();
    const nextWidth = container.scrollWidth;
    const nextHeight = container.scrollHeight;

    const nextConnectors: MeasuredConnector[] = [];
    conflicts.forEach((edge, idx) => {
      const srcEl = opNodeMapRef.current.get(edge.sourceOpId);
      const dstEl = opNodeMapRef.current.get(edge.targetOpId);
      if (!srcEl || !dstEl) return;

      const sRect = srcEl.getBoundingClientRect();
      const dRect = dstEl.getBoundingClientRect();

      const sx = sRect.left - containerRect.left + sRect.width / 2;
      const sy = sRect.top - containerRect.top + sRect.height / 2;
      const dx = dRect.left - containerRect.left + dRect.width / 2;
      const dy = dRect.top - containerRect.top + dRect.height / 2;

      const midX = (sx + dx) / 2;
      const arcOffset = Math.abs(sy - dy) < 8 ? (idx % 2 === 0 ? -24 : 24) : 0;
      const ctrlY1 = sy + (dy - sy) * 0.2 + arcOffset;
      const ctrlY2 = dy - (dy - sy) * 0.2 + arcOffset;

      const path = `M ${sx.toFixed(1)} ${sy.toFixed(1)} C ${midX.toFixed(1)} ${ctrlY1.toFixed(1)}, ${midX.toFixed(1)} ${ctrlY2.toFixed(1)}, ${dx.toFixed(1)} ${dy.toFixed(1)}`;
      nextConnectors.push({
        key: edgeKey(edge),
        edge,
        path,
        labelX: midX,
        labelY: (sy + dy) / 2 + arcOffset * 0.5,
      });
    });

    setSvgSize({ width: nextWidth, height: nextHeight });
    setConnectors(nextConnectors);
  }, [conflicts]);

  React.useLayoutEffect(() => {
    measureConnectors();
    const container = gridContainerRef.current;
    if (!container || typeof ResizeObserver === "undefined") return;

    const ro = new ResizeObserver(() => {
      measureConnectors();
    });
    ro.observe(container);
    window.addEventListener("resize", measureConnectors);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", measureConnectors);
    };
  }, [measureConnectors, transactions]);

  return (
    <div
      className={cn(
        "rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] shadow-[0_1px_2px_rgba(15,23,42,0.04)] overflow-hidden",
        className
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E2E8F0] bg-[#F8FAFC] px-4 py-2.5 text-xs text-[#475569]">
        <span>Shared Execution Sequence Axis (ordered by observed step)</span>
        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-1 text-[#4338CA]">
            <SearchCheck className="h-3 w-3" /> Read
          </span>
          <span className="inline-flex items-center gap-1 text-[#B45309]">
            <Pencil className="h-3 w-3" /> Write / Wait
          </span>
          <span className="inline-flex items-center gap-1 text-[#15803D]">
            <Lock className="h-3 w-3" /> Lock
          </span>
          <span className="inline-flex items-center gap-1 text-[#B91C1C]">
            <AlertTriangle className="h-3 w-3" /> Conflict / Error
          </span>
        </div>
      </div>

      <div className="overflow-x-auto">
        <div
          ref={gridContainerRef}
          className="relative min-w-[680px]"
          style={{
            display: "grid",
            gridTemplateColumns: `195px repeat(${Math.max(seqSteps.length, 1)}, minmax(124px, 1fr))`,
          }}
        >
          {/* SVG overlay drawing conflict links between operations */}
          {connectors.length > 0 && svgSize.width > 0 && (
            <svg
              aria-hidden="true"
              width={svgSize.width}
              height={svgSize.height}
              className="pointer-events-none absolute inset-0 z-10 overflow-visible"
            >
              <defs>
                <marker
                  id="dr-arrow-ww"
                  viewBox="0 0 10 10"
                  refX="8"
                  refY="5"
                  markerWidth="6"
                  markerHeight="6"
                  orient="auto-start-reverse"
                >
                  <path d="M 0 1.5 L 9 5 L 0 8.5 z" fill="#DC2626" />
                </marker>
                <marker
                  id="dr-arrow-rw"
                  viewBox="0 0 10 10"
                  refX="8"
                  refY="5"
                  markerWidth="6"
                  markerHeight="6"
                  orient="auto-start-reverse"
                >
                  <path d="M 0 1.5 L 9 5 L 0 8.5 z" fill="#D97706" />
                </marker>
              </defs>

              {connectors.map((c) => {
                const isFocused =
                  c.key === selectedEdgeKey ||
                  c.edge.sourceOpId === selectedOpId ||
                  c.edge.targetOpId === selectedOpId;
                const strokeColor =
                  c.edge.depType === "WW" ? "#DC2626" : "#D97706";
                const markerId =
                  c.edge.depType === "WW"
                    ? "url(#dr-arrow-ww)"
                    : "url(#dr-arrow-rw)";
                return (
                  <g key={c.key} opacity={isFocused || !selectedEdgeKey ? 0.95 : 0.35}>
                    <path
                      d={c.path}
                      fill="none"
                      stroke={strokeColor}
                      strokeWidth={isFocused ? 2.25 : 1.6}
                      strokeDasharray={c.edge.depType === "WW" ? undefined : "5 3"}
                      markerEnd={markerId}
                    />
                    <rect
                      x={c.labelX - 14}
                      y={c.labelY - 9}
                      width="28"
                      height="18"
                      rx="4"
                      fill="#FFFFFF"
                      stroke={strokeColor}
                      strokeWidth="1.2"
                    />
                    <text
                      x={c.labelX}
                      y={c.labelY + 3.5}
                      textAnchor="middle"
                      fill="#0F172A"
                      fontSize="10"
                      fontFamily="var(--dr-font-mono)"
                      fontWeight="600"
                    >
                      {c.edge.depType}
                    </text>
                  </g>
                );
              })}
            </svg>
          )}

          {/* Time axis header */}
          <div className="border-b border-r border-[#E2E8F0] bg-[#F1F5F9] px-3 py-2 text-xs font-medium text-[#475569]">
            Transaction Lane
          </div>
          {seqSteps.map((seq) => {
            const stepOp = allOps.find((o) => o.seq === seq);
            const isStepActive = activeStepSeq !== null && seq === activeStepSeq;
            return (
              <div
                key={`hdr-${seq}`}
                className={cn(
                  "border-b border-r border-[#E2E8F0] px-2.5 py-2 text-center font-mono text-[11px]",
                  isStepActive
                    ? "bg-[#EEF2FF] text-[#3730A3] font-semibold"
                    : "bg-[#F1F5F9] text-[#475569]"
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
              <div className="border-b border-r border-[#E2E8F0] bg-[#F8FAFC] px-3 py-3 flex flex-col justify-center gap-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-xs font-semibold text-[#0F172A]">
                    {tx.txId}
                  </span>
                  <Badge
                    variant={tx.status === "ABORTED" ? "error" : "success"}
                    className="text-[10px] px-1.5 py-0"
                  >
                    {tx.status}
                  </Badge>
                </div>
                <span className="text-xs text-[#475569] truncate">{tx.name}</span>
                <span className="font-mono text-[10px] text-[#64748B]">
                  R:{tx.readSet.length} W:{tx.writeSet.length} L:{tx.lockSet.length}
                </span>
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
                        "border-b border-r border-[#E2E8F0]/70 px-2 py-3 flex items-center justify-center",
                        isStepActive && "bg-[#EEF2FF]/60"
                      )}
                    >
                      <span className="h-px w-full bg-[#CBD5E1]" />
                    </div>
                  );
                }

                const visual = getOpVisual(op);
                const OpIcon = visual.icon;
                const isSelected = selectedOpId === op.opId;
                const isConflictNode = conflictingIds.has(op.opId);
                const isEdgePeer = highlightedEdgeEndpointIds.has(op.opId);

                return (
                  <div
                    key={op.opId}
                    className={cn(
                      "relative z-20 border-b border-r border-[#E2E8F0]/70 p-2 flex items-center justify-center transition-opacity",
                      isStepActive && "bg-[#EEF2FF]/70",
                      isDimmed && "opacity-40"
                    )}
                  >
                    <button
                      ref={registerOpNode(op.opId)}
                      type="button"
                      data-op-id={op.opId}
                      onClick={() => onSelectOperation?.(op)}
                      className={cn(
                        "w-full rounded-md border px-2 py-1.5 text-left transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4F46E5]",
                        visual.pillClass,
                        isConflictNode && "ring-1 ring-[#DC2626]/70",
                        isEdgePeer && !isSelected && "ring-2 ring-[#D97706]",
                        isSelected && "ring-2 ring-[#4F46E5] shadow-md"
                      )}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="inline-flex items-center gap-1 font-mono text-[11px] font-semibold">
                          <OpIcon className="h-3 w-3 shrink-0" />
                          {visual.label}
                        </span>
                        {isConflictNode && (
                          <AlertTriangle
                            className="h-3 w-3 text-[#DC2626] shrink-0"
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
        <div className="border-t border-[#E2E8F0] bg-[#F8FAFC] px-4 py-2.5 space-y-1.5">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[#475569]">
            Detected Conflict Dependencies (click to focus endpoints)
          </div>
          <div className="flex flex-wrap gap-2">
            {conflicts.map((edge) => {
              const k = edgeKey(edge);
              const isEdgeSelected =
                k === selectedEdgeKey ||
                edge.sourceOpId === selectedOpId ||
                edge.targetOpId === selectedOpId;
              return (
                <button
                  key={k}
                  type="button"
                  onClick={() => onSelectEdge?.(edge)}
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded border px-2.5 py-1 text-xs transition-colors cursor-pointer",
                    isEdgeSelected
                      ? "border-[#DC2626] bg-[#FEE2E2] text-[#991B1B]"
                      : "border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C] hover:border-[#F87171]"
                  )}
                >
                  <span className="font-mono font-semibold">{edge.depType}</span>
                  <span className="font-mono">
                    {edge.sourceTx} → {edge.targetTx}
                  </span>
                  <span className="text-[#475569]">({edge.itemKey})</span>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
