import * as React from "react";
import { Check, Download, FileArchive } from "lucide-react";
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
import { DataTable, type DataTableColumn } from "@/components/DataTable";
import { ErrorState } from "@/components/ErrorState";
import { PageHeader } from "@/components/PageHeader";
import { dataraceService } from "@/services/dataraceService";
import type { ExportRecord, ReportFormat, TestRun } from "@/types/datarace";
import { cn, formatShortDate } from "@/lib/utils";

export function ExportCenterPage() {
  const [runs, setRuns] = React.useState<TestRun[]>([]);
  const [exportsList, setExportsList] = React.useState<ExportRecord[]>([]);
  const [selectedRunIds, setSelectedRunIds] = React.useState<string[]>([
    "run_001",
    "run_002",
  ]);
  const [format, setFormat] = React.useState<ReportFormat>("JSON");
  const [compactTables, setCompactTables] = React.useState(false);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [exporting, setExporting] = React.useState(false);
  const [lastNotice, setLastNotice] = React.useState<string | null>(null);

  const loadExports = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [r, e, s] = await Promise.all([
        dataraceService.listRuns(),
        dataraceService.listExports(),
        dataraceService.getSettings(),
      ]);
      setRuns(r);
      setExportsList(e);
      setCompactTables(s.compactTables);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to load export records."
      );
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void loadExports();
  }, [loadExports]);

  const toggleRun = (runId: string) => {
    setSelectedRunIds((prev) =>
      prev.includes(runId)
        ? prev.filter((id) => id !== runId)
        : [...prev, runId]
    );
  };

  const handleBulkExport = async () => {
    setExporting(true);
    setLastNotice(null);
    try {
      const record = await dataraceService.createExport(
        selectedRunIds,
        format,
        selectedRunIds.length === 0
          ? "Complete Suite Export"
          : `Selected Runs Bundle (${selectedRunIds.length} runs)`
      );
      setExportsList((prev) => [record, ...prev]);
      setLastNotice(
        `Exported ${record.reportName} (${record.format}, ${record.sizeLabel}).`
      );
    } finally {
      setExporting(false);
    }
  };

  const columns: Array<DataTableColumn<ExportRecord>> = [
    {
      id: "reportName",
      header: "Export Bundle",
      accessor: (e) => e.reportName,
      sortable: true,
      cell: (e) => (
        <div className="font-medium text-[#0F172A]">{e.reportName}</div>
      ),
    },
    {
      id: "format",
      header: "Format",
      accessor: (e) => e.format,
      sortable: true,
      cell: (e) => <Badge variant="accent">{e.format}</Badge>,
    },
    {
      id: "runIds",
      header: "Included Runs",
      cell: (e) => (
        <span className="font-mono text-xs text-[#475569]">
          {e.runIds.length} run{e.runIds.length === 1 ? "" : "s"} (
          {e.runIds.slice(0, 3).join(", ")}
          {e.runIds.length > 3 ? ", ..." : ""})
        </span>
      ),
    },
    {
      id: "sizeLabel",
      header: "Size",
      accessor: (e) => e.sizeLabel,
      cell: (e) => (
        <span className="font-mono text-xs text-[#475569]">{e.sizeLabel}</span>
      ),
    },
    {
      id: "createdAt",
      header: "Generated",
      accessor: (e) => e.createdAt,
      sortable: true,
      cell: (e) => (
        <span className="font-mono text-xs text-[#475569]">
          {formatShortDate(e.createdAt)}
        </span>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Export Center"
        description="Bundle multiple test runs into real client-side JSON, CSV, or HTML reports and track export history."
        isSampleData
      />

      {lastNotice && (
        <div className="rounded-md border border-[#BBF7D0] bg-[#F0FDF4] px-4 py-2.5 text-xs text-[#15803D]">
          {lastNotice}
        </div>
      )}

      {error ? (
        <ErrorState message={error} onRetry={() => void loadExports()} />
      ) : (
        <>
          <Card>
            <CardHeader className="pb-3 flex flex-row flex-wrap items-center justify-between gap-2 space-y-0">
              <CardTitle className="flex items-center gap-2">
                <FileArchive className="h-4 w-4 text-[#4F46E5]" />
                <span>Create Bulk Export</span>
              </CardTitle>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => setSelectedRunIds(runs.map((r) => r.runId))}
                >
                  Select All
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => setSelectedRunIds([])}
                >
                  Clear
                </Button>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {runs.map((run) => {
                  const checked = selectedRunIds.includes(run.runId);
                  return (
                    <button
                      key={run.runId}
                      type="button"
                      onClick={() => toggleRun(run.runId)}
                      className={cn(
                        "flex items-center justify-between gap-2 rounded-md border px-3 py-2 text-left text-xs transition-colors cursor-pointer",
                        checked
                          ? "border-[#4F46E5] bg-[#EEF2FF] text-[#0F172A]"
                          : "border-[#E2E8F0] bg-[#F8FAFC] text-[#475569] hover:border-[#CBD5E1]"
                      )}
                    >
                      <div className="min-w-0">
                        <div className="font-mono text-[11px] font-medium text-[#4338CA]">
                          {run.runId}
                        </div>
                        <div className="truncate font-medium">{run.testName}</div>
                      </div>
                      <span
                        className={cn(
                          "flex h-4 w-4 shrink-0 items-center justify-center rounded border",
                          checked
                            ? "border-[#4F46E5] bg-[#4F46E5] text-[#FFFFFF]"
                            : "border-[#CBD5E1] bg-[#FFFFFF]"
                        )}
                      >
                        {checked && <Check className="h-3 w-3" />}
                      </span>
                    </button>
                  );
                })}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#E2E8F0]">
                <div className="flex items-center gap-3">
                  <span className="text-xs text-[#475569]">
                    {selectedRunIds.length === 0
                      ? "No filter selected (exports all runs)"
                      : `${selectedRunIds.length} run(s) selected`}
                  </span>
                  <Select
                    value={format}
                    onValueChange={(v) => setFormat(v as ReportFormat)}
                  >
                    <SelectTrigger className="w-32">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="JSON">JSON</SelectItem>
                      <SelectItem value="CSV">CSV</SelectItem>
                      <SelectItem value="HTML">HTML</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <Button
                  type="button"
                  disabled={exporting}
                  onClick={() => void handleBulkExport()}
                >
                  <Download className="h-4 w-4" />
                  <span>Export {format} Bundle</span>
                </Button>
              </div>
            </CardContent>
          </Card>

          <div className="space-y-3">
            <h2 className="text-base font-semibold text-[#0F172A]">Export History</h2>
            <DataTable
              data={exportsList}
              columns={columns}
              getRowKey={(e) => e.exportId}
              isLoading={loading}
              compact={compactTables}
              initialSortId="createdAt"
              initialSortDirection="desc"
            />
          </div>
        </>
      )}
    </div>
  );
}
