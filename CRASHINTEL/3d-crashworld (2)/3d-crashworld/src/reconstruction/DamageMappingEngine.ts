import * as THREE from 'three';
import { VEHICLE_CATALOG } from '../vehicles/VehicleCatalog';
import type { DamageObservationRef, VehicleModelChoice } from '../types/reconstruction';

export interface MappedDamageZone {
  zone: string;
  /** Vehicle-local 3D coordinate (+Z Forward, +Y Up, +X Left, -X Right) */
  center: [number, number, number];
  /** Outward surface normal in vehicle-local space */
  normal: [number, number, number];
  /** Bounding ellipsoid/overlay dimensions [widthX, heightY, depthZ] */
  extents: [number, number, number];
  /** Target crush depth inward along -normal in meters */
  crushDepthM: number;
  /** Target GLB mesh names in Fortuner or Mercedes hierarchy */
  targetMeshes: string[];
  severity: string;
  damageTypes: string[];
  hasGlassDamage: boolean;
  hasLightDamage: boolean;
  paintTransferColor: string | null;
  imageId: string;
  evidenceUrl: string | null;
  description: string;
  confidence: number | null;
  provenance: string;
  vehicleView: string;
}

const CRUSH_DEPTH_MAP: Record<string, number> = {
  minor: 0.045,
  moderate: 0.12,
  severe: 0.21,
  unclear: 0.0,
  none: 0,
};

// Verified exact mesh names inside fortuner_legender.glb
const FORTUNER_MESHES: Record<string, string[]> = {
  front_bumper: [
    'Front_Bumper',
    'Front_Grille_Upper',
    'Front_Grille_Lower',
    'Front_Grille_UpperBar_0',
    'Front_Grille_UpperBar_1',
    'Front_Grille_UpperBar_2',
    'Lower_Grille_SideFrame',
    'Lower_Grille_TopBar',
    'Front_Skid_Plate',
    'Hood',
    'FogLamp_Bezel_Left',
    'FogLamp_Bezel_Right',
  ],
  left_front: ['Front_Bumper', 'Front_Fender', 'Headlight_Lens_Left', 'Headlight_Housing_Left', 'Hood'],
  right_front: ['Front_Bumper', 'Front_Fender', 'Headlight_Lens_Right', 'Headlight_Housing_Right', 'Hood'],
  left_door: ['Doors_Front', 'Doors_Rear', 'Mirror_Housing_L', 'Window_Front', 'Window_Rear'],
  right_door: ['Doors_Front', 'Doors_Rear', 'Mirror_Housing_R', 'Window_Front', 'Window_Rear'],
  rear_bumper: [
    'Rear_Bumper',
    'Rear_Diffuser_Trim',
    'Rear_Lower_Diffuser',
    'Tailgate',
    'TailLight_Lens_Left',
    'TailLight_Lens_Right',
  ],
  left_rear: ['Rear_Bumper', 'Rear_Quarter', 'TailLight_Lens_Left', 'Tailgate'],
  right_rear: ['Rear_Bumper', 'Rear_Quarter', 'TailLight_Lens_Right', 'Tailgate'],
  roof_or_windshield: ['Windshield', 'Roof', 'Hood'],
  roof: ['Roof', 'Windshield'],
  undercarriage: ['Front_Skid_Plate', 'Underbody_Chassis'],
};

// Verified exact mesh names inside mercedes_gls_580.glb
const MERCEDES_MESHES: Record<string, string[]> = {
  front_bumper: ['Body_Panels', 'Front_Grille_Badge', 'Headlights_Front'],
  left_front: ['Body_Panels', 'Headlights_Front'],
  right_front: ['Body_Panels', 'Headlights_Front'],
  left_door: ['Body_Panels', 'Windows_Side_Rear'],
  right_door: ['Body_Panels', 'Windows_Side_Rear'],
  rear_bumper: ['Body_Panels', 'Taillights_Rear'],
  left_rear: ['Body_Panels', 'Taillights_Rear'],
  right_rear: ['Body_Panels', 'Taillights_Rear'],
  roof_or_windshield: ['Windshield_Front', 'Body_Panels'],
  roof: ['Body_Panels'],
  undercarriage: ['Underbody_Chassis', 'Body_Panels'],
};

