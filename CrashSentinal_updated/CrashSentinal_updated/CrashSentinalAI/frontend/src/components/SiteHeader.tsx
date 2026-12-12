"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Box, FilePlus2, FileText, FolderKanban, LayoutDashboard, Shield } from "lucide-react";

export function SiteHeader() {
  const pathname = usePathname();
  const isHome = pathname === "/";
  const isCases = pathname?.startsWith("/cases");
  const isNewCase = pathname?.startsWith("/workbench/new");
  const isWorkbench = pathname?.startsWith("/workbench") && !isNewCase;
  const isReconstruction = pathname?.startsWith("/reconstruction");
  const isReports = pathname?.startsWith("/reports");
  const isEvaluation = pathname?.startsWith("/evaluation");

  const navClass = (active: boolean) =>
    `inline-flex items-center gap-1.5 font-label text-label-lg transition-colors duration-state-change ease-state-change ${
      active
        ? "text-light-primary font-semibold"
        : "text-light-on-surface-variant hover:text-light-on-surface"
    }`;

  return (
    <header className="sticky top-0 z-30 bg-light-surface-container-lowest border-b border-light-outline-variant">
      <div className="max-w-[1440px] mx-auto px-gutter-xl py-gutter-md flex flex-wrap items-center justify-between gap-gutter-lg">
        <Link href="/" className="flex items-center gap-gutter-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-light-primary rounded">
          <span className="inline-flex items-center justify-center w-8 h-8 rounded bg-light-primary text-light-on-primary">
            <Shield className="w-4 h-4" aria-hidden="true" />
          </span>
          <div className="flex flex-col">
            <span className="font-headline text-title-md text-light-on-surface">
              CRASHINTEL AI
            </span>
            <span className="font-mono text-mono-sm text-light-on-surface-variant">
              FORENSIC EVIDENCE PLATFORM
            </span>
          </div>
        </Link>

        <nav aria-label="Primary navigation" className="hidden lg:flex items-center gap-gutter-lg">
          <Link href="/" aria-current={isHome ? "page" : undefined} className={navClass(isHome)}>
            <LayoutDashboard className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Dashboard</span>
          </Link>
          <Link href="/cases" aria-current={isCases ? "page" : undefined} className={navClass(Boolean(isCases))}>
            <FolderKanban className="w-3.5 h-3.5" aria-hidden="true" />
            <span>All Cases</span>
          </Link>
          <Link href="/workbench/new" aria-current={isNewCase ? "page" : undefined} className={navClass(Boolean(isNewCase))}>
            <FilePlus2 className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Create Case</span>
          </Link>
          <Link href="/reconstruction" aria-current={isReconstruction ? "page" : undefined} className={navClass(Boolean(isReconstruction))}>
            <Box className="w-3.5 h-3.5" aria-hidden="true" />
            <span>3D Reconstruction</span>
          </Link>
          <Link href="/reports" aria-current={isReports ? "page" : undefined} className={navClass(Boolean(isReports))}>
            <FileText className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Reports</span>
          </Link>
          <Link href="/evaluation" aria-current={isEvaluation ? "page" : undefined} className={navClass(Boolean(isEvaluation))}>
            <span>Evaluation</span>
          </Link>
        </nav>

        <div className="flex items-center gap-gutter-sm">
          <Link
            href="/reconstruction"
            className="inline-flex items-center justify-center gap-gutter-xs px-gutter-md py-gutter-sm rounded border border-light-primary/35 bg-light-primary-soft text-light-primary font-label text-label-lg transition-colors duration-state-change ease-state-change hover:bg-light-primary/15 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-light-primary"
          >
            <Box className="w-4 h-4" aria-hidden="true" />
            <span>3D World</span>
          </Link>
          <Link
            href="/workbench"
            aria-current={isWorkbench ? "page" : undefined}
            className="inline-flex items-center justify-center gap-gutter-sm px-gutter-lg py-gutter-sm rounded bg-light-primary text-light-on-primary font-label text-label-lg transition-colors duration-state-change ease-state-change hover:bg-light-primary-container focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-light-primary"
          >
            <LayoutDashboard className="w-4 h-4" aria-hidden="true" />
            <span>Open Dashboard</span>
          </Link>
        </div>
      </div>
    </header>
  );
}
