import { getCityBuildings } from './BuildingLayoutData';
import {
  getPrecomputedRoadCurves,
  isPointClearOfAllRoads,
} from './RoadNetworkData';
import { getTerrainHeight, getWaterCarvingDepth } from './TerrainHeight';

export interface TreePlacement {
  x: number;
  y: number;
  z: number;
  scale: number;
  rotY: number;
  kind: 'neem' | 'banyan' | 'palm' | 'shrub';
}

export interface VegetationDataset {
  neemTrees: TreePlacement[];
  palmTrees: TreePlacement[];
  banyanTrees: TreePlacement[];
  medianShrubs: TreePlacement[];
}

function createRng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

let cachedVeg: VegetationDataset | null = null;

export function getCityVegetation(): VegetationDataset {
  if (cachedVeg) return cachedVeg;

  const buildings = getCityBuildings();
  const curves = getPrecomputedRoadCurves();
  const rand = createRng(55109);

  const neems: TreePlacement[] = [];
  const palms: TreePlacement[] = [];
  const banyans: TreePlacement[] = [];
  const shrubs: TreePlacement[] = [];

  const clearOfBuildings = (x: number, z: number, pad = 4) => {
    for (let i = 0; i < buildings.length; i++) {
      const b = buildings[i];
      const r = Math.max(b.width, b.depth) * 0.58 + pad;
      if (Math.hypot(x - b.x, z - b.z) < r) return false;
    }
    return true;
  };

  // 1. Avenue trees & median flowering shrubs along ground roads
  for (const { def, curve, length } of curves) {
    if (def.isElevated) continue;

    if (def.hasMedian && def.medianWidth >= 1.4) {
      const shrubCount = Math.floor(length / 7.2);
      for (let i = 1; i < shrubCount; i++) {
        const t = i / shrubCount;
        const pt = curve.getPointAt(t);
        shrubs.push({
          x: pt.x,
          y: pt.y + 0.35,
          z: pt.z,
          scale: 0.78 + rand() * 0.45,
          rotY: rand() * Math.PI * 2,
          kind: 'shrub',
        });
      }
    }

    if (
      def.category === 'arterial' ||
      def.category === 'commercial' ||
      def.category === 'residential' ||
      def.category === 'secondary' ||
      def.category === 'national_highway' ||
      def.category === 'state_highway'
    ) {
      const treeSpacing = def.category === 'commercial' ? 22 : 28;
      const count = Math.floor(length / treeSpacing);
      const lateralDist =
        def.width * 0.5 + (def.hasSidewalk ? def.sidewalkWidth + 1.8 : 4.4);

      for (let i = 1; i < count; i++) {
        const t = i / count;
        const pt = curve.getPointAt(t);
        const tan = curve.getTangentAt(t);
        const lenXZ = Math.hypot(tan.x, tan.z) || 1;
        const rx = -tan.z / lenXZ;
        const rz = tan.x / lenXZ;

        for (const side of [-1, 1]) {
          const tx = pt.x + rx * lateralDist * side;
          const tz = pt.z + rz * lateralDist * side;
          if (!isPointClearOfAllRoads(tx, tz, 1.4)) continue;
          if (!clearOfBuildings(tx, tz, 3.2)) continue;
          if (getWaterCarvingDepth(tx, tz) > 0.2) continue;

          const ty = getTerrainHeight(tx, tz);
          if (ty < -0.45) continue;

          const isPalm = def.id.includes('lakefront') && rand() > 0.35;
          const target = isPalm ? palms : neems;
          target.push({
            x: tx,
            y: ty,
            z: tz,
            scale: 0.88 + rand() * 0.42,
            rotY: rand() * Math.PI * 2,
            kind: isPalm ? 'palm' : 'neem',
          });
        }
      }
    }
  }

  // 2. Waterfront palms, Banyan park trees & hillside natural forest groves
  for (let i = 0; i < 1600; i++) {
    const angle = rand() * Math.PI * 2;
    const radius = 85 + rand() * 1190;
    const x = Math.cos(angle) * radius;
    const z = Math.sin(angle) * radius;

    const waterDepth = getWaterCarvingDepth(x, z);
    if (waterDepth > 0.22) continue;
    if (!isPointClearOfAllRoads(x, z, 6)) continue;
    if (!clearOfBuildings(x, z, 5)) continue;

    const y = getTerrainHeight(x, z);
    if (y < -0.7 || y > 74) continue;

    const nearWater =
      waterDepth > 0.02 || (x > 260 && x < 540 && z > -650 && z < 350);
    const roll = rand();

    if (nearWater && roll > 0.45) {
      palms.push({
        x,
        y,
        z,
        scale: 0.9 + rand() * 0.52,
        rotY: rand() * Math.PI * 2,
        kind: 'palm',
      });
    } else if (roll < 0.14 && radius < 780) {
      banyans.push({
        x,
        y,
        z,
        scale: 1.0 + rand() * 0.5,
        rotY: rand() * Math.PI * 2,
        kind: 'banyan',
      });
    } else {
      neems.push({
        x,
        y,
        z,
        scale: 0.85 + rand() * 0.85,
        rotY: rand() * Math.PI * 2,
        kind: 'neem',
      });
    }
  }

  cachedVeg = {
    neemTrees: neems,
    palmTrees: palms,
    banyanTrees: banyans,
    medianShrubs: shrubs,
  };
  return cachedVeg;
}
