import * as React from "react";
import { useNavigate } from "react-router-dom";
import { AlertCircle, FlaskConical, Play, Save, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Textarea } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ConfirmationDialog } from "@/components/ConfirmationDialog";
import { PageHeader } from "@/components/PageHeader";
import { SQLCodeBlock } from "@/components/SQLCodeBlock";
import { dataraceService } from "@/services/dataraceService";
import type { IsolationLevel, TestTransactionTemplate } from "@/types/datarace";

const TX_LABELS = ["A", "B", "C", "D"];

interface PresetTemplate {
  id: string;
  label: string;
  name: string;
  description: string;
  isolationLevel: IsolationLevel;
  invariantRule: string;
  setupSql: string;
  transactions: TestTransactionTemplate[];
}

const SCENARIO_PRESETS: PresetTemplate[] = [
  {
    id: "double_withdrawal",
    label: "Double Withdrawal",
    name: "Account Double Withdrawal Race",
    description:
      "Two concurrent ATM requests read balance = 100 and each attempt to withdraw 80.",
    isolationLevel: "READ COMMITTED",
    invariantRule: "accounts.balance >= 0 AND at most one withdrawal commits cleanly",
    setupSql:
      "CREATE TABLE IF NOT EXISTS accounts (id INT PRIMARY KEY, balance INT NOT NULL);\nINSERT INTO accounts (id, balance) VALUES (1, 100) ON CONFLICT (id) DO UPDATE SET balance = 100;",
    transactions: [
      {
        id: "tx_a",
        label: "Transaction A",
        name: "T1_Withdraw80",
        sql: "-- Transaction A\nBEGIN;\nSELECT balance FROM accounts WHERE id = 1;\nUPDATE accounts SET balance = balance - 80 WHERE id = 1;\nCOMMIT;",
      },
      {
        id: "tx_b",
        label: "Transaction B",
        name: "T2_Withdraw80",
        sql: "-- Transaction B\nBEGIN;\nSELECT balance FROM accounts WHERE id = 1;\nUPDATE accounts SET balance = balance - 80 WHERE id = 1;\nCOMMIT;",
      },
    ],
  },
  {
    id: "inventory_oversell",
    label: "Inventory Oversell",
    name: "Flash Sale Inventory Race",
    description:
      "Two concurrent checkouts verify stock = 1 before decrementing products.stock.",
    isolationLevel: "READ COMMITTED",
    invariantRule: "products.stock >= 0 AND COUNT(orders) <= 1",
    setupSql:
      "CREATE TABLE IF NOT EXISTS products (id INT PRIMARY KEY, name TEXT NOT NULL, stock INT NOT NULL);\nINSERT INTO products (id, name, stock) VALUES (1, 'Limited GPU', 1) ON CONFLICT (id) DO UPDATE SET stock = 1;",
    transactions: [
      {
        id: "tx_a",
        label: "Transaction A",
        name: "T1_BuyerA",
        sql: "BEGIN;\nSELECT stock FROM products WHERE id = 1;\nUPDATE products SET stock = stock - 1 WHERE id = 1;\nCOMMIT;",
      },
      {
        id: "tx_b",
        label: "Transaction B",
        name: "T2_BuyerB",
        sql: "BEGIN;\nSELECT stock FROM products WHERE id = 1;\nUPDATE products SET stock = stock - 1 WHERE id = 1;\nCOMMIT;",
      },
    ],
  },
  {
    id: "write_skew",
    label: "Write Skew",
    name: "On-Call Schedule Write Skew",
    description:
      "Disjoint row updates under Snapshot Isolation violate shift coverage invariant.",
    isolationLevel: "REPEATABLE READ",
    invariantRule: "SELECT COUNT(*) >= 1 FROM on_call WHERE on_shift = TRUE",
    setupSql:
      "CREATE TABLE IF NOT EXISTS on_call (id INT PRIMARY KEY, doctor TEXT NOT NULL, on_shift BOOLEAN NOT NULL);\nINSERT INTO on_call VALUES (1, 'Dr. Alice', TRUE), (2, 'Dr. Bob', TRUE) ON CONFLICT (id) DO UPDATE SET on_shift = TRUE;",
    transactions: [
      {
        id: "tx_a",
        label: "Transaction A",
        name: "T1_DrAlice",
        sql: "BEGIN ISOLATION LEVEL REPEATABLE READ;\nSELECT COUNT(*) FROM on_call WHERE on_shift = TRUE;\nUPDATE on_call SET on_shift = FALSE WHERE id = 1;\nCOMMIT;",
      },
      {
        id: "tx_b",
        label: "Transaction B",
        name: "T2_DrBob",
        sql: "BEGIN ISOLATION LEVEL REPEATABLE READ;\nSELECT COUNT(*) FROM on_call WHERE on_shift = TRUE;\nUPDATE on_call SET on_shift = FALSE WHERE id = 2;\nCOMMIT;",
      },
    ],
  },
];

