import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  FileText,
  ImagePlus,
  Loader2,
  Play,
  RefreshCw,
  ShieldAlert,
  Upload,
  X,
} from 'lucide-react';
import {
  API_BASE_URL,
  checkBackendHealth,
  createCase,
  getReconstruction,
  listCases,
  listDemoCases,
  pollRunUntilSettled,
  startCaseRun,
  startDemoRun,
  uploadEvidenceFiles,
  type LabeledUploadFile,
} from '../../api/crashIntelClient';
import type {
  CaseDetail,
  DemoCaseInfo,
  ReconstructionPayload,
  VehicleModelChoice,
} from '../../types/reconstruction';

interface CaseUploadModalProps {
  onLoadReconstruction: (payload: ReconstructionPayload) => void;
  onClose: () => void;
}

const ROAD_TYPE_OPTIONS = [
  { value: 'auto', label: 'Auto-detect from evidence / impact type' },
  { value: 'straight_urban', label: 'Straight Urban Road (6-Lane)' },
  { value: 'highway', label: 'NH-16 Highway Corridor (8-Lane)' },
  { value: 'four_way_intersection', label: 'Four-Way Intersection' },
  { value: 't_junction', label: 'T-Junction' },
  { value: 'roundabout', label: '5-Way Roundabout' },
  { value: 'curved_road', label: 'Curved Arterial / S-Curve' },
  { value: 'flyover', label: 'Elevated Flyover Viaduct' },
  { value: 'underpass', label: 'Depressed Underpass' },
  { value: 'hill_road', label: 'Ghat / Sloped Mountain Road' },
  { value: 'parking', label: 'Parking Area / Commercial Bay' },
];

const INPUT_STYLE: React.CSSProperties = {
  width: '100%',
  borderRadius: '8px',
  border: '1px solid rgba(148, 163, 184, 0.28)',
  background: '#050a14',
  color: '#f8fafc',
  padding: '8px 10px',
  fontSize: '12px',
  outline: 'none',
};

const LABEL_STYLE: React.CSSProperties = {
  display: 'block',
  marginBottom: '4px',
  fontSize: '11px',
  fontWeight: 600,
  color: '#cbd5e1',
};

