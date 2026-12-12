import { memo, useEffect, useMemo } from 'react';
import * as THREE from 'three';
import {
  getCityBuildings,
  type BuildingPlacement,
} from '../../city/BuildingLayoutData';
import {
  applyVertexColor,
  normalizeAndMergeGeometries,
} from '../../utils/GeometryBatcher';
import {
  getGlassTowerTextures,
  getResidentialFacadeTextures,
} from '../../utils/PBRTextures';

interface IndianCityBuildingsProps {
  isNight: boolean;
}

const UNIT_BOX = new THREE.BoxGeometry(1, 1, 1);

function pushPart(
  bucket: THREE.BufferGeometry[],
  baseMat: THREE.Matrix4,
  lx: number,
  ly: number,
  lz: number,
  sx: number,
  sy: number,
  sz: number,
  colorHex?: string,
  rx = 0,
  ry = 0,
  rz = 0,
  customProto?: THREE.BufferGeometry
) {
  const g = (customProto ?? UNIT_BOX).clone();
  const localMat = new THREE.Matrix4().compose(
    new THREE.Vector3(lx, ly, lz),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)),
    new THREE.Vector3(sx, sy, sz)
  );
  const worldMat = new THREE.Matrix4().multiplyMatrices(baseMat, localMat);
  g.applyMatrix4(worldMat);
  if (colorHex !== undefined) {
    applyVertexColor(g, colorHex);
  }
  bucket.push(g);
}

