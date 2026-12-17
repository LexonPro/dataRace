import * as React from "react";
import { useSearchParams } from "react-router-dom";
import { ArrowRightLeft, CheckCircle2, XCircle } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { EmptyState } from "@/components/EmptyState";
import { ErrorState } from "@/components/ErrorState";
import { PageHeader } from "@/components/PageHeader";
import { SQLCodeBlock } from "@/components/SQLCodeBlock";
import {
  DiffStatusBadge,
  IsolationBadge,
  RunResultBadge,
  RunStatusBadge,
} from "@/components/StatusBadge";
import { dataraceService } from "@/services/dataraceService";
import type { RunComparison, TestRun } from "@/types/datarace";
import { formatDurationMs } from "@/lib/utils";

export function RunComparisonPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [runs, setRuns] = React.useState<TestRun[]>([]);
  const [comparison, setComparison] = React.useState<RunComparison | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);

  const loadRuns = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await dataraceService.listRuns();
      setRuns(list);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to load run comparison pairs."
      );
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void loadRuns();
  }, [loadRuns]);

  const defaultOrig =
    runs.find(
      (orig) =>
        !orig.isFixedVariant &&
        runs.some((fix) => fix.isFixedVariant && fix.testId === orig.testId)
    ) ?? runs[0];
  const originalId =
    searchParams.get("original") ?? defaultOrig?.runId ?? "run_001";
  const matchedPair = runs.find(
    (r) =>
      r.isFixedVariant &&
      r.runId !== originalId &&
      r.testId === runs.find((o) => o.runId === originalId)?.testId
  );
  const fixedId =
    searchParams.get("fixed") ?? matchedPair?.runId ?? runs[1]?.runId ?? "run_002";

  React.useEffect(() => {
    if (!originalId || !fixedId) return;
    void dataraceService
      .compareRuns(originalId, fixedId)
      .then((res) => setComparison(res));
  }, [originalId, fixedId]);

  const updateSelection = (key: "original" | "fixed", val: string) => {
    const next = new URLSearchParams(searchParams);
    next.set(key, val);
    setSearchParams(next);
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Run Comparison"
        description="Compare an original vulnerable run side by side against a fixed transaction implementation."
        isSampleData
      />

      {/* Pair selector */}
      <Card>
        <CardContent className="p-4 grid grid-cols-1 gap-4 md:grid-cols-11 items-end">
          <div className="md:col-span-5 space-y-1.5">
            <label className="text-xs font-medium text-[#475569]">
              Original Run (Baseline / Vulnerable)
            </label>
            <Select
              value={originalId}
              onValueChange={(v) => updateSelection("original", v)}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {runs.map((r) => (
                  <SelectItem key={`orig-${r.runId}`} value={r.runId}>
                    {r.runId} — {r.testName} ({r.variantLabel})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="md:col-span-1 flex items-center justify-center pb-2 text-[#64748B]">
            <ArrowRightLeft className="h-4 w-4" />
          </div>

          <div className="md:col-span-5 space-y-1.5">
            <label className="text-xs font-medium text-[#475569]">
              Fixed Run (Candidate Remediation)
            </label>
            <Select
              value={fixedId}
              onValueChange={(v) => updateSelection("fixed", v)}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {runs.map((r) => (
                  <SelectItem key={`fix-${r.runId}`} value={r.runId}>
                    {r.runId} — {r.testName} ({r.variantLabel})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </CardContent>
      </Card>

      {error ? (
        <ErrorState message={error} onRetry={() => void loadRuns()} />
      ) : loading ? (
        <div className="h-64 animate-pulse rounded-lg bg-[#E2E8F0]/70" />
      ) : !comparison ? (
        <EmptyState
          title="Select two runs to compare"
          description="Choose an original and fixed run above to inspect conflict resolution and SQL changes."
        />
      ) : (
        <>
          {/* Side-by-side Run Metrics */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {[
              { label: "Original Run", run: comparison.originalRun },
              { label: "Fixed Run", run: comparison.fixedRun },
            ].map(({ label, run }) => (
              <Card key={label}>
                <CardHeader className="pb-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs uppercase tracking-wider text-[#64748B]">
                      {label} · <span className="font-mono font-medium">{run.runId}</span>
                    </span>
                    <div className="flex items-center gap-1.5">
                      <RunStatusBadge status={run.status} />
                      <RunResultBadge result={run.result} />
                    </div>
                  </div>
                  <CardTitle className="text-base">{run.testName}</CardTitle>
                </CardHeader>
                <CardContent className="space-y-3 text-xs">
                  <div className="flex flex-wrap items-center gap-3 text-[#475569]">
                    <span>Variant: {run.variantLabel}</span>
                    <IsolationBadge level={run.isolationLevel} />
                    <span className="font-mono">
                      Conflicts: {run.conflictCount}
                    </span>
                    <span className="font-mono">
                      Duration: {formatDurationMs(run.durationMs)}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 rounded border border-[#E2E8F0] bg-[#F8FAFC] p-2.5">
                    {run.invariantSummary.passed ? (
                      <CheckCircle2 className="h-4 w-4 text-[#16A34A] shrink-0" />
                    ) : (
                      <XCircle className="h-4 w-4 text-[#DC2626] shrink-0" />
                    )}
                    <div>
                      <span className="font-medium text-[#0F172A]">
                        {run.invariantSummary.name}:
                      </span>{" "}
                      <span className="text-[#475569]">
                        expected {run.invariantSummary.expected}, observed{" "}
                        {run.invariantSummary.actual}
                      </span>
                    </div>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>

          {/* Conflict Diff */}
          <Card>
            <CardHeader>
              <CardTitle>Conflict Resolution Summary</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2.5">
              {comparison.conflictDiffs.length === 0 ? (
                <div className="text-xs text-[#475569]">
                  Neither selected run reported structural conflicts.
                </div>
              ) : (
                comparison.conflictDiffs.map((diff) => (
                  <div
                    key={diff.conflictKey}
                    className="flex flex-col gap-2 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] p-3 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-medium text-[#0F172A]">
                          {diff.title}
                        </span>
                        <span className="font-mono text-xs text-[#475569]">
                          ({diff.recordKey})
                        </span>
                      </div>
                      <p className="text-xs text-[#475569]">{diff.detail}</p>
                    </div>
                    <DiffStatusBadge status={diff.diffStatus} />
                  </div>
                ))
              )}
            </CardContent>
          </Card>

          {/* SQL Diff per transaction */}
          <div className="space-y-3">
            <h2 className="text-base font-semibold text-[#0F172A]">
              SQL Changes by Transaction
            </h2>
            <div className="space-y-4">
              {comparison.sqlDiff.map((pair) => (
                <div
                  key={pair.txLabel}
                  className="grid grid-cols-1 gap-4 lg:grid-cols-2"
                >
                  <SQLCodeBlock
                    label={`${pair.txLabel} — Original`}
                    value={pair.originalSql}
                    minHeight="90px"
                  />
                  <SQLCodeBlock
                    label={`${pair.txLabel} — Fixed`}
                    value={pair.fixedSql}
                    minHeight="90px"
                  />
                </div>
              ))}
            </div>
          </div>

          {/* Side-by-side Schedule Interleaving */}
          <Card>
            <CardHeader>
              <CardTitle>Side-by-Side Execution Schedule</CardTitle>
            </CardHeader>
            <CardContent className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-[#475569]">
                  <tr>
                    <th className="py-2 px-3">Step #</th>
                    <th className="py-2 px-3">
                      Original ({comparison.originalRun.runId})
                    </th>
                    <th className="py-2 px-3">
                      Fixed ({comparison.fixedRun.runId})
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0] font-mono">
                  {Array.from({
                    length: Math.max(
                      comparison.originalRun.scheduleSteps.length,
                      comparison.fixedRun.scheduleSteps.length
                    ),
                  }).map((_, idx) => {
                    const origStep = comparison.originalRun.scheduleSteps[idx];
                    const fixStep = comparison.fixedRun.scheduleSteps[idx];
                    const differs =
                      origStep?.opType !== fixStep?.opType ||
                      origStep?.txId !== fixStep?.txId;
                    return (
                      <tr
                        key={`sched-step-${idx + 1}`}
                        className={differs ? "bg-[#EEF2FF]/60" : undefined}
                      >
                        <td className="py-2 px-3 text-[#64748B]">#{idx + 1}</td>
                        <td className="py-2 px-3 text-[#0F172A]">
                          {origStep
                            ? `${origStep.txId} · ${origStep.opType}`
                            : "—"}
                        </td>
                        <td className="py-2 px-3 font-medium text-[#15803D]">
                          {fixStep
                            ? `${fixStep.txId} · ${fixStep.opType}`
                            : "—"}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
