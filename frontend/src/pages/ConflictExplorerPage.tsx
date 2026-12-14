import * as React from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Activity, ArrowRight, Columns2, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ConflictCard } from "@/components/ConflictCard";
import { EmptyState } from "@/components/EmptyState";
import { PageHeader } from "@/components/PageHeader";
import { SQLCodeBlock } from "@/components/SQLCodeBlock";
import {
  DetectionStatusBadge,
  IsolationBadge,
  SeverityBadge,
} from "@/components/StatusBadge";
import { dataraceService } from "@/services/dataraceService";
import type { Conflict, ConflictType, IsolationLevel } from "@/types/datarace";
import { cn } from "@/lib/utils";

export function ConflictExplorerPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [conflicts, setConflicts] = React.useState<Conflict[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [typeFilter, setTypeFilter] = React.useState<"ALL" | ConflictType>("ALL");
  const [isoFilter, setIsoFilter] = React.useState<"ALL" | IsolationLevel>("ALL");

  React.useEffect(() => {
    void dataraceService
      .listConflicts()
      .then((list) => setConflicts(list))
      .finally(() => setLoading(false));
  }, []);

  const filtered = React.useMemo(() => {
    return conflicts.filter((c) => {
      if (typeFilter !== "ALL" && c.conflictType !== typeFilter) return false;
      if (isoFilter !== "ALL" && c.isolationLevel !== isoFilter) return false;
      return true;
    });
  }, [conflicts, typeFilter, isoFilter]);

  const selectedId = searchParams.get("id") ?? filtered[0]?.conflictId ?? "";
  const activeConflict =
    filtered.find((c) => c.conflictId === selectedId) ?? filtered[0];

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

  return (
    <div className="space-y-6">
      <PageHeader
        title="Conflict Explorer"
        description="Inspect observed PostgreSQL concurrency anomalies, interleaving sequence diagrams, before/after state divergence, and remediation SQL."
        isSampleData
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Select
              value={typeFilter}
              onValueChange={(v) => setTypeFilter(v as "ALL" | ConflictType)}
            >
              <SelectTrigger className="w-48">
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
              <SelectTrigger className="w-48">
                <SelectValue placeholder="Isolation level" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ALL">All Isolation Levels</SelectItem>
                <SelectItem value="READ COMMITTED">READ COMMITTED</SelectItem>
                <SelectItem value="REPEATABLE READ">REPEATABLE READ</SelectItem>
                <SelectItem value="SERIALIZABLE">SERIALIZABLE</SelectItem>
              </SelectContent>
            </Select>
          </div>
        }
      />

      {loading ? (
        <div className="h-72 animate-pulse rounded-lg bg-[#171F2E]" />
      ) : filtered.length === 0 ? (
        <EmptyState
          title="No matching conflicts"
          description="PostgreSQL never exhibits dirty reads (Read Uncommitted executes as Read Committed). Clear filters to inspect all detected conflicts."
          action={
            <Button
              variant="outline"
              onClick={() => {
                setTypeFilter("ALL");
                setIsoFilter("ALL");
              }}
            >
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
                        <span className="font-mono text-xs text-[#94A3B8]">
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
                  <p className="text-sm text-[#F8FAFC] leading-relaxed">
                    {activeConflict.plainExplanation}
                  </p>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 text-xs">
                    <div className="rounded border border-[#232D42] bg-[#101522] p-3">
                      <div className="text-[#94A3B8]">Target Record</div>
                      <div className="mt-1 font-mono text-[#F8FAFC]">
                        {activeConflict.recordKey}
                      </div>
                    </div>
                    <div className="rounded border border-[#232D42] bg-[#101522] p-3">
                      <div className="text-[#94A3B8]">Transactions</div>
                      <div className="mt-1 font-mono text-[#F8FAFC]">
                        {activeConflict.transactions.join(", ")}
                      </div>
                    </div>
                    <div className="rounded border border-[#232D42] bg-[#101522] p-3">
                      <div className="text-[#94A3B8]">Conflicting Ops</div>
                      <div className="mt-1 font-mono text-[#FCA5A5]">
                        {activeConflict.conflictingOpIds.join(" ↔ ")}
                      </div>
                    </div>
                  </div>

                  {/* Sequence Diagram */}
                  <div className="space-y-2">
                    <div className="text-xs font-semibold uppercase tracking-wider text-[#94A3B8]">
                      Interleaving Sequence
                    </div>
                    <div className="rounded-md border border-[#232D42] bg-[#0B0F19] p-3 space-y-2">
                      {activeConflict.sequenceDiagram.map((s) => (
                        <div
                          key={s.step}
                          className={cn(
                            "flex flex-wrap items-center gap-2 rounded border px-2.5 py-1.5 text-xs",
                            s.highlight === "conflict"
                              ? "border-[#EF4444]/40 bg-[#EF4444]/10 text-[#FCA5A5]"
                              : s.highlight === "fix"
                              ? "border-[#22C55E]/40 bg-[#22C55E]/10 text-[#86EFAC]"
                              : "border-[#232D42] bg-[#151B29] text-[#F8FAFC]"
                          )}
                        >
                          <Badge variant="outline" className="font-mono text-[10px]">
                            #{s.step}
                          </Badge>
                          <span className="font-mono font-semibold">{s.actor}</span>
                          <ArrowRight className="h-3 w-3 text-[#94A3B8]" />
                          <span className="font-mono text-[#C7D2FE]">{s.target}</span>
                          <span className="text-[#94A3B8]">—</span>
                          <span>{s.message}</span>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Row Before / After / Expected */}
                  <div className="space-y-2">
                    <div className="text-xs font-semibold uppercase tracking-wider text-[#94A3B8]">
                      Row State Comparison ({activeConflict.table})
                    </div>
                    <div className="overflow-x-auto rounded-md border border-[#232D42]">
                      <table className="w-full text-left text-xs">
                        <thead className="border-b border-[#232D42] bg-[#101522] text-[#94A3B8]">
                          <tr>
                            <th className="px-3 py-2">Column</th>
                            <th className="px-3 py-2">Initial Before</th>
                            <th className="px-3 py-2">Observed After</th>
                            <th className="px-3 py-2">Invariant Expected</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#232D42]/70 font-mono">
                          {rowKeys.map((k) => {
                            const obs = activeConflict.rowAfter[k];
                            const exp = activeConflict.expectedRow[k];
                            const mismatch = String(obs) !== String(exp);
                            return (
                              <tr key={k} className="bg-[#0B0F19]">
                                <td className="px-3 py-2 text-[#94A3B8]">{k}</td>
                                <td className="px-3 py-2 text-[#F8FAFC]">
                                  {String(activeConflict.rowBefore[k] ?? "—")}
                                </td>
                                <td
                                  className={cn(
                                    "px-3 py-2",
                                    mismatch ? "text-[#FCA5A5] font-semibold" : "text-[#F8FAFC]"
                                  )}
                                >
                                  {String(obs ?? "—")}
                                </td>
                                <td className="px-3 py-2 text-[#86EFAC]">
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
                  <div className="rounded-lg border border-[#22C55E]/30 bg-[#22C55E]/5 p-4 space-y-3">
                    <div className="flex items-center gap-2 text-sm font-semibold text-[#86EFAC]">
                      <ShieldCheck className="h-4 w-4" />
                      <span>Suggested Fix: {activeConflict.suggestedFixTitle}</span>
                    </div>
                    <p className="text-xs text-[#94A3B8] leading-relaxed">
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
                      <Link to={`/compare?original=${activeConflict.runId}`}>
                        <Columns2 className="h-4 w-4" />
                        <span>Compare With Fixed Run</span>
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