function buildBatchedCityGeometry(buildings: BuildingPlacement[]) {
  const foundationDepth = 2.2;

  const solidNoShadow: THREE.BufferGeometry[] = [];
  const solidShadow: THREE.BufferGeometry[] = [];
  const metalShadow: THREE.BufferGeometry[] = [];
  const glassCanopy: THREE.BufferGeometry[] = [];
  const glassFacadeA: THREE.BufferGeometry[] = [];
  const glassFacadeB: THREE.BufferGeometry[] = [];
  const resFacadeWarm: THREE.BufferGeometry[] = [];
  const resFacadeCool: THREE.BufferGeometry[] = [];
  const resFacadeSand: THREE.BufferGeometry[] = [];
  const accentEmissive: THREE.BufferGeometry[] = [];

  const cylProtoCache = new Map<string, THREE.BufferGeometry>();
  const getCyl = (rt: number, rb: number, h: number, segs: number) => {
    const k = `${rt.toFixed(2)}_${rb.toFixed(2)}_${h.toFixed(2)}_${segs}`;
    let c = cylProtoCache.get(k);
    if (!c) {
      c = new THREE.CylinderGeometry(rt, rb, h, segs);
      cylProtoCache.set(k, c);
    }
    return c;
  };
  const domeProto = new THREE.SphereGeometry(
    7.5,
    16,
    10,
    0,
    Math.PI * 2,
    0,
    Math.PI * 0.55
  );

  for (let i = 0; i < buildings.length; i++) {
    const b = buildings[i];
    const baseMat = new THREE.Matrix4().compose(
      new THREE.Vector3(b.x, b.y, b.z),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(0, b.rotY, 0)),
      new THREE.Vector3(1, 1, 1)
    );
    const glassBucket = b.seed % 2 === 0 ? glassFacadeA : glassFacadeB;
    const resBucket =
      b.seed % 3 === 0
        ? resFacadeWarm
        : b.seed % 3 === 1
          ? resFacadeCool
          : resFacadeSand;

    if (b.archetype === 'signature_spire') {
      const baseH = b.height * 0.42;
      const midH = b.height * 0.34;
      const topH = b.height * 0.24;
      pushPart(solidNoShadow, baseMat, 0, -foundationDepth * 0.5, 0, b.width + 4, foundationDepth, b.depth + 4, '#64748b');
      pushPart(solidShadow, baseMat, 0, 3, 0, b.width + 6, 6, b.depth + 6, '#cbd5e1');
      pushPart(glassBucket, baseMat, 0, baseH * 0.5 + 4, 0, b.width, baseH, b.depth);
      pushPart(glassBucket, baseMat, 0, baseH + midH * 0.5 + 4, 0, b.width * 0.76, midH, b.depth * 0.76);
      pushPart(glassBucket, baseMat, 0, baseH + midH + topH * 0.5 + 4, 0, b.width * 0.52, topH, b.depth * 0.52);
      pushPart(accentEmissive, baseMat, 0, b.height + 4.3, 0, b.width * 0.54, 0.8, b.depth * 0.54, '#38bdf8');
      pushPart(metalShadow, baseMat, 0, b.height + 14, 0, 1, 1, 1, '#e2e8f0', 0, 0, 0, getCyl(0.35, 1.8, 22, 10));
      continue;
    }

    if (b.archetype === 'government_bhavan') {
      pushPart(solidNoShadow, baseMat, 0, -foundationDepth * 0.5, 0, b.width + 8, foundationDepth, b.depth + 8, '#94a3b8');
      pushPart(solidShadow, baseMat, 0, 1.4, 0, b.width + 6, 2.8, b.depth + 6, '#d6cfc2');
      pushPart(resBucket, baseMat, 0, b.height * 0.5 + 2.4, 0, b.width, b.height, b.depth, b.wallColor);
      const pillarProto = getCyl(0.7, 0.85, b.height, 8);
      for (const px of [-22, -14, -6, 6, 14, 22]) {
        pushPart(solidShadow, baseMat, px, b.height * 0.5 + 2.4, b.depth * 0.5 + 1.4, 1, 1, 1, '#f5efe4', 0, 0, 0, pillarProto);
      }
      pushPart(solidShadow, baseMat, 0, b.height + 3.0, b.depth * 0.5 + 1.2, b.width + 2, 1.8, 3.8, b.accentColor);
      pushPart(solidShadow, baseMat, 0, b.height + 6.5, 0, 1, 1, 1, '#e7e0d2', 0, 0, 0, domeProto);
      pushPart(metalShadow, baseMat, 0, b.height + 16, 0, 1, 1, 1, '#e2e8f0', 0, 0, 0, getCyl(0.15, 0.22, 10, 6));
      continue;
    }

    if (b.archetype === 'it_park_twin') {
      const towerW = b.width * 0.38;
      const gap = b.width * 0.26;
      pushPart(solidNoShadow, baseMat, 0, -foundationDepth * 0.5, 0, b.width + 4, foundationDepth, b.depth + 4, '#64748b');
      pushPart(solidShadow, baseMat, 0, 3.5, 0, b.width + 4, 7, b.depth + 4, '#dbe4ee');
      pushPart(glassBucket, baseMat, -gap, b.height * 0.5 + 5, 0, towerW, b.height, b.depth);
      pushPart(glassBucket, baseMat, gap, b.height * 0.5 + 5, 0, towerW, b.height, b.depth);
      pushPart(metalShadow, baseMat, 0, b.height * 0.62, 0, gap * 2, 7.5, b.depth * 0.62, '#94a3b8');
      continue;
    }

    if (b.archetype === 'glass_skyscraper' || b.archetype === 'hotel_tower') {
      pushPart(solidNoShadow, baseMat, 0, -foundationDepth * 0.5, 0, b.width + 2, foundationDepth, b.depth + 2, '#64748b');
      pushPart(solidShadow, baseMat, 0, 2.5, 0, b.width + 2.5, 5, b.depth + 2.5, b.wallColor);
      pushPart(glassCanopy, baseMat, 0, 4.4, b.depth * 0.5 + 2.5, b.width * 0.45, 0.35, 3.8, '#93c5fd');
      pushPart(glassBucket, baseMat, 0, b.height * 0.5 + 3, 0, b.width, b.height, b.depth);
      pushPart(metalShadow, baseMat, -b.width * 0.36, b.height * 0.5 + 3, b.depth * 0.5 + 0.3, 0.55, b.height, 0.7, '#94a3b8');
      pushPart(metalShadow, baseMat, b.width * 0.36, b.height * 0.5 + 3, b.depth * 0.5 + 0.3, 0.55, b.height, 0.7, '#94a3b8');
      pushPart(solidShadow, baseMat, 0, b.height + 4.2, 0, b.width * 0.68, 3.4, b.depth * 0.68, '#475569');
      continue;
    }

    if (b.archetype === 'shopping_mall' || b.archetype === 'commercial_retail') {
      pushPart(solidNoShadow, baseMat, 0, -foundationDepth * 0.5, 0, b.width + 2, foundationDepth, b.depth + 2, '#64748b');
      pushPart(resBucket, baseMat, 0, b.height * 0.5, 0, b.width, b.height, b.depth, '#ffffff');
      pushPart(accentEmissive, baseMat, 0, 2.2, b.depth * 0.5 + 0.3, b.width * 0.92, 4.0, 0.6, '#2b6782');
      pushPart(solidShadow, baseMat, 0, 4.5, b.depth * 0.5 + 1.6, b.width * 0.96, 0.45, 3.2, b.accentColor);
      pushPart(accentEmissive, baseMat, 0, 5.5, b.depth * 0.5 + 0.45, b.width * 0.68, 1.3, 0.35, b.accentColor);
      continue;
    }

    if (b.archetype === 'hospital') {
      pushPart(solidNoShadow, baseMat, 0, -foundationDepth * 0.5, 0, b.width + 6, foundationDepth, b.depth + 6, '#94a3b8');
      pushPart(resBucket, baseMat, 0, b.height * 0.5, 0, b.width, b.height, b.depth, '#f8fafc');
      pushPart(solidShadow, baseMat, 0, 4.2, b.depth * 0.5 + 4, 16, 0.8, 8, '#e2e8f0');
      pushPart(accentEmissive, baseMat, 0, b.height * 0.72, b.depth * 0.5 + 0.3, 4.5, 1.4, 0.4, '#dc2626');
      pushPart(accentEmissive, baseMat, 0, b.height * 0.72, b.depth * 0.5 + 0.3, 1.4, 4.5, 0.4, '#dc2626');
      continue;
    }

    if (b.archetype === 'fire_station' || b.archetype === 'police_station') {
      const isFire = b.archetype === 'fire_station';
      pushPart(solidNoShadow, baseMat, 0, -foundationDepth * 0.5, 0, b.width + 4, foundationDepth, b.depth + 4, '#94a3b8');
      pushPart(solidShadow, baseMat, 0, b.height * 0.5, 0, b.width, b.height, b.depth, b.wallColor);
      pushPart(accentEmissive, baseMat, 0, b.height + 0.55, 0, b.width + 0.6, 1.1, b.depth + 0.6, b.accentColor);
      for (const bx of [-b.width * 0.25, 0, b.width * 0.25]) {
        pushPart(solidNoShadow, baseMat, bx, 2.4, b.depth * 0.5 + 0.15, b.width * 0.2, 4.5, 0.35, isFire ? '#7f1d1d' : '#1e3a8a');
      }
      continue;
    }

    if (b.archetype === 'school_campus') {
      pushPart(solidNoShadow, baseMat, 0, -foundationDepth * 0.5, 0, b.width + 8, foundationDepth, b.depth + 8, '#94a3b8');
      pushPart(resBucket, baseMat, 0, b.height * 0.5, -b.depth * 0.28, b.width, b.height, b.depth * 0.42, b.wallColor);
      pushPart(resBucket, baseMat, -b.width * 0.38, b.height * 0.5, b.depth * 0.15, b.width * 0.24, b.height, b.depth * 0.55, b.wallColor);
      pushPart(resBucket, baseMat, b.width * 0.38, b.height * 0.5, b.depth * 0.15, b.width * 0.24, b.height, b.depth * 0.55, b.wallColor);
      pushPart(solidShadow, baseMat, 0, b.height + 0.5, -b.depth * 0.28, b.width + 0.8, 1.0, b.depth * 0.44, b.accentColor);
      continue;
    }

    if (b.archetype === 'transit_terminal' || b.archetype === 'petrol_station') {
      const isPetrol = b.archetype === 'petrol_station';
      pushPart(solidNoShadow, baseMat, 0, -0.3, 0, b.width + 8, 1.2, b.depth + 8, '#78808a');
      pushPart(solidShadow, baseMat, 0, b.height, 0, b.width, 1.4, b.depth, isPetrol ? '#f8fafc' : '#e2e8f0');
      pushPart(accentEmissive, baseMat, 0, b.height + 0.5, 0, b.width + 0.4, 0.55, b.depth + 0.4, b.accentColor);
      const colProto = getCyl(0.45, 0.55, b.height, 8);
      for (const cx of [-b.width * 0.35, 0, b.width * 0.35]) {
        pushPart(solidShadow, baseMat, cx, b.height * 0.5, 0, 1, 1, 1, '#cbd5e1', 0, 0, 0, colProto);
      }
      pushPart(solidShadow, baseMat, -b.width * 0.3, 2.2, -b.depth * 0.28, b.width * 0.32, 4.4, b.depth * 0.36, '#f1f5f9');
      if (isPetrol) {
        for (const px of [-b.width * 0.2, b.width * 0.2]) {
          pushPart(solidShadow, baseMat, px, 0.75, 2.2, 3.4, 0.35, 1.4, '#cbd5e1');
          pushPart(solidShadow, baseMat, px, 1.6, 2.2, 0.9, 1.45, 0.65, b.accentColor);
        }
      } else {
        for (const pz of [-b.depth * 0.22, b.depth * 0.22]) {
          pushPart(solidNoShadow, baseMat, 0, 0.45, pz, b.width * 0.88, 0.75, 3.2, '#cbd5e1');
        }
      }
      continue;
    }

    if (b.archetype === 'warehouse' || b.archetype === 'factory') {
      pushPart(solidNoShadow, baseMat, 0, -foundationDepth * 0.5, 0, b.width + 4, foundationDepth, b.depth + 4, '#64748b');
      pushPart(metalShadow, baseMat, 0, b.height * 0.5, 0, b.width, b.height, b.depth, b.wallColor);
      pushPart(metalShadow, baseMat, 0, b.height + 1.4, 0, b.width + 1.2, 2.4, b.depth + 1.2, b.accentColor);
      if (b.archetype === 'factory') {
        pushPart(solidShadow, baseMat, b.width * 0.25, b.height + 5.5, 0, 1, 1, 1, '#475569', 0, 0, 0, getCyl(1.0, 1.3, 8, 10));
      }
      continue;
    }

    // Residential Apartments & Independent Indian Houses
    const isHouse = b.archetype === 'indian_house';
    pushPart(solidNoShadow, baseMat, 0, -foundationDepth * 0.5, 0, b.width + 2, foundationDepth, b.depth + 2, '#64748b');
    pushPart(resBucket, baseMat, 0, b.height * 0.5, 0, b.width, b.height, b.depth, '#ffffff');

    if (!isHouse) {
      for (const ratio of [0.32, 0.58, 0.82]) {
        pushPart(solidShadow, baseMat, 0, b.height * ratio, b.depth * 0.5 + 0.65, b.width * 0.72, 0.35, 1.4, b.accentColor);
        pushPart(glassCanopy, baseMat, 0, b.height * ratio + 0.65, b.depth * 0.5 + 1.3, b.width * 0.72, 0.9, 0.08, '#94a3b8');
      }
    }

    pushPart(solidShadow, baseMat, 0, 2.8, b.depth * 0.5 + 1.1, b.width * 0.34, 0.35, 2.2, b.accentColor);
    pushPart(solidNoShadow, baseMat, 0, 1.35, b.depth * 0.5 + 0.08, 1.8, 2.5, 0.22, '#451a03');

    for (const ax of [-b.width * 0.32, b.width * 0.32]) {
      pushPart(solidShadow, baseMat, ax, b.height * 0.46, b.depth * 0.5 + 0.22, 0.95, 0.65, 0.38, '#e2e8f0');
    }

    pushPart(solidShadow, baseMat, 0, b.height + 0.55, 0, b.width + 0.4, 1.1, b.depth + 0.4, b.wallColor);
    pushPart(solidShadow, baseMat, -b.width * 0.2, b.height + 2.1, 0, b.width * 0.28, 2.4, b.depth * 0.28, b.accentColor);
    pushPart(solidShadow, baseMat, b.width * 0.22, b.height + 2.0, 0, 1, 1, 1, '#0284c7', 0, 0, 0, getCyl(1.1, 1.1, 1.9, 10));

    if (b.hasSolar) {
      pushPart(metalShadow, baseMat, 0, b.height + 1.55, -b.depth * 0.18, b.width * 0.46, 0.14, b.depth * 0.28, '#1e3a8a', 0.32, 0, 0);
    }

    if (b.hasCompoundWall) {
      pushPart(solidShadow, baseMat, 0, 0.75, -b.depth * 0.62, b.width * 1.28, 1.5, 0.35, b.wallColor);
      pushPart(solidShadow, baseMat, -b.width * 0.64, 0.75, 0, 0.35, 1.5, b.depth * 1.24, b.wallColor);
      pushPart(solidShadow, baseMat, b.width * 0.64, 0.75, 0, 0.35, 1.5, b.depth * 1.24, b.wallColor);
      for (const gx of [-2.2, 2.2]) {
        pushPart(solidShadow, baseMat, gx, 1.0, b.depth * 0.62, 0.7, 2.0, 0.7, b.accentColor);
      }
    }
  }

  for (const proto of cylProtoCache.values()) proto.dispose();
  domeProto.dispose();

  return {
    solidNoShadowGeo: normalizeAndMergeGeometries(solidNoShadow, true),
    solidShadowGeo: normalizeAndMergeGeometries(solidShadow, true),
    metalShadowGeo: normalizeAndMergeGeometries(metalShadow, true),
    glassCanopyGeo: normalizeAndMergeGeometries(glassCanopy, true),
    glassFacadeAGeo: normalizeAndMergeGeometries(glassFacadeA, false),
    glassFacadeBGeo: normalizeAndMergeGeometries(glassFacadeB, false),
    resFacadeWarmGeo: normalizeAndMergeGeometries(resFacadeWarm, true),
    resFacadeCoolGeo: normalizeAndMergeGeometries(resFacadeCool, true),
    resFacadeSandGeo: normalizeAndMergeGeometries(resFacadeSand, true),
    accentEmissiveGeo: normalizeAndMergeGeometries(accentEmissive, true),
  };
}

