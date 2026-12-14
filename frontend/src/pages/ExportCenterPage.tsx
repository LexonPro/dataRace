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
  const [loading, setLoading] = React.useState(true);
  const [exporting, setExporting] = React.useState(false);

  React.useEffect(() => {
    void Promise.all([
      dataraceService.listRuns(),
      dataraceService.listExports(),
    ])
      .then(([r, e]) => {
        setRuns(r);
        setExportsList(e);
      })
      .finally(() => setLoading(false));
  }, []);

  const toggleRun = (runId: string) => {
    setSelectedRunIds((prev) =>
      prev.includes(runId)
        ? prev.filter((id) => id !== runId)
        : [...prev, runId]
    );
  };

  const handleBulkExport = async () => {
    setExporting(true);
    try {
      const record = await dataraceService.createExport(
        selectedRunIds,
        format,
        selectedRunIds.length === 0
          ? "Complete Suite Export"
          : `Selected Runs Bundle (${selectedRunIds.length} runs)`
      );
      setExportsList((prev) => [record, ...prev]);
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
        <div className="font-medium text-[#F8FAFC]">{e.reportName}</div>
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
        <span className="font-mono text-xs text-[#94A3B8]">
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
        <span className="font-mono text-xs text-[#94A3B8]">{e.sizeLabel}</span>
      ),
    },
    {
      id: "createdAt",
      header: "Generated",
      accessor: (e) => e.createdAt,
      sortable: true,
      cell: (e) => (
        <span className="font-mono text-xs text-[#94A3B8]">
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

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2">
            <FileArchive className="h-4 w-4 text-[#6366F1]" />
            <span>Create Bulk Export</span>
          </CardTitle>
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
                      ? "border-[#6366F1] bg-[#6366F1]/12 text-[#F8FAFC]"
                      : "border-[#232D42] bg-[#101522] text-[#94A3B8] hover:border-[#32405C]"
                  )}
                >
                  <div className="min-w-0">
                    <div className="font-mono text-[11px] text-[#C7D2FE]">
                      {run.runId}
                    </div>
                    <div className="truncate font-medium">{run.testName}</div>
                  </div>
                  <span
                    className={cn(
                      "flex h-4 w-4 shrink-0 items-center justify-center rounded border",
                      checked
                        ? "border-[#6366F1] bg-[#6366F1] text-white"
                        : "border-[#32405C]"
                    )}
                  >
                    {checked && <Check className="h-3 w-3" />}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#232D42]">
            <div className="flex items-center gap-3">
              <span className="text-xs text-[#94A3B8]">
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
        <h2 className="text-base font-semibold text-[#F8FAFC]">Export History</h2>
        <DataTable
          data={exportsList}
          columns={columns}
          getRowKey={(e) => e.exportId}
          isLoading={loading}
          initialSortId="createdAt"
          initialSortDirection="desc"
        />
      </div>
    </div>
  );
}
