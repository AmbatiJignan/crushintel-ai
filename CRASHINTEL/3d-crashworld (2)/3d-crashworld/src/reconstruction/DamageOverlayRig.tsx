import React, { useEffect, useMemo } from 'react';
import { Html } from '@react-three/drei';
import * as THREE from 'three';
import { VEHICLE_CATALOG, type VehicleId } from '../vehicles/VehicleCatalog';
import { getCrackedGlassTexture, getDamageScratchTextures } from '../utils/PBRTextures';
import {
  mapDamageToVehicle,
  type MappedDamageZone,
} from './DamageMappingEngine';
import type { DamageObservationRef } from '../types/reconstruction';

export interface ZoneBoxSpec {
  center: [number, number, number];
  size: [number, number, number];
  pinOffset: [number, number, number];
  label: string;
}

/**
 * Map canonical backend AI vision damage zones into vehicle-local bounding volumes
 * aligned to verified GLB coordinates (+Z forward, +Y up, +X Vehicle Left, -X Vehicle Right).
 */
export function resolveDamageZoneBox(model: VehicleId, zoneRaw: string): ZoneBoxSpec {
  const spec = VEHICLE_CATALOG[model];
  const halfL = spec.length * 0.5;
  const halfW = spec.width * 0.5;
  const h = spec.height;
  const z = zoneRaw.toLowerCase().trim();

  switch (z) {
    case 'front_bumper':
    case 'hood':
    case 'headlight':
      return {
        center: [0, h * 0.34, halfL - 0.16],
        size: [spec.width * 0.86, h * 0.36, 0.44],
        pinOffset: [0, h * 0.96, halfL + 0.14],
        label: 'Front Impact Zone',
      };
    case 'rear_bumper':
    case 'taillight':
      return {
        center: [0, h * 0.36, -halfL + 0.16],
        size: [spec.width * 0.86, h * 0.38, 0.44],
        pinOffset: [0, h * 0.98, -halfL - 0.14],
        label: 'Rear Impact Zone',
      };
    case 'left_front':
      return {
        center: [halfW - 0.08, h * 0.4, halfL * 0.62],
        size: [0.34, h * 0.38, spec.length * 0.3],
        pinOffset: [halfW + 0.22, h * 0.94, halfL * 0.62],
        label: 'Front-Left (+X) Fender / Corner',
      };
    case 'right_front':
      return {
        center: [-(halfW - 0.08), h * 0.4, halfL * 0.62],
        size: [0.34, h * 0.38, spec.length * 0.3],
        pinOffset: [-(halfW + 0.22), h * 0.94, halfL * 0.62],
        label: 'Front-Right (-X) Fender / Corner',
      };
    case 'left_door':
      return {
        center: [halfW - 0.05, h * 0.46, 0.08],
        size: [0.3, h * 0.44, spec.length * 0.4],
        pinOffset: [halfW + 0.24, h * 1.0, 0.08],
        label: 'Left Side (+X) / Doors',
      };
    case 'right_door':
      return {
        center: [-(halfW - 0.05), h * 0.46, 0.08],
        size: [0.3, h * 0.44, spec.length * 0.4],
        pinOffset: [-(halfW + 0.24), h * 1.0, 0.08],
        label: 'Right Side (-X) / Doors',
      };
    case 'left_rear':
      return {
        center: [halfW - 0.08, h * 0.42, -halfL * 0.62],
        size: [0.34, h * 0.38, spec.length * 0.3],
        pinOffset: [halfW + 0.22, h * 0.96, -halfL * 0.62],
        label: 'Rear-Left (+X) Quarter',
      };
    case 'right_rear':
      return {
        center: [-(halfW - 0.08), h * 0.42, -halfL * 0.62],
        size: [0.34, h * 0.38, spec.length * 0.3],
        pinOffset: [-(halfW + 0.22), h * 0.96, -halfL * 0.62],
        label: 'Rear-Right (-X) Quarter',
      };
    case 'roof':
    case 'windshield':
    case 'roof_or_windshield':
      return {
        center: [0, h - 0.18, 0.38],
        size: [spec.width * 0.72, 0.28, spec.length * 0.42],
        pinOffset: [0, h + 0.45, 0.38],
        label: 'Windshield / Roof Cabin',
      };
    default:
      return {
        center: [0, h * 0.48, 0],
        size: [spec.width * 0.8, h * 0.4, spec.length * 0.5],
        pinOffset: [0, h + 0.45, 0],
        label: `Observed Damage (${z})`,
      };
  }
}

function severityColor(severity: string): string {
  const s = severity.toLowerCase();
  if (s === 'severe' || s === 'total') return '#ef4444';
  if (s === 'major' || s === 'moderate') return '#f97316';
  return '#eab308';
}

