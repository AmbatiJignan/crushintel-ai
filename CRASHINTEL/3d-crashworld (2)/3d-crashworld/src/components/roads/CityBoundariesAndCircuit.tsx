import { memo, useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import type { WeatherPresetId } from '../../city/CityConfig';
import {
  getRacingCheckpoints,
  getRacingCircuitCurve,
  RACING_CIRCUIT_WIDTH,
} from '../../city/RacingCircuitData';
import { PLAYABLE_CITY_RADIUS } from '../../city/RoadNetworkData';
import { getTerrainHeight, WATER_SURFACE_Y } from '../../city/TerrainHeight';
import {
  getAsphaltTextures,
  getHighwaySignTexture,
} from '../../utils/PBRTextures';
import { buildRibbonGeometry } from './RoadGeometryBuilder';

interface CityBoundariesAndCircuitProps {
  weatherPreset: WeatherPresetId;
  isNight: boolean;
  isRacingMode: boolean;
  activeCheckpointIndex: number;
}

export const CityBoundariesAndCircuit = memo(function CityBoundariesAndCircuit({
  weatherPreset,
  isNight,
  isRacingMode,
  activeCheckpointIndex,
}: CityBoundariesAndCircuitProps) {
  const circuitCurve = useMemo(() => getRacingCircuitCurve(), []);
  const checkpoints = useMemo(() => getRacingCheckpoints(), []);
  const asphaltTex = useMemo(() => getAsphaltTextures(1, 1), []);
  const welcomeTex = useMemo(
    () =>
      getHighwaySignTexture(
        'CRASHINTEL CITY  •  NH-65',
        'SPEED LIMIT 80  •  DRIVE SAFE'
      ),
    []
  );

  const isWet =
    weatherPreset === 'light_rain' || weatherPreset === 'heavy_rain';

  const { trackGeo, leftKerbGeo, rightKerbGeo, runoffGeo, boundaryPosts } =
    useMemo(() => {
      const track = buildRibbonGeometry(
        circuitCurve,
        RACING_CIRCUIT_WIDTH,
        0,
        0.04,
        14,
        4,
        0.1
      );
      const kerbOff = RACING_CIRCUIT_WIDTH * 0.5 + 0.55;
      const leftKerb = buildRibbonGeometry(
        circuitCurve,
        1.1,
        -kerbOff,
        0.08,
        4,
        4,
        0.14
      );
      const rightKerb = buildRibbonGeometry(
        circuitCurve,
        1.1,
        kerbOff,
        0.08,
        4,
        4,
        0.14
      );
      const runoff = buildRibbonGeometry(
        circuitCurve,
        RACING_CIRCUIT_WIDTH + 13,
        0,
        -0.02,
        18,
        6,
        0.08
      );

      // Perimeter Boundary Guard Posts around PLAYABLE_CITY_RADIUS
      const posts: { x: number; y: number; z: number; rotY: number }[] = [];
      const postCount = 140;
      for (let i = 0; i < postCount; i++) {
        const ang = (i / postCount) * Math.PI * 2;
        const x = Math.cos(ang) * PLAYABLE_CITY_RADIUS;
        const z = Math.sin(ang) * PLAYABLE_CITY_RADIUS;
        const h = getTerrainHeight(x, z);
        if (h < WATER_SURFACE_Y + 0.1) continue;
        posts.push({ x, y: h, z, rotY: -ang });
      }

      return {
        trackGeo: track,
        leftKerbGeo: leftKerb,
        rightKerbGeo: rightKerb,
        runoffGeo: runoff,
        boundaryPosts: posts,
      };
    }, [circuitCurve]);

  const postRef = useRef<THREE.InstancedMesh | null>(null);
  const railRef = useRef<THREE.InstancedMesh | null>(null);

  useEffect(() => {
    const dummy = new THREE.Object3D();
    if (postRef.current && railRef.current) {
      boundaryPosts.forEach((p, i) => {
        dummy.position.set(p.x, p.y + 1.0, p.z);
        dummy.rotation.set(0, p.rotY, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        postRef.current!.setMatrixAt(i, dummy.matrix);

        dummy.position.set(p.x, p.y + 1.2, p.z);
        dummy.rotation.set(0, p.rotY, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        railRef.current!.setMatrixAt(i, dummy.matrix);
      });
      postRef.current.instanceMatrix.needsUpdate = true;
      railRef.current.instanceMatrix.needsUpdate = true;
    }
  }, [boundaryPosts]);

  useEffect(() => {
    return () => {
      trackGeo.dispose();
      leftKerbGeo.dispose();
      rightKerbGeo.dispose();
      runoffGeo.dispose();
    };
  }, [trackGeo, leftKerbGeo, rightKerbGeo, runoffGeo]);

  // Start/Finish Gantry at checkpoint 0
  const startCp = checkpoints[0];

  return (
    <group name="city-boundaries-and-racing-circuit">
      {/* Gravel Run-Off Area beneath Racing Circuit */}
      <mesh geometry={runoffGeo} receiveShadow>
        <meshStandardMaterial color="#8f8676" roughness={0.95} />
      </mesh>

      {/* Dedicated Racing Circuit High-Grip Asphalt */}
      <mesh geometry={trackGeo} receiveShadow>
        <meshStandardMaterial
          map={asphaltTex.map}
          normalMap={asphaltTex.normalMap}
          roughnessMap={asphaltTex.roughnessMap}
          color="#1e2229"
          roughness={isWet ? 0.2 : 0.72}
          metalness={isWet ? 0.25 : 0.05}
          polygonOffset
          polygonOffsetFactor={-6}
        />
      </mesh>

      {/* FIA Red & White Circuit Shoulder Kerbs */}
      <mesh geometry={leftKerbGeo} receiveShadow>
        <meshStandardMaterial color="#dc2626" roughness={0.65} />
      </mesh>
      <mesh geometry={rightKerbGeo} receiveShadow>
        <meshStandardMaterial color="#f8fafc" roughness={0.65} />
      </mesh>

      {/* Start / Finish Gantry & Starting Grid Markings */}
      <group
        position={[startCp.position.x, startCp.position.y, startCp.position.z]}
        rotation={[0, startCp.rotY, 0]}
      >
        <mesh position={[-10.5, 4.2, 0]} castShadow>
          <cylinderGeometry args={[0.35, 0.4, 8.4, 10]} />
          <meshStandardMaterial color="#e2e8f0" metalness={0.6} />
        </mesh>
        <mesh position={[10.5, 4.2, 0]} castShadow>
          <cylinderGeometry args={[0.35, 0.4, 8.4, 10]} />
          <meshStandardMaterial color="#e2e8f0" metalness={0.6} />
        </mesh>
        <mesh position={[0, 7.9, 0]} castShadow>
          <boxGeometry args={[22, 1.4, 1.2]} />
          <meshStandardMaterial
            color="#0f172a"
            emissive="#2563eb"
            emissiveIntensity={isNight ? 1.2 : 0.35}
          />
        </mesh>
        {/* Checkered Start/Finish Line Strip */}
        <mesh position={[0, 0.08, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <planeGeometry args={[RACING_CIRCUIT_WIDTH - 1, 2.2]} />
          <meshStandardMaterial color="#f8fafc" roughness={0.5} />
        </mesh>
        {/* P1 & P2 Starting Grid Boxes */}
        {[
          [-3.2, -6],
          [3.2, -11],
        ].map(([gx, gz], idx) => (
          <mesh
            key={idx}
            position={[gx, 0.08, gz]}
            rotation={[-Math.PI / 2, 0, 0]}
          >
            <planeGeometry args={[2.8, 0.4]} />
            <meshStandardMaterial color="#facc15" roughness={0.5} />
          </mesh>
        ))}
      </group>

      {/* Visible Racing Checkpoint Beacons (active checkpoint highlighted) */}
      {isRacingMode &&
        checkpoints.map((cp) => {
          const isNext = cp.index === activeCheckpointIndex;
          if (cp.index === 0 && !isNext) return null;
          return (
            <group
              key={cp.index}
              position={[cp.position.x, cp.position.y, cp.position.z]}
              rotation={[0, cp.rotY, 0]}
            >
              {[-9.2, 9.2].map((px, k) => (
                <mesh key={k} position={[px, 3.2, 0]}>
                  <cylinderGeometry args={[0.25, 0.35, 6.4, 8]} />
                  <meshStandardMaterial
                    color={isNext ? '#22c55e' : '#38bdf8'}
                    emissive={isNext ? '#22c55e' : '#0284c7'}
                    emissiveIntensity={isNext ? 2.2 : 0.6}
                  />
                </mesh>
              ))}
              {isNext && (
                <mesh position={[0, 6.4, 0]}>
                  <boxGeometry args={[18.8, 0.55, 0.55]} />
                  <meshStandardMaterial
                    color="#22c55e"
                    emissive="#22c55e"
                    emissiveIntensity={1.8}
                  />
                </mesh>
              )}
            </group>
          );
        })}

      {/* NH-65 West & East City Entrance Arch Gates */}
      {[
        { x: -1020, y: 7.5, z: 495, rotY: 1.12 },
        { x: 1030, y: 6.5, z: -76, rotY: -1.46 },
      ].map((gate, idx) => (
        <group
          key={idx}
          position={[gate.x, gate.y, gate.z]}
          rotation={[0, gate.rotY, 0]}
        >
          <mesh position={[-17, 5.2, 0]} castShadow>
            <boxGeometry args={[1.6, 10.4, 1.6]} />
            <meshStandardMaterial color="#cbd5e1" roughness={0.6} />
          </mesh>
          <mesh position={[17, 5.2, 0]} castShadow>
            <boxGeometry args={[1.6, 10.4, 1.6]} />
            <meshStandardMaterial color="#cbd5e1" roughness={0.6} />
          </mesh>
          <mesh position={[0, 9.4, 0]} castShadow>
            <boxGeometry args={[36, 2.4, 1.4]} />
            <meshStandardMaterial
              map={welcomeTex}
              emissiveMap={welcomeTex}
              emissive="#ffffff"
              emissiveIntensity={isNight ? 0.5 : 0.12}
            />
          </mesh>
        </group>
      ))}

      {/* Physical Outer City Perimeter Boundary Guardrails & Fence Posts */}
      <instancedMesh
        ref={postRef}
        args={[undefined, undefined, boundaryPosts.length]}
      >
        <boxGeometry args={[0.35, 2.0, 0.35]} />
        <meshStandardMaterial color="#475569" metalness={0.5} roughness={0.5} />
      </instancedMesh>
      <instancedMesh
        ref={railRef}
        args={[undefined, undefined, boundaryPosts.length]}
      >
        <boxGeometry args={[0.25, 0.45, 56]} />
        <meshStandardMaterial color="#94a3b8" metalness={0.65} roughness={0.4} />
      </instancedMesh>
    </group>
  );
});
