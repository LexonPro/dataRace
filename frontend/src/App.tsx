import * as React from "react";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { TooltipProvider } from "@/components/ui/tooltip";
import { AppLayout } from "@/components/AppLayout";

const DashboardPage = React.lazy(() =>
  import("@/pages/DashboardPage").then((m) => ({ default: m.DashboardPage }))
);
const TestRunsPage = React.lazy(() =>
  import("@/pages/TestRunsPage").then((m) => ({ default: m.TestRunsPage }))
);
const TestRunDetailPage = React.lazy(() =>
  import("@/pages/TestRunDetailPage").then((m) => ({
    default: m.TestRunDetailPage,
  }))
);
const CreateTestPage = React.lazy(() =>
  import("@/pages/CreateTestPage").then((m) => ({ default: m.CreateTestPage }))
);
const TestHistoryPage = React.lazy(() =>
  import("@/pages/TestHistoryPage").then((m) => ({ default: m.TestHistoryPage }))
);
const TraceExplorerPage = React.lazy(() =>
  import("@/pages/TraceExplorerPage").then((m) => ({
    default: m.TraceExplorerPage,
  }))
);
const ConflictExplorerPage = React.lazy(() =>
  import("@/pages/ConflictExplorerPage").then((m) => ({
    default: m.ConflictExplorerPage,
  }))
);
const RunComparisonPage = React.lazy(() =>
  import("@/pages/RunComparisonPage").then((m) => ({
    default: m.RunComparisonPage,
  }))
);
const ReportsPage = React.lazy(() =>
  import("@/pages/ReportsPage").then((m) => ({ default: m.ReportsPage }))
);
const ExportCenterPage = React.lazy(() =>
  import("@/pages/ExportCenterPage").then((m) => ({
    default: m.ExportCenterPage,
  }))
);
const SettingsPage = React.lazy(() =>
  import("@/pages/SettingsPage").then((m) => ({ default: m.SettingsPage }))
);
const DocumentationPage = React.lazy(() =>
  import("@/pages/DocumentationPage").then((m) => ({
    default: m.DocumentationPage,
  }))
);

function RouteLoader() {
  return (
    <div className="space-y-4">
      <div className="h-14 animate-pulse rounded-lg bg-[#E2E8F0]/70" />
      <div className="h-72 animate-pulse rounded-lg bg-[#E2E8F0]/70" />
    </div>
  );
}

export function App() {
  return (
    <TooltipProvider>
      <BrowserRouter>
        <React.Suspense fallback={<RouteLoader />}>
          <Routes>
            <Route element={<AppLayout />}>
              <Route path="/" element={<DashboardPage />} />
              <Route path="/runs" element={<TestRunsPage />} />
              <Route path="/runs/:runId" element={<TestRunDetailPage />} />
              <Route path="/tests/new" element={<CreateTestPage />} />
              <Route path="/history" element={<TestHistoryPage />} />
              <Route path="/traces" element={<TraceExplorerPage />} />
              <Route path="/conflicts" element={<ConflictExplorerPage />} />
              <Route path="/compare" element={<RunComparisonPage />} />
              <Route path="/reports" element={<ReportsPage />} />
              <Route path="/exports" element={<ExportCenterPage />} />
              <Route path="/settings" element={<SettingsPage />} />
              <Route path="/docs" element={<DocumentationPage />} />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Route>
          </Routes>
        </React.Suspense>
      </BrowserRouter>
    </TooltipProvider>
  );
}

export default App;
