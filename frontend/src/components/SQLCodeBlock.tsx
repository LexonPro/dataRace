import * as React from "react";
import CodeMirror, { EditorView } from "@uiw/react-codemirror";
import { PostgreSQL, sql } from "@codemirror/lang-sql";
import { Check, Copy } from "lucide-react";
import { cn } from "@/lib/utils";

const dataraceEditorTheme = EditorView.theme(
  {
    "&": {
      backgroundColor: "#0B0F19",
      color: "#F8FAFC",
      fontSize: "12.5px",
      fontFamily: "var(--dr-font-mono)",
    },
    ".cm-content": {
      caretColor: "#6366F1",
      padding: "10px 0",
    },
    ".cm-gutters": {
      backgroundColor: "#101522",
      color: "#64748B",
      borderRight: "1px solid #232D42",
    },
    ".cm-activeLineGutter": {
      backgroundColor: "#151B29",
      color: "#94A3B8",
    },
    ".cm-activeLine": {
      backgroundColor: "rgba(99, 102, 241, 0.08)",
    },
    ".cm-selectionBackground, ::selection": {
      backgroundColor: "rgba(99, 102, 241, 0.28) !important",
    },
    "&.cm-focused": {
      outline: "none",
    },
  },
  { dark: true }
);

interface SQLCodeBlockProps {
  value: string;
  onChange?: (next: string) => void;
  readOnly?: boolean;
  label?: string;
  height?: string;
  minHeight?: string;
  className?: string;
}

export function SQLCodeBlock({
  value,
  onChange,
  readOnly = true,
  label,
  height,
  minHeight = "96px",
  className,
}: SQLCodeBlockProps) {
  const [copied, setCopied] = React.useState(false);

  const extensions = React.useMemo(
    () => [sql({ dialect: PostgreSQL }), dataraceEditorTheme, EditorView.lineWrapping],
    []
  );

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard may be unavailable in restricted contexts
    }
  };

  return (
    <div
      className={cn(
        "rounded-md border border-[#232D42] bg-[#0B0F19] overflow-hidden",
        className
      )}
    >
      <div className="flex items-center justify-between border-b border-[#232D42] bg-[#101522] px-3 py-1.5">
        <span className="font-mono text-[11px] font-medium text-[#94A3B8]">
          {label ?? "PostgreSQL SQL"}
        </span>
        <button
          type="button"
          onClick={handleCopy}
          aria-label="Copy SQL snippet"
          className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-[#94A3B8] hover:bg-[#171F2E] hover:text-[#F8FAFC] cursor-pointer"
        >
          {copied ? (
            <>
              <Check className="h-3 w-3 text-[#22C55E]" />
              <span>Copied</span>
            </>
          ) : (
            <>
              <Copy className="h-3 w-3" />
              <span>Copy</span>
            </>
          )}
        </button>
      </div>
      <CodeMirror
        value={value}
        onChange={onChange}
        readOnly={readOnly}
        editable={!readOnly}
        theme="dark"
        extensions={extensions}
        height={height}
        minHeight={minHeight}
        basicSetup={{
          lineNumbers: true,
          foldGutter: false,
          highlightActiveLine: !readOnly,
          highlightActiveLineGutter: !readOnly,
          autocompletion: !readOnly,
        }}
      />
    </div>
  );
}
