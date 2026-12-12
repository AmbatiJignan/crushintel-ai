import * as THREE from 'three';

export interface PBRTextureSet {
  map: THREE.CanvasTexture;
  normalMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
}

const textureCache = new Map<string, PBRTextureSet | THREE.CanvasTexture>();

function createCanvas(size: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  return [canvas, ctx];
}

function seededRand(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function configureTexture(
  canvas: HTMLCanvasElement,
  repeatX: number,
  repeatY: number,
  isColor: boolean
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = 8;
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function heightBufferToNormalCanvas(
  heightData: Uint8Array,
  w: number,
  h: number,
  strength: number
): HTMLCanvasElement {
  const [outCanvas, outCtx] = createCanvas(w);
  const outImg = outCtx.createImageData(w, h);
  const dst = outImg.data;
  const inv255 = 1 / 255;

  for (let y = 0; y < h; y++) {
    const ym = ((y - 1 + h) % h) * w;
    const yp = ((y + 1) % h) * w;
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const xm = (x - 1 + w) % w;
      const xp = (x + 1) % w;
      const dx = (heightData[row + xp] - heightData[row + xm]) * inv255 * strength;
      const dy = (heightData[yp + x] - heightData[ym + x]) * inv255 * strength;
      const nx = -dx;
      const ny = -dy;
      const nz = 1.0;
      const invLen = 1 / Math.hypot(nx, ny, nz);

      const idx = (row + x) * 4;
      dst[idx] = Math.round((nx * invLen * 0.5 + 0.5) * 255);
      dst[idx + 1] = Math.round((ny * invLen * 0.5 + 0.5) * 255);
      dst[idx + 2] = Math.round((nz * invLen * 0.5 + 0.5) * 255);
      dst[idx + 3] = 255;
    }
  }
  outCtx.putImageData(outImg, 0, 0);
  return outCanvas;
}

function heightCanvasToNormalCanvas(
  heightCanvas: HTMLCanvasElement,
  strength: number
): HTMLCanvasElement {
  const w = heightCanvas.width;
  const h = heightCanvas.height;
  const src = heightCanvas.getContext('2d')!.getImageData(0, 0, w, h).data;
  const heightData = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) {
    heightData[i] = src[i * 4];
  }
  return heightBufferToNormalCanvas(heightData, w, h, strength);
}

function canvasFromRgba(size: number, rgba: Uint8ClampedArray): HTMLCanvasElement {
  const [canvas, ctx] = createCanvas(size);
  const img = new ImageData(new Uint8ClampedArray(rgba), size, size);
  ctx.putImageData(img, 0, 0);
  return canvas;
}

export function getAsphaltTextures(repeatX = 1, repeatY = 12): PBRTextureSet {
  const key = `asphalt-${repeatX}-${repeatY}`;
  const existing = textureCache.get(key);
  if (existing && 'map' in existing) return existing;

  const size = 256;
  const pixels = size * size;
  const rand = seededRand(104729);
  const albedo = new Uint8ClampedArray(pixels * 4);
  const rough = new Uint8ClampedArray(pixels * 4);
  const heightData = new Uint8Array(pixels);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const p = y * size + x;
      const idx = p * 4;
      // Subtle longitudinal tire-track wear
      const track = Math.sin((x / size) * Math.PI * 4) * 6;
      const v = Math.max(20, Math.min(84, Math.round(36 + rand() * 34 - track)));
      albedo[idx] = v;
      albedo[idx + 1] = v + 2;
      albedo[idx + 2] = v + 5;
      albedo[idx + 3] = 255;

      const hv = Math.round(95 + rand() * 65);
      heightData[p] = hv;

      const rv = Math.round(188 + rand() * 52);
      rough[idx] = rv;
      rough[idx + 1] = rv;
      rough[idx + 2] = rv;
      rough[idx + 3] = 255;
    }
  }

  const albedoC = canvasFromRgba(size, albedo);
  const albedoCtx = albedoC.getContext('2d')!;
  albedoCtx.strokeStyle = 'rgba(18, 20, 24, 0.45)';
  albedoCtx.lineWidth = 1.1;
  for (let c = 0; c < 4; c++) {
    albedoCtx.beginPath();
    let cx = rand() * size;
    let cy = rand() * size;
    albedoCtx.moveTo(cx, cy);
    for (let s = 0; s < 4; s++) {
      cx += (rand() - 0.5) * 26;
      cy += rand() * 24;
      albedoCtx.lineTo(cx, cy);
    }
    albedoCtx.stroke();
  }

  const normalC = heightBufferToNormalCanvas(heightData, size, size, 2.5);
  const roughC = canvasFromRgba(size, rough);
  const set: PBRTextureSet = {
    map: configureTexture(albedoC, repeatX, repeatY, true),
    normalMap: configureTexture(normalC, repeatX, repeatY, false),
    roughnessMap: configureTexture(roughC, repeatX, repeatY, false),
  };
  textureCache.set(key, set);
  return set;
}

