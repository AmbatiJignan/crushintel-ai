import { useEffect, useMemo, useRef, type RefObject } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import type { WeatherPresetId } from '../../city/CityConfig';
import type { VehiclePhysicsState } from '../../physics/VehiclePhysics';
import { VEHICLE_CATALOG } from '../../vehicles/VehicleCatalog';

interface TireEffectsProps {
  physicsRef: RefObject<VehiclePhysicsState>;
  weatherPreset: WeatherPresetId;
}

const MAX_SKID_MARKS = 260;
const MAX_SMOKE_PUFFS = 64;

/**
 * Renders dynamic rear-wheel tire skid marks on asphalt when slipping/braking
 * plus tire smoke (dry) or water spray (rain) particles synced to real tire contact.
 */
export function TireEffects({ physicsRef, weatherPreset }: TireEffectsProps) {
  const skidMeshRef = useRef<THREE.InstancedMesh | null>(null);
  const smokeMeshRef = useRef<THREE.InstancedMesh | null>(null);

  const skidIndexRef = useRef(0);
  const lastSkidPosRef = useRef(new THREE.Vector3());
  const smokeIndexRef = useRef(0);
  const smokeStates = useMemo(
    () =>
      Array.from({ length: MAX_SMOKE_PUFFS }, () => ({
        x: 0,
        y: -50,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        life: 0,
      })),
    []
  );

  const dummy = useMemo(() => new THREE.Object3D(), []);

  useEffect(() => {
    if (skidMeshRef.current) {
      dummy.position.set(0, -100, 0);
      dummy.scale.set(0.01, 0.01, 0.01);
      dummy.updateMatrix();
      for (let i = 0; i < MAX_SKID_MARKS; i++) {
        skidMeshRef.current.setMatrixAt(i, dummy.matrix);
      }
      skidMeshRef.current.instanceMatrix.needsUpdate = true;
    }
  }, [dummy]);

  useFrame((_, rawDelta) => {
    const dt = Math.min(rawDelta, 0.05);
    const st = physicsRef.current;
    if (!st) return;

    const spec = VEHICLE_CATALOG[st.vehicleId];
    const isSlipping =
      st.speedKmh > 14 && (st.lateralSlip > 2.2 || (st.isBraking && st.speedKmh > 38));

    if (isSlipping && skidMeshRef.current) {
      const distSinceLast = Math.hypot(
        st.x - lastSkidPosRef.current.x,
        st.z - lastSkidPosRef.current.z
      );
      if (distSinceLast > 0.75) {
        lastSkidPosRef.current.set(st.x, st.y, st.z);
        const fwdX = Math.sin(st.yaw);
        const fwdZ = Math.cos(st.yaw);
        const rightX = Math.cos(st.yaw);
        const rightZ = -Math.sin(st.yaw);
        const rearZ = -spec.wheelbase * 0.5;
        const halfT = spec.trackWidth * 0.5;

        for (const side of [-1, 1]) {
          const wx = st.x + fwdX * rearZ + rightX * halfT * side;
          const wz = st.z + fwdZ * rearZ + rightZ * halfT * side;
          dummy.position.set(wx, st.y + 0.06, wz);
          dummy.rotation.set(-Math.PI / 2, 0, st.yaw);
          dummy.scale.set(spec.wheelWidth * 0.9, 0.9, 1);
          dummy.updateMatrix();
          skidMeshRef.current.setMatrixAt(skidIndexRef.current, dummy.matrix);
          skidIndexRef.current = (skidIndexRef.current + 1) % MAX_SKID_MARKS;
        }
        skidMeshRef.current.instanceMatrix.needsUpdate = true;

        // Spawn tire smoke or rain water spray puff
        const puff = smokeStates[smokeIndexRef.current];
        puff.x = st.x + fwdX * rearZ;
        puff.y = st.y + 0.25;
        puff.z = st.z + fwdZ * rearZ;
        puff.vx = (Math.random() - 0.5) * 1.6;
        puff.vy = 1.2 + Math.random() * 1.4;
        puff.vz = (Math.random() - 0.5) * 1.6;
        puff.life = 1.0;
        smokeIndexRef.current = (smokeIndexRef.current + 1) % MAX_SMOKE_PUFFS;
      }
    }

    if (smokeMeshRef.current) {
      for (let i = 0; i < MAX_SMOKE_PUFFS; i++) {
        const p = smokeStates[i];
        if (p.life > 0) {
          p.life -= dt * 1.6;
          p.x += p.vx * dt;
          p.y += p.vy * dt;
          p.z += p.vz * dt;
          const scale = (1.1 - p.life) * 1.4;
          dummy.position.set(p.x, p.y, p.z);
          dummy.rotation.set(0, 0, 0);
          dummy.scale.set(scale, scale, scale);
        } else {
          dummy.position.set(0, -100, 0);
          dummy.scale.set(0.01, 0.01, 0.01);
        }
        dummy.updateMatrix();
        smokeMeshRef.current.setMatrixAt(i, dummy.matrix);
      }
      smokeMeshRef.current.instanceMatrix.needsUpdate = true;
    }
  });

  const isWet =
    weatherPreset === 'light_rain' || weatherPreset === 'heavy_rain';

  return (
    <group name="tire-skids-and-smoke">
      <instancedMesh
        ref={skidMeshRef}
        args={[undefined, undefined, MAX_SKID_MARKS]}
      >
        <planeGeometry args={[1, 1]} />
        <meshBasicMaterial
          color="#0b0d10"
          transparent
          opacity={isWet ? 0.28 : 0.65}
          depthWrite={false}
        />
      </instancedMesh>
      <instancedMesh
        ref={smokeMeshRef}
        args={[undefined, undefined, MAX_SMOKE_PUFFS]}
      >
        <dodecahedronGeometry args={[0.45, 0]} />
        <meshStandardMaterial
          color={isWet ? '#cbd5e1' : '#e2e8f0'}
          transparent
          opacity={isWet ? 0.48 : 0.35}
          depthWrite={false}
        />
      </instancedMesh>
    </group>
  );
}
