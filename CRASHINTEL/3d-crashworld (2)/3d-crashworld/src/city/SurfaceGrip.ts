import type { WeatherPresetId } from './CityConfig';
import { getRacingCircuitProximity } from './RacingCircuitData';
import {
  getGroundRoadProximity,
  getParkingProximity,
  getPrecomputedRoadCurves,
  ROUNDABOUT_DEFS,
} from './RoadNetworkData';
import { getTerrainHeight, WATER_SURFACE_Y } from './TerrainHeight';

export type DrivableSurfaceType =
  | 'dry_asphalt'
  | 'wet_asphalt'
  | 'heavy_rain'
  | 'racing_asphalt'
  | 'gravel'
  | 'grass'
  | 'dirt';

export interface DrivableSurfaceInfo {
  elevation: number;
  surfaceType: DrivableSurfaceType;
  gripMultiplier: number;
  rollingResistance: number;
  isElevatedDeck: boolean;
}

/**
 * Resolves exact drivable elevation and surface friction at (x, z)
 * given the vehicle's current Y height (so cars smoothly drive onto elevated
 * flyovers, curved loop ramps, and the river bridge without falling through,
 * AND can also drive beneath flyovers on ground roads!).
 */
export function getDrivableSurfaceInfo(
  x: number,
  z: number,
  currentY: number,
  weather: WeatherPresetId
): DrivableSurfaceInfo {
  const curves = getPrecomputedRoadCurves();
  const isRain = weather === 'light_rain';
  const isHeavyRain = weather === 'heavy_rain';

  // 1. Check elevated flyover, ramp, and river bridge decks first
  let bestDeckY = -Infinity;
  let bestDeckDiff = Infinity;

  for (let i = 0; i < curves.length; i++) {
    const { def, samples } = curves[i];
    if (!def.isElevated) continue;

    const halfW = def.width * 0.5 + 0.6;
    for (let j = 0; j < samples.length - 1; j++) {
      const a = samples[j];
      const b = samples[j + 1];
      const abx = b.x - a.x;
      const abz = b.z - a.z;
      const lenSq = abx * abx + abz * abz;
      if (lenSq < 1e-6) continue;

      let t = ((x - a.x) * abx + (z - a.z) * abz) / lenSq;
      if (t < 0 || t > 1) {
        if (t < -0.04 || t > 1.04) continue;
        t = Math.max(0, Math.min(1, t));
      }

      const px = a.x + abx * t;
      const pz = a.z + abz * t;
      const d = Math.hypot(x - px, z - pz);
      if (d <= halfW) {
        const deckY = a.y + (b.y - a.y) * t + 0.06;
        const vDiff = Math.abs(currentY - deckY);
        if (vDiff < 3.4 && vDiff < bestDeckDiff) {
          bestDeckDiff = vDiff;
          bestDeckY = deckY;
        }
      }
    }
  }

  if (bestDeckY > -Infinity) {
    return {
      elevation: bestDeckY,
      surfaceType: isHeavyRain
        ? 'heavy_rain'
        : isRain
          ? 'wet_asphalt'
          : 'dry_asphalt',
      gripMultiplier: isHeavyRain ? 0.62 : isRain ? 0.8 : 1.0,
      rollingResistance: isHeavyRain ? 0.022 : 0.012,
      isElevatedDeck: true,
    };
  }

  // 2. Check Dedicated Racing Circuit
  if (x > 280 && z > -20) {
    const circuit = getRacingCircuitProximity(x, z);
    if (circuit.isOnTrack) {
      return {
        elevation: circuit.elevation + 0.05,
        surfaceType: isHeavyRain
          ? 'heavy_rain'
          : isRain
            ? 'wet_asphalt'
            : 'racing_asphalt',
        gripMultiplier: isHeavyRain ? 0.72 : isRain ? 0.88 : 1.16,
        rollingResistance: 0.009,
        isElevatedDeck: false,
      };
    }
    if (circuit.isOnRunoff) {
      const groundH = getTerrainHeight(x, z);
      return {
        elevation: groundH,
        surfaceType: 'gravel',
        gripMultiplier: 0.54,
        rollingResistance: 0.048,
        isElevatedDeck: false,
      };
    }
  }

  // 3. Check Parking Areas, Ground Roads, Tunnels & Roundabouts
  const park = getParkingProximity(x, z, 0);
  if (park.distance <= 0.4) {
    return {
      elevation: park.elevation + 0.05,
      surfaceType: isHeavyRain
        ? 'heavy_rain'
        : isRain
          ? 'wet_asphalt'
          : 'dry_asphalt',
      gripMultiplier: isHeavyRain ? 0.65 : isRain ? 0.82 : 1.0,
      rollingResistance: 0.013,
      isElevatedDeck: false,
    };
  }

  const groundH = Math.max(WATER_SURFACE_Y + 0.2, getTerrainHeight(x, z));
  const roadProx = getGroundRoadProximity(x, z, 0);
  if (roadProx.isOnPavedSurface) {
    const useTunnelDeck =
      roadProx.isTunnel && Math.abs(currentY - roadProx.roadElevation) < 5.5;
    return {
      elevation: useTunnelDeck
        ? roadProx.roadElevation + 0.05
        : Math.max(groundH, roadProx.roadElevation + 0.04),
      surfaceType: roadProx.isTunnel
        ? 'dry_asphalt'
        : isHeavyRain
          ? 'heavy_rain'
          : isRain
            ? 'wet_asphalt'
            : 'dry_asphalt',
      gripMultiplier: roadProx.isTunnel
        ? 1.02
        : isHeavyRain
          ? 0.62
          : isRain
            ? 0.8
            : 1.0,
      rollingResistance: isHeavyRain && !roadProx.isTunnel ? 0.022 : 0.012,
      isElevatedDeck: false,
    };
  }

  // 4. Off-road Terrain (Sand/Dirt/Grass)
  const isShore = groundH < WATER_SURFACE_Y + 1.0;
  return {
    elevation: groundH,
    surfaceType: isShore ? 'dirt' : 'grass',
    gripMultiplier: isHeavyRain ? 0.44 : isShore ? 0.62 : 0.56,
    rollingResistance: isShore ? 0.036 : 0.042,
    isElevatedDeck: false,
  };
}

