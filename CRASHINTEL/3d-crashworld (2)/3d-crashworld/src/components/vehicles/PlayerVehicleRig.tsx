import { useEffect, useMemo, useRef, type RefObject } from 'react';
import { Line, OrbitControls } from '@react-three/drei';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import type { VehicleAudioEngine } from '../../audio/VehicleAudioEngine';
import type { WeatherPresetId } from '../../city/CityConfig';
import { getRacingCheckpoints } from '../../city/RacingCircuitData';
import {
  computeRoadRoute,
  type CityDestination,
} from '../../city/RoadNavigation';
import type { SteeringSettings } from '../../city/SteeringSettings';
import { getTerrainHeight } from '../../city/TerrainHeight';
import { useDrivingControls } from '../../controls/DrivingInput';
import {
  createInitialVehicleState,
  recoverVehicleToNearestRoad,
  stepVehiclePhysics,
  type VehiclePhysicsState,
} from '../../physics/VehiclePhysics';
import { VEHICLE_CATALOG, type VehicleId } from '../../vehicles/VehicleCatalog';
import { TireEffects } from './TireEffects';
import { VehicleModelLoader } from './VehicleModelLoader';

export type DrivingCameraMode =
  | 'chase'
  | 'close'
  | 'far'
  | 'cockpit'
  | 'driver_eye'
  | 'hood'
  | 'rear'
  | 'cinematic'
  | 'orbit';

export const DRIVING_CAMERA_ORDER: DrivingCameraMode[] = [
  'chase',
  'close',
  'far',
  'cockpit',
  'driver_eye',
  'hood',
  'rear',
  'cinematic',
  'orbit',
];

export const DRIVING_CAMERA_LABELS: Record<DrivingCameraMode, string> = {
  chase: 'Third-Person Chase',
  close: 'Close Follow',
  far: 'Far Follow',
  cockpit: 'Cockpit View',
  driver_eye: 'Driver Eye',
  hood: 'Hood / Bonnet',
  rear: 'Rear Camera',
  cinematic: 'Cinematic Tracking',
  orbit: 'Free Orbit',
};

export interface DrivingTelemetry {
  x: number;
  z: number;
  yaw: number;
  speedKmh: number;
  gear: string;
  rpm: number;
  surfaceType: string;
  gripMultiplier: number;
  damageHealth: number;
  damageLevel: 0 | 1 | 2 | 3;
  lap: number;
  lapTimeMs: number;
  bestLapMs: number | null;
  activeCheckpointIndex: number;
  nextCheckpointDist: number;
  nextCheckpointAngleRad: number;
  navRemainingM: number | null;
  navEtaSec: number | null;
  navInstruction: string | null;
  navRoutePoints: [number, number][];
}

interface PlayerVehicleRigProps {
  vehicleId: VehicleId;
  spawnPosition: [number, number, number];
  spawnYaw: number;
  drivingCamera: DrivingCameraMode;
  steeringSettings: SteeringSettings;
  activeDestination: CityDestination | null;
  isRacingMode: boolean;
  isPaused: boolean;
  isNight: boolean;
  weatherPreset: WeatherPresetId;
  headlightsOn: boolean;
  highBeam: boolean;
  leftIndicator: boolean;
  rightIndicator: boolean;
  hazardOn: boolean;
  resetNonce: number;
  repairNonce: number;
  audioEngine: VehicleAudioEngine;
  onTelemetry: (t: DrivingTelemetry) => void;
  onCycleCamera: () => void;
  onTogglePause: () => void;
  onToggleHeadlights: () => void;
  onToggleLeftIndicator: () => void;
  onToggleRightIndicator: () => void;
  onToggleHazard: () => void;
  onGamepadStatus: (connected: boolean) => void;
}

const _camGoal = new THREE.Vector3();
const _lookGoal = new THREE.Vector3();
const _localEye = new THREE.Vector3();
const _localLook = new THREE.Vector3();