export type RoadPBRMaterialType =
  | 'fresh_asphalt'
  | 'weathered_asphalt'
  | 'rough_asphalt'
  | 'concrete'
  | 'shoulder';

export function getRoadMaterialTextures(
  kind: RoadPBRMaterialType,
  repeatX = 1,
  repeatY = 1
): PBRTextureSet {
  const key = `road-pbr-${kind}-${repeatX}-${repeatY}`;
  const existing = textureCache.get(key);
  if (existing && 'map' in existing) return existing;

  if (kind === 'weathered_asphalt') {
    return getAsphaltTextures(repeatX, repeatY);
  }

  const size = 256;
  const pixels = size * size;
  const seedMap: Record<RoadPBRMaterialType, number> = {
    fresh_asphalt: 20411,
    weathered_asphalt: 104729,
    rough_asphalt: 31991,
    concrete: 55109,
    shoulder: 77813,
  };
  const rand = seededRand(seedMap[kind]);
  const albedo = new Uint8ClampedArray(pixels * 4);
  const rough = new Uint8ClampedArray(pixels * 4);
  const heightData = new Uint8Array(pixels);

  if (kind === 'concrete') {
    const slabH = size / 4;
    const slabTones = [132, 139, 135, 141];
    for (let y = 0; y < size; y++) {
      const slabIdx = Math.min(3, Math.floor(y / slabH));
      const isSeam = y % slabH < 2;
      for (let x = 0; x < size; x++) {
        const p = y * size + x;
        const idx = p * 4;
        const isCenterJoint = Math.abs(x - size * 0.5) <= 1;
        if (isSeam) {
          albedo[idx] = 75;
          albedo[idx + 1] = 80;
          albedo[idx + 2] = 87;
          heightData[p] = 48;
          rough[idx] = rough[idx + 1] = rough[idx + 2] = 228;
        } else {
          const grain = Math.round((rand() - 0.5) * 22);
          const base = slabTones[slabIdx] + grain - (isCenterJoint ? 18 : 0);
          albedo[idx] = Math.max(40, Math.min(220, base));
          albedo[idx + 1] = Math.max(40, Math.min(220, base + 2));
          albedo[idx + 2] = Math.max(40, Math.min(225, base + 5));
          heightData[p] = Math.round(115 + rand() * 45);
          const rv = Math.round(205 + rand() * 30);
          rough[idx] = rough[idx + 1] = rough[idx + 2] = rv;
        }
        albedo[idx + 3] = 255;
        rough[idx + 3] = 255;
      }
    }
  } else {
    const baseV = kind === 'fresh_asphalt' ? 24 : kind === 'rough_asphalt' ? 38 : 50;
    const spread = kind === 'rough_asphalt' ? 52 : 34;
    const hBase = kind === 'rough_asphalt' ? 68 : 96;
    const rBase = kind === 'fresh_asphalt' ? 182 : kind === 'rough_asphalt' ? 200 : 212;
    for (let p = 0; p < pixels; p++) {
      const idx = p * 4;
      const v = Math.round(baseV + rand() * spread);
      albedo[idx] = v;
      albedo[idx + 1] = v + 2;
      albedo[idx + 2] = v + 4;
      albedo[idx + 3] = 255;

      heightData[p] = Math.round(hBase + rand() * 88);
      const rv = Math.min(255, Math.round(rBase + rand() * 48));
      rough[idx] = rough[idx + 1] = rough[idx + 2] = rv;
      rough[idx + 3] = 255;
    }
  }

  const strength =
    kind === 'rough_asphalt' ? 3.2 : kind === 'concrete' ? 2.0 : 2.4;
  const albedoC = canvasFromRgba(size, albedo);
  const normalC = heightBufferToNormalCanvas(heightData, size, size, strength);
  const roughC = canvasFromRgba(size, rough);
  const set: PBRTextureSet = {
    map: configureTexture(albedoC, repeatX, repeatY, true),
    normalMap: configureTexture(normalC, repeatX, repeatY, false),
    roughnessMap: configureTexture(roughC, repeatX, repeatY, false),
  };
  textureCache.set(key, set);
  return set;
}

