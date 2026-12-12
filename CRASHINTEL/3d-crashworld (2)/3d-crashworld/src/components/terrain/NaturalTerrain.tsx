import { memo, useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { WORLD_CONFIG, type WeatherPresetId } from '../../city/CityConfig';
import {
  classifyTerrainSurface,
  fbm2D,
  getTerrainHeight,
  getWaterCarvingDepth,
  WATER_SURFACE_Y,
} from '../../city/TerrainHeight';
import {
  getTerrainDetailTextures,
  getWaterNormalMap,
} from '../../utils/PBRTextures';

interface NaturalTerrainProps {
  weatherPreset: WeatherPresetId;
}

const SURFACE_PALETTE = {
  grassRich: new THREE.Color('#47782e'),
  grassDry: new THREE.Color('#6c873e'),
  soil: new THREE.Color('#7f5a3c'),
  rock: new THREE.Color('#66686c'),
  rockDark: new THREE.Color('#474a4f'),
  sand: new THREE.Color('#bba478'),
  wetSand: new THREE.Color('#8c7954'),
  concrete: new THREE.Color('#70767d'),
} as const;

export const NaturalTerrain = memo(function NaturalTerrain({ weatherPreset }: NaturalTerrainProps) {
  const waterNormal = useMemo(() => getWaterNormalMap(), []);
  const detailTex = useMemo(() => getTerrainDetailTextures(), []);
  const rocksRef = useRef<THREE.InstancedMesh | null>(null);

  const terrainGeometry = useMemo(() => {
    const size = WORLD_CONFIG.worldSize;
    const segments = 192;
    const geo = new THREE.PlaneGeometry(size, size, segments, segments);
    geo.rotateX(-Math.PI / 2);

    const pos = geo.attributes.position as THREE.BufferAttribute;
    const count = pos.count;

    for (let i = 0; i < count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      pos.setY(i, getTerrainHeight(x, z));
    }
    pos.needsUpdate = true;
    geo.computeVertexNormals();

    const norm = geo.attributes.normal as THREE.BufferAttribute;
    const colors = new Float32Array(count * 3);
    const tmp = new THREE.Color();

    for (let i = 0; i < count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const z = pos.getZ(i);
      const ny = norm.getY(i);
      const slope = 1 - ny;

      const surface = classifyTerrainSurface(x, z, y, slope);
      const macroNoise = fbm2D(x * 0.0028 + 3, z * 0.0028 + 19, 3);
      const microNoise = fbm2D(x * 0.014 + 7, z * 0.014 + 13, 3);
      const tone = macroNoise * 0.6 + microNoise * 0.4;

      if (surface === 'sand') {
        const wetFactor = y < WATER_SURFACE_Y + 0.15 ? 0.65 : 0.15;
        tmp.copy(SURFACE_PALETTE.sand).lerp(SURFACE_PALETTE.wetSand, wetFactor);
      } else if (surface === 'rock') {
        tmp
          .copy(SURFACE_PALETTE.rock)
          .lerp(SURFACE_PALETTE.rockDark, tone * 0.75);
      } else if (surface === 'urban_concrete') {
        tmp
          .copy(SURFACE_PALETTE.concrete)
          .lerp(SURFACE_PALETTE.grassDry, 0.32 * tone);
      } else if (surface === 'soil') {
        tmp
          .copy(SURFACE_PALETTE.soil)
          .lerp(SURFACE_PALETTE.grassDry, 0.35 * (1 - tone));
      } else {
        tmp
          .copy(SURFACE_PALETTE.grassRich)
          .lerp(SURFACE_PALETTE.grassDry, tone * 0.9);
      }

      colors[i * 3] = tmp.r;
      colors[i * 3 + 1] = tmp.g;
      colors[i * 3 + 2] = tmp.b;
    }

    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    return geo;
  }, []);

  /**
   * Depth-tinted subdivided water geometry spanning the lake, river channel, and pond
   * with vertex colors blending from shallow shoreline turquoise to deep river teal.
   */
  const waterGeometry = useMemo(() => {
    const width = 1280;
    const height = 2100;
    const centerX = 680;
    const centerZ = -120;
    const geo = new THREE.PlaneGeometry(width, height, 72, 96);
    geo.rotateX(-Math.PI / 2);
    geo.translate(centerX, WATER_SURFACE_Y, centerZ);

    const pos = geo.attributes.position as THREE.BufferAttribute;
    const colors = new Float32Array(pos.count * 3);
    const shallow = new THREE.Color('#2f8b8f');
    const deep = new THREE.Color('#134b63');
    const tmp = new THREE.Color();

    for (let i = 0; i < pos.count; i++) {
      const wx = pos.getX(i);
      const wz = pos.getZ(i);
      const bedH = getTerrainHeight(wx, wz);
      const depth = Math.max(0, WATER_SURFACE_Y - bedH);
      const t = Math.min(1, depth / 2.6);
      tmp.copy(shallow).lerp(deep, t);
      colors[i * 3] = tmp.r;
      colors[i * 3 + 1] = tmp.g;
      colors[i * 3 + 2] = tmp.b;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    return geo;
  }, []);

  const pondGeometry = useMemo(() => {
    const geo = new THREE.CircleGeometry(82, 48);
    geo.rotateX(-Math.PI / 2);
    geo.translate(275, WATER_SURFACE_Y, 555);
    return geo;
  }, []);

  const rockTransforms = useMemo(() => {
    const list: {
      pos: [number, number, number];
      scale: [number, number, number];
      rot: [number, number, number];
    }[] = [];

    let seed = 91823;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };

    for (let i = 0; i < 460; i++) {
      const angle = rand() * Math.PI * 2;
      const radius = 560 + rand() * 840;
      const x = Math.cos(angle) * radius;
      const z = Math.sin(angle) * radius;
      const waterCarve = getWaterCarvingDepth(x, z);
      if (waterCarve >= 2.0) continue;

      const h = getTerrainHeight(x, z);
      if (h < WATER_SURFACE_Y + 0.05) continue;

      const s = 1.4 + rand() * 4.8;
      list.push({
        pos: [x, h + s * 0.22, z],
        scale: [s * (0.8 + rand() * 0.6), s * (0.45 + rand() * 0.45), s],
        rot: [rand() * Math.PI, rand() * Math.PI, rand() * Math.PI],
      });
    }
    return list;
  }, []);

  useEffect(() => {
    const mesh = rocksRef.current;
    if (!mesh) return;
    const dummy = new THREE.Object3D();
    rockTransforms.forEach((item, idx) => {
      dummy.position.set(...item.pos);
      dummy.scale.set(...item.scale);
      dummy.rotation.set(...item.rot);
      dummy.updateMatrix();
      mesh.setMatrixAt(idx, dummy.matrix);
    });
    mesh.instanceMatrix.needsUpdate = true;
  }, [rockTransforms]);

  useFrame((_, rawDelta) => {
    const dt = Math.min(rawDelta, 0.05);
    waterNormal.offset.x = (waterNormal.offset.x + dt * 0.022) % 1;
    waterNormal.offset.y = (waterNormal.offset.y + dt * 0.014) % 1;
  });

  useEffect(() => {
    return () => {
      terrainGeometry.dispose();
      waterGeometry.dispose();
      pondGeometry.dispose();
    };
  }, [terrainGeometry, waterGeometry, pondGeometry]);

  const isWet =
    weatherPreset === 'light_rain' || weatherPreset === 'heavy_rain';

  return (
    <group name="natural-terrain-system">
      {/* Main Sculpted 3000m x 3000m Natural Terrain Mesh */}
      <mesh geometry={terrainGeometry} receiveShadow>
        <meshStandardMaterial
          vertexColors
          map={detailTex.map}
          normalMap={detailTex.normalMap}
          normalScale={new THREE.Vector2(0.65, 0.65)}
          roughnessMap={detailTex.roughnessMap}
          roughness={isWet ? 0.56 : 0.92}
          metalness={isWet ? 0.08 : 0.02}
        />
      </mesh>

      {/* Depth-tinted Reflective Lake & River Water Surface */}
      <mesh geometry={waterGeometry} receiveShadow>
        <meshStandardMaterial
          vertexColors
          normalMap={waterNormal}
          normalScale={new THREE.Vector2(0.5, 0.5)}
          roughness={0.1}
          metalness={0.48}
          envMapIntensity={1.75}
          transparent
          opacity={0.88}
        />
      </mesh>

      {/* South-East Urban Park Pond */}
      <mesh geometry={pondGeometry} receiveShadow>
        <meshStandardMaterial
          color="#1e6573"
          normalMap={waterNormal}
          normalScale={new THREE.Vector2(0.4, 0.4)}
          roughness={0.12}
          metalness={0.42}
          envMapIntensity={1.6}
          transparent
          opacity={0.86}
        />
      </mesh>

      {/* Paved Stone Lakefront Promenade Retaining Wall & Walkway */}
      <group position={[392, -0.35, -340]} rotation={[0, -0.44, 0]}>
        <mesh castShadow receiveShadow>
          <boxGeometry args={[8, 2.4, 340]} />
          <meshStandardMaterial color="#b4aca0" roughness={0.84} />
        </mesh>
        <mesh position={[-3.6, 1.55, 0]} castShadow>
          <boxGeometry args={[0.45, 0.9, 340]} />
          <meshStandardMaterial color="#cbd5e1" roughness={0.65} />
        </mesh>
      </group>

      {/* Instanced Hillside & Coastal Rocks */}
      <instancedMesh
        ref={rocksRef}
        args={[undefined, undefined, rockTransforms.length]}
        castShadow
        receiveShadow
      >
        <dodecahedronGeometry args={[1, 1]} />
        <meshStandardMaterial
          color="#64676b"
          roughness={0.9}
          metalness={0.04}
        />
      </instancedMesh>
    </group>
  );
});
