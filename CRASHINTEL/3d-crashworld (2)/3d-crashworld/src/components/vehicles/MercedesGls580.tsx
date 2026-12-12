import { useEffect, useMemo } from 'react';
import { useGLTF } from '@react-three/drei';
import * as THREE from 'three';
import type { VehicleComponentProps } from './ToyotaFortunerLegender';
import { enhanceVehicleMaterial } from './VehicleMaterialEnhancer';
import {
  applyClonedMeshDamageDeformation,
  disposeClonedDamageResources,
} from '../../reconstruction/DamageMappingEngine';

export const MERCEDES_GLB_URL =
  '/assets/models/vehicles/mercedes/mercedes_gls_580.glb';

interface MercedesLightHooks {
  headlightMats: THREE.MeshStandardMaterial[];
  taillightMats: THREE.MeshStandardMaterial[];
  grilleNodes: THREE.Object3D[];
}

/**
 * Uploaded 2020 Mercedes-Benz GLS 580 GLB (converted cleanly from Blender 5.2)
 * with preserved component hierarchy (Exterior, Interior, Lighting, 4x Wheels),
 * LHD cabin, tuned automotive PBR materials, transparent windshield/privacy glass,
 * and independent steer/spin wheel pivots ready for future CrashIntel accident reconstruction.
 */
export function MercedesGls580({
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
  damageLevel,
  damageObservations,
  damageActive = false,
  isNight,
}: VehicleComponentProps) {
  const gltf = useGLTF(MERCEDES_GLB_URL);

  const {
    chassisObjects,
    wheelsGroup,
    hooks,
    clonedMaterials,
  } = useMemo(() => {
    const clonedRoot = gltf.scene.clone(true);
    const localHooks: MercedesLightHooks = {
      headlightMats: [],
      taillightMats: [],
      grilleNodes: [],
    };
    const matsToDispose: THREE.Material[] = [];

    const sharedMatMap = new Map<string, THREE.Material>();
    const cloneUniqueMat = (rawMat: THREE.Material, meshName: string): THREE.Material => {
      const mLow = meshName.toLowerCase();
      const bucket =
        meshName === 'Headlights_Front' ||
        meshName === 'Taillights_Rear' ||
        mLow.includes('windshield') ||
        mLow.includes('front_glass')
          ? meshName
          : 'shared';
      const key = `${rawMat.uuid}:${bucket}`;
      const cacheKeyMat = sharedMatMap.get(key);
      if (cacheKeyMat) return cacheKeyMat;
      const m = enhanceVehicleMaterial(rawMat, {
        meshName,
        vehicle: 'mercedes_gls_580',
      });
      sharedMatMap.set(key, m);
      matsToDispose.push(m);
      return m;
    };

    clonedRoot.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      const mLow = obj.name.toLowerCase();
      const skipShadow =
        mLow.includes('interior') ||
        mLow.includes('seat') ||
        mLow.includes('dash') ||
        mLow.includes('glass') ||
        mLow.includes('window');
      obj.castShadow = !skipShadow;
      obj.receiveShadow = !skipShadow;

      const meshName = obj.name;
      if (meshName === 'Front_Grille_Badge') {
        localHooks.grilleNodes.push(obj);
      }

      const configureMat = (rawMat: THREE.Material): THREE.Material => {
        const mName = rawMat.name || '';
        const mat = cloneUniqueMat(rawMat, meshName);

        if (mat instanceof THREE.MeshStandardMaterial) {
          if (mName.includes('Lights_Glass')) {
            mat.transparent = true;
            mat.depthWrite = false;
            mat.opacity = 0.22;
            mat.roughness = 0.04;
            mat.envMapIntensity = 1.5;
          } else if (
            meshName === 'Headlights_Front' &&
            (mName.includes('Color_M01') || mName.includes('Color_M04'))
          ) {
            localHooks.headlightMats.push(mat);
          } else if (
            meshName === 'Taillights_Rear' &&
            (mName.includes('Color_A07') || mName.includes('Color_A08'))
          ) {
            localHooks.taillightMats.push(mat);
          }
        }
        return mat;
      };

      if (Array.isArray(obj.material)) {
        obj.material = obj.material.map(configureMat);
      } else if (obj.material) {
        obj.material = configureMat(obj.material);
      }
    });

    const ext = clonedRoot.getObjectByName('Exterior');
    const intl = clonedRoot.getObjectByName('Interior');
    const lgt = clonedRoot.getObjectByName('Lighting');
    const whl = clonedRoot.getObjectByName('Wheels');

    const sprung: THREE.Object3D[] = [];
    if (ext) sprung.push(ext);
    if (intl) sprung.push(intl);
    if (lgt) sprung.push(lgt);

    return {
      chassisObjects: sprung,
      wheelsGroup: whl ?? null,
      hooks: localHooks,
      clonedMaterials: matsToDispose,
    };
  }, [gltf]);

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

  // Apply localized vertex-clamped Body_Panels damage deformation & grille sag cleanly
  useEffect(() => {
    if (!damageObservations) return;
    applyClonedMeshDamageDeformation(
      chassisObjects,
      'mercedes_gls_580',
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

  // Lighting emissives & component-level front damage compatibility
  useEffect(() => {
    const hlIntensity = frontLightDamaged
      ? 0.08
      : headlightsOn
        ? highBeam
          ? 3.8
          : 2.1
        : 0.15;
    for (const m of hooks.headlightMats) {
      m.emissive.set('#f8fafc');
      m.emissiveIntensity = hlIntensity;
    }
    for (const m of hooks.taillightMats) {
      m.emissive.set('#dc2626');
      m.emissiveIntensity = rearLightDamaged
        ? 0.08
        : isBraking
          ? 3.2
          : headlightsOn
            ? 1.15
            : 0.25;
    }
    if (!damageObservations) {
      for (const gNode of hooks.grilleNodes) {
        gNode.position.y = damageLevel >= 2 ? -0.04 : 0;
      }
    }
  }, [
    hooks,
    headlightsOn,
    highBeam,
    isBraking,
    damageLevel,
    damageObservations,
    frontLightDamaged,
    rearLightDamaged,
  ]);

  return (
    <group name="mercedes-benz-gls-580-glb">
      {/* Proxy animation refs expected by PlayerVehicleRig */}
      <group ref={steeringWheelRef} visible={false} />
      <group ref={leftWiperRef} visible={false} />
      <group ref={rightWiperRef} visible={false} />

      {/* Sprung Exterior + Interior + Lighting */}
      <group ref={chassisTiltRef}>
        {chassisObjects.map((obj, idx) => (
          <primitive key={idx} object={obj} />
        ))}
        {headlightsOn && !frontLightDamaged && (
          <spotLight
            position={[0, 0.94, 2.52]}
            angle={0.58}
            penumbra={0.55}
            intensity={highBeam ? 58 : 30}
            distance={isNight ? 98 : 36}
            color="#f8fafc"
            target-position={[0, 0, 28]}
          />
        )}
      </group>

      {/* Unsprung 4-Wheel Steering & Spin Hierarchy */}
      {wheelsGroup && <primitive object={wheelsGroup} />}
    </group>
  );
}

// NOTE: no module-level useGLTF.preload — it forced a 9.5MB download on every
// initial page load even when the Mercedes was never shown. The model is
// fetched on demand when drive/garage/reconstruction first needs it.
