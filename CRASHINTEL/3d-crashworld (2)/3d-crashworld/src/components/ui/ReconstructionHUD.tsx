import React, { useState } from 'react';
import {
  AlertTriangle,
  Camera,
  ChevronDown,
  ChevronRight,
  Download,
  Eye,
  EyeOff,
  FileDown,
  Info,
  Loader2,
  Pause,
  Play,
  RotateCcw,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import {
  exportPdfReport,
  getReconstruction,
  resolveBackendUrl,
  resumeMeasurement,
} from '../../api/crashIntelClient';
import {
  RECONSTRUCTION_CAMERA_VIEWS,
  type ReconstructionCameraViewId,
} from '../../reconstruction/ReconstructionCameraController';
import type {
  DamageObservationRef,
  EvidenceSupportLevel,
  ProvenanceCategory,
  ReconstructionPayload,
  TimelinePhaseName,
  TimelineStageSpec,
} from '../../types/reconstruction';

interface ReconstructionHUDProps {
  payload: ReconstructionPayload;
  timelineSeconds: number;
  durationSeconds: 8 | 9 | 10;
  scaledStages: TimelineStageSpec[];
  currentPhase: TimelinePhaseName;
  currentPhaseLabel: string;
  minClearanceM: number;
  isPlaying: boolean;
  playbackSpeed: number;
  activeView: ReconstructionCameraViewId;
  introActive: boolean;
  onSkipIntro: () => void;
  showVehicleA: boolean;
  showVehicleB: boolean;
  showPaths: boolean;
  showMarkers: boolean;
  showDamageOverlays: boolean;
  selectedObservation: DamageObservationRef | null;
  onSelectObservation: (obs: DamageObservationRef | null) => void;
  onTogglePlay: () => void;
  onReplay: () => void;
  onResetScene: () => void;
  onScrubTimeline: (seconds: number) => void;
  onStepBackward: () => void;
  onStepForward: () => void;
  onChangeDuration: (dur: 8 | 9 | 10) => void;
  onSelectScenarioCandidate: (scenarioId: string) => void;
  onChangePlaybackSpeed: (speed: number) => void;
  onSelectCameraView: (view: ReconstructionCameraViewId) => void;
  onToggleVehicleA: () => void;
  onToggleVehicleB: () => void;
  onTogglePaths: () => void;
  onToggleMarkers: () => void;
  onToggleDamageOverlays: () => void;
  onCaptureScreenshots: () => Promise<Array<{ view_name: string; caption: string; data_url: string }>>;
  onPayloadUpdated: (next: ReconstructionPayload) => void;
  onOpenNewCaseModal: () => void;
  onStartPresentation: () => void;
  onExitReconstruction: () => void;
}

const PROVENANCE_COLOR_MAP: Record<
  ProvenanceCategory,
  { bg: string; fg: string; border: string }
> = {
  USER_PROVIDED: { bg: 'rgba(14,165,233,0.2)', fg: '#7dd3fc', border: 'rgba(14,165,233,0.45)' },
  MEASURED: { bg: 'rgba(16,185,129,0.2)', fg: '#6ee7b7', border: 'rgba(16,185,129,0.45)' },
  AI_OBSERVED: { bg: 'rgba(139,92,246,0.2)', fg: '#c4b5fd', border: 'rgba(139,92,246,0.45)' },
  CALCULATED: { bg: 'rgba(6,182,212,0.2)', fg: '#67e8f9', border: 'rgba(6,182,212,0.45)' },
  ASSUMED: { bg: 'rgba(245,158,11,0.2)', fg: '#fcd34d', border: 'rgba(245,158,11,0.45)' },
  UNKNOWN: { bg: 'rgba(71,85,105,0.55)', fg: '#cbd5e1', border: 'rgba(100,116,139,0.5)' },
};

function ProvenancePill({ tag }: { tag: ProvenanceCategory }) {
  const c = PROVENANCE_COLOR_MAP[tag];
  return (
    <span
      style={{
        display: 'inline-block',
        borderRadius: '4px',
        border: `1px solid ${c.border}`,
        background: c.bg,
        color: c.fg,
        padding: '1px 5px',
        fontSize: '9px',
        fontWeight: 700,
        textTransform: 'uppercase',
        letterSpacing: '0.04em',
      }}
    >
      {tag}
    </span>
  );
}

export const ReconstructionHUD: React.FC<ReconstructionHUDProps> = ({
  payload,
  timelineSeconds,
  durationSeconds,
  scaledStages,
  currentPhase,
  currentPhaseLabel,
  minClearanceM,
  isPlaying,
  playbackSpeed,
  activeView,
  introActive,
  onSkipIntro,
  showVehicleA,
  showVehicleB,
  showPaths,
  showMarkers,
  showDamageOverlays,
  selectedObservation,
  onSelectObservation,
  onTogglePlay,
  onReplay,
  onResetScene,
  onScrubTimeline,
  onStepBackward,
  onStepForward,
  onChangeDuration,
  onSelectScenarioCandidate,
  onChangePlaybackSpeed,
  onSelectCameraView,
  onToggleVehicleA,
  onToggleVehicleB,
  onTogglePaths,
  onToggleMarkers,
  onToggleDamageOverlays,
  onCaptureScreenshots,
  onPayloadUpdated,
  onOpenNewCaseModal,
  onStartPresentation,
  onExitReconstruction,
}) => {
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [activePanel, setActivePanel] = useState<'vehicles' | 'damage' | 'collision'>('damage');
  const [exporting, setExporting] = useState(false);
  const [exportResult, setExportResult] = useState<{
    url: string;
    shots: number;
    verified: boolean;
  } | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);

  const [skidInput, setSkidInput] = useState('');
  const [skidOwner, setSkidOwner] = useState<'DRIVER_A' | 'DRIVER_B'>('DRIVER_B');
  const [resumingPhysics, setResumingPhysics] = useState(false);

  const specA = payload.vehicles.find((v) => v.vehicle_id === 'vehicle_a') ?? payload.vehicles[0];
  const specB = payload.vehicles.find((v) => v.vehicle_id === 'vehicle_b') ?? payload.vehicles[1];

  const handleExportPdf = async () => {
    setExportError(null);
    setExportResult(null);
    setExporting(true);
    try {
      const screenshots = await onCaptureScreenshots();
      const res = await exportPdfReport(payload.case_id, screenshots);
      const url = resolveBackendUrl(res.download_url) ?? res.download_url;
      setExportResult({
        url,
        shots: res.screenshots_included,
        verified: res.numbers_verified,
      });
    } catch (err) {
      setExportError(err instanceof Error ? err.message : 'PDF export failed');
    } finally {
      setExporting(false);
    }
  };

  const handleSubmitSkid = async (e: React.FormEvent) => {
    e.preventDefault();
    const val = Number(skidInput);
    if (!Number.isFinite(val) || val <= 0) return;
    setResumingPhysics(true);
    try {
      await resumeMeasurement(payload.case_id, val, skidOwner);
      const updated = await getReconstruction(payload.case_id);
      onPayloadUpdated(updated);
      setSkidInput('');
    } catch (err) {
      setExportError(err instanceof Error ? err.message : 'Failed to apply skid measurement');
    } finally {
      setResumingPhysics(false);
    }
  };

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 30,
        pointerEvents: 'none',
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'space-between',
        padding: '14px',
        color: '#f8fafc',
      }}
    >
      {/* Top Bar */}
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'flex-start',
          justifyContent: 'space-between',
          gap: '10px',
        }}
      >
        <div
          style={{
            pointerEvents: 'auto',
            borderRadius: '14px',
            border: '1px solid rgba(148, 163, 184, 0.28)',
            background: 'rgba(11, 18, 33, 0.9)',
            padding: '10px 14px',
            boxShadow: '0 12px 32px rgba(0, 0, 0, 0.45)',
            backdropFilter: 'blur(10px)',
          }}
        >
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px' }}>
            <span
              style={{
                borderRadius: '5px',
                background: 'rgba(14, 165, 233, 0.2)',
                padding: '2px 8px',
                fontFamily: 'monospace',
                fontSize: '12px',
                fontWeight: 700,
                color: '#7dd3fc',
              }}
            >
              {payload.case_id}
            </span>
            <span
              style={{
                borderRadius: '5px',
                border: '1px solid rgba(148, 163, 184, 0.35)',
                background: 'rgba(30, 41, 59, 0.85)',
                padding: '2px 7px',
                fontSize: '10px',
                fontWeight: 700,
                color: '#e2e8f0',
              }}
            >
              {payload.pipeline_stage}
            </span>
            {payload.quality_assessment && (
              <span
                style={{
                  borderRadius: '5px',
                  border:
                    payload.quality_assessment.support_level === 'HIGH EVIDENCE SUPPORT'
                      ? '1px solid rgba(16, 185, 129, 0.5)'
                      : payload.quality_assessment.support_level === 'MODERATE EVIDENCE SUPPORT'
                        ? '1px solid rgba(56, 189, 248, 0.5)'
                        : '1px solid rgba(244, 63, 94, 0.5)',
                  background:
                    payload.quality_assessment.support_level === 'HIGH EVIDENCE SUPPORT'
                      ? 'rgba(16, 185, 129, 0.16)'
                      : payload.quality_assessment.support_level === 'MODERATE EVIDENCE SUPPORT'
                        ? 'rgba(14, 165, 233, 0.16)'
                        : 'rgba(244, 63, 94, 0.16)',
                  padding: '2px 7px',
                  fontSize: '10px',
                  fontWeight: 700,
                  color:
                    payload.quality_assessment.support_level === 'HIGH EVIDENCE SUPPORT'
                      ? '#6ee7b7'
                      : payload.quality_assessment.support_level === 'MODERATE EVIDENCE SUPPORT'
                        ? '#7dd3fc'
                        : '#fda4af',
                }}
              >
                {payload.quality_assessment.support_level as EvidenceSupportLevel}
              </span>
            )}
            {payload.is_illustrative_only && (
              <span
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '4px',
                  borderRadius: '5px',
                  border: '1px solid rgba(245, 158, 11, 0.45)',
                  background: 'rgba(245, 158, 11, 0.16)',
                  padding: '2px 7px',
                  fontSize: '10px',
                  fontWeight: 700,
                  color: '#fcd34d',
                }}
              >
                <AlertTriangle size={11} />
                ILLUSTRATIVE SIMULATION
              </span>
            )}
          </div>
          <div style={{ marginTop: '4px', fontSize: '12px', color: '#cbd5e1' }}>
            {payload.road_scene.location_label.value || 'Location Unknown'} · Road:{' '}
            <code>{payload.road_scene.road_id.value || 'UNKNOWN'}</code> · Weather:{' '}
            {payload.road_scene.weather.value || 'UNKNOWN'}
          </div>
          {(payload.conflicts?.length ?? 0) > 0 && (
            <div style={{ marginTop: '4px', fontSize: '11px', color: '#fda4af', fontWeight: 600 }}>
              Conflict Detected: {payload.conflicts![0]}
            </div>
          )}
        </div>

        <div style={{ pointerEvents: 'auto', display: 'flex', alignItems: 'center', gap: '8px' }}>
          {introActive && (
            <button
              type="button"
              onClick={onSkipIntro}
              style={{
                borderRadius: '10px',
                border: '1px solid rgba(251, 191, 36, 0.55)',
                background: 'rgba(245, 158, 11, 0.18)',
                padding: '8px 12px',
                fontSize: '12px',
                fontWeight: 700,
                color: '#fde68a',
              }}
            >
              Skip Intro Camera
            </button>
          )}
          <button
            type="button"
            onClick={onStartPresentation}
            style={{
              borderRadius: '10px',
              border: '1px solid rgba(56, 189, 248, 0.45)',
              background: 'rgba(11, 18, 33, 0.92)',
              padding: '8px 12px',
              fontSize: '12px',
              fontWeight: 600,
              color: '#7dd3fc',
            }}
          >
            Demo Guide
          </button>
          <button
            type="button"
            onClick={onOpenNewCaseModal}
            style={{
              borderRadius: '10px',
              border: '1px solid rgba(148, 163, 184, 0.3)',
              background: 'rgba(11, 18, 33, 0.9)',
              padding: '8px 12px',
              fontSize: '12px',
              fontWeight: 600,
              color: '#e2e8f0',
            }}
          >
            Switch / Upload Case
          </button>
          <button
            type="button"
            disabled={exporting}
            onClick={() => void handleExportPdf()}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              borderRadius: '10px',
              border: 'none',
              background: exporting ? '#334155' : '#10b981',
              padding: '8px 14px',
              fontSize: '12px',
              fontWeight: 700,
              color: '#022c22',
            }}
          >
            {exporting ? <Loader2 size={14} /> : <FileDown size={14} />}
            {exporting ? 'Capturing 3D Views...' : 'Export PDF Report'}
          </button>
          <button
            type="button"
            onClick={onExitReconstruction}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '5px',
              borderRadius: '10px',
              border: '1px solid rgba(148, 163, 184, 0.3)',
              background: 'rgba(11, 18, 33, 0.9)',
              padding: '8px 12px',
              fontSize: '12px',
              fontWeight: 600,
              color: '#cbd5e1',
            }}
          >
            <X size={14} />
            Exit
          </button>
        </div>
      </div>

      {(exportResult || exportError) && (
        <div
          style={{
            pointerEvents: 'auto',
            margin: '8px auto 0',
            display: 'flex',
            alignItems: 'center',
            gap: '12px',
            borderRadius: '10px',
            border: '1px solid rgba(148, 163, 184, 0.3)',
            background: 'rgba(11, 18, 33, 0.95)',
            padding: '8px 14px',
            fontSize: '12px',
          }}
        >
          {exportResult ? (
            <>
              <span style={{ color: '#6ee7b7' }}>
                PDF Verified ({exportResult.shots} 3D WebGL view(s) embedded)
              </span>
              <a
                href={exportResult.url}
                target="_blank"
                rel="noreferrer"
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '5px',
                  borderRadius: '6px',
                  background: 'rgba(16, 185, 129, 0.2)',
                  padding: '4px 10px',
                  fontWeight: 600,
                  color: '#6ee7b7',
                  textDecoration: 'none',
                }}
              >
                <Download size={12} />
                Download PDF
              </a>
            </>
          ) : (
            <span style={{ color: '#fda4af' }}>{exportError}</span>
          )}
          <button
            type="button"
            onClick={() => {
              setExportResult(null);
              setExportError(null);
            }}
            style={{ background: 'transparent', border: 'none', color: '#94a3b8' }}
          >
            <X size={13} />
          </button>
        </div>
      )}

      {/* Middle Row: Evidence Photo vs 3D Comparison (left) + Collapsible Inspector (right) */}
      <div style={{ margin: 'auto 0', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px' }}>
        {selectedObservation ? (
          <div
            style={{
              pointerEvents: 'auto',
              width: '285px',
              borderRadius: '14px',
              border: '1px solid rgba(56, 189, 248, 0.45)',
              background: 'rgba(11, 18, 33, 0.94)',
              padding: '12px',
              boxShadow: '0 20px 50px rgba(0, 0, 0, 0.6)',
              backdropFilter: 'blur(10px)',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
              <span style={{ fontSize: '11px', fontWeight: 700, color: '#7dd3fc' }}>
                Evidence Photo vs 3D View
              </span>
              <ProvenancePill tag={selectedObservation.provenance} />
            </div>
            {resolveBackendUrl(selectedObservation.evidence_url) ? (
              <img
                src={resolveBackendUrl(selectedObservation.evidence_url) ?? ''}
                alt={selectedObservation.damage_zone}
                style={{
                  width: '100%',
                  height: '150px',
                  objectFit: 'cover',
                  borderRadius: '8px',
                  border: '1px solid rgba(148, 163, 184, 0.25)',
                }}
              />
            ) : (
              <div
                style={{
                  height: '90px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  borderRadius: '8px',
                  background: '#050a14',
                  fontSize: '11px',
                  color: '#64748b',
                }}
              >
                Source photo preview unavailable
              </div>
            )}
            <div style={{ marginTop: '8px', fontSize: '12px', fontWeight: 700, color: '#fcd34d' }}>
              {selectedObservation.damage_zone} ({selectedObservation.severity})
            </div>
            <div style={{ marginTop: '3px', fontSize: '11px', color: '#cbd5e1', lineHeight: 1.4 }}>
              {selectedObservation.description}
            </div>
            <div style={{ marginTop: '5px', fontSize: '10px', color: '#94a3b8', display: 'flex', flexDirection: 'column', gap: '2px' }}>
              <span>
                View: <code>{selectedObservation.vehicle_view || 'unknown'}</code> · Quality:{' '}
                <code>{selectedObservation.image_quality || 'CLEAR'}</code>
              </span>
              {selectedObservation.damaged_components && selectedObservation.damaged_components.length > 0 && (
                <span>Components: {selectedObservation.damaged_components.join(', ')}</span>
              )}
              {selectedObservation.evidence_limitations && selectedObservation.evidence_limitations.length > 0 && (
                <span style={{ color: '#fcd34d' }}>
                  Uncertainty: {selectedObservation.evidence_limitations[0]}
                </span>
              )}
            </div>
            <div style={{ marginTop: '6px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span style={{ fontSize: '10px', color: '#94a3b8' }}>
                ID: {selectedObservation.image_id}
              </span>
              <button
                type="button"
                onClick={() => {
                  onSelectObservation(null);
                  onSelectCameraView('aerial');
                }}
                style={{
                  borderRadius: '6px',
                  border: '1px solid rgba(148, 163, 184, 0.35)',
                  background: '#1e293b',
                  padding: '4px 9px',
                  fontSize: '11px',
                  fontWeight: 600,
                  color: '#e2e8f0',
                }}
              >
                Return to Scene
              </button>
            </div>
          </div>
        ) : (
          <div />
        )}

        <div style={{ pointerEvents: 'auto', display: 'flex', flexDirection: 'column', alignItems: 'flex-end' }}>
          <button
            type="button"
            onClick={() => setSidebarOpen((o) => !o)}
            style={{
              marginBottom: '6px',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              borderRadius: '8px',
              border: '1px solid rgba(148, 163, 184, 0.3)',
              background: 'rgba(11, 18, 33, 0.9)',
              padding: '5px 10px',
              fontSize: '11px',
              fontWeight: 600,
              color: '#e2e8f0',
            }}
          >
            <SlidersHorizontal size={12} />
            Forensic Inspector
            {sidebarOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
          </button>

          {sidebarOpen && (
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                maxHeight: '55vh',
                width: '325px',
                overflow: 'hidden',
                borderRadius: '14px',
                border: '1px solid rgba(148, 163, 184, 0.28)',
                background: 'rgba(11, 18, 33, 0.92)',
                boxShadow: '0 20px 50px rgba(0, 0, 0, 0.55)',
                backdropFilter: 'blur(10px)',
              }}
            >
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(3, 1fr)',
                  borderBottom: '1px solid rgba(148, 163, 184, 0.18)',
                  fontSize: '11px',
                  fontWeight: 600,
                }}
              >
                {[
                  { id: 'damage', label: 'Damage' },
                  { id: 'vehicles', label: 'Vehicles' },
                  { id: 'collision', label: 'Provenance' },
                ].map((t) => {
                  const act = activePanel === t.id;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setActivePanel(t.id as 'damage' | 'vehicles' | 'collision')}
                      style={{
                        border: 'none',
                        borderBottom: act ? '2px solid #38bdf8' : '2px solid transparent',
                        background: act ? 'rgba(30, 41, 59, 0.65)' : 'transparent',
                        padding: '8px',
                        color: act ? '#7dd3fc' : '#94a3b8',
                      }}
                    >
                      {t.label}
                    </button>
                  );
                })}
              </div>

              <div
                style={{
                  flex: 1,
                  overflowY: 'auto',
                  padding: '12px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '10px',
                  fontSize: '12px',
                }}
              >
                {activePanel === 'damage' &&
                  [specA, specB].map((v) => (
                    <div
                      key={v.vehicle_id}
                      style={{
                        borderRadius: '10px',
                        background: 'rgba(15, 23, 42, 0.75)',
                        padding: '10px',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '6px',
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <strong style={{ fontSize: '12px' }}>{v.display_name}</strong>
                        <span style={{ fontSize: '10px', color: '#94a3b8' }}>{v.party}</span>
                      </div>
                      {v.damage_observations.length === 0 ? (
                        <div style={{ fontSize: '11px', fontStyle: 'italic', color: '#94a3b8' }}>
                          No confirmed AI damage observations attached.
                        </div>
                      ) : (
                        v.damage_observations.map((obs) => {
                          const thumbUrl = resolveBackendUrl(obs.evidence_url);
                          const isSel = selectedObservation?.image_id === obs.image_id;
                          return (
                            <button
                              key={`${obs.image_id}-${obs.damage_zone}`}
                              type="button"
                              onClick={() => onSelectObservation(obs)}
                              style={{
                                display: 'flex',
                                alignItems: 'flex-start',
                                gap: '8px',
                                width: '100%',
                                textAlign: 'left',
                                borderRadius: '8px',
                                border: isSel
                                  ? '1px solid #38bdf8'
                                  : '1px solid rgba(148, 163, 184, 0.16)',
                                background: isSel
                                  ? 'rgba(14, 165, 233, 0.15)'
                                  : 'rgba(2, 6, 23, 0.6)',
                                padding: '8px',
                              }}
                            >
                              {thumbUrl && (
                                <img
                                  src={thumbUrl}
                                  alt={obs.damage_zone}
                                  style={{
                                    width: '44px',
                                    height: '44px',
                                    borderRadius: '6px',
                                    objectFit: 'cover',
                                    flexShrink: 0,
                                  }}
                                />
                              )}
                              <div style={{ minWidth: 0, flex: 1 }}>
                                <div style={{ display: 'flex', justifyContent: 'space-between', gap: '4px', alignItems: 'center' }}>
                                  <span style={{ fontWeight: 700, color: '#fcd34d', fontSize: '11px' }}>
                                    {obs.damage_zone} ({obs.severity})
                                  </span>
                                  <ProvenancePill tag={obs.provenance} />
                                </div>
                                <div style={{ marginTop: '3px', fontSize: '11px', color: '#cbd5e1' }}>
                                  {obs.description}
                                </div>
                                <div style={{ marginTop: '3px', fontSize: '10px', color: '#64748b' }}>
                                  Conf:{' '}
                                  {obs.confidence !== null
                                    ? `${Math.round(obs.confidence * 100)}%`
                                    : 'N/A'}{' '}
                                  · FIR: {obs.fir_match_status || 'UNCHECKED'}
                                </div>
                              </div>
                            </button>
                          );
                        })
                      )}
                    </div>
                  ))}

                {activePanel === 'vehicles' && (
                  <>
                    {[specA, specB].map((v) => {
                      const speedRange = v.speed_pre_braking_kmh.value;
                      return (
                        <div
                          key={v.vehicle_id}
                          style={{
                            borderRadius: '10px',
                            border: '1px solid rgba(148, 163, 184, 0.16)',
                            background: 'rgba(15, 23, 42, 0.75)',
                            padding: '10px',
                            display: 'flex',
                            flexDirection: 'column',
                            gap: '5px',
                            fontSize: '11px',
                          }}
                        >
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                            <strong style={{ fontSize: '12px' }}>{v.display_name}</strong>
                            <ProvenancePill tag={v.travel_direction.provenance} />
                          </div>
                          <div style={{ color: '#94a3b8' }}>
                            {v.travel_direction.value || 'UNKNOWN'} · Anchor:{' '}
                            <code>{v.motion_anchor.road_id}</code> (lane {v.motion_anchor.lane_index})
                          </div>
                          <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                            <span>Claimed Speed:</span>
                            <span style={{ display: 'flex', gap: '4px', alignItems: 'center' }}>
                              {v.speed_claimed_kmh.value !== null
                                ? `${v.speed_claimed_kmh.value} km/h`
                                : 'UNKNOWN'}
                              <ProvenancePill tag={v.speed_claimed_kmh.provenance} />
                            </span>
                          </div>
                          <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                            <span>Skid-Calc Speed:</span>
                            <span style={{ display: 'flex', gap: '4px', alignItems: 'center' }}>
                              {speedRange ? `${speedRange.low}-${speedRange.high} km/h` : 'UNKNOWN'}
                              <ProvenancePill tag={v.speed_pre_braking_kmh.provenance} />
                            </span>
                          </div>
                        </div>
                      );
                    })}

                    <div
                      style={{
                        borderRadius: '10px',
                        border: '1px solid rgba(148, 163, 184, 0.16)',
                        background: 'rgba(15, 23, 42, 0.75)',
                        padding: '10px',
                        display: 'grid',
                        gridTemplateColumns: '1fr 1fr',
                        gap: '6px',
                        fontSize: '11px',
                      }}
                    >
                      <ToggleBtn active={showVehicleA} label="Fortuner / Veh A" onClick={onToggleVehicleA} />
                      <ToggleBtn active={showVehicleB} label="Mercedes / Veh B" onClick={onToggleVehicleB} />
                      <ToggleBtn active={showPaths} label="Paths" onClick={onTogglePaths} />
                      <ToggleBtn active={showMarkers} label="Skid & POI" onClick={onToggleMarkers} />
                      <ToggleBtn active={showDamageOverlays} label="Damage Zones" onClick={onToggleDamageOverlays} />
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          borderRadius: '6px',
                          background: '#050a14',
                          fontSize: '10px',
                          color: '#94a3b8',
                        }}
                      >
                        OBB Gap: {minClearanceM.toFixed(2)} m
                      </div>
                    </div>
                  </>
                )}

                {activePanel === 'collision' && (
                  <>
                    {(payload.scenario_candidates?.length ?? 0) > 0 && (
                      <div
                        style={{
                          borderRadius: '10px',
                          border: '1px solid rgba(56, 189, 248, 0.25)',
                          background: 'rgba(15, 23, 42, 0.8)',
                          padding: '10px',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: '6px',
                        }}
                      >
                        <div style={{ fontSize: '11px', fontWeight: 700, color: '#7dd3fc' }}>
                          Plausible Scenarios ({payload.scenario_candidates!.length})
                        </div>
                        {payload.scenario_candidates!.map((cand) => {
                          const activeCand =
                            (payload.selected_scenario_id ?? 'SCENARIO_A') === cand.scenario_id;
                          return (
                            <button
                              key={cand.scenario_id}
                              type="button"
                              onClick={() => onSelectScenarioCandidate(cand.scenario_id)}
                              style={{
                                textAlign: 'left',
                                borderRadius: '8px',
                                border: activeCand
                                  ? '1px solid #38bdf8'
                                  : '1px solid rgba(148, 163, 184, 0.2)',
                                background: activeCand
                                  ? 'rgba(14, 165, 233, 0.16)'
                                  : 'rgba(2, 6, 23, 0.55)',
                                padding: '7px 8px',
                                color: '#f8fafc',
                                cursor: 'pointer',
                              }}
                            >
                              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '11px', fontWeight: 700 }}>
                                <span>{cand.scenario_id}: {cand.scenario_type.replace(/_/g, ' ')}</span>
                                <span style={{ color: activeCand ? '#7dd3fc' : '#94a3b8', fontSize: '10px' }}>
                                  {cand.support_level}
                                </span>
                              </div>
                              <div style={{ marginTop: '2px', fontSize: '10px', color: '#cbd5e1' }}>
                                {cand.title}
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    )}

                    <div
                      style={{
                        borderRadius: '10px',
                        border: '1px solid rgba(148, 163, 184, 0.16)',
                        background: 'rgba(15, 23, 42, 0.75)',
                        padding: '10px',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '6px',
                        fontSize: '11px',
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <span>Impact Type</span>
                        <span style={{ display: 'flex', gap: '4px', alignItems: 'center', fontWeight: 700 }}>
                          {(payload.collision.impact_type.value || 'UNKNOWN').replace(/_/g, ' ')}
                          <ProvenancePill tag={payload.collision.impact_type.provenance} />
                        </span>
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <span>Impact Angle</span>
                        <span style={{ display: 'flex', gap: '4px', alignItems: 'center' }}>
                          {payload.collision.impact_angle_deg.value !== null
                            ? `${payload.collision.impact_angle_deg.value} deg`
                            : 'UNKNOWN'}
                          <ProvenancePill tag={payload.collision.impact_angle_deg.provenance} />
                        </span>
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <span>Skid Measurement</span>
                        <span style={{ display: 'flex', gap: '4px', alignItems: 'center' }}>
                          {payload.collision.skid_length_m.value !== null
                            ? `${payload.collision.skid_length_m.value} m`
                            : 'UNKNOWN'}
                          <ProvenancePill tag={payload.collision.skid_length_m.provenance} />
                        </span>
                      </div>
                    </div>

                    {payload.collision.skid_length_m.value === null && (
                      <form
                        onSubmit={(e) => void handleSubmitSkid(e)}
                        style={{
                          borderRadius: '10px',
                          border: '1px solid rgba(245, 158, 11, 0.35)',
                          background: 'rgba(245, 158, 11, 0.1)',
                          padding: '10px',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: '8px',
                        }}
                      >
                        <div style={{ fontSize: '11px', fontWeight: 600, color: '#fde68a' }}>
                          Supply Missing Skid Measurement (/resume)
                        </div>
                        <div style={{ display: 'flex', gap: '6px' }}>
                          <input
                            type="number"
                            step="0.1"
                            min="0.5"
                            placeholder="Meters"
                            value={skidInput}
                            onChange={(e) => setSkidInput(e.target.value)}
                            style={{
                              width: '84px',
                              borderRadius: '6px',
                              border: '1px solid rgba(148,163,184,0.3)',
                              background: '#050a14',
                              color: '#fff',
                              padding: '4px 8px',
                              fontSize: '11px',
                            }}
                          />
                          <select
                            value={skidOwner}
                            onChange={(e) =>
                              setSkidOwner(e.target.value as 'DRIVER_A' | 'DRIVER_B')
                            }
                            style={{
                              flex: 1,
                              borderRadius: '6px',
                              border: '1px solid rgba(148,163,184,0.3)',
                              background: '#050a14',
                              color: '#fff',
                              padding: '4px 8px',
                              fontSize: '11px',
                            }}
                          >
                            <option value="DRIVER_B">Driver B</option>
                            <option value="DRIVER_A">Driver A</option>
                          </select>
                        </div>
                        <button
                          type="submit"
                          disabled={resumingPhysics}
                          style={{
                            borderRadius: '6px',
                            border: 'none',
                            background: '#fbbf24',
                            color: '#0f172a',
                            padding: '6px',
                            fontSize: '11px',
                            fontWeight: 700,
                          }}
                        >
                          {resumingPhysics ? 'Recalculating...' : 'Run Physics Solver'}
                        </button>
                      </form>
                    )}

                    {payload.assumptions.length > 0 && (
                      <div>
                        <div
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: '4px',
                            fontSize: '11px',
                            fontWeight: 700,
                            color: '#fcd34d',
                          }}
                        >
                          <Info size={12} /> Explicit Assumptions
                        </div>
                        <ul style={{ margin: '4px 0 0', paddingLeft: '16px', fontSize: '11px', color: '#cbd5e1' }}>
                          {payload.assumptions.map((a, idx) => (
                            <li key={idx}>{a}</li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {payload.limitations.length > 0 && (
                      <div>
                        <div style={{ fontSize: '11px', fontWeight: 700, color: '#94a3b8' }}>
                          Limitations &amp; Unknowns
                        </div>
                        <ul style={{ margin: '4px 0 0', paddingLeft: '16px', fontSize: '11px', color: '#94a3b8' }}>
                          {payload.limitations.map((l, idx) => (
                            <li key={idx}>{l}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Bottom Bar: 10 Cameras + 6-Stage Timeline */}
      <div
        style={{
          pointerEvents: 'auto',
          margin: '0 auto',
          display: 'flex',
          flexDirection: 'column',
          gap: '8px',
          width: '100%',
          maxWidth: '1060px',
          borderRadius: '14px',
          border: '1px solid rgba(148, 163, 184, 0.28)',
          background: 'rgba(11, 18, 33, 0.92)',
          padding: '10px 14px',
          boxShadow: '0 20px 50px rgba(0, 0, 0, 0.55)',
          backdropFilter: 'blur(10px)',
        }}
      >
        {/* Camera Selector Strip */}
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            gap: '6px',
            borderBottom: '1px solid rgba(148, 163, 184, 0.16)',
            paddingBottom: '8px',
          }}
        >
          <span
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '4px',
              marginRight: '4px',
              fontSize: '11px',
              fontWeight: 600,
              color: '#94a3b8',
            }}
          >
            <Camera size={13} color="#38bdf8" />
            Cameras:
          </span>
          {RECONSTRUCTION_CAMERA_VIEWS.map((view) => {
            const act = activeView === view.id;
            return (
              <button
                key={view.id}
                type="button"
                onClick={() => onSelectCameraView(view.id)}
                title={view.label}
                style={{
                  borderRadius: '6px',
                  border: 'none',
                  background: act ? '#0ea5e9' : 'rgba(30, 41, 59, 0.85)',
                  color: act ? '#082f49' : '#cbd5e1',
                  padding: '4px 10px',
                  fontSize: '11px',
                  fontWeight: 600,
                }}
              >
                {view.shortLabel}
              </button>
            );
          })}
        </div>

        {/* Playback Controls + Scrubber */}
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '10px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '5px' }}>
            <button
              type="button"
              onClick={onStepBackward}
              style={{
                borderRadius: '6px',
                border: 'none',
                background: '#1e293b',
                padding: '6px',
                color: '#e2e8f0',
              }}
              title="Step Backward"
            >
              <SkipBack size={14} />
            </button>
            <button
              type="button"
              onClick={onTogglePlay}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '5px',
                borderRadius: '6px',
                border: 'none',
                background: '#0ea5e9',
                padding: '6px 12px',
                fontSize: '12px',
                fontWeight: 700,
                color: '#082f49',
              }}
            >
              {isPlaying ? <Pause size={14} /> : <Play size={14} />}
              {isPlaying ? 'Pause' : 'Play'}
            </button>
            <button
              type="button"
              onClick={onStepForward}
              style={{
                borderRadius: '6px',
                border: 'none',
                background: '#1e293b',
                padding: '6px',
                color: '#e2e8f0',
              }}
              title="Step Forward"
            >
              <SkipForward size={14} />
            </button>
            <button
              type="button"
              onClick={onReplay}
              style={{
                borderRadius: '6px',
                border: 'none',
                background: '#1e293b',
                padding: '6px 10px',
                fontSize: '11px',
                fontWeight: 600,
                color: '#e2e8f0',
              }}
            >
              Replay
            </button>
            <button
              type="button"
              onClick={onResetScene}
              style={{
                borderRadius: '6px',
                border: 'none',
                background: '#1e293b',
                padding: '6px',
                color: '#e2e8f0',
              }}
              title="Reset Scene"
            >
              <RotateCcw size={14} />
            </button>
          </div>

          <div style={{ display: 'flex', flex: 1, alignItems: 'center', gap: '10px', minWidth: '200px' }}>
            <span style={{ minWidth: '110px', fontSize: '11px', fontWeight: 600, color: '#7dd3fc' }}>
              {currentPhaseLabel}
            </span>
            <input
              type="range"
              min={0}
              max={durationSeconds}
              step={0.05}
              value={timelineSeconds}
              onChange={(e) => onScrubTimeline(Number(e.target.value))}
              style={{ flex: 1, accentColor: '#38bdf8', cursor: 'pointer' }}
              aria-label="Investigation timeline scrubber"
            />
            <span
              style={{
                minWidth: '72px',
                textAlign: 'right',
                fontFamily: 'monospace',
                fontSize: '11px',
                color: '#94a3b8',
              }}
            >
              {timelineSeconds.toFixed(1)}s / {durationSeconds.toFixed(1)}s
            </span>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
            {[8, 9, 10].map((dur) => {
              const act = durationSeconds === dur;
              return (
                <button
                  key={dur}
                  type="button"
                  onClick={() => onChangeDuration(dur as 8 | 9 | 10)}
                  style={{
                    borderRadius: '6px',
                    border: '1px solid rgba(148, 163, 184, 0.22)',
                    background: act ? '#38bdf8' : '#0f172a',
                    color: act ? '#082f49' : '#94a3b8',
                    padding: '4px 7px',
                    fontFamily: 'monospace',
                    fontSize: '11px',
                    fontWeight: 700,
                  }}
                  title={`Set ${dur}-second cinematic sequence`}
                >
                  {dur}s
                </button>
              );
            })}
            <span style={{ width: '1px', height: '16px', background: 'rgba(148,163,184,0.2)', margin: '0 2px' }} />
            {[0.25, 0.5, 1].map((spd) => {
              const act = playbackSpeed === spd;
              return (
                <button
                  key={spd}
                  type="button"
                  onClick={() => onChangePlaybackSpeed(spd)}
                  style={{
                    borderRadius: '6px',
                    border: 'none',
                    background: act ? '#fbbf24' : '#1e293b',
                    color: act ? '#0f172a' : '#cbd5e1',
                    padding: '4px 8px',
                    fontFamily: 'monospace',
                    fontSize: '11px',
                    fontWeight: 700,
                  }}
                  title={spd < 1 ? `Slow Motion (${spd}x)` : 'Normal Speed'}
                >
                  {spd}x
                </button>
              );
            })}
          </div>
        </div>

        {/* 6-Stage Milestone Strip */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(6, minmax(0, 1fr))',
            gap: '6px',
          }}
        >
          {scaledStages.map((st) => {
            const active = st.phase === currentPhase;
            return (
              <button
                key={st.phase}
                type="button"
                onClick={() => onScrubTimeline((st.t_start_s + st.t_end_s) * 0.5)}
                title={`${st.t_start_s.toFixed(1)}s-${st.t_end_s.toFixed(1)}s: ${st.description}`}
                style={{
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                  borderRadius: '6px',
                  border: active
                    ? '1px solid #38bdf8'
                    : '1px solid rgba(148, 163, 184, 0.16)',
                  background: active ? 'rgba(14, 165, 233, 0.2)' : 'rgba(15, 23, 42, 0.65)',
                  padding: '4px 8px',
                  textAlign: 'left',
                  fontSize: '10px',
                  fontWeight: 600,
                  color: active ? '#bae6fd' : '#94a3b8',
                }}
              >
                {st.stage_number}. {st.label.replace(/^Stage \d+\s*[—-]\s*/, '')} ({st.t_start_s.toFixed(1)}s)
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
};

function ToggleBtn({
  active,
  label,
  onClick,
}: {
  active: boolean;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        gap: '5px',
        borderRadius: '6px',
        border: active
          ? '1px solid rgba(56, 189, 248, 0.45)'
          : '1px solid rgba(148, 163, 184, 0.2)',
        background: active ? 'rgba(14, 165, 233, 0.16)' : '#0f172a',
        padding: '5px 8px',
        fontSize: '11px',
        fontWeight: 600,
        color: active ? '#bae6fd' : '#64748b',
      }}
    >
      {active ? <Eye size={11} /> : <EyeOff size={11} />}
      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
        {label}
      </span>
    </button>
  );
}
