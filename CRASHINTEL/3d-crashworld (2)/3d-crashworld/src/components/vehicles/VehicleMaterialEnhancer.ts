import * as THREE from 'three';

export interface VehicleMaterialTuningOptions {
  meshName: string;
  vehicle: 'toyota_fortuner' | 'mercedes_gls_580';
}

function toPhysicalClone(src: THREE.MeshStandardMaterial): THREE.MeshPhysicalMaterial {
  const phys = new THREE.MeshPhysicalMaterial();
  phys.name = src.name;
  phys.color.copy(src.color);
  phys.emissive.copy(src.emissive);
  phys.emissiveIntensity = src.emissiveIntensity;
  phys.map = src.map;
  phys.normalMap = src.normalMap;
  if (src.normalScale) phys.normalScale.copy(src.normalScale);
  phys.roughnessMap = src.roughnessMap;
  phys.metalnessMap = src.metalnessMap;
  phys.aoMap = src.aoMap;
  phys.aoMapIntensity = src.aoMapIntensity;
  phys.alphaMap = src.alphaMap;
  phys.roughness = src.roughness;
  phys.metalness = src.metalness;
  phys.transparent = src.transparent;
  phys.opacity = src.opacity;
  phys.depthWrite = src.depthWrite;
  phys.side = src.side;
  phys.vertexColors = src.vertexColors;
  return phys;
}

/**
 * Upgrade exported Blender PBR materials on Fortuner Legender & Mercedes-Benz GLS 580
 * using physically based automotive clearcoat, matte vulcanized tire rubber, machined alloys,
 * and flush reflective automotive glass—without mutating geometry or transforms.
 */
export function enhanceVehicleMaterial(
  rawMat: THREE.Material,
  { meshName, vehicle }: VehicleMaterialTuningOptions,
): THREE.Material {
  if (!(rawMat instanceof THREE.MeshStandardMaterial)) {
    return rawMat.clone();
  }

  const mName = rawMat.name || '';
  const mLow = mName.toLowerCase();

  // 1. Automotive clearcoat body paints
  if (
    mName.includes('Pearl_White_Paint') ||
    mName.includes('Gloss_Black_Paint') ||
    mName.includes('Polar_White')
  ) {
    const paint = toPhysicalClone(rawMat);
    paint.clearcoat = 0.92;
    paint.clearcoatRoughness = mName.includes('Gloss_Black') ? 0.05 : 0.08;
    paint.roughness = mName.includes('Gloss_Black') ? 0.14 : 0.21;
    paint.metalness = mName.includes('Pearl_White') ? 0.2 : 0.14;
    paint.reflectivity = 0.85;
    paint.ior = 1.5;
    paint.envMapIntensity = mName.includes('Gloss_Black') ? 1.35 : 1.15;
    return paint;
  }

  // 2. Flush Automotive Glass (preserve exact geometry alignment; never protrude)
  if (mName.includes('Automotive_Glass') || mName.includes('WindowsTint')) {
    const glass = toPhysicalClone(rawMat);
    const isWindshield =
      meshName.toLowerCase().includes('windshield') ||
      meshName.toLowerCase().includes('front_glass');
    glass.transparent = true;
    glass.depthWrite = false;
    glass.side = THREE.FrontSide;
    glass.roughness = 0.04;
    glass.metalness = 0.08;
    glass.clearcoat = 1.0;
    glass.clearcoatRoughness = 0.025;
    glass.reflectivity = 0.95;
    glass.ior = 1.5;
    glass.envMapIntensity = 1.75;
    if (vehicle === 'mercedes_gls_580') {
      glass.opacity = isWindshield ? 0.2 : 0.36;
    } else {
      glass.opacity = isWindshield ? 0.22 : 0.28;
    }
    return glass;
  }

  // 3. Vulcanized matte rubber tires & window weather seals
  if (
    mLow.includes('tyre') ||
    mLow.includes('tire') ||
    mName.includes('Rubber_Window_Seal')
  ) {
    const mat = rawMat.clone();
    mat.roughness = mLow.includes('tread') ? 0.9 : 0.85;
    mat.metalness = 0.03;
    mat.envMapIntensity = 0.35;
    return mat;
  }

  // 4. Machined alloy rims, chrome trim, grille, steel brake discs & calipers
  if (
    mName.includes('Chrome') ||
    mName.includes('Brushed_Aluminum') ||
    mName.includes('Alloy_Machined_Silver') ||
    mName.includes('Brake_Disc_Steel') ||
    mName.includes('Side_Mirror_Reflective') ||
    mName === 'Grille' ||
    mName.includes('_wire_')
  ) {
    const mat = rawMat.clone();
    mat.metalness = Math.max(mat.metalness, 0.88);
    mat.roughness = mName.includes('Brake_Disc') ? 0.28 : 0.14;
    mat.envMapIntensity = 1.5;
    return mat;
  }

  if (mName.includes('Alloy_Gloss_Black') || mName.includes('Color_M02') || mName.includes('Color_M08')) {
    const mat = rawMat.clone();
    mat.metalness = 0.72;
    mat.roughness = 0.2;
    mat.envMapIntensity = 1.35;
    return mat;
  }

  if (mName.includes('Brake_Caliper') || mName.includes('Badge_Legender')) {
    const mat = rawMat.clone();
    mat.metalness = 0.55;
    mat.roughness = 0.26;
    mat.envMapIntensity = 1.25;
    return mat;
  }

  // 5. Satin/matte underbody plastics & interior materials
  if (
    mLow.includes('underbody') ||
    mLow.includes('undercarriage') ||
    mLow.includes('cladding') ||
    mLow.includes('grille_mesh')
  ) {
    const mat = rawMat.clone();
    mat.roughness = 0.76;
    mat.metalness = 0.05;
    mat.envMapIntensity = 0.45;
    return mat;
  }

  if (
    mName.includes('Cluster_Optitron') ||
    mName.includes('Infotainment') ||
    mName.includes('Climate_Display')
  ) {
    const mat = rawMat.clone();
    mat.emissive.set('#38bdf8');
    mat.emissiveIntensity = 0.45;
    mat.roughness = 0.15;
    return mat;
  }

  const fallback = rawMat.clone();
  fallback.envMapIntensity = 1.05;
  return fallback;
}
