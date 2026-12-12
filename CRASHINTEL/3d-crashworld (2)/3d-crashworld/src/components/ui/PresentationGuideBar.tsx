import React from 'react';
import { ChevronLeft, ChevronRight, Presentation, X } from 'lucide-react';

export interface PresentationStepDef {
  stepNumber: number;
  title: string;
  caption: string;
  honestyNote: string;
}

export const HACKATHON_PRESENTATION_STEPS: PresentationStepDef[] = [
  {
    stepNumber: 1,
    title: 'CRUSHINTEL 3D City & Road Architecture',
    caption:
      'Existing upgraded 3D urban road network with 35 connected curves, 3 roundabouts, flyovers, tunnel, and PBR asphalt surfaces.',
    honestyNote: 'Ready for uploaded or benchmark crash investigations.',
  },
  {
    stepNumber: 2,
    title: 'Case Creation & Evidence Upload Interface',
    caption:
      'Investigators create a case and attach Vehicle A (Fortuner) & Vehicle B (Mercedes) photos plus optional PDF/TXT FIR reports.',
    honestyNote: 'Uses real SQLite persistence and SHA-256 file validation.',
  },
  {
    stepNumber: 3,
    title: 'Uploaded Vehicle Photographs Review',
    caption:
      'Each image retains explicit vehicle attribution (Vehicle A / Vehicle B / Scene) and immutable file URLs.',
    honestyNote: 'AI never alters or fabricates source photographs.',
  },
  {
    stepNumber: 4,
    title: 'LangGraph Investigation & Processing Status',
    caption:
      'Autonomous pipeline tracks CREATED -> EVIDENCE_READY -> ANALYZING -> INVESTIGATING -> RECONSTRUCTION_READY.',
    honestyNote: 'Benchmark demo mode stays strictly separated from uploaded cases.',
  },
  {
    stepNumber: 5,
    title: 'AI Vision Damage & FIR Extraction Findings',
    caption:
      'Damage zones, confidence, and verbatim FIR quotes are correlated without inferring unmeasured crash speeds.',
    honestyNote: 'Every metric carries USER_PROVIDED / AI_OBSERVED / UNKNOWN provenance.',
  },
  {
    stepNumber: 6,
    title: 'Open Reconstruction in Upgraded 3D City',
    caption:
      'Loads the reconstruction JSON contract anchored onto the matching city road geometry (lane pose & drivable surface elevation).',
    honestyNote: 'Original Fortuner Legender & Mercedes GLS 580 GLB assets preserved.',
  },
  {
    stepNumber: 7,
    title: 'Initial Vehicle Positioning on Roadway',
    caption:
      'Both SUVs sit grounded on asphalt with physically calibrated clearcoat paint, fitted glass, and wheel pivots.',
    honestyNote: 'Lane alignment labeled ASSUMED unless GPS/total-station coordinates exist.',
  },
  {
    stepNumber: 8,
    title: 'Six-Stage Reconstruction Timeline Playback',
    caption:
      'Plays Initial Scene -> Pre-Impact -> Collision -> Post-Impact -> Final Positions -> Damage Inspection with OBB separation.',
    honestyNote: 'Unmeasured motion is explicitly tagged ILLUSTRATIVE.',
  },
  {
    stepNumber: 9,
    title: 'Collision Point: Aerial & Close-Up Cameras',
    caption:
      'Smooth camera interpolation inspects point-of-impact alignment, trajectory paths, and skid evidence markers.',
    honestyNote: 'Trajectory dashes indicate assumed path vs measured skid mark.',
  },
  {
    stepNumber: 10,
    title: 'Fortuner & Mercedes Damage Inspection',
    caption:
      'Dedicated close-up angles focus on Fortuner panels and Mercedes GLS 580 localized Body_Panels zone overlays.',
    honestyNote: 'No random deformation applied beyond observed zones.',
  },
  {
    stepNumber: 11,
    title: 'Evidence Comparison & Provenance Audit',
    caption:
      'Click any 3D evidence pin to compare the uploaded photograph side-by-side with 3D overlays and explicit UNKNOWN bounds.',
    honestyNote: 'Scientific honesty prevents false precision from photos alone.',
  },
  {
    stepNumber: 12,
    title: 'Multi-View WebGL Capture & Verified PDF Report',
    caption:
      'Captures live WebGL camera angles, embeds them into the adjuster-ready PDF, and verifies numeric integrity via pypdf.',
    honestyNote: 'Exported PDF is tied to the exact Case ID and Run ID.',
  },
];