function createCurvedPatchGeometry(width: number, height: number, curveDepth: number): THREE.PlaneGeometry {
  const geom = new THREE.PlaneGeometry(width, height, 8, 4);
  if (Math.abs(curveDepth) > 0.001) {
    const pos = geom.attributes.position as THREE.BufferAttribute;
    const halfW = Math.max(0.05, width * 0.5);
    const halfH = Math.max(0.05, height * 0.5);
    for (let i = 0; i < pos.count; i++) {
      const ux = pos.getX(i) / halfW; // -1..1
      const uy = pos.getY(i) / halfH; // -1..1
      // Gently bend backward at horizontal edges and upper lip to hug curved bumpers/corners
      const dz = -(ux * ux * curveDepth + uy * uy * curveDepth * 0.35);
      pos.setZ(i, dz);
    }
    pos.needsUpdate = true;
    geom.computeVertexNormals();
  }
  return geom;
}

function computeSurfaceDecalTransform(
  model: VehicleId,
  mapped: MappedDamageZone,
): {
  pos: [number, number, number];
  quat: [number, number, number, number];
  planeSize: [number, number];
  curveDepth: number;
  glassPos?: [number, number, number];
  glassQuat?: [number, number, number, number];
  glassSize?: [number, number];
  lightPos?: [number, number, number];
  lightQuat?: [number, number, number, number];
  lightSize?: [number, number];
} {
  const spec = VEHICLE_CATALOG[model];
  const halfL = spec.length * 0.5;
  const halfW = spec.width * 0.5;
  const zAxis = new THREE.Vector3(0, 0, 1);
  const nVec = new THREE.Vector3(...mapped.normal).normalize();
  const q = new THREE.Quaternion().setFromUnitVectors(zAxis, nVec);

  const zName = mapped.zone.toLowerCase();
  const absX = Math.abs(nVec.x);
  const absZ = Math.abs(nVec.z);

  let pos: [number, number, number];
  let planeSize: [number, number];
  let curveDepth = 0.04;

  if (absZ >= absX && absX < 0.35 && Math.abs(nVec.y) < 0.5) {
    // Front or rear fascia decal wrapping across curved bumper/tailgate
    const signZ = nVec.z >= 0 ? 1 : -1;
    pos = [mapped.center[0], mapped.center[1] + 0.03, signZ * (halfL - 0.015)];
    planeSize = [Math.min(spec.width * 0.74, mapped.extents[0]), Math.min(0.56, mapped.extents[1] + 0.04)];
    curveDepth = 0.095;
  } else if (absX > 0.45 && absZ > 0.45) {
    // Corner fender / quarter panel angled at ~45 deg
    const signX = nVec.x >= 0 ? 1 : -1;
    const signZ = nVec.z >= 0 ? 1 : -1;
    pos = [signX * (halfW - 0.055), mapped.center[1] + 0.02, signZ * (halfL * 0.74)];
    planeSize = [0.76, Math.min(0.58, mapped.extents[1])];
    curveDepth = 0.08;
  } else if (absX > absZ) {
    // Left (+X) or Right (-X) door/side panel decal hugging exterior beltline without cabin clipping
    const signX = nVec.x >= 0 ? 1 : -1;
    pos = [signX * (halfW - 0.004), mapped.center[1] + 0.03, mapped.center[2]];
    planeSize = [Math.min(1.12, mapped.extents[2] * 0.7), Math.min(0.42, mapped.extents[1] * 0.62)];
    curveDepth = 0.015;
  } else {
    pos = [
      mapped.center[0] + nVec.x * 0.06,
      mapped.center[1] + nVec.y * 0.06,
      mapped.center[2] + nVec.z * 0.06,
    ];
    planeSize = [Math.min(1.2, mapped.extents[0]), Math.min(0.85, mapped.extents[2])];
    curveDepth = 0.03;
  }

  let glassPos: [number, number, number] | undefined;
  let glassQuat: [number, number, number, number] | undefined;
  let glassSize: [number, number] | undefined;

  if (mapped.hasGlassDamage) {
    if (zName.includes('door')) {
      const signX = nVec.x >= 0 ? 1 : -1;
      const gNormal = new THREE.Vector3(signX, 0.16, 0).normalize();
      const gq = new THREE.Quaternion().setFromUnitVectors(zAxis, gNormal);
      glassPos = [signX * (halfW - 0.13), 1.38, 0.06];
      glassQuat = [gq.x, gq.y, gq.z, gq.w];
      glassSize = [0.92, 0.4];
    } else if (zName.includes('rear')) {
      const gNormal = new THREE.Vector3(0, 0.34, -0.94).normalize();
      const gq = new THREE.Quaternion().setFromUnitVectors(zAxis, gNormal);
      glassPos = [0, 1.44, -(halfL - 0.35)];
      glassQuat = [gq.x, gq.y, gq.z, gq.w];
      glassSize = [1.12, 0.42];
    } else {
      const gNormal = new THREE.Vector3(0, 0.62, 0.78).normalize();
      const gq = new THREE.Quaternion().setFromUnitVectors(zAxis, gNormal);
      glassPos = [0, 1.44, 0.72];
      glassQuat = [gq.x, gq.y, gq.z, gq.w];
      glassSize = [1.24, 0.54];
    }
  }

  let lightPos: [number, number, number] | undefined;
  let lightQuat: [number, number, number, number] | undefined;
  let lightSize: [number, number] | undefined;
  if (mapped.hasLightDamage && (zName.includes('front') || zName.includes('rear'))) {
    const isRear = zName.includes('rear');
    const signZ = isRear ? -1 : 1;
    const sideX = zName.includes('left') ? halfW * 0.68 : zName.includes('right') ? -halfW * 0.68 : halfW * 0.64;
    const lNormal = new THREE.Vector3(sideX > 0 ? 0.2 : -0.2, 0.06, signZ).normalize();
    const lq = new THREE.Quaternion().setFromUnitVectors(zAxis, lNormal);
    lightPos = [sideX, isRear ? 1.04 : 0.96, signZ * (halfL - 0.08)];
    lightQuat = [lq.x, lq.y, lq.z, lq.w];
    lightSize = [0.38, 0.18];
  }

  return {
    pos,
    quat: [q.x, q.y, q.z, q.w],
    planeSize,
    curveDepth,
    glassPos,
    glassQuat,
    glassSize,
    lightPos,
    lightQuat,
    lightSize,
  };
}

