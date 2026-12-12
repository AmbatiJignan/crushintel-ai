import { useEffect, useMemo, type RefObject } from 'react';
import { useGLTF } from '@react-three/drei';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { enhanceVehicleMaterial } from './VehicleMaterialEnhancer';
import {
  applyClonedMeshDamageDeformation,
  disposeClonedDamageResources,
} from '../../reconstruction/DamageMappingEngine';
import type { DamageObservationRef } from '../../types/reconstruction';

export const FORTUNER_GLB_URL =
  '/assets/models/vehicles/fortuner/fortuner/fortuner-legender/models/fortuner_legender.glb';

export interface VehicleComponentProps {
  chassisTiltRef: RefObject<THREE.Group | null>;
  flSteerRef: RefObject<THREE.Group | null>;
  frSteerRef: RefObject<THREE.Group | null>;
  wheelSpinRefs: RefObject<(THREE.Group | null)[]>;
  steeringWheelRef: RefObject<THREE.Group | null>;
  leftWiperRef?: RefObject<THREE.Group | null>;
  rightWiperRef?: RefObject<THREE.Group | null>;
  headlightsOn: boolean;
  highBeam: boolean;
  isBraking: boolean;
  isReversing: boolean;
  leftSignalActive: boolean;
  rightSignalActive: boolean;
  damageLevel: number;
  damageObservations?: DamageObservationRef[];
  damageActive?: boolean;
  isNight: boolean;
  hideRoofForCockpit?: boolean;
}

interface DynamicMaterialHooks {
  headlights: THREE.MeshStandardMaterial[];
  drls: THREE.MeshStandardMaterial[];
  fogLamps: THREE.MeshStandardMaterial[];
  tails: THREE.MeshStandardMaterial[];
  reverseLamps: THREE.MeshStandardMaterial[];
  leftTurn: THREE.MeshStandardMaterial[];
  rightTurn: THREE.MeshStandardMaterial[];
  bumperNodes: THREE.Object3D[];
}

/**
 * Integrates the user's real Blender-authored Toyota Fortuner Legender GLB
 * (276 named meshes, 40 PBR materials, exact 1 unit = 1m scale, ground Y=0, +Z forward)
 * with live steering knuckles, 4-wheel spin, RHD cockpit steering wheel animation,
 * animated wipers, suspension tilt, transparent glass, and functional LED lighting.
 */
