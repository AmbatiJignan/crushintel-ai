import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ContactShadows } from '@react-three/drei';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { VehicleModelLoader } from '../components/vehicles/VehicleModelLoader';
import { DamageOverlayRig } from './DamageOverlayRig';
import { ReconstructionEvidenceOverlay } from './ReconstructionEvidenceOverlay';
import {
  ReconstructionCameraController,
  type ReconstructionCameraHandle,
  type ReconstructionCameraViewId,
} from './ReconstructionCameraController';
import {
  computeReconstructionFrame,
  precomputeReconstructionContext,
  type ReconstructionFrameState,
} from './ReconstructionTimeline';
import type {
  DamageObservationRef,
  ReconstructionPayload,
  TimelinePhaseName,
  VehicleReconstructionSpec,
} from '../types/reconstruction';

interface ReconstructionVehicleRigProps {
  spec: VehicleReconstructionSpec;
  visible: boolean;
  showDamageOverlays: boolean;
  showCallouts: boolean;
  selectedImageId: string | null;
  onSelectObservation: (obs: DamageObservationRef) => void;
  groupRef: React.RefObject<THREE.Group | null>;
  chassisTiltRef: React.RefObject<THREE.Group | null>;
  flSteerRef: React.RefObject<THREE.Group | null>;
  frSteerRef: React.RefObject<THREE.Group | null>;
  wheelSpinRefs: React.RefObject<Array<THREE.Group | null>>;
  steeringWheelRef: React.RefObject<THREE.Group | null>;
  isBraking: boolean;
  hazardOn: boolean;
  highlightDamage: boolean;
  damageActive: boolean;
  isNight: boolean;
}

const ReconstructionVehicleRig: React.FC<ReconstructionVehicleRigProps> = ({
  spec,
  visible,
  showDamageOverlays,
  showCallouts,
  selectedImageId,
  onSelectObservation,
  groupRef,
  chassisTiltRef,
  flSteerRef,
  frSteerRef,
  wheelSpinRefs,
  steeringWheelRef,
  isBraking,
  hazardOn,
  highlightDamage,
  damageActive,
  isNight,
}) => {
  const maxSeverityLevel = useMemo(() => {
    if (!damageActive || spec.damage_observations.length === 0) return 0;
    const ranks = spec.damage_observations.map((o) =>
      o.severity === 'severe' ? 3 : o.severity === 'moderate' ? 2 : 1,
    );
    return Math.max(...ranks, 1);
  }, [damageActive, spec.damage_observations]);

  return (
    <group ref={groupRef} visible={visible} name={`reconstruction-${spec.vehicle_id}`}>
      <VehicleModelLoader
        vehicleId={spec.model}
        chassisTiltRef={chassisTiltRef}
        flSteerRef={flSteerRef}
        frSteerRef={frSteerRef}
        wheelSpinRefs={wheelSpinRefs}
        steeringWheelRef={steeringWheelRef}
        headlightsOn
        highBeam={false}
        isBraking={isBraking}
        isReversing={false}
        leftSignalActive={hazardOn}
        rightSignalActive={hazardOn}
        damageLevel={maxSeverityLevel}
        damageObservations={spec.damage_observations}
        damageActive={damageActive}
        isNight={isNight}
      />
      {showDamageOverlays && (
        <DamageOverlayRig
          model={spec.model}
          observations={spec.damage_observations}
          active={highlightDamage}
          showCallouts={showCallouts}
          selectedImageId={selectedImageId}
          onSelectObservation={onSelectObservation}
        />
      )}
    </group>
  );
};

const DUST_OFFSETS: ReadonlyArray<[number, number, number]> = [
  [0.6, 0.25, 0.4],
  [-0.7, 0.3, -0.35],
  [0.2, 0.42, -0.65],
  [-0.35, 0.2, 0.72],
  [0.85, 0.35, -0.15],
  [-0.8, 0.32, 0.2],
];

