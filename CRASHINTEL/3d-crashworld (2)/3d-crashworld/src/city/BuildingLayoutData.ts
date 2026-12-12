import {
  getNearestRoadFrame,
  isPointClearOfAllRoads,
} from './RoadNetworkData';
import { getTerrainHeight, getWaterCarvingDepth } from './TerrainHeight';

export type BuildingArchetype =
  | 'signature_spire'
  | 'glass_skyscraper'
  | 'it_park_twin'
  | 'shopping_mall'
  | 'commercial_retail'
  | 'hotel_tower'
  | 'highrise_apartment'
  | 'midrise_apartment'
  | 'indian_house'
  | 'hospital'
  | 'school_campus'
  | 'transit_terminal'
  | 'petrol_station'
  | 'government_bhavan'
  | 'fire_station'
  | 'police_station'
  | 'warehouse'
  | 'factory';

export interface BuildingPlacement {
  id: string;
  archetype: BuildingArchetype;
  x: number;
  y: number;
  z: number;
  rotY: number;
  width: number;
  depth: number;
  height: number;
  wallColor: string;
  accentColor: string;
  glassTint: string;
  hasSolar: boolean;
  hasCompoundWall: boolean;
  seed: number;
}

function createRng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function overlapsExisting(
  x: number,
  z: number,
  halfDiag: number,
  placed: BuildingPlacement[]
): boolean {
  for (let i = 0; i < placed.length; i++) {
    const b = placed[i];
    const bDiag = Math.hypot(b.width, b.depth) * 0.5 + 3.2;
    if (Math.hypot(x - b.x, z - b.z) < halfDiag + bDiag) {
      return true;
    }
  }
  return false;
}

function tryPlaceRoadAligned(
  placed: BuildingPlacement[],
  spec: Omit<BuildingPlacement, 'y' | 'rotY'>,
  rotOffset = 0,
  maxRoadDistance = 120
): void {
  const clearance = Math.max(spec.width, spec.depth) * 0.52 + 3.2;
  if (!isPointClearOfAllRoads(spec.x, spec.z, clearance)) return;
  if (getWaterCarvingDepth(spec.x, spec.z) > 0.12) return;
  if (overlapsExisting(spec.x, spec.z, clearance, placed)) return;

  const y = getTerrainHeight(spec.x, spec.z);
  if (y < -0.35) return;

  const roadFrame = getNearestRoadFrame(spec.x, spec.z);
  const rotY =
    roadFrame.distance <= maxRoadDistance ? roadFrame.rotY + rotOffset : rotOffset;

  placed.push({ ...spec, y, rotY });
}

let cachedBuildings: BuildingPlacement[] | null = null;

