import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const badgeVariants = cva(
  "inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-xs font-medium leading-tight whitespace-nowrap transition-colors",
  {
    variants: {
      variant: {
        default: "border-[#232D42] bg-[#151B29] text-[#F8FAFC]",
        secondary: "border-[#232D42] bg-[#101522] text-[#94A3B8]",
        accent: "border-[#6366F1]/40 bg-[#6366F1]/15 text-[#C7D2FE]",
        success: "border-[#22C55E]/35 bg-[#22C55E]/12 text-[#86EFAC]",
        warning: "border-[#F59E0B]/35 bg-[#F59E0B]/12 text-[#FCD34D]",
        error: "border-[#EF4444]/35 bg-[#EF4444]/12 text-[#FCA5A5]",
        outline: "border-[#32405C] bg-transparent text-[#94A3B8]",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  }
);

export interface BadgeProps
  extends React.HTMLAttributes<HTMLSpanElement>,
    VariantProps<typeof badgeVariants> {}

function Badge({ className, variant, ...props }: BadgeProps) {
  return (
    <span className={cn(badgeVariants({ variant }), className)} {...props} />
  );
}

export { Badge, badgeVariants };
