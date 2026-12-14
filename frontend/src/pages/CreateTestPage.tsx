import * as React from "react";
import { useNavigate } from "react-router-dom";
import { AlertCircle, FlaskConical, Play, Save } from "lucide-react";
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
  const [submitting, setSubmitting] = React.useState(false);
  const [savedNotice, setSavedNotice] = React.useState<string | null>(null);
  const [confirmDiscardOpen, setConfirmDiscardOpen] = React.useState(false);

  const isDirty = name.trim().length > 0 || description.trim().length > 0;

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

      {savedNotice && (
        <div className="rounded-md border border-[#22C55E]/40 bg-[#22C55E]/10 px-4 py-3 text-xs text-[#86EFAC]">
          {savedNotice}
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>Scenario Configuration</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-1.5">
              <label htmlFor="test-name" className="text-xs font-medium text-[#F8FAFC]">
                Test Name
              </label>
              <Input
                id="test-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g., Account Double Withdrawal Race"
              />
              {errors.name && (
                <p className="flex items-center gap-1 text-xs text-[#FCA5A5]">
                  <AlertCircle className="h-3.5 w-3.5" />
                  {errors.name}
                </p>
              )}
            </div>

            <div className="space-y-1.5">
              <label htmlFor="test-desc" className="text-xs font-medium text-[#F8FAFC]">
                Description
              </label>
              <Textarea
                id="test-desc"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Describe expected behavior when transactions interleave..."
              />
              {errors.description && (
                <p className="flex items-center gap-1 text-xs text-[#FCA5A5]">
                  <AlertCircle className="h-3.5 w-3.5" />
                  {errors.description}
                </p>
              )}
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-[#F8FAFC]">
                  Database Engine
                </label>
                <Input value="PostgreSQL 16" readOnly className="text-[#94A3B8]" />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-medium text-[#F8FAFC]">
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
                <label className="text-xs font-medium text-[#F8FAFC]">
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
              <div className="rounded-md border border-[#F59E0B]/35 bg-[#F59E0B]/10 p-3 text-xs text-[#FCD34D]">
                Note: PostgreSQL treats <span className="font-mono">READ UNCOMMITTED</span>{" "}
                identically to <span className="font-mono">READ COMMITTED</span>; dirty reads cannot occur.
              </div>
            )}

            <div className="space-y-1.5">
              <label htmlFor="invariant-rule" className="text-xs font-medium text-[#F8FAFC]">
                Business Invariant Rule
              </label>
              <Input
                id="invariant-rule"
                value={invariantRule}
                onChange={(e) => setInvariantRule(e.target.value)}
                className="font-mono text-xs"
              />
              {errors.invariantRule && (
                <p className="text-xs text-[#FCA5A5]">{errors.invariantRule}</p>
              )}
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-[#F8FAFC]">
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
                <p className="text-xs text-[#FCA5A5]">{errors.setupSql}</p>
              )}
            </div>
          </CardContent>
        </Card>

        <Card className="h-fit">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <FlaskConical className="h-4 w-4 text-[#6366F1]" />
              <span>Simulation Notice</span>
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-xs text-[#94A3B8] leading-relaxed">
            <p>
              Clicking <strong className="text-[#F8FAFC]">Run (Simulated)</strong>{" "}
              executes a deterministic client-side simulation that stores a new{" "}
              <span className="font-mono text-[#F8FAFC]">Test</span> and{" "}
              <span className="font-mono text-[#F8FAFC]">TestRun</span> in browser storage so you can inspect traces immediately.
            </p>
            <p>
              Notice how adding <span className="font-mono text-[#86EFAC]">SELECT ... FOR UPDATE</span>{" "}
              or selecting <span className="font-mono text-[#86EFAC]">SERIALIZABLE</span>{" "}
              changes the simulated detection verdict.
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
        <h2 className="text-base font-semibold text-[#F8FAFC]">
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
                <p className="text-xs text-[#FCA5A5]">{errors[`tx_${idx}`]}</p>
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
