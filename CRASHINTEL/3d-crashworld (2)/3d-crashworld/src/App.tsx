import { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import { Canvas } from '@react-three/fiber';
import { useGLTF } from '@react-three/drei';
import * as THREE from 'three';
import { FORTUNER_GLB_URL } from './components/vehicles/ToyotaFortunerLegender';
import { MERCEDES_GLB_URL } from './components/vehicles/MercedesGls580';
import { VehicleAudioEngine } from './audio/VehicleAudioEngine';
import type { LightingPresetId, WeatherPresetId } from './city/CityConfig';
import { getDistrictById, type DistrictId } from './city/CityZones';
import type { CityDestination } from './city/RoadNavigation';
import type { RoadScenarioDef } from './city/RoadScenarios';
import {
  loadSteeringSettings,
  saveSteeringSettings,
  type SteeringSettings,
} from './city/SteeringSettings';
import { CrashIntelHUD } from './components/ui/CrashIntelHUD';
import { DrivingHUD } from './components/ui/DrivingHUD';
import { ReconstructionHUD } from './components/ui/ReconstructionHUD';
import { PresentationGuideBar } from './components/ui/PresentationGuideBar';
import CrashIntelSceneErrorBoundary from './components/ui/SceneErrorBoundary';

// Heavy modals (incl. the garage's second WebGL Canvas) load on demand instead
// of weighing down the initial bundle / first paint.
const CityNavigationModal = lazy(() =>
  import('./components/ui/CityNavigationModal').then((m) => ({
    default: m.CityNavigationModal,
  }))
);
const CaseUploadModal = lazy(() =>
  import('./components/ui/CaseUploadModal').then((m) => ({
    default: m.CaseUploadModal,
  }))
);
const RoadScenarioModal = lazy(() =>
  import('./components/ui/RoadScenarioModal').then((m) => ({
    default: m.RoadScenarioModal,
  }))
);
const SteeringSettingsModal = lazy(() =>
  import('./components/ui/SteeringSettingsModal').then((m) => ({
    default: m.SteeringSettingsModal,
  }))
);
const VehicleGarageModal = lazy(() =>
  import('./components/ui/VehicleGarageModal').then((m) => ({
    default: m.VehicleGarageModal,
  }))
);
import {
  applyScenarioSelection,
  getScaledTimelineStages,
} from './reconstruction/ReconstructionTimeline';
import type {
  ReconstructionCameraHandle,
  ReconstructionCameraViewId,
} from './reconstruction/ReconstructionCameraController';
import type {
  DamageObservationRef,
  ReconstructionPayload,
  TimelinePhaseName,
} from './types/reconstruction';
import {
  DRIVING_CAMERA_ORDER,
  type DrivingCameraMode,
  type DrivingTelemetry,
} from './components/vehicles/PlayerVehicleRig';
import type { CameraGoal } from './controls/CameraController';
import {
  CAMERA_MODE_ORDER,
  CAMERA_MODE_PRESETS,
  type CameraModeId,
} from './controls/CameraModes';
import { CityScene } from './scenes/CityScene';
import { DRIVING_SPAWN_POINTS, type VehicleId } from './vehicles/VehicleCatalog';
import { getReconstruction } from './api/crashIntelClient';
import {
  isAllowedParentOrigin,
  postToParentHost,
  type HostToWorldMessage,
} from './integration/hostBridge';

function buildPresetGoal(mode: CameraModeId, nonce: number): CameraGoal {
  const preset = CAMERA_MODE_PRESETS[mode];
  return {
    position: preset.position,
    target: preset.target,
    fov: preset.fov,
    minDistance: preset.minDistance,
    maxDistance: preset.maxDistance,
    maxPolarAngle: preset.maxPolarAngle,
    nonce,
  };
}

const INITIAL_TELEMETRY: DrivingTelemetry = {
  x: -238,
  z: 178,
  yaw: 0,
  speedKmh: 0,
  gear: 'N',
  rpm: 850,
  surfaceType: 'dry_asphalt',
  gripMultiplier: 1,
  damageHealth: 100,
  damageLevel: 0,
  lap: 1,
  lapTimeMs: 0,
  bestLapMs: null,
  activeCheckpointIndex: 1,
  nextCheckpointDist: 0,
  nextCheckpointAngleRad: 0,
  navRemainingM: null,
  navEtaSec: null,
  navInstruction: null,
  navRoutePoints: [],
};

export function App() {
  const [sceneReady, setSceneReady] = useState(false);
  const [appMode, setAppMode] = useState<'explore' | 'drive' | 'reconstruct'>('explore');
  const [garageOpen, setGarageOpen] = useState(false);
  const [caseModalOpen, setCaseModalOpen] = useState(false);
  const [scenariosOpen, setScenariosOpen] = useState(false);
  const [activeScenario, setActiveScenario] = useState<RoadScenarioDef | null>(
    null
  );
  const [showCompanionVehicle, setShowCompanionVehicle] = useState(true);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [navModalOpen, setNavModalOpen] = useState(false);
  const [steeringSettings, setSteeringSettings] = useState<SteeringSettings>(
    () => loadSteeringSettings()
  );
  const [activeDestination, setActiveDestination] =
    useState<CityDestination | null>(null);

  // Explore city camera & environment states
  const [cameraMode, setCameraMode] = useState<CameraModeId>('aerial');
  const [cameraGoal, setCameraGoal] = useState<CameraGoal>(() =>
    buildPresetGoal('aerial', 1)
  );
  const [interactionTool, setInteractionTool] = useState<'rotate' | 'pan'>(
    'rotate'
  );
  const [isAutoPlaying, setIsAutoPlaying] = useState(true);
  const [lightingPreset, setLightingPreset] =
    useState<LightingPresetId>('afternoon');
  const [weatherPreset, setWeatherPreset] = useState<WeatherPresetId>('clear');
  const [cameraSpeed, setCameraSpeed] = useState(1.0);
  const [showLabels, setShowLabels] = useState(true);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [selectedDistrict, setSelectedDistrict] = useState<DistrictId | null>(
    null
  );

  // Driving & Racing states
  const [vehicleId, setVehicleId] = useState<VehicleId>('toyota_fortuner');
  const [driveExperience, setDriveExperience] = useState<'free_drive' | 'racing'>(
    'free_drive'
  );
  const [spawnPoint, setSpawnPoint] = useState(DRIVING_SPAWN_POINTS[0]);
  const [drivingCamera, setDrivingCamera] = useState<DrivingCameraMode>('chase');
  const [isDrivingPaused, setIsDrivingPaused] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [gamepadConnected, setGamepadConnected] = useState(false);
  const [headlightsOn, setHeadlightsOn] = useState(true);
  const [highBeam, setHighBeam] = useState(false);
  const [leftIndicator, setLeftIndicator] = useState(false);
  const [rightIndicator, setRightIndicator] = useState(false);
  const [hazardOn, setHazardOn] = useState(false);
  const [resetNonce, setResetNonce] = useState(0);
  const [repairNonce, setRepairNonce] = useState(0);
  const [telemetry, setTelemetry] =
    useState<DrivingTelemetry>(INITIAL_TELEMETRY);

  // 3D Accident Reconstruction states
  const [reconstructionPayload, setReconstructionPayload] =
    useState<ReconstructionPayload | null>(null);
  const [reconTimeS, setReconTimeS] = useState(0);
  const [reconSeek, setReconSeek] = useState<{ timeS: number; nonce: number }>({
    timeS: 0,
    nonce: 0,
  });
  const [reconDurationS, setReconDurationS] = useState<8 | 9 | 10>(10);
  const [reconPhase, setReconPhase] = useState<TimelinePhaseName>('INITIAL_SCENE');
  const [reconPhaseLabel, setReconPhaseLabel] = useState('Stage 1 — Scene Introduction');
  const [reconClearanceM, setReconClearanceM] = useState(0);
  const [reconPlaying, setReconPlaying] = useState(false);
  const [reconSpeed, setReconSpeed] = useState(1);
  const [reconView, setReconView] = useState<ReconstructionCameraViewId>('cinematic');
  const [reconIntroActive, setReconIntroActive] = useState(false);
  const [presentationActive, setPresentationActive] = useState(false);
  const [presentationStepIndex, setPresentationStepIndex] = useState(0);
  const [showReconVehicleA, setShowReconVehicleA] = useState(true);
  const [showReconVehicleB, setShowReconVehicleB] = useState(true);
  const [showReconPaths, setShowReconPaths] = useState(true);
  const [showReconMarkers, setShowReconMarkers] = useState(true);
  const [showReconDamageOverlays, setShowReconDamageOverlays] = useState(true);
  const [selectedReconObs, setSelectedReconObs] =
    useState<DamageObservationRef | null>(null);
  const [embedMode] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return new URLSearchParams(window.location.search).get('embed') === '1';
  });
  const [embedStatus, setEmbedStatus] = useState<{
    loading: boolean;
    caseId: string | null;
    error: string | null;
  }>({ loading: false, caseId: null, error: null });
  const parentOriginRef = useRef<string | null>(null);
  const reconstructionFetchAbortRef = useRef<AbortController | null>(null);
  const activeCaseRequestIdRef = useRef<string | null>(null);
  const reconstructionCameraRef = useRef<ReconstructionCameraHandle | null>(null);

  const audioEngineRef = useRef<VehicleAudioEngine | null>(null);
  if (!audioEngineRef.current) {
    audioEngineRef.current = new VehicleAudioEngine();
  }

  useEffect(() => {
    return () => {
      audioEngineRef.current?.dispose();
    };
  }, []);

  useEffect(() => {
    const onFullscreenChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFullscreenChange);
    return () => {
      document.removeEventListener('fullscreenchange', onFullscreenChange);
    };
  }, []);

  const handleSelectCameraMode = useCallback((mode: CameraModeId) => {
    setCameraMode(mode);
    setSelectedDistrict(null);
    setIsAutoPlaying(true);
    if (mode === 'cinematic') {
      setLightingPreset('golden_hour');
    } else if (
      mode === 'aerial' ||
      mode === 'street' ||
      mode === 'side' ||
      mode === 'top' ||
      mode === 'follow'
    ) {
      setLightingPreset((curr) =>
        curr === 'golden_hour' ? 'afternoon' : curr
      );
    }
    setCameraGoal((prev) => buildPresetGoal(mode, prev.nonce + 1));
  }, []);

  const handleCycleCameraMode = useCallback(() => {
    setCameraMode((prevMode) => {
      const nextIndex =
        (CAMERA_MODE_ORDER.indexOf(prevMode) + 1) % CAMERA_MODE_ORDER.length;
      const nextMode = CAMERA_MODE_ORDER[nextIndex];
      setSelectedDistrict(null);
      setCameraGoal((prevGoal) => buildPresetGoal(nextMode, prevGoal.nonce + 1));
      return nextMode;
    });
  }, []);

  const handleResetView = useCallback(() => {
    setSelectedDistrict(null);
    setCameraGoal((prev) => buildPresetGoal(cameraMode, prev.nonce + 1));
  }, [cameraMode]);

  const handleSelectDistrict = useCallback((districtId: DistrictId) => {
    const district = getDistrictById(districtId);
    const [cx, cy, cz] = district.center;
    const [ox, oy, oz] = district.cameraOffset;
    setSelectedDistrict(districtId);
    setCameraMode('aerial');
    setCameraGoal((prev) => ({
      position: [cx + ox, cy + oy, cz + oz],
      target: [cx, cy + 8, cz],
      fov: CAMERA_MODE_PRESETS.aerial.fov,
      minDistance: CAMERA_MODE_PRESETS.aerial.minDistance,
      maxDistance: CAMERA_MODE_PRESETS.aerial.maxDistance,
      maxPolarAngle: CAMERA_MODE_PRESETS.aerial.maxPolarAngle,
      nonce: prev.nonce + 1,
    }));
  }, []);

  const handleToggleFullscreen = useCallback(async () => {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch {
      // Ignore fullscreen denial
    }
  }, []);

  const handleStartDriving = useCallback(
    (
      chosenVehicle: VehicleId,
      mode: 'free_drive' | 'racing',
      spawnId: string
    ) => {
      const sp =
        DRIVING_SPAWN_POINTS.find((s) => s.id === spawnId) ??
        DRIVING_SPAWN_POINTS[0];
      setActiveScenario(null);
      setVehicleId(chosenVehicle);
      setDriveExperience(mode);
      setSpawnPoint(sp);
      setIsDrivingPaused(false);
      setDrivingCamera('chase');
      setGarageOpen(false);
      setAppMode('drive');
      audioEngineRef.current?.start();
      requestAnimationFrame(() => {
        const canvas = document.querySelector('canvas');
        if (canvas instanceof HTMLElement) {
          canvas.tabIndex = 0;
          canvas.focus();
        }
      });
    },
    []
  );

  const handleSelectScenario = useCallback(
    (
      scenario: RoadScenarioDef,
      chosenVehicle: VehicleId,
      launchDrive: boolean,
      withCompanion: boolean
    ) => {
      setActiveScenario(scenario);
      setVehicleId(chosenVehicle);
      setShowCompanionVehicle(withCompanion);
      setWeatherPreset(scenario.weatherPreset);
      setScenariosOpen(false);
      setSelectedDistrict(null);

      if (launchDrive) {
        setDriveExperience('free_drive');
        setSpawnPoint({
          id: `scenario-${scenario.id}`,
          label: scenario.title,
          position: scenario.primaryPose.position,
          yaw: scenario.primaryPose.yaw,
        });
        setIsDrivingPaused(false);
        setDrivingCamera('chase');
        setAppMode('drive');
        audioEngineRef.current?.start();
        requestAnimationFrame(() => {
          const canvas = document.querySelector('canvas');
          if (canvas instanceof HTMLElement) {
            canvas.tabIndex = 0;
            canvas.focus();
          }
        });
      } else {
        setAppMode('explore');
        setIsAutoPlaying(false);
        setCameraMode('aerial');
        setCameraGoal((prev) => ({
          position: scenario.cameraPosition,
          target: scenario.cameraTarget,
          fov: 48,
          minDistance: 6,
          maxDistance: 650,
          maxPolarAngle: Math.PI * 0.49,
          nonce: prev.nonce + 1,
        }));
      }
    },
    []
  );

  const handleReturnToCity = useCallback(() => {
    setActiveScenario(null);
    setAppMode('explore');
    setWeatherPreset('clear');
    setCameraMode('aerial');
    setCameraGoal((prev) => buildPresetGoal('aerial', prev.nonce + 1));
  }, []);

  const handleExitDriving = useCallback(() => {
    setAppMode('explore');
    audioEngineRef.current?.setMuted(true);
    setCameraGoal((prev) => buildPresetGoal(cameraMode, prev.nonce + 1));
  }, [cameraMode]);

  const handleCycleDrivingCamera = useCallback(() => {
    setDrivingCamera((prev) => {
      const idx = DRIVING_CAMERA_ORDER.indexOf(prev);
      return DRIVING_CAMERA_ORDER[(idx + 1) % DRIVING_CAMERA_ORDER.length];
    });
  }, []);

  const handleToggleMute = useCallback(() => {
    setIsMuted((prev) => {
      const next = !prev;
      audioEngineRef.current?.setMuted(next);
      return next;
    });
  }, []);

  // Stable callbacks so the memoized CityScene does not re-render every time
  // telemetry / reconstruction state updates (~10-15x per second while driving).
  const handleToggleDrivingPause = useCallback(() => {
    setIsDrivingPaused((p) => !p);
  }, []);
  const handleToggleHeadlights = useCallback(() => {
    setHeadlightsOn((h) => !h);
  }, []);
  const handleToggleLeftIndicator = useCallback(() => {
    setLeftIndicator((l) => !l);
    setRightIndicator(false);
  }, []);
  const handleToggleRightIndicator = useCallback(() => {
    setRightIndicator((r) => !r);
    setLeftIndicator(false);
  }, []);
  const handleToggleHazard = useCallback(() => {
    setHazardOn((hz) => !hz);
  }, []);
  const handleReconIntroFinished = useCallback(() => {
    setReconIntroActive(false);
  }, []);
  const handleReconPlaybackEnded = useCallback(() => {
    setReconPlaying(false);
  }, []);

  const seekReconTime = useCallback((timeS: number) => {
    setReconTimeS(timeS);
    setReconSeek((prev) => ({ timeS, nonce: prev.nonce + 1 }));
  }, []);

  const handleLoadReconstruction = useCallback((payload: ReconstructionPayload) => {
    const defDur = payload.default_duration_s;
    const validDur: 8 | 9 | 10 = defDur === 8 || defDur === 9 || defDur === 10 ? defDur : 10;
    setReconstructionPayload(payload);
    setReconDurationS(validDur);
    seekReconTime(0);
    setReconPhase('INITIAL_SCENE');
    setReconPhaseLabel(payload.timeline[0]?.label ?? 'Stage 1 — Scene Introduction');
    setReconPlaying(true);
    setReconSpeed(1);
    setReconView('cinematic');
    setReconIntroActive(false);
    setShowReconVehicleA(true);
    setShowReconVehicleB(true);
    setShowReconPaths(true);
    setShowReconMarkers(true);
    setShowReconDamageOverlays(true);
    setSelectedReconObs(null);
    const w = (payload.road_scene.weather.value || '').toLowerCase();
    if (w.includes('heavy')) setWeatherPreset('heavy_rain');
    else if (w.includes('rain') || w.includes('wet')) setWeatherPreset('light_rain');
    else if (w.includes('fog')) setWeatherPreset('light_fog');
    else setWeatherPreset('clear');
    if (w.includes('night')) setLightingPreset('night');
    else setLightingPreset('afternoon');
    setCaseModalOpen(false);
    setAppMode('reconstruct');
  }, [seekReconTime]);

  const handleSelectScenarioCandidate = useCallback((scenarioId: string) => {
    setReconstructionPayload((prev) => (prev ? applyScenarioSelection(prev, scenarioId) : prev));
    seekReconTime(0);
    setReconPlaying(true);
    setReconView('cinematic');
  }, [seekReconTime]);

  const handleChangeReconDuration = useCallback((nextDur: 8 | 9 | 10) => {
    setReconDurationS(nextDur);
    seekReconTime(0);
    setReconPlaying(true);
  }, [seekReconTime]);

  const handleReconTimeUpdate = useCallback(
    (timeS: number, phase: TimelinePhaseName, phaseLabel: string, clearance: number) => {
      setReconTimeS(timeS);
      setReconPhase(phase);
      setReconPhaseLabel(phaseLabel);
      setReconClearanceM(clearance);
    },
    [],
  );

  const handleSelectReconObservation = useCallback((obs: DamageObservationRef) => {
    setSelectedReconObs(obs);
    if (!reconstructionPayload) return;
    const isVehA = reconstructionPayload.vehicles[0]?.damage_observations.some(
      (o) => o.image_id === obs.image_id,
    );
    setReconView(isVehA ? 'fortuner_damage' : 'mercedes_damage');
    setReconPlaying(false);
  }, [reconstructionPayload]);

  const handleCaptureScreenshots = useCallback(async () => {
    if (!reconstructionCameraRef.current) return [];
    return reconstructionCameraRef.current.captureScreenshots();
  }, []);

  const handleExitReconstruction = useCallback(() => {
    setReconPlaying(false);
    setReconIntroActive(false);
    setAppMode('explore');
    setWeatherPreset('clear');
    setCameraGoal((prev) => buildPresetGoal(cameraMode, prev.nonce + 1));
  }, [cameraMode]);

  const loadCaseFromBackend = useCallback(
    async (rawCaseId: string, preferredDurationS: 8 | 9 | 10 = 10) => {
      const cleanId = rawCaseId.trim();
      if (!cleanId) return;

      reconstructionFetchAbortRef.current?.abort();
      const controller = new AbortController();
      reconstructionFetchAbortRef.current = controller;
      activeCaseRequestIdRef.current = cleanId;

      // Clear stale previous case scene state immediately for strict isolation
      setReconPlaying(false);
      setSelectedReconObs(null);
      setReconstructionPayload(null);
      setEmbedStatus({ loading: true, caseId: cleanId, error: null });
      postToParentHost(
        { type: 'CRUSHINTEL_RECONSTRUCTION_LOADING', caseId: cleanId },
        parentOriginRef.current,
      );

      try {
        const payload = await getReconstruction(cleanId, preferredDurationS, controller.signal);
        if (controller.signal.aborted || activeCaseRequestIdRef.current !== cleanId) return;
        handleLoadReconstruction(payload);
        setEmbedStatus({ loading: false, caseId: cleanId, error: null });
        postToParentHost(
          {
            type: 'CRUSHINTEL_RECONSTRUCTION_LOADED',
            caseId: payload.case_id,
            scenarioType: payload.collision.impact_type.value ?? 'undetermined_illustrative',
            reconstructionStatus: payload.reconstruction_status,
            supportLevel: payload.quality_assessment?.support_level ?? null,
          },
          parentOriginRef.current,
        );
      } catch (err) {
        if (controller.signal.aborted || activeCaseRequestIdRef.current !== cleanId) return;
        const msg =
          err instanceof Error ? err.message : `Failed to load reconstruction for ${cleanId}.`;
        setEmbedStatus({ loading: false, caseId: cleanId, error: msg });
        postToParentHost(
          { type: 'CRUSHINTEL_RECONSTRUCTION_ERROR', caseId: cleanId, error: msg },
          parentOriginRef.current,
        );
      }
    },
    [handleLoadReconstruction],
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const initialCase = params.get('caseId')?.trim();
    const rawDur = Number(params.get('duration'));
    const dur: 8 | 9 | 10 = rawDur === 8 || rawDur === 9 || rawDur === 10 ? rawDur : 10;

    // Preload both vehicle GLBs & reconstruction module immediately in parallel with backend fetch
    useGLTF.preload(FORTUNER_GLB_URL);
    useGLTF.preload(MERCEDES_GLB_URL);
    if (embedMode || initialCase) {
      void import('./reconstruction/ReconstructionScene');
    }

    postToParentHost({ type: 'CRUSHINTEL_3D_READY', embedded: embedMode }, null);

    if (initialCase) {
      void loadCaseFromBackend(initialCase, dur);
    }

    const onMessage = async (event: MessageEvent<unknown>) => {
      if (!isAllowedParentOrigin(event.origin)) return;
      const data = event.data as HostToWorldMessage | null;
      if (!data || typeof data !== 'object' || typeof data.type !== 'string') return;
      parentOriginRef.current = event.origin;

      if (data.type === 'CRUSHINTEL_LOAD_CASE') {
        await loadCaseFromBackend(data.caseId, data.durationS ?? 10);
      } else if (data.type === 'CRUSHINTEL_SET_CAMERA') {
        setReconIntroActive(false);
        setReconView(data.view);
      } else if (data.type === 'CRUSHINTEL_SET_TIME') {
        if (typeof data.playing === 'boolean') setReconPlaying(data.playing);
        if (typeof data.timeS === 'number') seekReconTime(data.timeS);
      } else if (data.type === 'CRUSHINTEL_CAPTURE_SCREENSHOTS') {
        const shots = reconstructionCameraRef.current
          ? await reconstructionCameraRef.current.captureScreenshots()
          : [];
        postToParentHost(
          {
            type: 'CRUSHINTEL_SCREENSHOTS_CAPTURED',
            requestId: data.requestId,
            screenshots: shots,
          },
          event.origin,
        );
      }
    };

    window.addEventListener('message', onMessage);
    return () => {
      window.removeEventListener('message', onMessage);
      reconstructionFetchAbortRef.current?.abort();
    };
  }, [embedMode, loadCaseFromBackend, seekReconTime]);

  const applyPresentationStep = useCallback(
    (nextIndex: number) => {
      const clamped = Math.max(0, Math.min(11, nextIndex));
      setPresentationStepIndex(clamped);
      // Drive real UI state cleanly for each presentation milestone
      if (clamped === 0) {
        setCaseModalOpen(false);
        setAppMode('explore');
        handleSelectCameraMode('aerial');
      } else if (clamped >= 1 && clamped <= 4) {
        setAppMode('explore');
        setCaseModalOpen(true);
      } else if (clamped >= 5 && reconstructionPayload) {
        setCaseModalOpen(false);
        setAppMode('reconstruct');
        setReconIntroActive(false);
        if (clamped === 6) {
          setReconPlaying(false);
          seekReconTime(0.6);
          setReconView('aerial');
        } else if (clamped === 7) {
          seekReconTime(2.0);
          setReconPlaying(true);
          setReconView('cinematic');
        } else if (clamped === 8) {
          setReconPlaying(false);
          seekReconTime(4.6);
          setReconView('collision_closeup');
        } else if (clamped === 9) {
          setReconPlaying(false);
          seekReconTime(8.8);
          setReconView('fortuner_damage');
        } else if (clamped >= 10) {
          setReconPlaying(false);
          seekReconTime(9.4);
          setReconView('mercedes_damage');
          const firstObs =
            reconstructionPayload.vehicles[0]?.damage_observations[0] ??
            reconstructionPayload.vehicles[1]?.damage_observations[0] ??
            null;
          if (firstObs) setSelectedReconObs(firstObs);
        }
      }
    },
    [handleSelectCameraMode, reconstructionPayload, seekReconTime],
  );

  return (
    <main style={{ position: 'relative', width: '100vw', height: '100vh' }}>
      <CrashIntelSceneErrorBoundary>
        <Canvas
          shadows
          dpr={[1, 1.5]}
          onCreated={() => setSceneReady(true)}
          camera={{
            position: CAMERA_MODE_PRESETS.aerial.position,
            fov: CAMERA_MODE_PRESETS.aerial.fov,
            near: 0.2,
            far: 6000,
          }}
          gl={{
            antialias: true,
            preserveDrawingBuffer: true,
            powerPreference: 'high-performance',
            toneMapping: THREE.ACESFilmicToneMapping,
            toneMappingExposure: 1.05,
          }}
        >
          <Suspense fallback={null}>
            <CityScene
              appMode={appMode}
              cameraMode={cameraMode}
              cameraGoal={cameraGoal}
              cameraSpeed={cameraSpeed}
              interactionTool={interactionTool}
              isAutoPlaying={isAutoPlaying}
              lightingPreset={lightingPreset}
              weatherPreset={weatherPreset}
              showLabels={showLabels}
              garageOpen={garageOpen}
              modalOpen={caseModalOpen || scenariosOpen || settingsOpen || navModalOpen}
              activeScenario={activeScenario}
              showCompanionVehicle={showCompanionVehicle}
              selectedDistrict={selectedDistrict}
              onSelectDistrict={handleSelectDistrict}
              vehicleId={vehicleId}
              spawnPosition={spawnPoint.position}
              spawnYaw={spawnPoint.yaw}
              drivingCamera={drivingCamera}
              steeringSettings={steeringSettings}
              activeDestination={activeDestination}
              isRacingMode={driveExperience === 'racing'}
              isDrivingPaused={
                isDrivingPaused ||
                garageOpen ||
                scenariosOpen ||
                settingsOpen ||
                navModalOpen
              }
              headlightsOn={headlightsOn}
              highBeam={highBeam}
              leftIndicator={leftIndicator}
              rightIndicator={rightIndicator}
              hazardOn={hazardOn}
              resetNonce={resetNonce}
              repairNonce={repairNonce}
              activeCheckpointIndex={telemetry.activeCheckpointIndex}
              audioEngine={audioEngineRef.current}
              onTelemetry={setTelemetry}
              onCycleDrivingCamera={handleCycleDrivingCamera}
              onToggleDrivingPause={handleToggleDrivingPause}
              onToggleHeadlights={handleToggleHeadlights}
              onToggleLeftIndicator={handleToggleLeftIndicator}
              onToggleRightIndicator={handleToggleRightIndicator}
              onToggleHazard={handleToggleHazard}
              onGamepadStatus={setGamepadConnected}
              reconstructionPayload={reconstructionPayload}
              reconstructionSeek={reconSeek}
              reconstructionDurationS={reconDurationS}
              reconstructionPlaying={reconPlaying}
              reconstructionSpeed={reconSpeed}
              reconstructionView={reconView}
              reconstructionIntroActive={reconIntroActive}
              onReconstructionIntroFinished={handleReconIntroFinished}
              onReconstructionUserOrbit={() => setReconView('orbit')}
              showReconVehicleA={showReconVehicleA}
              showReconVehicleB={showReconVehicleB}
              showReconPaths={showReconPaths}
              showReconMarkers={showReconMarkers}
              showReconDamageOverlays={showReconDamageOverlays}
              selectedObservationId={selectedReconObs?.image_id ?? null}
              reconstructionCameraRef={reconstructionCameraRef}
              onSelectObservation={handleSelectReconObservation}
              onReconstructionTimeUpdate={handleReconTimeUpdate}
              onReconstructionPlaybackEnded={handleReconPlaybackEnded}
            />
          </Suspense>
        </Canvas>
      </CrashIntelSceneErrorBoundary>

      {appMode === 'explore' ? (
        <CrashIntelHUD
          cameraMode={cameraMode}
          interactionTool={interactionTool}
          isAutoPlaying={isAutoPlaying}
          lightingPreset={lightingPreset}
          weatherPreset={weatherPreset}
          cameraSpeed={cameraSpeed}
          showLabels={showLabels}
          isFullscreen={isFullscreen}
          selectedDistrict={selectedDistrict}
          activeScenario={activeScenario}
          onSelectCameraMode={handleSelectCameraMode}
          onCycleCameraMode={handleCycleCameraMode}
          onResetView={handleResetView}
          onToggleAutoPlay={() => setIsAutoPlaying((prev) => !prev)}
          onSelectInteractionTool={setInteractionTool}
          onSelectLighting={setLightingPreset}
          onSelectWeather={setWeatherPreset}
          onChangeCameraSpeed={setCameraSpeed}
          onToggleLabels={() => setShowLabels((prev) => !prev)}
          onToggleFullscreen={handleToggleFullscreen}
          onSelectDistrict={handleSelectDistrict}
          onOpenGarage={() => setGarageOpen(true)}
          onOpenScenarios={() => setScenariosOpen(true)}
          onOpenReconstruct={() => setCaseModalOpen(true)}
          onStartPresentation={() => {
            setPresentationActive(true);
            applyPresentationStep(0);
          }}
          onReturnToCity={handleReturnToCity}
        />
      ) : appMode === 'reconstruct' && reconstructionPayload ? (
        <ReconstructionHUD
          payload={reconstructionPayload}
          timelineSeconds={reconTimeS}
          durationSeconds={reconDurationS}
          scaledStages={getScaledTimelineStages(reconstructionPayload, reconDurationS).stages}
          currentPhase={reconPhase}
          currentPhaseLabel={reconPhaseLabel}
          minClearanceM={reconClearanceM}
          isPlaying={reconPlaying}
          playbackSpeed={reconSpeed}
          activeView={reconView}
          introActive={reconIntroActive}
          onSkipIntro={() => setReconIntroActive(false)}
          showVehicleA={showReconVehicleA}
          showVehicleB={showReconVehicleB}
          showPaths={showReconPaths}
          showMarkers={showReconMarkers}
          showDamageOverlays={showReconDamageOverlays}
          selectedObservation={selectedReconObs}
          onSelectObservation={(obs) => {
            if (obs) handleSelectReconObservation(obs);
            else setSelectedReconObs(null);
          }}
          onTogglePlay={() => setReconPlaying((p) => !p)}
          onReplay={() => {
            seekReconTime(0);
            setReconView('cinematic');
            setReconPlaying(true);
          }}
          onResetScene={() => {
            setReconPlaying(false);
            seekReconTime(0);
            setReconView('cinematic');
            reconstructionCameraRef.current?.resetToView('cinematic');
          }}
          onScrubTimeline={(sec) => {
            setReconPlaying(false);
            seekReconTime(sec);
          }}
          onStepBackward={() => {
            setReconPlaying(false);
            seekReconTime(Math.max(0, reconTimeS - 0.5));
          }}
          onStepForward={() => {
            setReconPlaying(false);
            seekReconTime(Math.min(reconDurationS, reconTimeS + 0.5));
          }}
          onChangeDuration={handleChangeReconDuration}
          onSelectScenarioCandidate={handleSelectScenarioCandidate}
          onChangePlaybackSpeed={setReconSpeed}
          onSelectCameraView={(v) => {
            setReconIntroActive(false);
            setReconView(v);
          }}
          onToggleVehicleA={() => setShowReconVehicleA((v) => !v)}
          onToggleVehicleB={() => setShowReconVehicleB((v) => !v)}
          onTogglePaths={() => setShowReconPaths((v) => !v)}
          onToggleMarkers={() => setShowReconMarkers((v) => !v)}
          onToggleDamageOverlays={() => setShowReconDamageOverlays((v) => !v)}
          onCaptureScreenshots={handleCaptureScreenshots}
          onPayloadUpdated={handleLoadReconstruction}
          onOpenNewCaseModal={() => setCaseModalOpen(true)}
          onStartPresentation={() => {
            setPresentationActive(true);
            applyPresentationStep(5);
          }}
          onExitReconstruction={handleExitReconstruction}
        />
      ) : (
        <DrivingHUD
          vehicleId={vehicleId}
          telemetry={telemetry}
          drivingCamera={drivingCamera}
          isRacingMode={driveExperience === 'racing'}
          isPaused={isDrivingPaused}
          isMuted={isMuted}
          gamepadConnected={gamepadConnected}
          lightingPreset={lightingPreset}
          weatherPreset={weatherPreset}
          headlightsOn={headlightsOn}
          highBeam={highBeam}
          leftIndicator={leftIndicator}
          rightIndicator={rightIndicator}
          hazardOn={hazardOn}
          onSelectCamera={setDrivingCamera}
          onTogglePause={handleToggleDrivingPause}
          onResetVehicle={() => setResetNonce((n) => n + 1)}
          onRepairVehicle={() => setRepairNonce((n) => n + 1)}
          onToggleMute={handleToggleMute}
          onToggleHeadlights={handleToggleHeadlights}
          onToggleHighBeam={() => setHighBeam((hb) => !hb)}
          onToggleLeftIndicator={handleToggleLeftIndicator}
          onToggleRightIndicator={handleToggleRightIndicator}
          onToggleHazard={handleToggleHazard}
          onSelectLighting={setLightingPreset}
          onSelectWeather={setWeatherPreset}
          onOpenGarage={() => setGarageOpen(true)}
          onOpenScenarios={() => setScenariosOpen(true)}
          onOpenSettings={() => setSettingsOpen(true)}
          onOpenNavigation={() => setNavModalOpen(true)}
          activeDestination={activeDestination}
          onCancelNavigation={() => setActiveDestination(null)}
          onExitDriving={handleExitDriving}
        />
      )}

      <Suspense fallback={null}>
      {scenariosOpen && (
        <RoadScenarioModal
          activeScenario={activeScenario}
          selectedVehicle={vehicleId}
          showCompanionVehicle={showCompanionVehicle}
          onSelectScenario={handleSelectScenario}
          onReturnToCity={handleReturnToCity}
          onClose={() => setScenariosOpen(false)}
        />
      )}

      {caseModalOpen && (
        <CaseUploadModal
          onLoadReconstruction={handleLoadReconstruction}
          onClose={() => setCaseModalOpen(false)}
        />
      )}

      {presentationActive && (
        <PresentationGuideBar
          currentStepIndex={presentationStepIndex}
          onPrevStep={() => applyPresentationStep(presentationStepIndex - 1)}
          onNextStep={() => applyPresentationStep(presentationStepIndex + 1)}
          onExit={() => setPresentationActive(false)}
        />
      )}

      {garageOpen && (
        <VehicleGarageModal
          initialVehicle={vehicleId}
          initialMode={driveExperience}
          onStartDriving={handleStartDriving}
          onClose={() => setGarageOpen(false)}
        />
      )}

      {settingsOpen && (
        <SteeringSettingsModal
          settings={steeringSettings}
          onChange={(next) => {
            setSteeringSettings(next);
            saveSteeringSettings(next);
          }}
          onClose={() => setSettingsOpen(false)}
        />
      )}

      {navModalOpen && (
        <CityNavigationModal
          vehicleX={telemetry.x}
          vehicleY={0.4}
          vehicleZ={telemetry.z}
          activeDestination={activeDestination}
          onSelectDestination={setActiveDestination}
          onClose={() => setNavModalOpen(false)}
        />
      )}
      </Suspense>

      {!sceneReady && (
        <div
          className="app-loading-overlay"
          role="status"
          aria-label="Loading 3D city"
        >
          <div className="app-loading-spinner" />
          <p>Loading 3D city…</p>
        </div>
      )}

      {(embedStatus.loading || embedStatus.error) && (
        <div
          role={embedStatus.error ? 'alert' : 'status'}
          style={{
            position: 'fixed',
            top: '64px',
            left: '50%',
            transform: 'translateX(-50%)',
            zIndex: 60,
            maxWidth: '520px',
            width: '90vw',
            background: embedStatus.error ? 'rgba(69, 10, 10, 0.92)' : 'rgba(15, 23, 42, 0.92)',
            color: '#f8fafc',
            border: `1px solid ${embedStatus.error ? '#ef4444' : '#38bdf8'}`,
            borderRadius: '10px',
            padding: '12px 16px',
            fontSize: '13px',
            boxShadow: '0 8px 28px rgba(0,0,0,0.45)',
          }}
        >
          <div style={{ fontWeight: 700, marginBottom: '4px' }}>
            {embedStatus.loading
              ? `Loading 3D Reconstruction for ${embedStatus.caseId}…`
              : `Reconstruction Unavailable for ${embedStatus.caseId}`}
          </div>
          {embedStatus.error ? (
            <div style={{ color: '#fecaca', fontSize: '12px', marginBottom: '8px' }}>
              {embedStatus.error}
            </div>
          ) : null}
          {embedStatus.error ? (
            <div style={{ display: 'flex', gap: '8px' }}>
              <button
                type="button"
                onClick={() => embedStatus.caseId && void loadCaseFromBackend(embedStatus.caseId)}
                style={{
                  padding: '4px 10px',
                  borderRadius: '6px',
                  background: '#0ea5e9',
                  color: '#0f172a',
                  fontWeight: 700,
                  border: 'none',
                  cursor: 'pointer',
                }}
              >
                Retry Load
              </button>
              <button
                type="button"
                onClick={() => setCaseModalOpen(true)}
                style={{
                  padding: '4px 10px',
                  borderRadius: '6px',
                  background: 'transparent',
                  color: '#e2e8f0',
                  border: '1px solid #475569',
                  cursor: 'pointer',
                }}
              >
                Switch Case
              </button>
            </div>
          ) : null}
        </div>
      )}
    </main>
  );
}

export default App;