export function ToyotaFortunerLegender({
  chassisTiltRef,
  flSteerRef,
  frSteerRef,
  wheelSpinRefs,
  steeringWheelRef,
  leftWiperRef,
  rightWiperRef,
  headlightsOn,
  highBeam,
  isBraking,
  isReversing,
  leftSignalActive,
  rightSignalActive,
  damageLevel,
  damageObservations,
  damageActive = false,
  isNight,
}: VehicleComponentProps) {
  const gltf = useGLTF(FORTUNER_GLB_URL);

  const {
    chassisObjects,
    wheelsGroup,
    hooks,
    steerBaseQuat,
    wiperBaseQuat,
    steeringNode,
    wiper0Node,
    wiper1Node,
    clonedMaterials,
  } = useMemo(() => {
    const clonedRoot = gltf.scene.clone(true);
    const localHooks: DynamicMaterialHooks = {
      headlights: [],
      drls: [],
      fogLamps: [],
      tails: [],
      reverseLamps: [],
      leftTurn: [],
      rightTurn: [],
      bumperNodes: [],
    };
    const matsToDispose: THREE.Material[] = [];

    // Clone and upgrade materials cleanly per vehicle instance
    const sharedMatMap = new Map<THREE.Material, THREE.Material>();
    const getIsolatedMat = (mat: THREE.Material, meshName: string) => {
      let c = sharedMatMap.get(mat);
      if (!c) {
        c = enhanceVehicleMaterial(mat, {
          meshName,
          vehicle: 'toyota_fortuner',
        });
        sharedMatMap.set(mat, c);
        matsToDispose.push(c);
      }
      return c;
    };

    clonedRoot.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      const mLow = obj.name.toLowerCase();
      const skipShadow =
        mLow.includes('seat') ||
        mLow.includes('dash') ||
        mLow.includes('steering') ||
        mLow.includes('interior') ||
        mLow.includes('carpet') ||
        mLow.includes('glass') ||
        mLow.includes('windshield') ||
        mLow.includes('lens') ||
        mLow.includes('infotainment') ||
        mLow.includes('cluster') ||
        mLow.includes('wiper');
      obj.castShadow = !skipShadow;
      obj.receiveShadow = !skipShadow;

      const meshName = obj.name;
      const isLeftTurn =
        meshName.includes('_Left') || meshName.endsWith('_L');
      const isRightTurn =
        meshName.includes('_Right') || meshName.endsWith('_R');

      if (meshName === 'Front_Bumper' || meshName === 'Front_Skid_Plate') {
        localHooks.bumperNodes.push(obj);
      }

      const applyToMat = (rawMat: THREE.Material): THREE.Material => {
        const mName = rawMat.name || '';
        const mat = getIsolatedMat(rawMat, meshName);

        if (mat instanceof THREE.MeshStandardMaterial) {
          if (mName.includes('Light_Lens') || mName.includes('Tail_Lens')) {
            mat.transparent = true;
            mat.depthWrite = false;
            mat.roughness = 0.08;
            mat.envMapIntensity = 1.4;
          } else if (mName === 'LED_Headlight_Beam') {
            localHooks.headlights.push(mat);
          } else if (mName === 'LED_DRL_White') {
            localHooks.drls.push(mat);
          } else if (mName === 'LED_Fog_Lamp') {
            localHooks.fogLamps.push(mat);
          } else if (mName === 'LED_Tail_Red') {
            localHooks.tails.push(mat);
          } else if (mName === 'LED_Reverse_White') {
            localHooks.reverseLamps.push(mat);
          } else if (mName === 'LED_Turn_Amber') {
            // Separate left vs right turn indicator material instances
            const turnMat = mat.clone();
            matsToDispose.push(turnMat);
            if (isLeftTurn) localHooks.leftTurn.push(turnMat);
            else if (isRightTurn) localHooks.rightTurn.push(turnMat);
            return turnMat;
          }
        }
        return mat;
      };

      if (Array.isArray(obj.material)) {
        obj.material = obj.material.map(applyToMat);
      } else if (obj.material) {
        obj.material = applyToMat(obj.material);
      }
    });

    // Separate sprung chassis groups (Exterior, Interior, Lighting) from unsprung Wheels
    const ext = clonedRoot.getObjectByName('Exterior');
    const intl = clonedRoot.getObjectByName('Interior');
    const lgt = clonedRoot.getObjectByName('Lighting');
    const whl = clonedRoot.getObjectByName('Wheels');

    const sprung: THREE.Object3D[] = [];
    if (ext) sprung.push(ext);
    if (intl) sprung.push(intl);
    if (lgt) sprung.push(lgt);

    // Steering wheel & wiper references + base quaternions
    const steerObj = clonedRoot.getObjectByName('Steering_Wheel') ?? null;
    const w0Obj = clonedRoot.getObjectByName('Wiper_Front_0') ?? null;
    const w1Obj = clonedRoot.getObjectByName('Wiper_Front_1') ?? null;

    return {
      clonedRoot,
      chassisObjects: sprung,
      wheelsGroup: whl ?? null,
      hooks: localHooks,
      steerBaseQuat: steerObj ? steerObj.quaternion.clone() : new THREE.Quaternion(),
      wiperBaseQuat: w0Obj ? w0Obj.quaternion.clone() : new THREE.Quaternion(),
      steeringNode: steerObj,
      wiper0Node: w0Obj,
      wiper1Node: w1Obj,
      clonedMaterials: matsToDispose,
    };
  }, [gltf]);

  // Attach GLB wheel sub-nodes to physics steering & spin refs
  useEffect(() => {
    if (!wheelsGroup) return;
    const fl = wheelsGroup.getObjectByName('Front_Left');
    const fr = wheelsGroup.getObjectByName('Front_Right');
    const flSpin = wheelsGroup.getObjectByName('Front_Left_Spin');
    const frSpin = wheelsGroup.getObjectByName('Front_Right_Spin');
    const rlSpin = wheelsGroup.getObjectByName('Rear_Left_Spin');
    const rrSpin = wheelsGroup.getObjectByName('Rear_Right_Spin');

    if (flSteerRef) (flSteerRef as { current: THREE.Object3D | null }).current = fl ?? null;
    if (frSteerRef) (frSteerRef as { current: THREE.Object3D | null }).current = fr ?? null;
    if (wheelSpinRefs.current) {
      wheelSpinRefs.current[0] = (flSpin as THREE.Group | undefined) ?? null;
      wheelSpinRefs.current[1] = (frSpin as THREE.Group | undefined) ?? null;
      wheelSpinRefs.current[2] = (rlSpin as THREE.Group | undefined) ?? null;
      wheelSpinRefs.current[3] = (rrSpin as THREE.Group | undefined) ?? null;
    }

    return () => {
      clonedMaterials.forEach((m) => m.dispose());
      disposeClonedDamageResources(chassisObjects);
    };
  }, [wheelsGroup, flSteerRef, frSteerRef, wheelSpinRefs, clonedMaterials, chassisObjects]);

  // Apply case-specific cloned mesh crush deformation when reconstruction damage is active
  useEffect(() => {
    if (!damageObservations) return;
    applyClonedMeshDamageDeformation(
      chassisObjects,
      'toyota_fortuner',
      damageObservations,
      damageActive,
    );
  }, [chassisObjects, damageObservations, damageActive]);

  const frontLightDamaged = useMemo(() => {
    if (!damageActive || !damageObservations?.length) return damageLevel >= 3;
    return damageObservations.some((o) =>
      ['front_bumper', 'left_front', 'right_front'].includes(o.damage_zone) &&
      (o.has_light_damage || o.severity === 'severe' || o.severity === 'moderate'),
    );
  }, [damageActive, damageObservations, damageLevel]);

  const rearLightDamaged = useMemo(() => {
    if (!damageActive || !damageObservations?.length) return false;
    return damageObservations.some((o) =>
      ['rear_bumper', 'left_rear', 'right_rear'].includes(o.damage_zone) &&
      (o.has_light_damage || o.severity === 'severe'),
    );
  }, [damageActive, damageObservations]);

  // Update lighting materials & visual bumper damage state
  useEffect(() => {
    const hlIntensity = frontLightDamaged
      ? 0.08
      : headlightsOn
        ? highBeam
          ? 4.2
          : 2.5
        : 0.25;
    for (const m of hooks.headlights) {
      m.emissive.set('#f8fafc');
      m.emissiveIntensity = hlIntensity;
    }
    for (const m of hooks.drls) {
      m.emissive.set('#ffffff');
      m.emissiveIntensity = frontLightDamaged ? 0.1 : headlightsOn ? 2.4 : 1.1;
    }
    for (const m of hooks.fogLamps) {
      m.emissive.set('#fef08a');
      m.emissiveIntensity = frontLightDamaged ? 0.05 : headlightsOn ? 2.0 : 0.1;
    }
    for (const m of hooks.tails) {
      m.emissive.set('#ef4444');
      m.emissiveIntensity = rearLightDamaged
        ? 0.1
        : isBraking
          ? 3.5
          : headlightsOn
            ? 1.1
            : 0.4;
    }
    for (const m of hooks.reverseLamps) {
      m.emissive.set('#ffffff');
      m.emissiveIntensity = rearLightDamaged ? 0.02 : isReversing ? 3.0 : 0.05;
    }
    for (const m of hooks.leftTurn) {
      m.emissive.set('#f59e0b');
      m.emissiveIntensity = leftSignalActive ? 3.2 : 0.05;
    }
    for (const m of hooks.rightTurn) {
      m.emissive.set('#f59e0b');
      m.emissiveIntensity = rightSignalActive ? 3.2 : 0.05;
    }
    if (!damageObservations) {
      for (const bNode of hooks.bumperNodes) {
        bNode.position.y = damageLevel >= 2 ? -0.045 : 0;
      }
    }
  }, [
    hooks,
    headlightsOn,
    highBeam,
    isBraking,
    isReversing,
    leftSignalActive,
    rightSignalActive,
    damageLevel,
    damageObservations,
    frontLightDamaged,
    rearLightDamaged,
  ]);

  // Apply RHD steering wheel Z-spin & wiper sweep relative to GLB base quaternions
  const _spinQuat = useMemo(() => new THREE.Quaternion(), []);
  const _zAxis = useMemo(() => new THREE.Vector3(0, 0, 1), []);

  useFrame(() => {
    if (steeringNode && steeringWheelRef.current) {
      // +Z points forward (away from driver), so -Z gives CCW on left turn (KeyA)
      const targetAngle = -steeringWheelRef.current.rotation.z;
      _spinQuat.setFromAxisAngle(_zAxis, targetAngle);
      steeringNode.quaternion.copy(steerBaseQuat).multiply(_spinQuat);
    }
    if (wiper0Node && leftWiperRef?.current) {
      _spinQuat.setFromAxisAngle(_zAxis, leftWiperRef.current.rotation.z * 0.7);
      wiper0Node.quaternion.copy(wiperBaseQuat).multiply(_spinQuat);
    }
    if (wiper1Node && rightWiperRef?.current) {
      _spinQuat.setFromAxisAngle(_zAxis, rightWiperRef.current.rotation.z * 0.7);
      wiper1Node.quaternion.copy(wiperBaseQuat).multiply(_spinQuat);
    }
  });

  return (
    <group name="toyota-fortuner-legender-glb">
      {/* Hidden animation proxy nodes driven by PlayerVehicleRig refs */}
      <group ref={steeringWheelRef} visible={false} />
      <group ref={leftWiperRef} visible={false} />
      <group ref={rightWiperRef} visible={false} />

      {/* Sprung Chassis + Interior + Lighting (reacts to suspension pitch & roll) */}
      <group ref={chassisTiltRef}>
        {chassisObjects.map((obj, idx) => (
          <primitive key={idx} object={obj} />
        ))}
        {headlightsOn && !frontLightDamaged && (
          <spotLight
            position={[0, 0.85, 2.38]}
            angle={0.58}
            penumbra={0.55}
            intensity={highBeam ? 55 : 28}
            distance={isNight ? 95 : 35}
            color="#fffbeb"
            target-position={[0, 0, 26]}
          />
        )}
      </group>

      {/* Unsprung Wheels Group (glued to ground contact Y=0, steer & spin driven directly on GLB nodes) */}
      {wheelsGroup && <primitive object={wheelsGroup} />}
    </group>
  );
}
