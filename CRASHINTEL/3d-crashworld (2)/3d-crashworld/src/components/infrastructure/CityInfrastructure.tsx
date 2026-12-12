import { memo, useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { getPrecomputedRoadCurves } from '../../city/RoadNetworkData';
import { getHighwaySignTexture } from '../../utils/PBRTextures';

interface CityInfrastructureProps {
  isNight: boolean;
}

interface PoleTransform {
  x: number;
  y: number;
  z: number;
  rotY: number;
  isDoubleArm: boolean;
}

interface GantrySpec {
  id: string;
  x: number;
  y: number;
  z: number;
  rotY: number;
  span: number;
  topText: string;
  bottomText: string;
}

interface SignalSpec {
  id: string;
  x: number;
  y: number;
  z: number;
  rotY: number;
  phaseIndex: number;
}

export const CityInfrastructure = memo(function CityInfrastructure({ isNight }: CityInfrastructureProps) {
  const curves = useMemo(() => getPrecomputedRoadCurves(), []);

  const signTextures = useMemo(
    () => ({
      'comm-sw-boulevard': getHighwaySignTexture(
        'CENTRAL ROUNDABOUT  ↑',
        'CBD / HITECH CITY 2 km ↗'
      ),
      'nh-main-corridor': getHighwaySignTexture(
        'NH-65  EXPRESSWAY  ↑',
        'FLYOVER  ↑   •   SERVICE RD  ↙'
      ),
      'art-nw-cbd': getHighwaySignTexture(
        'IT PARK / SECRETARIAT ↑',
        'LAKEFRONT SH-14  →'
      ),
      'perimeter-ring-west': getHighwaySignTexture(
        'OUTER RING HIGHWAY  ↑',
        'SHARP CURVE AHEAD  40 km/h'
      ),
    }),
    []
  );

  const {
    streetlights,
    gantries,
    signals,
    busShelters,
    manholes,
    drainGrates,
    roadStuds,
    speedSigns,
  } = useMemo(() => {
    const poles: PoleTransform[] = [];
    const gantryList: GantrySpec[] = [];
    const signalList: SignalSpec[] = [];
    const shelterList: Omit<SignalSpec, 'phaseIndex'>[] = [];
    const manholeList: { x: number; y: number; z: number }[] = [];
    const grateList: { x: number; y: number; z: number; rotY: number }[] = [];
    const studList: { x: number; y: number; z: number }[] = [];
    const signList: Omit<SignalSpec, 'phaseIndex'>[] = [];

    for (const { def, curve, length } of curves) {
      if (def.category === 'residential' || def.category === 'connecting') {
        const mCount = Math.floor(length / 45);
        for (let i = 1; i < mCount; i++) {
          const pt = curve.getPointAt(i / mCount);
          manholeList.push({ x: pt.x, y: pt.y + 0.04, z: pt.z });
        }
        continue;
      }

      const spacing =
        def.category === 'national_highway' || def.category === 'flyover'
          ? 38
          : 44;
      const count = Math.max(2, Math.floor(length / spacing));

      for (let i = 1; i < count; i++) {
        const t = i / count;
        const pt = curve.getPointAt(t);
        const tan = curve.getTangentAt(t);
        const rotY = Math.atan2(tan.x, tan.z);

        if (def.hasMedian) {
          poles.push({
            x: pt.x,
            y: pt.y + 0.2,
            z: pt.z,
            rotY,
            isDoubleArm: true,
          });
        } else {
          const lenXZ = Math.hypot(tan.x, tan.z) || 1;
          const rx = -tan.z / lenXZ;
          const rz = tan.x / lenXZ;
          poles.push({
            x: pt.x + rx * (def.width * 0.5 + 0.8),
            y: pt.y + 0.15,
            z: pt.z + rz * (def.width * 0.5 + 0.8),
            rotY,
            isDoubleArm: false,
          });
        }
      }

      if (
        def.category === 'national_highway' ||
        def.category === 'state_highway' ||
        def.category === 'flyover'
      ) {
        const studCount = Math.floor(length / 12);
        for (let i = 1; i < studCount; i++) {
          const pt = curve.getPointAt(i / studCount);
          const tan = curve.getTangentAt(i / studCount);
          const lenXZ = Math.hypot(tan.x, tan.z) || 1;
          const rx = -tan.z / lenXZ;
          const rz = tan.x / lenXZ;
          const offset = def.medianWidth * 0.5 + 0.3;
          studList.push({
            x: pt.x + rx * offset,
            y: pt.y + 0.07,
            z: pt.z + rz * offset,
          });
          studList.push({
            x: pt.x - rx * offset,
            y: pt.y + 0.07,
            z: pt.z - rz * offset,
          });
        }
      }

      if (def.category === 'commercial' || def.category === 'arterial') {
        const dCount = Math.floor(length / 36);
        for (let i = 1; i < dCount; i++) {
          const pt = curve.getPointAt(i / dCount);
          const tan = curve.getTangentAt(i / dCount);
          const lenXZ = Math.hypot(tan.x, tan.z) || 1;
          const rx = -tan.z / lenXZ;
          const rz = tan.x / lenXZ;
          const rotY = Math.atan2(tan.x, tan.z);
          manholeList.push({
            x: pt.x + rx * (def.width * 0.5 - 2.2),
            y: pt.y + 0.05,
            z: pt.z + rz * (def.width * 0.5 - 2.2),
          });
          grateList.push({
            x: pt.x - rx * (def.width * 0.5 - 0.65),
            y: pt.y + 0.05,
            z: pt.z - rz * (def.width * 0.5 - 0.65),
            rotY,
          });
        }
      }

      if (
        def.id === 'comm-sw-boulevard' ||
        def.id === 'nh-main-corridor' ||
        def.id === 'art-nw-cbd'
      ) {
        const gPt = curve.getPointAt(0.32);
        const gTan = curve.getTangentAt(0.32);
        gantryList.push({
          id: `gantry-${def.id}`,
          x: gPt.x,
          y: gPt.y,
          z: gPt.z,
          rotY: Math.atan2(gTan.x, gTan.z),
          span: def.width + 2,
          topText: def.id,
          bottomText: '',
        });
      }

      if (
        def.category === 'national_highway' ||
        def.category === 'state_highway' ||
        def.category === 'commercial' ||
        def.category === 'hill_road'
      ) {
        const sPt = curve.getPointAt(0.22);
        const sTan = curve.getTangentAt(0.22);
        const lenXZ = Math.hypot(sTan.x, sTan.z) || 1;
        const rx = -sTan.z / lenXZ;
        const rz = sTan.x / lenXZ;
        signList.push({
          id: `speed-${def.id}`,
          x: sPt.x + rx * (def.width * 0.5 + 1.4),
          y: sPt.y + 0.15,
          z: sPt.z + rz * (def.width * 0.5 + 1.4),
          rotY: Math.atan2(sTan.x, sTan.z),
        });
      }

      if (def.category === 'commercial' || def.category === 'arterial') {
        const bPt = curve.getPointAt(0.55);
        const bTan = curve.getTangentAt(0.55);
        const lenXZ = Math.hypot(bTan.x, bTan.z) || 1;
        const rx = -bTan.z / lenXZ;
        const rz = bTan.x / lenXZ;
        const sideOffset = def.width * 0.5 + def.sidewalkWidth * 0.5;
        shelterList.push({
          id: `shelter-${def.id}`,
          x: bPt.x + rx * sideOffset,
          y: bPt.y + 0.2,
          z: bPt.z + rz * sideOffset,
          rotY: Math.atan2(bTan.x, bTan.z),
        });
      }

      if (def.category === 'commercial' || def.category === 'arterial') {
        const sPt = curve.getPointAt(0.14);
        const sTan = curve.getTangentAt(0.14);
        const lenXZ = Math.hypot(sTan.x, sTan.z) || 1;
        const rx = -sTan.z / lenXZ;
        const rz = sTan.x / lenXZ;
        signalList.push({
          id: `sig-${def.id}`,
          x: sPt.x - rx * (def.width * 0.5 + 1.1),
          y: sPt.y + 0.2,
          z: sPt.z - rz * (def.width * 0.5 + 1.1),
          rotY: Math.atan2(sTan.x, sTan.z),
          phaseIndex: signalList.length % 3,
        });
      }
    }

    return {
      streetlights: poles,
      gantries: gantryList,
      signals: signalList,
      busShelters: shelterList,
      manholes: manholeList,
      drainGrates: grateList,
      roadStuds: studList,
      speedSigns: signList,
    };
  }, [curves]);

  const poleRef = useRef<THREE.InstancedMesh | null>(null);
  const armRef = useRef<THREE.InstancedMesh | null>(null);
  const lampRef = useRef<THREE.InstancedMesh | null>(null);
  const manholeRef = useRef<THREE.InstancedMesh | null>(null);
  const grateRef = useRef<THREE.InstancedMesh | null>(null);
  const studRef = useRef<THREE.InstancedMesh | null>(null);

  useEffect(() => {
    const dummy = new THREE.Object3D();

    if (poleRef.current && armRef.current && lampRef.current) {
      streetlights.forEach((p, idx) => {
        dummy.position.set(p.x, p.y + 4.8, p.z);
        dummy.rotation.set(0, p.rotY, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        poleRef.current!.setMatrixAt(idx, dummy.matrix);

        dummy.position.set(p.x, p.y + 9.4, p.z);
        dummy.rotation.set(0, p.rotY, 0);
        dummy.scale.set(p.isDoubleArm ? 4.4 : 2.2, 1, 1);
        dummy.updateMatrix();
        armRef.current!.setMatrixAt(idx, dummy.matrix);

        dummy.position.set(p.x, p.y + 9.25, p.z);
        dummy.rotation.set(0, p.rotY, 0);
        dummy.scale.set(p.isDoubleArm ? 4.5 : 2.2, 1, 1);
        dummy.updateMatrix();
        lampRef.current!.setMatrixAt(idx, dummy.matrix);
      });
      poleRef.current.instanceMatrix.needsUpdate = true;
      armRef.current.instanceMatrix.needsUpdate = true;
      lampRef.current.instanceMatrix.needsUpdate = true;
    }

    if (manholeRef.current) {
      manholes.forEach((m, idx) => {
        dummy.position.set(m.x, m.y, m.z);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        manholeRef.current!.setMatrixAt(idx, dummy.matrix);
      });
      manholeRef.current.instanceMatrix.needsUpdate = true;
    }

    if (grateRef.current) {
      drainGrates.forEach((g, idx) => {
        dummy.position.set(g.x, g.y, g.z);
        dummy.rotation.set(0, g.rotY, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        grateRef.current!.setMatrixAt(idx, dummy.matrix);
      });
      grateRef.current.instanceMatrix.needsUpdate = true;
    }

    if (studRef.current) {
      roadStuds.forEach((s, idx) => {
        dummy.position.set(s.x, s.y, s.z);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        studRef.current!.setMatrixAt(idx, dummy.matrix);
      });
      studRef.current.instanceMatrix.needsUpdate = true;
    }
  }, [streetlights, manholes, drainGrates, roadStuds]);

  return (
    <group name="city-infrastructure">
      {/* Instanced Streetlight Poles & Luminaires */}
      <instancedMesh
        ref={poleRef}
        args={[undefined, undefined, streetlights.length]}
        castShadow
      >
        <cylinderGeometry args={[0.1, 0.18, 9.6, 8]} />
        <meshStandardMaterial color="#64748b" metalness={0.65} roughness={0.35} />
      </instancedMesh>
      <instancedMesh
        ref={armRef}
        args={[undefined, undefined, streetlights.length]}
      >
        <boxGeometry args={[1, 0.14, 0.14]} />
        <meshStandardMaterial color="#94a3b8" metalness={0.6} roughness={0.35} />
      </instancedMesh>
      <instancedMesh
        ref={lampRef}
        args={[undefined, undefined, streetlights.length]}
      >
        <boxGeometry args={[1, 0.16, 0.36]} />
        <meshStandardMaterial
          color="#fff7ed"
          emissive="#ffd28a"
          emissiveIntensity={isNight ? 2.8 : 0.1}
        />
      </instancedMesh>

      {/* Instanced Cast-Iron Manholes & Stormwater Drain Grates */}
      <instancedMesh
        ref={manholeRef}
        args={[undefined, undefined, manholes.length]}
      >
        <cylinderGeometry args={[0.45, 0.45, 0.04, 12]} />
        <meshStandardMaterial color="#374151" metalness={0.7} roughness={0.5} />
      </instancedMesh>
      <instancedMesh
        ref={grateRef}
        args={[undefined, undefined, drainGrates.length]}
      >
        <boxGeometry args={[0.55, 0.04, 1.1]} />
        <meshStandardMaterial color="#1f2937" metalness={0.75} roughness={0.55} />
      </instancedMesh>

      {/* Instanced Reflective Road Studs (Cat's Eyes) */}
      <instancedMesh
        ref={studRef}
        args={[undefined, undefined, roadStuds.length]}
      >
        <boxGeometry args={[0.18, 0.05, 0.18]} />
        <meshStandardMaterial
          color="#fbbf24"
          emissive="#f59e0b"
          emissiveIntensity={isNight ? 1.8 : 0.25}
        />
      </instancedMesh>

      {/* Circular Red-Rim Speed Limit Road Signs */}
      {speedSigns.map((sign) => (
        <group
          key={sign.id}
          position={[sign.x, sign.y, sign.z]}
          rotation={[0, sign.rotY, 0]}
        >
          <mesh position={[0, 1.8, 0]} castShadow>
            <cylinderGeometry args={[0.06, 0.06, 3.6, 8]} />
            <meshStandardMaterial color="#94a3b8" metalness={0.6} roughness={0.4} />
          </mesh>
          <mesh position={[0, 3.4, 0.08]} rotation={[Math.PI / 2, 0, 0]}>
            <cylinderGeometry args={[0.55, 0.55, 0.08, 18]} />
            <meshStandardMaterial color="#dc2626" roughness={0.4} />
          </mesh>
          <mesh position={[0, 3.4, 0.12]} rotation={[Math.PI / 2, 0, 0]}>
            <cylinderGeometry args={[0.4, 0.4, 0.04, 18]} />
            <meshStandardMaterial color="#f8fafc" roughness={0.4} />
          </mesh>
        </group>
      ))}

      {/* Readable Green Overhead Indian Highway Gantry Signboards */}
      {gantries.map((g) => {
        const signTex =
          signTextures[g.topText as keyof typeof signTextures] ??
          signTextures['nh-main-corridor'];
        return (
          <group
            key={g.id}
            position={[g.x, g.y, g.z]}
            rotation={[0, g.rotY, 0]}
          >
            <mesh position={[-g.span * 0.5, 4.1, 0]} castShadow>
              <cylinderGeometry args={[0.25, 0.3, 8.2, 10]} />
              <meshStandardMaterial color="#94a3b8" metalness={0.6} roughness={0.4} />
            </mesh>
            <mesh position={[g.span * 0.5, 4.1, 0]} castShadow>
              <cylinderGeometry args={[0.25, 0.3, 8.2, 10]} />
              <meshStandardMaterial color="#94a3b8" metalness={0.6} roughness={0.4} />
            </mesh>
            <mesh position={[0, 7.6, 0]} castShadow>
              <boxGeometry args={[g.span + 0.6, 0.45, 0.45]} />
              <meshStandardMaterial color="#94a3b8" metalness={0.55} roughness={0.4} />
            </mesh>
            <mesh position={[0, 7.2, 0.25]} castShadow>
              <boxGeometry args={[g.span * 0.62, 2.3, 0.18]} />
              <meshStandardMaterial
                map={signTex}
                emissiveMap={signTex}
                emissive="#ffffff"
                emissiveIntensity={isNight ? 0.55 : 0.12}
                roughness={0.4}
              />
            </mesh>
          </group>
        );
      })}

      {/* 3-Aspect Cantilevered Traffic Signals (Red / Amber / Green) */}
      {signals.map((sig) => (
        <group
          key={sig.id}
          position={[sig.x, sig.y, sig.z]}
          rotation={[0, sig.rotY, 0]}
        >
          <mesh position={[0, 3.1, 0]} castShadow>
            <cylinderGeometry args={[0.14, 0.18, 6.2, 8]} />
            <meshStandardMaterial color="#334155" metalness={0.6} roughness={0.4} />
          </mesh>
          <mesh position={[1.8, 5.9, 0]} castShadow>
            <boxGeometry args={[3.6, 0.18, 0.18]} />
            <meshStandardMaterial color="#334155" metalness={0.6} roughness={0.4} />
          </mesh>
          <mesh position={[2.8, 5.4, 0.14]}>
            <boxGeometry args={[0.48, 1.45, 0.25]} />
            <meshStandardMaterial color="#0f172a" roughness={0.5} />
          </mesh>
          {/* Red Aspect */}
          <mesh position={[2.8, 5.8, 0.29]}>
            <sphereGeometry args={[0.13, 8, 8]} />
            <meshStandardMaterial
              color="#ef4444"
              emissive="#ef4444"
              emissiveIntensity={sig.phaseIndex === 0 ? 1.8 : 0.15}
            />
          </mesh>
          {/* Amber Aspect */}
          <mesh position={[2.8, 5.4, 0.29]}>
            <sphereGeometry args={[0.13, 8, 8]} />
            <meshStandardMaterial
              color="#f59e0b"
              emissive="#f59e0b"
              emissiveIntensity={sig.phaseIndex === 1 ? 1.8 : 0.15}
            />
          </mesh>
          {/* Green Aspect */}
          <mesh position={[2.8, 5.0, 0.29]}>
            <sphereGeometry args={[0.13, 8, 8]} />
            <meshStandardMaterial
              color="#22c55e"
              emissive="#22c55e"
              emissiveIntensity={sig.phaseIndex === 2 ? 1.8 : 0.15}
            />
          </mesh>
        </group>
      ))}

      {/* Bus Shelters w/ Benches & Route Board (Vehicle-Free) */}
      {busShelters.map((sh) => (
        <group
          key={sh.id}
          position={[sh.x, sh.y, sh.z]}
          rotation={[0, sh.rotY, 0]}
        >
          <mesh position={[0, 2.75, 0]} castShadow>
            <boxGeometry args={[2.2, 0.18, 6.4]} />
            <meshStandardMaterial color="#0284c7" roughness={0.4} />
          </mesh>
          <mesh position={[-0.9, 1.35, 0]} castShadow>
            <boxGeometry args={[0.14, 2.7, 6.0]} />
            <meshStandardMaterial
              color="#93c5fd"
              transparent
              opacity={0.48}
              roughness={0.15}
            />
          </mesh>
          <mesh position={[0.2, 0.5, 0]} castShadow>
            <boxGeometry args={[0.6, 0.15, 4.2]} />
            <meshStandardMaterial color="#94a3b8" metalness={0.5} roughness={0.4} />
          </mesh>
          <mesh position={[-0.78, 1.55, 1.9]}>
            <boxGeometry args={[0.1, 1.4, 0.9]} />
            <meshStandardMaterial
              color="#f8fafc"
              emissive="#e0f2fe"
              emissiveIntensity={isNight ? 0.8 : 0.1}
            />
          </mesh>
        </group>
      ))}
    </group>
  );
});