/**
 * Convert an AI-observed damage zone + optional backend attachment spec into an
 * exact vehicle-local 3D coordinate anchor matching the inspected GLB assets:
 * +Z = Forward, +Y = Up, +X = Vehicle Left, -X = Vehicle Right.
 */
export function mapDamageToVehicle(
  vehicleModel: VehicleModelChoice,
  damageZone: string,
  _vehicleView: string | undefined,
  observation: DamageObservationRef,
): MappedDamageZone | null {
  const sev = (observation.severity || 'moderate').toLowerCase();
  const baseCrush = CRUSH_DEPTH_MAP[sev] ?? 0.10;
  if (baseCrush <= 0 || damageZone === 'none_visible' || damageZone === 'unclear') {
    return null;
  }

  const backendAtt = observation.attachments?.find((a) => a.zone === damageZone);
  const cat = VEHICLE_CATALOG[vehicleModel] ?? VEHICLE_CATALOG.toyota_fortuner;
  const halfL = cat.length * 0.5;
  const halfW = cat.width * 0.5;

  let center: [number, number, number];
  let normal: [number, number, number];
  let extents: [number, number, number];
  let targetMeshes: string[];
  let crushDepthM = baseCrush;

  if (backendAtt) {
    center = [backendAtt.center_m[0], backendAtt.center_m[1], backendAtt.center_m[2]];
    normal = [backendAtt.normal_m[0], backendAtt.normal_m[1], backendAtt.normal_m[2]];
    extents = [backendAtt.extents_m[0], backendAtt.extents_m[1], backendAtt.extents_m[2]];
    targetMeshes = backendAtt.target_meshes.length
      ? backendAtt.target_meshes
      : (vehicleModel === 'mercedes_gls_580' ? MERCEDES_MESHES : FORTUNER_MESHES)[damageZone] ?? [];
    crushDepthM = Math.min(0.24, Math.max(baseCrush, backendAtt.crush_depth_m));
  } else {
    targetMeshes =
      (vehicleModel === 'mercedes_gls_580' ? MERCEDES_MESHES : FORTUNER_MESHES)[damageZone] ?? [];
    switch (damageZone) {
      case 'front_bumper':
        center = [0, 0.58, halfL - 0.14];
        normal = [0, 0, 1];
        extents = [cat.width * 0.86, 0.52, 0.46];
        break;
      case 'left_front':
        center = [halfW - 0.08, 0.72, halfL * 0.62];
        normal = [0.72, 0, 0.69];
        extents = [0.46, 0.64, 0.96];
        break;
      case 'right_front':
        center = [-(halfW - 0.08), 0.72, halfL * 0.62];
        normal = [-0.72, 0, 0.69];
        extents = [0.46, 0.64, 0.96];
        break;
      case 'left_door':
        center = [halfW - 0.04, 0.88, 0.08];
        normal = [1, 0, 0];
        extents = [0.38, 0.72, halfL * 0.74];
        break;
      case 'right_door':
        center = [-(halfW - 0.04), 0.88, 0.08];
        normal = [-1, 0, 0];
        extents = [0.38, 0.72, halfL * 0.74];
        break;
      case 'rear_bumper':
        center = [0, 0.62, -(halfL - 0.14)];
        normal = [0, 0, -1];
        extents = [cat.width * 0.86, 0.56, 0.46];
        break;
      case 'left_rear':
        center = [halfW - 0.08, 0.78, -(halfL * 0.64)];
        normal = [0.72, 0, -0.69];
        extents = [0.46, 0.66, 0.96];
        break;
      case 'right_rear':
        center = [-(halfW - 0.08), 0.78, -(halfL * 0.64)];
        normal = [-0.72, 0, -0.69];
        extents = [0.46, 0.66, 0.96];
        break;
      case 'roof_or_windshield':
      case 'roof':
        center = [0, cat.height * 0.84, 0.28];
        normal = [0, 0.92, 0.39];
        extents = [cat.width * 0.72, 0.42, 0.92];
        break;
      default:
        center = [0, 0.72, halfL * 0.35];
        normal = [0, 0, 1];
        extents = [cat.width * 0.7, 0.5, 0.7];
        break;
    }
  }

  return {
    zone: damageZone,
    center,
    normal,
    extents,
    crushDepthM,
    targetMeshes,
    severity: sev,
    damageTypes: observation.damage_types ?? [],
    hasGlassDamage: Boolean(observation.has_glass_damage),
    hasLightDamage: Boolean(observation.has_light_damage),
    paintTransferColor: observation.paint_transfer_color ?? null,
    imageId: observation.image_id,
    evidenceUrl: observation.evidence_url,
    description: observation.description,
    confidence: observation.confidence,
    provenance: observation.provenance,
    vehicleView: observation.vehicle_view ?? 'unknown',
  };
}