export function getCityBuildings(): BuildingPlacement[] {
  if (cachedBuildings) return cachedBuildings;

  const placed: BuildingPlacement[] = [];
  const rand = createRng(20261208);

  // 1. Hand-placed Hero Landmarks & Public Infrastructure (verified clear of roads)
  const landmarks: Omit<BuildingPlacement, 'y'>[] = [
    {
      id: 'hero-cbd-spire',
      archetype: 'signature_spire',
      x: -78,
      z: -255,
      rotY: 0.25,
      width: 34,
      depth: 34,
      height: 124,
      wallColor: '#dbeafe',
      accentColor: '#1e3a8a',
      glassTint: '#2c6e91',
      hasSolar: false,
      hasCompoundWall: false,
      seed: 101,
    },
    {
      id: 'hero-it-park-1',
      archetype: 'it_park_twin',
      x: -185,
      z: -415,
      rotY: -0.45,
      width: 52,
      depth: 26,
      height: 78,
      wallColor: '#e2e8f0',
      accentColor: '#0284c7',
      glassTint: '#317396',
      hasSolar: true,
      hasCompoundWall: false,
      seed: 102,
    },
    {
      id: 'hero-cbd-tower-a',
      archetype: 'glass_skyscraper',
      x: 42,
      z: -245,
      rotY: 0.15,
      width: 28,
      depth: 28,
      height: 88,
      wallColor: '#cbd5e1',
      accentColor: '#1d4ed8',
      glassTint: '#255e7e',
      hasSolar: false,
      hasCompoundWall: false,
      seed: 103,
    },
    {
      id: 'hero-cbd-tower-b',
      archetype: 'glass_skyscraper',
      x: 105,
      z: -310,
      rotY: -0.3,
      width: 26,
      depth: 24,
      height: 76,
      wallColor: '#e2e8f0',
      accentColor: '#0f766e',
      glassTint: '#2b6f75',
      hasSolar: false,
      hasCompoundWall: false,
      seed: 104,
    },
    {
      id: 'hero-cbd-tower-c',
      archetype: 'glass_skyscraper',
      x: -295,
      z: -270,
      rotY: 0.6,
      width: 28,
      depth: 26,
      height: 68,
      wallColor: '#cbd5e1',
      accentColor: '#334155',
      glassTint: '#375e80',
      hasSolar: false,
      hasCompoundWall: false,
      seed: 105,
    },
    {
      id: 'hero-central-mall',
      archetype: 'shopping_mall',
      x: -395,
      z: 15,
      rotY: 1.57,
      width: 50,
      depth: 32,
      height: 24,
      wallColor: '#f1e7d8',
      accentColor: '#b45309',
      glassTint: '#387699',
      hasSolar: true,
      hasCompoundWall: false,
      seed: 106,
    },
    {
      id: 'hero-lakefront-hotel',
      archetype: 'hotel_tower',
      x: 155,
      z: -160,
      rotY: 0.52,
      width: 32,
      depth: 22,
      height: 54,
      wallColor: '#efe5d6',
      accentColor: '#92400e',
      glassTint: '#36758f',
      hasSolar: true,
      hasCompoundWall: false,
      seed: 107,
    },
    {
      id: 'hero-government-bhavan',
      archetype: 'government_bhavan',
      x: -28,
      z: -445,
      rotY: 0.08,
      width: 62,
      depth: 34,
      height: 26,
      wallColor: '#f3ebd9',
      accentColor: '#b45309',
      glassTint: '#2b5876',
      hasSolar: true,
      hasCompoundWall: true,
      seed: 112,
    },
    {
      id: 'hero-city-hospital',
      archetype: 'hospital',
      x: 120,
      z: 270,
      rotY: -0.25,
      width: 48,
      depth: 32,
      height: 28,
      wallColor: '#f8fafc',
      accentColor: '#dc2626',
      glassTint: '#3b82a6',
      hasSolar: true,
      hasCompoundWall: true,
      seed: 108,
    },
    {
      id: 'hero-college-campus',
      archetype: 'school_campus',
      x: 565,
      z: 490,
      rotY: 0.12,
      width: 56,
      depth: 40,
      height: 16,
      wallColor: '#f3e3c9',
      accentColor: '#b91c1c',
      glassTint: '#335f7d',
      hasSolar: true,
      hasCompoundWall: true,
      seed: 109,
    },
    {
      id: 'hero-transit-terminal',
      archetype: 'transit_terminal',
      x: -510,
      z: 525,
      rotY: 0.25,
      width: 58,
      depth: 30,
      height: 15,
      wallColor: '#e5e7eb',
      accentColor: '#1d4ed8',
      glassTint: '#2e6582',
      hasSolar: true,
      hasCompoundWall: false,
      seed: 110,
    },
    {
      id: 'hero-petrol-station',
      archetype: 'petrol_station',
      x: -605,
      z: 195,
      rotY: -0.45,
      width: 26,
      depth: 18,
      height: 7.5,
      wallColor: '#f8fafc',
      accentColor: '#ea580c',
      glassTint: '#3b7ea1',
      hasSolar: true,
      hasCompoundWall: false,
      seed: 111,
    },
    {
      id: 'hero-fire-station',
      archetype: 'fire_station',
      x: -170,
      z: 265,
      rotY: -0.42,
      width: 30,
      depth: 22,
      height: 11,
      wallColor: '#f8fafc',
      accentColor: '#dc2626',
      glassTint: '#334155',
      hasSolar: true,
      hasCompoundWall: true,
      seed: 113,
    },
    {
      id: 'hero-police-station',
      archetype: 'police_station',
      x: -105,
      z: 325,
      rotY: 0.35,
      width: 28,
      depth: 20,
      height: 12,
      wallColor: '#e2e8f0',
      accentColor: '#1d4ed8',
      glassTint: '#334155',
      hasSolar: true,
      hasCompoundWall: true,
      seed: 114,
    },
  ];

  for (const lm of landmarks) {
    const clearance = Math.max(lm.width, lm.depth) * 0.52;
    if (!isPointClearOfAllRoads(lm.x, lm.z, clearance * 0.8)) continue;
    const y = getTerrainHeight(lm.x, lm.z);
    if (y > -0.35) {
      placed.push({ ...lm, y });
    }
  }

  // 2. CBD Skyscrapers & Corporate Towers (road-aligned)
  const glassTints = ['#2a6585', '#285a73', '#35738a', '#2d6e6e', '#3a6289'];
  for (let i = 0; i < 95; i++) {
    const x = -450 + rand() * 720;
    const z = -660 + rand() * 520;
    const isHigh = rand() > 0.42;
    tryPlaceRoadAligned(placed, {
      id: `cbd-${i}`,
      archetype: rand() > 0.24 ? 'glass_skyscraper' : 'hotel_tower',
      x,
      z,
      width: 20 + rand() * 14,
      depth: 18 + rand() * 12,
      height: isHigh ? 48 + rand() * 50 : 28 + rand() * 20,
      wallColor: '#dce3ec',
      accentColor: '#1e40af',
      glassTint: glassTints[i % glassTints.length],
      hasSolar: rand() > 0.5,
      hasCompoundWall: false,
      seed: 300 + i,
    });
  }

  // 3. Commercial Boulevard Retail & Office Complexes (strictly facing street)
  const commercialWalls = ['#efe3d0', '#e5dcd1', '#e8dfd5', '#d9e2ec'];
  const commercialAccents = ['#b45309', '#0369a1', '#991b1b', '#0f766e'];
  for (let i = 0; i < 110; i++) {
    const x = -540 + rand() * 480;
    const z = -140 + rand() * 510;
    tryPlaceRoadAligned(placed, {
      id: `comm-${i}`,
      archetype: rand() > 0.2 ? 'commercial_retail' : 'hotel_tower',
      x,
      z,
      width: 18 + rand() * 14,
      depth: 14 + rand() * 10,
      height: 15 + rand() * 18,
      wallColor: commercialWalls[i % commercialWalls.length],
      accentColor: commercialAccents[i % commercialAccents.length],
      glassTint: glassTints[i % glassTints.length],
      hasSolar: rand() > 0.5,
      hasCompoundWall: false,
      seed: 500 + i,
    });
  }

  // 4. Residential District (East & South-East: High-rises, Mid-rises, Independent Houses)
  const resWalls = ['#f1e5d1', '#e8d8c3', '#e5e7eb', '#f3ead8', '#dfd7ca'];
  const resAccents = ['#b45309', '#9a3412', '#475569', '#0f766e', '#a16207'];

  for (let i = 0; i < 110; i++) {
    const x = 130 + rand() * 660;
    const z = -220 + rand() * 700;
    const isTower = rand() > 0.5;
    tryPlaceRoadAligned(placed, {
      id: `res-apt-${i}`,
      archetype: isTower ? 'highrise_apartment' : 'midrise_apartment',
      x,
      z,
      width: isTower ? 20 + rand() * 10 : 16 + rand() * 10,
      depth: isTower ? 17 + rand() * 8 : 14 + rand() * 8,
      height: isTower ? 32 + rand() * 28 : 15 + rand() * 12,
      wallColor: resWalls[i % resWalls.length],
      accentColor: resAccents[i % resAccents.length],
      glassTint: '#2c5368',
      hasSolar: rand() > 0.4,
      hasCompoundWall: true,
      seed: 700 + i,
    });
  }

  for (let i = 0; i < 140; i++) {
    const x = 210 + rand() * 590;
    const z = 110 + rand() * 570;
    tryPlaceRoadAligned(placed, {
      id: `res-house-${i}`,
      archetype: 'indian_house',
      x,
      z,
      width: 10 + rand() * 4.5,
      depth: 9.5 + rand() * 4.5,
      height: 6.8 + rand() * 4.2,
      wallColor: resWalls[(i + 2) % resWalls.length],
      accentColor: resAccents[(i + 1) % resAccents.length],
      glassTint: '#1f4559',
      hasSolar: rand() > 0.5,
      hasCompoundWall: true,
      seed: 900 + i,
    });
  }

  // Perimeter buildings framing Central Roundabout & Inner Ring
  for (let i = 0; i < 38; i++) {
    const angle = rand() * Math.PI * 2;
    const radius = 92 + rand() * 195;
    const x = Math.cos(angle) * radius;
    const z = Math.sin(angle) * radius;
    tryPlaceRoadAligned(placed, {
      id: `ring-apt-${i}`,
      archetype: rand() > 0.48 ? 'midrise_apartment' : 'commercial_retail',
      x,
      z,
      width: 18 + rand() * 10,
      depth: 14 + rand() * 8,
      height: 18 + rand() * 22,
      wallColor: resWalls[i % resWalls.length],
      accentColor: resAccents[i % resAccents.length],
      glassTint: glassTints[i % glassTints.length],
      hasSolar: rand() > 0.5,
      hasCompoundWall: false,
      seed: 1100 + i,
    });
  }

  // 5. Industrial District (South-West Warehouses & Factories, road-aligned)
  for (let i = 0; i < 55; i++) {
    const x = -800 + rand() * 490;
    const z = 330 + rand() * 400;
    tryPlaceRoadAligned(placed, {
      id: `ind-${i}`,
      archetype: i % 2 === 0 ? 'warehouse' : 'factory',
      x,
      z,
      width: 28 + rand() * 18,
      depth: 20 + rand() * 12,
      height: 9 + rand() * 6,
      wallColor: '#cbd5e1',
      accentColor: i % 2 === 0 ? '#334155' : '#0369a1',
      glassTint: '#334155',
      hasSolar: rand() > 0.35,
      hasCompoundWall: false,
      seed: 1300 + i,
    });
  }

  cachedBuildings = placed;
  return placed;
}