const RestrainedImpactDust: React.FC<{
  position: [number, number, number];
  frameRef: React.MutableRefObject<ReconstructionFrameState>;
}> = ({ position, frameRef }) => {
  const sparkRef = useRef<THREE.Mesh | null>(null);
  const sparkMatRef = useRef<THREE.MeshBasicMaterial | null>(null);
  const puffGroupRef = useRef<THREE.Group | null>(null);
  const puffMatRef = useRef<THREE.MeshStandardMaterial | null>(null);

  useFrame(() => {
    const pulse01 = frameRef.current.impactPulse01;
    const scale = 0.7 + pulse01 * 1.45;
    const opacity = 0.22 * Math.sin(pulse01 * Math.PI);

    if (sparkRef.current && sparkMatRef.current) {
      const showSpark = pulse01 > 0.15 && pulse01 < 0.65;
      sparkRef.current.visible = showSpark;
      if (showSpark) {
        const s = (0.28 + pulse01 * 0.25) / 0.28;
        sparkRef.current.scale.setScalar(s);
        sparkMatRef.current.opacity = 0.35 * (1 - pulse01);
      }
    }
    if (puffGroupRef.current && puffMatRef.current) {
      puffGroupRef.current.scale.setScalar(scale);
      puffGroupRef.current.position.y = pulse01 * 0.28;
      puffMatRef.current.opacity = Math.max(0.04, opacity);
    }
  });

  return (
    <group position={position}>
      {/* Subtle contact spark/energy flash */}
      <mesh ref={sparkRef} position={[0, 0.65, 0]} visible={false}>
        <sphereGeometry args={[0.28, 12, 12]} />
        <meshBasicMaterial ref={sparkMatRef} color="#fdba74" transparent opacity={0.3} />
      </mesh>
      {/* Subtle dust puffs at road level */}
      <group ref={puffGroupRef}>
        {DUST_OFFSETS.map(([ox, oy, oz], idx) => (
          <mesh key={idx} position={[ox, oy, oz]}>
            <sphereGeometry args={[0.38, 10, 10]} />
            <meshStandardMaterial
              ref={idx === 0 ? puffMatRef : undefined}
              color="#cbd5e1"
              roughness={1}
              transparent
              opacity={0.14}
              depthWrite={false}
            />
          </mesh>
        ))}
      </group>
    </group>
  );
};

export interface ReconstructionSceneProps {
  payload: ReconstructionPayload;
  timelineSeek: { timeS: number; nonce: number };
  durationSeconds?: number;
  isPlaying: boolean;
  playbackSpeed: number;
  activeView: ReconstructionCameraViewId;
  introActive: boolean;
  onIntroFinished: () => void;
  onUserOrbitStart?: () => void;
  showVehicleA: boolean;
  showVehicleB: boolean;
  showPaths: boolean;
  showMarkers: boolean;
  showDamageOverlays: boolean;
  selectedImageId: string | null;
  cameraRef: React.RefObject<ReconstructionCameraHandle | null>;
  onSelectObservation: (obs: DamageObservationRef) => void;
  onTimeUpdate: (
    timeS: number,
    phase: TimelinePhaseName,
    phaseLabel: string,
    minClearanceM: number,
  ) => void;
  onPlaybackEnded: () => void;
}

