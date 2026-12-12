import { useEffect, useMemo, useRef } from 'react';
import { OrbitControls } from '@react-three/drei';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import { getCityBuildings } from '../city/BuildingLayoutData';
import { getPrecomputedRoadCurves } from '../city/RoadNetworkData';
import { getTerrainHeight, WATER_SURFACE_Y } from '../city/TerrainHeight';
import { CAMERA_MODE_PRESETS, type CameraModeId } from './CameraModes';

export interface CameraGoal {
  position: [number, number, number];
  target: [number, number, number];
  fov: number;
  minDistance: number;
  maxDistance: number;
  maxPolarAngle: number;
  nonce: number;
}

interface CameraControllerProps {
  mode: CameraModeId;
  goal: CameraGoal;
  cameraSpeed: number;
  interactionTool: 'rotate' | 'pan';
  isAutoPlaying: boolean;
}

const _forward = new THREE.Vector3();
const _right = new THREE.Vector3();
const _move = new THREE.Vector3();
const _desiredPos = new THREE.Vector3();
const _desiredTarget = new THREE.Vector3();
const _followPos = new THREE.Vector3();
const _followLook = new THREE.Vector3();

function resolveBuildingCollision(
  x: number,
  z: number,
  buildings: ReturnType<typeof getCityBuildings>,
  playerRadius = 1.6
): [number, number] {
  let outX = x;
  let outZ = z;
  for (let i = 0; i < buildings.length; i++) {
    const b = buildings[i];
    const halfW = b.width * 0.5 + playerRadius;
    const halfD = b.depth * 0.5 + playerRadius;

    // Transform candidate into building's local horizontal space
    const dx = outX - b.x;
    const dz = outZ - b.z;
    if (Math.abs(dx) > halfW + halfD || Math.abs(dz) > halfW + halfD) {
      continue;
    }
    const cos = Math.cos(-b.rotY);
    const sin = Math.sin(-b.rotY);
    const lx = dx * cos - dz * sin;
    const lz = dx * sin + dz * cos;

    if (Math.abs(lx) < halfW && Math.abs(lz) < halfD) {
      const penX = halfW - Math.abs(lx);
      const penZ = halfD - Math.abs(lz);
      let pushLx = lx;
      let pushLz = lz;
      if (penX < penZ) {
        pushLx = lx >= 0 ? halfW : -halfW;
      } else {
        pushLz = lz >= 0 ? halfD : -halfD;
      }
      const wCos = Math.cos(b.rotY);
      const wSin = Math.sin(b.rotY);
      outX = b.x + pushLx * wCos - pushLz * wSin;
      outZ = b.z + pushLx * wSin + pushLz * wCos;
    }
  }
  return [outX, outZ];
}

