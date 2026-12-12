import React, { useCallback, useEffect, useImperativeHandle, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import * as THREE from 'three';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import { getCityBuildings, type BuildingPlacement } from '../city/BuildingLayoutData';
import { getTerrainHeight } from '../city/TerrainHeight';
import type { ReconstructionFrameState } from './ReconstructionTimeline';
import { computeZoneCameraOffset } from './VehicleOrientationHelper';
import type { ScreenshotCapture } from '../types/reconstruction';

export type ReconstructionCameraViewId =
  | 'cinematic'
  | 'aerial'
  | 'top_down'
  | 'front'
  | 'rear'
  | 'left_side'
  | 'right_side'
  | 'collision_closeup'
  | 'fortuner_damage'
  | 'mercedes_damage'
  | 'orbit';

export interface CameraViewOption {
  id: ReconstructionCameraViewId;
  label: string;
  shortLabel: string;
}

export const RECONSTRUCTION_CAMERA_VIEWS: CameraViewOption[] = [
  { id: 'cinematic', label: 'Stage-Driven Cinematic Director', shortLabel: 'Cinematic' },
  { id: 'aerial', label: 'Cinematic Aerial Overview', shortLabel: 'Aerial' },
  { id: 'top_down', label: 'Full-Scene Top-Down', shortLabel: 'Top-Down' },
  { id: 'front', label: 'Front Approach View', shortLabel: 'Front' },
  { id: 'rear', label: 'Rear Approach View', shortLabel: 'Rear' },
  { id: 'left_side', label: 'Left Lateral Elevation', shortLabel: 'Left' },
  { id: 'right_side', label: 'Right Lateral Elevation', shortLabel: 'Right' },
  { id: 'collision_closeup', label: 'Collision Point Close-Up', shortLabel: 'Impact' },
  { id: 'fortuner_damage', label: 'Fortuner Damage Inspection', shortLabel: 'Fortuner' },
  { id: 'mercedes_damage', label: 'Mercedes Damage Inspection', shortLabel: 'Mercedes' },
  { id: 'orbit', label: 'Free Orbit Investigation', shortLabel: 'Orbit' },
];

export interface ReconstructionCameraHandle {
  resetToView: (view: ReconstructionCameraViewId) => void;
  captureScreenshots: (views?: ReconstructionCameraViewId[]) => Promise<ScreenshotCapture[]>;
}

interface ReconstructionCameraControllerProps {
  activeView: ReconstructionCameraViewId;
  introActive: boolean;
  frameRef: React.MutableRefObject<ReconstructionFrameState>;
  onIntroFinished?: () => void;
  onCaptureModeChange?: (capturing: boolean) => void;
  onUserOrbitStart?: () => void;
}

let _cachedBuildings: BuildingPlacement[] | null = null;

function pushCameraClearOfBuildings(pos: THREE.Vector3, anchorY: number): void {
  if (!_cachedBuildings) _cachedBuildings = getCityBuildings();
  const minTerrY = getTerrainHeight(pos.x, pos.z) + 1.05;
  pos.y = Math.max(pos.y, minTerrY, anchorY + 1.05);

  const margin = 1.6;
  for (let i = 0; i < _cachedBuildings.length; i++) {
    const b = _cachedBuildings[i];
    if (pos.y > b.y + b.height + 1.5) continue;
    const hw = b.width * 0.5 + margin;
    const hd = b.depth * 0.5 + margin;
    const dx = pos.x - b.x;
    const dz = pos.z - b.z;
    if (Math.abs(dx) > hw + hd || Math.abs(dz) > hw + hd) continue;

    const cos = Math.cos(-b.rotY);
    const sin = Math.sin(-b.rotY);
    const lx = dx * cos - dz * sin;
    const lz = dx * sin + dz * cos;
    if (Math.abs(lx) < hw && Math.abs(lz) < hd) {
      const penX = hw - Math.abs(lx);
      const penZ = hd - Math.abs(lz);
      let pushX = lx;
      let pushZ = lz;
      if (penX < penZ) pushX = (lx >= 0 ? 1 : -1) * hw;
      else pushZ = (lz >= 0 ? 1 : -1) * hd;
      const wCos = Math.cos(b.rotY);
      const wSin = Math.sin(b.rotY);
      pos.x = b.x + pushX * wCos - pushZ * wSin;
      pos.z = b.z + pushX * wSin + pushZ * wCos;
    }
  }
}

function computeCinematicDirectorCamera(
  frame: ReconstructionFrameState,
): { pos: THREE.Vector3; target: THREE.Vector3 } {
  const poseA = frame.vehicles.vehicle_a;
  const poseB = frame.vehicles.vehicle_b;
  const cx = (poseA.position[0] + poseB.position[0]) * 0.5;
  const cy = (poseA.position[1] + poseB.position[1]) * 0.5;
  const cz = (poseA.position[2] + poseB.position[2]) * 0.5;
  const [ix, iy, iz] = frame.collisionPoint;
  const yaw = frame.collisionYaw;
  const fwd = new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw));
  const rgt = new THREE.Vector3(Math.cos(yaw), 0, -Math.sin(yaw));
  const dur = Math.max(1.0, frame.durationS);
  const u = THREE.MathUtils.clamp(frame.timeS / dur, 0, 1);

  switch (frame.phase) {
    case 'INITIAL_SCENE': {
      // Wide establishing shot gliding inward toward the carriageway
      const localU = THREE.MathUtils.clamp(u / 0.15, 0, 1);
      const dist = THREE.MathUtils.lerp(24, 17, localU);
      const height = THREE.MathUtils.lerp(14.5, 9.2, localU);
      return {
        pos: new THREE.Vector3(cx, cy + height, cz).addScaledVector(rgt, dist * 0.72).addScaledVector(fwd, -dist * 0.72),
        target: new THREE.Vector3(cx, cy + 0.85, cz),
      };
    }
    case 'PRE_IMPACT': {
      // Smooth dynamic lateral-rear tracking shot following closing vehicles
      const localU = THREE.MathUtils.clamp((u - 0.15) / 0.25, 0, 1);
      const sideDist = THREE.MathUtils.lerp(13.5, 9.8, localU);
      const backDist = THREE.MathUtils.lerp(11.5, 6.2, localU);
      return {
        pos: new THREE.Vector3(cx, cy + 4.0, cz).addScaledVector(rgt, sideDist).addScaledVector(fwd, -backDist),
        target: new THREE.Vector3(cx, cy + 0.9, cz),
      };
    }
    case 'COLLISION': {
      // Close-up collision framing anchored on contact point
      return {
        pos: new THREE.Vector3(ix, iy + 2.9, iz).addScaledVector(rgt, 6.4).addScaledVector(fwd, 4.4),
        target: new THREE.Vector3(ix, iy + 0.85, iz),
      };
    }
    case 'POST_IMPACT': {
      // Elevated post-impact separation view
      return {
        pos: new THREE.Vector3(cx, cy + 5.6, cz).addScaledVector(rgt, 10.2).addScaledVector(fwd, 5.2),
        target: new THREE.Vector3(cx, cy + 0.8, cz),
      };
    }
    case 'FINAL_POSITIONS': {
      // High-angle investigation overview of resting positions
      return {
        pos: new THREE.Vector3(cx, cy + 12.2, cz).addScaledVector(rgt, 11.5).addScaledVector(fwd, -10.5),
        target: new THREE.Vector3(cx, cy + 0.75, cz),
      };
    }
    case 'DAMAGE_INSPECTION':
    default: {
      // Smooth slow forensic orbit around the resting accident scene
      const localU = THREE.MathUtils.clamp((u - 0.85) / 0.15, 0, 1);
      const orbitAngle = THREE.MathUtils.lerp(0.6, 2.1, localU);
      const rad = 11.2;
      return {
        pos: new THREE.Vector3(
          cx + Math.cos(orbitAngle) * rad,
          cy + 4.2,
          cz + Math.sin(orbitAngle) * rad,
        ),
        target: new THREE.Vector3(cx, cy + 0.9, cz),
      };
    }
  }
}