export const CaseUploadModal: React.FC<CaseUploadModalProps> = ({
  onLoadReconstruction,
  onClose,
}) => {
  const [backendStatus, setBackendStatus] = useState<'checking' | 'online' | 'offline'>(
    'checking',
  );
  const [backendError, setBackendError] = useState<string | null>(null);
  const [existingCases, setExistingCases] = useState<CaseDetail[]>([]);
  const [demoCases, setDemoCases] = useState<DemoCaseInfo[]>([]);
  const [activeTab, setActiveTab] = useState<'new' | 'existing' | 'demo'>('new');

  // Form fields (fresh defaults so each uploaded case has independent context)
  const [locationText, setLocationText] = useState('');
  const [accidentType, setAccidentType] = useState('vehicle_collision');
  const [roadType, setRoadType] = useState('auto');
  const [roadCondition, setRoadCondition] = useState('dry');
  const [weather, setWeather] = useState('clear');
  const [occurredAt, setOccurredAt] = useState('');
  const [accidentDescription, setAccidentDescription] = useState('');
  const [vehicleAModel, setVehicleAModel] = useState<VehicleModelChoice>('toyota_fortuner');
  const [vehicleBModel, setVehicleBModel] = useState<VehicleModelChoice>('mercedes_gls_580');
  const [skidLengthText, setSkidLengthText] = useState('');
  const [skidOwner, setSkidOwner] = useState<'VEHICLE_A' | 'VEHICLE_B'>('VEHICLE_B');

  // Uploaded files by slot
  const [vehicleAFiles, setVehicleAFiles] = useState<File[]>([]);
  const [vehicleBFiles, setVehicleBFiles] = useState<File[]>([]);
  const [sceneFiles, setSceneFiles] = useState<File[]>([]);
  const [documentFiles, setDocumentFiles] = useState<File[]>([]);

  // Execution state
  const [submitting, setSubmitting] = useState(false);
  const [pipelineMessage, setPipelineMessage] = useState<string | null>(null);
  const [pipelineStage, setPipelineStage] = useState<string | null>(null);
  const [uploadProgress, setUploadProgress] = useState<number>(0);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const abortControllerRef = React.useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
    };
  }, []);

  const handleCancelOperation = () => {
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    setSubmitting(false);
    setPipelineStage(null);
    setPipelineMessage(null);
    setSubmitError('Operation cancelled. Previous scene was not modified.');
  };

  const refreshBackend = async () => {
    setBackendStatus('checking');
    const health = await checkBackendHealth();
    if (health.online) {
      setBackendStatus('online');
      setBackendError(null);
      try {
        const [casesRes, demosRes] = await Promise.all([listCases(), listDemoCases()]);
        setExistingCases(casesRes);
        setDemoCases(demosRes);
      } catch {
        // Non-fatal metadata fetch issue
      }
    } else {
      setBackendStatus('offline');
      setBackendError(health.error ?? 'Backend offline');
    }
  };

  useEffect(() => {
    void refreshBackend();
  }, []);

  const handleSubmitNewCase = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitError(null);

    if (!locationText.trim()) {
      setSubmitError('Please enter an accident location.');
      return;
    }
    const totalImages = vehicleAFiles.length + vehicleBFiles.length + sceneFiles.length;
    if (totalImages === 0 && documentFiles.length === 0 && !accidentDescription.trim()) {
      setSubmitError('Upload at least one vehicle photo, FIR document, or accident description.');
      return;
    }

    const parsedSkid = skidLengthText.trim() ? Number(skidLengthText.trim()) : null;
    if (parsedSkid !== null && (!Number.isFinite(parsedSkid) || parsedSkid <= 0)) {
      setSubmitError('Measured skid length must be a positive number in meters.');
      return;
    }

    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;

    setSubmitting(true);
    setPipelineStage('CREATED');
    setPipelineMessage('Creating isolated case record in SQLite...');
    setUploadProgress(0);

    try {
      const created = await createCase({
        accident_type: accidentType,
        location_text: locationText.trim(),
        road_condition: roadCondition,
        accident_description: accidentDescription.trim() || null,
        occurred_at: occurredAt.trim() || null,
        road_type: roadType && roadType !== 'auto' ? roadType : null,
        weather: weather || null,
        vehicle_a_model: vehicleAModel,
        vehicle_b_model: vehicleBModel,
        skid_length_m: parsedSkid,
        skid_owner: parsedSkid !== null ? skidOwner : null,
      });

      if (controller.signal.aborted) return;

      const queue: LabeledUploadFile[] = [
        ...vehicleAFiles.map((file) => ({ file, label: 'vehicle_a' as const })),
        ...vehicleBFiles.map((file) => ({ file, label: 'vehicle_b' as const })),
        ...sceneFiles.map((file) => ({ file, label: 'scene' as const })),
        ...documentFiles.map((file) => ({ file, label: 'document' as const })),
      ];

      if (queue.length > 0) {
        setPipelineStage('UPLOADING');
        setPipelineMessage(`Uploading ${queue.length} evidence file(s) with SHA-256 verification...`);
        await uploadEvidenceFiles(created.id, queue, setUploadProgress);
        if (controller.signal.aborted) return;
        setPipelineStage('EVIDENCE_READY');
      }

      setPipelineStage('ANALYZING');
      setPipelineMessage('Analyzing photographs with Gemini Vision & reasoning engine...');
      await startCaseRun(created.id);

      const settled = await pollRunUntilSettled(
        String(created.id),
        (state) => {
          setPipelineStage(state.pipeline_stage || state.status);
          setPipelineMessage(
            state.current_step
              ? `Investigating evidence: ${state.current_step}`
              : `Pipeline stage: ${state.pipeline_stage || state.status}`,
          );
        },
        90000,
        controller.signal,
      );

      if (controller.signal.aborted) return;
      if (settled.status === 'FAILED') {
        throw new Error(settled.errors?.join('; ') || 'Investigation run failed on backend.');
      }

      setPipelineStage('RECONSTRUCTION_READY');
      setPipelineMessage('Preparing vehicle assets & 10s 3D reconstruction...');
      const payload = await getReconstruction(String(created.id), 10);
      if (controller.signal.aborted) return;
      onLoadReconstruction(payload);
    } catch (err) {
      if (controller.signal.aborted) return;
      setPipelineStage('FAILED');
      setSubmitError(err instanceof Error ? err.message : 'Failed to process case.');
    } finally {
      if (!controller.signal.aborted) {
        setSubmitting(false);
      }
    }
  };

  const handleOpenExistingCase = async (caseId: string | number, isDemo = false) => {
    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;

    setSubmitError(null);
    setSubmitting(true);
    setPipelineStage('ANALYZING');
    setPipelineMessage(`Preparing reconstruction for ${caseId}...`);
    try {
      let payload: ReconstructionPayload;
      try {
        payload = await getReconstruction(String(caseId), 10);
      } catch {
        if (controller.signal.aborted) return;
        setPipelineMessage(`Starting investigation workflow for ${caseId}...`);
        if (isDemo) {
          await startDemoRun(String(caseId));
        } else {
          await startCaseRun(caseId);
        }
        const settled = await pollRunUntilSettled(
          String(caseId),
          (st) => {
            setPipelineStage(st.pipeline_stage || st.status);
          },
          90000,
          controller.signal,
        );
        if (controller.signal.aborted) return;
        if (settled.status === 'FAILED') {
          throw new Error(settled.errors?.join('; ') || 'Investigation run failed.');
        }
        payload = await getReconstruction(String(caseId), 10);
      }
      if (controller.signal.aborted) return;
      onLoadReconstruction(payload);
    } catch (err) {
      if (controller.signal.aborted) return;
      setPipelineStage('FAILED');
      setSubmitError(err instanceof Error ? err.message : 'Failed to load case reconstruction.');
    } finally {
      if (!controller.signal.aborted) {
        setSubmitting(false);
      }
    }
  };

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 60,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: 'rgba(2, 6, 23, 0.78)',
        padding: '16px',
        backdropFilter: 'blur(8px)',
      }}
      role="dialog"
      aria-modal="true"
      aria-label="Accident Investigation Intake"
    >
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          maxHeight: '92vh',
          width: '100%',
          maxWidth: '920px',
          overflow: 'hidden',
          borderRadius: '16px',
          border: '1px solid rgba(148, 163, 184, 0.28)',
          background: '#0b1221',
          color: '#f8fafc',
          boxShadow: '0 24px 64px rgba(0, 0, 0, 0.65)',
        }}
      >
        {/* Header */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            borderBottom: '1px solid rgba(148, 163, 184, 0.18)',
            padding: '16px 24px',
          }}
        >
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
              <span
                style={{
                  borderRadius: '6px',
                  background: 'rgba(14, 165, 233, 0.2)',
                  padding: '2px 8px',
                  fontSize: '11px',
                  fontWeight: 700,
                  letterSpacing: '0.06em',
                  color: '#7dd3fc',
                }}
              >
                CRUSHINTEL AI
              </span>
              <h2 style={{ margin: 0, fontSize: '17px', fontWeight: 700, color: '#ffffff' }}>
                Accident Evidence Upload &amp; 3D Reconstruction
              </h2>
            </div>
            <p style={{ margin: '4px 0 0', fontSize: '11px', color: '#94a3b8' }}>
              Backend API: <code style={{ color: '#cbd5e1' }}>{API_BASE_URL}</code>
            </p>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <button
              type="button"
              onClick={() => void refreshBackend()}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                borderRadius: '999px',
                border:
                  backendStatus === 'online'
                    ? '1px solid rgba(16, 185, 129, 0.45)'
                    : backendStatus === 'checking'
                      ? '1px solid rgba(148, 163, 184, 0.4)'
                      : '1px solid rgba(244, 63, 94, 0.5)',
                background:
                  backendStatus === 'online'
                    ? 'rgba(16, 185, 129, 0.15)'
                    : backendStatus === 'checking'
                      ? 'rgba(30, 41, 59, 0.8)'
                      : 'rgba(244, 63, 94, 0.15)',
                color:
                  backendStatus === 'online'
                    ? '#6ee7b7'
                    : backendStatus === 'checking'
                      ? '#cbd5e1'
                      : '#fda4af',
                padding: '5px 12px',
                fontSize: '11px',
                fontWeight: 600,
              }}
              title={backendError ?? 'Click to re-check backend connection'}
            >
              {backendStatus === 'online' ? (
                <CheckCircle2 size={13} />
              ) : backendStatus === 'checking' ? (
                <Loader2 size={13} />
              ) : (
                <AlertCircle size={13} />
              )}
              {backendStatus === 'online'
                ? 'Backend Online'
                : backendStatus === 'checking'
                  ? 'Checking...'
                  : 'Backend Offline'}
              <RefreshCw size={11} />
            </button>
            <button
              type="button"
              onClick={onClose}
              style={{
                borderRadius: '8px',
                border: '1px solid rgba(148, 163, 184, 0.2)',
                background: 'rgba(30, 41, 59, 0.6)',
                padding: '6px',
                color: '#cbd5e1',
              }}
              aria-label="Close intake modal"
            >
              <X size={16} />
            </button>
          </div>
        </div>

        {/* Mode Tabs */}
        <div
          style={{
            display: 'flex',
            borderBottom: '1px solid rgba(148, 163, 184, 0.18)',
            background: 'rgba(15, 23, 42, 0.7)',
            padding: '0 24px',
          }}
        >
          {[
            { id: 'new', label: 'New Uploaded Case' },
            { id: 'existing', label: `Saved Uploaded Cases (${existingCases.length})` },
            { id: 'demo', label: `Benchmark Demo Cases (${demoCases.length})` },
          ].map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id as 'new' | 'existing' | 'demo')}
                style={{
                  border: 'none',
                  borderBottom: active ? '2px solid #38bdf8' : '2px solid transparent',
                  background: 'transparent',
                  padding: '10px 16px',
                  fontSize: '12px',
                  fontWeight: 600,
                  color: active ? '#7dd3fc' : '#94a3b8',
                }}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        {/* Body */}
        <div style={{ flex: 1, overflowY: 'auto', padding: '20px 24px' }}>
          {backendStatus === 'offline' && (
            <div
              style={{
                marginBottom: '14px',
                display: 'flex',
                alignItems: 'flex-start',
                gap: '10px',
                borderRadius: '10px',
                border: '1px solid rgba(245, 158, 11, 0.45)',
                background: 'rgba(245, 158, 11, 0.12)',
                padding: '12px',
                fontSize: '12px',
                color: '#fde68a',
              }}
            >
              <ShieldAlert size={16} style={{ flexShrink: 0, marginTop: '2px' }} />
              <div>
                <strong>Backend server unreachable ({backendError})</strong>
                <div style={{ marginTop: '3px', opacity: 0.85 }}>
                  Start FastAPI via <code>uvicorn app.main:app --port 8000</code> inside the
                  backend directory, then click &ldquo;Backend Offline&rdquo; to retry.
                </div>
              </div>
            </div>
          )}

          {submitError && (
            <div
              style={{
                marginBottom: '14px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '12px',
                borderRadius: '10px',
                border: '1px solid rgba(244, 63, 94, 0.5)',
                background: 'rgba(244, 63, 94, 0.14)',
                padding: '12px',
                fontSize: '12px',
                color: '#fecdd3',
              }}
            >
              <span>{submitError}</span>
              <button
                type="button"
                onClick={() => setSubmitError(null)}
                style={{
                  background: 'transparent',
                  border: 'none',
                  color: '#fda4af',
                  fontWeight: 600,
                }}
              >
                Dismiss
              </button>
            </div>
          )}

          {submitting && (
            <div
              style={{
                marginBottom: '14px',
                borderRadius: '10px',
                border: '1px solid rgba(56, 189, 248, 0.4)',
                background: 'rgba(14, 165, 233, 0.12)',
                padding: '12px 14px',
                fontSize: '12px',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
                <span style={{ fontWeight: 600, color: '#bae6fd' }}>{pipelineMessage}</span>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  {pipelineStage && (
                    <span
                      style={{
                        borderRadius: '6px',
                        background: 'rgba(56, 189, 248, 0.2)',
                        padding: '2px 8px',
                        fontFamily: 'monospace',
                        fontSize: '11px',
                        color: '#7dd3fc',
                      }}
                    >
                      {pipelineStage}
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={handleCancelOperation}
                    style={{
                      borderRadius: '6px',
                      border: '1px solid rgba(244, 63, 94, 0.5)',
                      background: 'rgba(244, 63, 94, 0.16)',
                      color: '#fda4af',
                      padding: '2px 8px',
                      fontSize: '11px',
                      fontWeight: 600,
                      cursor: 'pointer',
                    }}
                  >
                    Cancel
                  </button>
                </div>
              </div>
              {uploadProgress > 0 && uploadProgress < 100 && (
                <div
                  style={{
                    marginTop: '8px',
                    height: '6px',
                    width: '100%',
                    borderRadius: '999px',
                    background: '#1e293b',
                    overflow: 'hidden',
                  }}
                >
                  <div
                    style={{
                      height: '100%',
                      width: `${uploadProgress}%`,
                      background: '#38bdf8',
                    }}
                  />
                </div>
              )}
            </div>
          )}

          {activeTab === 'new' && (
            <form onSubmit={handleSubmitNewCase} style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
              {/* Evidence Photo & Document Slots */}
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))',
                  gap: '12px',
                }}
              >
                <FileDropSlot
                  title="Vehicle A Damage Photos"
                  subtitle="Assigned as Vehicle A (default: Toyota Fortuner Legender)"
                  accept="image/jpeg,image/png"
                  multiple
                  icon={<ImagePlus size={16} color="#38bdf8" />}
                  files={vehicleAFiles}
                  onFilesChange={setVehicleAFiles}
                />
                <FileDropSlot
                  title="Vehicle B Damage Photos"
                  subtitle="Assigned as Vehicle B (default: Mercedes-Benz GLS 580)"
                  accept="image/jpeg,image/png"
                  multiple
                  icon={<ImagePlus size={16} color="#f59e0b" />}
                  files={vehicleBFiles}
                  onFilesChange={setVehicleBFiles}
                />
                <FileDropSlot
                  title="Road / Scene Photographs (Optional)"
                  subtitle="Intersection layout, skid marks, or wide scene photos"
                  accept="image/jpeg,image/png"
                  multiple
                  icon={<Upload size={16} color="#34d399" />}
                  files={sceneFiles}
                  onFilesChange={setSceneFiles}
                />
                <FileDropSlot
                  title="FIR / Police Report PDF or TXT (Optional)"
                  subtitle="Extracts driver speed claims & damaged zones with quotes"
                  accept=".pdf,.txt,application/pdf,text/plain"
                  multiple
                  icon={<FileText size={16} color="#a78bfa" />}
                  files={documentFiles}
                  onFilesChange={setDocumentFiles}
                />
              </div>

              {/* Case Details Grid */}
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
                  gap: '12px',
                  borderRadius: '12px',
                  border: '1px solid rgba(148, 163, 184, 0.18)',
                  background: 'rgba(15, 23, 42, 0.55)',
                  padding: '14px',
                }}
              >
                <div style={{ gridColumn: 'span 2' }}>
                  <label style={LABEL_STYLE}>Accident Location *</label>
                  <input
                    type="text"
                    value={locationText}
                    onChange={(e) => setLocationText(e.target.value)}
                    placeholder="e.g., NH-16 Main Corridor / Banjara Hills 4-Way"
                    style={INPUT_STYLE}
                    required
                  />
                </div>
                <div>
                  <label style={LABEL_STYLE}>Date &amp; Time (Optional)</label>
                  <input
                    type="text"
                    value={occurredAt}
                    onChange={(e) => setOccurredAt(e.target.value)}
                    placeholder="2026-10-12 08:45"
                    style={INPUT_STYLE}
                  />
                </div>

                <div>
                  <label style={LABEL_STYLE}>City Road Configuration</label>
                  <select
                    value={roadType}
                    onChange={(e) => setRoadType(e.target.value)}
                    style={INPUT_STYLE}
                  >
                    {ROAD_TYPE_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label style={LABEL_STYLE}>Road Surface Condition</label>
                  <select
                    value={roadCondition}
                    onChange={(e) => setRoadCondition(e.target.value)}
                    style={INPUT_STYLE}
                  >
                    <option value="dry">Dry Asphalt (mu 0.50 - 0.80)</option>
                    <option value="wet">Wet Asphalt (mu 0.35 - 0.60)</option>
                    <option value="heavy_rain">Heavy Rain (mu 0.28 - 0.50)</option>
                    <option value="gravel">Loose Gravel (mu 0.35 - 0.55)</option>
                  </select>
                </div>

                <div>
                  <label style={LABEL_STYLE}>Weather / Visibility</label>
                  <select
                    value={weather}
                    onChange={(e) => setWeather(e.target.value)}
                    style={INPUT_STYLE}
                  >
                    <option value="clear">Clear Daylight</option>
                    <option value="rain">Rain / Wet</option>
                    <option value="heavy_rain">Heavy Rain</option>
                    <option value="fog">Morning Fog / Mist</option>
                    <option value="night">Nighttime</option>
                  </select>
                </div>

                <div>
                  <label style={LABEL_STYLE}>Vehicle A Model</label>
                  <select
                    value={vehicleAModel}
                    onChange={(e) => setVehicleAModel(e.target.value as VehicleModelChoice)}
                    style={INPUT_STYLE}
                  >
                    <option value="toyota_fortuner">Toyota Fortuner Legender</option>
                    <option value="mercedes_gls_580">Mercedes-Benz GLS 580</option>
                  </select>
                </div>

                <div>
                  <label style={LABEL_STYLE}>Vehicle B Model</label>
                  <select
                    value={vehicleBModel}
                    onChange={(e) => setVehicleBModel(e.target.value as VehicleModelChoice)}
                    style={INPUT_STYLE}
                  >
                    <option value="mercedes_gls_580">Mercedes-Benz GLS 580</option>
                    <option value="toyota_fortuner">Toyota Fortuner Legender</option>
                  </select>
                </div>

                <div>
                  <label style={LABEL_STYLE}>Accident Category</label>
                  <select
                    value={accidentType}
                    onChange={(e) => setAccidentType(e.target.value)}
                    style={INPUT_STYLE}
                  >
                    <option value="vehicle_collision">Auto-Detect from Photos &amp; Description</option>
                    <option value="rear_end">Rear-End Collision</option>
                    <option value="head_on">Head-On / Frontal Collision</option>
                    <option value="intersection_collision">Intersection / T-Bone Collision</option>
                    <option value="side_impact">Front-to-Side / Side Impact</option>
                    <option value="sideswipe">Sideswipe Collision</option>
                    <option value="lane_change">Lane-Change Encroachment</option>
                    <option value="angled_collision">Angled / Oblique Collision</option>
                    <option value="stationary_impact">Stationary / Parked Vehicle Impact</option>
                    <option value="roadside_displacement">Collision + Roadside Displacement</option>
                  </select>
                </div>

                <div>
                  <label style={LABEL_STYLE}>Measured Skid Length (m, optional)</label>
                  <input
                    type="number"
                    step="0.1"
                    min="0.1"
                    value={skidLengthText}
                    onChange={(e) => setSkidLengthText(e.target.value)}
                    placeholder="Leave blank if UNKNOWN"
                    style={INPUT_STYLE}
                  />
                </div>

                <div>
                  <label style={LABEL_STYLE}>Skid Mark Owner (if measured)</label>
                  <select
                    value={skidOwner}
                    onChange={(e) => setSkidOwner(e.target.value as 'VEHICLE_A' | 'VEHICLE_B')}
                    style={INPUT_STYLE}
                  >
                    <option value="VEHICLE_B">Vehicle B</option>
                    <option value="VEHICLE_A">Vehicle A</option>
                  </select>
                </div>

                <div style={{ gridColumn: '1 / -1' }}>
                  <label style={LABEL_STYLE}>Accident Description / Officer Notes</label>
                  <textarea
                    rows={2}
                    value={accidentDescription}
                    onChange={(e) => setAccidentDescription(e.target.value)}
                    placeholder="Describe observed impact directions, traffic signal state, or statements..."
                    style={INPUT_STYLE}
                  />
                </div>
              </div>

              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '12px',
                  flexWrap: 'wrap',
                }}
              >
                <span style={{ fontSize: '11px', color: '#94a3b8' }}>
                  Unknown physics measurements remain explicitly labeled{' '}
                  <code style={{ color: '#fbbf24' }}>UNKNOWN</code> and are never fabricated.
                </span>
                <button
                  type="submit"
                  disabled={submitting || backendStatus === 'offline'}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '8px',
                    borderRadius: '10px',
                    border: 'none',
                    background:
                      submitting || backendStatus === 'offline' ? '#334155' : '#0ea5e9',
                    color: '#082f49',
                    padding: '10px 18px',
                    fontSize: '12px',
                    fontWeight: 700,
                    cursor:
                      submitting || backendStatus === 'offline' ? 'not-allowed' : 'pointer',
                  }}
                >
                  <Play size={14} />
                  Analyze Evidence &amp; Build 3D Reconstruction
                </button>
              </div>
            </form>
          )}

          {activeTab === 'existing' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              {existingCases.length === 0 ? (
                <p style={{ padding: '28px 0', textAlign: 'center', fontSize: '12px', color: '#94a3b8' }}>
                  No uploaded SQLite cases yet. Create one in &ldquo;New Uploaded Case&rdquo;.
                </p>
              ) : (
                existingCases.map((c) => (
                  <div
                    key={c.id}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      borderRadius: '10px',
                      border: '1px solid rgba(148, 163, 184, 0.2)',
                      background: 'rgba(15, 23, 42, 0.7)',
                      padding: '12px 16px',
                    }}
                  >
                    <div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <span style={{ fontFamily: 'monospace', fontSize: '12px', fontWeight: 700, color: '#7dd3fc' }}>
                          {c.case_number}
                        </span>
                        <span
                          style={{
                            borderRadius: '4px',
                            background: '#1e293b',
                            padding: '2px 6px',
                            fontSize: '10px',
                            color: '#cbd5e1',
                          }}
                        >
                          {c.pipeline_stage}
                        </span>
                      </div>
                      <div style={{ marginTop: '3px', fontSize: '12px', color: '#e2e8f0' }}>
                        {c.location_text}
                      </div>
                      <div style={{ fontSize: '11px', color: '#94a3b8' }}>
                        {c.road_type || 'unspecified road'} · {c.road_condition} ·{' '}
                        {c.vehicle_a_model} vs {c.vehicle_b_model}
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => void handleOpenExistingCase(c.id, false)}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '6px',
                        borderRadius: '8px',
                        border: '1px solid rgba(56, 189, 248, 0.4)',
                        background: 'rgba(14, 165, 233, 0.18)',
                        padding: '7px 12px',
                        fontSize: '12px',
                        fontWeight: 600,
                        color: '#7dd3fc',
                      }}
                    >
                      <Play size={13} />
                      Open 3D Scene
                    </button>
                  </div>
                ))
              )}
            </div>
          )}

          {activeTab === 'demo' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              <div
                style={{
                  borderRadius: '8px',
                  border: '1px solid rgba(245, 158, 11, 0.35)',
                  background: 'rgba(245, 158, 11, 0.12)',
                  padding: '10px 12px',
                  fontSize: '12px',
                  color: '#fde68a',
                }}
              >
                Benchmark demo cases are synthetic JSON fixtures isolated from uploaded SQLite cases.
              </div>
              {demoCases.map((d) => (
                <div
                  key={d.case_id}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    borderRadius: '10px',
                    border: '1px solid rgba(148, 163, 184, 0.2)',
                    background: 'rgba(15, 23, 42, 0.7)',
                    padding: '12px 16px',
                  }}
                >
                  <div>
                    <span style={{ fontFamily: 'monospace', fontSize: '12px', fontWeight: 700, color: '#fbbf24' }}>
                      {d.case_id}
                    </span>
                    <div style={{ marginTop: '3px', fontSize: '11px', color: '#94a3b8' }}>
                      Existing run: {d.has_existing_run ? d.existing_run_status || 'SAVED' : 'Not run yet'}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => void handleOpenExistingCase(d.case_id, true)}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '6px',
                      borderRadius: '8px',
                      border: '1px solid rgba(245, 158, 11, 0.45)',
                      background: 'rgba(245, 158, 11, 0.18)',
                      padding: '7px 12px',
                      fontSize: '12px',
                      fontWeight: 600,
                      color: '#fde68a',
                    }}
                  >
                    <Play size={13} />
                    Load Benchmark Case
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

