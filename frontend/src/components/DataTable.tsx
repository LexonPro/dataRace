import * as React from "react";
import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { EmptyState } from "@/components/EmptyState";
import { cn } from "@/lib/utils";

export interface DataTableColumn<T> {
  id: string;
  header: string;
  accessor?: (row: T) => string | number;
  cell: (row: T) => React.ReactNode;
  sortable?: boolean;
  className?: string;
  headerClassName?: string;
}

interface DataTableProps<T> {
  data: T[];
  columns: Array<DataTableColumn<T>>;
  getRowKey: (row: T) => string;
  onRowClick?: (row: T) => void;
  isLoading?: boolean;
  emptyTitle?: string;
  emptyDescription?: string;
  emptyAction?: React.ReactNode;
  compact?: boolean;
  initialSortId?: string;
  initialSortDirection?: "asc" | "desc";
}

export function DataTable<T>({
  data,
  columns,
  getRowKey,
  onRowClick,
  isLoading = false,
  emptyTitle = "No matching records",
  emptyDescription = "Adjust your filters or create a new concurrency test run.",
  emptyAction,
  compact = false,
  initialSortId,
  initialSortDirection = "desc",
}: DataTableProps<T>) {
  const [sortId, setSortId] = React.useState<string | undefined>(initialSortId);
  const [sortDirection, setSortDirection] = React.useState<"asc" | "desc">(
    initialSortDirection
  );

  const handleSort = (colId: string) => {
    if (sortId === colId) {
      setSortDirection((prev) => (prev === "asc" ? "desc" : "asc"));
    } else {
      setSortId(colId);
      setSortDirection("asc");
    }
  };

  const sortedData = React.useMemo(() => {
    if (!sortId) return data;
    const col = columns.find((c) => c.id === sortId);
    if (!col || !col.accessor) return data;
    const accessor = col.accessor;
    return [...data].sort((a, b) => {
      const va = accessor(a);
      const vb = accessor(b);
      let cmp = 0;
      if (typeof va === "number" && typeof vb === "number") {
        cmp = va - vb;
      } else {
        cmp = String(va).localeCompare(String(vb));
      }
      return sortDirection === "asc" ? cmp : -cmp;
    });
  }, [data, columns, sortId, sortDirection]);

  if (isLoading) {
    return (
      <div className="rounded-lg border border-[#232D42] bg-[#171F2E] p-4 space-y-3">
        {[1, 2, 3, 4].map((row) => (
          <div
            key={row}
            className="h-10 animate-pulse rounded bg-[#151B29]"
          />
        ))}
      </div>
    );
  }

  if (sortedData.length === 0) {
    return (
      <EmptyState
        title={emptyTitle}
        description={emptyDescription}
        action={emptyAction}
      />
    );
  }

  return (
    <div className="rounded-lg border border-[#232D42] bg-[#171F2E] overflow-hidden">
      <Table>
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            {columns.map((col) => {
              const isSorted = sortId === col.id;
              return (
                <TableHead key={col.id} className={col.headerClassName}>
                  {col.sortable && col.accessor ? (
                    <button
                      type="button"
                      onClick={() => handleSort(col.id)}
                      className="inline-flex items-center gap-1.5 text-xs font-medium uppercase tracking-wider text-[#94A3B8] hover:text-[#F8FAFC] cursor-pointer"
                    >
                      <span>{col.header}</span>
                      {isSorted ? (
                        sortDirection === "asc" ? (
                          <ArrowUp className="h-3 w-3 text-[#6366F1]" />
                        ) : (
                          <ArrowDown className="h-3 w-3 text-[#6366F1]" />
                        )
                      ) : (
                        <ArrowUpDown className="h-3 w-3 opacity-60" />
                      )}
                    </button>
                  ) : (
                    col.header
                  )}
                </TableHead>
              );
            })}
          </TableRow>
        </TableHeader>
        <TableBody>
          {sortedData.map((row) => (
            <TableRow
              key={getRowKey(row)}
              onClick={onRowClick ? () => onRowClick(row) : undefined}
              className={cn(onRowClick && "cursor-pointer")}
            >
              {columns.map((col) => (
                <TableCell
                  key={col.id}
                  className={cn(compact ? "py-2" : "py-3", col.className)}
                >
                  {col.cell(row)}
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
