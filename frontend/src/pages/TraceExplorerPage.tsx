import * as React from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  AlertOctagon,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Columns2,
  GitBranch,
  Lock,
  Pause,
  Play,
  RotateCcw,
  XCircle,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/EmptyState";
import { ErrorState } from "@/components/ErrorState";
import { PageHeader } from "@/components/PageHeader";
import { SQLCodeBlock } from "@/components/SQLCodeBlock";
import {
  IsolationBadge,
  RunResultBadge,
  RunStatusBadge,
} from "@/components/StatusBadge";
import { TransactionTimeline } from "@/components/TransactionTimeline";
import { dataraceService } from "@/services/dataraceService";
import type { ConflictEdge, Operation, TestRun } from "@/types/datarace";
import { formatDurationMs } from "@/lib/utils";

export function TraceExplorerPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [runs, setRuns] = React.useState<TestRun[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [basePlaybackMs, setBasePlaybackMs] = React.useState(850);
  const [speedMultiplier, setSpeedMultiplier] = React.useState<0.5 | 1 | 2>(1);
  const [showSampleBadge, setShowSampleBadge] = React.useState(true);

  const [selectedOp, setSelectedOp] = React.useState<Operation | null>(null);
  const [selectedEdge, setSelectedEdge] = React.useState<ConflictEdge | null>(null);
  const [playbackIdx, setPlaybackIdx] = React.useState<number | null>(null);
  const [playing, setPlaying] = React.useState(false);

  const loadTraces = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [list, settings] = await Promise.all([
        dataraceService.listRuns(),
        dataraceService.getSettings(),
      ]);
      setRuns(list);
      setBasePlaybackMs(settings.playbackSpeedMs || 850);
      setShowSampleBadge(settings.showSampleBadge);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Failed to fetch transaction trace logs."
      );
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void loadTraces();
  }, [loadTraces]);

  const selectedRunId = searchParams.get("run") ?? runs[0]?.runId ?? "";
  const activeRun = runs.find((r) => r.runId === selectedRunId) ?? runs[0];

  const orderedOps = React.useMemo(() => {
    if (!activeRun) return [];
    return activeRun.transactions
      .flatMap((tx) => tx.operations)
      .sort((a, b) => a.seq - b.seq);
  }, [activeRun]);

  const allEdges = React.useMemo(
    () => activeRun?.conflicts.flatMap((c) => c.edges) ?? [],
    [activeRun]
  );

  React.useEffect(() => {
    const firstOp = orderedOps[0] ?? null;
    setSelectedOp(firstOp);
    setSelectedEdge(null);
    setPlaybackIdx(null);
    setPlaying(false);
  }, [activeRun?.runId, orderedOps]);

  React.useEffect(() => {
    if (!playing || orderedOps.length === 0) return;
    const intervalMs = Math.max(180, Math.round(basePlaybackMs / speedMultiplier));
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
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [playing, orderedOps, basePlaybackMs, speedMultiplier]);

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

  const jumpToEdge = React.useCallback(
    (edge: ConflictEdge) => {
      setPlaying(false);
      setSelectedEdge(edge);
      const srcIdx = orderedOps.findIndex((o) => o.opId === edge.sourceOpId);
      if (srcIdx >= 0 && orderedOps[srcIdx]) {
        setSelectedOp(orderedOps[srcIdx]!);
        setPlaybackIdx(srcIdx);
      }
    },
    [orderedOps]
  );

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
      } else if (e.key === " " && orderedOps.length > 0) {
        e.preventDefault();
        setPlaying((p) => !p);
      } else if (e.key === "Home" && orderedOps[0]) {
        e.preventDefault();
        setPlaying(false);
        setPlaybackIdx(0);
        setSelectedOp(orderedOps[0]);
      } else if (e.key === "End" && orderedOps.length > 0) {
        e.preventDefault();
        setPlaying(false);
        const lastIdx = orderedOps.length - 1;
        setPlaybackIdx(lastIdx);
        setSelectedOp(orderedOps[lastIdx] ?? null);
      } else if (e.key === "Escape") {
        setSelectedEdge(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [stepForward, stepBack, orderedOps]);

  const activeStepSeq =
    playbackIdx !== null && orderedOps[playbackIdx]
      ? orderedOps[playbackIdx]!.seq
      : null;

  const selectedEdgeKey = selectedEdge
    ? `${selectedEdge.sourceOpId}->${selectedEdge.targetOpId}:${selectedEdge.depType}`
    : null;

  const relatedEdges = selectedOp
    ? allEdges.filter(
        (e) =>
          e.sourceOpId === selectedOp.opId || e.targetOpId === selectedOp.opId
      )
    : [];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Transaction Trace Explorer"
        description="Inspect interleaved SQL execution lanes, SVG conflict dependency links, locks, and operation payloads. Keys: Left/Right to step, Space to play/pause."
        isSampleData={showSampleBadge}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Select test run trace"
              value={activeRun?.runId ?? ""}
              onChange={(e) => setSearchParams({ run: e.target.value })}
              className="h-9 max-w-[300px] rounded-md border border-[#CBD5E1] bg-[#FFFFFF] px-3 text-xs text-[#0F172A] focus:outline-none focus:ring-2 focus:ring-[#4F46E5]"
            >
              {runs.map((r) => (
                <option key={r.runId} value={r.runId}>
                  {r.runId} — {r.testName} ({r.variantLabel})
                </option>
              ))}
            </select>
            {activeRun && (
              <Button variant="outline" size="sm" asChild>
                <Link to={`/compare?original=${activeRun.runId}`}>
                  <Columns2 className="h-3.5 w-3.5" />
                  <span>Compare</span>
                </Link>
              </Button>
            )}
          </div>
        }
      />

      {error ? (
        <ErrorState message={error} onRetry={() => void loadTraces()} />
      ) : loading ? (
        <div className="h-72 animate-pulse rounded-lg bg-[#E2E8F0]/70" />
      ) : !activeRun ? (
        <EmptyState
          title="No transaction traces available"
          description="Run a scenario from Create Test or select a baseline trace."
        />
      ) : (
        <>
          {/* Playback and status bar */}
          <Card>
            <CardContent className="p-4 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
              <div className="flex flex-wrap items-center gap-2">
                <RunStatusBadge status={activeRun.status} />
                <RunResultBadge result={activeRun.result} />
                <IsolationBadge level={activeRun.isolationLevel} />
                <span className="font-mono text-xs text-[#475569]">
                  Duration: {formatDurationMs(activeRun.durationMs)}
                </span>
                <span className="inline-flex items-center gap-1 rounded border border-[#E2E8F0] bg-[#F8FAFC] px-2 py-0.5 text-[11px]">
                  {activeRun.invariantSummary.passed ? (
                    <CheckCircle2 className="h-3 w-3 text-[#16A34A]" />
                  ) : (
                    <XCircle className="h-3 w-3 text-[#DC2626]" />
                  )}
                  <span className="font-mono text-[#0F172A]">
                    {activeRun.invariantSummary.actual}
                  </span>
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {playbackIdx !== null && (
                  <span className="mr-1 rounded border border-[#C7D2FE] bg-[#EEF2FF] px-2 py-1 font-mono text-[11px] font-medium text-[#3730A3]">
                    Step {playbackIdx + 1} / {orderedOps.length}
                  </span>
                )}

                <div className="mr-1 inline-flex rounded-md border border-[#E2E8F0] bg-[#F1F5F9] p-0.5 text-[11px]">
                  {([0.5, 1, 2] as const).map((mult) => (
                    <button
                      key={mult}
                      type="button"
                      onClick={() => setSpeedMultiplier(mult)}
                      className={
                        speedMultiplier === mult
                          ? "rounded bg-[#FFFFFF] px-2 py-1 font-mono font-medium text-[#0F172A] shadow-xs cursor-pointer"
                          : "px-2 py-1 font-mono text-[#475569] hover:text-[#0F172A] cursor-pointer"
                      }
                    >
                      {mult}x
                    </button>
                  ))}
                </div>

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
                    setSelectedEdge(null);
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
            conflicts={allEdges}
            selectedOpId={selectedOp?.opId ?? null}
            selectedEdgeKey={selectedEdgeKey}
            activeStepSeq={activeStepSeq}
            onSelectOperation={(op) => {
              setPlaying(false);
              setSelectedOp(op);
              setSelectedEdge(null);
              const idx = orderedOps.findIndex((o) => o.opId === op.opId);
              if (idx >= 0) setPlaybackIdx(idx);
            }}
            onSelectEdge={jumpToEdge}
          />

          {/* Conflict Edge Focus Callout */}
          {(selectedEdge || relatedEdges.length > 0) && (
            <Card className="border-[#FDE68A] bg-[#FFFBEB]">
              <CardContent className="p-3.5 space-y-2">
                <div className="flex items-center justify-between gap-2 text-xs font-semibold text-[#B45309]">
                  <span className="inline-flex items-center gap-1.5">
                    <GitBranch className="h-3.5 w-3.5" />
                    {selectedEdge
                      ? `Focused Dependency: ${selectedEdge.depType} (${selectedEdge.sourceTx} → ${selectedEdge.targetTx})`
                      : `Conflict Edges Involving ${selectedOp?.txLabel} Step #${selectedOp?.seq}`}
                  </span>
                  {activeRun.conflicts[0] && (
                    <Link
                      to={`/conflicts?id=${activeRun.conflicts[0].conflictId}`}
                      className="text-[11px] font-medium text-[#4338CA] hover:underline"
                    >
                      Open in Conflict Explorer →
                    </Link>
                  )}
                </div>
                <div className="space-y-1">
                  {(selectedEdge ? [selectedEdge] : relatedEdges).map((edge) => (
                    <p
                      key={`${edge.sourceOpId}-${edge.targetOpId}`}
                      className="text-xs text-[#0F172A]"
                    >
                      <span className="font-mono font-semibold text-[#B45309]">
                        [{edge.depType}]
                      </span>{" "}
                      {edge.description}
                    </p>
                  ))}
                </div>
              </CardContent>
            </Card>
          )}

          {/* Database Error Banner if error events happened */}
          {activeRun.databaseErrors.length > 0 && (
            <Card className="border-[#FECACA] bg-[#FEF2F2]">
              <CardContent className="p-3.5 space-y-1.5">
                {activeRun.databaseErrors.map((err) => (
                  <div
                    key={`${err.txId}-${err.opId}`}
                    className="flex flex-wrap items-center gap-2 text-xs"
                  >
                    <AlertOctagon className="h-4 w-4 text-[#DC2626] shrink-0" />
                    <Badge variant="error" className="font-mono">
                      SQLSTATE {err.sqlstate}
                    </Badge>
                    <span className="font-mono font-semibold text-[#B91C1C]">
                      {err.errorType} ({err.txId}):
                    </span>
                    <span className="text-[#0F172A]">{err.message}</span>
                  </div>
                ))}
              </CardContent>
            </Card>
          )}

          {/* Selected Operation Inspector */}
          {selectedOp && (
            <Card>
              <CardHeader className="pb-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <CardTitle className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-[#4338CA]">
                      {selectedOp.txLabel} · Step #{selectedOp.seq}
                    </span>
                    <Badge variant="accent">{selectedOp.opType}</Badge>
                    {selectedOp.errorCode && (
                      <Badge variant="error">
                        SQLSTATE {selectedOp.errorCode}
                      </Badge>
                    )}
                  </CardTitle>
                  <span className="font-mono text-xs text-[#475569]">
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
                  <div className="rounded-md border border-[#E2E8F0] bg-[#F8FAFC] p-3 space-y-1">
                    <div className="text-[#64748B] uppercase tracking-wider text-[10px] font-semibold">
                      Target & Row Count
                    </div>
                    <div className="font-mono text-[#0F172A]">
                      Table: {selectedOp.table ?? "Transaction Control"}
                    </div>
                    <div className="font-mono text-[#475569]">
                      Keys:{" "}
                      {selectedOp.keys.length > 0
                        ? selectedOp.keys.join(", ")
                        : "—"}
                    </div>
                    <div className="font-mono text-[#475569]">
                      Rows affected: {selectedOp.rowcount ?? "—"}
                    </div>
                  </div>

                  <div className="rounded-md border border-[#E2E8F0] bg-[#F8FAFC] p-3 space-y-1">
                    <div className="text-[#64748B] uppercase tracking-wider text-[10px] font-semibold">
                      Locks Held & Wait State
                    </div>
                    {selectedOp.locksHeld.length > 0 ? (
                      <div className="flex flex-wrap gap-1 pt-0.5">
                        {selectedOp.locksHeld.map((lock) => (
                          <Badge
                            key={lock}
                            variant="success"
                            className="font-mono text-[10px]"
                          >
                            <Lock className="h-3 w-3" />
                            {lock}
                          </Badge>
                        ))}
                      </div>
                    ) : (
                      <div className="font-mono text-[#475569]">
                        No exclusive locks held
                      </div>
                    )}
                    {selectedOp.waitingOnTxId && (
                      <div className="font-mono font-medium text-[#B45309]">
                        Waiting on {selectedOp.waitingOnTxId}
                      </div>
                    )}
                  </div>

                  <div className="rounded-md border border-[#E2E8F0] bg-[#F8FAFC] p-3 space-y-1">
                    <div className="text-[#64748B] uppercase tracking-wider text-[10px] font-semibold">
                      Observed Row Snapshot
                    </div>
                    {selectedOp.rowsPreview.length > 0 ? (
                      <pre className="overflow-x-auto font-mono text-[11px] text-[#0F172A]">
                        {JSON.stringify(selectedOp.rowsPreview[0])}
                      </pre>
                    ) : selectedOp.errorMessage ? (
                      <div className="text-[#B91C1C]">{selectedOp.errorMessage}</div>
                    ) : (
                      <div className="font-mono text-[#475569]">
                        No row payload returned
                      </div>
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
