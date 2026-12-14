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

export function DocumentationPage() {
  return (
    <div className="space-y-6">
      <PageHeader
        title="Concurrency & PostgreSQL Reference"
        description="Technical guide to isolation semantics, observed conflict patterns, and PostgreSQL error codes used by DataRace."
      />

      <Card className="border-[#F59E0B]/35 bg-[#F59E0B]/5">
        <CardContent className="p-4 flex items-start gap-3 text-xs leading-relaxed">
          <ShieldAlert className="h-4 w-4 text-[#FCD34D] shrink-0 mt-0.5" />
          <div className="space-y-1">
            <div className="font-semibold text-[#F8FAFC]">
              Important PostgreSQL Rule: Dirty Reads Never Occur
            </div>
            <p className="text-[#94A3B8]">
              PostgreSQL&apos;s MVCC implementation treats{" "}
              <span className="font-mono text-[#F8FAFC]">READ UNCOMMITTED</span>{" "}
              as <span className="font-mono text-[#F8FAFC]">READ COMMITTED</span>.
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
            <thead className="border-b border-[#232D42] text-[#94A3B8]">
              <tr>
                <th className="py-2.5 pr-4">Isolation Level</th>
                <th className="py-2.5 pr-4">PostgreSQL Semantics</th>
                <th className="py-2.5 pr-4">Dirty Read</th>
                <th className="py-2.5 pr-4">Non-Repeatable Read</th>
                <th className="py-2.5 pr-4">Lost Update</th>
                <th className="py-2.5">Write Skew</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#232D42]/70">
              {ISOLATION_MATRIX.map((row) => (
                <tr key={row.level}>
                  <td className="py-3 pr-4 font-mono font-semibold text-[#C7D2FE] whitespace-nowrap">
                    {row.level}
                  </td>
                  <td className="py-3 pr-4 text-[#94A3B8]">{row.pgBehavior}</td>
                  <td className="py-3 pr-4 text-[#86EFAC]">{row.dirtyRead}</td>
                  <td className="py-3 pr-4 text-[#F8FAFC]">{row.nonRepeatable}</td>
                  <td className="py-3 pr-4 text-[#F8FAFC]">{row.lostUpdate}</td>
                  <td className="py-3 text-[#F8FAFC]">{row.writeSkew}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Badge variant="error">SQLSTATE 40001</Badge>
              <span>Serialization Failure</span>
            </CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-[#94A3B8] leading-relaxed space-y-2">
            <p>
              Raised under <span className="font-mono text-[#F8FAFC]">REPEATABLE READ</span>{" "}
              (first-committer-wins conflict) or{" "}
              <span className="font-mono text-[#F8FAFC]">SERIALIZABLE</span>{" "}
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
          <CardContent className="text-xs text-[#94A3B8] leading-relaxed space-y-2">
            <p>
              Raised when two or more sessions wait in a cycle for exclusive row locks
              (commonly inverted transfer order: T1 locks A then B, T2 locks B then A).
              Enforce deterministic lock ordering (e.g., <span className="font-mono text-[#F8FAFC]">ORDER BY id FOR UPDATE</span>).
            </p>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-sm text-[#86EFAC]">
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