export function getSidewalkPaverTextures(
  repeatX = 1,
  repeatY = 24
): PBRTextureSet {
  const key = `sidewalk-${repeatX}-${repeatY}`;
  const existing = textureCache.get(key);
  if (existing && 'map' in existing) return existing;

  const size = 256;
  const rand = seededRand(88177);
  const [albedoC, albedoCtx] = createCanvas(size);
  const [heightC, heightCtx] = createCanvas(size);
  const [roughC, roughCtx] = createCanvas(size);

  albedoCtx.fillStyle = '#9aa0a6';
  albedoCtx.fillRect(0, 0, size, size);
  heightCtx.fillStyle = '#b0b0b0';
  heightCtx.fillRect(0, 0, size, size);
  roughCtx.fillStyle = '#dadada';
  roughCtx.fillRect(0, 0, size, size);

  const cols = 4;
  const rows = 8;
  const cw = size / cols;
  const ch = size / rows;

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const offset = (r % 2) * (cw * 0.5);
      const x = (c * cw + offset) % size;
      const y = r * ch;
      const shade = Math.floor(146 + rand() * 24);
      const warm = Math.floor(rand() * 10);
      albedoCtx.fillStyle = `rgb(${shade + warm},${shade + 2},${shade - 2})`;
      albedoCtx.fillRect(x + 2, y + 2, cw - 4, ch - 4);

      heightCtx.fillStyle = '#d8d8d8';
      heightCtx.fillRect(x + 2, y + 2, cw - 4, ch - 4);
    }
  }

  // Mortar lines darker & lower
  albedoCtx.strokeStyle = '#686e75';
  albedoCtx.lineWidth = 2;
  heightCtx.strokeStyle = '#404040';
  heightCtx.lineWidth = 2;
  for (let r = 0; r <= rows; r++) {
    const y = r * ch;
    albedoCtx.beginPath();
    albedoCtx.moveTo(0, y);
    albedoCtx.lineTo(size, y);
    albedoCtx.stroke();
    heightCtx.beginPath();
    heightCtx.moveTo(0, y);
    heightCtx.lineTo(size, y);
    heightCtx.stroke();
  }

  const normalC = heightCanvasToNormalCanvas(heightC, 2.2);
  const set: PBRTextureSet = {
    map: configureTexture(albedoC, repeatX, repeatY, true),
    normalMap: configureTexture(normalC, repeatX, repeatY, false),
    roughnessMap: configureTexture(roughC, repeatX, repeatY, false),
  };
  textureCache.set(key, set);
  return set;
}

export function getTerrainDetailTextures(): PBRTextureSet {
  const key = 'terrain-detail';
  const existing = textureCache.get(key);
  if (existing && 'map' in existing) return existing;

  const size = 256;
  const pixels = size * size;
  const rand = seededRand(42421);
  const albedo = new Uint8ClampedArray(pixels * 4);
  const rough = new Uint8ClampedArray(pixels * 4);
  const heightData = new Uint8Array(pixels);

  for (let p = 0; p < pixels; p++) {
    const idx = p * 4;
    const v = Math.round(212 + rand() * 40);
    albedo[idx] = v;
    albedo[idx + 1] = v;
    albedo[idx + 2] = v;
    albedo[idx + 3] = 255;

    heightData[p] = Math.round(84 + rand() * 105);
    rough[idx] = rough[idx + 1] = rough[idx + 2] = 228;
    rough[idx + 3] = 255;
  }

  const albedoC = canvasFromRgba(size, albedo);
  const normalC = heightBufferToNormalCanvas(heightData, size, size, 2.8);
  const roughC = canvasFromRgba(size, rough);
  const set: PBRTextureSet = {
    map: configureTexture(albedoC, 65, 65, true),
    normalMap: configureTexture(normalC, 65, 65, false),
    roughnessMap: configureTexture(roughC, 65, 65, false),
  };
  textureCache.set(key, set);
  return set;
}

