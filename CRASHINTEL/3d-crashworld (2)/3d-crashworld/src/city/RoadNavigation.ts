import * as THREE from 'three';
import {
  getPrecomputedRoadCurves,
  ROUNDABOUT_DEFS,
} from './RoadNetworkData';

export interface NavNode {
  id: string;
  x: number;
  y: number;
  z: number;
  neighbors: { to: number; dist: number; roadName: string }[];
}

export interface CityDestination {
  id: string;
  name: string;
  category: string;
  x: number;
  y: number;
  z: number;
}

export const CITY_DESTINATIONS: CityDestination[] = [
  {
    id: 'dest-roundabout',
    name: 'Central 5-Way Monument Roundabout',
    category: 'Landmark',
    x: 0,
    y: 0.3,
    z: 42,
  },
  {
    id: 'dest-cbd-spire',
    name: 'CBD Signature Spire & Secretariat',
    category: 'Business District',
    x: -115,
    y: 0.35,
    z: -170,
  },
  {
    id: 'dest-hitech',
    name: 'Hitech Towers 4-Way Junction',
    category: 'IT Park',
    x: -225,
    y: 0.45,
    z: -330,
  },
  {
    id: 'dest-commercial',
    name: 'MG Commercial Square & Mall',
    category: 'Commercial',
    x: -270,
    y: 0.3,
    z: 205,
  },
  {
    id: 'dest-hospital',
    name: 'East Residential & Riverfront Bridge',
    category: 'Public / Residential',
    x: 575,
    y: 0.55,
    z: 114,
  },
  {
    id: 'dest-lakefront',
    name: 'SH-14 Lakefront Promenade',
    category: 'Green Zone',
    x: 245,
    y: 0.3,
    z: -280,
  },
  {
    id: 'dest-industrial',
    name: 'Industrial & Transit Terminal',
    category: 'Industrial',
    x: -510,
    y: 0.9,
    z: 645,
  },
  {
    id: 'dest-nh-west',
    name: 'NH-65 West City Gate',
    category: 'Highway',
    x: -860,
    y: 3.2,
    z: 410,
  },
  {
    id: 'dest-hilltop',
    name: 'Kailasagiri Hilltop S-Curve',
    category: 'Scenic Hill',
    x: -140,
    y: 26.5,
    z: -885,
  },
  {
    id: 'dest-gp-entrance',
    name: 'CRASHINTEL GP Circuit Entrance',
    category: 'Racing',
    x: 370,
    y: 0.65,
    z: 510,
  },
];

let cachedGraph: NavNode[] | null = null;

/**
 * Builds a connected navigation graph from all city road curves and intersections.
 * Adjacent road samples within 24m (such as crossings and roundabout entrances) are
 * linked so A* finds valid, continuous drivable routes across all districts.
 */
export function getRoadNavigationGraph(): NavNode[] {
  if (cachedGraph) return cachedGraph;

  const curves = getPrecomputedRoadCurves();
  const nodes: NavNode[] = [];

  // 1. Add Roundabout perimeter ring nodes for all roundabouts
  for (const rb of ROUNDABOUT_DEFS) {
    const rRingCount = rb.entryCount >= 5 ? 12 : 8;
    const rRadius = (rb.innerRadius + rb.outerRadius) * 0.5;
    const ringIndices: number[] = [];
    for (let i = 0; i < rRingCount; i++) {
      const ang = (i / rRingCount) * Math.PI * 2;
      const idx = nodes.length;
      ringIndices.push(idx);
      nodes.push({
        id: `${rb.id}-ring-${i}`,
        x: rb.center[0] + Math.cos(ang) * rRadius,
        y: rb.elevation,
        z: rb.center[1] + Math.sin(ang) * rRadius,
        neighbors: [],
      });
    }
    for (let i = 0; i < rRingCount; i++) {
      const a = ringIndices[i];
      const b = ringIndices[(i + 1) % rRingCount];
      const d = Math.hypot(nodes[a].x - nodes[b].x, nodes[a].z - nodes[b].z);
      nodes[a].neighbors.push({ to: b, dist: d, roadName: rb.name });
      nodes[b].neighbors.push({ to: a, dist: d, roadName: rb.name });
    }
  }

  // 2. Sample points along every road curve (~28m spacing)
  for (const { def, curve, length } of curves) {
    const count = Math.max(4, Math.ceil(length / 28));
    const pts = curve.getSpacedPoints(count);
    let prevIdx = -1;

    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      const idx = nodes.length;
      nodes.push({
        id: `${def.id}-${i}`,
        x: p.x,
        y: p.y,
        z: p.z,
        neighbors: [],
      });
      if (prevIdx !== -1) {
        const d = p.distanceTo(pts[i - 1]);
        nodes[prevIdx].neighbors.push({ to: idx, dist: d, roadName: def.name });
        if (def.direction === 'bidirectional') {
          nodes[idx].neighbors.push({ to: prevIdx, dist: d, roadName: def.name });
        }
      }
      prevIdx = idx;
    }
  }

  // 3. Stitch intersections & shared endpoints across different roads (snap radius = 22m, similar elevation)
  for (let i = 0; i < nodes.length; i++) {
    for (let j = i + 1; j < nodes.length; j++) {
      const a = nodes[i];
      const b = nodes[j];
      if (a.id.split('-')[0] === b.id.split('-')[0] && a.id.split('-')[1] === b.id.split('-')[1]) {
        continue;
      }
      const dXZ = Math.hypot(a.x - b.x, a.z - b.z);
      const dY = Math.abs(a.y - b.y);
      if (dXZ < 22 && dY < 2.5) {
        const d = Math.hypot(dXZ, dY);
        if (!a.neighbors.some((n) => n.to === j)) {
          a.neighbors.push({ to: j, dist: d, roadName: 'Junction' });
        }
        if (!b.neighbors.some((n) => n.to === i)) {
          b.neighbors.push({ to: i, dist: d, roadName: 'Junction' });
        }
      }
    }
  }

  cachedGraph = nodes;
  return nodes;
}

