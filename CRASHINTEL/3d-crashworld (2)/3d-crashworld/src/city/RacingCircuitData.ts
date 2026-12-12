import * as THREE from 'three';

export interface RaceCheckpoint {
  index: number;
  name: string;
  position: THREE.Vector3;
  tangent: THREE.Vector3;
  rotY: number;
  width: number;
}

/**
 * Dedicated Closed-Loop Racing Circuit ("CRASHINTEL GP International Circuit")
 * Located in the South-Eastern outskirts & lakeside straight, physically connected
 * to the city road network while maintaining dedicated FIA-style racing width (18m),
 * sweeping high-speed turns, a tight hairpin, and a technical chicane.
 */
const CIRCUIT_CONTROL_POINTS: [number, number, number][] = [
  [580, 0.65, 620],  // Start/Finish Main Straight (Heading North-East)
  [820, 1.2, 540],   // Turn 1 Fast Right Sweeper
  [1010, 2.2, 340],  // Lakeside Straight
  [975, 2.4, 85],    // Turn 2 Technical Braking Zone
  [815, 1.6, 25],    // Turn 3 Hairpin Apex
  [765, 1.4, 185],   // Chicane Entry
  [860, 1.8, 315],   // Chicane Exit
  [685, 1.1, 415],   // Back Sweeper
  [445, 0.75, 480],  // West Hairpin Entry
  [360, 0.7, 610],   // Final Corner onto Main Straight
];

export const RACING_CIRCUIT_WIDTH = 18;
export const RACING_CIRCUIT_CHECKPOINT_COUNT = 8;

let cachedCircuitCurve: THREE.CatmullRomCurve3 | null = null;
let cachedCircuitSamples: THREE.Vector3[] | null = null;
let cachedCheckpoints: RaceCheckpoint[] | null = null;

export function getRacingCircuitCurve(): THREE.CatmullRomCurve3 {
  if (cachedCircuitCurve) return cachedCircuitCurve;
  const pts = CIRCUIT_CONTROL_POINTS.map(([x, y, z]) => new THREE.Vector3(x, y, z));
  cachedCircuitCurve = new THREE.CatmullRomCurve3(pts, true, 'catmullrom', 0.4);
  return cachedCircuitCurve;
}

export function getRacingCircuitSamples(): THREE.Vector3[] {
  if (cachedCircuitSamples) return cachedCircuitSamples;
  const curve = getRacingCircuitCurve();
  const len = curve.getLength();
  cachedCircuitSamples = curve.getSpacedPoints(Math.max(120, Math.ceil(len / 8)));
  return cachedCircuitSamples;
}

export function getRacingCheckpoints(): RaceCheckpoint[] {
  if (cachedCheckpoints) return cachedCheckpoints;
  const curve = getRacingCircuitCurve();
  const list: RaceCheckpoint[] = [];
  for (let i = 0; i < RACING_CIRCUIT_CHECKPOINT_COUNT; i++) {
    const t = i / RACING_CIRCUIT_CHECKPOINT_COUNT;
    const position = curve.getPointAt(t);
    const tangent = curve.getTangentAt(t).normalize();
    list.push({
      index: i,
      name: i === 0 ? 'Start / Finish' : `Checkpoint ${i}`,
      position,
      tangent,
      rotY: Math.atan2(tangent.x, tangent.z),
      width: RACING_CIRCUIT_WIDTH + 2,
    });
  }
  cachedCheckpoints = list;
  return list;
}

export function getRacingCircuitProximity(x: number, z: number): {
  distance: number;
  elevation: number;
  isOnTrack: boolean;
  isOnRunoff: boolean;
} {
  const samples = getRacingCircuitSamples();
  let minD = Infinity;
  let bestY = 0.7;
  const halfW = RACING_CIRCUIT_WIDTH * 0.5;

  for (let i = 0; i < samples.length; i++) {
    const a = samples[i];
    const b = samples[(i + 1) % samples.length];
    const abx = b.x - a.x;
    const abz = b.z - a.z;
    const lenSq = abx * abx + abz * abz;
    if (lenSq < 1e-6) continue;
    let t = ((x - a.x) * abx + (z - a.z) * abz) / lenSq;
    t = Math.max(0, Math.min(1, t));
    const px = a.x + abx * t;
    const pz = a.z + abz * t;
    const d = Math.hypot(x - px, z - pz);
    if (d < minD) {
      minD = d;
      bestY = a.y + (b.y - a.y) * t;
    }
  }

  return {
    distance: minD - halfW,
    elevation: bestY,
    isOnTrack: minD <= halfW,
    isOnRunoff: minD > halfW && minD <= halfW + 7.5,
  };
}
