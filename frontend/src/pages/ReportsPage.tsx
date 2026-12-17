import * as React from "react";
import { Link } from "react-router-dom";
import { Download, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { DataTable, type DataTableColumn } from "@/components/DataTable";
import { ErrorState } from "@/components/ErrorState";
import { PageHeader } from "@/components/PageHeader";
import { RunResultBadge } from "@/components/StatusBadge";
import { dataraceService } from "@/services/dataraceService";
import type { Report, ReportFormat } from "@/types/datarace";
import { formatShortDate } from "@/lib/utils";

export function ReportsPage() {
  const [reports, setReports] = React.useState<Report[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [compactTables, setCompactTables] = React.useState(false);
  const [search, setSearch] = React.useState("");
  const [lastDownload, setLastDownload] = React.useState<string | null>(null);

  const loadReports = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [list, settings] = await Promise.all([
        dataraceService.listReports(),
        dataraceService.getSettings(),
      ]);
      setReports(list);
      setCompactTables(settings.compactTables);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to load audit reports."
      );
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void loadReports();
  }, [loadReports]);

  const filtered = React.useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return reports;
    return reports.filter(
      (r) =>
        r.name.toLowerCase().includes(q) ||
        r.runId.toLowerCase().includes(q) ||
        r.testName.toLowerCase().includes(q)
    );
  }, [reports, search]);

  const handleDownload = async (report: Report, format: ReportFormat) => {
    const exported = await dataraceService.createExport(
      [report.runId],
      format,
      report.name
    );
    setLastDownload(
      `Downloaded ${exported.reportName} (${exported.format}, ${exported.sizeLabel}).`
    );
  };

  const columns: Array<DataTableColumn<Report>> = [
    {
      id: "name",
      header: "Report Name",
      accessor: (r) => r.name,
      sortable: true,
      cell: (r) => (
        <div className="min-w-[210px]">
          <div className="font-medium text-[#0F172A]">{r.name}</div>
          <div className="text-xs text-[#475569] line-clamp-1">{r.summary}</div>
        </div>
      ),
    },
    {
      id: "runId",
      header: "Run ID",
      accessor: (r) => r.runId,
      sortable: true,
      cell: (r) => (
        <Link
          to={`/runs/${r.runId}`}
          className="font-mono text-xs font-medium text-[#4338CA] hover:underline"
        >
          {r.runId}
        </Link>
      ),
    },
    {
      id: "createdAt",
      header: "Date",
      accessor: (r) => r.createdAt,
      sortable: true,
      cell: (r) => (
        <span className="font-mono text-xs text-[#475569] whitespace-nowrap">
          {formatShortDate(r.createdAt)}
        </span>
      ),
    },
    {
      id: "result",
      header: "Verdict",
      accessor: (r) => r.result,
      sortable: true,
      cell: (r) => <RunResultBadge result={r.result} />,
    },
    {
      id: "conflictCount",
      header: "Conflicts",
      accessor: (r) => r.conflictCount,
      sortable: true,
      cell: (r) => (
        <span className="font-mono text-xs">{r.conflictCount}</span>
      ),
    },
    {
      id: "exports",
      header: "Export Formats",
      cell: (r) => (
        <div className="flex flex-wrap items-center gap-1.5">
          {r.availableFormats.map((fmt) => (
            <Button
              key={fmt}
              size="sm"
              variant="outline"
              onClick={() => void handleDownload(r, fmt)}
            >
              <Download className="h-3 w-3" />
              <span>{fmt}</span>
            </Button>
          ))}
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="All Reports"
        description="Per-run audit reports available as real client-side JSON, CSV, and HTML downloads."
        isSampleData
        actions={
          <Button variant="secondary" asChild>
            <Link to="/exports">Open Export Center</Link>
          </Button>
        }
      />

      {lastDownload && (
        <div className="rounded-md border border-[#BBF7D0] bg-[#F0FDF4] px-4 py-2.5 text-xs text-[#15803D]">
          {lastDownload}
        </div>
      )}

      <div className="relative max-w-sm">
        <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-[#64748B]" />
        <Input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search reports by scenario or run ID..."
          className="pl-8"
        />
      </div>

      {error ? (
        <ErrorState message={error} onRetry={() => void loadReports()} />
      ) : (
        <DataTable
          data={filtered}
          columns={columns}
          getRowKey={(r) => r.reportId}
          isLoading={loading}
          compact={compactTables}
          initialSortId="createdAt"
          initialSortDirection="desc"
        />
      )}
    </div>
  );
}