export const ReconstructionScene: React.FC<ReconstructionSceneProps> = ({
  payload,
  timelineSeek,
  durationSeconds,
  isPlaying,
  playbackSpeed,
  activeView,
  introActive,
  onIntroFinished,
  onUserOrbitStart,
  showVehicleA,
  showVehicleB,
  showPaths,
  showMarkers,
  showDamageOverlays,
  selectedImageId,
  cameraRef,
  onSelectObservation,
  onTimeUpdate,
  onPlaybackEnded,
}) => {
  const [capturingScreenshots, setCapturingScreenshots] = useState(false);

  const reconContext = useMemo(
    () => precomputeReconstructionContext(payload, durationSeconds),
    [payload, durationSeconds],
  );

  const initialFrame = useMemo(
    () => computeReconstructionFrame(payload, timelineSeek.timeS, durationSeconds, reconContext),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [payload, durationSeconds, reconContext],
  );
  const frameRef = useRef<ReconstructionFrameState>(initialFrame);
  const timeRef = useRef<number>(timelineSeek.timeS);
  const lastSeekNonceRef = useRef<number>(timelineSeek.nonce);
  const hudSyncAccumRef = useRef(0);
  const [damageActive, setDamageActive] = useState<boolean>(initialFrame.damageActive);
  const damageActiveRef = useRef<boolean>(initialFrame.damageActive);
  const [impactActive, setImpactActive] = useState<boolean>(initialFrame.impactActive);
  const impactActiveRef = useRef<boolean>(initialFrame.impactActive);
  const [phaseKey, setPhaseKey] = useState<TimelinePhaseName>(initialFrame.phase);
  const phaseKeyRef = useRef<TimelinePhaseName>(initialFrame.phase);

  // Vehicle A refs
  const groupARef = useRef<THREE.Group | null>(null);
  const chassisTiltARef = useRef<THREE.Group | null>(null);
  const flSteerARef = useRef<THREE.Group | null>(null);
  const frSteerARef = useRef<THREE.Group | null>(null);
  const wheelSpinARefs = useRef<Array<THREE.Group | null>>([null, null, null, null]);
  const steeringWheelARef = useRef<THREE.Group | null>(null);

  // Vehicle B refs
  const groupBRef = useRef<THREE.Group | null>(null);
  const chassisTiltBRef = useRef<THREE.Group | null>(null);
  const flSteerBRef = useRef<THREE.Group | null>(null);
  const frSteerBRef = useRef<THREE.Group | null>(null);
  const wheelSpinBRefs = useRef<Array<THREE.Group | null>>([null, null, null, null]);
  const steeringWheelBRef = useRef<THREE.Group | null>(null);

  const specA = reconContext.specA;
  const specB = reconContext.specB;

  useEffect(() => {
    if (lastSeekNonceRef.current !== timelineSeek.nonce) {
      lastSeekNonceRef.current = timelineSeek.nonce;
      timeRef.current = timelineSeek.timeS;
      const snapped = computeReconstructionFrame(
        payload,
        timelineSeek.timeS,
        durationSeconds,
        reconContext,
      );
      frameRef.current = snapped;
      if (snapped.damageActive !== damageActiveRef.current) {
        damageActiveRef.current = snapped.damageActive;
        setDamageActive(snapped.damageActive);
      }
      if (snapped.impactActive !== impactActiveRef.current) {
        impactActiveRef.current = snapped.impactActive;
        setImpactActive(snapped.impactActive);
      }
      if (snapped.phase !== phaseKeyRef.current) {
        phaseKeyRef.current = snapped.phase;
        setPhaseKey(snapped.phase);
      }
      onTimeUpdate(timelineSeek.timeS, snapped.phase, snapped.phaseLabel, snapped.minClearanceM);
      applyPoseToGroup(
        groupARef.current,
        chassisTiltARef.current,
        flSteerARef.current,
        frSteerARef.current,
        wheelSpinARefs.current,
        snapped.vehicles.vehicle_a,
      );
      applyPoseToGroup(
        groupBRef.current,
        chassisTiltBRef.current,
        flSteerBRef.current,
        frSteerBRef.current,
        wheelSpinBRefs.current,
        snapped.vehicles.vehicle_b,
      );
    }
  }, [onTimeUpdate, payload, timelineSeek, durationSeconds, reconContext]);

  useFrame((_, delta) => {
    const duration = reconContext.durationS;
    if (isPlaying) {
      const nextT = timeRef.current + Math.min(delta, 0.05) * playbackSpeed;
      if (nextT >= duration) {
        timeRef.current = duration;
        const endFrame = computeReconstructionFrame(payload, duration, durationSeconds, reconContext);
        frameRef.current = endFrame;
        onTimeUpdate(duration, endFrame.phase, endFrame.phaseLabel, endFrame.minClearanceM);
        onPlaybackEnded();
      } else {
        timeRef.current = nextT;
        hudSyncAccumRef.current += delta;
        if (hudSyncAccumRef.current >= 0.1) {
          hudSyncAccumRef.current = 0;
          onTimeUpdate(
            nextT,
            frameRef.current.phase,
            frameRef.current.phaseLabel,
            frameRef.current.minClearanceM,
          );
        }
      }
    }

    const frame = computeReconstructionFrame(
      payload,
      timeRef.current,
      durationSeconds,
      reconContext,
    );
    frameRef.current = frame;
    if (frame.damageActive !== damageActiveRef.current) {
      damageActiveRef.current = frame.damageActive;
      setDamageActive(frame.damageActive);
    }
    if (frame.impactActive !== impactActiveRef.current) {
      impactActiveRef.current = frame.impactActive;
      setImpactActive(frame.impactActive);
    }
    if (frame.phase !== phaseKeyRef.current) {
      phaseKeyRef.current = frame.phase;
      setPhaseKey(frame.phase);
    }

    applyPoseToGroup(
      groupARef.current,
      chassisTiltARef.current,
      flSteerARef.current,
      frSteerARef.current,
      wheelSpinARefs.current,
      frame.vehicles.vehicle_a,
    );
    applyPoseToGroup(
      groupBRef.current,
      chassisTiltBRef.current,
      flSteerBRef.current,
      frSteerBRef.current,
      wheelSpinBRefs.current,
      frame.vehicles.vehicle_b,
    );
  });

  const isNight = (payload.road_scene.weather.value || '').toLowerCase().includes('night');
  const frameNow = frameRef.current;
  const [cx, cy, cz] = frameNow.collisionPoint;
  void phaseKey;

  return (
    <group name="crushintel-reconstruction-scene">
      <ReconstructionCameraController
        ref={cameraRef}
        activeView={activeView}
        introActive={introActive}
        frameRef={frameRef}
        onIntroFinished={onIntroFinished}
        onCaptureModeChange={setCapturingScreenshots}
        onUserOrbitStart={onUserOrbitStart}
      />

      {/* Grounded contact shadows anchored at accident zone */}
      <ContactShadows
        position={[cx, cy + 0.015, cz]}
        opacity={0.42}
        scale={46}
        blur={1.8}
        far={6}
        resolution={256}
        frames={1}
      />

      {/* Restrained dust & impact pulse during COLLISION stage only */}
      {impactActive && (
        <>
          <group position={[cx, cy + 0.14, cz]}>
            <mesh rotation={[-Math.PI / 2, 0, 0]}>
              <ringGeometry args={[2.1, 3.1, 48]} />
              <meshBasicMaterial color="#fb923c" transparent opacity={0.28} />
            </mesh>
          </group>
          <RestrainedImpactDust position={[cx, cy, cz]} frameRef={frameRef} />
        </>
      )}

      <ReconstructionVehicleRig
        spec={specA}
        visible={showVehicleA}
        showDamageOverlays={showDamageOverlays}
        showCallouts={!capturingScreenshots}
        selectedImageId={selectedImageId}
        onSelectObservation={onSelectObservation}
        groupRef={groupARef}
        chassisTiltRef={chassisTiltARef}
        flSteerRef={flSteerARef}
        frSteerRef={frSteerARef}
        wheelSpinRefs={wheelSpinARefs}
        steeringWheelRef={steeringWheelARef}
        isBraking={frameNow.vehicles.vehicle_a.isBraking}
        hazardOn={frameNow.vehicles.vehicle_a.hazardOn}
        highlightDamage={frameNow.vehicles.vehicle_a.highlightDamage}
        damageActive={damageActive}
        isNight={isNight}
      />

      <ReconstructionVehicleRig
        spec={specB}
        visible={showVehicleB}
        showDamageOverlays={showDamageOverlays}
        showCallouts={!capturingScreenshots}
        selectedImageId={selectedImageId}
        onSelectObservation={onSelectObservation}
        groupRef={groupBRef}
        chassisTiltRef={chassisTiltBRef}
        flSteerRef={flSteerBRef}
        frSteerRef={frSteerBRef}
        wheelSpinRefs={wheelSpinBRefs}
        steeringWheelRef={steeringWheelBRef}
        isBraking={frameNow.vehicles.vehicle_b.isBraking}
        hazardOn={frameNow.vehicles.vehicle_b.hazardOn}
        highlightDamage={frameNow.vehicles.vehicle_b.highlightDamage}
        damageActive={damageActive}
        isNight={isNight}
      />

      <ReconstructionEvidenceOverlay
        payload={payload}
        frame={frameNow}
        showPaths={showPaths}
        showMarkers={showMarkers}
      />
    </group>
  );
};

function applyPoseToGroup(
  group: THREE.Group | null,
  chassisTilt: THREE.Group | null,
  flSteer: THREE.Group | null,
  frSteer: THREE.Group | null,
  wheelSpins: Array<THREE.Object3D | null>,
  pose: ReconstructionFrameState['vehicles']['vehicle_a'],
) {
  if (!group) return;
  group.position.set(pose.position[0], pose.position[1], pose.position[2]);
  group.rotation.set(0, pose.yaw, 0);
  if (chassisTilt) {
    chassisTilt.rotation.x = pose.pitch + pose.chassisPitchRad;
  }
  if (flSteer) flSteer.rotation.y = pose.steerRad;
  if (frSteer) frSteer.rotation.y = pose.steerRad;
  for (const w of wheelSpins) {
    if (w) w.rotation.x = pose.wheelSpinRad;
  }
}
