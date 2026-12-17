# DataRace Frontend

Web interface for **DataRace — Database Concurrency Analyzer**, built with React, TypeScript (strict mode), Vite, Tailwind CSS v4, Radix UI / shadcn-style primitives, CodeMirror (PostgreSQL light dialect), Recharts, and React Router using a crisp light SaaS interface (`#F8FAFC` canvas, `#FFFFFF` cards/sidebar, `#4F46E5` indigo accents).

## Setup & Development

Run commands from the `frontend/` directory using `pnpm`:

```bash
pnpm install
pnpm dev
```

Type-checking and production build:

```bash
pnpm typecheck
pnpm build
```

## Folder Structure

```text
frontend/
├── index.html
├── package.json
├── pnpm-workspace.yaml
├── tsconfig.json
├── vite.config.ts
└── src/
    ├── components/
    │   ├── ui/               # Radix + CVA primitives (Button, Card, Dialog, Select, Tabs, Table, Tooltip)
    │   ├── AppLayout.tsx     # Collapsible desktop sidebar + mobile drawer + topbar shell
    │   ├── ChartCard.tsx     # Sample-labeled Recharts card wrapper
    │   ├── ConflictCard.tsx  # Conflict summary card
    │   ├── ConfirmationDialog.tsx
    │   ├── DataTable.tsx     # Generic sortable, scrollable table
    │   ├── EmptyState.tsx
    │   ├── ErrorState.tsx
    │   ├── MetricCard.tsx
    │   ├── PageHeader.tsx
    │   ├── SQLCodeBlock.tsx  # PostgreSQL CodeMirror viewer/editor
    │   ├── Sidebar.tsx
    │   ├── StatusBadge.tsx   # Icon + text status/result/severity/isolation badges
    │   ├── Topbar.tsx        # Breadcrumb, global search, alerts popover, profile menu
    │   └── TransactionTimeline.tsx
    ├── lib/
    │   ├── exporters.ts      # Client-side JSON / CSV / HTML report downloads
    │   └── utils.ts          # cn(), timestamp/duration formatters
    ├── mocks/
    │   └── dataraceMocks.ts  # PostgreSQL-accurate baseline scenarios & conflict traces
    ├── pages/                # Route screens for Workspace, Analysis, Reports, and System sections
    ├── services/
    │   └── dataraceService.ts # Async service layer backed by mocks + localStorage
    └── types/
        └── datarace.ts       # Domain models aligned with backend core/models.py
```

## Connecting the Real FastAPI Backend

All UI screens read and mutate data strictly through `src/services/dataraceService.ts`. To connect a live FastAPI server running DataRace's PostgreSQL tracer (`ObservedConflictDetector` and `FixVerifier`):

1. Configure your backend base URL in **Settings** (`apiBaseUrl`, default `http://127.0.0.1:8000`) or inject `VITE_API_BASE_URL` via Vite env variables.
2. Replace individual methods in `src/services/dataraceService.ts` (`listRuns`, `getRunById`, `runSimulatedTest`, `compareRuns`) with `fetch(`${baseUrl}/api/...`)` calls returning the exact TypeScript interfaces defined in `src/types/datarace.ts`.
3. Keep `RunStatus` (`Queued`, `Running`, `Completed`, `Error`) mapped separately from `RunResult` (`Passed`, `Conflicts Detected`, `Failed`), and preserve PostgreSQL's invariant that dirty reads never occur (PG executes `READ UNCOMMITTED` as `READ COMMITTED`).