export function getWaterNormalMap(): THREE.CanvasTexture {
  const key = 'water-normal';
  const existing = textureCache.get(key);
  if (existing instanceof THREE.CanvasTexture) return existing;

  const size = 256;
  const [heightC, heightCtx] = createCanvas(size);
  const img = heightCtx.createImageData(size, size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = (x / size) * Math.PI * 2;
      const v = (y / size) * Math.PI * 2;
      const h =
        0.5 +
        0.22 * Math.sin(u * 4 + v * 2) +
        0.18 * Math.cos(u * 3 - v * 5) +
        0.1 * Math.sin(u * 7 + v * 6);
      const val = Math.max(0, Math.min(255, Math.floor(h * 255)));
      const idx = (y * size + x) * 4;
      img.data[idx] = val;
      img.data[idx + 1] = val;
      img.data[idx + 2] = val;
      img.data[idx + 3] = 255;
    }
  }
  heightCtx.putImageData(img, 0, 0);
  const normalC = heightCanvasToNormalCanvas(heightC, 2.2);
  const tex = configureTexture(normalC, 24, 24, false);
  textureCache.set(key, tex);
  return tex;
}

export interface BuildingFacadeTextures {
  map: THREE.CanvasTexture;
  emissiveMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
}

export function getGlassTowerTextures(
  tintHex = '#3b6d8c',
  seed = 701
): BuildingFacadeTextures {
  const key = `glass-${tintHex}-${seed}`;
  const existing = textureCache.get(key) as BuildingFacadeTextures | undefined;
  if (existing && 'emissiveMap' in existing) return existing;

  const size = 512;
  const rand = seededRand(seed);
  const [albedoC, albedoCtx] = createCanvas(size);
  const [emissiveC, emissiveCtx] = createCanvas(size);
  const [roughC, roughCtx] = createCanvas(size);

  albedoCtx.fillStyle = '#1d2939';
  albedoCtx.fillRect(0, 0, size, size);
  emissiveCtx.fillStyle = '#000000';
  emissiveCtx.fillRect(0, 0, size, size);
  roughCtx.fillStyle = '#888888';
  roughCtx.fillRect(0, 0, size, size);

  const cols = 8;
  const rows = 12;
  const cw = size / cols;
  const ch = size / rows;

  for (let r = 0; r < rows; r++) {
    // Spandrel floor slab band
    albedoCtx.fillStyle = '#2c394b';
    albedoCtx.fillRect(0, r * ch, size, 6);
    roughCtx.fillStyle = '#c8c8c8';
    roughCtx.fillRect(0, r * ch, size, 6);

    for (let c = 0; c < cols; c++) {
      const gx = c * cw + 3;
      const gy = r * ch + 7;
      const gw = cw - 6;
      const gh = ch - 9;

      albedoCtx.fillStyle = tintHex;
      albedoCtx.fillRect(gx, gy, gw, gh);

      // Subtle interior curtain / shade variation
      const shade = rand();
      if (shade > 0.55) {
        albedoCtx.fillStyle = 'rgba(210, 232, 248, 0.16)';
        albedoCtx.fillRect(gx, gy, gw, gh * (0.35 + rand() * 0.45));
      }

      // Smooth reflective glass roughness
      roughCtx.fillStyle = '#1d1d1d';
      roughCtx.fillRect(gx, gy, gw, gh);

      // Night window illumination on ~42% of office bays
      if (rand() < 0.42) {
        emissiveCtx.fillStyle =
          rand() < 0.7 ? '#ffe8b8' : '#b7e3ff';
        emissiveCtx.fillRect(gx + 2, gy + 2, gw - 4, gh - 4);
      }
    }
  }

  const texSet: BuildingFacadeTextures = {
    map: configureTexture(albedoC, 1, 1, true),
    emissiveMap: configureTexture(emissiveC, 1, 1, true),
    roughnessMap: configureTexture(roughC, 1, 1, false),
  };
  textureCache.set(key, texSet as unknown as PBRTextureSet);
  return texSet;
}

