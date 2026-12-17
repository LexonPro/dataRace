import * as React from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  Activity,
  ArrowRight,
  Columns2,
  RotateCcw,
  Search,
  ShieldCheck,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ConflictCard } from "@/components/ConflictCard";
import { EmptyState } from "@/components/EmptyState";
import { ErrorState } from "@/components/ErrorState";
import { PageHeader } from "@/components/PageHeader";
import { SQLCodeBlock } from "@/components/SQLCodeBlock";
import {
  DetectionStatusBadge,
  IsolationBadge,
  SeverityBadge,
} from "@/components/StatusBadge";
import { dataraceService } from "@/services/dataraceService";
import type {
  Conflict,
  ConflictSeverity,
  ConflictType,
  IsolationLevel,
  SequenceStep,
  TestRun,
} from "@/types/datarace";
import { cn } from "@/lib/utils";

function ActorSequenceDiagram({ steps }: { steps: SequenceStep[] }) {
  const actors = React.useMemo(() => {
    const seen = new Set<string>();
    const list: string[] = [];
    for (const s of steps) {
      if (!seen.has(s.actor)) {
        seen.add(s.actor);
        list.push(s.actor);
      }
    }
    if (!seen.has("PostgreSQL")) {
      list.push("PostgreSQL");
    }
    return list;
  }, [steps]);

  const pgIdx = actors.indexOf("PostgreSQL");

  return (
    <div className="overflow-x-auto rounded-md border border-[#E2E8F0] bg-[#F8FAFC] p-3">
      <div className="min-w-[560px] space-y-2.5">
        {/* Actor header boxes */}
        <div
          className="grid gap-2"
          style={{ gridTemplateColumns: `repeat(${actors.length}, minmax(130px, 1fr))` }}
        >
          {actors.map((actor) => (
            <div
              key={actor}
              className={cn(
                "rounded border px-2.5 py-1.5 text-center font-mono text-xs font-semibold",
                actor === "PostgreSQL"
                  ? "border-[#C7D2FE] bg-[#EEF2FF] text-[#3730A3]"
                  : "border-[#CBD5E1] bg-[#FFFFFF] text-[#0F172A]"
              )}
            >
              {actor}
            </div>
          ))}
        </div>

        {/* Sequential interaction rows across actor lanes */}
        <div className="space-y-2 pt-1">
          {steps.map((s) => {
            const fromIdx = Math.max(0, actors.indexOf(s.actor));
            const toIdx = Math.max(
              0,
              actors.includes(s.target) ? actors.indexOf(s.target) : pgIdx
            );
            const leftCol = Math.min(fromIdx, toIdx);
            const rightCol = Math.max(fromIdx, toIdx);

            return (
              <div
                key={s.step}
                className={cn(
                  "rounded-md border px-3 py-2 text-xs",
                  s.highlight === "conflict"
                    ? "border-[#FECACA] bg-[#FEF2F2]"
                    : s.highlight === "fix"
                    ? "border-[#BBF7D0] bg-[#F0FDF4]"
                    : "border-[#E2E8F0] bg-[#FFFFFF]"
                )}
              >
                <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
                  <div className="flex items-center gap-2">
                    <Badge variant="outline" className="font-mono text-[10px]">
                      Step #{s.step}
                    </Badge>
                    <span className="font-mono font-semibold text-[#0F172A]">
                      {s.actor}
                    </span>
                    <ArrowRight className="h-3 w-3 text-[#64748B]" />
                    <span className="font-mono text-[#4338CA]">{s.target}</span>
                  </div>
                  <span className="font-mono text-[10px] text-[#64748B]">
                    Lane {leftCol + 1} → {rightCol + 1}
                  </span>
                </div>
                <div
                  className={cn(
                    "font-mono text-[11px] leading-relaxed",
                    s.highlight === "conflict"
                      ? "text-[#B91C1C]"
                      : s.highlight === "fix"
                      ? "text-[#15803D]"
                      : "text-[#475569]"
                  )}
                >
                  {s.message}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

export function ConflictExplorerPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [conflicts, setConflicts] = React.useState<Conflict[]>([]);
  const [runs, setRuns] = React.useState<TestRun[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);

  const [query, setQuery] = React.useState("");
  const [typeFilter, setTypeFilter] = React.useState<"ALL" | ConflictType>("ALL");
  const [isoFilter, setIsoFilter] = React.useState<"ALL" | IsolationLevel>("ALL");
  const [severityFilter, setSeverityFilter] = React.useState<
    "ALL" | ConflictSeverity
  >("ALL");

  const loadConflicts = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [conflictList, runList] = await Promise.all([
        dataraceService.listConflicts(),
        dataraceService.listRuns(),
      ]);
      setConflicts(conflictList);
      setRuns(runList);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to load detected conflicts."
      );
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void loadConflicts();
  }, [loadConflicts]);

  const filtered = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    return conflicts.filter((c) => {
      if (typeFilter !== "ALL" && c.conflictType !== typeFilter) return false;
      if (isoFilter !== "ALL" && c.isolationLevel !== isoFilter) return false;
      if (severityFilter !== "ALL" && c.severity !== severityFilter) return false;
      if (
        q &&
        !c.conflictId.toLowerCase().includes(q) &&
        !c.title.toLowerCase().includes(q) &&
        !c.table.toLowerCase().includes(q) &&
        !c.recordKey.toLowerCase().includes(q) &&
        !c.plainExplanation.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [conflicts, query, typeFilter, isoFilter, severityFilter]);

  const selectedId = searchParams.get("id") ?? filtered[0]?.conflictId ?? "";
  const activeConflict =
    filtered.find((c) => c.conflictId === selectedId) ?? filtered[0];

  const matchingFixedRun = React.useMemo(() => {
    if (!activeConflict) return undefined;
    return runs.find(
      (r) =>
        r.testId === activeConflict.testId &&
        r.isFixedVariant &&
        r.runId !== activeConflict.runId
    );
  }, [activeConflict, runs]);

  const rowKeys = React.useMemo(() => {
    if (!activeConflict) return [];
    return Array.from(
      new Set([
        ...Object.keys(activeConflict.rowBefore),
        ...Object.keys(activeConflict.rowAfter),
        ...Object.keys(activeConflict.expectedRow),
      ])
    );
  }, [activeConflict]);

  const resetFilters = () => {
    setQuery("");
    setTypeFilter("ALL");
    setIsoFilter("ALL");
    setSeverityFilter("ALL");
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Conflict Explorer"
        description="Filter observed PostgreSQL concurrency anomalies, inspect multi-transaction sequence lifelines, row state divergence, and remediation SQL."
        isSampleData
      />

      {/* Filter toolbar */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="relative w-full lg:max-w-xs">
          <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-[#64748B]" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search table, key, conflict title..."
            className="pl-8"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Select
            value={typeFilter}
            onValueChange={(v) => setTypeFilter(v as "ALL" | ConflictType)}
          >
            <SelectTrigger className="w-44">
              <SelectValue placeholder="Conflict type" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="ALL">All Conflict Types</SelectItem>
              <SelectItem value="LOST_UPDATE">Lost Update</SelectItem>
              <SelectItem value="INVENTORY_OVERSELLING">
                Inventory Overselling
              </SelectItem>
              <SelectItem value="WRITE_SKEW">Write Skew</SelectItem>
              <SelectItem value="NON_REPEATABLE_READ">
                Non-Repeatable Read
              </SelectItem>
              <SelectItem value="PHANTOM_READ">Phantom Read</SelectItem>
            </SelectContent>
          </Select>

          <Select
            value={isoFilter}
            onValueChange={(v) => setIsoFilter(v as "ALL" | IsolationLevel)}
          >
            <SelectTrigger className="w-44">
              <SelectValue placeholder="Isolation level" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="ALL">All Isolation Levels</SelectItem>
              <SelectItem value="READ COMMITTED">READ COMMITTED</SelectItem>
              <SelectItem value="REPEATABLE READ">REPEATABLE READ</SelectItem>
              <SelectItem value="SERIALIZABLE">SERIALIZABLE</SelectItem>
            </SelectContent>
          </Select>

          <Select
            value={severityFilter}
            onValueChange={(v) =>
              setSeverityFilter(v as "ALL" | ConflictSeverity)
            }
          >
            <SelectTrigger className="w-36">
              <SelectValue placeholder="Severity" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="ALL">All Severities</SelectItem>
              <SelectItem value="Critical">Critical</SelectItem>
              <SelectItem value="High">High</SelectItem>
              <SelectItem value="Medium">Medium</SelectItem>
              <SelectItem value="Low">Low</SelectItem>
            </SelectContent>
          </Select>

          {(query ||
            typeFilter !== "ALL" ||
            isoFilter !== "ALL" ||
            severityFilter !== "ALL") && (
            <Button size="sm" variant="ghost" onClick={resetFilters}>
              <RotateCcw className="h-3.5 w-3.5" />
              <span>Reset</span>
            </Button>
          )}
        </div>
      </div>

      {error ? (
        <ErrorState message={error} onRetry={() => void loadConflicts()} />
      ) : loading ? (
        <div className="h-72 animate-pulse rounded-lg bg-[#E2E8F0]/70" />
      ) : filtered.length === 0 ? (
        <EmptyState
          title="No matching conflicts"
          description="PostgreSQL never exhibits dirty reads (Read Uncommitted executes as Read Committed). Reset filters to inspect all detected conflicts."
          action={
            <Button variant="outline" onClick={resetFilters}>
              Reset Filters
            </Button>
          }
        />
      ) : (
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
          {/* Conflict list */}
          <div className="xl:col-span-5 space-y-3">
            {filtered.map((c) => (
              <ConflictCard
                key={c.conflictId}
                conflict={c}
                selected={activeConflict?.conflictId === c.conflictId}
                onSelect={(item) => setSearchParams({ id: item.conflictId })}
              />
            ))}
          </div>

          {/* Conflict detail */}
          {activeConflict && (
            <div className="xl:col-span-7 space-y-4">
              <Card>
                <CardHeader className="pb-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs text-[#64748B]">
                          {activeConflict.conflictId} · {activeConflict.runId}
                        </span>
                        <SeverityBadge severity={activeConflict.severity} />
                        <DetectionStatusBadge
                          status={activeConflict.detectionStatus}
                        />
                        <IsolationBadge level={activeConflict.isolationLevel} />
                      </div>
                      <CardTitle className="text-base">
                        {activeConflict.title}
                      </CardTitle>
                    </div>
                  </div>
                </CardHeader>
                <CardContent className="space-y-4">
                  <p className="text-sm text-[#0F172A] leading-relaxed">
                    {activeConflict.plainExplanation}
                  </p>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 text-xs">
                    <div className="rounded border border-[#E2E8F0] bg-[#F8FAFC] p-3">
                      <div className="text-[#475569]">Target Record</div>
                      <div className="mt-1 font-mono font-medium text-[#0F172A]">
                        {activeConflict.recordKey}
                      </div>
                    </div>
                    <div className="rounded border border-[#E2E8F0] bg-[#F8FAFC] p-3">
                      <div className="text-[#475569]">Transactions</div>
                      <div className="mt-1 font-mono font-medium text-[#0F172A]">
                        {activeConflict.transactions.join(", ")}
                      </div>
                    </div>
                    <div className="rounded border border-[#E2E8F0] bg-[#F8FAFC] p-3">
                      <div className="text-[#475569]">Conflicting Ops</div>
                      <div className="mt-1 font-mono font-medium text-[#B91C1C]">
                        {activeConflict.conflictingOpIds.join(" ↔ ")}
                      </div>
                    </div>
                  </div>

                  {/* Sequence Diagram */}
                  <div className="space-y-2">
                    <div className="text-xs font-semibold uppercase tracking-wider text-[#475569]">
                      Transaction Sequence Diagram
                    </div>
                    <ActorSequenceDiagram steps={activeConflict.sequenceDiagram} />
                  </div>

                  {/* Row Before / After / Expected */}
                  <div className="space-y-2">
                    <div className="text-xs font-semibold uppercase tracking-wider text-[#475569]">
                      Row State Comparison ({activeConflict.table})
                    </div>
                    <div className="overflow-x-auto rounded-md border border-[#E2E8F0]">
                      <table className="w-full text-left text-xs">
                        <thead className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-[#475569]">
                          <tr>
                            <th className="px-3 py-2">Column</th>
                            <th className="px-3 py-2">Initial Before</th>
                            <th className="px-3 py-2">Observed After</th>
                            <th className="px-3 py-2">Invariant Expected</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#E2E8F0] font-mono">
                          {rowKeys.map((k) => {
                            const obs = activeConflict.rowAfter[k];
                            const exp = activeConflict.expectedRow[k];
                            const mismatch = String(obs) !== String(exp);
                            return (
                              <tr key={k} className="bg-[#FFFFFF]">
                                <td className="px-3 py-2 text-[#475569]">{k}</td>
                                <td className="px-3 py-2 text-[#0F172A]">
                                  {String(activeConflict.rowBefore[k] ?? "—")}
                                </td>
                                <td
                                  className={cn(
                                    "px-3 py-2",
                                    mismatch
                                      ? "text-[#B91C1C] font-semibold"
                                      : "text-[#0F172A]"
                                  )}
                                >
                                  {String(obs ?? "—")}
                                </td>
                                <td className="px-3 py-2 font-medium text-[#15803D]">
                                  {String(exp ?? "—")}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  {/* Suggested Fix */}
                  <div className="rounded-lg border border-[#BBF7D0] bg-[#F0FDF4] p-4 space-y-3">
                    <div className="flex items-center gap-2 text-sm font-semibold text-[#15803D]">
                      <ShieldCheck className="h-4 w-4" />
                      <span>Suggested Fix: {activeConflict.suggestedFixTitle}</span>
                    </div>
                    <p className="text-xs text-[#475569] leading-relaxed">
                      {activeConflict.suggestedFixExplanation}
                    </p>
                    <SQLCodeBlock
                      label="PostgreSQL Remediation"
                      value={activeConflict.suggestedFixSql}
                      minHeight="76px"
                    />
                  </div>

                  <div className="flex flex-wrap gap-2 pt-1">
                    <Button variant="outline" size="sm" asChild>
                      <Link to={`/traces?run=${activeConflict.runId}`}>
                        <Activity className="h-4 w-4" />
                        <span>Inspect Trace ({activeConflict.runId})</span>
                      </Link>
                    </Button>
                    <Button size="sm" asChild>
                      <Link
                        to={
                          matchingFixedRun
                            ? `/compare?original=${activeConflict.runId}&fixed=${matchingFixedRun.runId}`
                            : `/compare?original=${activeConflict.runId}`
                        }
                      >
                        <Columns2 className="h-4 w-4" />
                        <span>
                          {matchingFixedRun
                            ? `Compare With Fixed (${matchingFixedRun.runId})`
                            : "Compare With Fixed Run"}
                        </span>
                      </Link>
                    </Button>
                  </div>
                </CardContent>
              </Card>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
