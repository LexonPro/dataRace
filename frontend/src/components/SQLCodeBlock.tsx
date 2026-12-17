import * as React from "react";
import CodeMirror, { EditorView } from "@uiw/react-codemirror";
import { PostgreSQL, sql } from "@codemirror/lang-sql";
import { Check, Copy } from "lucide-react";
import { cn } from "@/lib/utils";

const dataraceEditorTheme = EditorView.theme(
  {
    "&": {
      backgroundColor: "#FFFFFF",
      color: "#0F172A",
      fontSize: "12.5px",
      fontFamily: "var(--dr-font-mono)",
    },
    ".cm-content": {
      caretColor: "#4F46E5",
      padding: "10px 0",
    },
    ".cm-gutters": {
      backgroundColor: "#F8FAFC",
      color: "#64748B",
      borderRight: "1px solid #E2E8F0",
    },
    ".cm-activeLineGutter": {
      backgroundColor: "#EEF2FF",
      color: "#4338CA",
    },
    ".cm-activeLine": {
      backgroundColor: "rgba(79, 70, 229, 0.05)",
    },
    ".cm-selectionBackground, ::selection": {
      backgroundColor: "rgba(79, 70, 229, 0.16) !important",
    },
    "&.cm-focused": {
      outline: "none",
    },
  },
  { dark: false }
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
        "rounded-md border border-[#E2E8F0] bg-[#FFFFFF] overflow-hidden shadow-[0_1px_2px_rgba(15,23,42,0.03)]",
        className
      )}
    >
      <div className="flex items-center justify-between border-b border-[#E2E8F0] bg-[#F8FAFC] px-3 py-1.5">
        <span className="font-mono text-[11px] font-medium text-[#475569]">
          {label ?? "PostgreSQL SQL"}
        </span>
        <button
          type="button"
          onClick={handleCopy}
          aria-label="Copy SQL snippet"
          className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-[#475569] hover:bg-[#E2E8F0]/70 hover:text-[#0F172A] cursor-pointer"
        >
          {copied ? (
            <>
              <Check className="h-3 w-3 text-[#16A34A]" />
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
        theme="light"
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