export function getResidentialFacadeTextures(
  wallColor = '#e6dac8',
  accentColor = '#b45309',
  seed = 909
): BuildingFacadeTextures {
  const key = `res-${wallColor}-${accentColor}-${seed}`;
  const existing = textureCache.get(key) as BuildingFacadeTextures | undefined;
  if (existing && 'emissiveMap' in existing) return existing;

  const size = 512;
  const rand = seededRand(seed);
  const [albedoC, albedoCtx] = createCanvas(size);
  const [emissiveC, emissiveCtx] = createCanvas(size);
  const [roughC, roughCtx] = createCanvas(size);

  albedoCtx.fillStyle = wallColor;
  albedoCtx.fillRect(0, 0, size, size);
  emissiveCtx.fillStyle = '#000000';
  emissiveCtx.fillRect(0, 0, size, size);
  roughCtx.fillStyle = '#d4d4d4';
  roughCtx.fillRect(0, 0, size, size);

  const cols = 6;
  const rows = 8;
  const cw = size / cols;
  const ch = size / rows;

  for (let r = 0; r < rows; r++) {
    // Concrete floor band / cornice
    albedoCtx.fillStyle = accentColor;
    albedoCtx.fillRect(0, r * ch, size, 5);

    for (let c = 0; c < cols; c++) {
      const wx = c * cw + 12;
      const wy = r * ch + 14;
      const ww = cw - 24;
      const wh = ch - 26;

      // Window frame
      albedoCtx.fillStyle = '#334155';
      albedoCtx.fillRect(wx - 2, wy - 2, ww + 4, wh + 4);
      // Tinted window glass
      albedoCtx.fillStyle = '#1e3a4c';
      albedoCtx.fillRect(wx, wy, ww, wh);
      roughCtx.fillStyle = '#242424';
      roughCtx.fillRect(wx, wy, ww, wh);

      // Warm domestic night glow
      if (rand() < 0.36) {
        emissiveCtx.fillStyle = '#ffd591';
        emissiveCtx.fillRect(wx + 2, wy + 2, ww - 4, wh - 4);
      }
    }
  }

  const texSet: BuildingFacadeTextures = {
    map: configureTexture(albedoC, 1, 1, true),
    emissiveMap: configureTexture(emissiveC, 1, 1, true),
    roughnessMap: configureTexture(roughC, 1, 1, false),
  };
  textureCache.set(key, texSet as unknown as PBRTextureSet);
  return texSet;
}

export function getHighwaySignTexture(
  topText: string,
  bottomText: string
): THREE.CanvasTexture {
  const key = `sign-${topText}-${bottomText}`;
  const existing = textureCache.get(key);
  if (existing instanceof THREE.CanvasTexture) return existing;

  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 192;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#0f6a36';
  ctx.fillRect(0, 0, 512, 192);

  ctx.strokeStyle = '#f8fafc';
  ctx.lineWidth = 6;
  ctx.strokeRect(8, 8, 496, 176);

  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 34px Inter, Segoe UI, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(topText, 256, 78);

  ctx.fillStyle = '#fde047';
  ctx.font = 'bold 28px Inter, Segoe UI, sans-serif';
  ctx.fillText(bottomText, 256, 138);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  textureCache.set(key, tex);
  return tex;
}

export interface DamageScratchTextureSet {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
}

function paintTransferHex(colorName: string | null | undefined): string | null {
  if (!colorName) return null;
  const c = colorName.toLowerCase();
  if (c.includes('red') || c.includes('maroon')) return '#b91c1c';
  if (c.includes('blue') || c.includes('navy')) return '#1d4ed8';
  if (c.includes('white') || c.includes('pearl')) return '#e2e8f0';
  if (c.includes('silver') || c.includes('grey') || c.includes('gray')) return '#94a3b8';
  if (c.includes('yellow') || c.includes('gold')) return '#ca8a04';
  if (c.includes('green')) return '#15803d';
  if (c.includes('black')) return '#18181b';
  return null;
}

/**
 * Generates transparent-edged metallic scrape, primer scuff, and optional opposing-vehicle
 * paint-transfer textures for localized impact zones without looking like flat boxes.
 */
