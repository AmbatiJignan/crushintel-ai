import { lazy, memo } from 'react';
import { Html } from '@react-three/drei';
import type { VehicleAudioEngine } from '../audio/VehicleAudioEngine';
import {
  LIGHTING_PRESETS,
  type LightingPresetId,
  type WeatherPresetId,
} from '../city/CityConfig';
import { CITY_DISTRICTS, type DistrictId } from '../city/CityZones';
import type { CityDestination } from '../city/RoadNavigation';
import type { RoadScenarioDef } from '../city/RoadScenarios';
import type { SteeringSettings } from '../city/SteeringSettings';
import { getTerrainHeight } from '../city/TerrainHeight';
import { IndianCityBuildings } from '../components/buildings/IndianCityBuildings';
import { WeatherEffects } from '../components/environment/WeatherEffects';
import { CityInfrastructure } from '../components/infrastructure/CityInfrastructure';
import { CityLighting } from '../components/lighting/CityLighting';
import { CityBoundariesAndCircuit } from '../components/roads/CityBoundariesAndCircuit';
import { RoadNetwork } from '../components/roads/RoadNetwork';
import { NaturalTerrain } from '../components/terrain/NaturalTerrain';
import {
  PlayerVehicleRig,
  type DrivingCameraMode,
  type DrivingTelemetry,
} from '../components/vehicles/PlayerVehicleRig';
import { ScenarioParkedVehicle } from '../components/vehicles/ScenarioParkedVehicle';
import { IndianVegetation } from '../components/vegetation/IndianVegetation';
import {
  CameraController,
  type CameraGoal,
} from '../controls/CameraController';
import type { CameraModeId } from '../controls/CameraModes';
// Only needed in reconstruct mode — keep it (and its damage-mapping engine)
// out of the initial explore/drive bundle.
const ReconstructionScene = lazy(() =>
  import('../reconstruction/ReconstructionScene').then((m) => ({
    default: m.ReconstructionScene,
  }))
);
import type { ReconstructionCameraHandle, ReconstructionCameraViewId } from '../reconstruction/ReconstructionCameraController';
import type { DamageObservationRef, ReconstructionPayload, TimelinePhaseName } from '../types/reconstruction';
import type { VehicleId } from '../vehicles/VehicleCatalog';

interface CitySceneProps {
  appMode: 'explore' | 'drive' | 'reconstruct';
  cameraMode: CameraModeId;
  cameraGoal: CameraGoal;
  cameraSpeed: number;
  interactionTool: 'rotate' | 'pan';
  isAutoPlaying: boolean;
  lightingPreset: LightingPresetId;
  weatherPreset: WeatherPresetId;
  showLabels: boolean;
  garageOpen: boolean;
  modalOpen?: boolean;
  activeScenario: RoadScenarioDef | null;
  showCompanionVehicle: boolean;
  selectedDistrict: DistrictId | null;
  onSelectDistrict: (districtId: DistrictId) => void;
  // Driving / Racing Props
  vehicleId: VehicleId;
  spawnPosition: [number, number, number];
  spawnYaw: number;
  drivingCamera: DrivingCameraMode;
  steeringSettings: SteeringSettings;
  activeDestination: CityDestination | null;
  isRacingMode: boolean;
  isDrivingPaused: boolean;
  headlightsOn: boolean;
  highBeam: boolean;
  leftIndicator: boolean;
  rightIndicator: boolean;
  hazardOn: boolean;
  resetNonce: number;
  repairNonce: number;
  activeCheckpointIndex: number;
  audioEngine: VehicleAudioEngine;
  onTelemetry: (t: DrivingTelemetry) => void;
  onCycleDrivingCamera: () => void;
  onToggleDrivingPause: () => void;
  onToggleHeadlights: () => void;
  onToggleLeftIndicator: () => void;
  onToggleRightIndicator: () => void;
  onToggleHazard: () => void;
  onGamepadStatus: (connected: boolean) => void;
  // Reconstruction Mode Props
  reconstructionPayload: ReconstructionPayload | null;
  reconstructionSeek: { timeS: number; nonce: number };
  reconstructionDurationS?: number;
  reconstructionPlaying: boolean;
  reconstructionSpeed: number;
  reconstructionView: ReconstructionCameraViewId;
  reconstructionIntroActive: boolean;
  onReconstructionIntroFinished: () => void;
  onReconstructionUserOrbit?: () => void;
  showReconVehicleA: boolean;
  showReconVehicleB: boolean;
  showReconPaths: boolean;
  showReconMarkers: boolean;
  showReconDamageOverlays: boolean;
  selectedObservationId: string | null;
  reconstructionCameraRef: React.RefObject<ReconstructionCameraHandle | null>;
  onSelectObservation: (obs: DamageObservationRef) => void;
  onReconstructionTimeUpdate: (
    timeS: number,
    phase: TimelinePhaseName,
    phaseLabel: string,
    minClearanceM: number,
  ) => void;
  onReconstructionPlaybackEnded: () => void;
}

