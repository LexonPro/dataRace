import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { TooltipProvider } from "@/components/ui/tooltip";
import { AppLayout } from "@/components/AppLayout";
import { DashboardPage } from "@/pages/DashboardPage";
import { TestRunsPage } from "@/pages/TestRunsPage";
import { TestRunDetailPage } from "@/pages/TestRunDetailPage";
import { CreateTestPage } from "@/pages/CreateTestPage";
import { TestHistoryPage } from "@/pages/TestHistoryPage";
import { TraceExplorerPage } from "@/pages/TraceExplorerPage";
import { ConflictExplorerPage } from "@/pages/ConflictExplorerPage";
import { RunComparisonPage } from "@/pages/RunComparisonPage";
import { ReportsPage } from "@/pages/ReportsPage";
import { ExportCenterPage } from "@/pages/ExportCenterPage";
import { SettingsPage } from "@/pages/SettingsPage";
import { DocumentationPage } from "@/pages/DocumentationPage";

export function App() {
  return (
    <TooltipProvider>
      <BrowserRouter>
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
      </BrowserRouter>
    </TooltipProvider>
  );
}

export default App;
