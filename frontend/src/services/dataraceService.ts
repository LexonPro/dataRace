import {
  DEFAULT_SETTINGS,
  INITIAL_EXPORTS,
  INITIAL_NOTIFICATIONS,
  INITIAL_REPORTS,
  INITIAL_RUNS,
  INITIAL_TESTS,
} from "@/mocks/dataraceMocks";
import { downloadRunReport } from "@/lib/exporters";
import type {
  ComparisonConflictDiff,
  Conflict,
  ConflictType,
  DashboardOverview,
  ExportRecord,
  NotificationItem,
  Report,
  ReportFormat,
  RunComparison,
  Test,
  TestRun,
  UserSettings,
} from "@/types/datarace";

const STORAGE_KEYS = {
  tests: "datarace.tests.v1",
  runs: "datarace.runs.v1",
  exports: "datarace.exports.v1",
  settings: "datarace.settings.v1",
} as const;

const CONFLICT_COLORS: Record<ConflictType, { label: string; color: string }> = {
  LOST_UPDATE: { label: "Lost Update", color: "#EF4444" },
  INVENTORY_OVERSELLING: { label: "Inventory Overselling", color: "#F59E0B" },
  WRITE_SKEW: { label: "Write Skew", color: "#6366F1" },
  NON_REPEATABLE_READ: { label: "Non-Repeatable Read", color: "#38BDF8" },
  PHANTOM_READ: { label: "Phantom Read", color: "#A855F7" },
};

function readStorage<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeStorage<T>(key: string, value: T): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota errors in restricted environments
  }
}

async function simulateLatency<T>(value: T, delayMs = 60): Promise<T> {
  await new Promise((resolve) => setTimeout(resolve, delayMs));
  return value;
}

function getAllRunsSync(): TestRun[] {
  return readStorage<TestRun[]>(STORAGE_KEYS.runs, INITIAL_RUNS);
}

function getAllTestsSync(): Test[] {
  return readStorage<Test[]>(STORAGE_KEYS.tests, INITIAL_TESTS);
}

function getAllConflictsSync(runs: TestRun[]): Conflict[] {
  return runs.flatMap((run) => run.conflicts);
}

