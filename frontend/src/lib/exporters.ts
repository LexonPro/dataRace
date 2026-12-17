import type { ReportFormat, TestRun } from "@/types/datarace";

function triggerDownload(filename: string, content: string, mimeType: string): number {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
  return blob.size;
}

function escapeCsv(value: unknown): string {
  const str = value === null || value === undefined ? "" : String(value);
  if (/[",\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function buildReportPayload(runs: TestRun[], format: ReportFormat): { content: string; mime: string; ext: string } {
  if (format === "JSON") {
    return {
      content: JSON.stringify({ generatedAt: new Date().toISOString(), sampleData: true, runs }, null, 2),
      mime: "application/json;charset=utf-8",
      ext: "json",
    };
  }

  if (format === "CSV") {
    const header = [
      "run_id",
      "test_name",
      "variant",
      "database",
      "isolation_level",
      "status",
      "result",
      "conflict_count",
      "duration_ms",
      "created_at",
      "invariant_expected",
      "invariant_actual",
    ];
    const rows = runs.map((r) => [
      r.runId,
      r.testName,
      r.variantLabel,
      r.database,
      r.isolationLevel,
      r.status,
      r.result,
      r.conflictCount,
      r.durationMs,
      r.createdAt,
      r.invariantSummary.expected,
      r.invariantSummary.actual,
    ]);
    const csv = [header, ...rows].map((row) => row.map(escapeCsv).join(",")).join("\n");
    return { content: csv, mime: "text/csv;charset=utf-8", ext: "csv" };
  }

  const htmlRows = runs
    .map(
      (r) => `
      <tr>
        <td><code>${r.runId}</code></td>
        <td>${r.testName} (${r.variantLabel})</td>
        <td>${r.isolationLevel}</td>
        <td>${r.status}</td>
        <td>${r.result}</td>
        <td>${r.conflictCount}</td>
        <td>${r.durationMs} ms</td>
      </tr>`
    )
    .join("");

  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>DataRace Concurrency Report</title>
  <style>
    body { font-family: Inter, system-ui, sans-serif; background: #F8FAFC; color: #0F172A; padding: 32px; }
    h1 { font-size: 20px; margin-bottom: 4px; color: #0F172A; }
    p { color: #475569; font-size: 13px; margin-top: 0; }
    table { width: 100%; border-collapse: collapse; margin-top: 20px; background: #FFFFFF; }
    th, td { border: 1px solid #E2E8F0; padding: 10px 12px; text-align: left; font-size: 13px; }
    th { background: #F1F5F9; color: #475569; }
    code { font-family: "JetBrains Mono", monospace; color: #4338CA; }
  </style>
</head>
<body>
  <h1>DataRace Concurrency Analysis Report (Sample Data)</h1>
  <p>Generated at ${new Date().toISOString()}</p>
  <table>
    <thead>
      <tr>
        <th>Run ID</th>
        <th>Test</th>
        <th>Isolation</th>
        <th>Status</th>
        <th>Result</th>
        <th>Conflicts</th>
        <th>Duration</th>
      </tr>
    </thead>
    <tbody>${htmlRows}</tbody>
  </table>
</body>
</html>`;
  return { content: html, mime: "text/html;charset=utf-8", ext: "html" };
}

export function downloadRunReport(filenameBase: string, runs: TestRun[], format: ReportFormat): string {
  const { content, mime, ext } = buildReportPayload(runs, format);
  const bytes = triggerDownload(`${filenameBase}.${ext}`, content, mime);
  return bytes < 1024 ? `${bytes} B` : `${(bytes / 1024).toFixed(1)} KB`;
}
