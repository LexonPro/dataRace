// Domain models aligned with DataRace Python backend (core/models.py, analyzer/observed_detector.py, verifier/fix_verifier.py)

export type DatabaseEngine = "PostgreSQL 16";

export type IsolationLevel =
  | "READ UNCOMMITTED"
  | "READ COMMITTED"
  | "REPEATABLE READ"
  | "SERIALIZABLE";

export type OpType = "BEGIN" | "READ" | "WRITE" | "LOCK" | "WAIT" | "COMMIT" | "ABORT";

export type OperationStatus = "OK" | "WAITING" | "ERROR";

export type RunStatus = "Queued" | "Running" | "Completed" | "Error";

export type RunResult = "Passed" | "Conflicts Detected" | "Failed";

export type ConflictType =
  | "LOST_UPDATE"
  | "WRITE_SKEW"
  | "NON_REPEATABLE_READ"
  | "PHANTOM_READ"
  | "INVENTORY_OVERSELLING";

export type DatabaseErrorType = "SERIALIZATION_FAILURE" | "DEADLOCK";

export type ConflictSeverity = "Critical" | "High" | "Medium" | "Low";

export type DetectionStatus = "Confirmed" | "Prevented" | "Resolved";

export interface Operation {
  opId: string;
  txId: string;
  txLabel: string;
  seq: number;
  opType: OpType;
  table: string | null;
  keys: string[];
  sql: string;
  startOffsetMs: number;
  durationMs: number;
  rowcount: number | null;
  rowsPreview: Array<Record<string, string | number | boolean | null>>;
  locksHeld: string[];
  waitingOnTxId?: string;
  status: OperationStatus;
  errorCode: string | null;
  errorMessage: string | null;
  conflictsWithOpIds?: string[];
}

export interface Transaction {
  txId: string;
  name: string;
  laneLabel: string;
  isolationLevel: IsolationLevel;
  status: "COMMITTED" | "ABORTED" | "ACTIVE";
  readSet: string[];
  lockSet: string[];
  writeSet: string[];
  operations: Operation[];
}

export interface ConflictEdge {
  sourceTx: string;
  targetTx: string;
  sourceOpId: string;
  targetOpId: string;
  depType: "WW" | "WR" | "RW";
  itemKey: string;
  description: string;
}

export interface SequenceStep {
  step: number;
  actor: string;
  target: string;
  message: string;
  highlight?: "normal" | "conflict" | "fix";
}

export interface Conflict {
  conflictId: string;
  runId: string;
  testId: string;
  testName: string;
  conflictType: ConflictType;
  title: string;
  severity: ConflictSeverity;
  detectionStatus: DetectionStatus;
  isolationLevel: IsolationLevel;
  transactions: string[];
  table: string;
  recordKey: string;
  conflictingOpIds: [string, string];
  edges: ConflictEdge[];
  plainExplanation: string;
  sequenceDiagram: SequenceStep[];
  rowBefore: Record<string, string | number | boolean | null>;
  rowAfter: Record<string, string | number | boolean | null>;
  expectedRow: Record<string, string | number | boolean | null>;
  suggestedFixTitle: string;
  suggestedFixSql: string;
  suggestedFixExplanation: string;
}

export interface TestTransactionTemplate {
  id: string;
  label: string; // e.g., "Transaction A"
  name: string;
  sql: string;
}

export interface Test {
  testId: string;
  name: string;
  description: string;
  database: DatabaseEngine;
  concurrentTransactions: number;
  isolationLevel: IsolationLevel;
  invariantRule: string;
  setupSql: string;
  transactions: TestTransactionTemplate[];
  createdAt: string;
  updatedAt: string;
  isSimulated?: boolean;
}

export interface DatabaseErrorEvent {
  txId: string;
  opId: string;
  errorType: DatabaseErrorType;
  sqlstate: string;
  message: string;
}

export interface TestRun {
  runId: string;
  testId: string;
  testName: string;
  variantLabel: string; // e.g., "Vulnerable (READ COMMITTED)" or "Fixed (SELECT FOR UPDATE)"
  database: DatabaseEngine;
  isolationLevel: IsolationLevel;
  createdAt: string;
  durationMs: number;
  status: RunStatus;
  result: RunResult;
  conflictCount: number;
  transactions: Transaction[];
  conflicts: Conflict[];
  databaseErrors: DatabaseErrorEvent[];
  invariantSummary: {
    name: string;
    expected: string;
    actual: string;
    passed: boolean;
  };
  scheduleSteps: Array<{ txId: string; opId: string; opType: OpType; seq: number }>;
  setupSql: string;
  isFixedVariant: boolean;
  isSampleData: boolean;
}

export type ComparisonConflictDiffStatus = "Resolved" | "Remaining" | "New";

export interface ComparisonConflictDiff {
  conflictKey: string;
  title: string;
  conflictType: ConflictType;
  table: string;
  recordKey: string;
  diffStatus: ComparisonConflictDiffStatus;
  detail: string;
}

export interface RunComparison {
  comparisonId: string;
  originalRun: TestRun;
  fixedRun: TestRun;
  conflictDiffs: ComparisonConflictDiff[];
  sqlDiff: Array<{
    txLabel: string;
    originalSql: string;
    fixedSql: string;
  }>;
}

export type ReportFormat = "JSON" | "CSV" | "HTML";

export interface Report {
  reportId: string;
  name: string;
  runId: string;
  testName: string;
  createdAt: string;
  conflictCount: number;
  result: RunResult;
  availableFormats: ReportFormat[];
  summary: string;
}

export interface ExportRecord {
  exportId: string;
  reportName: string;
  runIds: string[];
  format: ReportFormat;
  createdAt: string;
  sizeLabel: string;
  status: "Completed";
}

export interface UserSettings {
  defaultDatabase: DatabaseEngine;
  defaultIsolationLevel: IsolationLevel;
  playbackSpeedMs: number;
  autoRefreshIntervalSec: number;
  compactTables: boolean;
  showSampleBadge: boolean;
  apiBaseUrl: string;
}

export interface NotificationItem {
  id: string;
  title: string;
  description: string;
  timestamp: string;
  severity: "info" | "warning" | "error" | "success";
  runId?: string;
  read: boolean;
}

export interface DashboardOverview {
  totalRuns: number;
  successfulRuns: number;
  conflictsDetectedCount: number;
  avgExecutionMs: number;
  activitySeries: Array<{
    date: string;
    passed: number;
    conflicts: number;
    failed: number;
  }>;
  conflictDistribution: Array<{
    type: ConflictType;
    label: string;
    count: number;
    color: string;
  }>;
  recentRuns: TestRun[];
  isSampleData: boolean;
}