function computeCameraTargetForView(
  view: ReconstructionCameraViewId,
  frame: ReconstructionFrameState,
): { pos: THREE.Vector3; target: THREE.Vector3 } {
  if (view === 'cinematic') {
    return computeCinematicDirectorCamera(frame);
  }

  const poseA = frame.vehicles.vehicle_a;
  const poseB = frame.vehicles.vehicle_b;
  const cx = (poseA.position[0] + poseB.position[0]) * 0.5;
  const cy = (poseA.position[1] + poseB.position[1]) * 0.5;
  const cz = (poseA.position[2] + poseB.position[2]) * 0.5;
  const yaw = frame.collisionYaw;
  const fwd = new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw));
  const rgt = new THREE.Vector3(Math.cos(yaw), 0, -Math.sin(yaw));

  switch (view) {
    case 'top_down':
      return {
        pos: new THREE.Vector3(cx, cy + 24, cz + 0.01),
        target: new THREE.Vector3(cx, cy, cz),
      };
    case 'front':
      return {
        pos: new THREE.Vector3(cx, cy + 3.2, cz).addScaledVector(fwd, 15).addScaledVector(rgt, 2.5),
        target: new THREE.Vector3(cx, cy + 0.9, cz),
      };
    case 'rear':
      return {
        pos: new THREE.Vector3(cx, cy + 3.4, cz).addScaledVector(fwd, -15).addScaledVector(rgt, -2.5),
        target: new THREE.Vector3(cx, cy + 0.9, cz),
      };
    case 'left_side':
      return {
        pos: new THREE.Vector3(cx, cy + 3.0, cz).addScaledVector(rgt, -14.5),
        target: new THREE.Vector3(cx, cy + 0.85, cz),
      };
    case 'right_side':
      return {
        pos: new THREE.Vector3(cx, cy + 3.0, cz).addScaledVector(rgt, 14.5),
        target: new THREE.Vector3(cx, cy + 0.85, cz),
      };
    case 'collision_closeup':
      return {
        pos: new THREE.Vector3(cx, cy + 2.8, cz).addScaledVector(rgt, 6.2).addScaledVector(fwd, 4.8),
        target: new THREE.Vector3(cx, cy + 0.8, cz),
      };
    case 'fortuner_damage': {
      const p = poseA.position;
      const [ox, oy, oz] = computeZoneCameraOffset(
        poseA.primaryDamageZone,
        poseA.yaw,
        'rear_bumper',
      );
      return {
        pos: new THREE.Vector3(p[0] + ox, Math.max(p[1] + oy, cy + 1.55), p[2] + oz),
        target: new THREE.Vector3(p[0], p[1] + 0.88, p[2]),
      };
    }
    case 'mercedes_damage': {
      const p = poseB.position;
      const [ox, oy, oz] = computeZoneCameraOffset(
        poseB.primaryDamageZone,
        poseB.yaw,
        'front_bumper',
      );
      return {
        pos: new THREE.Vector3(p[0] + ox, Math.max(p[1] + oy, cy + 1.55), p[2] + oz),
        target: new THREE.Vector3(p[0], p[1] + 0.88, p[2]),
      };
    }
    case 'aerial':
    case 'orbit':
    default:
      return {
        pos: new THREE.Vector3(cx, cy + 10.5, cz).addScaledVector(rgt, 13.5).addScaledVector(fwd, -13.5),
        target: new THREE.Vector3(cx, cy + 0.7, cz),
      };
  }
}

