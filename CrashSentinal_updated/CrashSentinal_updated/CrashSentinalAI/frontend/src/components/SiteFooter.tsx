import Link from "next/link";

export function SiteFooter() {
  return (
    <footer className="border-t border-light-outline-variant bg-light-surface-container-lowest shrink-0">
      <div className="max-w-[1600px] mx-auto px-6 py-3 flex flex-wrap items-center justify-between gap-4">
        <span className="font-mono text-[11px] text-light-on-surface-muted">
          CrashSentinelAI • Forensic AI Investigation Command Center (synthetic &amp; public-sample data)
        </span>
        <div className="flex items-center gap-4">
          <Link
            href="/evaluation"
            className="font-label text-label-sm text-light-secondary hover:underline rounded"
          >
            Evaluation Benchmarks
          </Link>
          <Link
            href="/workbench"
            className="font-label text-label-sm text-light-primary hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-light-primary rounded"
          >
            Open Dashboard →
          </Link>
        </div>
      </div>
    </footer>
  );
}