export function findNearestNavNode(x: number, y: number, z: number): number {
  const nodes = getRoadNavigationGraph();
  let best = 0;
  let bestScore = Infinity;
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i];
    const score = Math.hypot(x - n.x, z - n.z) + Math.abs(y - n.y) * 4;
    if (score < bestScore) {
      bestScore = score;
      best = i;
    }
  }
  return best;
}

export interface NavigationRouteResult {
  waypoints: THREE.Vector3[];
  roadNames: string[];
  totalDistanceM: number;
}

/**
 * A* shortest-path route solver over connected city roads.
 */
export function computeRoadRoute(
  startX: number,
  startY: number,
  startZ: number,
  destX: number,
  destY: number,
  destZ: number
): NavigationRouteResult {
  const nodes = getRoadNavigationGraph();
  const startIdx = findNearestNavNode(startX, startY, startZ);
  const goalIdx = findNearestNavNode(destX, destY, destZ);

  const gScore = new Float64Array(nodes.length).fill(Infinity);
  const fScore = new Float64Array(nodes.length).fill(Infinity);
  const cameFrom = new Int32Array(nodes.length).fill(-1);
  const cameRoad = new Array<string>(nodes.length).fill('');
  const closed = new Uint8Array(nodes.length);

  const heuristic = (idx: number) =>
    Math.hypot(nodes[idx].x - nodes[goalIdx].x, nodes[idx].z - nodes[goalIdx].z);

  gScore[startIdx] = 0;
  fScore[startIdx] = heuristic(startIdx);
  const open: number[] = [startIdx];

  while (open.length > 0) {
    let bestPos = 0;
    for (let i = 1; i < open.length; i++) {
      if (fScore[open[i]] < fScore[open[bestPos]]) bestPos = i;
    }
    const current = open[bestPos];
    open.splice(bestPos, 1);

    if (current === goalIdx) break;
    if (closed[current]) continue;
    closed[current] = 1;

    for (const edge of nodes[current].neighbors) {
      if (closed[edge.to]) continue;
      const tentativeG = gScore[current] + edge.dist;
      if (tentativeG < gScore[edge.to]) {
        cameFrom[edge.to] = current;
        cameRoad[edge.to] = edge.roadName;
        gScore[edge.to] = tentativeG;
        fScore[edge.to] = tentativeG + heuristic(edge.to);
        if (!open.includes(edge.to)) open.push(edge.to);
      }
    }
  }

  // Reconstruct path
  const revIndices: number[] = [];
  let curr = goalIdx;
  while (curr !== -1) {
    revIndices.push(curr);
    if (curr === startIdx) break;
    curr = cameFrom[curr];
  }

  if (revIndices[revIndices.length - 1] !== startIdx) {
    return { waypoints: [], roadNames: [], totalDistanceM: 0 };
  }

  revIndices.reverse();
  const waypoints = revIndices.map(
    (idx) => new THREE.Vector3(nodes[idx].x, nodes[idx].y + 0.16, nodes[idx].z)
  );
  const roadNames = revIndices.map((idx) => cameRoad[idx] || 'City Road');

  let totalDistanceM = 0;
  for (let i = 1; i < waypoints.length; i++) {
    totalDistanceM += waypoints[i].distanceTo(waypoints[i - 1]);
  }

  return { waypoints, roadNames, totalDistanceM };
}