export function CameraController({
  mode,
  goal,
  cameraSpeed,
  interactionTool,
  isAutoPlaying,
}: CameraControllerProps) {
  const controlsRef = useRef<OrbitControlsImpl | null>(null);
  const { camera } = useThree();
  const pressedKeysRef = useRef<Set<string>>(new Set());
  const isTransitioningRef = useRef(true);
  const lastNonceRef = useRef(-1);
  const followProgressRef = useRef(0.18);
  const cinematicPhaseRef = useRef(0);

  const buildings = useMemo(() => getCityBuildings(), []);

  // Follow-path spline along the NH-65 / Central Flyover corridor
  const followCurve = useMemo(() => {
    const curves = getPrecomputedRoadCurves();
    const highway = curves.find((c) => c.def.id === 'nh-main-corridor');
    return highway?.curve ?? curves[0].curve;
  }, []);

  // Closed cinematic camera tour spline around flyovers, CBD skyline, lake & hills
  const cinematicCurve = useMemo(() => {
    return new THREE.CatmullRomCurve3(
      [
        new THREE.Vector3(-370, 74, -310),
        new THREE.Vector3(-460, 115, 220),
        new THREE.Vector3(-120, 68, 420),
        new THREE.Vector3(490, 56, 170),
        new THREE.Vector3(460, 88, -330),
        new THREE.Vector3(10, 125, -540),
      ],
      true,
      'catmullrom',
      0.5
    );
  }, []);

  const preset = CAMERA_MODE_PRESETS[mode];

  useEffect(() => {
    if (goal.nonce !== lastNonceRef.current) {
      lastNonceRef.current = goal.nonce;
      isTransitioningRef.current = true;
      if (mode === 'follow') {
        followProgressRef.current = 0.22;
      }
      if (mode === 'cinematic') {
        cinematicPhaseRef.current = 0;
      }
    }
  }, [goal, mode]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (
        event.target instanceof HTMLInputElement ||
        event.target instanceof HTMLSelectElement ||
        event.target instanceof HTMLTextAreaElement
      ) {
        return;
      }
      const code = event.code;
      if (
        code === 'KeyW' ||
        code === 'KeyA' ||
        code === 'KeyS' ||
        code === 'KeyD' ||
        code === 'KeyQ' ||
        code === 'KeyE' ||
        code === 'Space' ||
        code === 'ShiftLeft' ||
        code === 'ShiftRight'
      ) {
        pressedKeysRef.current.add(code);
        isTransitioningRef.current = false;
      }
    };

    const handleKeyUp = (event: KeyboardEvent) => {
      pressedKeysRef.current.delete(event.code);
    };

    const handleBlur = () => {
      pressedKeysRef.current.clear();
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    window.addEventListener('blur', handleBlur);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
      window.removeEventListener('blur', handleBlur);
    };
  }, []);

  useFrame((_, rawDelta) => {
    const controls = controlsRef.current;
    if (!controls) return;

    const delta = Math.min(rawDelta, 0.05);

    // 1. Smoothly transition between camera modes or district targets
    if (isTransitioningRef.current) {
      const dampLambda = 4.8;
      _desiredPos.set(...goal.position);
      _desiredTarget.set(...goal.target);

      const alpha = 1 - Math.exp(-dampLambda * delta);
      camera.position.lerp(_desiredPos, alpha);
      controls.target.lerp(_desiredTarget, alpha);

      if (camera instanceof THREE.PerspectiveCamera) {
        if (Math.abs(camera.fov - goal.fov) > 0.05) {
          camera.fov = THREE.MathUtils.lerp(camera.fov, goal.fov, alpha);
          camera.updateProjectionMatrix();
        }
      }

      if (
        camera.position.distanceTo(_desiredPos) < 0.35 &&
        controls.target.distanceTo(_desiredTarget) < 0.35
      ) {
        camera.position.copy(_desiredPos);
        controls.target.copy(_desiredTarget);
        isTransitioningRef.current = false;
      }
      controls.update();
      return;
    }

    // 2. Follow-Path Camera (smooth autonomous highway/road corridor glide, pauseable)
    const keys = pressedKeysRef.current;
    if (mode === 'follow' && isAutoPlaying && keys.size === 0) {
      followProgressRef.current =
        (followProgressRef.current + delta * 0.014 * cameraSpeed) % 0.88;
      if (followProgressRef.current < 0.1) followProgressRef.current = 0.1;

      const t = followProgressRef.current;
      const lookT = Math.min(0.98, t + 0.06);
      followCurve.getPointAt(t, _followPos);
      followCurve.getPointAt(lookT, _followLook);

      _followPos.y += 12.5;
      _followLook.y += 5.5;

      const smooth = 1 - Math.exp(-3.5 * delta);
      camera.position.lerp(_followPos, smooth);
      controls.target.lerp(_followLook, smooth);
      controls.update();
      return;
    }

    // 3. Cinematic Camera Tour (smooth architectural skyline & flyover sweep)
    if (mode === 'cinematic' && isAutoPlaying && keys.size === 0) {
      cinematicPhaseRef.current =
        (cinematicPhaseRef.current + delta * 0.012 * cameraSpeed) % 1;
      cinematicCurve.getPointAt(cinematicPhaseRef.current, _followPos);
      _followLook.set(-10, 26, -70);

      const smooth = 1 - Math.exp(-2.8 * delta);
      camera.position.lerp(_followPos, smooth);
      controls.target.lerp(_followLook, smooth);
      controls.update();
      return;
    }

    // 4. Manual WASD / QE / Shift navigation with terrain & building collision
    if (keys.size > 0) {
      const boost =
        keys.has('ShiftLeft') || keys.has('ShiftRight') ? 2.4 : 1.0;
      const baseSpeed = mode === 'street' ? 16 : 105;
      const speed = baseSpeed * cameraSpeed * boost * delta;

      camera.getWorldDirection(_forward);
      _forward.y = 0;
      if (_forward.lengthSq() > 1e-6) {
        _forward.normalize();
      } else {
        _forward.set(0, 0, -1);
      }
      _right.crossVectors(_forward, camera.up).normalize();
      _move.set(0, 0, 0);

      if (keys.has('KeyW')) _move.add(_forward);
      if (keys.has('KeyS')) _move.sub(_forward);
      if (keys.has('KeyD')) _move.add(_right);
      if (keys.has('KeyA')) _move.sub(_right);
      if (mode !== 'street') {
        if (keys.has('KeyE') || keys.has('Space')) _move.y += 1;
        if (keys.has('KeyQ')) _move.y -= 1;
      }

      if (_move.lengthSq() > 0) {
        _move.normalize().multiplyScalar(speed);
        let nextX = THREE.MathUtils.clamp(
          camera.position.x + _move.x,
          -1420,
          1420
        );
        let nextZ = THREE.MathUtils.clamp(
          camera.position.z + _move.z,
          -1420,
          1420
        );

        if (mode === 'street') {
          [nextX, nextZ] = resolveBuildingCollision(nextX, nextZ, buildings);
        }

        const deltaX = nextX - camera.position.x;
        const deltaZ = nextZ - camera.position.z;
        camera.position.x = nextX;
        camera.position.z = nextZ;
        controls.target.x += deltaX;
        controls.target.z += deltaZ;

        if (mode === 'street') {
          const groundY = Math.max(
            WATER_SURFACE_Y + 0.5,
            getTerrainHeight(nextX, nextZ)
          );
          const eyeY = groundY + 1.75;
          const dy = eyeY - camera.position.y;
          camera.position.y = eyeY;
          controls.target.y += dy;
        } else {
          camera.position.y += _move.y;
          controls.target.y += _move.y;
          const minAirY = Math.max(
            WATER_SURFACE_Y + 2.0,
            getTerrainHeight(nextX, nextZ) + 2.0
          );
          if (camera.position.y < minAirY) {
            const lift = minAirY - camera.position.y;
            camera.position.y += lift;
            controls.target.y += lift;
          }
        }
      }
    }

    controls.update();
  });

  return (
    <OrbitControls
      ref={controlsRef}
      makeDefault
      enableDamping
      dampingFactor={0.07}
      rotateSpeed={mode === 'street' ? 0.55 : 0.75}
      zoomSpeed={1.0}
      panSpeed={0.9}
      minDistance={preset.minDistance}
      maxDistance={preset.maxDistance}
      maxPolarAngle={preset.maxPolarAngle}
      screenSpacePanning={false}
      mouseButtons={{
        LEFT:
          interactionTool === 'pan' ? THREE.MOUSE.PAN : THREE.MOUSE.ROTATE,
        MIDDLE: THREE.MOUSE.DOLLY,
        RIGHT: THREE.MOUSE.PAN,
      }}
      onStart={() => {
        isTransitioningRef.current = false;
      }}
    />
  );
}