export function resolveAllMappedDamageZones(
  vehicleModel: VehicleModelChoice,
  observations: DamageObservationRef[],
): MappedDamageZone[] {
  const mapped: MappedDamageZone[] = [];
  const seenZone = new Set<string>();
  for (const obs of observations) {
    const zones = [obs.damage_zone, ...(obs.additional_zones || [])];
    for (const z of zones) {
      if (!z || z === 'unclear' || z === 'none_visible') continue;
      if (seenZone.has(z)) continue;
      seenZone.add(z);
      const item = mapDamageToVehicle(vehicleModel, z, obs.vehicle_view, obs);
      if (item) mapped.push(item);
    }
  }
  return mapped;
}

interface MeshCrushSnapshot {
  origPositions: Float32Array;
  origPos: THREE.Vector3;
  origRot: THREE.Euler;
  meshToVehicle: THREE.Matrix4;
  vehicleToMesh: THREE.Matrix4;
}

const DEFORMABLE_MESH_TARGETS = new Set<string>([
  'Front_Bumper',
  'Front_Grille_Upper',
  'Front_Grille_Lower',
  'Front_Grille_UpperBar_0',
  'Front_Grille_UpperBar_1',
  'Front_Grille_UpperBar_2',
  'Lower_Grille_SideFrame',
  'Lower_Grille_TopBar',
  'Front_Skid_Plate',
  'Hood',
  'Front_Fender',
  'Doors_Front',
  'Doors_Rear',
  'Rear_Bumper',
  'Rear_Diffuser_Trim',
  'Rear_Lower_Diffuser',
  'Tailgate',
  'Rear_Quarter',
  'Roof',
  'Mirror_Housing_L',
  'Mirror_Housing_R',
  'Body_Panels',
  'Front_Grille_Badge',
]);

/**
 * Unquantize a BufferAttribute (including KHR_mesh_quantization Int16 normalized attributes
 * or InterleavedBufferAttribute) into a clean Float32Array of component size 3.
 */
function extractNormalizedVec3Array(attr: THREE.BufferAttribute | THREE.InterleavedBufferAttribute): Float32Array {
  const count = attr.count;
  const out = new Float32Array(count * 3);
  const v = new THREE.Vector3();
  for (let i = 0; i < count; i++) {
    v.fromBufferAttribute(attr, i);
    const ix = i * 3;
    out[ix] = v.x;
    out[ix + 1] = v.y;
    out[ix + 2] = v.z;
  }
  return out;
}

/**
 * Dispose cloned geometries created for per-instance damage deformation when unmounting
 * or switching cases so WebGL vertex buffers never leak.
 */
export function disposeClonedDamageResources(chassisObjects: THREE.Object3D[]): void {
  for (const rootObj of chassisObjects) {
    rootObj.traverse((node) => {
      if (!(node instanceof THREE.Mesh)) return;
      if (node.userData.__crushClonedGeo && node.geometry) {
        node.geometry.dispose();
        delete node.userData.__crushOrig;
        delete node.userData.__crushClonedGeo;
        delete node.userData.__lastDamageSig;
      }
    });
  }
}

/**
 * Safely clones and unquantizes geometries per GLB instance on first use and applies localized,
 * zone-clamped vertex denting, panel tilting, and crease buckling in vehicle-local
 * coordinates (+X Left, -X Right, +Z Front, -Z Rear, +Y Up).
 * Restores factory-intact geometry whenever `damageActive` is false (pre-impact stages).
 */
