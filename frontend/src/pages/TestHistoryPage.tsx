import * as React from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Clock, ExternalLink, History } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/EmptyState";
import { ErrorState } from "@/components/ErrorState";
import { PageHeader } from "@/components/PageHeader";
import {
  IsolationBadge,
  RunResultBadge,
  RunStatusBadge,
} from "@/components/StatusBadge";
import { dataraceService } from "@/services/dataraceService";
import type { Test, TestRun } from "@/types/datarace";
import { formatDurationMs, formatTimestamp } from "@/lib/utils";

export function TestHistoryPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [tests, setTests] = React.useState<Test[]>([]);
  const [runs, setRuns] = React.useState<TestRun[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);

  const loadHistory = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [t, r] = await Promise.all([
        dataraceService.listTests(),
        dataraceService.listRuns(),
      ]);
      setTests(t);
      setRuns(r);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to load scenario history."
      );
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void loadHistory();
  }, [loadHistory]);

  const selectedTestId = searchParams.get("test") ?? "ALL";

  const visibleTests =
    selectedTestId === "ALL"
      ? tests
      : tests.filter((t) => t.testId === selectedTestId);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Test History"
        description="Chronological execution log grouped per scenario definition to track regressions and verified fixes."
        isSampleData
        actions={
          <select
            aria-label="Filter history by scenario"
            value={selectedTestId}
            onChange={(e) => {
              if (e.target.value === "ALL") setSearchParams({});
              else setSearchParams({ test: e.target.value });
            }}
            className="h-9 rounded-md border border-[#CBD5E1] bg-[#FFFFFF] px-3 text-xs text-[#0F172A] focus:outline-none focus:ring-2 focus:ring-[#4F46E5]"
          >
            <option value="ALL">All Scenarios ({tests.length})</option>
            {tests.map((t) => (
              <option key={t.testId} value={t.testId}>
                {t.name}
              </option>
            ))}
          </select>
        }
      />

      {error ? (
        <ErrorState message={error} onRetry={() => void loadHistory()} />
      ) : loading ? (
        <div className="h-64 animate-pulse rounded-lg bg-[#E2E8F0]/70" />
      ) : visibleTests.length === 0 ? (
        <EmptyState
          title="No test history available"
          description="Create or run a concurrency test scenario to begin tracking history."
        />
      ) : (
        <div className="space-y-4">
          {visibleTests.map((test) => {
            const testRuns = runs
              .filter((r) => r.testId === test.testId)
              .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
            const passCount = testRuns.filter((r) => r.result === "Passed").length;
            const issueCount = testRuns.length - passCount;

            return (
              <Card key={test.testId}>
                <CardHeader className="pb-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <History className="h-4 w-4 text-[#4F46E5]" />
                        <CardTitle className="text-base">{test.name}</CardTitle>
                        <span className="font-mono text-xs text-[#64748B]">
                          {test.testId}
                        </span>
                      </div>
                      <p className="text-xs text-[#475569]">{test.description}</p>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge variant="success">{passCount} Passed</Badge>
                      <Badge variant={issueCount > 0 ? "warning" : "secondary"}>
                        {issueCount} Conflict/Fail
                      </Badge>
                      <IsolationBadge level={test.isolationLevel} />
                    </div>
                  </div>
                </CardHeader>
                <CardContent>
                  {testRuns.length === 0 ? (
                    <div className="text-xs text-[#64748B]">
                      No runs recorded for this scenario yet.
                    </div>
                  ) : (
                    <div className="relative pl-5 border-l border-[#CBD5E1] space-y-3">
                      {testRuns.map((run) => (
                        <div
                          key={run.runId}
                          className="relative flex flex-col gap-2 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] p-3 sm:flex-row sm:items-center sm:justify-between"
                        >
                          <span
                            className="absolute -left-[25px] top-4 h-2.5 w-2.5 rounded-full border-2 border-[#FFFFFF] bg-[#4F46E5]"
                            aria-hidden="true"
                          />
                          <div className="space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-mono text-xs font-medium text-[#4338CA]">
                                {run.runId}
                              </span>
                              <span className="text-xs font-medium text-[#0F172A]">
                                {run.variantLabel}
                              </span>
                              <RunStatusBadge status={run.status} />
                              <RunResultBadge result={run.result} />
                            </div>
                            <div className="flex flex-wrap items-center gap-3 text-[11px] text-[#475569] font-mono">
                              <span className="inline-flex items-center gap-1">
                                <Clock className="h-3 w-3" />
                                {formatTimestamp(run.createdAt)}
                              </span>
                              <span>Duration: {formatDurationMs(run.durationMs)}</span>
                              <span>Conflicts: {run.conflictCount}</span>
                            </div>
                          </div>

                          <Button size="sm" variant="outline" asChild>
                            <Link to={`/runs/${run.runId}`}>
                              <span>Inspect</span>
                              <ExternalLink className="h-3.5 w-3.5" />
                            </Link>
                          </Button>
                        </div>
                      ))}
                    </div>
                  )}
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