export const IndianCityBuildings = memo(function IndianCityBuildings({
  isNight,
}: IndianCityBuildingsProps) {
  const buildings = useMemo(() => getCityBuildings(), []);

  const glassTexA = useMemo(() => getGlassTowerTextures('#3a7fa3', 701), []);
  const glassTexB = useMemo(() => getGlassTowerTextures('#3e8580', 702), []);
  const resTexWarm = useMemo(
    () => getResidentialFacadeTextures('#efe3d0', '#b45309', 901),
    []
  );
  const resTexCool = useMemo(
    () => getResidentialFacadeTextures('#e2e8f0', '#475569', 902),
    []
  );
  const resTexSand = useMemo(
    () => getResidentialFacadeTextures('#e6d5bd', '#9a3412', 903),
    []
  );

  const batched = useMemo(() => buildBatchedCityGeometry(buildings), [buildings]);

  useEffect(() => {
    return () => {
      Object.values(batched).forEach((g) => g?.dispose());
    };
  }, [batched]);

  const emissiveStrength = isNight ? 1.35 : 0.05;

  return (
    <group name="indian-city-buildings">
      {batched.solidNoShadowGeo && (
        <mesh geometry={batched.solidNoShadowGeo} receiveShadow>
          <meshStandardMaterial vertexColors roughness={0.86} />
        </mesh>
      )}
      {batched.solidShadowGeo && (
        <mesh geometry={batched.solidShadowGeo} castShadow receiveShadow>
          <meshStandardMaterial vertexColors roughness={0.74} />
        </mesh>
      )}
      {batched.metalShadowGeo && (
        <mesh geometry={batched.metalShadowGeo} castShadow receiveShadow>
          <meshStandardMaterial vertexColors metalness={0.55} roughness={0.3} />
        </mesh>
      )}
      {batched.glassCanopyGeo && (
        <mesh geometry={batched.glassCanopyGeo}>
          <meshStandardMaterial
            vertexColors
            metalness={0.55}
            roughness={0.22}
            transparent
            opacity={0.68}
          />
        </mesh>
      )}
      {batched.glassFacadeAGeo && (
        <mesh geometry={batched.glassFacadeAGeo} castShadow receiveShadow>
          <meshStandardMaterial
            map={glassTexA.map}
            roughnessMap={glassTexA.roughnessMap}
            emissiveMap={glassTexA.emissiveMap}
            emissive="#ffe2b0"
            emissiveIntensity={emissiveStrength}
            metalness={0.55}
            roughness={0.22}
            envMapIntensity={1.4}
          />
        </mesh>
      )}
      {batched.glassFacadeBGeo && (
        <mesh geometry={batched.glassFacadeBGeo} castShadow receiveShadow>
          <meshStandardMaterial
            map={glassTexB.map}
            roughnessMap={glassTexB.roughnessMap}
            emissiveMap={glassTexB.emissiveMap}
            emissive="#ffe2b0"
            emissiveIntensity={emissiveStrength}
            metalness={0.55}
            roughness={0.22}
            envMapIntensity={1.4}
          />
        </mesh>
      )}
      {batched.resFacadeWarmGeo && (
        <mesh geometry={batched.resFacadeWarmGeo} castShadow receiveShadow>
          <meshStandardMaterial
            vertexColors
            map={resTexWarm.map}
            emissiveMap={resTexWarm.emissiveMap}
            emissive="#ffdca8"
            emissiveIntensity={emissiveStrength}
            roughness={0.74}
          />
        </mesh>
      )}
      {batched.resFacadeCoolGeo && (
        <mesh geometry={batched.resFacadeCoolGeo} castShadow receiveShadow>
          <meshStandardMaterial
            vertexColors
            map={resTexCool.map}
            emissiveMap={resTexCool.emissiveMap}
            emissive="#ffdca8"
            emissiveIntensity={emissiveStrength}
            roughness={0.74}
          />
        </mesh>
      )}
      {batched.resFacadeSandGeo && (
        <mesh geometry={batched.resFacadeSandGeo} castShadow receiveShadow>
          <meshStandardMaterial
            vertexColors
            map={resTexSand.map}
            emissiveMap={resTexSand.emissiveMap}
            emissive="#ffdca8"
            emissiveIntensity={emissiveStrength}
            roughness={0.74}
          />
        </mesh>
      )}
      {batched.accentEmissiveGeo && (
        <mesh geometry={batched.accentEmissiveGeo}>
          <meshStandardMaterial
            vertexColors
            emissive="#fde68a"
            emissiveIntensity={isNight ? 1.15 : 0.14}
            roughness={0.35}
          />
        </mesh>
      )}
    </group>
  );
});
