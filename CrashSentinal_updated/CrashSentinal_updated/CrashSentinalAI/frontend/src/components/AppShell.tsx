"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useMemo, useState } from "react";
import {
  Activity,
  BarChart3,
  Bell,
  Bot,
  Box,
  ChevronLeft,
  ChevronRight,
  FileCheck2,
  FilePlus2,
  FolderKanban,
  FolderSearch,
  LayoutDashboard,
  Menu,
  Search,
  Settings,
  Shield,
  ShieldAlert,
  UserCheck,
  Wifi,
  WifiOff,
  X,
} from "lucide-react";
import { getApiBase, getUnifiedCases, isApiOfflineError } from "@/lib/api";
import type { DemoCaseInfo } from "@/lib/types";

interface NavItem {
  id: string;
  label: string;
  href: string;
  icon: React.ComponentType<{ className?: string }>;
  match: (pathname: string, view: string | null, tab: string | null) => boolean;
}

const NAV_ITEMS: NavItem[] = [
  {
    id: "overview",
    label: "Overview",
    href: "/",
    icon: LayoutDashboard,
    match: (p) => p === "/",
  },
  {
    id: "cases",
    label: "Investigation Cases",
    href: "/cases",
    icon: FolderKanban,
    match: (p) => p.startsWith("/cases"),
  },
  {
    id: "new",
    label: "New Investigation",
    href: "/workbench/new",
    icon: FilePlus2,
    match: (p) => p === "/workbench/new",
  },
  {
    id: "evidence",
    label: "Evidence Vault",
    href: "/workbench?view=evidence",
    icon: FolderSearch,
    match: (p, view) => p === "/workbench" && view === "evidence",
  },
  {
    id: "investigator",
    label: "AI Investigator",
    href: "/workbench",
    icon: Bot,
    match: (p, view, tab) => p === "/workbench" && !view && tab !== "scene",
  },
  {
    id: "reconstruction",
    label: "3D Reconstruction",
    href: "/reconstruction",
    icon: Box,
    match: (p, _view, tab) => p.startsWith("/reconstruction") || (p === "/workbench" && tab === "scene"),
  },
  {
    id: "reports",
    label: "Investigation Reports",
    href: "/reports",
    icon: FileCheck2,
    match: (p, view) => p.startsWith("/reports") || (p === "/workbench" && view === "reports"),
  },
  {
    id: "evaluation",
    label: "Evaluation Suite",
    href: "/evaluation",
    icon: BarChart3,
    match: (p) => p.startsWith("/evaluation"),
  },
];

function getPageMeta(pathname: string, view: string | null, tab: string | null, caseId: string | null) {
  if (pathname.startsWith("/cases")) {
    return { title: "Accident Case Registry", crumb: "Cases / Registry" };
  }
  if (pathname.startsWith("/reconstruction")) {
    return {
      title: caseId ? `Case ${caseId} — 3D Reconstruction Studio` : "3D Accident Reconstruction Studio",
      crumb: caseId ? `3D Studio / ${caseId}` : "3D Reconstruction Studio",
    };
  }
  if (pathname.startsWith("/reports")) {
    return {
      title: caseId ? `Case ${caseId} — Investigation Reports` : "Investigation Reports & PDF Archive",
      crumb: caseId ? `Reports / ${caseId}` : "Reports / Archive",
    };
  }
  if (pathname === "/workbench/new") {
    return { title: "New Investigation", crumb: "Cases / Intake" };
  }
  if (pathname === "/workbench") {
    const suffix =
      tab === "scene"
        ? "Reconstruction Viewport"
        : view === "evidence"
          ? "Evidence Explorer"
          : view === "reports"
            ? "Report & Export"
            : "Autonomous Investigator";
    return {
      title: caseId ? `Case ${caseId} — ${suffix}` : `Investigation Workspace — ${suffix}`,
      crumb: caseId ? `Workspace / ${caseId} / ${suffix}` : `Workspace / ${suffix}`,
    };
  }
  if (pathname.startsWith("/evaluation")) {
    return { title: "Evaluation & Benchmarks", crumb: "Quality / Benchmarks" };
  }
  return { title: "Accident Investigation Command Center", crumb: "Overview / Command Center" };
}

