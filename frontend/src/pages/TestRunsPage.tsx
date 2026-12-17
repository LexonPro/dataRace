import * as React from "react";
import { Link, useNavigate } from "react-router-dom";
import { ChevronLeft, ChevronRight, Plus, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { DataTable, type DataTableColumn } from "@/components/DataTable";
import { ErrorState } from "@/components/ErrorState";
import { PageHeader } from "@/components/PageHeader";
import {
  IsolationBadge,
  RunResultBadge,
  RunStatusBadge,
} from "@/components/StatusBadge";
import { dataraceService } from "@/services/dataraceService";
import type { RunResult, TestRun } from "@/types/datarace";
import { formatDurationMs, formatShortDate } from "@/lib/utils";

const PAGE_SIZE = 6;

export function TestRunsPage() {
  const navigate = useNavigate();
  const [runs, setRuns] = React.useState<TestRun[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [compactTables, setCompactTables] = React.useState(false);
  const [search, setSearch] = React.useState("");
  const [resultTab, setResultTab] = React.useState<"All" | RunResult>("All");
  const [dateFilter, setDateFilter] = React.useState<string>("All");
  const [page, setPage] = React.useState(1);

  const loadRuns = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [data, settings] = await Promise.all([
        dataraceService.listRuns(),
        dataraceService.getSettings(),
      ]);
      setRuns(data);
      setCompactTables(settings.compactTables);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to load test runs."
      );
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void loadRuns();
  }, [loadRuns]);

  const availableDates = React.useMemo(() => {
    const dates = new Set(runs.map((r) => r.createdAt.slice(0, 10)));
    return ["All", ...Array.from(dates).sort().reverse()];
  }, [runs]);

  const filteredRuns = React.useMemo(() => {
    const q = search.trim().toLowerCase();
    return runs.filter((r) => {
      if (resultTab !== "All" && r.result !== resultTab) return false;
      if (dateFilter !== "All" && !r.createdAt.startsWith(dateFilter)) return false;
      if (
        q &&
        !r.runId.toLowerCase().includes(q) &&
        !r.testName.toLowerCase().includes(q) &&
        !r.variantLabel.toLowerCase().includes(q) &&
        !r.isolationLevel.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [runs, search, resultTab, dateFilter]);

  const totalPages = Math.max(1, Math.ceil(filteredRuns.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pagedRuns = filteredRuns.slice(
    (safePage - 1) * PAGE_SIZE,
    safePage * PAGE_SIZE
  );

  React.useEffect(() => {
    setPage(1);
  }, [search, resultTab, dateFilter]);

  const columns: Array<DataTableColumn<TestRun>> = [
    {
      id: "runId",
      header: "Run ID",
      accessor: (r) => r.runId,
      sortable: true,
      cell: (r) => (
        <span className="font-mono text-xs font-medium text-[#4338CA]">{r.runId}</span>
      ),
    },
    {
      id: "testName",
      header: "Test & Variant",
      accessor: (r) => r.testName,
      sortable: true,
      cell: (r) => (
        <div className="min-w-[200px]">
          <div className="font-medium text-[#0F172A]">{r.testName}</div>
          <div className="text-xs text-[#475569]">{r.variantLabel}</div>
        </div>
      ),
    },
    {
      id: "isolation",
      header: "Isolation",
      accessor: (r) => r.isolationLevel,
      sortable: true,
      cell: (r) => <IsolationBadge level={r.isolationLevel} />,
    },
    {
      id: "status",
      header: "Run Status",
      accessor: (r) => r.status,
      sortable: true,
      cell: (r) => <RunStatusBadge status={r.status} />,
    },
    {
      id: "result",
      header: "Result",
      accessor: (r) => r.result,
      sortable: true,
      cell: (r) => <RunResultBadge result={r.result} />,
    },
    {
      id: "conflictCount",
      header: "Conflicts",
      accessor: (r) => r.conflictCount,
      sortable: true,
      cell: (r) => <span className="font-mono text-xs">{r.conflictCount}</span>,
    },
    {
      id: "durationMs",
      header: "Duration",
      accessor: (r) => r.durationMs,
      sortable: true,
      cell: (r) => (
        <span className="font-mono text-xs text-[#475569]">
          {formatDurationMs(r.durationMs)}
        </span>
      ),
    },
    {
      id: "createdAt",
      header: "Executed",
      accessor: (r) => r.createdAt,
      sortable: true,
      cell: (r) => (
        <span className="font-mono text-xs text-[#475569] whitespace-nowrap">
          {formatShortDate(r.createdAt)}
        </span>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Test Runs"
        description="Search, sort, and inspect individual concurrent executions across PostgreSQL test scenarios."
        isSampleData
        actions={
          <Button asChild>
            <Link to="/tests/new">
              <Plus className="h-4 w-4" />
              <span>Create Test</span>
            </Link>
          </Button>
        }
      />

      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <Tabs
          value={resultTab}
          onValueChange={(v) => setResultTab(v as "All" | RunResult)}
        >
          <TabsList className="flex-wrap h-auto">
            <TabsTrigger value="All">All ({runs.length})</TabsTrigger>
            <TabsTrigger value="Passed">
              Passed ({runs.filter((r) => r.result === "Passed").length})
            </TabsTrigger>
            <TabsTrigger value="Conflicts Detected">
              Conflicts Detected (
              {runs.filter((r) => r.result === "Conflicts Detected").length})
            </TabsTrigger>
            <TabsTrigger value="Failed">
              Failed ({runs.filter((r) => r.result === "Failed").length})
            </TabsTrigger>
          </TabsList>
        </Tabs>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative w-full sm:w-64">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-[#64748B]" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter by ID, scenario, isolation..."
              className="pl-8"
            />
          </div>

          <select
            aria-label="Filter by execution date"
            value={dateFilter}
            onChange={(e) => setDateFilter(e.target.value)}
            className="h-9 rounded-md border border-[#CBD5E1] bg-[#FFFFFF] px-3 text-xs text-[#0F172A] focus:outline-none focus:ring-2 focus:ring-[#4F46E5]"
          >
            {availableDates.map((d) => (
              <option key={d} value={d}>
                {d === "All" ? "All Dates" : d}
              </option>
            ))}
          </select>
        </div>
      </div>

      {error ? (
        <ErrorState message={error} onRetry={() => void loadRuns()} />
      ) : (
        <DataTable
          data={pagedRuns}
          columns={columns}
          getRowKey={(r) => r.runId}
          isLoading={loading}
          compact={compactTables}
          initialSortId="createdAt"
          initialSortDirection="desc"
          onRowClick={(r) => navigate(`/runs/${r.runId}`)}
        />
      )}

      {filteredRuns.length > PAGE_SIZE && (
        <div className="flex items-center justify-between text-xs text-[#475569]">
          <span>
            Showing {(safePage - 1) * PAGE_SIZE + 1}–
            {Math.min(safePage * PAGE_SIZE, filteredRuns.length)} of{" "}
            {filteredRuns.length} runs
          </span>
          <div className="flex items-center gap-1.5">
            <Button
              size="sm"
              variant="outline"
              disabled={safePage <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
            >
              <ChevronLeft className="h-4 w-4" />
              <span>Prev</span>
            </Button>
            <span className="px-2 font-mono">
              {safePage} / {totalPages}
            </span>
            <Button
              size="sm"
              variant="outline"
              disabled={safePage >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            >
              <span>Next</span>
              <ChevronRight className="h-4 w-4" />
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