export function getDamageScratchTextures(
  paintTransferColor?: string | null,
  seed = 4123
): DamageScratchTextureSet {
  const key = `dmg-scratch-${paintTransferColor ?? 'none'}-${seed}`;
  const existing = textureCache.get(key);
  if (existing && 'bumpMap' in existing) return existing as unknown as DamageScratchTextureSet;

  const size = 256;
  const rand = seededRand(seed);
  const [albedoC, albedoCtx] = createCanvas(size);
  const [bumpC, bumpCtx] = createCanvas(size);
  const [roughC, roughCtx] = createCanvas(size);

  albedoCtx.clearRect(0, 0, size, size);
  bumpCtx.fillStyle = '#808080';
  bumpCtx.fillRect(0, 0, size, size);
  roughCtx.fillStyle = '#707070';
  roughCtx.fillRect(0, 0, size, size);

  // Irregular impact scuff core (radial soft blotches of bare dark primer)
  for (let b = 0; b < 14; b++) {
    const cx = size * (0.28 + rand() * 0.44);
    const cy = size * (0.28 + rand() * 0.44);
    const rad = 18 + rand() * 34;
    const grad = albedoCtx.createRadialGradient(cx, cy, 2, cx, cy, rad);
    grad.addColorStop(0, 'rgba(28, 30, 35, 0.72)');
    grad.addColorStop(0.55, 'rgba(55, 58, 66, 0.38)');
    grad.addColorStop(1, 'rgba(55, 58, 66, 0.0)');
    albedoCtx.fillStyle = grad;
    albedoCtx.fillRect(cx - rad, cy - rad, rad * 2, rad * 2);

    const bGrad = bumpCtx.createRadialGradient(cx, cy, 2, cx, cy, rad);
    bGrad.addColorStop(0, 'rgba(60, 60, 60, 0.6)');
    bGrad.addColorStop(1, 'rgba(128, 128, 128, 0.0)');
    bumpCtx.fillStyle = bGrad;
    bumpCtx.fillRect(cx - rad, cy - rad, rad * 2, rad * 2);
  }

  // Directional collision gouges & bare steel metallic streaks
  for (let i = 0; i < 42; i++) {
    const y0 = size * (0.16 + rand() * 0.68);
    const x0 = size * (0.12 + rand() * 0.35);
    const len = size * (0.22 + rand() * 0.52);
    const dy = (rand() - 0.5) * 26;
    const lw = 1.0 + rand() * 3.2;

    albedoCtx.lineWidth = lw;
    albedoCtx.lineCap = 'round';
    albedoCtx.strokeStyle =
      i % 3 === 0 ? 'rgba(180, 188, 198, 0.85)' : 'rgba(24, 24, 27, 0.82)';
    albedoCtx.beginPath();
    albedoCtx.moveTo(x0, y0);
    albedoCtx.quadraticCurveTo(x0 + len * 0.5, y0 + dy * 0.4, Math.min(size - 16, x0 + len), y0 + dy);
    albedoCtx.stroke();

    bumpCtx.lineWidth = lw + 1.2;
    bumpCtx.lineCap = 'round';
    bumpCtx.strokeStyle = i % 2 === 0 ? '#242424' : '#e0e0e0';
    bumpCtx.beginPath();
    bumpCtx.moveTo(x0, y0);
    bumpCtx.quadraticCurveTo(x0 + len * 0.5, y0 + dy * 0.4, Math.min(size - 16, x0 + len), y0 + dy);
    bumpCtx.stroke();

    roughCtx.lineWidth = lw;
    roughCtx.strokeStyle = '#f2f2f2';
    roughCtx.beginPath();
    roughCtx.moveTo(x0, y0);
    roughCtx.lineTo(Math.min(size - 16, x0 + len), y0 + dy);
    roughCtx.stroke();
  }

  // Optional opposing-vehicle paint transfer streaks
  const transfer = paintTransferHex(paintTransferColor);
  if (transfer) {
    for (let i = 0; i < 16; i++) {
      const y0 = size * (0.22 + rand() * 0.56);
      const x0 = size * (0.18 + rand() * 0.3);
      const len = size * (0.18 + rand() * 0.38);
      albedoCtx.lineWidth = 1.8 + rand() * 3.0;
      albedoCtx.strokeStyle = transfer;
      albedoCtx.globalAlpha = 0.65;
      albedoCtx.beginPath();
      albedoCtx.moveTo(x0, y0);
      albedoCtx.lineTo(Math.min(size - 20, x0 + len), y0 + (rand() - 0.5) * 14);
      albedoCtx.stroke();
    }
    albedoCtx.globalAlpha = 1;
  }

  // Soft elliptical alpha mask at edges so there are NEVER hard rectangular seams
  albedoCtx.globalCompositeOperation = 'destination-in';
  const maskGrad = albedoCtx.createRadialGradient(
    size * 0.5,
    size * 0.5,
    size * 0.18,
    size * 0.5,
    size * 0.5,
    size * 0.48
  );
  maskGrad.addColorStop(0, 'rgba(255,255,255,1)');
  maskGrad.addColorStop(0.7, 'rgba(255,255,255,0.85)');
  maskGrad.addColorStop(1, 'rgba(255,255,255,0)');
  albedoCtx.fillStyle = maskGrad;
  albedoCtx.fillRect(0, 0, size, size);
  albedoCtx.globalCompositeOperation = 'source-over';

  const makeTex = (canvas: HTMLCanvasElement, srgb: boolean) => {
    const t = new THREE.CanvasTexture(canvas);
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 4;
    t.needsUpdate = true;
    return t;
  };

  const set: DamageScratchTextureSet = {
    map: makeTex(albedoC, true),
    bumpMap: makeTex(bumpC, false),
    roughnessMap: makeTex(roughC, false),
  };
  textureCache.set(key, set as unknown as PBRTextureSet);
  return set;
}