function AppShellInner({ children }: { children: React.ReactNode }) {
  const pathname = usePathname() || "/";
  const searchParams = useSearchParams();
  const router = useRouter();

  const viewParam = searchParams.get("view");
  const tabParam = searchParams.get("tab");
  const caseIdParam = searchParams.get("caseId");

  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [alertsOpen, setAlertsOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);

  const [cases, setCases] = useState<DemoCaseInfo[]>([]);
  const [backendStatus, setBackendStatus] = useState<"checking" | "online" | "offline">("checking");

  useEffect(() => {
    let active = true;
    getUnifiedCases()
      .then((list) => {
        if (!active) return;
        setCases(list);
        setBackendStatus("online");
      })
      .catch((err) => {
        if (!active) return;
        setBackendStatus(isApiOfflineError(err) ? "offline" : "offline");
      });
    return () => {
      active = false;
    };
  }, [pathname]);

  const filteredCases = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return cases.slice(0, 6);
    return cases
      .filter(
        (c) =>
          c.case_id.toLowerCase().includes(q) ||
          c.title.toLowerCase().includes(q) ||
          (c.data_origin ?? "").toLowerCase().includes(q),
      )
      .slice(0, 8);
  }, [cases, searchQuery]);

  const pendingCases = useMemo(() => cases.filter((c) => !c.has_run), [cases]);
  const meta = getPageMeta(pathname, viewParam, tabParam, caseIdParam);

  return (
    <div className="flex-1 flex min-h-0">
      {/* Mobile Sidebar Backdrop */}
      {mobileOpen ? (
        <button
          type="button"
          aria-label="Close navigation menu"
          onClick={() => setMobileOpen(false)}
          className="fixed inset-0 z-40 bg-[#172B3A]/35 backdrop-blur-sm lg:hidden"
        />
      ) : null}

      {/* Left Sidebar Navigation */}
      <aside
        aria-label="Primary sidebar navigation"
        className={`fixed lg:sticky top-0 left-0 z-50 lg:z-20 h-screen lg:h-[calc(100vh-33px)] lg:top-[33px] shrink-0 border-r border-light-outline-variant bg-light-surface-bright shadow-card-subtle flex flex-col justify-between transition-all duration-state-change ${
          collapsed ? "w-[72px]" : "w-64"
        } ${mobileOpen ? "translate-x-0" : "-translate-x-full lg:translate-x-0"}`}
      >
        <div className="flex flex-col min-h-0 flex-1">
          {/* Brand Header */}
          <div className="h-14 px-3 border-b border-light-outline-variant flex items-center justify-between gap-2 shrink-0">
            <Link
              href="/"
              onClick={() => setMobileOpen(false)}
              className="flex items-center gap-2.5 min-w-0 rounded focus-visible:outline focus-visible:outline-2 focus-visible:outline-light-primary"
            >
              <span className="inline-flex items-center justify-center w-8 h-8 rounded bg-light-primary-soft border border-light-primary/25 text-light-primary shrink-0">
                <Shield className="w-4 h-4" aria-hidden="true" />
              </span>
              {!collapsed ? (
                <div className="flex flex-col min-w-0">
                  <span className="font-headline text-sm font-bold tracking-tight text-light-on-surface truncate">
                    CrashSentinelAI
                  </span>
                  <span className="font-mono text-[10px] tracking-wider text-light-primary uppercase truncate">
                    Forensic Command
                  </span>
                </div>
              ) : null}
            </Link>

            <button
              type="button"
              onClick={() => setCollapsed((prev) => !prev)}
              aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
              className="hidden lg:inline-flex items-center justify-center w-7 h-7 rounded border border-light-outline-variant bg-light-surface-container-low text-light-on-surface-variant hover:text-light-on-surface hover:border-light-primary/50 transition-colors cursor-pointer"
            >
              {collapsed ? (
                <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
              ) : (
                <ChevronLeft className="w-3.5 h-3.5" aria-hidden="true" />
              )}
            </button>

            <button
              type="button"
              onClick={() => setMobileOpen(false)}
              aria-label="Close sidebar"
              className="lg:hidden inline-flex items-center justify-center w-7 h-7 rounded border border-light-outline-variant text-light-on-surface-variant"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>

          {/* Nav Links */}
          <nav className="flex-1 overflow-y-auto px-2.5 py-3 flex flex-col gap-1">
            {!collapsed ? (
              <span className="px-2.5 pb-1 font-mono text-[10px] uppercase tracking-wider text-light-on-surface-muted">
                Modules
              </span>
            ) : null}
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = item.match(pathname, viewParam, tabParam);
              return (
                <Link
                  key={item.id}
                  href={item.href}
                  title={collapsed ? item.label : undefined}
                  aria-current={active ? "page" : undefined}
                  onClick={() => setMobileOpen(false)}
                  className={`flex items-center gap-2.5 px-2.5 py-2 rounded border font-label text-label-lg transition-all duration-state-change ${
                    active
                      ? "bg-light-primary-soft border-light-primary/25 text-light-primary shadow-card-subtle"
                      : "border-transparent text-light-on-surface-variant hover:text-light-on-surface hover:bg-light-surface-container-low"
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                  {!collapsed ? <span className="truncate">{item.label}</span> : null}
                </Link>
              );
            })}

            <button
              type="button"
              onClick={() => {
                setSettingsOpen(true);
                setMobileOpen(false);
              }}
              title={collapsed ? "Settings" : undefined}
              className="flex items-center gap-2.5 px-2.5 py-2 rounded border border-transparent text-light-on-surface-variant hover:text-light-on-surface hover:bg-light-surface-container-low font-label text-label-lg transition-all duration-state-change cursor-pointer text-left"
            >
              <Settings className="w-4 h-4 shrink-0" aria-hidden="true" />
              {!collapsed ? <span className="truncate">Settings</span> : null}
            </button>
          </nav>
        </div>

        {/* Bottom Profile & Human-in-the-Loop Safeguard */}
        <div className="p-2.5 border-t border-light-outline-variant bg-light-surface-container-low/60 shrink-0">
          <div className="flex items-center gap-2.5 px-1.5 py-1">
            <span className="inline-flex items-center justify-center w-8 h-8 rounded-full bg-light-secondary-container border border-light-secondary/30 text-light-secondary shrink-0 font-mono text-xs font-semibold">
              HR
            </span>
            {!collapsed ? (
              <div className="flex flex-col min-w-0">
                <span className="font-label text-label-sm text-light-on-surface truncate">
                  Human Reviewer
                </span>
                <span className="font-mono text-[10px] text-light-on-surface-variant truncate">
                  Demo session • No auth
                </span>
              </div>
            ) : null}
          </div>
        </div>
      </aside>

      {/* Main Content Column */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Sticky Top Command Bar */}
        <header className="sticky top-0 lg:top-[33px] z-30 h-14 border-b border-light-outline-variant topbar-surface shadow-card-subtle px-4 lg:px-6 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden inline-flex items-center justify-center w-8 h-8 rounded border border-light-outline-variant bg-light-surface-container-low text-light-on-surface"
            >
              <Menu className="w-4 h-4" aria-hidden="true" />
            </button>

            <div className="flex flex-col min-w-0">
              <span className="font-mono text-[10px] uppercase tracking-wider text-light-on-surface-variant truncate">
                {meta.crumb}
              </span>
              <span className="font-headline text-sm md:text-title-md text-light-on-surface truncate">
                {meta.title}
              </span>
            </div>

            {caseIdParam ? (
              <span className="hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded bg-light-primary-soft border border-light-primary/25 text-light-primary font-mono text-[11px] shrink-0">
                <Activity className="w-3 h-3" aria-hidden="true" />
                <span>{caseIdParam}</span>
              </span>
            ) : null}
          </div>

          {/* Right Utilities: Search, Alerts, System Health, Profile */}
          <div className="flex items-center gap-2 shrink-0">
            {/* Global Case Search */}
            <div className="relative hidden md:block">
              <label htmlFor="global-case-search" className="sr-only">
                Search investigation cases
              </label>
              <div className="flex items-center gap-1.5 px-2.5 py-1 rounded border border-light-outline-variant bg-light-surface-container-low focus-within:border-light-primary">
                <Search className="w-3.5 h-3.5 text-light-on-surface-muted shrink-0" aria-hidden="true" />
                <input
                  id="global-case-search"
                  type="search"
                  value={searchQuery}
                  onFocus={() => setSearchOpen(true)}
                  onBlur={() => setTimeout(() => setSearchOpen(false), 180)}
                  onChange={(e) => {
                    setSearchQuery(e.target.value);
                    setSearchOpen(true);
                  }}
                  placeholder="Search cases..."
                  className="w-40 lg:w-52 bg-transparent text-body-sm text-light-on-surface placeholder:text-light-on-surface-muted focus:outline-none"
                />
              </div>

              {searchOpen && filteredCases.length > 0 ? (
                <div className="absolute right-0 mt-1.5 w-72 rounded-md border border-light-outline-variant bg-light-surface-container-lowest shadow-elevated p-1.5 z-50">
                  <div className="px-2 py-1 font-mono text-[10px] uppercase text-light-on-surface-muted">
                    Backend Cases ({cases.length})
                  </div>
                  <ul className="flex flex-col gap-0.5 max-h-64 overflow-y-auto">
                    {filteredCases.map((c) => (
                      <li key={c.case_id}>
                        <button
                          type="button"
                          onMouseDown={(e) => {
                            e.preventDefault();
                            setSearchOpen(false);
                            setSearchQuery("");
                            router.push(`/workbench?caseId=${encodeURIComponent(c.case_id)}`);
                          }}
                          className="w-full text-left px-2 py-1.5 rounded hover:bg-light-surface-container-low flex items-center justify-between gap-2 cursor-pointer"
                        >
                          <div className="min-w-0">
                            <div className="font-mono text-mono-sm text-light-primary truncate">
                              {c.case_id}
                            </div>
                            <div className="font-body text-[11px] text-light-on-surface-variant truncate">
                              {c.title}
                            </div>
                          </div>
                          <span className="font-mono text-[10px] text-light-on-surface-variant shrink-0">
                            {c.has_run ? "RUN" : "NEW"}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </div>

            {/* Notifications */}
            <div className="relative">
              <button
                type="button"
                aria-label="Investigation notifications"
                onClick={() => setAlertsOpen((prev) => !prev)}
                className="relative inline-flex items-center justify-center w-8 h-8 rounded border border-light-outline-variant bg-light-surface-container-low text-light-on-surface-variant hover:text-light-on-surface hover:border-light-primary/50 cursor-pointer"
              >
                <Bell className="w-4 h-4" aria-hidden="true" />
                {pendingCases.length > 0 ? (
                  <span className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-warning text-light-on-tertiary font-mono text-[10px] font-bold flex items-center justify-center">
                    {pendingCases.length}
                  </span>
                ) : null}
              </button>

              {alertsOpen ? (
                <div className="absolute right-0 mt-1.5 w-72 rounded-md border border-light-outline-variant bg-light-surface-container-lowest shadow-elevated p-3 z-50 flex flex-col gap-2">
                  <div className="flex items-center justify-between">
                    <span className="font-label text-label-sm text-light-on-surface">
                      System &amp; Case Notices
                    </span>
                    <button
                      type="button"
                      onClick={() => setAlertsOpen(false)}
                      className="text-light-on-surface-variant hover:text-light-on-surface"
                    >
                      <X className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  </div>
                  {backendStatus === "offline" ? (
                    <p className="font-body text-body-sm text-light-on-error-container">
                      FastAPI backend unreachable at {getApiBase()}. Recorded replay remains available.
                    </p>
                  ) : pendingCases.length === 0 ? (
                    <p className="font-body text-body-sm text-light-on-surface-variant">
                      All loaded cases have investigation runs. Human review remains required on all outputs.
                    </p>
                  ) : (
                    <ul className="flex flex-col gap-1">
                      {pendingCases.map((c) => (
                        <li key={c.case_id} className="font-mono text-[11px] text-on-warning-container">
                          <Link
                            href={`/workbench?caseId=${encodeURIComponent(c.case_id)}`}
                            onClick={() => setAlertsOpen(false)}
                            className="hover:underline"
                          >
                            {c.case_id}: Awaiting initial agent run
                          </Link>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              ) : null}
            </div>

            {/* System Status Pill */}
            <span
              title={`API Base: ${getApiBase()}`}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border font-mono text-[11px] shrink-0 ${
                backendStatus === "online"
                  ? "bg-success-container/70 border-success/40 text-on-success-container"
                  : backendStatus === "offline"
                    ? "bg-light-error-container/70 border-light-error/40 text-light-on-error-container"
                    : "bg-light-surface-container border-light-outline-variant text-light-on-surface-variant"
              }`}
            >
              {backendStatus === "offline" ? (
                <WifiOff className="w-3 h-3" aria-hidden="true" />
              ) : (
                <Wifi className="w-3 h-3" aria-hidden="true" />
              )}
              <span className="hidden sm:inline">
                {backendStatus === "online"
                  ? "API Online"
                  : backendStatus === "offline"
                    ? "API Offline"
                    : "Connecting"}
              </span>
            </span>

            {/* Profile Badge */}
            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              aria-label="Reviewer session info and settings"
              className="inline-flex items-center gap-1.5 px-2 py-1 rounded border border-light-outline-variant bg-light-surface-container-low text-light-on-surface hover:border-light-primary/50 cursor-pointer"
            >
              <UserCheck className="w-3.5 h-3.5 text-light-primary" aria-hidden="true" />
              <span className="hidden xl:inline font-mono text-[11px]">Reviewer</span>
            </button>
          </div>
        </header>

        {/* Route Content */}
        <main className="flex-1 flex flex-col min-w-0">{children}</main>
      </div>

      {/* Honest Settings / System Info Drawer */}
      {settingsOpen ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="System settings and runtime configuration"
          className="fixed inset-0 z-50 bg-[#172B3A]/35 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div className="w-full max-w-lg rounded-lg border border-light-outline-variant bg-light-surface-container-lowest shadow-elevated p-gutter-xl flex flex-col gap-gutter-md">
            <div className="flex items-center justify-between border-b border-light-outline-variant pb-gutter-sm">
              <div className="flex items-center gap-2">
                <Settings className="w-4 h-4 text-light-primary" aria-hidden="true" />
                <h2 className="font-headline text-headline-md text-light-on-surface">
                  Command Center Configuration
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setSettingsOpen(false)}
                className="p-1 rounded border border-light-outline-variant text-light-on-surface-variant hover:text-light-on-surface"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            <dl className="flex flex-col gap-2 font-body text-body-sm">
              <div className="p-2.5 rounded bg-light-surface-container-low border border-light-outline-variant flex items-center justify-between gap-2">
                <dt className="text-light-on-surface-variant">Backend API Base</dt>
                <dd className="font-mono text-mono-sm text-light-primary">{getApiBase()}</dd>
              </div>
              <div className="p-2.5 rounded bg-light-surface-container-low border border-light-outline-variant flex items-center justify-between gap-2">
                <dt className="text-light-on-surface-variant">Connection Status</dt>
                <dd className="font-mono text-mono-sm text-light-on-surface uppercase">
                  {backendStatus}
                </dd>
              </div>
              <div className="p-2.5 rounded bg-light-surface-container-low border border-light-outline-variant flex items-center justify-between gap-2">
                <dt className="text-light-on-surface-variant">Authentication</dt>
                <dd className="font-mono text-mono-sm text-on-warning-container">
                  Demo Reviewer Session (no backend auth implemented)
                </dd>
              </div>
              <div className="p-2.5 rounded bg-light-surface-container-low border border-light-outline-variant flex items-center justify-between gap-2">
                <dt className="text-light-on-surface-variant">Telegram Dispatch</dt>
                <dd className="font-mono text-mono-sm text-light-on-surface-variant">
                  Not implemented in backend API
                </dd>
              </div>
              <div className="p-2.5 rounded bg-light-surface-container-low border border-light-outline-variant flex items-center justify-between gap-2">
                <dt className="text-light-on-surface-variant">Final Claim Authority</dt>
                <dd className="font-mono text-mono-sm text-on-success-container">
                  Human Adjuster Required (Locked)
                </dd>
              </div>
            </dl>

            <div className="flex items-start gap-2 p-2.5 rounded bg-warning-container/60 border border-warning/30 text-on-warning-container font-body text-body-sm">
              <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5 text-warning" aria-hidden="true" />
              <span>
                Settings here inspect live client/backend configuration cleanly without inventing disconnected mock controls.
              </span>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

export function AppShell({ children }: { children: React.ReactNode }) {
  return (
    <Suspense
      fallback={
        <div className="flex-1 flex flex-col">
          <main className="flex-1 flex flex-col">{children}</main>
        </div>
      }
    >
      <AppShellInner>{children}</AppShellInner>
    </Suspense>
  );
}