export function applyClonedMeshDamageDeformation(
  chassisObjects: THREE.Object3D[],
  vehicleModel: VehicleModelChoice,
  observations: DamageObservationRef[],
  damageActive: boolean,
): MappedDamageZone[] {
  if (!chassisObjects.length) return [];

  const mapped = resolveAllMappedDamageZones(vehicleModel, observations);
  const sig = `${damageActive ? '1' : '0'}:${mapped.map((m) => `${m.zone}:${m.severity}:${m.crushDepthM.toFixed(3)}`).join('|')}`;

  const tempRoot = new THREE.Group();
  const prevParents = new Map<THREE.Object3D, THREE.Object3D | null>();
  chassisObjects.forEach((obj) => {
    prevParents.set(obj, obj.parent);
    if (!obj.parent) tempRoot.add(obj);
    obj.parent?.updateMatrixWorld(true);
    obj.updateMatrixWorld(true);
  });

  const vWorld = new THREE.Vector3();
  const tmpRotMat = new THREE.Matrix3();

  for (const rootObj of chassisObjects) {
    rootObj.traverse((node) => {
      if (!(node instanceof THREE.Mesh) || !node.geometry) return;
      if (!DEFORMABLE_MESH_TARGETS.has(node.name)) return;
      if (node.userData.__lastDamageSig === sig) return;

      const geo = node.geometry as THREE.BufferGeometry;
      const posAttr = geo.attributes.position as THREE.BufferAttribute | THREE.InterleavedBufferAttribute | undefined;
      if (!posAttr) return;

      let snap = node.userData.__crushOrig as MeshCrushSnapshot | undefined;
      if (!snap) {
        // Clone and convert quantized Int16/Interleaved attributes to Float32BufferAttribute
        // so vertex positions in vehicle-local meters can be mutated accurately without Int16 overflow.
        const clonedGeo = geo.clone();
        const unquantPos = extractNormalizedVec3Array(posAttr);
        clonedGeo.setAttribute('position', new THREE.Float32BufferAttribute(unquantPos, 3));

        const normAttr = clonedGeo.attributes.normal as THREE.BufferAttribute | THREE.InterleavedBufferAttribute | undefined;
        if (normAttr) {
          const unquantNorm = extractNormalizedVec3Array(normAttr);
          clonedGeo.setAttribute('normal', new THREE.Float32BufferAttribute(unquantNorm, 3));
        }

        node.geometry = clonedGeo;
        node.userData.__crushClonedGeo = true;

        const rootWorld = rootObj.parent ? rootObj.parent.matrixWorld : new THREE.Matrix4();
        const invRoot = rootWorld.clone().invert();
        const meshToVehicle = invRoot.multiply(node.matrixWorld);
        const vehicleToMesh = meshToVehicle.clone().invert();

        snap = {
          origPositions: new Float32Array(unquantPos),
          origPos: node.position.clone(),
          origRot: node.rotation.clone(),
          meshToVehicle,
          vehicleToMesh,
        };
        node.userData.__crushOrig = snap;
      }

      node.userData.__lastDamageSig = sig;
      const activeGeo = node.geometry as THREE.BufferGeometry;
      const activePosAttr = activeGeo.attributes.position as THREE.BufferAttribute;
      const arr = activePosAttr.array as Float32Array;
      const orig = snap.origPositions;

      // Reset transform and vertices to factory-intact baseline first
      node.position.copy(snap.origPos);
      node.rotation.copy(snap.origRot);
      arr.set(orig);

      if (!damageActive || mapped.length === 0) {
        activePosAttr.needsUpdate = true;
        activeGeo.computeVertexNormals();
        return;
      }

      const relevantZones = mapped.filter(
        (z) => z.targetMeshes.length === 0 || z.targetMeshes.includes(node.name),
      );
      if (relevantZones.length === 0) {
        activePosAttr.needsUpdate = true;
        activeGeo.computeVertexNormals();
        return;
      }

      // Localized panel droop/tilt only on single-side / front / rear independent panels
      const maxZoneSev = Math.max(
        ...relevantZones.map((z) => (z.severity === 'severe' ? 3 : z.severity === 'moderate' ? 2 : 1)),
      );
      if (node.name === 'Front_Bumper' || node.name === 'Front_Grille_Badge') {
        node.position.y -= maxZoneSev >= 2 ? 0.036 : 0.012;
        node.rotation.x += maxZoneSev >= 3 ? 0.048 : 0.02;
      } else if (node.name === 'Hood' && maxZoneSev >= 2) {
        node.position.y += 0.02;
        node.rotation.x -= maxZoneSev >= 3 ? 0.05 : 0.024;
      } else if (node.name === 'Rear_Bumper' && maxZoneSev >= 2) {
        node.position.y -= 0.032;
        node.rotation.x -= 0.028;
      } else if (
        node.name === 'Mirror_Housing_L' &&
        relevantZones.some((z) => z.zone.startsWith('left_'))
      ) {
        node.rotation.y -= 0.42;
        node.position.y -= 0.018;
      } else if (
        node.name === 'Mirror_Housing_R' &&
        relevantZones.some((z) => z.zone.startsWith('right_'))
      ) {
        node.rotation.y += 0.42;
        node.position.y -= 0.018;
      }

      // Region-bounded Gaussian + crease vertex crush deformation in vehicle-local meters
      // Guard thin door skins & upper pillars so outer panels never clip into interior cabin seats.
      const isCombinedBody = node.name === 'Body_Panels';
      const isSideDoor = node.name === 'Doors_Front' || node.name === 'Doors_Rear';
      const isFenderOrQuarter = node.name === 'Front_Fender' || node.name === 'Rear_Quarter';
      const maxPanelDepth = isSideDoor ? 0.048 : isFenderOrQuarter ? 0.075 : isCombinedBody ? 0.088 : 0.115;
      const depthScale = isCombinedBody ? 0.68 : isSideDoor ? 0.35 : 0.62;
      tmpRotMat.setFromMatrix4(snap.vehicleToMesh);
      const count = activePosAttr.count;
      let anyMutated = false;

      for (let i = 0; i < count; i++) {
        const ix = i * 3;
        vWorld.set(orig[ix], orig[ix + 1], orig[ix + 2]).applyMatrix4(snap.meshToVehicle);
        const origAbsX = Math.abs(vWorld.x);

        // Protect lower sill / ground clearance threshold and upper roof window frame
        if (vWorld.y < 0.28) continue;
        const beltFade = vWorld.y > 1.22 ? Math.max(0.15, 1.0 - (vWorld.y - 1.22) * 2.2) : 1.0;

        let dispX = 0;
        let dispY = 0;
        let dispZ = 0;

        for (const z of relevantZones) {
          const rx = Math.max(0.28, z.extents[0] * 0.62);
          const ry = Math.max(0.28, z.extents[1] * 0.68);
          const rz = Math.max(0.28, z.extents[2] * 0.62);

          const dx = (vWorld.x - z.center[0]) / rx;
          const dy = (vWorld.y - z.center[1]) / ry;
          const dz = (vWorld.z - z.center[2]) / rz;
          const distSq = dx * dx + dy * dy + dz * dz;
          if (distSq > 1.2) continue;

          const falloff = Math.pow(Math.max(0, 1 - distSq / 1.2), 1.7) * beltFade;
          const crease =
            Math.sin(vWorld.x * 16.0 + vWorld.z * 19.0) *
            Math.cos(vWorld.y * 14.0) *
            (isSideDoor ? 0.008 : 0.014) *
            falloff;
          const mag = Math.min(maxPanelDepth, z.crushDepthM * depthScale * falloff + crease);

          dispX -= z.normal[0] * mag;
          dispY -= z.normal[1] * mag * 0.28 + falloff * 0.008;
          dispZ -= z.normal[2] * mag;
        }

        if (dispX !== 0 || dispY !== 0 || dispZ !== 0) {
          vWorld.x += dispX;
          if (isSideDoor || isFenderOrQuarter) {
            const minClearX = Math.max(0.76, origAbsX - maxPanelDepth);
            if (Math.abs(vWorld.x) < minClearX) {
              vWorld.x = (vWorld.x >= 0 ? 1 : -1) * minClearX;
            }
          }
          vWorld.y = Math.max(0.28, vWorld.y + dispY);
          vWorld.z += dispZ;
          vWorld.applyMatrix4(snap.vehicleToMesh);
          arr[ix] = vWorld.x;
          arr[ix + 1] = vWorld.y;
          arr[ix + 2] = vWorld.z;
          anyMutated = true;
        }
      }

      if (anyMutated) {
        activePosAttr.needsUpdate = true;
        activeGeo.computeVertexNormals();
      }
    });
  }

  chassisObjects.forEach((obj) => {
    if (prevParents.get(obj) === null && obj.parent === tempRoot) {
      tempRoot.remove(obj);
    }
  });

  return mapped;
}
