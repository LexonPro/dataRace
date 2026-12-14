import * as React from "react";
import { useSearchParams } from "react-router-dom";
import {
  ChevronLeft,
  ChevronRight,
  Lock,
  Pause,
  Play,
  RotateCcw,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/EmptyState";
import { PageHeader } from "@/components/PageHeader";
import { SQLCodeBlock } from "@/components/SQLCodeBlock";
import {
  IsolationBadge,
  RunResultBadge,
  RunStatusBadge,
} from "@/components/StatusBadge";
import { TransactionTimeline } from "@/components/TransactionTimeline";
import { dataraceService } from "@/services/dataraceService";
import type { Operation, TestRun } from "@/types/datarace";
import { formatDurationMs } from "@/lib/utils";

export function TraceExplorerPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [runs, setRuns] = React.useState<TestRun[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [selectedOp, setSelectedOp] = React.useState<Operation | null>(null);
  const [playbackIdx, setPlaybackIdx] = React.useState<number | null>(null);
  const [playing, setPlaying] = React.useState(false);

  React.useEffect(() => {
    void dataraceService
      .listRuns()
      .then((list) => setRuns(list))
      .finally(() => setLoading(false));
  }, []);

  const selectedRunId = searchParams.get("run") ?? runs[0]?.runId ?? "";
  const activeRun = runs.find((r) => r.runId === selectedRunId) ?? runs[0];

  const orderedOps = React.useMemo(() => {
    if (!activeRun) return [];
    return activeRun.transactions
      .flatMap((tx) => tx.operations)
      .sort((a, b) => a.seq - b.seq);
  }, [activeRun]);

  React.useEffect(() => {
    const firstOp = orderedOps[0] ?? null;
    setSelectedOp(firstOp);
    setPlaybackIdx(null);
    setPlaying(false);
  }, [activeRun?.runId]);

  React.useEffect(() => {
    if (!playing || orderedOps.length === 0) return;
    const timer = window.setInterval(() => {
      setPlaybackIdx((prev) => {
        const next = prev === null ? 0 : prev + 1;
        if (next >= orderedOps.length) {
          setPlaying(false);
          return orderedOps.length - 1;
        }
        const op = orderedOps[next];
        if (op) setSelectedOp(op);
        return next;
      });
    }, 850);
    return () => window.clearInterval(timer);
  }, [playing, orderedOps]);

  const stepForward = React.useCallback(() => {
    if (orderedOps.length === 0) return;
    setPlaying(false);
    setPlaybackIdx((prev) => {
      const next = prev === null ? 0 : Math.min(orderedOps.length - 1, prev + 1);
      const op = orderedOps[next];
      if (op) setSelectedOp(op);
      return next;
    });
  }, [orderedOps]);

  const stepBack = React.useCallback(() => {
    if (orderedOps.length === 0) return;
    setPlaying(false);
    setPlaybackIdx((prev) => {
      const next = prev === null ? 0 : Math.max(0, prev - 1);
      const op = orderedOps[next];
      if (op) setSelectedOp(op);
      return next;
    });
  }, [orderedOps]);

  React.useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (e.key === "ArrowRight") {
        e.preventDefault();
        stepForward();
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        stepBack();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [stepForward, stepBack]);

  const activeStepSeq =
    playbackIdx !== null && orderedOps[playbackIdx]
      ? orderedOps[playbackIdx]!.seq
      : null;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Transaction Trace Explorer"
        description="Inspect interleaved SQL execution lanes, shared timeline offsets, locks, and operation payloads. Use Arrow Left / Right keys for step playback."
        isSampleData
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Select test run trace"
              value={activeRun?.runId ?? ""}
              onChange={(e) => {
                setSearchParams({ run: e.target.value });
              }}
              className="h-9 max-w-[280px] rounded-md border border-[#232D42] bg-[#0B0F19] px-3 text-xs text-[#F8FAFC] focus:outline-none focus:ring-2 focus:ring-[#6366F1]"
            >
              {runs.map((r) => (
                <option key={r.runId} value={r.runId}>
                  {r.runId} — {r.testName} ({r.variantLabel})
                </option>
              ))}
            </select>
          </div>
        }
      />

      {loading ? (
        <div className="h-72 animate-pulse rounded-lg bg-[#171F2E]" />
      ) : !activeRun ? (
        <EmptyState
          title="No transaction traces available"
          description="Run a scenario from Create Test or select a baseline trace."
        />
      ) : (
        <>
          {/* Playback and status bar */}
          <Card>
            <CardContent className="p-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex flex-wrap items-center gap-2">
                <RunStatusBadge status={activeRun.status} />
                <RunResultBadge result={activeRun.result} />
                <IsolationBadge level={activeRun.isolationLevel} />
                <span className="font-mono text-xs text-[#94A3B8]">
                  Duration: {formatDurationMs(activeRun.durationMs)}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={stepBack}
                  aria-label="Previous step"
                >
                  <ChevronLeft className="h-4 w-4" />
                </Button>
                <Button
                  size="sm"
                  variant="default"
                  onClick={() => setPlaying((p) => !p)}
                >
                  {playing ? (
                    <>
                      <Pause className="h-3.5 w-3.5" />
                      <span>Pause</span>
                    </>
                  ) : (
                    <>
                      <Play className="h-3.5 w-3.5" />
                      <span>Playback</span>
                    </>
                  )}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={stepForward}
                  aria-label="Next step"
                >
                  <ChevronRight className="h-4 w-4" />
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    setPlaying(false);
                    setPlaybackIdx(null);
                    setSelectedOp(orderedOps[0] ?? null);
                  }}
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  <span>Reset</span>
                </Button>
              </div>
            </CardContent>
          </Card>

          <TransactionTimeline
            transactions={activeRun.transactions}
            conflicts={activeRun.conflicts.flatMap((c) => c.edges)}
            selectedOpId={selectedOp?.opId ?? null}
            activeStepSeq={activeStepSeq}
            onSelectOperation={(op) => {
              setPlaying(false);
              setSelectedOp(op);
              const idx = orderedOps.findIndex((o) => o.opId === op.opId);
              if (idx >= 0) setPlaybackIdx(idx);
            }}
          />

          {/* Selected Operation Inspector */}
          {selectedOp && (
            <Card>
              <CardHeader className="pb-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <CardTitle className="flex items-center gap-2">
                    <span className="font-mono text-[#C7D2FE]">
                      {selectedOp.txLabel} · Step #{selectedOp.seq}
                    </span>
                    <Badge variant="accent">{selectedOp.opType}</Badge>
                    {selectedOp.errorCode && (
                      <Badge variant="error">
                        SQLSTATE {selectedOp.errorCode}
                      </Badge>
                    )}
                  </CardTitle>
                  <span className="font-mono text-xs text-[#94A3B8]">
                    Offset +{selectedOp.startOffsetMs.toFixed(1)} ms · Took{" "}
                    {selectedOp.durationMs.toFixed(2)} ms
                  </span>
                </div>
              </CardHeader>
              <CardContent className="space-y-4">
                <SQLCodeBlock
                  label={`Executed SQL (${selectedOp.txId})`}
                  value={selectedOp.sql}
                  minHeight="68px"
                />

                <div className="grid grid-cols-1 gap-4 md:grid-cols-3 text-xs">
                  <div className="rounded-md border border-[#232D42] bg-[#101522] p-3 space-y-1">
                    <div className="text-[#94A3B8] uppercase tracking-wider text-[10px] font-semibold">
                      Target & Row Count
                    </div>
                    <div className="font-mono text-[#F8FAFC]">
                      Table: {selectedOp.table ?? "Transaction Control"}
                    </div>
                    <div className="font-mono text-[#94A3B8]">
                      Rows affected: {selectedOp.rowcount ?? "—"}
                    </div>
                  </div>

                  <div className="rounded-md border border-[#232D42] bg-[#101522] p-3 space-y-1">
                    <div className="text-[#94A3B8] uppercase tracking-wider text-[10px] font-semibold">
                      Locks Held & Wait State
                    </div>
                    {selectedOp.locksHeld.length > 0 ? (
                      <div className="flex flex-wrap gap-1 pt-0.5">
                        {selectedOp.locksHeld.map((lock) => (
                          <Badge key={lock} variant="success" className="font-mono text-[10px]">
                            <Lock className="h-3 w-3" />
                            {lock}
                          </Badge>
                        ))}
                      </div>
                    ) : (
                      <div className="font-mono text-[#94A3B8]">No exclusive locks held</div>
                    )}
                    {selectedOp.waitingOnTxId && (
                      <div className="font-mono text-[#FCD34D]">
                        Waiting on {selectedOp.waitingOnTxId}
                      </div>
                    )}
                  </div>

                  <div className="rounded-md border border-[#232D42] bg-[#101522] p-3 space-y-1">
                    <div className="text-[#94A3B8] uppercase tracking-wider text-[10px] font-semibold">
                      Observed Row Snapshot
                    </div>
                    {selectedOp.rowsPreview.length > 0 ? (
                      <pre className="overflow-x-auto font-mono text-[11px] text-[#F8FAFC]">
                        {JSON.stringify(selectedOp.rowsPreview[0])}
                      </pre>
                    ) : selectedOp.errorMessage ? (
                      <div className="text-[#FCA5A5]">{selectedOp.errorMessage}</div>
                    ) : (
                      <div className="font-mono text-[#94A3B8]">No row payload returned</div>
                    )}
                  </div>
                </div>
              </CardContent>
            </Card>
          )}
        </>
      )}
    </div>
  );
}
