import * as React from "react";
import { Link, useParams } from "react-router-dom";
import { Activity, AlertOctagon, ArrowLeft, Columns2, Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ConflictCard } from "@/components/ConflictCard";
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
import type { TestRun } from "@/types/datarace";
import { formatDurationMs, formatTimestamp } from "@/lib/utils";

export function TestRunDetailPage() {
  const { runId } = useParams<{ runId: string }>();
  const [run, setRun] = React.useState<TestRun | undefined>(undefined);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [exportedNote, setExportedNote] = React.useState<string | null>(null);

  const loadRun = React.useCallback(async () => {
    if (!runId) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const found = await dataraceService.getRunById(runId);
      setRun(found);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to load run details."
      );
    } finally {
      setLoading(false);
    }
  }, [runId]);

  React.useEffect(() => {
    void loadRun();
  }, [loadRun]);

  if (loading) {
    return (
      <div className="space-y-4">
        <div className="h-20 animate-pulse rounded-lg bg-[#E2E8F0]/70" />
        <div className="h-64 animate-pulse rounded-lg bg-[#E2E8F0]/70" />
      </div>
    );
  }

  if (error) {
    return <ErrorState message={error} onRetry={() => void loadRun()} />;
  }

  if (!run) {
    return (
      <EmptyState
        title="Test run not found"
        description={`No run matched ID "${runId ?? ""}". Select an execution from Test Runs.`}
        action={
          <Button asChild variant="outline">
            <Link to="/runs">Back to Test Runs</Link>
          </Button>
        }
      />
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title={`${run.testName} (${run.runId})`}
        description={`${run.variantLabel} · Executed ${formatTimestamp(run.createdAt)}`}
        isSampleData={run.isSampleData}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" size="sm" asChild>
              <Link to="/runs">
                <ArrowLeft className="h-4 w-4" />
                <span>All Runs</span>
              </Link>
            </Button>
            <Button variant="outline" size="sm" asChild>
              <Link to={`/traces?run=${run.runId}`}>
                <Activity className="h-4 w-4" />
                <span>Open Trace Explorer</span>
              </Link>
            </Button>
            <Button variant="outline" size="sm" asChild>
              <Link to={`/compare?original=${run.runId}`}>
                <Columns2 className="h-4 w-4" />
                <span>Compare</span>
              </Link>
            </Button>
            <Button
              size="sm"
              onClick={async () => {
                const res = await dataraceService.createExport(
                  [run.runId],
                  "JSON",
                  run.testName
                );
                setExportedNote(
                  `Downloaded ${res.reportName} (${res.format}, ${res.sizeLabel}).`
                );
              }}
            >
              <Download className="h-4 w-4" />
              <span>Export JSON</span>
            </Button>
          </div>
        }
      />

      {exportedNote && (
        <div className="rounded-md border border-[#BBF7D0] bg-[#F0FDF4] px-4 py-2.5 text-xs text-[#15803D]">
          {exportedNote}
        </div>
      )}

      {/* Summary Metadata Grid */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-4">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-xs text-[#475569]">Execution Status</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-wrap items-center gap-2">
            <RunStatusBadge status={run.status} />
            <RunResultBadge result={run.result} />
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-xs text-[#475569]">Engine & Isolation</CardTitle>
          </CardHeader>
          <CardContent className="space-y-1">
            <div className="text-sm font-medium text-[#0F172A]">{run.database}</div>
            <IsolationBadge level={run.isolationLevel} />
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-xs text-[#475569]">Duration & Schedule</CardTitle>
          </CardHeader>
          <CardContent className="space-y-1">
            <div className="font-mono text-base font-semibold text-[#0F172A]">
              {formatDurationMs(run.durationMs)}
            </div>
            <div className="text-xs text-[#475569]">
              {run.transactions.length} transactions · {run.scheduleSteps.length} steps
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-xs text-[#475569]">
              Business Invariant ({run.invariantSummary.name})
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-1 text-xs">
            <div className="text-[#475569]">
              Expected:{" "}
              <span className="font-mono text-[#0F172A]">
                {run.invariantSummary.expected}
              </span>
            </div>
            <div className="text-[#475569]">
              Actual:{" "}
              <span
                className={
                  run.invariantSummary.passed
                    ? "font-mono font-semibold text-[#15803D]"
                    : "font-mono font-semibold text-[#B91C1C]"
                }
              >
                {run.invariantSummary.actual}
              </span>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* PostgreSQL Database Errors */}
      {run.databaseErrors.length > 0 && (
        <Card className="border-[#FECACA] bg-[#FEF2F2]">
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-sm text-[#B91C1C]">
              <AlertOctagon className="h-4 w-4" />
              PostgreSQL Database Errors Observed
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {run.databaseErrors.map((err) => (
              <div
                key={`${err.txId}-${err.opId}`}
                className="rounded-md border border-[#FECACA] bg-[#FFFFFF] p-3 text-xs space-y-1"
              >
                <div className="flex flex-wrap items-center gap-2 font-mono">
                  <span className="text-[#B91C1C] font-semibold">
                    SQLSTATE {err.sqlstate}
                  </span>
                  <span className="text-[#475569]">
                    ({err.errorType} on {err.txId})
                  </span>
                </div>
                <div className="text-[#0F172A]">{err.message}</div>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {/* Timeline */}
      <div className="space-y-2">
        <h2 className="text-base font-semibold text-[#0F172A]">
          Observed Transaction Timeline
        </h2>
        <TransactionTimeline
          transactions={run.transactions}
          conflicts={run.conflicts.flatMap((c) => c.edges)}
        />
      </div>

      {/* Detected Conflicts */}
      {run.conflicts.length > 0 && (
        <div className="space-y-3">
          <h2 className="text-base font-semibold text-[#0F172A]">
            Detected Conflicts ({run.conflicts.length})
          </h2>
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {run.conflicts.map((conflict) => (
              <ConflictCard key={conflict.conflictId} conflict={conflict} />
            ))}
          </div>
        </div>
      )}

      {/* Setup SQL */}
      <SQLCodeBlock
        label="Scenario Setup DDL & Initial State"
        value={run.setupSql}
        minHeight="80px"
      />
    </div>
  );
}
