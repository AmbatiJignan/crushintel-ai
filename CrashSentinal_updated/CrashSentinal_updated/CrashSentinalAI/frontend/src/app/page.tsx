import Link from "next/link";
import {
  AlertCircle,
  Bot,
  Box,
  FileSearch,
  FileText,
  Gauge,
  LayoutDashboard,
  RefreshCw,
  Scale,
  Send,
  ShieldCheck,
  UserCheck,
} from "lucide-react";
import { CaseSnapshotCard } from "@/components/CaseSnapshotCard";
import { CommandCenterOverview } from "@/components/CommandCenterOverview";

const AUTONOMOUS_STEPS = [
  {
    title: "Plans",
    description:
      "Selects the next investigation step dynamically from current case state and missing inputs.",
    icon: Bot,
  },
  {
    title: "Acts",
    description:
      "Runs FIR extraction, vehicle photo inspection, skid-to-speed physics, and deterministic risk checks.",
    icon: Gauge,
  },
  {
    title: "Re-plans",
    description:
      "Re-evaluates affected steps automatically when a reviewer supplies a missing skid measurement.",
    icon: RefreshCw,
  },
  {
    title: "Flags gaps",
    description:
      "Surfaces missing photos, skid measurements, or insurer records explicitly rather than guessing.",
    icon: AlertCircle,
  },
  {
    title: "Drafts evidence requests",
    description:
      "Prepares targeted follow-up requests for field adjusters, reconstruction units, and records desks.",
    icon: Send,
  },
  {
    title: "Escalates to a human",
    description:
      "Routes high-indicator or conflicting cases to SIU or standard adjusters and never decides a claim.",
    icon: UserCheck,
  },
] as const;

export default function HomePage() {
  return (
    <div className="flex-1 flex flex-col gap-8 pb-section">
      {/* Live Command Center Metrics, Registry & Intelligence */}
      <CommandCenterOverview />

      {/* Architecture Overview & Live Snapshot */}
      <section
        aria-label="Project overview"
        className="max-w-[1600px] w-full mx-auto px-4 lg:px-6 grid grid-cols-1 lg:grid-cols-12 gap-6 items-start"
      >
        <div className="lg:col-span-6 rounded-lg border border-light-outline-variant bg-light-surface-container-lowest shadow-card-subtle p-6 flex flex-col gap-4">
          <div className="inline-flex items-center gap-2 self-start px-3 py-1 rounded-full bg-light-secondary-container border border-light-secondary/25 text-light-on-secondary-container font-mono text-[11px]">
            <ShieldCheck className="w-3.5 h-3.5 shrink-0 text-light-primary" aria-hidden="true" />
            <span>HUMAN-IN-THE-LOOP FORENSIC DOSSIER</span>
          </div>

          <h2 className="font-display text-headline-lg text-light-on-surface text-balance">
            Preliminary accident evidence, verified before claim routing.
          </h2>

          <p className="font-body text-body-md text-light-on-surface-variant text-pretty">
            CrashSentinelAI cross-checks multilingual police FIR statements, vehicle damage photos, and
            skid-to-speed physics in one validated LangGraph pipeline—keeping every final claim decision
            explicitly with a human adjuster.
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1" id="capabilities">
            <div className="p-3 rounded border border-light-outline-variant bg-light-surface-container-low flex flex-col gap-1">
              <div className="flex items-center gap-2 text-light-primary font-title text-title-md">
                <FileText className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>FIR Extraction</span>
              </div>
              <p className="font-body text-body-sm text-light-on-surface-variant">
                Verbatim quotation check across English, Hindi &amp; Telugu statements.
              </p>
            </div>
            <div className="p-3 rounded border border-light-outline-variant bg-light-surface-container-low flex flex-col gap-1">
              <div className="flex items-center gap-2 text-light-primary font-title text-title-md">
                <Gauge className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>Physics Solver</span>
              </div>
              <p className="font-body text-body-sm text-light-on-surface-variant">
                Deterministic skid-to-speed ranges with explicit road friction assumptions.
              </p>
            </div>
            <div className="p-3 rounded border border-light-outline-variant bg-light-surface-container-low flex flex-col gap-1">
              <div className="flex items-center gap-2 text-light-secondary font-title text-title-md">
                <Box className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>Vision &amp; Reconstruction</span>
              </div>
              <p className="font-body text-body-sm text-light-on-surface-variant">
                Photo damage zones locked as OBSERVED / UNVERIFIED vs FIR claims.
              </p>
            </div>
            <div className="p-3 rounded border border-light-outline-variant bg-light-surface-container-low flex flex-col gap-1">
              <div className="flex items-center gap-2 text-success font-title text-title-md">
                <Scale className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>Verified PDF Dossier</span>
              </div>
              <p className="font-body text-body-sm text-light-on-surface-variant">
                SHA-256 &amp; pypdf numeric verification with full provenance links.
              </p>
            </div>
          </div>
        </div>

        <aside className="lg:col-span-6">
          <CaseSnapshotCard />
        </aside>
      </section>

      {/* Autonomous Investigator Loop */}
      <section
        id="autonomous-agent"
        aria-label="Autonomous Investigator"
        className="max-w-[1600px] w-full mx-auto px-4 lg:px-6 flex flex-col gap-4"
      >
        <header className="flex flex-wrap items-end justify-between gap-4">
          <div className="flex flex-col gap-1 max-w-2xl">
            <div className="inline-flex items-center gap-1.5 text-light-secondary font-mono text-mono-sm">
              <FileSearch className="w-4 h-4" aria-hidden="true" />
              <span>LANGGRAPH ORCHESTRATION CYCLE</span>
            </div>
            <h2 className="font-headline text-headline-lg text-light-on-surface">
              Autonomous Investigator
            </h2>
            <p className="font-body text-body-md text-light-on-surface-variant">
              Plans, validates tool dependencies, observes outcomes, re-plans on new measurements, and flags gaps.
            </p>
          </div>

          <Link
            href="/workbench"
            className="inline-flex items-center gap-2 px-4 py-2 rounded bg-light-primary text-light-on-primary font-label text-label-lg hover:bg-light-primary-container transition-colors"
          >
            <LayoutDashboard className="w-4 h-4" aria-hidden="true" />
            <span>Open Dashboard</span>
          </Link>
        </header>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {AUTONOMOUS_STEPS.map((item) => {
            const Icon = item.icon;
            return (
              <article
                key={item.title}
                className="bg-light-surface-container-lowest border border-light-outline-variant shadow-card-subtle rounded-lg p-4 flex flex-col gap-2 hover:border-light-primary/45 transition-colors"
              >
                <div className="flex items-center gap-2.5">
                  <span className="inline-flex items-center justify-center w-8 h-8 rounded bg-light-primary-soft border border-light-primary/20 text-light-primary">
                    <Icon className="w-4 h-4" aria-hidden="true" />
                  </span>
                  <h3 className="font-title text-title-md text-light-on-surface">
                    {item.title}
                  </h3>
                </div>
                <p className="font-body text-body-sm text-light-on-surface-variant">
                  {item.description}
                </p>
              </article>
            );
          })}
        </div>
      </section>
    </div>
  );
}
