import { ShieldAlert } from "lucide-react";

export function PersistentBanner() {
  return (
    <div
      role="region"
      aria-label="Preliminary analysis notice"
      className="bg-warning-container/90 border-b border-warning/30 text-on-warning-container shrink-0 z-40"
    >
      <div className="max-w-[1600px] mx-auto px-4 py-1.5 flex items-center justify-center gap-2 text-center">
        <ShieldAlert className="w-3.5 h-3.5 shrink-0 text-warning" aria-hidden="true" />
        <p className="font-mono text-[11px] tracking-wide">
          AI-assisted analytical estimate, not definitive forensic proof. A human investigator makes every final decision.
        </p>
      </div>
    </div>
  );
}
