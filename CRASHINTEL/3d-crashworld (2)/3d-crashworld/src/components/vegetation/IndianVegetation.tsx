import { memo, useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { getTerrainHeight } from '../../city/TerrainHeight';
import { getCityVegetation } from '../../city/VegetationData';

const NEEM_GREENS = ['#2b6625', '#34742c', '#3c8032'];

export const IndianVegetation = memo(function IndianVegetation() {
  const { neemTrees, palmTrees, banyanTrees, medianShrubs } = useMemo(
    () => getCityVegetation(),
    []
  );

  const neemTrunkRef = useRef<THREE.InstancedMesh | null>(null);
  const neemCrownRef = useRef<THREE.InstancedMesh | null>(null);
  const banyanTrunkRef = useRef<THREE.InstancedMesh | null>(null);
  const banyanPropRef = useRef<THREE.InstancedMesh | null>(null);
  const banyanCrownRef = useRef<THREE.InstancedMesh | null>(null);
  const palmTrunkRef = useRef<THREE.InstancedMesh | null>(null);
  const palmFrondRef = useRef<THREE.InstancedMesh | null>(null);
  const shrubRef = useRef<THREE.InstancedMesh | null>(null);
  const flowerRef = useRef<THREE.InstancedMesh | null>(null);

  useEffect(() => {
    const dummy = new THREE.Object3D();
    const color = new THREE.Color();

    // Multi-cluster Neem Trees (3 overlapping canopies per tree for natural silhouette)
    if (neemTrunkRef.current && neemCrownRef.current) {
      let crownIdx = 0;
      neemTrees.forEach((t, i) => {
        dummy.position.set(t.x, t.y + 2.25 * t.scale, t.z);
        dummy.rotation.set(0, t.rotY, 0);
        dummy.scale.set(t.scale, t.scale, t.scale);
        dummy.updateMatrix();
        neemTrunkRef.current!.setMatrixAt(i, dummy.matrix);

        const clusterOffsets: [number, number, number, number][] = [
          [0, 6.9, 0, 1.0],
          [1.4, 5.9, 0.9, 0.78],
          [-1.3, 6.1, -0.8, 0.8],
        ];
        for (let c = 0; c < clusterOffsets.length; c++) {
          const [ox, oy, oz, rScale] = clusterOffsets[c];
          const cos = Math.cos(t.rotY);
          const sin = Math.sin(t.rotY);
          const wx = t.x + (ox * cos - oz * sin) * t.scale;
          const wz = t.z + (ox * sin + oz * cos) * t.scale;
          dummy.position.set(wx, t.y + oy * t.scale, wz);
          dummy.rotation.set(c * 0.4, t.rotY + c * 1.1, 0);
          dummy.scale.set(
            t.scale * 2.9 * rScale,
            t.scale * 2.3 * rScale,
            t.scale * 2.9 * rScale
          );
          dummy.updateMatrix();
          neemCrownRef.current!.setMatrixAt(crownIdx, dummy.matrix);
          color.set(NEEM_GREENS[(i + c) % NEEM_GREENS.length]);
          neemCrownRef.current!.setColorAt(crownIdx, color);
          crownIdx++;
        }
      });
      neemTrunkRef.current.instanceMatrix.needsUpdate = true;
      neemCrownRef.current.instanceMatrix.needsUpdate = true;
      if (neemCrownRef.current.instanceColor) {
        neemCrownRef.current.instanceColor.needsUpdate = true;
      }
    }

    // Heritage Banyan Trees (trunk + 2 hanging prop roots + 3 wide crown domes)
    if (
      banyanTrunkRef.current &&
      banyanPropRef.current &&
      banyanCrownRef.current
    ) {
      let propIdx = 0;
      let crownIdx = 0;
      banyanTrees.forEach((t, i) => {
        dummy.position.set(t.x, t.y + 2.6 * t.scale, t.z);
        dummy.rotation.set(0, t.rotY, 0);
        dummy.scale.set(t.scale, t.scale, t.scale);
        dummy.updateMatrix();
        banyanTrunkRef.current!.setMatrixAt(i, dummy.matrix);

        for (let p = 0; p < 2; p++) {
          const ang = t.rotY + p * 2.3;
          dummy.position.set(
            t.x + Math.cos(ang) * 2.8 * t.scale,
            t.y + 3.0 * t.scale,
            t.z + Math.sin(ang) * 2.8 * t.scale
          );
          dummy.rotation.set(0, ang, 0);
          dummy.scale.set(t.scale, t.scale, t.scale);
          dummy.updateMatrix();
          banyanPropRef.current!.setMatrixAt(propIdx++, dummy.matrix);
        }

        const domes: [number, number, number, number][] = [
          [0, 8.2, 0, 1.0],
          [2.8, 7.2, 1.2, 0.72],
          [-2.5, 7.4, -1.4, 0.75],
        ];
        for (const [ox, oy, oz, ds] of domes) {
          dummy.position.set(
            t.x + ox * t.scale,
            t.y + oy * t.scale,
            t.z + oz * t.scale
          );
          dummy.rotation.set(0, t.rotY, 0);
          dummy.scale.set(
            t.scale * 5.2 * ds,
            t.scale * 3.1 * ds,
            t.scale * 5.2 * ds
          );
          dummy.updateMatrix();
          banyanCrownRef.current!.setMatrixAt(crownIdx++, dummy.matrix);
        }
      });
      banyanTrunkRef.current.instanceMatrix.needsUpdate = true;
      banyanPropRef.current.instanceMatrix.needsUpdate = true;
      banyanCrownRef.current.instanceMatrix.needsUpdate = true;
    }

    // Coconut Palms (slender ringed trunk + 5 arching radiating fronds)
    if (palmTrunkRef.current && palmFrondRef.current) {
      let frondIdx = 0;
      palmTrees.forEach((t, i) => {
        dummy.position.set(t.x, t.y + 4.5 * t.scale, t.z);
        dummy.rotation.set(0.05, t.rotY, 0.04);
        dummy.scale.set(t.scale, t.scale, t.scale);
        dummy.updateMatrix();
        palmTrunkRef.current!.setMatrixAt(i, dummy.matrix);

        const topY = t.y + 9.0 * t.scale;
        for (let f = 0; f < 5; f++) {
          const ang = t.rotY + (f / 5) * Math.PI * 2;
          dummy.position.set(
            t.x + Math.cos(ang) * 1.45 * t.scale,
            topY - 0.15 * t.scale,
            t.z + Math.sin(ang) * 1.45 * t.scale
          );
          dummy.rotation.set(0, -ang, -0.45);
          dummy.scale.set(t.scale * 3.2, t.scale * 0.18, t.scale * 0.75);
          dummy.updateMatrix();
          palmFrondRef.current!.setMatrixAt(frondIdx++, dummy.matrix);
        }
      });
      palmTrunkRef.current.instanceMatrix.needsUpdate = true;
      palmFrondRef.current.instanceMatrix.needsUpdate = true;
    }

    // Median Flowering Bougainvillea & Shrubs
    if (shrubRef.current && flowerRef.current) {
      medianShrubs.forEach((s, i) => {
        dummy.position.set(s.x, s.y + 0.35, s.z);
        dummy.rotation.set(0, s.rotY, 0);
        dummy.scale.set(s.scale * 1.2, s.scale * 0.75, s.scale * 1.2);
        dummy.updateMatrix();
        shrubRef.current!.setMatrixAt(i, dummy.matrix);

        dummy.position.set(s.x, s.y + 0.72, s.z);
        dummy.scale.set(s.scale * 0.78, s.scale * 0.45, s.scale * 0.78);
        dummy.updateMatrix();
        flowerRef.current!.setMatrixAt(i, dummy.matrix);
        color.set(
          i % 3 === 0 ? '#ec4899' : i % 3 === 1 ? '#f59e0b' : '#ef4444'
        );
        flowerRef.current!.setColorAt(i, color);
      });
      shrubRef.current.instanceMatrix.needsUpdate = true;
      flowerRef.current.instanceMatrix.needsUpdate = true;
      if (flowerRef.current.instanceColor) {
        flowerRef.current.instanceColor.needsUpdate = true;
      }
    }
  }, [neemTrees, banyanTrees, palmTrees, medianShrubs]);

  // Landscaped Park Gazebo & Benches beside the South-East Park Pond
  const pondParkY = useMemo(() => Math.max(0.2, getTerrainHeight(215, 520)), []);

  return (
    <group name="indian-vegetation-instanced">
      {/* Multi-Cluster Neem & Roadside Canopy Trees */}
      <instancedMesh
        ref={neemTrunkRef}
        args={[undefined, undefined, neemTrees.length]}
        castShadow
      >
        <cylinderGeometry args={[0.24, 0.44, 4.6, 6]} />
        <meshStandardMaterial color="#5c4033" roughness={0.92} />
      </instancedMesh>
      <instancedMesh
        ref={neemCrownRef}
        args={[undefined, undefined, neemTrees.length * 3]}
        castShadow
        receiveShadow
      >
        <dodecahedronGeometry args={[1, 1]} />
        <meshStandardMaterial roughness={0.86} />
      </instancedMesh>

      {/* Heritage Banyan Trees with Aerial Prop Roots */}
      <instancedMesh
        ref={banyanTrunkRef}
        args={[undefined, undefined, banyanTrees.length]}
        castShadow
      >
        <cylinderGeometry args={[0.68, 1.25, 5.4, 8]} />
        <meshStandardMaterial color="#4e3729" roughness={0.95} />
      </instancedMesh>
      <instancedMesh
        ref={banyanPropRef}
        args={[undefined, undefined, banyanTrees.length * 2]}
      >
        <cylinderGeometry args={[0.14, 0.22, 6.2, 5]} />
        <meshStandardMaterial color="#5d4232" roughness={0.95} />
      </instancedMesh>
      <instancedMesh
        ref={banyanCrownRef}
        args={[undefined, undefined, banyanTrees.length * 3]}
        castShadow
        receiveShadow
      >
        <dodecahedronGeometry args={[1, 1]} />
        <meshStandardMaterial color="#255924" roughness={0.88} />
      </instancedMesh>

      {/* Coconut Palms with Radiating Fronds */}
      <instancedMesh
        ref={palmTrunkRef}
        args={[undefined, undefined, palmTrees.length]}
        castShadow
      >
        <cylinderGeometry args={[0.16, 0.34, 9.2, 6]} />
        <meshStandardMaterial color="#735843" roughness={0.9} />
      </instancedMesh>
      <instancedMesh
        ref={palmFrondRef}
        args={[undefined, undefined, palmTrees.length * 5]}
        castShadow
      >
        <boxGeometry args={[1, 1, 1]} />
        <meshStandardMaterial color="#3d7f2c" roughness={0.78} />
      </instancedMesh>

      {/* Median Shrubs & Flowering Bougainvillea */}
      <instancedMesh
        ref={shrubRef}
        args={[undefined, undefined, medianShrubs.length]}
        receiveShadow
      >
        <dodecahedronGeometry args={[0.65, 0]} />
        <meshStandardMaterial color="#2e6f28" roughness={0.9} />
      </instancedMesh>
      <instancedMesh
        ref={flowerRef}
        args={[undefined, undefined, medianShrubs.length]}
      >
        <dodecahedronGeometry args={[0.48, 0]} />
        <meshStandardMaterial roughness={0.82} />
      </instancedMesh>

      {/* Urban Park Jogging Path, Gazebo & Benches around Pond (275, 555) */}
      <group position={[275, pondParkY + 0.05, 555]}>
        <mesh rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
          <ringGeometry args={[86, 90, 48]} />
          <meshStandardMaterial color="#b09e82" roughness={0.9} />
        </mesh>
        {/* Park Gazebo Pavilion */}
        <group position={[-94, 0, -24]}>
          <mesh position={[0, 0.25, 0]} receiveShadow>
            <cylinderGeometry args={[4.5, 4.8, 0.5, 8]} />
            <meshStandardMaterial color="#cbd5e1" roughness={0.8} />
          </mesh>
          <mesh position={[0, 3.8, 0]} castShadow>
            <coneGeometry args={[5.2, 2.2, 8]} />
            <meshStandardMaterial color="#b45309" roughness={0.7} />
          </mesh>
          {[0, 1, 2, 3].map((p) => {
            const ang = (p / 4) * Math.PI * 2;
            return (
              <mesh
                key={p}
                position={[Math.cos(ang) * 3.6, 1.8, Math.sin(ang) * 3.6]}
                castShadow
              >
                <cylinderGeometry args={[0.16, 0.18, 3.2, 8]} />
                <meshStandardMaterial color="#e2e8f0" roughness={0.6} />
              </mesh>
            );
          })}
        </group>
        {/* Park Benches */}
        {[0, 1.2, 2.5, 4.1].map((ang, idx) => (
          <mesh
            key={idx}
            position={[Math.cos(ang) * 92, 0.45, Math.sin(ang) * 92]}
            rotation={[0, -ang, 0]}
            castShadow
          >
            <boxGeometry args={[0.65, 0.5, 2.2]} />
            <meshStandardMaterial color="#78350f" roughness={0.85} />
          </mesh>
        ))}
      </group>
    </group>
  );
});