export interface RoadBoundaryInfo {
  isOnValidSurface: boolean;
  offRoadDistance: number;
  inwardNormalX: number;
  inwardNormalZ: number;
}

/**
 * Computes road-only driving containment against all valid city roads,
 * roundabouts, bridges, flyovers, and the racing circuit.
 */
export function getRoadBoundaryContainment(
  x: number,
  z: number,
  currentY: number
): RoadBoundaryInfo {
  const curves = getPrecomputedRoadCurves();
  let minEdgeDist = Infinity;
  let bestPx = 0;
  let bestPz = 0;

  // 1. All Roundabouts check (Large 5-way, Jubilee 4-way, Industrial 3-way)
  for (let i = 0; i < ROUNDABOUT_DEFS.length; i++) {
    const rb = ROUNDABOUT_DEFS[i];
    const distCenter = Math.hypot(x - rb.center[0], z - rb.center[1]);
    const roundEdge = distCenter - (rb.outerRadius + 3);
    if (distCenter > 1e-3 && roundEdge < minEdgeDist) {
      minEdgeDist = roundEdge;
      const midR = (rb.innerRadius + rb.outerRadius) * 0.5;
      bestPx = rb.center[0] + ((x - rb.center[0]) / distCenter) * midR;
      bestPz = rb.center[1] + ((z - rb.center[1]) / distCenter) * midR;
    }
  }

  // 1b. Parking Areas & Driveways
  const park = getParkingProximity(x, z, 0.5);
  if (park.isInside) {
    return {
      isOnValidSurface: true,
      offRoadDistance: 0,
      inwardNormalX: 0,
      inwardNormalZ: 0,
    };
  }

  // 2. Elevated decks & ground roads
  for (let i = 0; i < curves.length; i++) {
    const { def, samples } = curves[i];
    if (def.isElevated && Math.abs(currentY - samples[0].y) > 4 && currentY < 2.2) {
      // Quick skip when clearly on ground; still check exact samples if vehicle is elevated
    }

    const halfW = def.width * 0.5 + (def.hasSidewalk ? 1.2 : 1.8);
    for (let j = 0; j < samples.length - 1; j++) {
      const a = samples[j];
      const b = samples[j + 1];
      if (def.isElevated) {
        const approxY = (a.y + b.y) * 0.5;
        if (Math.abs(currentY - approxY) > 3.6) continue;
      }

      const abx = b.x - a.x;
      const abz = b.z - a.z;
      const lenSq = abx * abx + abz * abz;
      if (lenSq < 1e-6) continue;
      let t = ((x - a.x) * abx + (z - a.z) * abz) / lenSq;
      t = Math.max(0, Math.min(1, t));
      const px = a.x + abx * t;
      const pz = a.z + abz * t;
      const edgeDist = Math.hypot(x - px, z - pz) - halfW;
      if (edgeDist < minEdgeDist) {
        minEdgeDist = edgeDist;
        bestPx = px;
        bestPz = pz;
      }
    }
  }

  // 3. Dedicated Racing Circuit + Run-off apron
  if (x > 260 && z > -40) {
    const circuit = getRacingCircuitProximity(x, z);
    if (circuit.isOnTrack || circuit.isOnRunoff) {
      return {
        isOnValidSurface: true,
        offRoadDistance: 0,
        inwardNormalX: 0,
        inwardNormalZ: 0,
      };
    }
  }

  if (minEdgeDist <= 0.4) {
    return {
      isOnValidSurface: true,
      offRoadDistance: 0,
      inwardNormalX: 0,
      inwardNormalZ: 0,
    };
  }

  const dx = bestPx - x;
  const dz = bestPz - z;
  const len = Math.hypot(dx, dz) || 1;
  return {
    isOnValidSurface: false,
    offRoadDistance: minEdgeDist - 0.4,
    inwardNormalX: dx / len,
    inwardNormalZ: dz / len,
  };
}