interface FileDropSlotProps {
  title: string;
  subtitle: string;
  accept: string;
  multiple?: boolean;
  icon: React.ReactNode;
  files: File[];
  onFilesChange: (files: File[]) => void;
}

const FileDropSlot: React.FC<FileDropSlotProps> = ({
  title,
  subtitle,
  accept,
  multiple,
  icon,
  files,
  onFilesChange,
}) => (
  <label
    style={{
      display: 'flex',
      flexDirection: 'column',
      justifyContent: 'space-between',
      borderRadius: '10px',
      border: '1px dashed rgba(148, 163, 184, 0.35)',
      background: 'rgba(15, 23, 42, 0.55)',
      padding: '12px',
      cursor: 'pointer',
    }}
  >
    <div style={{ display: 'flex', alignItems: 'flex-start', gap: '10px' }}>
      <div style={{ borderRadius: '8px', background: '#1e293b', padding: '7px' }}>{icon}</div>
      <div style={{ minWidth: 0, flex: 1 }}>
        <div style={{ fontSize: '12px', fontWeight: 600, color: '#f8fafc' }}>{title}</div>
        <div style={{ fontSize: '11px', color: '#94a3b8' }}>{subtitle}</div>
      </div>
    </div>
    <input
      type="file"
      accept={accept}
      multiple={multiple}
      style={{ display: 'none' }}
      onChange={(e) => {
        const picked = Array.from(e.target.files ?? []);
        onFilesChange(picked);
      }}
    />
    <div
      style={{
        marginTop: '10px',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        fontSize: '11px',
      }}
    >
      {files.length === 0 ? (
        <span style={{ color: '#64748b' }}>Click to select files...</span>
      ) : (
        <span
          style={{
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
            fontWeight: 600,
            color: '#7dd3fc',
          }}
        >
          {files.length} file(s): {files.map((f) => f.name).join(', ')}
        </span>
      )}
      {files.length > 0 && (
        <button
          type="button"
          onClick={(e) => {
            e.preventDefault();
            onFilesChange([]);
          }}
          style={{
            marginLeft: '8px',
            background: 'transparent',
            border: 'none',
            color: '#94a3b8',
            fontSize: '11px',
          }}
        >
          Clear
        </button>
      )}
    </div>
  </label>
);