interface DamageOverlayRigProps {
  model: VehicleId;
  observations: DamageObservationRef[];
  active: boolean;
  showCallouts: boolean;
  selectedImageId?: string | null;
  onSelectObservation?: (obs: DamageObservationRef) => void;
}

export const DamageOverlayRig: React.FC<DamageOverlayRigProps> = ({
  model,
  observations,
  active,
  showCallouts,
  selectedImageId,
  onSelectObservation,
}) => {
  const items = useMemo(() => {
    const out: Array<{
      key: string;
      obs: DamageObservationRef;
      zone: string;
      box: ZoneBoxSpec;
      mapped: MappedDamageZone | null;
      color: string;
      isPrimaryLabel: boolean;
      decal: ReturnType<typeof computeSurfaceDecalTransform> | null;
      patchGeom: THREE.PlaneGeometry | null;
      scratchTex: ReturnType<typeof getDamageScratchTextures> | null;
      glassTex: THREE.CanvasTexture | null;
      lightCrackTex: THREE.CanvasTexture | null;
    }> = [];
    const seenZones = new Set<string>();

    observations.forEach((obs, idx) => {
      const zones = [obs.damage_zone, ...(obs.additional_zones || [])].filter(
        (z) => z && z !== 'no_visible_damage' && z !== 'none_visible' && z !== 'unclear',
      );
      zones.forEach((zone, zIdx) => {
        if (seenZones.has(zone)) return;
        seenZones.add(zone);

        const mapped = mapDamageToVehicle(model, zone, obs.vehicle_view, obs);
        const seed = 4123 + idx * 97 + zIdx * 31 + zone.length * 13;
        const decal = mapped ? computeSurfaceDecalTransform(model, mapped) : null;
        const patchGeom = decal
          ? createCurvedPatchGeometry(decal.planeSize[0], decal.planeSize[1], decal.curveDepth)
          : null;
        const scratchTex =
          typeof document !== 'undefined'
            ? getDamageScratchTextures(obs.paint_transfer_color, seed)
            : null;
        const glassTex =
          mapped?.hasGlassDamage && typeof document !== 'undefined'
            ? getCrackedGlassTexture(seed + 501)
            : null;
        const lightCrackTex =
          decal?.lightPos && typeof document !== 'undefined'
            ? getCrackedGlassTexture(seed + 887)
            : null;

        out.push({
          key: `${obs.image_id}-${zone}-${idx}-${zIdx}`,
          obs,
          zone,
          box: resolveDamageZoneBox(model, zone),
          mapped,
          color: severityColor(obs.severity),
          isPrimaryLabel: zIdx === 0,
          decal,
          patchGeom,
          scratchTex,
          glassTex,
          lightCrackTex,
        });
      });
    });
    return out;
  }, [model, observations]);

  useEffect(() => {
    return () => {
      for (const item of items) {
        item.patchGeom?.dispose();
      }
    };
  }, [items]);

  if (!items.length) return null;

  return (
    <group name={`damage-overlays-${model}`}>
      {items.map((item) => {
        const isSelected = Boolean(selectedImageId && item.obs.image_id === selectedImageId);
        const sevOpacity =
          item.obs.severity === 'severe' ? 0.68 : item.obs.severity === 'moderate' ? 0.58 : 0.45;

        return (
          <group key={item.key}>
            {/* Contour-fitted metallic scrape, primer scuff & paint-transfer decal (post-collision only) */}
            {active && item.decal && item.patchGeom && item.scratchTex && (
              <mesh
                position={item.decal.pos}
                quaternion={item.decal.quat}
                geometry={item.patchGeom}
              >
                <meshStandardMaterial
                  map={item.scratchTex.map}
                  bumpMap={item.scratchTex.bumpMap}
                  bumpScale={0.032}
                  roughnessMap={item.scratchTex.roughnessMap}
                  roughness={0.76}
                  metalness={0.32}
                  transparent
                  opacity={sevOpacity}
                  depthWrite={false}
                  polygonOffset
                  polygonOffsetFactor={-2}
                  side={THREE.DoubleSide}
                />
              </mesh>
            )}

            {/* Broken/cracked headlight or taillight lens overlay */}
            {active &&
              item.decal?.lightPos &&
              item.decal?.lightQuat &&
              item.decal?.lightSize &&
              item.lightCrackTex && (
                <mesh
                  position={item.decal.lightPos}
                  quaternion={item.decal.lightQuat}
                >
                  <planeGeometry args={item.decal.lightSize} />
                  <meshStandardMaterial
                    map={item.lightCrackTex}
                    color="#475569"
                    transparent
                    opacity={0.86}
                    roughness={0.35}
                    depthWrite={false}
                    polygonOffset
                    polygonOffsetFactor={-3}
                    side={THREE.DoubleSide}
                  />
                </mesh>
              )}

            {/* Evidence-supported radial cracked-glass overlay */}
            {active &&
              item.decal?.glassPos &&
              item.decal?.glassQuat &&
              item.decal?.glassSize &&
              item.glassTex && (
                <mesh
                  position={item.decal.glassPos}
                  quaternion={item.decal.glassQuat}
                >
                  <planeGeometry args={item.decal.glassSize} />
                  <meshStandardMaterial
                    map={item.glassTex}
                    transparent
                    opacity={0.92}
                    roughness={0.18}
                    metalness={0.1}
                    depthWrite={false}
                    polygonOffset
                    polygonOffsetFactor={-3}
                    side={THREE.DoubleSide}
                  />
                </mesh>
              )}

            {/* Wireframe diagnostic zone outline shown ONLY for the primary selected zone */}
            {isSelected && item.isPrimaryLabel && (
              <mesh position={item.box.center}>
                <boxGeometry args={item.box.size} />
                <meshBasicMaterial
                  color={item.color}
                  wireframe
                  transparent
                  opacity={0.48}
                />
              </mesh>
            )}

            {/* Clickable glowing forensic evidence pin */}
            <group
              position={item.box.pinOffset}
              onClick={(e) => {
                e.stopPropagation();
                onSelectObservation?.(item.obs);
              }}
            >
              <mesh>
                <sphereGeometry args={[0.13, 16, 16]} />
                <meshStandardMaterial
                  color={item.color}
                  emissive={item.color}
                  emissiveIntensity={active ? 1.15 : 0.45}
                />
              </mesh>
              <mesh position={[0, -0.24, 0]}>
                <cylinderGeometry args={[0.02, 0.02, 0.48, 8]} />
                <meshStandardMaterial
                  color={item.color}
                  emissive={item.color}
                  emissiveIntensity={active ? 0.75 : 0.3}
                />
              </mesh>
              {showCallouts && item.isPrimaryLabel && (
                <Html center distanceFactor={14} zIndexRange={[20, 0]}>
                  <button
                    type="button"
                    onClick={() => onSelectObservation?.(item.obs)}
                    style={{
                      background: 'rgba(10, 15, 28, 0.92)',
                      color: '#f8fafc',
                      border: `1.5px solid ${item.color}`,
                      borderRadius: '6px',
                      padding: '4px 8px',
                      fontSize: '11px',
                      fontWeight: 600,
                      whiteSpace: 'nowrap',
                      cursor: 'pointer',
                      boxShadow: '0 4px 12px rgba(0,0,0,0.45)',
                    }}
                  >
                    <span style={{ color: item.color }}>{item.obs.severity.toUpperCase()}</span>{' '}
                    {item.box.label}
                    {item.obs.paint_transfer_color && ` · ${item.obs.paint_transfer_color} transfer`}
                    {item.obs.confidence !== null &&
                      ` · ${Math.round(item.obs.confidence * 100)}%`}
                  </button>
                </Html>
              )}
            </group>
          </group>
        );
      })}
    </group>
  );
};
