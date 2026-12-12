import * as THREE from 'three';
import {
  getGroundRoadProximity,
  GORE_TAPERS,
  INTERSECTION_NODES,
  type PrecomputedRoadCurve,
} from '../../city/RoadNetworkData';
import { getTerrainHeight } from '../../city/TerrainHeight';

/**
 * Generates a continuous horizontal ribbon BufferGeometry along a 3D curve
 * without Frenet twist artifacts by computing lateral vectors against world Y-up.
 */
export function buildRibbonGeometry(
  curve: THREE.CatmullRomCurve3,
  width: number,
  lateralOffset: number,
  verticalOffset: number,
  uvLengthScale = 10,
  stepMetres = 4,
  thickness = 0
): THREE.BufferGeometry {
  const length = curve.getLength();
  const segments = Math.max(16, Math.ceil(length / stepMetres));
  const points = curve.getSpacedPoints(segments);

  const halfW = width * 0.5;
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const leftPts: THREE.Vector3[] = [];
  const rightPts: THREE.Vector3[] = [];

  for (let i = 0; i <= segments; i++) {
    const p = points[i];
    const pPrev = points[Math.max(0, i - 1)];
    const pNext = points[Math.min(segments, i + 1)];

    const tx = pNext.x - pPrev.x;
    const tz = pNext.z - pPrev.z;
    const lenXZ = Math.hypot(tx, tz) || 1;
    const rx = -tz / lenXZ;
    const rz = tx / lenXZ;

    const cx = p.x + rx * lateralOffset;
    const cz = p.z + rz * lateralOffset;
    const cy = p.y + verticalOffset;

    leftPts.push(new THREE.Vector3(cx - rx * halfW, cy, cz - rz * halfW));
    rightPts.push(new THREE.Vector3(cx + rx * halfW, cy, cz + rz * halfW));
  }

  for (let i = 0; i <= segments; i++) {
    const v = (i / segments) * (length / uvLengthScale);
    positions.push(leftPts[i].x, leftPts[i].y, leftPts[i].z);
    normals.push(0, 1, 0);
    uvs.push(0, v);

    positions.push(rightPts[i].x, rightPts[i].y, rightPts[i].z);
    normals.push(0, 1, 0);
    uvs.push(1, v);
  }

  for (let i = 0; i < segments; i++) {
    const a = i * 2;
    const b = a + 1;
    const c = a + 2;
    const d = a + 3;
    indices.push(a, c, b);
    indices.push(b, c, d);
  }

  if (thickness > 0.001) {
    const baseOffset = positions.length / 3;
    for (let i = 0; i <= segments; i++) {
      const v = (i / segments) * (length / uvLengthScale);
      positions.push(leftPts[i].x, leftPts[i].y - thickness, leftPts[i].z);
      normals.push(-1, 0, 0);
      uvs.push(0, v);

      positions.push(rightPts[i].x, rightPts[i].y - thickness, rightPts[i].z);
      normals.push(1, 0, 0);
      uvs.push(1, v);
    }

    for (let i = 0; i < segments; i++) {
      const topL0 = i * 2;
      const topR0 = topL0 + 1;
      const topL1 = topL0 + 2;
      const topR1 = topL0 + 3;

      const botL0 = baseOffset + i * 2;
      const botR0 = botL0 + 1;
      const botL1 = botL0 + 2;
      const botR1 = botL0 + 3;

      indices.push(topL0, botL0, topL1);
      indices.push(topL1, botL0, botL1);
      indices.push(topR0, topR1, botR0);
      indices.push(topR1, botR1, botR0);
      indices.push(botL0, botR0, botL1);
      indices.push(botL1, botR0, botR1);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds merged dashed/solid lane markings, yellow center/median lines,
 * bicycle lane borders, speed-breaker chevrons, gore tapers, and arm-aligned
 * intersection stop lines / zebra crossings cleanly aligned along road elevations.
 */
export function buildLaneMarkingsGeometry(
  precomputed: PrecomputedRoadCurve[]
): {
  whiteMarkings: THREE.BufferGeometry;
  yellowMarkings: THREE.BufferGeometry;
  bikeLaneMarkings: THREE.BufferGeometry;
} {
  const whitePos: number[] = [];
  const whiteIdx: number[] = [];
  const yellowPos: number[] = [];
  const yellowIdx: number[] = [];
  const bikePos: number[] = [];
  const bikeIdx: number[] = [];

  const pushQuad = (
    posArr: number[],
    idxArr: number[],
    p0: THREE.Vector3,
    p1: THREE.Vector3,
    rx: number,
    rz: number,
    halfStripeW: number,
    yOff: number
  ) => {
    const base = posArr.length / 3;
    posArr.push(
      p0.x - rx * halfStripeW,
      p0.y + yOff,
      p0.z - rz * halfStripeW,
      p0.x + rx * halfStripeW,
      p0.y + yOff,
      p0.z + rz * halfStripeW,
      p1.x - rx * halfStripeW,
      p1.y + yOff,
      p1.z - rz * halfStripeW,
      p1.x + rx * halfStripeW,
      p1.y + yOff,
      p1.z + rz * halfStripeW
    );
    idxArr.push(base, base + 2, base + 1, base + 1, base + 2, base + 3);
  };

  const pushArrow = (
    posArr: number[],
    idxArr: number[],
    cx: number,
    cy: number,
    cz: number,
    fx: number,
    fz: number,
    rx: number,
    rz: number
  ) => {
    const s0 = new THREE.Vector3(cx - fx * 1.6, cy, cz - fz * 1.6);
    const s1 = new THREE.Vector3(cx + fx * 0.8, cy, cz + fz * 0.8);
    pushQuad(posArr, idxArr, s0, s1, rx, rz, 0.16, 0);

    const base = posArr.length / 3;
    posArr.push(
      cx + fx * 2.1,
      cy,
      cz + fz * 2.1,
      cx + fx * 0.5 - rx * 0.55,
      cy,
      cz + fz * 0.5 - rz * 0.55,
      cx + fx * 0.5 + rx * 0.55,
      cy,
      cz + fz * 0.5 + rz * 0.55
    );
    idxArr.push(base, base + 1, base + 2);
  };

  for (const { def, curve, length } of precomputed) {
    const step = 3.5;
    const count = Math.max(12, Math.floor(length / step));
    const pts = curve.getSpacedPoints(count);
    const layerLift = 0.015 + def.layerPriority * 0.006;
    const markingYOffset = layerLift + 0.032;

    const halfRoad = def.width * 0.5;
    const bikeInset = def.hasBikeLane ? (def.bikeLaneWidth ?? 1.5) : 0;
    const edgeOffset = halfRoad - 0.55 - bikeInset;

    // Exact lane divider offsets per carriageway
    const dashedOffsets: number[] = [];
    let doubleYellowCenter = false;
    let dashedYellowCenter = false;

    if (def.hasMedian && def.lanes >= 2) {
      const lanesPerSide = Math.max(1, Math.floor(def.lanes / 2));
      const carriagewayW = halfRoad - bikeInset - def.medianWidth * 0.5;
      for (let k = 1; k < lanesPerSide; k++) {
        const off = def.medianWidth * 0.5 + (k / lanesPerSide) * carriagewayW;
        dashedOffsets.push(-off, off);
      }
    } else if (def.direction === 'oneway_forward') {
      if (def.lanes >= 2) {
        const laneW = (def.width - bikeInset * 2) / def.lanes;
        for (let k = 1; k < def.lanes; k++) {
          dashedOffsets.push(-halfRoad + bikeInset + k * laneW);
        }
      }
    } else if (def.lanes >= 4) {
      doubleYellowCenter = true;
      const lanesPerSide = Math.floor(def.lanes / 2);
      const halfDrive = halfRoad - bikeInset;
      for (let k = 1; k < lanesPerSide; k++) {
        const off = (k / lanesPerSide) * halfDrive;
        dashedOffsets.push(-off, off);
      }
    } else if (def.lanes === 2) {
      const noPassing =
        def.category === 'hill_road' ||
        def.category === 'tunnel' ||
        def.category === 'state_highway' ||
        def.curvatureGrade === 's_curve' ||
        def.curvatureGrade === 'sharp_curve' ||
        def.curvatureGrade === 'hairpin';
      if (noPassing) doubleYellowCenter = true;
      else dashedYellowCenter = true;
    }

    for (let i = 0; i < count; i++) {
      const p0 = pts[i];
      const p1 = pts[i + 1];
      const tx = p1.x - p0.x;
      const tz = p1.z - p0.z;
      const lenXZ = Math.hypot(tx, tz) || 1;
      const fx = tx / lenXZ;
      const fz = tz / lenXZ;
      const rx = -fz;
      const rz = fx;

      // White solid carriageway edge lines
      for (const eo of [-edgeOffset, edgeOffset]) {
        const q0 = new THREE.Vector3(p0.x + rx * eo, p0.y, p0.z + rz * eo);
        const q1 = new THREE.Vector3(p1.x + rx * eo, p1.y, p1.z + rz * eo);
        pushQuad(whitePos, whiteIdx, q0, q1, rx, rz, 0.12, markingYOffset);
      }

      // Optional bicycle lane outer green tint strip
      if (def.hasBikeLane && bikeInset > 0.5) {
        for (const sign of [-1, 1]) {
          const bo = sign * (halfRoad - bikeInset * 0.55);
          const q0 = new THREE.Vector3(p0.x + rx * bo, p0.y, p0.z + rz * bo);
          const q1 = new THREE.Vector3(p1.x + rx * bo, p1.y, p1.z + rz * bo);
          pushQuad(
            bikePos,
            bikeIdx,
            q0,
            q1,
            rx,
            rz,
            bikeInset * 0.38,
            markingYOffset - 0.004
          );
        }
      }

      // Median yellow edge lines
      if (def.hasMedian) {
        const medEdge = def.medianWidth * 0.5 + 0.25;
        for (const mo of [-medEdge, medEdge]) {
          const q0 = new THREE.Vector3(p0.x + rx * mo, p0.y, p0.z + rz * mo);
          const q1 = new THREE.Vector3(p1.x + rx * mo, p1.y, p1.z + rz * mo);
          pushQuad(yellowPos, yellowIdx, q0, q1, rx, rz, 0.11, markingYOffset);
        }
      }

      // Undivided center yellow lines
      if (doubleYellowCenter) {
        for (const cy of [-0.18, 0.18]) {
          const q0 = new THREE.Vector3(p0.x + rx * cy, p0.y, p0.z + rz * cy);
          const q1 = new THREE.Vector3(p1.x + rx * cy, p1.y, p1.z + rz * cy);
          pushQuad(yellowPos, yellowIdx, q0, q1, rx, rz, 0.09, markingYOffset);
        }
      } else if (dashedYellowCenter && i % 2 === 0) {
        pushQuad(yellowPos, yellowIdx, p0, p1, rx, rz, 0.1, markingYOffset);
      }

      // Broken white lane dividers
      if (i % 2 === 0) {
        for (const lo of dashedOffsets) {
          const q0 = new THREE.Vector3(p0.x + rx * lo, p0.y, p0.z + rz * lo);
          const q1 = new THREE.Vector3(p1.x + rx * lo, p1.y, p1.z + rz * lo);
          pushQuad(whitePos, whiteIdx, q0, q1, rx, rz, 0.11, markingYOffset);
        }
      }

      // Painted directional lane arrows every ~56m on major roads
      if (
        (def.hasMedian || def.lanes >= 4) &&
        i > 2 &&
        i < count - 2 &&
        i % 16 === 0
      ) {
        const laneOff =
          def.medianWidth * 0.5 + (halfRoad - bikeInset - def.medianWidth * 0.5) * 0.5;
        pushArrow(
          whitePos,
          whiteIdx,
          p0.x - rx * laneOff,
          p0.y + markingYOffset,
          p0.z - rz * laneOff,
          fx,
          fz,
          rx,
          rz
        );
        pushArrow(
          whitePos,
          whiteIdx,
          p0.x + rx * laneOff,
          p0.y + markingYOffset,
          p0.z + rz * laneOff,
          -fx,
          -fz,
          -rx,
          -rz
        );
      }

      // Speed-breaker yellow/white warning bars at 28% & 72% on calmed streets
      if (
        def.hasSpeedBreakers &&
        (i === Math.floor(count * 0.28) || i === Math.floor(count * 0.72))
      ) {
        for (let b = -3; b <= 3; b += 2) {
          const bx = p0.x + rx * (b * (halfRoad * 0.2));
          const bz = p0.z + rz * (b * (halfRoad * 0.2));
          const s0 = new THREE.Vector3(bx - fx * 0.45, p0.y, bz - fz * 0.45);
          const s1 = new THREE.Vector3(bx + fx * 0.45, p0.y, bz + fz * 0.45);
          pushQuad(
            yellowPos,
            yellowIdx,
            s0,
            s1,
            rx,
            rz,
            halfRoad * 0.16,
            markingYOffset + 0.008
          );
        }
      }
    }
  }

  // Highway Merge / Exit Gore Chevron Markings
  for (const gore of GORE_TAPERS) {
    const [fx, fz] = gore.forwardXZ;
    const fLen = Math.hypot(fx, fz) || 1;
    const ux = fx / fLen;
    const uz = fz / fLen;
    const rx = -uz;
    const rz = ux;
    const dirSign = gore.kind === 'exit' ? 1 : -1;
    const yOff = 0.065;

    // Outer V boundary lines
    const baseApex = new THREE.Vector3(gore.apex[0], gore.apex[1], gore.apex[2]);
    const endCenter = new THREE.Vector3(
      gore.apex[0] + ux * dirSign * gore.lengthM,
      gore.apex[1],
      gore.apex[2] + uz * dirSign * gore.lengthM
    );
    const endOuter = new THREE.Vector3(
      endCenter.x + rx * gore.lateralSign * gore.maxWidthM,
      gore.apex[1],
      endCenter.z + rz * gore.lateralSign * gore.maxWidthM
    );
    pushQuad(whitePos, whiteIdx, baseApex, endCenter, rx, rz, 0.16, yOff);
    pushQuad(whitePos, whiteIdx, baseApex, endOuter, rx, rz, 0.16, yOff);

    // Diagonal hatched chevron stripes inside gore wedge
    const stripes = 6;
    for (let s = 1; s < stripes; s++) {
      const frac = s / stripes;
      const cPt = new THREE.Vector3().lerpVectors(baseApex, endCenter, frac);
      const oPt = new THREE.Vector3().lerpVectors(baseApex, endOuter, frac);
      if (cPt.distanceTo(oPt) > 0.6) {
        pushQuad(whitePos, whiteIdx, cPt, oPt, ux, uz, 0.22, yOff);
      }
    }
  }

  // Arm-Aware Intersection Stop Lines & Zebra Crossings (aligned strictly to real road arms)
  for (const node of INTERSECTION_NODES) {
    if (!node.hasZebraCrossings) continue;
    if (
      node.type === 'roundabout_5way' ||
      node.type === 'roundabout_4way' ||
      node.type === 'roundabout_3way'
    ) {
      continue;
    }

    const [nx, ny, nz] = node.position;
    const armAngles: { angle: number; width: number }[] = [];

    for (const rid of node.connectedRoadIds) {
      const item = precomputed.find((c) => c.def.id === rid);
      if (!item || item.def.isElevated) continue;
      const samples = item.samples;

      // Find closest sample on this road to the intersection center
      let closestIdx = 0;
      let minD = Infinity;
      for (let i = 0; i < samples.length; i++) {
        const d = Math.hypot(samples[i].x - nx, samples[i].z - nz);
        if (d < minD) {
          minD = d;
          closestIdx = i;
        }
      }
      if (minD > node.radius + 12) continue;

      const addArm = (dirX: number, dirZ: number) => {
        const len = Math.hypot(dirX, dirZ);
        if (len < 1e-3) return;
        const ang = Math.atan2(dirX / len, dirZ / len);
        const dup = armAngles.some((a) => {
          let diff = Math.abs(a.angle - ang);
          if (diff > Math.PI) diff = Math.PI * 2 - diff;
          return diff < 0.35;
        });
        if (!dup) armAngles.push({ angle: ang, width: item.def.width });
      };

      if (closestIdx < samples.length - 2) {
        const pAhead = samples[Math.min(samples.length - 1, closestIdx + 2)];
        addArm(pAhead.x - nx, pAhead.z - nz);
      }
      if (closestIdx > 1) {
        const pBack = samples[Math.max(0, closestIdx - 2)];
        addArm(pBack.x - nx, pBack.z - nz);
      }
    }

    for (const arm of armAngles) {
      const ax = Math.sin(arm.angle);
      const az = Math.cos(arm.angle);
      const rx = -az;
      const rz = ax;
      const stopDist = node.radius * 0.72;
      const zebraDist = node.radius * 0.88;
      const halfSpan = Math.min(8.5, arm.width * 0.42);
      const yOff = 0.075;

      // Stop line across approaching carriageway half
      const s0 = new THREE.Vector3(
        nx + ax * stopDist - rx * halfSpan,
        ny,
        nz + az * stopDist - rz * halfSpan
      );
      const s1 = new THREE.Vector3(
        nx + ax * stopDist + rx * halfSpan,
        ny,
        nz + az * stopDist + rz * halfSpan
      );
      pushQuad(whitePos, whiteIdx, s0, s1, ax, az, 0.24, yOff);

      // Zebra stripes parallel to road arm
      const stripeCount = Math.max(4, Math.floor(halfSpan / 1.1));
      for (let k = -stripeCount; k <= stripeCount; k += 2) {
        const lat = (k / stripeCount) * (halfSpan * 0.9);
        const z0 = new THREE.Vector3(
          nx + ax * (zebraDist - 1.5) + rx * lat,
          ny,
          nz + az * (zebraDist - 1.5) + rz * lat
        );
        const z1 = new THREE.Vector3(
          nx + ax * (zebraDist + 1.5) + rx * lat,
          ny,
          nz + az * (zebraDist + 1.5) + rz * lat
        );
        pushQuad(whitePos, whiteIdx, z0, z1, rx, rz, 0.42, yOff);
      }
    }
  }

  const makeGeo = (pos: number[], idx: number[]) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    const norm = new Float32Array(pos.length);
    for (let i = 1; i < norm.length; i += 3) norm[i] = 1;
    g.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3));
    g.setIndex(idx);
    return g;
  };

  return {
    whiteMarkings: makeGeo(whitePos, whiteIdx),
    yellowMarkings: makeGeo(yellowPos, yellowIdx),
    bikeLaneMarkings: makeGeo(bikePos, bikeIdx),
  };
}

