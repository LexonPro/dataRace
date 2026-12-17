import { NavLink } from "react-router-dom";
import {
  Activity,
  AlertTriangle,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Columns2,
  Download,
  FileText,
  History,
  LayoutDashboard,
  PlayCircle,
  PlusSquare,
  Settings,
  X,
} from "lucide-react";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

interface NavItem {
  label: string;
  to: string;
  icon: typeof LayoutDashboard;
  end?: boolean;
}

interface NavGroup {
  title: string;
  items: NavItem[];
}

export const SIDEBAR_GROUPS: NavGroup[] = [
  {
    title: "Workspace",
    items: [
      { label: "Overview", to: "/", icon: LayoutDashboard, end: true },
      { label: "Test Runs", to: "/runs", icon: PlayCircle },
      { label: "Create Test", to: "/tests/new", icon: PlusSquare },
      { label: "Test History", to: "/history", icon: History },
    ],
  },
  {
    title: "Analysis",
    items: [
      { label: "Transaction Traces", to: "/traces", icon: Activity },
      { label: "Conflict Explorer", to: "/conflicts", icon: AlertTriangle },
      { label: "Run Comparison", to: "/compare", icon: Columns2 },
    ],
  },
  {
    title: "Reports",
    items: [
      { label: "All Reports", to: "/reports", icon: FileText },
      { label: "Export Center", to: "/exports", icon: Download },
    ],
  },
  {
    title: "System",
    items: [
      { label: "Settings", to: "/settings", icon: Settings },
      { label: "Documentation", to: "/docs", icon: BookOpen },
    ],
  },
];

function DataRaceLogo() {
  return (
    <svg
      width="28"
      height="28"
      viewBox="0 0 28 28"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className="shrink-0"
      aria-hidden="true"
    >
      <rect
        x="1"
        y="1"
        width="26"
        height="26"
        rx="6"
        fill="#EEF2FF"
        stroke="#C7D2FE"
      />
      <path
        d="M6 9H12L16 19H22"
        stroke="#4F46E5"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M6 19H12L16 9H22"
        stroke="#475569"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="14" cy="14" r="2.2" fill="#D97706" />
      <circle cx="7" cy="9" r="1.6" fill="#0F172A" />
      <circle cx="7" cy="19" r="1.6" fill="#0F172A" />
      <circle cx="21" cy="9" r="1.6" fill="#16A34A" />
      <circle cx="21" cy="19" r="1.6" fill="#DC2626" />
    </svg>
  );
}

interface SidebarProps {
  collapsed: boolean;
  onToggleCollapse: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

export function Sidebar({
  collapsed,
  onToggleCollapse,
  mobileOpen,
  onCloseMobile,
}: SidebarProps) {
  const renderNavContent = (isCompact: boolean) => (
    <div className="flex h-full flex-col bg-[#FFFFFF] border-r border-[#E2E8F0]">
      {/* Brand header */}
      <div
        className={cn(
          "flex h-14 items-center border-b border-[#E2E8F0] px-3.5",
          isCompact ? "justify-center" : "justify-between gap-2"
        )}
      >
        <NavLink
          to="/"
          onClick={onCloseMobile}
          className="flex items-center gap-2.5 min-w-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4F46E5] rounded"
        >
          <DataRaceLogo />
          {!isCompact && (
            <div className="min-w-0">
              <div className="text-sm font-semibold tracking-tight text-[#0F172A] leading-tight">
                DataRace
              </div>
              <div className="text-[11px] text-[#475569] truncate leading-tight">
                Database Concurrency Analyzer
              </div>
            </div>
          )}
        </NavLink>

        {!isCompact && (
          <button
            type="button"
            onClick={onCloseMobile}
            aria-label="Close navigation menu"
            className="rounded-md p-1 text-[#475569] hover:bg-[#F1F5F9] hover:text-[#0F172A] md:hidden"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      {/* Navigation groups */}
      <nav
        aria-label="Primary navigation"
        className="flex-1 overflow-y-auto px-2.5 py-4 space-y-5"
      >
        {SIDEBAR_GROUPS.map((group) => (
          <div key={group.title} className="space-y-1">
            {!isCompact && (
              <div className="px-2.5 pb-1 text-[11px] font-semibold uppercase tracking-wider text-[#64748B]">
                {group.title}
              </div>
            )}
            <ul className="space-y-0.5">
              {group.items.map((item) => {
                const Icon = item.icon;
                const link = (
                  <NavLink
                    to={item.to}
                    end={item.end}
                    onClick={onCloseMobile}
                    className={({ isActive }) =>
                      cn(
                        "group flex items-center gap-2.5 rounded-md px-2.5 py-2 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4F46E5]",
                        isCompact && "justify-center px-2",
                        isActive
                          ? "bg-[#EEF2FF] text-[#3730A3] border border-[#C7D2FE]"
                          : "border border-transparent text-[#475569] hover:bg-[#F1F5F9] hover:text-[#0F172A]"
                      )
                    }
                  >
                    <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                    {!isCompact && <span className="truncate">{item.label}</span>}
                  </NavLink>
                );

                return (
                  <li key={item.to}>
                    {isCompact ? (
                      <Tooltip delayDuration={150}>
                        <TooltipTrigger asChild>{link}</TooltipTrigger>
                        <TooltipContent side="right">{item.label}</TooltipContent>
                      </Tooltip>
                    ) : (
                      link
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>

      {/* Collapse footer (desktop) */}
      <div className="hidden md:flex items-center justify-between border-t border-[#E2E8F0] p-2.5">
        {!isCompact && (
          <span className="px-1.5 font-mono text-[11px] text-[#64748B]">
            Light · v0.2.0
          </span>
        )}
        <button
          type="button"
          onClick={onToggleCollapse}
          aria-label={isCompact ? "Expand sidebar" : "Collapse sidebar"}
          className={cn(
            "flex h-8 w-8 items-center justify-center rounded-md border border-[#E2E8F0] bg-[#F8FAFC] text-[#475569] hover:border-[#CBD5E1] hover:text-[#0F172A] transition-colors cursor-pointer",
            isCompact && "mx-auto"
          )}
        >
          {isCompact ? (
            <ChevronRight className="h-4 w-4" />
          ) : (
            <ChevronLeft className="h-4 w-4" />
          )}
        </button>
      </div>
    </div>
  );

  return (
    <>
      {/* Fixed desktop sidebar */}
      <aside
        className={cn(
          "hidden md:fixed md:inset-y-0 md:left-0 md:z-30 md:block transition-[width] duration-200",
          collapsed ? "md:w-[72px]" : "md:w-64"
        )}
      >
        {renderNavContent(collapsed)}
      </aside>

      {/* Mobile drawer overlay */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 md:hidden">
          <div
            className="fixed inset-0 bg-[#0F172A]/40"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <aside className="fixed inset-y-0 left-0 w-64 max-w-[85vw] z-10 shadow-xl">
            {renderNavContent(false)}
          </aside>
        </div>
      )}
    </>
  );
}
