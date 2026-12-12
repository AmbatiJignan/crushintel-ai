import * as THREE from 'three';

export interface BodyStation {
  /** Longitudinal coordinate along vehicle (+Z is front, -Z is rear) */
  z: number;
  yBottom: number;
  yBelt: number;
  yTop: number;
  halfWBottom: number;
  halfWBelt: number;
  halfWTop: number;
}

/**
 * Lofts a smooth sculpted 3D automotive body shell across multiple cross-sectional
 * stations (lower rocker, flared beltline shoulder, and tapered cabin/bonnet crown).
 * Produces genuine sculpted automotive surfaces instead of primitive boxes.
 */
export function buildSculptedShellGeometry(
  stations: BodyStation[]
): THREE.BufferGeometry {
  // 8-point symmetric cross-section loop around each station:
  // 0: bottom-left, 1: belt-left, 2: roof-left, 3: roof-center,
  // 4: roof-right, 5: belt-right, 6: bottom-right, 7: bottom-center
  const ringPoints = 8;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let s = 0; s < stations.length; s++) {
    const st = stations[s];
    const v = s / (stations.length - 1);
    const crownLift = (st.yTop - st.yBelt) * 0.12;
    const pts: [number, number][] = [
      [-st.halfWBottom, st.yBottom],
      [-st.halfWBelt, st.yBelt],
      [-st.halfWTop, st.yTop],
      [0, st.yTop + crownLift],
      [st.halfWTop, st.yTop],
      [st.halfWBelt, st.yBelt],
      [st.halfWBottom, st.yBottom],
      [0, st.yBottom],
    ];

    for (let r = 0; r < ringPoints; r++) {
      positions.push(pts[r][0], pts[r][1], st.z);
      uvs.push(r / ringPoints, v);
    }
  }

  for (let s = 0; s < stations.length - 1; s++) {
    for (let r = 0; r < ringPoints; r++) {
      const nextR = (r + 1) % ringPoints;
      const a = s * ringPoints + r;
      const b = s * ringPoints + nextR;
      const c = (s + 1) * ringPoints + r;
      const d = (s + 1) * ringPoints + nextR;
      // Outward-facing CCW winding for +Z forward, +Y up
      indices.push(a, c, b);
      indices.push(b, c, d);
    }
  }

  // Cap rear (station 0, outward normal -Z) and front (last station, outward normal +Z)
  const firstCenterIdx = positions.length / 3;
  const s0 = stations[0];
  positions.push(0, (s0.yBottom + s0.yBelt) * 0.5, s0.z);
  uvs.push(0.5, 0);
  for (let r = 0; r < ringPoints; r++) {
    const nextR = (r + 1) % ringPoints;
    indices.push(firstCenterIdx, r, nextR);
  }

  const lastCenterIdx = positions.length / 3;
  const sN = stations[stations.length - 1];
  const lastBase = (stations.length - 1) * ringPoints;
  positions.push(0, (sN.yBottom + sN.yBelt) * 0.5, sN.z);
  uvs.push(0.5, 1);
  for (let r = 0; r < ringPoints; r++) {
    const nextR = (r + 1) % ringPoints;
    indices.push(lastCenterIdx, lastBase + nextR, lastBase + r);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Generates a LatheGeometry rubber tire with realistic rounded sidewall shoulder.
 */
export function buildTireGeometry(
  outerRadius: number,
  width: number
): THREE.BufferGeometry {
  const rimRadius = outerRadius * 0.64;
  const hw = width * 0.5;
  const profile: THREE.Vector2[] = [
    new THREE.Vector2(rimRadius, -hw * 0.85),
    new THREE.Vector2(outerRadius * 0.94, -hw),
    new THREE.Vector2(outerRadius, -hw * 0.72),
    new THREE.Vector2(outerRadius, hw * 0.72),
    new THREE.Vector2(outerRadius * 0.94, hw),
    new THREE.Vector2(rimRadius, hw * 0.85),
    new THREE.Vector2(rimRadius, -hw * 0.85),
  ];
  const geo = new THREE.LatheGeometry(profile, 32);
  geo.rotateZ(Math.PI / 2);
  geo.computeVertexNormals();
  return geo;
}

const vehicleTexCache = new Map<string, THREE.CanvasTexture>();

export function getTireTreadTexture(): THREE.CanvasTexture {
  const key = 'tire-tread';
  const existing = vehicleTexCache.get(key);
  if (existing) return existing;

  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#1b1d21';
  ctx.fillRect(0, 0, 256, 256);

  ctx.strokeStyle = '#0e1013';
  ctx.lineWidth = 6;
  for (let y = 0; y < 256; y += 24) {
    ctx.beginPath();
    ctx.moveTo(20, y);
    ctx.lineTo(128, y + 10);
    ctx.lineTo(236, y);
    ctx.stroke();
  }
  ctx.fillStyle = '#101216';
  ctx.fillRect(118, 0, 20, 256);

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(1, 8);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  vehicleTexCache.set(key, tex);
  return tex;
}

export function getPlateTexture(
  topLabel: string,
  accentColor = '#111827'
): THREE.CanvasTexture {
  const key = `plate-${topLabel}-${accentColor}`;
  const existing = vehicleTexCache.get(key);
  if (existing) return existing;

  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 64;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = accentColor;
  ctx.fillRect(0, 0, 256, 64);
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 3;
  ctx.strokeRect(3, 3, 250, 58);

  ctx.fillStyle = '#f8fafc';
  ctx.font = 'bold 20px Inter, Segoe UI, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(topLabel, 128, 33);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  vehicleTexCache.set(key, tex);
  return tex;
}

export function getClusterTexture(brand: 'toyota' | 'bmw'): THREE.CanvasTexture {
  const key = `cluster-${brand}`;
  const existing = vehicleTexCache.get(key);
  if (existing) return existing;

  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 160;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#070b14';
  ctx.fillRect(0, 0, 512, 160);

  const ringColor = brand === 'bmw' ? '#38bdf8' : '#f8fafc';
  const accent = brand === 'bmw' ? '#f97316' : '#38bdf8';

  for (const cx of [135, 377]) {
    ctx.strokeStyle = ringColor;
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.arc(cx, 84, 56, Math.PI * 0.75, Math.PI * 2.25);
    ctx.stroke();

    ctx.strokeStyle = accent;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(cx, 84, 44, Math.PI * 0.85, Math.PI * 1.9);
    ctx.stroke();
  }

  ctx.fillStyle = '#e2e8f0';
  ctx.font = 'bold 22px Inter, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(brand === 'bmw' ? 'M SPORT' : '4x4 AUTO', 256, 76);
  ctx.fillStyle = accent;
  ctx.font = '16px Inter, sans-serif';
  ctx.fillText('KM/H • RPM', 256, 108);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  vehicleTexCache.set(key, tex);
  return tex;
}

export function getCarPaintRoughnessMap(): THREE.CanvasTexture {
  const key = 'car-paint-roughness';
  const existing = vehicleTexCache.get(key);
  if (existing) return existing;

  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#323232';
  ctx.fillRect(0, 0, 256, 256);

  let s = 44211;
  const rand = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
  for (let i = 0; i < 6000; i++) {
    const v = Math.floor(38 + rand() * 34);
    ctx.fillStyle = `rgb(${v},${v},${v})`;
    ctx.fillRect(rand() * 256, rand() * 256, 1.4, 1.4);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(6, 6);
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;
  vehicleTexCache.set(key, tex);
  return tex;
}
