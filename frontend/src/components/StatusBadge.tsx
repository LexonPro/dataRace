import {
  Activity,
  AlertCircle,
  AlertOctagon,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Info,
  PlusCircle,
  Shield,
  ShieldAlert,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import type {
  ComparisonConflictDiffStatus,
  ConflictSeverity,
  DetectionStatus,
  IsolationLevel,
  RunResult,
  RunStatus,
} from "@/types/datarace";

export function RunStatusBadge({ status }: { status: RunStatus }) {
  switch (status) {
    case "Completed":
      return (
        <Badge variant="success">
          <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
          <span>Completed</span>
        </Badge>
      );
    case "Running":
      return (
        <Badge variant="accent">
          <Activity className="h-3 w-3" aria-hidden="true" />
          <span>Running</span>
        </Badge>
      );
    case "Queued":
      return (
        <Badge variant="secondary">
          <Clock className="h-3 w-3" aria-hidden="true" />
          <span>Queued</span>
        </Badge>
      );
    case "Error":
      return (
        <Badge variant="error">
          <XCircle className="h-3 w-3" aria-hidden="true" />
          <span>Error</span>
        </Badge>
      );
  }
}

export function RunResultBadge({ result }: { result: RunResult }) {
  switch (result) {
    case "Passed":
      return (
        <Badge variant="success">
          <ShieldCheck className="h-3 w-3" aria-hidden="true" />
          <span>Passed</span>
        </Badge>
      );
    case "Conflicts Detected":
      return (
        <Badge variant="warning">
          <AlertTriangle className="h-3 w-3" aria-hidden="true" />
          <span>Conflicts Detected</span>
        </Badge>
      );
    case "Failed":
      return (
        <Badge variant="error">
          <AlertOctagon className="h-3 w-3" aria-hidden="true" />
          <span>Failed</span>
        </Badge>
      );
  }
}

export function SeverityBadge({ severity }: { severity: ConflictSeverity }) {
  switch (severity) {
    case "Critical":
      return (
        <Badge variant="error">
          <AlertOctagon className="h-3 w-3" aria-hidden="true" />
          <span>Critical</span>
        </Badge>
      );
    case "High":
      return (
        <Badge variant="warning">
          <AlertTriangle className="h-3 w-3" aria-hidden="true" />
          <span>High</span>
        </Badge>
      );
    case "Medium":
      return (
        <Badge variant="accent">
          <AlertCircle className="h-3 w-3" aria-hidden="true" />
          <span>Medium</span>
        </Badge>
      );
    case "Low":
      return (
        <Badge variant="secondary">
          <Info className="h-3 w-3" aria-hidden="true" />
          <span>Low</span>
        </Badge>
      );
  }
}

export function DetectionStatusBadge({ status }: { status: DetectionStatus }) {
  switch (status) {
    case "Confirmed":
      return (
        <Badge variant="error">
          <ShieldAlert className="h-3 w-3" aria-hidden="true" />
          <span>Confirmed</span>
        </Badge>
      );
    case "Prevented":
      return (
        <Badge variant="success">
          <Shield className="h-3 w-3" aria-hidden="true" />
          <span>Prevented</span>
        </Badge>
      );
    case "Resolved":
      return (
        <Badge variant="success">
          <ShieldCheck className="h-3 w-3" aria-hidden="true" />
          <span>Resolved</span>
        </Badge>
      );
  }
}

export function DiffStatusBadge({ status }: { status: ComparisonConflictDiffStatus }) {
  switch (status) {
    case "Resolved":
      return (
        <Badge variant="success">
          <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
          <span>Resolved</span>
        </Badge>
      );
    case "Remaining":
      return (
        <Badge variant="warning">
          <AlertTriangle className="h-3 w-3" aria-hidden="true" />
          <span>Remaining</span>
        </Badge>
      );
    case "New":
      return (
        <Badge variant="error">
          <PlusCircle className="h-3 w-3" aria-hidden="true" />
          <span>New</span>
        </Badge>
      );
  }
}

export function IsolationBadge({ level }: { level: IsolationLevel }) {
  const effectiveLabel =
    level === "READ UNCOMMITTED" ? "READ UNCOMMITTED (PG->RC)" : level;
  return (
    <Badge variant="outline" className="font-mono text-[11px]">
      <span>{effectiveLabel}</span>
    </Badge>
  );
}

export type StatusBadgeProps =
  | { kind: "status"; value: RunStatus }
  | { kind: "result"; value: RunResult }
  | { kind: "severity"; value: ConflictSeverity }
  | { kind: "detection"; value: DetectionStatus }
  | { kind: "diff"; value: ComparisonConflictDiffStatus }
  | { kind: "isolation"; value: IsolationLevel };

export function StatusBadge(props: StatusBadgeProps) {
  switch (props.kind) {
    case "status":
      return <RunStatusBadge status={props.value} />;
    case "result":
      return <RunResultBadge result={props.value} />;
    case "severity":
      return <SeverityBadge severity={props.value} />;
    case "detection":
      return <DetectionStatusBadge status={props.value} />;
    case "diff":
      return <DiffStatusBadge status={props.value} />;
    case "isolation":
      return <IsolationBadge level={props.value} />;
  }
}
