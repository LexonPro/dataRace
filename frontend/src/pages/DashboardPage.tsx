import * as React from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Clock,
  PlayCircle,
  Plus,
  ShieldCheck,
} from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Button } from "@/components/ui/button";
import { ChartCard } from "@/components/ChartCard";
import { DataTable, type DataTableColumn } from "@/components/DataTable";
import { ErrorState } from "@/components/ErrorState";
import { MetricCard } from "@/components/MetricCard";
import { PageHeader } from "@/components/PageHeader";
import {
  IsolationBadge,
  RunResultBadge,
  RunStatusBadge,
} from "@/components/StatusBadge";
import { dataraceService } from "@/services/dataraceService";
import type { DashboardOverview, TestRun } from "@/types/datarace";
import { formatDurationMs, formatShortDate, getTimeGreeting } from "@/lib/utils";

export function DashboardPage() {
  const navigate = useNavigate();
  const [overview, setOverview] = React.useState<DashboardOverview | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [compactTables, setCompactTables] = React.useState(false);
  const [showSampleBadge, setShowSampleBadge] = React.useState(true);

  const loadDashboard = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [data, settings] = await Promise.all([
        dataraceService.getDashboardOverview(),
        dataraceService.getSettings(),
      ]);
      setOverview(data);
      setCompactTables(settings.compactTables);
      setShowSampleBadge(settings.showSampleBadge);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Unable to load dashboard metrics."
      );
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void loadDashboard();
  }, [loadDashboard]);

  const totalDistributionCount = React.useMemo(
    () =>
      (overview?.conflictDistribution ?? []).reduce(
        (sum, item) => sum + item.count,
        0
      ),
    [overview]
  );

  const recentColumns: Array<DataTableColumn<TestRun>> = [
    {
      id: "runId",
      header: "ID",
      accessor: (r) => r.runId,
      sortable: true,
      cell: (r) => (
        <span className="font-mono text-xs font-medium text-[#4338CA]">{r.runId}</span>
      ),
    },
    {
      id: "testName",
      header: "Scenario",
      accessor: (r) => r.testName,
      sortable: true,
      cell: (r) => (
        <div className="min-w-[180px]">
          <div className="font-medium text-[#0F172A]">{r.testName}</div>
          <div className="text-xs text-[#475569]">{r.variantLabel}</div>
        </div>
      ),
    },
    {
      id: "database",
      header: "Database / Isolation",
      accessor: (r) => r.isolationLevel,
      cell: (r) => (
        <div className="flex flex-col gap-1 items-start">
          <span className="text-xs text-[#475569]">{r.database}</span>
          <IsolationBadge level={r.isolationLevel} />
        </div>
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
      id: "status",
      header: "Status / Result",
      accessor: (r) => r.result,
      cell: (r) => (
        <div className="flex flex-wrap items-center gap-1.5">
          <RunStatusBadge status={r.status} />
          <RunResultBadge result={r.result} />
        </div>
      ),
    },
    {
      id: "conflictCount",
      header: "Conflicts",
      accessor: (r) => r.conflictCount,
      sortable: true,
      cell: (r) => (
        <span className="font-mono text-xs font-medium text-[#0F172A]">
          {r.conflictCount}
        </span>
      ),
    },
    {
      id: "actions",
      header: "Actions",
      cell: (r) => (
        <div
          className="flex items-center gap-2"
          onClick={(e) => e.stopPropagation()}
        >
          <Button
            size="sm"
            variant="outline"
            onClick={() => navigate(`/runs/${r.runId}`)}
          >
            Inspect
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => navigate(`/traces?run=${r.runId}`)}
          >
            Trace
          </Button>
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title={getTimeGreeting()}
        description="Monitor, analyze, and debug database concurrency behavior across PostgreSQL isolation levels."
        isSampleData={showSampleBadge && (overview?.isSampleData ?? true)}
        actions={
          <Button asChild>
            <Link to="/tests/new">
              <Plus className="h-4 w-4" />
              <span>New Test</span>
            </Link>
          </Button>
        }
      />

      {error ? (
        <ErrorState message={error} onRetry={() => void loadDashboard()} />
      ) : (
        <>
          {/* Metric Cards */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <MetricCard
              label="Total Test Runs"
              value={loading ? "—" : (overview?.totalRuns ?? 0)}
              icon={PlayCircle}
              trend="Sample workload suite"
              trendDirection="up"
              trendTone="neutral"
              subtitle="PG 16 reproducible scenarios"
              isSample={showSampleBadge}
            />
            <MetricCard
              label="Successful Runs"
              value={loading ? "—" : (overview?.successfulRuns ?? 0)}
              icon={ShieldCheck}
              trend={
                overview && overview.totalRuns > 0
                  ? `${Math.round((overview.successfulRuns / overview.totalRuns) * 100)}% invariant pass`
                  : "—"
              }
              trendDirection="up"
              trendTone="positive"
              subtitle="Fixes verified cleanly"
              isSample={showSampleBadge}
            />
            <MetricCard
              label="Conflicts Detected"
              value={loading ? "—" : (overview?.conflictsDetectedCount ?? 0)}
              icon={AlertTriangle}
              trend="5 PG conflict classes"
              trendDirection="neutral"
              trendTone="negative"
              subtitle="No dirty reads in PostgreSQL"
              isSample={showSampleBadge}
            />
            <MetricCard
              label="Avg Execution Time"
              value={
                loading || !overview
                  ? "—"
                  : formatDurationMs(overview.avgExecutionMs)
              }
              icon={Clock}
              trend="Observed trace capture"
              trendDirection="down"
              trendTone="positive"
              subtitle="Across interleaved runs"
              isSample={showSampleBadge}
            />
          </div>

          {/* Charts */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
            <ChartCard
              className="lg:col-span-2"
              title="Test Activity"
              description="Daily sample run outcomes segmented by invariant pass, confirmed conflict, and DB error failure."
              isSampleData={showSampleBadge}
              headerAction={
                <span className="inline-flex items-center gap-1.5 text-xs text-[#475569]">
                  <Activity className="h-3.5 w-3.5 text-[#4F46E5]" />
                  Daily Breakdown
                </span>
              }
            >
              <div className="h-64 w-full min-w-0">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={overview?.activitySeries ?? []}
                    margin={{ top: 8, right: 12, left: -16, bottom: 0 }}
                  >
                    <CartesianGrid
                      stroke="#E2E8F0"
                      strokeDasharray="3 3"
                      vertical={false}
                    />
                    <XAxis
                      dataKey="date"
                      stroke="#475569"
                      fontSize={11}
                      tickLine={false}
                      axisLine={{ stroke: "#CBD5E1" }}
                    />
                    <YAxis
                      allowDecimals={false}
                      stroke="#475569"
                      fontSize={11}
                      tickLine={false}
                      axisLine={false}
                    />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: "#FFFFFF",
                        borderColor: "#E2E8F0",
                        borderRadius: "6px",
                        color: "#0F172A",
                        fontSize: "12px",
                        boxShadow: "0 4px 12px rgba(15,23,42,0.08)",
                      }}
                    />
                    <Bar
                      dataKey="passed"
                      name="Passed"
                      stackId="runs"
                      fill="#16A34A"
                    />
                    <Bar
                      dataKey="conflicts"
                      name="Conflicts"
                      stackId="runs"
                      fill="#D97706"
                    />
                    <Bar
                      dataKey="failed"
                      name="Failed (DB Error)"
                      stackId="runs"
                      fill="#DC2626"
                      radius={[3, 3, 0, 0]}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </ChartCard>

            <ChartCard
              title="Conflict Distribution"
              description="PostgreSQL concurrency anomalies detected (sample data)."
              isSampleData={showSampleBadge}
            >
              <div className="h-52 w-full min-w-0">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={overview?.conflictDistribution ?? []}
                      dataKey="count"
                      nameKey="label"
                      innerRadius={48}
                      outerRadius={76}
                      paddingAngle={3}
                    >
                      {(overview?.conflictDistribution ?? []).map((entry) => (
                        <Cell
                          key={entry.type}
                          fill={entry.color}
                          stroke="#FFFFFF"
                          strokeWidth={2}
                        />
                      ))}
                    </Pie>
                    <Tooltip
                      contentStyle={{
                        backgroundColor: "#FFFFFF",
                        borderColor: "#E2E8F0",
                        borderRadius: "6px",
                        color: "#0F172A",
                        fontSize: "12px",
                        boxShadow: "0 4px 12px rgba(15,23,42,0.08)",
                      }}
                    />
                  </PieChart>
                </ResponsiveContainer>
              </div>
              <div className="mt-2 space-y-1.5">
                {(overview?.conflictDistribution ?? []).map((item) => {
                  const pct =
                    totalDistributionCount > 0
                      ? Math.round((item.count / totalDistributionCount) * 100)
                      : 0;
                  return (
                    <div
                      key={item.type}
                      className="flex items-center justify-between text-xs"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className="h-2.5 w-2.5 rounded-sm shrink-0"
                          style={{ backgroundColor: item.color }}
                        />
                        <span className="text-[#475569] truncate">
                          {item.label}
                        </span>
                      </div>
                      <span className="font-mono font-medium text-[#0F172A]">
                        {item.count} ({pct}%)
                      </span>
                    </div>
                  );
                })}
              </div>
            </ChartCard>
          </div>

          {/* Recent Test Runs Table */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-base font-semibold text-[#0F172A]">
                  Recent Test Runs
                </h2>
                <p className="text-xs text-[#475569]">
                  Latest concurrent executions (run lifecycle status kept separate from invariant result; sample data).
                </p>
              </div>
              <Button variant="ghost" size="sm" asChild>
                <Link to="/runs">
                  <span>All Test Runs</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              </Button>
            </div>

            <DataTable
              data={overview?.recentRuns ?? []}
              columns={recentColumns}
              getRowKey={(r) => r.runId}
              isLoading={loading}
              compact={compactTables}
              onRowClick={(r) => navigate(`/runs/${r.runId}`)}
            />
          </div>
        </>
      )}
    </div>
  );
}