function CitySceneInner({
  appMode,
  cameraMode,
  cameraGoal,
  cameraSpeed,
  interactionTool,
  isAutoPlaying,
  lightingPreset,
  weatherPreset,
  showLabels,
  garageOpen,
  modalOpen = false,
  activeScenario,
  showCompanionVehicle,
  selectedDistrict,
  onSelectDistrict,
  vehicleId,
  spawnPosition,
  spawnYaw,
  drivingCamera,
  steeringSettings,
  activeDestination,
  isRacingMode,
  isDrivingPaused,
  headlightsOn,
  highBeam,
  leftIndicator,
  rightIndicator,
  hazardOn,
  resetNonce,
  repairNonce,
  activeCheckpointIndex,
  audioEngine,
  onTelemetry,
  onCycleDrivingCamera,
  onToggleDrivingPause,
  onToggleHeadlights,
  onToggleLeftIndicator,
  onToggleRightIndicator,
  onToggleHazard,
  onGamepadStatus,
  reconstructionPayload,
  reconstructionSeek,
  reconstructionDurationS = 10,
  reconstructionPlaying,
  reconstructionSpeed,
  reconstructionView,
  reconstructionIntroActive,
  onReconstructionIntroFinished,
  onReconstructionUserOrbit,
  showReconVehicleA,
  showReconVehicleB,
  showReconPaths,
  showReconMarkers,
  showReconDamageOverlays,
  selectedObservationId,
  reconstructionCameraRef,
  onSelectObservation,
  onReconstructionTimeUpdate,
  onReconstructionPlaybackEnded,
}: CitySceneProps) {
  const isNight = LIGHTING_PRESETS[lightingPreset].isNight;

  return (
    <>
      <CityLighting
        lightingPreset={lightingPreset}
        weatherPreset={weatherPreset}
      />
      <WeatherEffects
        lightingPreset={lightingPreset}
        weatherPreset={weatherPreset}
      />

      {appMode === 'explore' ? (
        <CameraController
          mode={cameraMode}
          goal={cameraGoal}
          cameraSpeed={cameraSpeed}
          interactionTool={interactionTool}
          isAutoPlaying={isAutoPlaying}
        />
      ) : appMode === 'reconstruct' && reconstructionPayload ? (
        <ReconstructionScene
          key={`${reconstructionPayload.case_id}-${reconstructionPayload.run_id ?? 'v0'}-${reconstructionPayload.selected_scenario_id ?? 'A'}`}
          payload={reconstructionPayload}
          timelineSeek={reconstructionSeek}
          durationSeconds={reconstructionDurationS}
          isPlaying={reconstructionPlaying}
          playbackSpeed={reconstructionSpeed}
          activeView={reconstructionView}
          introActive={reconstructionIntroActive}
          onIntroFinished={onReconstructionIntroFinished}
          onUserOrbitStart={onReconstructionUserOrbit}
          showVehicleA={showReconVehicleA}
          showVehicleB={showReconVehicleB}
          showPaths={showReconPaths}
          showMarkers={showReconMarkers}
          showDamageOverlays={showReconDamageOverlays}
          selectedImageId={selectedObservationId}
          cameraRef={reconstructionCameraRef}
          onSelectObservation={onSelectObservation}
          onTimeUpdate={onReconstructionTimeUpdate}
          onPlaybackEnded={onReconstructionPlaybackEnded}
        />
      ) : (
        <PlayerVehicleRig
          vehicleId={vehicleId}
          spawnPosition={spawnPosition}
          spawnYaw={spawnYaw}
          drivingCamera={drivingCamera}
          steeringSettings={steeringSettings}
          activeDestination={activeDestination}
          isRacingMode={isRacingMode}
          isPaused={isDrivingPaused}
          isNight={isNight}
          weatherPreset={weatherPreset}
          headlightsOn={headlightsOn}
          highBeam={highBeam}
          leftIndicator={leftIndicator}
          rightIndicator={rightIndicator}
          hazardOn={hazardOn}
          resetNonce={resetNonce}
          repairNonce={repairNonce}
          audioEngine={audioEngine}
          onTelemetry={onTelemetry}
          onCycleCamera={onCycleDrivingCamera}
          onTogglePause={onToggleDrivingPause}
          onToggleHeadlights={onToggleHeadlights}
          onToggleLeftIndicator={onToggleLeftIndicator}
          onToggleRightIndicator={onToggleRightIndicator}
          onToggleHazard={onToggleHazard}
          onGamepadStatus={onGamepadStatus}
        />
      )}

      <NaturalTerrain weatherPreset={weatherPreset} />
      <RoadNetwork weatherPreset={weatherPreset} />
      <CityBoundariesAndCircuit
        weatherPreset={weatherPreset}
        isNight={isNight}
        isRacingMode={appMode === 'drive' && isRacingMode}
        activeCheckpointIndex={activeCheckpointIndex}
      />
      <IndianCityBuildings isNight={isNight} />
      <IndianVegetation />
      <CityInfrastructure isNight={isNight} />

      {activeScenario && appMode === 'explore' && (
        <ScenarioParkedVehicle
          vehicleId={vehicleId}
          position={activeScenario.primaryPose.position}
          yaw={activeScenario.primaryPose.yaw}
          weatherPreset={weatherPreset}
          isNight={isNight}
        />
      )}
      {activeScenario && showCompanionVehicle && (
        <ScenarioParkedVehicle
          vehicleId={
            vehicleId === 'toyota_fortuner'
              ? 'mercedes_gls_580'
              : 'toyota_fortuner'
          }
          position={activeScenario.companionPose.position}
          yaw={activeScenario.companionPose.yaw}
          weatherPreset={weatherPreset}
          isNight={isNight}
        />
      )}

      {appMode === 'explore' &&
        !garageOpen &&
        !modalOpen &&
        showLabels &&
        (cameraMode === 'aerial' || cameraMode === 'top') &&
        CITY_DISTRICTS.map((district) => {
          const isSelected = selectedDistrict === district.id;
          const groundY = Math.max(
            0,
            getTerrainHeight(district.center[0], district.center[2])
          );
          return (
            <Html
              key={district.id}
              position={[district.center[0], groundY + 46, district.center[2]]}
              center
              occlude={false}
            >
              <button
                type="button"
                onClick={() => onSelectDistrict(district.id)}
                style={{
                  background: isSelected
                    ? 'rgba(37, 99, 235, 0.94)'
                    : 'rgba(11, 18, 33, 0.84)',
                  color: '#f8fafc',
                  border: `1px solid ${
                    isSelected ? '#93c5fd' : 'rgba(148, 163, 184, 0.4)'
                  }`,
                  borderRadius: '999px',
                  padding: '3px 10px',
                  fontSize: '11px',
                  fontWeight: 600,
                  whiteSpace: 'nowrap',
                  boxShadow: '0 4px 14px rgba(0, 0, 0, 0.35)',
                  backdropFilter: 'blur(8px)',
                }}
              >
                {district.shortLabel}
              </button>
            </Html>
          );
        })}
    </>
  );
}

// Memoized: App re-renders ~10x/sec from driving telemetry / reconstruction
// timeline updates, but the static city (terrain, roads, ~550 buildings,
// vegetation, infrastructure) must not reconcile on every tick.
export const CityScene = memo(CitySceneInner);
