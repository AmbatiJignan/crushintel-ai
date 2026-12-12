import { WORLD_CONFIG } from './CityConfig';
import { getRacingCircuitProximity } from './RacingCircuitData';
import { getGroundRoadProximity } from './RoadNetworkData';

export const WATER_SURFACE_Y = -1.4;

function hash2D(ix: number, iz: number): number {
  const n = Math.sin(ix * 127.1 + iz * 311.7) * 43758.5453123;
  return n - Math.floor(n);
}

function valueNoise2D(x: number, z: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;

  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);

  const a = hash2D(ix, iz);
  const b = hash2D(ix + 1, iz);
  const c = hash2D(ix, iz + 1);
  const d = hash2D(ix + 1, iz + 1);

  return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
}

export function fbm2D(x: number, z: number, octaves = 4): number {
  let value = 0;
  let amplitude = 0.5;
  let frequency = 1;
  let norm = 0;

  for (let i = 0; i < octaves; i++) {
    value += amplitude * valueNoise2D(x * frequency, z * frequency);
    norm += amplitude;
    amplitude *= 0.5;
    frequency *= 2.04;
  }
  return value / norm;
}

/** Ridged multifractal noise for realistic Indian Deccan / Eastern Ghats hilltops */
export function ridgedNoise2D(x: number, z: number, octaves = 4): number {
  let value = 0;
  let amplitude = 0.5;
  let frequency = 1;
  let norm = 0;

  for (let i = 0; i < octaves; i++) {
    const n = 1 - Math.abs(valueNoise2D(x * frequency, z * frequency) * 2 - 1);
    value += amplitude * n * n;
    norm += amplitude;
    amplitude *= 0.5;
    frequency *= 2.1;
  }
  return value / norm;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/**
 * Computes water depth carving for:
 * 1. Main Eastern Lake (seen in Aerial, Top, Side views)
 * 2. River channel flowing South-East beneath the East Riverfront Bridge
 * 3. Urban Park Pond in South-East district
 */
export function getWaterCarvingDepth(x: number, z: number): number {
  let depth = 0;

  // Main Lake basin centered around (800, -490)
  const lakeDx = (x - 800) / 310;
  const lakeDz = (z + 490) / 290;
  const lakeWarp = (fbm2D(x * 0.004, z * 0.004, 3) - 0.5) * 0.32;
  const lakeR = Math.hypot(lakeDx, lakeDz) + lakeWarp;
  if (lakeR < 1.16) {
    const factor = 1 - smoothstep(0.42, 1.12, lakeR);
    depth = Math.max(depth, factor * 5.2);
  }

  // River Channel curving southward from the lake under the East Bridge (x ~ 415, z ~ 80)
  if (z > -240 && z < 820) {
    const riverCenterX =
      425 + Math.sin((z + 180) * 0.0045) * 85 + Math.cos(z * 0.002) * 35;
    const riverHalfWidth = 68 + Math.sin(z * 0.006) * 14;
    const distRiver = Math.abs(x - riverCenterX);
    if (distRiver < riverHalfWidth * 1.65) {
      const factor =
        1 - smoothstep(riverHalfWidth * 0.42, riverHalfWidth * 1.58, distRiver);
      depth = Math.max(depth, factor * 4.6);
    }
  }

  // Park Pond in South-East green pocket around (275, 555)
  const pondR = Math.hypot((x - 275) / 76, (z - 555) / 60);
  if (pondR < 1.2) {
    const factor = 1 - smoothstep(0.28, 1.15, pondR);
    depth = Math.max(depth, factor * 3.4);
  }

  return depth;
}

/**
 * Un-graded natural terrain height before road flattening.
 */
export function getNaturalBaseHeight(x: number, z: number): number {
  const r = Math.hypot(x, z);

  // Gentle urban valley undulations
  const microUndulation =
    (fbm2D(x * 0.0032 + 12, z * 0.0032 - 7, 4) - 0.5) * 1.8;

  // Outer perimeter hills & ridged Eastern Ghats mountain backdrop
  const hillMask = smoothstep(660, 1380, r);
  const directionalRidge =
    0.72 +
    0.5 * smoothstep(-180, -1150, z) +
    0.32 * smoothstep(-280, -1200, x);
  const ridgeVal = ridgedNoise2D(x * 0.0017 + 31.4, z * 0.0017 + 19.2, 4);
  const fbmVal = fbm2D(x * 0.0022 + 11.1, z * 0.0022 + 5.7, 3);
  const hills =
    hillMask *
    directionalRidge *
    (18 + (ridgeVal * 0.65 + fbmVal * 0.35) * WORLD_CONFIG.maxHillElevation);

  // Subtle green-belt knolls in the northern & southern parks
  const parkKnoll =
    smoothstep(180, 0, Math.hypot(x - 160, z + 520)) * 5.5 +
    smoothstep(160, 0, Math.hypot(x - 180, z - 620)) * 4.5;

  const waterCarve = getWaterCarvingDepth(x, z);
  const waterSuppression = 1 - smoothstep(0.1, 1.8, waterCarve);

  let h =
    0.26 +
    microUndulation * (0.4 + hillMask * 2.4) +
    (hills + parkKnoll) * waterSuppression;
  h -= waterCarve;

  return h;
}

/**
 * Final terrain elevation at world (x, z), seamlessly graded along all ground road corridors
 * and carved along underpass troughs so roads never float or sink.
 */
export function getTerrainHeight(x: number, z: number): number {
  const baseH = getNaturalBaseHeight(x, z);
  const prox = getGroundRoadProximity(x, z, 28);

  if (prox.distance <= 0) {
    return prox.roadElevation - 0.07;
  }

  // Check dedicated Racing Circuit grading in the SE quadrant
  if (x > 280 && z > -20) {
    const circuit = getRacingCircuitProximity(x, z);
    if (circuit.distance <= 0) {
      return circuit.elevation - 0.07;
    }
    if (circuit.distance < 48) {
      const blend = smoothstep(0, 48, circuit.distance);
      return circuit.elevation * (1 - blend) + baseH * blend;
    }
  }

  const waterCarve = getWaterCarvingDepth(x, z);
  if (waterCarve > 0.6) {
    return baseH;
  }

  const transitionWidth = prox.isUnderpass ? 12 : 26;
  if (prox.distance < transitionWidth) {
    const blend = smoothstep(0, transitionWidth, prox.distance);
    return prox.roadElevation * (1 - blend) + baseH * blend;
  }

  return baseH;
}

export type TerrainSurfaceType =
  | 'grass'
  | 'soil'
  | 'rock'
  | 'sand'
  | 'urban_concrete';

export function classifyTerrainSurface(
  x: number,
  z: number,
  height: number,
  slope: number
): TerrainSurfaceType {
  if (height < WATER_SURFACE_Y + 0.9) {
    return 'sand';
  }
  if (slope > 0.36 || height > 46) {
    return 'rock';
  }
  const prox = getGroundRoadProximity(x, z, 18);
  if (prox.distance < 9 && height > 0) {
    return 'urban_concrete';
  }
  const soilPatch = fbm2D(x * 0.011 + 50, z * 0.011 - 20, 3);
  if (slope > 0.21 || soilPatch > 0.63) {
    return 'soil';
  }
  return 'grass';
}