function computeTurnInstruction(
  waypoints: THREE.Vector3[],
  vehX: number,
  vehZ: number,
  vehYaw: number
): { distM: number; instruction: string; arrived: boolean } {
  if (waypoints.length === 0) {
    return { distM: 0, instruction: 'Follow Road', arrived: false };
  }
  const dest = waypoints[waypoints.length - 1];
  const distToGoal = Math.hypot(dest.x - vehX, dest.z - vehZ);
  if (distToGoal < 22) {
    return { distM: 0, instruction: 'Arrived at Destination', arrived: true };
  }

  // Find closest waypoint along route and sum remaining distance
  let closestIdx = 0;
  let minD = Infinity;
  for (let i = 0; i < waypoints.length; i++) {
    const d = Math.hypot(waypoints[i].x - vehX, waypoints[i].z - vehZ);
    if (d < minD) {
      minD = d;
      closestIdx = i;
    }
  }

  let rem = minD;
  for (let i = closestIdx; i < waypoints.length - 1; i++) {
    rem += waypoints[i].distanceTo(waypoints[i + 1]);
  }

  const lookIdx = Math.min(waypoints.length - 1, closestIdx + 2);
  const target = waypoints[lookIdx];
  const bearing = Math.atan2(target.x - vehX, target.z - vehZ);
  let delta = bearing - vehYaw;
  while (delta > Math.PI) delta -= Math.PI * 2;
  while (delta < -Math.PI) delta += Math.PI * 2;

  let instruction = 'Continue Straight';
  if (delta > 0.42) instruction = 'Turn Left Ahead';
  else if (delta < -0.42) instruction = 'Turn Right Ahead';
  else if (delta > 0.16) instruction = 'Bear Left';
  else if (delta < -0.16) instruction = 'Bear Right';

  return { distM: Math.round(rem), instruction, arrived: false };
}