/**
 * Generates radial spiderweb shattered/cracked automotive glass texture for
 * windshield / side window damage overlays when AI observes glass fracture.
 */
export function getCrackedGlassTexture(seed = 8819): THREE.CanvasTexture {
  const key = `cracked-glass-${seed}`;
  const existing = textureCache.get(key);
  if (existing instanceof THREE.CanvasTexture) return existing;

  const size = 256;
  const rand = seededRand(seed);
  const [canvas, ctx] = createCanvas(size);
  ctx.clearRect(0, 0, size, size);

  const cx = size * (0.44 + (rand() - 0.5) * 0.16);
  const cy = size * (0.48 + (rand() - 0.5) * 0.16);

  // Frosted impact point
  const centerGlow = ctx.createRadialGradient(cx, cy, 2, cx, cy, 48);
  centerGlow.addColorStop(0, 'rgba(241, 245, 249, 0.85)');
  centerGlow.addColorStop(0.35, 'rgba(226, 232, 240, 0.45)');
  centerGlow.addColorStop(1, 'rgba(226, 232, 240, 0)');
  ctx.fillStyle = centerGlow;
  ctx.fillRect(0, 0, size, size);

  // Radial fracture spokes
  const rays = 16;
  for (let r = 0; r < rays; r++) {
    const baseAngle = (r / rays) * Math.PI * 2 + (rand() - 0.5) * 0.2;
    const maxLen = 46 + rand() * 68;
    ctx.strokeStyle = 'rgba(248, 250, 252, 0.92)';
    ctx.lineWidth = 1.2 + rand() * 0.9;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    let px = cx;
    let py = cy;
    const segs = 5;
    for (let s = 1; s <= segs; s++) {
      const a = baseAngle + (rand() - 0.5) * 0.18;
      const step = maxLen / segs;
      px += Math.cos(a) * step;
      py += Math.sin(a) * step;
      ctx.lineTo(px, py);
    }
    ctx.stroke();
  }

  // Concentric cobweb rings
  for (const rad of [16, 30, 48, 70]) {
    ctx.strokeStyle = 'rgba(226, 232, 240, 0.72)';
    ctx.lineWidth = 1.0;
    ctx.beginPath();
    for (let a = 0; a <= rays; a++) {
      const ang = (a / rays) * Math.PI * 2;
      const jitterRad = rad + (rand() - 0.5) * 6;
      const vx = cx + Math.cos(ang) * jitterRad;
      const vy = cy + Math.sin(ang) * jitterRad;
      if (a === 0) ctx.moveTo(vx, vy);
      else ctx.lineTo(vx, vy);
    }
    ctx.closePath();
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  textureCache.set(key, tex);
  return tex;
}