export const ReconstructionCameraController = React.forwardRef<
  ReconstructionCameraHandle,
  ReconstructionCameraControllerProps
>(({ activeView, introActive, frameRef, onIntroFinished, onCaptureModeChange, onUserOrbitStart }, ref) => {
  const { camera, gl, scene } = useThree();
  const orbitRef = useRef<OrbitControlsImpl | null>(null);
  const desiredPos = useRef(new THREE.Vector3());
  const desiredTarget = useRef(new THREE.Vector3());
  const snapping = useRef(true);
  const introElapsed = useRef(0);

  useEffect(() => {
    if (introActive) {
      introElapsed.current = 0;
    }
  }, [introActive]);

  const applyImmediateView = useCallback(
    (view: ReconstructionCameraViewId) => {
      const { pos, target } = computeCameraTargetForView(view, frameRef.current);
      pushCameraClearOfBuildings(pos, frameRef.current.collisionPoint[1]);
      desiredPos.current.copy(pos);
      desiredTarget.current.copy(target);
      camera.position.copy(pos);
      if (orbitRef.current) {
        orbitRef.current.target.copy(target);
        orbitRef.current.update();
      } else {
        camera.lookAt(target);
      }
    },
    [camera, frameRef],
  );

  useEffect(() => {
    if (activeView !== 'orbit') {
      snapping.current = true;
    }
  }, [activeView]);

  // Initial snap when mounting reconstruction mode
  useEffect(() => {
    applyImmediateView(activeView);
    snapping.current = false;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useImperativeHandle(
    ref,
    () => ({
      resetToView(view: ReconstructionCameraViewId) {
        snapping.current = true;
        applyImmediateView(view);
      },
      async captureScreenshots(views?: ReconstructionCameraViewId[]): Promise<ScreenshotCapture[]> {
        const list: ReconstructionCameraViewId[] = views ?? [
          'aerial',
          'top_down',
          'front',
          'rear',
          'left_side',
          'collision_closeup',
          'fortuner_damage',
          'mercedes_damage',
        ];
        const savedPos = camera.position.clone();
        const savedTarget = orbitRef.current ? orbitRef.current.target.clone() : new THREE.Vector3();
        const captures: ScreenshotCapture[] = [];

        onCaptureModeChange?.(true);
        await new Promise((r) => requestAnimationFrame(r));

        try {
          for (const viewId of list) {
            const meta = RECONSTRUCTION_CAMERA_VIEWS.find((v) => v.id === viewId);
            const { pos, target } = computeCameraTargetForView(viewId, frameRef.current);
            pushCameraClearOfBuildings(pos, frameRef.current.collisionPoint[1]);
            camera.position.copy(pos);
            camera.lookAt(target);
            if (orbitRef.current) {
              orbitRef.current.target.copy(target);
              orbitRef.current.update();
            }
            camera.updateMatrixWorld();
            gl.render(scene, camera);
            const dataUrl = gl.domElement.toDataURL('image/png');
            if (dataUrl && dataUrl.startsWith('data:image/png;base64,')) {
              captures.push({
                view_name: meta?.label ?? viewId,
                caption: `${meta?.label ?? viewId} at timeline t=${frameRef.current.timeS.toFixed(1)}s (${frameRef.current.phaseLabel}).`,
                data_url: dataUrl,
              });
            }
          }
        } finally {
          camera.position.copy(savedPos);
          if (orbitRef.current) {
            orbitRef.current.target.copy(savedTarget);
            orbitRef.current.update();
          }
          gl.render(scene, camera);
          onCaptureModeChange?.(false);
        }
        return captures;
      },
    }),
    [applyImmediateView, camera, frameRef, gl, onCaptureModeChange, scene],
  );

  useFrame((_, delta) => {
    const frame = frameRef.current;
    if (introActive) {
      // Brief 1.5s Stage-1 establishing glide that hands off right as Pre-Impact begins
      introElapsed.current += Math.min(delta, 0.05);
      const t = introElapsed.current;
      const duration = 1.5;
      const { pos, target } = computeCinematicDirectorCamera(frame);
      pushCameraClearOfBuildings(pos, frame.collisionPoint[1]);

      const alpha = 1 - Math.exp(-delta * 5.0);
      camera.position.lerp(pos, alpha);
      if (orbitRef.current) {
        orbitRef.current.target.lerp(target, alpha);
        orbitRef.current.update();
      } else {
        camera.lookAt(target);
      }
      if (t >= duration) {
        onIntroFinished?.();
      }
      return;
    }

    if (activeView !== 'orbit') {
      const { pos, target } = computeCameraTargetForView(activeView, frame);
      pushCameraClearOfBuildings(pos, frame.collisionPoint[1]);
      desiredPos.current.copy(pos);
      desiredTarget.current.copy(target);

      const alpha = 1 - Math.exp(-delta * (activeView === 'cinematic' ? 4.2 : 6.5));
      camera.position.lerp(desiredPos.current, alpha);
      if (orbitRef.current) {
        orbitRef.current.target.lerp(desiredTarget.current, alpha);
        orbitRef.current.update();
      } else {
        camera.lookAt(desiredTarget.current);
      }
      if (snapping.current && camera.position.distanceTo(desiredPos.current) < 0.08) {
        snapping.current = false;
      }
    } else if (orbitRef.current) {
      const minCamY = getTerrainHeight(camera.position.x, camera.position.z) + 0.85;
      if (camera.position.y < minCamY) {
        camera.position.y = minCamY;
      }
      orbitRef.current.update();
    }
  });

  return (
    <OrbitControls
      ref={orbitRef}
      makeDefault
      enableDamping
      dampingFactor={0.08}
      enablePan
      maxPolarAngle={Math.PI / 2 - 0.03}
      minDistance={3.2}
      maxDistance={120}
      onStart={() => {
        if (activeView === 'cinematic' || activeView === 'aerial') {
          onUserOrbitStart?.();
        }
      }}
    />
  );
});

ReconstructionCameraController.displayName = 'ReconstructionCameraController';