export function PlayerVehicleRig({
  vehicleId,
  spawnPosition,
  spawnYaw,
  drivingCamera,
  steeringSettings,
  activeDestination,
  isRacingMode,
  isPaused,
  isNight,
  weatherPreset,
  headlightsOn,
  highBeam,
  leftIndicator,
  rightIndicator,
  hazardOn,
  resetNonce,
  repairNonce,
  audioEngine,
  onTelemetry,
  onCycleCamera,
  onTogglePause,
  onToggleHeadlights,
  onToggleLeftIndicator,
  onToggleRightIndicator,
  onToggleHazard,
  onGamepadStatus,
}: PlayerVehicleRigProps) {
  const { camera } = useThree();
  const orbitRef = useRef<OrbitControlsImpl | null>(null);

  const vehicleGroupRef = useRef<THREE.Group | null>(null);
  const chassisTiltRef = useRef<THREE.Group | null>(null);
  const flSteerRef = useRef<THREE.Group | null>(null);
  const frSteerRef = useRef<THREE.Group | null>(null);
  const wheelSpinRefs = useRef<(THREE.Group | null)[]>([]);
  const steeringWheelRef = useRef<THREE.Group | null>(null);
  const leftWiperRef = useRef<THREE.Group | null>(null);
  const rightWiperRef = useRef<THREE.Group | null>(null);

  const physicsRef = useRef<VehiclePhysicsState>(
    createInitialVehicleState(vehicleId, spawnPosition, spawnYaw)
  );
  const accumulatorRef = useRef(0);
  const telemetryClockRef = useRef(0);
  const blinkClockRef = useRef(0);
  const wiperClockRef = useRef(0);
  const cinematicClockRef = useRef(0);

  // Navigation Route Cache
  const routeRef = useRef<THREE.Vector3[]>([]);
  const routeCooldownRef = useRef(0);

  // Racing state refs
  const lapRef = useRef(1);
  const lapStartPerfRef = useRef(performance.now());
  const bestLapMsRef = useRef<number | null>(null);
  const nextCheckpointRef = useRef(1);
  const checkpoints = useMemo(() => getRacingCheckpoints(), []);

  useEffect(() => {
    physicsRef.current = createInitialVehicleState(
      vehicleId,
      spawnPosition,
      spawnYaw
    );
    lapRef.current = 1;
    nextCheckpointRef.current = 1;
    lapStartPerfRef.current = performance.now();
    bestLapMsRef.current = null;
  }, [vehicleId, spawnPosition, spawnYaw]);

  // Compute A* road route whenever destination changes
  useEffect(() => {
    if (!activeDestination) {
      routeRef.current = [];
      return;
    }
    const st = physicsRef.current;
    const res = computeRoadRoute(
      st.x,
      st.y,
      st.z,
      activeDestination.x,
      activeDestination.y,
      activeDestination.z
    );
    routeRef.current = res.waypoints;
  }, [activeDestination]);

  const lastResetRef = useRef(resetNonce);
  useEffect(() => {
    if (resetNonce !== lastResetRef.current) {
      lastResetRef.current = resetNonce;
      if (isRacingMode) {
        const cp = checkpoints[0];
        physicsRef.current = createInitialVehicleState(
          vehicleId,
          [cp.position.x, cp.position.y, cp.position.z],
          cp.rotY
        );
        lapRef.current = 1;
        nextCheckpointRef.current = 1;
        lapStartPerfRef.current = performance.now();
      } else {
        recoverVehicleToNearestRoad(physicsRef.current);
      }
    }
  }, [resetNonce, isRacingMode, checkpoints, vehicleId]);

  const lastRepairRef = useRef(repairNonce);
  useEffect(() => {
    if (repairNonce !== lastRepairRef.current) {
      lastRepairRef.current = repairNonce;
      physicsRef.current.damageHealth = 100;
      physicsRef.current.damageLevel = 0;
    }
  }, [repairNonce]);

  const handleManualReset = () => {
    if (isRacingMode) {
      const prevCpIdx =
        (nextCheckpointRef.current - 1 + checkpoints.length) %
        checkpoints.length;
      const cp = checkpoints[prevCpIdx];
      physicsRef.current.x = cp.position.x;
      physicsRef.current.y = cp.position.y + 0.1;
      physicsRef.current.z = cp.position.z;
      physicsRef.current.yaw = cp.rotY;
      physicsRef.current.vx = 0;
      physicsRef.current.vz = 0;
      physicsRef.current.yawRate = 0;
    } else {
      recoverVehicleToNearestRoad(physicsRef.current);
    }
  };

  const { sampleInput, gamepadConnected } = useDrivingControls(!isPaused, {
    onCycleCamera,
    onResetVehicle: handleManualReset,
    onTogglePause,
    onToggleHeadlights,
    onToggleLeftIndicator,
    onToggleRightIndicator,
    onToggleHazard,
  });

  useEffect(() => {
    onGamepadStatus(gamepadConnected);
  }, [gamepadConnected, onGamepadStatus]);

  useFrame((_, rawDelta) => {
    const dt = Math.min(rawDelta, 0.05);
    const st = physicsRef.current;
    const spec = VEHICLE_CATALOG[st.vehicleId];
    const input = isPaused
      ? { throttle: 0, brake: 1, steer: 0, handbrake: true, boost: false }
      : sampleInput();

    // 1. Fixed 120Hz physics accumulator
    if (!isPaused) {
      accumulatorRef.current += dt;
      const fixedStep = 1 / 120;
      let subSteps = 0;
      while (accumulatorRef.current >= fixedStep && subSteps < 8) {
        stepVehiclePhysics(st, input, weatherPreset, fixedStep, steeringSettings);
        accumulatorRef.current -= fixedStep;
        subSteps++;
      }
      if (subSteps >= 8) accumulatorRef.current = 0;
    }

    // 2. Sync 3D transforms, wheels, steering wheel & animated rain wipers
    if (vehicleGroupRef.current) {
      vehicleGroupRef.current.position.set(st.x, st.y, st.z);
      vehicleGroupRef.current.rotation.set(0, st.yaw, 0);
    }
    if (chassisTiltRef.current) {
      chassisTiltRef.current.rotation.set(st.pitchRad, 0, st.rollRad);
    }
    if (flSteerRef.current) {
      flSteerRef.current.rotation.y = st.steerAngle;
    }
    if (frSteerRef.current) {
      frSteerRef.current.rotation.y = st.steerAngle;
    }
    for (let i = 0; i < 4; i++) {
      const w = wheelSpinRefs.current[i];
      if (w) w.rotation.x = st.wheelSpinAngle;
    }
    if (steeringWheelRef.current) {
      steeringWheelRef.current.rotation.z = st.steerAngle * 2.6;
    }

    const isRaining =
      weatherPreset === 'light_rain' || weatherPreset === 'heavy_rain';
    if (isRaining) {
      wiperClockRef.current += dt * (weatherPreset === 'heavy_rain' ? 5.8 : 3.6);
      const sweep = (Math.sin(wiperClockRef.current) * 0.5 + 0.5) * 1.15;
      if (leftWiperRef.current) leftWiperRef.current.rotation.z = sweep;
      if (rightWiperRef.current) rightWiperRef.current.rotation.z = sweep;
    } else {
      if (leftWiperRef.current) leftWiperRef.current.rotation.z = 0;
      if (rightWiperRef.current) rightWiperRef.current.rotation.z = 0;
    }

    // 3. Audio synthesizer sync
    audioEngine.update(
      st.vehicleId,
      st.rpm,
      input.throttle,
      st.lateralSlip,
      st.speedKmh,
      weatherPreset,
      st.lastImpactSeverity
    );
    st.lastImpactSeverity = 0;

    // 4. All 9 Driving Cameras with smooth damping & collision safety
    const camSmooth = steeringSettings.cameraSmoothing;
    if (drivingCamera === 'orbit') {
      if (orbitRef.current) {
        orbitRef.current.target.set(st.x, st.y + 1.0, st.z);
        orbitRef.current.rotateSpeed = 0.7 * steeringSettings.cameraSensitivity;
        orbitRef.current.update();
      }
    } else if (drivingCamera === 'cockpit' || drivingCamera === 'driver_eye') {
      const [ex, ey, ez] = spec.cockpitEyeOffset;
      const eyeZ = drivingCamera === 'driver_eye' ? ez + 0.12 : ez - 0.08;
      // Rotate eye & look vectors by chassis tilt first, then yaw, so dash/steering stay steady
      _localEye
        .set(ex, ey, eyeZ)
        .applyAxisAngle(THREE.Object3D.DEFAULT_UP, 0);
      const cosP = Math.cos(st.pitchRad * 0.65);
      const sinP = Math.sin(st.pitchRad * 0.65);
      const tiltedEyeY = _localEye.y * cosP - _localEye.z * sinP;
      const tiltedEyeZ = _localEye.y * sinP + _localEye.z * cosP;
      _localEye
        .set(_localEye.x, tiltedEyeY, tiltedEyeZ)
        .applyAxisAngle(THREE.Object3D.DEFAULT_UP, st.yaw);
      _camGoal.set(st.x + _localEye.x, st.y + _localEye.y, st.z + _localEye.z);

      const lookDown = drivingCamera === 'driver_eye' ? 1.05 : 1.55;
      _localLook
        .set(ex + 0.02, ey - lookDown, eyeZ + 18)
        .applyAxisAngle(THREE.Object3D.DEFAULT_UP, st.yaw);
      _lookGoal.set(
        st.x + _localLook.x,
        st.y + _localLook.y - st.pitchRad * 9.5,
        st.z + _localLook.z
      );

      camera.position.copy(_camGoal);
      camera.lookAt(_lookGoal);
    } else if (drivingCamera === 'hood') {
      const [hx, hy, hz] = spec.hoodCamOffset;
      _localEye.set(hx, hy, hz).applyAxisAngle(THREE.Object3D.DEFAULT_UP, st.yaw);
      _camGoal.set(st.x + _localEye.x, st.y + _localEye.y, st.z + _localEye.z);

      _localLook
        .set(hx, hy - 0.1, hz + 20)
        .applyAxisAngle(THREE.Object3D.DEFAULT_UP, st.yaw);
      _lookGoal.set(
        st.x + _localLook.x,
        st.y + _localLook.y - st.pitchRad * 6,
        st.z + _localLook.z
      );

      camera.position.copy(_camGoal);
      camera.lookAt(_lookGoal);
    } else if (drivingCamera === 'rear') {
      const fwdX = Math.sin(st.yaw);
      const fwdZ = Math.cos(st.yaw);
      _camGoal.set(st.x + fwdX * 1.4, st.y + spec.chaseHeight * 0.72, st.z + fwdZ * 1.4);
      _lookGoal.set(st.x - fwdX * 22, st.y + 0.9, st.z - fwdZ * 22);
      const damp = 1 - Math.exp(-9.0 * camSmooth * dt);
      camera.position.lerp(_camGoal, damp);
      camera.lookAt(_lookGoal);
    } else if (drivingCamera === 'cinematic') {
      cinematicClockRef.current += dt * 0.35;
      const orbitAng = st.yaw + Math.PI + Math.sin(cinematicClockRef.current) * 0.85;
      const dist = 8.4 + Math.sin(cinematicClockRef.current * 0.7) * 1.4;
      _camGoal.set(
        st.x + Math.sin(orbitAng) * dist,
        st.y + 2.8 + Math.cos(cinematicClockRef.current * 0.5) * 0.8,
        st.z + Math.cos(orbitAng) * dist
      );
      const minTerrainY = getTerrainHeight(_camGoal.x, _camGoal.z) + 1.2;
      if (_camGoal.y < minTerrainY) _camGoal.y = minTerrainY;

      _lookGoal.set(st.x, st.y + 1.0, st.z);
      const smooth = 1 - Math.exp(-5.0 * camSmooth * dt);
      camera.position.lerp(_camGoal, smooth);
      camera.lookAt(_lookGoal);
    } else {
      // 'chase' | 'close' | 'far'
      const isClose = drivingCamera === 'close';
      const isFar = drivingCamera === 'far';
      const speedPullback =
        (st.speedKmh / spec.maxSpeedKmh) * (isClose ? 0.9 : isFar ? 2.4 : 1.7);
      const baseDist = isClose
        ? 4.6
        : isFar
          ? spec.chaseDistance + 3.4
          : spec.chaseDistance;
      const dist = baseDist + speedPullback;
      const height = isClose
        ? spec.chaseHeight * 0.78
        : isFar
          ? spec.chaseHeight * 1.32
          : spec.chaseHeight;

      const fwdX = Math.sin(st.yaw);
      const fwdZ = Math.cos(st.yaw);
      _camGoal.set(st.x - fwdX * dist, st.y + height, st.z - fwdZ * dist);
      const groundAtCam = getTerrainHeight(_camGoal.x, _camGoal.z) + 1.1;
      if (_camGoal.y < groundAtCam) _camGoal.y = groundAtCam;

      _lookGoal.set(st.x + fwdX * 7.5, st.y + 1.15, st.z + fwdZ * 7.5);
      const damp = 1 - Math.exp(-(isClose ? 9.5 : 7.5) * camSmooth * dt);
      camera.position.lerp(_camGoal, damp);
      camera.lookAt(_lookGoal);
    }

    // 5. Auto-recalculate A* Route if player deviates > 42m from route
    if (activeDestination && routeRef.current.length > 0) {
      routeCooldownRef.current -= dt;
      if (routeCooldownRef.current <= 0) {
        routeCooldownRef.current = 1.5;
        let minRouteDist = Infinity;
        for (const wp of routeRef.current) {
          const d = Math.hypot(wp.x - st.x, wp.z - st.z);
          if (d < minRouteDist) minRouteDist = d;
        }
        if (minRouteDist > 42) {
          const updated = computeRoadRoute(
            st.x,
            st.y,
            st.z,
            activeDestination.x,
            activeDestination.y,
            activeDestination.z
          );
          if (updated.waypoints.length > 0) {
            routeRef.current = updated.waypoints;
          }
        }
      }
    }

    // 6. Racing Checkpoint & Lap Timing Logic
    const nextCp = checkpoints[nextCheckpointRef.current];
    const cpDist = Math.hypot(
      nextCp.position.x - st.x,
      nextCp.position.z - st.z
    );
    if (isRacingMode && cpDist < 17) {
      if (nextCheckpointRef.current === 0) {
        const now = performance.now();
        const elapsed = now - lapStartPerfRef.current;
        if (elapsed > 8000) {
          if (bestLapMsRef.current === null || elapsed < bestLapMsRef.current) {
            bestLapMsRef.current = elapsed;
          }
          lapRef.current += 1;
          lapStartPerfRef.current = now;
        }
        nextCheckpointRef.current = 1;
      } else {
        nextCheckpointRef.current =
          (nextCheckpointRef.current + 1) % checkpoints.length;
      }
    }

    // 7. Blink clock & throttled HUD telemetry (~15 Hz)
    blinkClockRef.current += dt;
    telemetryClockRef.current += dt;
    if (telemetryClockRef.current >= 0.1) {
      telemetryClockRef.current = 0;
      const targetAngleWorld = Math.atan2(
        nextCp.position.x - st.x,
        nextCp.position.z - st.z
      );

      let navRemainingM: number | null = null;
      let navEtaSec: number | null = null;
      let navInstruction: string | null = null;
      if (activeDestination && routeRef.current.length > 0) {
        const nav = computeTurnInstruction(
          routeRef.current,
          st.x,
          st.z,
          st.yaw
        );
        navRemainingM = nav.distM;
        navEtaSec = Math.round(nav.distM / Math.max(10, st.speedMs || 14));
        navInstruction = nav.instruction;
      }

      onTelemetry({
        x: st.x,
        z: st.z,
        yaw: st.yaw,
        speedKmh: st.speedKmh,
        gear: st.gear,
        rpm: st.rpm,
        surfaceType: st.surfaceType,
        gripMultiplier: st.gripMultiplier,
        damageHealth: Math.round(st.damageHealth),
        damageLevel: st.damageLevel,
        lap: lapRef.current,
        lapTimeMs: performance.now() - lapStartPerfRef.current,
        bestLapMs: bestLapMsRef.current,
        activeCheckpointIndex: nextCheckpointRef.current,
        nextCheckpointDist: Math.round(cpDist),
        nextCheckpointAngleRad: targetAngleWorld - st.yaw,
        navRemainingM,
        navEtaSec,
        navInstruction,
        navRoutePoints: routeRef.current.map((p) => [p.x, p.z]),
      });
    }
  });

  const blinkOn = Math.floor(blinkClockRef.current * 2.4) % 2 === 0;
  const st = physicsRef.current;

  return (
    <>
      {drivingCamera === 'orbit' && (
        <OrbitControls
          ref={orbitRef}
          makeDefault
          enableDamping
          dampingFactor={0.08}
          minDistance={3.8}
          maxDistance={28}
          maxPolarAngle={Math.PI * 0.48}
        />
      )}

      {/* Subtle Glowing 3D Road Navigation Route Line */}
      {activeDestination && routeRef.current.length >= 2 && (
        <Line
          points={routeRef.current}
          color="#38bdf8"
          lineWidth={4}
          transparent
          opacity={0.78}
        />
      )}

      <group ref={vehicleGroupRef} name="player-vehicle-root">
        <VehicleModelLoader
          vehicleId={vehicleId}
          chassisTiltRef={chassisTiltRef as RefObject<THREE.Group | null>}
          flSteerRef={flSteerRef as RefObject<THREE.Group | null>}
          frSteerRef={frSteerRef as RefObject<THREE.Group | null>}
          wheelSpinRefs={wheelSpinRefs}
          steeringWheelRef={steeringWheelRef as RefObject<THREE.Group | null>}
          leftWiperRef={leftWiperRef as RefObject<THREE.Group | null>}
          rightWiperRef={rightWiperRef as RefObject<THREE.Group | null>}
          headlightsOn={headlightsOn}
          highBeam={highBeam}
          isBraking={st.isBraking}
          isReversing={st.isReversing}
          leftSignalActive={(leftIndicator || hazardOn) && blinkOn}
          rightSignalActive={(rightIndicator || hazardOn) && blinkOn}
          damageLevel={st.damageLevel}
          isNight={isNight}
          hideRoofForCockpit={false}
        />
      </group>

      <TireEffects physicsRef={physicsRef} weatherPreset={weatherPreset} />
    </>
  );
}