interface PresentationGuideBarProps {
  currentStepIndex: number; // 0..11
  onPrevStep: () => void;
  onNextStep: () => void;
  onExit: () => void;
}

export const PresentationGuideBar: React.FC<PresentationGuideBarProps> = ({
  currentStepIndex,
  onPrevStep,
  onNextStep,
  onExit,
}) => {
  const step =
    HACKATHON_PRESENTATION_STEPS[currentStepIndex] ?? HACKATHON_PRESENTATION_STEPS[0];
  const total = HACKATHON_PRESENTATION_STEPS.length;

  return (
    <div
      style={{
        position: 'fixed',
        top: '126px',
        left: '50%',
        transform: 'translateX(-50%)',
        zIndex: 70,
        width: 'min(92vw, 660px)',
        borderRadius: '14px',
        border: '1px solid rgba(56, 189, 248, 0.55)',
        background: 'rgba(8, 15, 30, 0.94)',
        color: '#f8fafc',
        padding: '10px 14px',
        boxShadow: '0 18px 48px rgba(0, 0, 0, 0.65)',
        backdropFilter: 'blur(12px)',
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '10px',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <Presentation size={15} color="#38bdf8" />
          <span
            style={{
              borderRadius: '5px',
              background: 'rgba(14, 165, 233, 0.2)',
              padding: '2px 7px',
              fontSize: '10px',
              fontWeight: 700,
              color: '#7dd3fc',
            }}
          >
            DEMO STEP {step.stepNumber} / {total}
          </span>
          <strong style={{ fontSize: '13px', color: '#ffffff' }}>{step.title}</strong>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
          <button
            type="button"
            disabled={currentStepIndex === 0}
            onClick={onPrevStep}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '3px',
              borderRadius: '6px',
              border: '1px solid rgba(148, 163, 184, 0.3)',
              background: '#1e293b',
              padding: '4px 8px',
              fontSize: '11px',
              fontWeight: 600,
              opacity: currentStepIndex === 0 ? 0.4 : 1,
            }}
          >
            <ChevronLeft size={13} />
            Prev
          </button>
          <button
            type="button"
            disabled={currentStepIndex >= total - 1}
            onClick={onNextStep}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '3px',
              borderRadius: '6px',
              border: 'none',
              background: currentStepIndex >= total - 1 ? '#334155' : '#0ea5e9',
              color: currentStepIndex >= total - 1 ? '#94a3b8' : '#082f49',
              padding: '4px 10px',
              fontSize: '11px',
              fontWeight: 700,
            }}
          >
            Next
            <ChevronRight size={13} />
          </button>
          <button
            type="button"
            onClick={onExit}
            title="Exit Presentation Mode"
            style={{
              borderRadius: '6px',
              border: '1px solid rgba(148, 163, 184, 0.3)',
              background: 'transparent',
              padding: '4px',
              color: '#cbd5e1',
            }}
          >
            <X size={13} />
          </button>
        </div>
      </div>

      <div style={{ marginTop: '6px', fontSize: '11.5px', color: '#e2e8f0', lineHeight: 1.4 }}>
        {step.caption}{' '}
        <span style={{ color: '#fcd34d', fontWeight: 600 }}>({step.honestyNote})</span>
      </div>
    </div>
  );
};