function makeTransactionEditor(index: number): TestTransactionTemplate {
  const letter = TX_LABELS[index] ?? String(index + 1);
  return {
    id: `tx_${letter.toLowerCase()}`,
    label: `Transaction ${letter}`,
    name: `T${index + 1}`,
    sql: `-- Transaction ${letter}\nBEGIN;\nSELECT balance FROM accounts WHERE id = 1;\nUPDATE accounts SET balance = balance - 50 WHERE id = 1;\nCOMMIT;`,
  };
}

export function CreateTestPage() {
  const navigate = useNavigate();

  const [name, setName] = React.useState("");
  const [description, setDescription] = React.useState("");
  const [isolationLevel, setIsolationLevel] =
    React.useState<IsolationLevel>("READ COMMITTED");
  const [concurrentCount, setConcurrentCount] = React.useState(2);
  const [invariantRule, setInvariantRule] = React.useState(
    "balance >= 0 AND expected updates preserved"
  );
  const [setupSql, setSetupSql] = React.useState(
    "CREATE TABLE IF NOT EXISTS accounts (id INT PRIMARY KEY, balance INT NOT NULL);\nINSERT INTO accounts (id, balance) VALUES (1, 100) ON CONFLICT (id) DO UPDATE SET balance = 100;"
  );
  const [txEditors, setTxEditors] = React.useState<TestTransactionTemplate[]>([
    makeTransactionEditor(0),
    makeTransactionEditor(1),
  ]);

  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const [submitError, setSubmitError] = React.useState<string | null>(null);
  const [submitting, setSubmitting] = React.useState(false);
  const [savedNotice, setSavedNotice] = React.useState<string | null>(null);
  const [confirmDiscardOpen, setConfirmDiscardOpen] = React.useState(false);

  React.useEffect(() => {
    void dataraceService.getSettings().then((s) => {
      setIsolationLevel(s.defaultIsolationLevel);
    });
  }, []);

  const isDirty = name.trim().length > 0 || description.trim().length > 0;

  const applyPreset = (preset: PresetTemplate) => {
    setName(preset.name);
    setDescription(preset.description);
    setIsolationLevel(preset.isolationLevel);
    setConcurrentCount(preset.transactions.length);
    setInvariantRule(preset.invariantRule);
    setSetupSql(preset.setupSql);
    setTxEditors(preset.transactions.map((t) => ({ ...t })));
    setErrors({});
    setSubmitError(null);
    setSavedNotice(null);
  };

  const handleCountChange = (val: string) => {
    const count = Number(val);
    setConcurrentCount(count);
    setTxEditors((prev) => {
      if (count > prev.length) {
        const added = Array.from(
          { length: count - prev.length },
          (_, i) => makeTransactionEditor(prev.length + i)
        );
        return [...prev, ...added];
      }
      return prev.slice(0, count);
    });
  };

  const validate = (): boolean => {
    const nextErrors: Record<string, string> = {};
    if (!name.trim()) nextErrors.name = "Scenario name is required.";
    if (!description.trim())
      nextErrors.description = "Provide a short description of the concurrency goal.";
    if (!invariantRule.trim())
      nextErrors.invariantRule = "Invariant assertion is required.";
    if (!setupSql.trim()) nextErrors.setupSql = "Setup SQL cannot be empty.";
    txEditors.forEach((tx, idx) => {
      if (!tx.sql.trim()) {
        nextErrors[`tx_${idx}`] = `${tx.label} SQL cannot be empty.`;
      }
    });
    setErrors(nextErrors);
    return Object.keys(nextErrors).length === 0;
  };

  const handleSave = async (runAfterSave: boolean) => {
    if (!validate()) return;
    setSubmitting(true);
    setSavedNotice(null);
    setSubmitError(null);
    try {
      const created = await dataraceService.createTest({
        name: name.trim(),
        description: description.trim(),
        database: "PostgreSQL 16",
        concurrentTransactions: concurrentCount,
        isolationLevel,
        invariantRule: invariantRule.trim(),
        setupSql,
        transactions: txEditors,
        isSimulated: true,
      });

      if (runAfterSave) {
        const run = await dataraceService.runSimulatedTest(created);
        navigate(`/runs/${run.runId}`);
        return;
      }
      setSavedNotice(`Saved scenario "${created.name}" (${created.testId}) locally.`);
    } catch (err) {
      setSubmitError(
        err instanceof Error ? err.message : "Failed to save scenario."
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Create Concurrency Test"
        description="Configure a multi-transaction PostgreSQL test harness, setup DDL, isolation level, and invariant."
        actions={
          <Badge variant="warning">
            Simulated Frontend Execution (API integration ready)
          </Badge>
        }
      />

      {/* Preset Bar */}
      <div className="flex flex-wrap items-center gap-2 rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] p-3">
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#475569] mr-1">
          <Sparkles className="h-3.5 w-3.5 text-[#4F46E5]" />
          Load Preset:
        </span>
        {SCENARIO_PRESETS.map((preset) => (
          <Button
            key={preset.id}
            type="button"
            size="sm"
            variant="outline"
            onClick={() => applyPreset(preset)}
          >
            {preset.label}
          </Button>
        ))}
      </div>

      {savedNotice && (
        <div className="rounded-md border border-[#BBF7D0] bg-[#F0FDF4] px-4 py-3 text-xs text-[#15803D]">
          {savedNotice}
        </div>
      )}

      {submitError && (
        <div
          role="alert"
          className="rounded-md border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-xs text-[#B91C1C]"
        >
          {submitError}
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>Scenario Configuration</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-1.5">
              <label htmlFor="test-name" className="text-xs font-medium text-[#0F172A]">
                Test Name
              </label>
              <Input
                id="test-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g., Account Double Withdrawal Race"
              />
              {errors.name && (
                <p className="flex items-center gap-1 text-xs text-[#B91C1C]">
                  <AlertCircle className="h-3.5 w-3.5" />
                  {errors.name}
                </p>
              )}
            </div>

            <div className="space-y-1.5">
              <label htmlFor="test-desc" className="text-xs font-medium text-[#0F172A]">
                Description
              </label>
              <Textarea
                id="test-desc"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Describe expected behavior when transactions interleave..."
              />
              {errors.description && (
                <p className="flex items-center gap-1 text-xs text-[#B91C1C]">
                  <AlertCircle className="h-3.5 w-3.5" />
                  {errors.description}
                </p>
              )}
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-[#0F172A]">
                  Database Engine
                </label>
                <Input value="PostgreSQL 16" readOnly className="bg-[#F8FAFC] text-[#475569]" />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-medium text-[#0F172A]">
                  Concurrent Transactions
                </label>
                <Select
                  value={String(concurrentCount)}
                  onValueChange={handleCountChange}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="2">2 Transactions (A, B)</SelectItem>
                    <SelectItem value="3">3 Transactions (A, B, C)</SelectItem>
                    <SelectItem value="4">4 Transactions (A, B, C, D)</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-medium text-[#0F172A]">
                  Isolation Level
                </label>
                <Select
                  value={isolationLevel}
                  onValueChange={(v) => setIsolationLevel(v as IsolationLevel)}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="READ COMMITTED">READ COMMITTED</SelectItem>
                    <SelectItem value="REPEATABLE READ">REPEATABLE READ</SelectItem>
                    <SelectItem value="SERIALIZABLE">SERIALIZABLE</SelectItem>
                    <SelectItem value="READ UNCOMMITTED">
                      READ UNCOMMITTED (PG runs as RC)
                    </SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            {isolationLevel === "READ UNCOMMITTED" && (
              <div className="rounded-md border border-[#FDE68A] bg-[#FFFBEB] p-3 text-xs text-[#B45309]">
                Note: PostgreSQL treats <span className="font-mono font-semibold">READ UNCOMMITTED</span>{" "}
                identically to <span className="font-mono font-semibold">READ COMMITTED</span>; dirty reads cannot occur.
              </div>
            )}

            <div className="space-y-1.5">
              <label htmlFor="invariant-rule" className="text-xs font-medium text-[#0F172A]">
                Business Invariant Rule
              </label>
              <Input
                id="invariant-rule"
                value={invariantRule}
                onChange={(e) => setInvariantRule(e.target.value)}
                className="font-mono text-xs"
              />
              {errors.invariantRule && (
                <p className="text-xs text-[#B91C1C]">{errors.invariantRule}</p>
              )}
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-[#0F172A]">
                Setup & Seed SQL
              </label>
              <SQLCodeBlock
                label="Setup SQL (PostgreSQL)"
                value={setupSql}
                onChange={setSetupSql}
                readOnly={false}
                minHeight="110px"
              />
              {errors.setupSql && (
                <p className="text-xs text-[#B91C1C]">{errors.setupSql}</p>
              )}
            </div>
          </CardContent>
        </Card>

        <Card className="h-fit">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <FlaskConical className="h-4 w-4 text-[#4F46E5]" />
              <span>Simulation Notice</span>
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-xs text-[#475569] leading-relaxed">
            <p>
              Clicking <strong className="text-[#0F172A]">Run (Simulated)</strong>{" "}
              executes a deterministic client-side simulation that stores a new{" "}
              <span className="font-mono text-[#0F172A]">Test</span> and{" "}
              <span className="font-mono text-[#0F172A]">TestRun</span> in browser storage so you can inspect traces immediately.
            </p>
            <p>
              Adding <span className="font-mono font-medium text-[#15803D]">SELECT ... FOR UPDATE</span>{" "}
              or choosing <span className="font-mono font-medium text-[#15803D]">SERIALIZABLE</span>{" "}
              switches the simulated outcome from conflict detected to passed.
            </p>
            <div className="flex flex-col gap-2 pt-2">
              <Button
                type="button"
                disabled={submitting}
                onClick={() => void handleSave(true)}
              >
                <Play className="h-4 w-4" />
                <span>Run (Simulated)</span>
              </Button>
              <Button
                type="button"
                variant="secondary"
                disabled={submitting}
                onClick={() => void handleSave(false)}
              >
                <Save className="h-4 w-4" />
                <span>Save Draft</span>
              </Button>
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  if (isDirty) setConfirmDiscardOpen(true);
                  else navigate("/runs");
                }}
              >
                Cancel
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Transaction SQL Editors */}
      <div className="space-y-3">
        <h2 className="text-base font-semibold text-[#0F172A]">
          Concurrent Transaction SQL ({txEditors.length} Sessions)
        </h2>
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {txEditors.map((tx, idx) => (
            <div key={tx.id} className="space-y-1.5">
              <SQLCodeBlock
                label={`${tx.label} (${tx.name})`}
                value={tx.sql}
                readOnly={false}
                minHeight="140px"
                onChange={(next) =>
                  setTxEditors((prev) =>
                    prev.map((item, i) =>
                      i === idx ? { ...item, sql: next } : item
                    )
                  )
                }
              />
              {errors[`tx_${idx}`] && (
                <p className="text-xs text-[#B91C1C]">{errors[`tx_${idx}`]}</p>
              )}
            </div>
          ))}
        </div>
      </div>

      <ConfirmationDialog
        open={confirmDiscardOpen}
        onOpenChange={setConfirmDiscardOpen}
        title="Discard unsaved test scenario?"
        description="Your modified scenario name, setup SQL, and transaction definitions will be lost."
        confirmLabel="Discard Changes"
        variant="destructive"
        onConfirm={() => navigate("/runs")}
      />
    </div>
  );
}