export const dataraceService = {
  async getDashboardOverview(): Promise<DashboardOverview> {
    const runs = getAllRunsSync();
    const conflicts = getAllConflictsSync(runs);

    const totalRuns = runs.length;
    const successfulRuns = runs.filter(
      (r) => r.status === "Completed" && r.result === "Passed"
    ).length;
    const conflictsDetectedCount = conflicts.length;
    const completedDurations = runs.filter((r) => r.durationMs > 0).map((r) => r.durationMs);
    const avgExecutionMs =
      completedDurations.length > 0
        ? Math.round(
            (completedDurations.reduce((a, b) => a + b, 0) / completedDurations.length) * 10
          ) / 10
        : 0;

    // Group runs chronologically by day for activity bar/area chart
    const byDate = new Map<string, { passed: number; conflicts: number; failed: number }>();
    const sorted = [...runs].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    for (const r of sorted) {
      const dayKey = r.createdAt.slice(5, 10); // MM-DD
      const bucket = byDate.get(dayKey) ?? { passed: 0, conflicts: 0, failed: 0 };
      if (r.result === "Passed") bucket.passed += 1;
      else if (r.result === "Conflicts Detected") bucket.conflicts += 1;
      else bucket.failed += 1;
      byDate.set(dayKey, bucket);
    }

    const activitySeries = Array.from(byDate.entries()).map(([date, counts]) => ({
      date,
      ...counts,
    }));

    const countsByType = new Map<ConflictType, number>();
    for (const c of conflicts) {
      countsByType.set(c.conflictType, (countsByType.get(c.conflictType) ?? 0) + 1);
    }
    const conflictDistribution = Array.from(countsByType.entries()).map(([type, count]) => ({
      type,
      label: CONFLICT_COLORS[type].label,
      count,
      color: CONFLICT_COLORS[type].color,
    }));

    const recentRuns = [...runs]
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, 6);

    return simulateLatency({
      totalRuns,
      successfulRuns,
      conflictsDetectedCount,
      avgExecutionMs,
      activitySeries,
      conflictDistribution,
      recentRuns,
      isSampleData: true,
    });
  },

  async listTests(): Promise<Test[]> {
    return simulateLatency(getAllTestsSync());
  },

  async createTest(
    payload: Omit<Test, "testId" | "createdAt" | "updatedAt">
  ): Promise<Test> {
    const tests = getAllTestsSync();
    const now = new Date().toISOString();
    const created: Test = {
      ...payload,
      testId: `tst_${Date.now().toString(36)}`,
      createdAt: now,
      updatedAt: now,
    };
    writeStorage(STORAGE_KEYS.tests, [created, ...tests]);
    return simulateLatency(created);
  },

  async runSimulatedTest(test: Test): Promise<TestRun> {
    const runs = getAllRunsSync();
    const runNumber = runs.length + 1;
    const runId = `run_${String(runNumber).padStart(3, "0")}`;
    const hasForUpdate = test.transactions.some((t) => /FOR\s+UPDATE/i.test(t.sql));
    const isSerializable = test.isolationLevel === "SERIALIZABLE";
    const isSafe = hasForUpdate || isSerializable;

    const now = new Date().toISOString();
    const stripTxDelimiters = (rawSql: string): string => {
      const cleaned = rawSql
        .replace(/^\s*BEGIN(?:\s+ISOLATION\s+LEVEL\s+[A-Z ]+)?;\s*/im, "")
        .replace(/\s*COMMIT;\s*$/im, "")
        .trim();
      return cleaned || rawSql.trim();
    };
    const txList = test.transactions.map((tpl, idx) => {
      const txId = tpl.name || `T${idx + 1}`;
      return {
        txId,
        name: tpl.name || tpl.label,
        laneLabel: `${txId} · ${tpl.label}`,
        isolationLevel: test.isolationLevel,
        status: "COMMITTED" as const,
        readSet: isSafe ? [] : ["records:id=1"],
        lockSet: hasForUpdate ? ["records:id=1"] : [],
        writeSet: ["records:id=1"],
        operations: [
          {
            opId: `op_${runId}_${idx}_b`,
            txId,
            txLabel: `T${idx + 1}`,
            seq: idx * 2 + 1,
            opType: "BEGIN" as const,
            table: null,
            keys: [],
            sql: `BEGIN ISOLATION LEVEL ${test.isolationLevel};`,
            startOffsetMs: idx * 6,
            durationMs: 0.4,
            rowcount: null,
            rowsPreview: [],
            locksHeld: [],
            status: "OK" as const,
            errorCode: null,
            errorMessage: null,
          },
          {
            opId: `op_${runId}_${idx}_op`,
            txId,
            txLabel: `T${idx + 1}`,
            seq: idx * 2 + 2,
            opType: (hasForUpdate ? "LOCK" : "WRITE") as "LOCK" | "WRITE",
            table: "records",
            keys: ["records:id=1"],
            sql: stripTxDelimiters(tpl.sql),
            startOffsetMs: idx * 6 + 8,
            durationMs: 6.2,
            rowcount: 1,
            rowsPreview: [],
            locksHeld: hasForUpdate ? ["FOR UPDATE records:id=1"] : [],
            status: "OK" as const,
            errorCode: null,
            errorMessage: null,
          },
          {
            opId: `op_${runId}_${idx}_c`,
            txId,
            txLabel: `T${idx + 1}`,
            seq: test.transactions.length * 2 + idx + 1,
            opType: "COMMIT" as const,
            table: null,
            keys: [],
            sql: "COMMIT;",
            startOffsetMs: 36 + idx * 5,
            durationMs: 1.4,
            rowcount: null,
            rowsPreview: [],
            locksHeld: [],
            status: "OK" as const,
            errorCode: null,
            errorMessage: null,
          },
        ],
      };
    });

    const simulatedConflict: Conflict | null = isSafe
      ? null
      : {
          conflictId: `cfl_${runId}`,
          runId,
          testId: test.testId,
          testName: test.name,
          conflictType: "LOST_UPDATE",
          title: `Simulated Lost Update on ${test.name}`,
          severity: "High",
          detectionStatus: "Confirmed",
          isolationLevel: test.isolationLevel,
          transactions: txList.map((t) => t.txId),
          table: "records",
          recordKey: "records:id=1",
          conflictingOpIds: [
            txList[0]?.operations[1]?.opId ?? "op_1",
            txList[1]?.operations[1]?.opId ?? "op_2",
          ],
          edges: [
            {
              sourceTx: txList[0]?.txId ?? "T1",
              targetTx: txList[1]?.txId ?? "T2",
              sourceOpId: txList[0]?.operations[1]?.opId ?? "op_1",
              targetOpId: txList[1]?.operations[1]?.opId ?? "op_2",
              depType: "RW",
              itemKey: "records:id=1",
              description: "Simulated interleaved read/write overlap without row locks.",
            },
          ],
          plainExplanation:
            "Simulated run detected concurrent transactions without FOR UPDATE or SERIALIZABLE protection on the same record.",
          sequenceDiagram: [
            { step: 1, actor: txList[0]?.txId ?? "T1", target: "PostgreSQL", message: "Reads initial state" },
            { step: 2, actor: txList[1]?.txId ?? "T2", target: "PostgreSQL", message: "Reads stale initial state", highlight: "conflict" },
            { step: 3, actor: txList[0]?.txId ?? "T1", target: "PostgreSQL", message: "Commits write", highlight: "conflict" },
            { step: 4, actor: txList[1]?.txId ?? "T2", target: "PostgreSQL", message: "Overwrites previous commit", highlight: "conflict" },
          ],
          rowBefore: { id: 1, state: "initial" },
          rowAfter: { id: 1, state: "stale_overwrite" },
          expectedRow: { id: 1, state: "serialized" },
          suggestedFixTitle: "Add SELECT ... FOR UPDATE or Atomic Conditional UPDATE",
          suggestedFixSql: "SELECT * FROM records WHERE id = 1 FOR UPDATE;",
          suggestedFixExplanation:
            "Using FOR UPDATE or SERIALIZABLE isolation prevents concurrent transactions from reading stale values.",
        };

    const newRun: TestRun = {
      runId,
      testId: test.testId,
      testName: test.name,
      variantLabel: `Simulated (${test.isolationLevel})`,
      database: test.database,
      isolationLevel: test.isolationLevel,
      createdAt: now,
      durationMs: 48.5,
      status: "Completed",
      result: isSafe ? "Passed" : "Conflicts Detected",
      conflictCount: simulatedConflict ? 1 : 0,
      transactions: txList,
      conflicts: simulatedConflict ? [simulatedConflict] : [],
      databaseErrors: [],
      invariantSummary: {
        name: "user_defined_invariant",
        expected: test.invariantRule || "Invariant holds",
        actual: isSafe ? "Invariant satisfied (simulated)" : "Simulated concurrent anomaly",
        passed: isSafe,
      },
      scheduleSteps: txList.flatMap((t) =>
        t.operations.map((o) => ({ txId: t.txId, opId: o.opId, opType: o.opType, seq: o.seq }))
      ),
      setupSql: test.setupSql,
      isFixedVariant: isSafe,
      isSampleData: true,
    };

    writeStorage(STORAGE_KEYS.runs, [newRun, ...runs]);
    return simulateLatency(newRun, 220);
  },

  async listRuns(): Promise<TestRun[]> {
    const runs = getAllRunsSync();
    return simulateLatency([...runs].sort((a, b) => b.createdAt.localeCompare(a.createdAt)));
  },

  async getRunById(runId: string): Promise<TestRun | undefined> {
    const runs = getAllRunsSync();
    return simulateLatency(runs.find((r) => r.runId === runId));
  },

  async listConflicts(): Promise<Conflict[]> {
    const runs = getAllRunsSync();
    return simulateLatency(getAllConflictsSync(runs));
  },

  async getConflictById(conflictId: string): Promise<Conflict | undefined> {
    const runs = getAllRunsSync();
    return simulateLatency(getAllConflictsSync(runs).find((c) => c.conflictId === conflictId));
  },

  async compareRuns(originalRunId: string, fixedRunId: string): Promise<RunComparison | null> {
    const runs = getAllRunsSync();
    const originalRun = runs.find((r) => r.runId === originalRunId);
    const fixedRun = runs.find((r) => r.runId === fixedRunId);
    if (!originalRun || !fixedRun) return null;

    const fixedKeys = new Set(
      fixedRun.conflicts.map((c) => `${c.conflictType}:${c.table}:${c.recordKey}`)
    );
    const origKeys = new Set(
      originalRun.conflicts.map((c) => `${c.conflictType}:${c.table}:${c.recordKey}`)
    );

    const conflictDiffs: ComparisonConflictDiff[] = [];
    for (const c of originalRun.conflicts) {
      const key = `${c.conflictType}:${c.table}:${c.recordKey}`;
      conflictDiffs.push({
        conflictKey: key,
        title: c.title,
        conflictType: c.conflictType,
        table: c.table,
        recordKey: c.recordKey,
        diffStatus: fixedKeys.has(key) ? "Remaining" : "Resolved",
        detail: fixedKeys.has(key)
          ? "Still reproduces in the target run."
          : `Eliminated in ${fixedRun.variantLabel}.`,
      });
    }
    for (const c of fixedRun.conflicts) {
      const key = `${c.conflictType}:${c.table}:${c.recordKey}`;
      if (!origKeys.has(key)) {
        conflictDiffs.push({
          conflictKey: key,
          title: c.title,
          conflictType: c.conflictType,
          table: c.table,
          recordKey: c.recordKey,
          diffStatus: "New",
          detail: `Newly introduced in ${fixedRun.variantLabel}.`,
        });
      }
    }

    const maxLen = Math.max(originalRun.transactions.length, fixedRun.transactions.length);
    const sqlDiff = Array.from({ length: maxLen }, (_, idx) => {
      const origTx = originalRun.transactions[idx];
      const fixTx = fixedRun.transactions[idx];
      return {
        txLabel: origTx?.laneLabel ?? fixTx?.laneLabel ?? `Transaction ${idx + 1}`,
        originalSql: origTx ? origTx.operations.map((o) => o.sql).join("\n") : "-- none --",
        fixedSql: fixTx ? fixTx.operations.map((o) => o.sql).join("\n") : "-- none --",
      };
    });

    return simulateLatency({
      comparisonId: `cmp_${originalRunId}_${fixedRunId}`,
      originalRun,
      fixedRun,
      conflictDiffs,
      sqlDiff,
    });
  },

  async listReports(): Promise<Report[]> {
    const runs = getAllRunsSync();
    const extraReports = runs
      .filter((r) => !INITIAL_REPORTS.some((ir) => ir.runId === r.runId))
      .map((r) => ({
        reportId: `rep_${r.runId}`,
        name: `${r.testName} — ${r.variantLabel}`,
        runId: r.runId,
        testName: r.testName,
        createdAt: r.createdAt,
        conflictCount: r.conflictCount,
        result: r.result,
        availableFormats: ["JSON", "CSV", "HTML"] as ReportFormat[],
        summary: `${r.status} (${r.result}): ${r.invariantSummary.expected} vs ${r.invariantSummary.actual}`,
      }));
    return simulateLatency([...extraReports, ...INITIAL_REPORTS]);
  },

  async listExports(): Promise<ExportRecord[]> {
    return simulateLatency(readStorage<ExportRecord[]>(STORAGE_KEYS.exports, INITIAL_EXPORTS));
  },

  async createExport(runIds: string[], format: ReportFormat, label?: string): Promise<ExportRecord> {
    const runs = getAllRunsSync().filter((r) => runIds.includes(r.runId));
    const targetRuns = runs.length > 0 ? runs : getAllRunsSync();
    const fileBase =
      targetRuns.length === 1
        ? `datarace_${targetRuns[0]!.runId}`
        : `datarace_bundle_${targetRuns.length}_runs`;
    const sizeLabel = downloadRunReport(fileBase, targetRuns, format);

    const exportsList = readStorage<ExportRecord[]>(STORAGE_KEYS.exports, INITIAL_EXPORTS);
    const record: ExportRecord = {
      exportId: `exp_${Date.now().toString(36)}`,
      reportName:
        label ||
        (targetRuns.length === 1
          ? `${targetRuns[0]!.testName} (${targetRuns[0]!.runId})`
          : `Bulk Export (${targetRuns.length} runs)`),
      runIds: targetRuns.map((r) => r.runId),
      format,
      createdAt: new Date().toISOString(),
      sizeLabel,
      status: "Completed",
    };
    writeStorage(STORAGE_KEYS.exports, [record, ...exportsList]);
    return simulateLatency(record, 30);
  },

  async getSettings(): Promise<UserSettings> {
    return simulateLatency(readStorage<UserSettings>(STORAGE_KEYS.settings, DEFAULT_SETTINGS), 20);
  },

  async saveSettings(settings: UserSettings): Promise<UserSettings> {
    writeStorage(STORAGE_KEYS.settings, settings);
    return simulateLatency(settings, 40);
  },

  async listNotifications(): Promise<NotificationItem[]> {
    return simulateLatency(INITIAL_NOTIFICATIONS, 30);
  },

  async globalSearch(query: string): Promise<{
    tests: Test[];
    runs: TestRun[];
    conflicts: Conflict[];
  }> {
    const q = query.trim().toLowerCase();
    if (!q) return { tests: [], runs: [], conflicts: [] };
    const tests = getAllTestsSync().filter(
      (t) =>
        t.name.toLowerCase().includes(q) ||
        t.testId.toLowerCase().includes(q) ||
        t.isolationLevel.toLowerCase().includes(q)
    );
    const runs = getAllRunsSync().filter(
      (r) =>
        r.runId.toLowerCase().includes(q) ||
        r.testName.toLowerCase().includes(q) ||
        r.variantLabel.toLowerCase().includes(q) ||
        r.result.toLowerCase().includes(q)
    );
    const conflicts = getAllConflictsSync(getAllRunsSync()).filter(
      (c) =>
        c.title.toLowerCase().includes(q) ||
        c.conflictType.toLowerCase().includes(q) ||
        c.table.toLowerCase().includes(q) ||
        c.recordKey.toLowerCase().includes(q)
    );
    return simulateLatency({ tests, runs, conflicts }, 20);
  },
};
