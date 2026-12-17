import { ShieldAlert, ShieldCheck } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { PageHeader } from "@/components/PageHeader";
import { SQLCodeBlock } from "@/components/SQLCodeBlock";

const ISOLATION_MATRIX = [
  {
    level: "READ UNCOMMITTED",
    pgBehavior: "Identical to READ COMMITTED in PostgreSQL",
    dirtyRead: "Never possible",
    nonRepeatable: "Possible",
    lostUpdate: "Possible without locking / atomic SQL",
    writeSkew: "Possible",
  },
  {
    level: "READ COMMITTED (Default)",
    pgBehavior: "Statement-level MVCC snapshot per query",
    dirtyRead: "Never possible",
    nonRepeatable: "Possible across statements",
    lostUpdate: "Possible in read-modify-write patterns",
    writeSkew: "Possible",
  },
  {
    level: "REPEATABLE READ",
    pgBehavior: "Transaction-level MVCC Snapshot Isolation",
    dirtyRead: "Never possible",
    nonRepeatable: "Prevented",
    lostUpdate: "Aborts concurrent writer (SQLSTATE 40001)",
    writeSkew: "Still possible across distinct rows",
  },
  {
    level: "SERIALIZABLE",
    pgBehavior: "Serializable Snapshot Isolation (SSI / SIREAD locks)",
    dirtyRead: "Never possible",
    nonRepeatable: "Prevented",
    lostUpdate: "Prevented (SQLSTATE 40001 + client retry)",
    writeSkew: "Prevented (SQLSTATE 40001 + client retry)",
  },
];

const CONFLICT_GUIDE = [
  {
    name: "Lost Update",
    summary:
      "Two transactions read the same initial value, compute updates independently, and the later commit overwrites the first update.",
    fix: "SELECT ... FOR UPDATE or single-statement relative UPDATE.",
  },
  {
    name: "Inventory Overselling",
    summary:
      "Two checkouts observe stock = 1 concurrently under an unlocked SELECT, causing stock to drop negative and duplicate orders to commit.",
    fix: "UPDATE products SET stock = stock - 1 WHERE id = $1 AND stock >= 1 RETURNING id.",
  },
  {
    name: "Write Skew",
    summary:
      "Even under REPEATABLE READ, two transactions read overlapping premises and modify disjoint rows cleanly unless SSI is enabled.",
    fix: "BEGIN ISOLATION LEVEL SERIALIZABLE with application retry on SQLSTATE 40001.",
  },
  {
    name: "Non-Repeatable Read & Phantom Read",
    summary:
      "Repeated SELECTs in READ COMMITTED observe commits by concurrent transactions between queries (modified rows or newly inserted matching rows).",
    fix: "Promote snapshot transactions to REPEATABLE READ (or SERIALIZABLE).",
  },
];

export function DocumentationPage() {
  return (
    <div className="space-y-6">
      <PageHeader
        title="Concurrency & PostgreSQL Reference"
        description="Technical guide to isolation semantics, observed conflict patterns, and PostgreSQL error codes used by DataRace."
      />

      <Card className="border-[#FDE68A] bg-[#FFFBEB]">
        <CardContent className="p-4 flex items-start gap-3 text-xs leading-relaxed">
          <ShieldAlert className="h-4 w-4 text-[#B45309] shrink-0 mt-0.5" />
          <div className="space-y-1">
            <div className="font-semibold text-[#0F172A]">
              Important PostgreSQL Rule: Dirty Reads Never Occur
            </div>
            <p className="text-[#475569]">
              PostgreSQL&apos;s MVCC implementation treats{" "}
              <span className="font-mono font-medium text-[#0F172A]">READ UNCOMMITTED</span>{" "}
              as <span className="font-mono font-medium text-[#0F172A]">READ COMMITTED</span>.
              Uncommitted row versions are never visible to other sessions, so DataRace
              never surfaces dirty reads as a PostgreSQL conflict.
            </p>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>PostgreSQL Isolation Level Matrix</CardTitle>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[#E2E8F0] text-[#475569]">
              <tr>
                <th className="py-2.5 pr-4">Isolation Level</th>
                <th className="py-2.5 pr-4">PostgreSQL Semantics</th>
                <th className="py-2.5 pr-4">Dirty Read</th>
                <th className="py-2.5 pr-4">Non-Repeatable Read</th>
                <th className="py-2.5 pr-4">Lost Update</th>
                <th className="py-2.5">Write Skew</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0]">
              {ISOLATION_MATRIX.map((row) => (
                <tr key={row.level}>
                  <td className="py-3 pr-4 font-mono font-semibold text-[#4338CA] whitespace-nowrap">
                    {row.level}
                  </td>
                  <td className="py-3 pr-4 text-[#475569]">{row.pgBehavior}</td>
                  <td className="py-3 pr-4 font-medium text-[#15803D]">{row.dirtyRead}</td>
                  <td className="py-3 pr-4 text-[#0F172A]">{row.nonRepeatable}</td>
                  <td className="py-3 pr-4 text-[#0F172A]">{row.lostUpdate}</td>
                  <td className="py-3 text-[#0F172A]">{row.writeSkew}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {CONFLICT_GUIDE.map((item) => (
          <Card key={item.name}>
            <CardHeader className="pb-2">
              <CardTitle>{item.name}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 text-xs leading-relaxed">
              <p className="text-[#475569]">{item.summary}</p>
              <div className="rounded border border-[#BBF7D0] bg-[#F0FDF4] px-2.5 py-1.5 font-mono text-[11px] text-[#15803D]">
                Fix: {item.fix}
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Badge variant="error">SQLSTATE 40001</Badge>
              <span>Serialization Failure</span>
            </CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-[#475569] leading-relaxed space-y-2">
            <p>
              Raised under <span className="font-mono font-medium text-[#0F172A]">REPEATABLE READ</span>{" "}
              (first-committer-wins conflict) or{" "}
              <span className="font-mono font-medium text-[#0F172A]">SERIALIZABLE</span>{" "}
              (SSI dangerous rw-antidependency cycle). Applications must retry the whole
              transaction cleanly.
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Badge variant="error">SQLSTATE 40P01</Badge>
              <span>Deadlock Detected</span>
            </CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-[#475569] leading-relaxed space-y-2">
            <p>
              Raised when two or more sessions wait in a cycle for exclusive row locks
              (commonly inverted transfer order: T1 locks A then B, T2 locks B then A).
              Enforce deterministic lock ordering (e.g., <span className="font-mono font-medium text-[#0F172A]">ORDER BY id FOR UPDATE</span>).
            </p>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-sm text-[#15803D]">
            <ShieldCheck className="h-4 w-4" />
            <span>Canonical PostgreSQL Remediation Example</span>
          </CardTitle>
        </CardHeader>
        <CardContent>
          <SQLCodeBlock
            label="Atomic Inventory Guard (Prevents Overselling at Any Isolation Level)"
            value={`UPDATE inventory\nSET stock = stock - 1\nWHERE product_id = $1 AND stock >= 1\nRETURNING stock;`}
            minHeight="84px"
          />
        </CardContent>
      </Card>
    </div>
  );
}