export interface PierTransform {
  x: number;
  yBottom: number;
  yTop: number;
  z: number;
  rotY: number;
  width: number;
}

/**
 * Computes ground-anchored T-piers for flyovers, ramps, and bridges.
 * Checks underlying ground roads and roundabout so pillars never stand inside traffic lanes.
 */
export function computeFlyoverPiers(
  precomputed: PrecomputedRoadCurve[]
): PierTransform[] {
  const piers: PierTransform[] = [];

  for (const { def, curve, length } of precomputed) {
    if (!def.isElevated) continue;
    const pierSpacing = def.category === 'bridge' ? 36 : 34;
    const count = Math.max(2, Math.floor(length / pierSpacing));

    for (let i = 1; i < count; i++) {
      let t = i / count;
      let pt = curve.getPointAt(t);

      // Avoid dropping a pier directly into the roundabout ring (r = 25..47m)
      const rCenter = Math.hypot(pt.x, pt.z);
      if (rCenter > 24 && rCenter < 48) {
        t = Math.min(0.95, t + 0.045);
        pt = curve.getPointAt(t);
      }

      // Skip pier if it sits inside a non-median ground road carriageway
      const prox = getGroundRoadProximity(pt.x, pt.z, 0);
      if (prox.isOnPavedSurface && prox.distance < -4) {
        continue;
      }

      const tan = curve.getTangentAt(t);
      const groundH = getTerrainHeight(pt.x, pt.z);
      const clearance = pt.y - groundH;
      if (clearance < 2.8) continue;

      piers.push({
        x: pt.x,
        yBottom: groundH - 2.5,
        yTop: pt.y - 1.25,
        z: pt.z,
        rotY: Math.atan2(tan.x, tan.z),
        width: def.width * 0.68,
      });
    }
  }
  return piers;
}
