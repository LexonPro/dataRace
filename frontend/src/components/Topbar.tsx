import * as React from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import {
  Bell,
  BookOpen,
  ChevronRight,
  Menu,
  Search,
  User,
  X,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { dataraceService } from "@/services/dataraceService";
import type {
  Conflict,
  NotificationItem,
  Test,
  TestRun,
} from "@/types/datarace";
import { cn, formatShortDate } from "@/lib/utils";

interface TopbarProps {
  onOpenMobileMenu: () => void;
}

const ROUTE_META: Array<{
  prefix: string;
  section: string;
  label: string;
  exact?: boolean;
}> = [
  { prefix: "/", section: "Workspace", label: "Overview", exact: true },
  { prefix: "/runs", section: "Workspace", label: "Test Runs" },
  { prefix: "/tests/new", section: "Workspace", label: "Create Test" },
  { prefix: "/history", section: "Workspace", label: "Test History" },
  { prefix: "/traces", section: "Analysis", label: "Transaction Traces" },
  { prefix: "/conflicts", section: "Analysis", label: "Conflict Explorer" },
  { prefix: "/compare", section: "Analysis", label: "Run Comparison" },
  { prefix: "/reports", section: "Reports", label: "All Reports" },
  { prefix: "/exports", section: "Reports", label: "Export Center" },
  { prefix: "/settings", section: "System", label: "Settings" },
  { prefix: "/docs", section: "System", label: "Documentation" },
];

export function Topbar({ onOpenMobileMenu }: TopbarProps) {
  const location = useLocation();
  const navigate = useNavigate();

  const [searchQuery, setSearchQuery] = React.useState("");
  const [searchOpen, setSearchOpen] = React.useState(false);
  const [searchResults, setSearchResults] = React.useState<{
    tests: Test[];
    runs: TestRun[];
    conflicts: Conflict[];
  }>({ tests: [], runs: [], conflicts: [] });

  const [notifOpen, setNotifOpen] = React.useState(false);
  const [profileOpen, setProfileOpen] = React.useState(false);
  const [notifications, setNotifications] = React.useState<NotificationItem[]>([]);

  const searchRef = React.useRef<HTMLDivElement>(null);
  const notifRef = React.useRef<HTMLDivElement>(null);
  const profileRef = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    void dataraceService.listNotifications().then(setNotifications);
  }, []);

  React.useEffect(() => {
    if (!searchQuery.trim()) {
      setSearchResults({ tests: [], runs: [], conflicts: [] });
      return;
    }
    let active = true;
    void dataraceService.globalSearch(searchQuery).then((res) => {
      if (active) {
        setSearchResults(res);
      }
    });
    return () => {
      active = false;
    };
  }, [searchQuery]);

  React.useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (searchRef.current && !searchRef.current.contains(target)) {
        setSearchOpen(false);
      }
      if (notifRef.current && !notifRef.current.contains(target)) {
        setNotifOpen(false);
      }
      if (profileRef.current && !profileRef.current.contains(target)) {
        setProfileOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setSearchOpen(false);
        setNotifOpen(false);
        setProfileOpen(false);
      }
    };
    document.addEventListener("mousedown", handleOutside);
    document.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("mousedown", handleOutside);
      document.removeEventListener("keydown", handleKey);
    };
  }, []);

  const routeInfo = React.useMemo(() => {
    const path = location.pathname;
    const match = ROUTE_META.find((m) =>
      m.exact ? path === m.prefix : path.startsWith(m.prefix)
    );
    return match ?? { section: "Workspace", label: "Overview" };
  }, [location.pathname]);

  const runIdSegment = location.pathname.startsWith("/runs/")
    ? location.pathname.replace("/runs/", "")
    : null;

  const unreadCount = notifications.filter((n) => !n.read).length;
  const totalSearchHits =
    searchResults.runs.length +
    searchResults.tests.length +
    searchResults.conflicts.length;

  return (
    <header className="sticky top-0 z-20 flex h-14 items-center justify-between gap-3 border-b border-[#232D42] bg-[#0B0F19]/95 px-4 backdrop-blur sm:px-6">
      {/* Left: mobile menu + breadcrumb */}
      <div className="flex flex-1 items-center gap-2.5 min-w-0">
        <button
          type="button"
          onClick={onOpenMobileMenu}
          aria-label="Open navigation drawer"
          className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-[#232D42] bg-[#151B29] text-[#94A3B8] hover:text-[#F8FAFC] md:hidden"
        >
          <Menu className="h-4 w-4" />
        </button>

        <nav
          aria-label="Breadcrumb"
          className="flex items-center gap-1.5 text-xs text-[#94A3B8] min-w-0 overflow-hidden"
        >
          <Link to="/" className="hidden lg:inline shrink-0 hover:text-[#F8FAFC]">
            DataRace
          </Link>
          <ChevronRight className="hidden lg:inline h-3.5 w-3.5 shrink-0 text-[#64748B]" />
          <span className="hidden lg:inline shrink-0 text-[#94A3B8]">
            {routeInfo.section}
          </span>
          <ChevronRight className="hidden lg:inline h-3.5 w-3.5 shrink-0 text-[#64748B]" />
          <span className="font-medium text-[#F8FAFC] truncate">
            {routeInfo.label}
          </span>
          {runIdSegment && (
            <>
              <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[#64748B]" />
              <span className="font-mono text-[#C7D2FE] truncate">
                {runIdSegment}
              </span>
            </>
          )}
        </nav>
      </div>

      {/* Right: search + actions */}
      <div className="flex shrink-0 items-center gap-2">
        {/* Global Search */}
        <div ref={searchRef} className="relative">
          <div className="relative flex items-center">
            <Search
              className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-[#94A3B8]"
              aria-hidden="true"
            />
            <input
              type="search"
              value={searchQuery}
              onFocus={() => setSearchOpen(true)}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setSearchOpen(true);
              }}
              placeholder="Search runs, SQL conflicts..."
              aria-label="Global search"
              className="h-8 w-36 rounded-md border border-[#232D42] bg-[#151B29] pl-8 pr-7 text-xs text-[#F8FAFC] placeholder:text-[#64748B] focus:outline-none focus:ring-2 focus:ring-[#6366F1] sm:w-44 lg:w-64"
            />
            {searchQuery && (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => setSearchQuery("")}
                className="absolute right-2 text-[#94A3B8] hover:text-[#F8FAFC]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          {searchOpen && searchQuery.trim().length > 0 && (
            <div className="absolute right-0 mt-2 w-80 max-w-[calc(100vw-2rem)] rounded-lg border border-[#232D42] bg-[#151B29] p-2 shadow-xl z-40">
              {totalSearchHits === 0 ? (
                <div className="px-3 py-4 text-center text-xs text-[#94A3B8]">
                  No runs, tests, or conflicts match &ldquo;{searchQuery}&rdquo;.
                </div>
              ) : (
                <div className="max-h-80 overflow-y-auto space-y-2">
                  {searchResults.runs.length > 0 && (
                    <div>
                      <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-[#64748B]">
                        Test Runs
                      </div>
                      {searchResults.runs.slice(0, 4).map((run) => (
                        <button
                          key={run.runId}
                          type="button"
                          onClick={() => {
                            navigate(`/runs/${run.runId}`);
                            setSearchOpen(false);
                          }}
                          className="flex w-full items-center justify-between gap-2 rounded px-2 py-1.5 text-left text-xs hover:bg-[#171F2E] cursor-pointer"
                        >
                          <span className="truncate text-[#F8FAFC]">
                            {run.testName}
                          </span>
                          <span className="font-mono text-[11px] text-[#94A3B8] shrink-0">
                            {run.runId}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}

                  {searchResults.conflicts.length > 0 && (
                    <div>
                      <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-[#64748B]">
                        Conflicts
                      </div>
                      {searchResults.conflicts.slice(0, 4).map((c) => (
                        <button
                          key={c.conflictId}
                          type="button"
                          onClick={() => {
                            navigate(`/conflicts?id=${c.conflictId}`);
                            setSearchOpen(false);
                          }}
                          className="flex w-full items-center justify-between gap-2 rounded px-2 py-1.5 text-left text-xs hover:bg-[#171F2E] cursor-pointer"
                        >
                          <span className="truncate text-[#F8FAFC]">{c.title}</span>
                          <Badge variant="warning" className="text-[10px] px-1.5 py-0">
                            {c.table}
                          </Badge>
                        </button>
                      ))}
                    </div>
                  )}

                  {searchResults.tests.length > 0 && (
                    <div>
                      <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-[#64748B]">
                        Test Scenarios
                      </div>
                      {searchResults.tests.slice(0, 3).map((t) => (
                        <button
                          key={t.testId}
                          type="button"
                          onClick={() => {
                            navigate(`/history?test=${t.testId}`);
                            setSearchOpen(false);
                          }}
                          className="flex w-full items-center justify-between gap-2 rounded px-2 py-1.5 text-left text-xs hover:bg-[#171F2E] cursor-pointer"
                        >
                          <span className="truncate text-[#F8FAFC]">{t.name}</span>
                          <span className="font-mono text-[10px] text-[#94A3B8]">
                            {t.isolationLevel}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Documentation shortcut */}
        <Tooltip delayDuration={150}>
          <TooltipTrigger asChild>
            <Link
              to="/docs"
              aria-label="Documentation"
              className="hidden sm:inline-flex h-8 w-8 items-center justify-center rounded-md border border-[#232D42] bg-[#151B29] text-[#94A3B8] hover:border-[#32405C] hover:text-[#F8FAFC]"
            >
              <BookOpen className="h-4 w-4" />
            </Link>
          </TooltipTrigger>
          <TooltipContent>Concurrency & Isolation Docs</TooltipContent>
        </Tooltip>

        {/* Notifications */}
        <div ref={notifRef} className="relative">
          <button
            type="button"
            onClick={() => {
              setNotifOpen((prev) => !prev);
              setProfileOpen(false);
            }}
            aria-label="Notifications"
            className="relative inline-flex h-8 w-8 items-center justify-center rounded-md border border-[#232D42] bg-[#151B29] text-[#94A3B8] hover:border-[#32405C] hover:text-[#F8FAFC] cursor-pointer"
          >
            <Bell className="h-4 w-4" />
            {unreadCount > 0 && (
              <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-[#6366F1] px-1 text-[10px] font-semibold text-[#F8FAFC]">
                {unreadCount}
              </span>
            )}
          </button>

          {notifOpen && (
            <div className="absolute right-0 mt-2 w-80 max-w-[calc(100vw-2rem)] rounded-lg border border-[#232D42] bg-[#151B29] shadow-xl z-40">
              <div className="flex items-center justify-between border-b border-[#232D42] px-3.5 py-2.5">
                <span className="text-xs font-semibold text-[#F8FAFC]">
                  Analyzer Alerts
                </span>
                {unreadCount > 0 && (
                  <button
                    type="button"
                    onClick={() =>
                      setNotifications((prev) =>
                        prev.map((n) => ({ ...n, read: true }))
                      )
                    }
                    className="text-[11px] text-[#C7D2FE] hover:underline cursor-pointer"
                  >
                    Mark all read
                  </button>
                )}
              </div>
              <div className="max-h-72 overflow-y-auto divide-y divide-[#232D42]/70">
                {notifications.map((n) => (
                  <button
                    key={n.id}
                    type="button"
                    onClick={() => {
                      setNotifications((prev) =>
                        prev.map((item) =>
                          item.id === n.id ? { ...item, read: true } : item
                        )
                      );
                      if (n.runId) {
                        navigate(`/runs/${n.runId}`);
                      }
                      setNotifOpen(false);
                    }}
                    className="flex w-full flex-col gap-1 px-3.5 py-2.5 text-left hover:bg-[#171F2E] cursor-pointer"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={cn(
                          "text-xs font-medium",
                          n.read ? "text-[#94A3B8]" : "text-[#F8FAFC]"
                        )}
                      >
                        {n.title}
                      </span>
                      <span className="font-mono text-[10px] text-[#64748B]">
                        {formatShortDate(n.timestamp)}
                      </span>
                    </div>
                    <p className="text-[11px] text-[#94A3B8] line-clamp-2">
                      {n.description}
                    </p>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Profile menu */}
        <div ref={profileRef} className="relative">
          <button
            type="button"
            onClick={() => {
              setProfileOpen((prev) => !prev);
              setNotifOpen(false);
            }}
            aria-label="Open profile menu"
            className="inline-flex h-8 items-center gap-2 rounded-md border border-[#232D42] bg-[#151B29] px-2 text-xs text-[#F8FAFC] hover:border-[#32405C] cursor-pointer"
          >
            <span className="flex h-5 w-5 items-center justify-center rounded bg-[#6366F1]/25 text-[11px] font-semibold text-[#C7D2FE]">
              LP
            </span>
            <span className="hidden sm:inline font-medium">Developer</span>
          </button>

          {profileOpen && (
            <div className="absolute right-0 mt-2 w-56 rounded-lg border border-[#232D42] bg-[#151B29] p-1.5 shadow-xl z-40">
              <div className="border-b border-[#232D42] px-2.5 py-2 mb-1">
                <div className="flex items-center gap-2 text-xs font-semibold text-[#F8FAFC]">
                  <User className="h-3.5 w-3.5 text-[#6366F1]" />
                  <span>LexonPro</span>
                </div>
                <div className="mt-0.5 font-mono text-[11px] text-[#94A3B8]">
                  PostgreSQL · datarace_test
                </div>
              </div>
              <Link
                to="/settings"
                onClick={() => setProfileOpen(false)}
                className="block rounded px-2.5 py-1.5 text-xs text-[#94A3B8] hover:bg-[#171F2E] hover:text-[#F8FAFC]"
              >
                Workspace Settings
              </Link>
              <Link
                to="/exports"
                onClick={() => setProfileOpen(false)}
                className="block rounded px-2.5 py-1.5 text-xs text-[#94A3B8] hover:bg-[#171F2E] hover:text-[#F8FAFC]"
              >
                Export Center
              </Link>
              <Link
                to="/docs"
                onClick={() => setProfileOpen(false)}
                className="block rounded px-2.5 py-1.5 text-xs text-[#94A3B8] hover:bg-[#171F2E] hover:text-[#F8FAFC]"
              >
                PostgreSQL Isolation Guide
              </Link>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
