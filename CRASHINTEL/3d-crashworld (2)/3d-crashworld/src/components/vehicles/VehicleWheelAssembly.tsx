import { useEffect, useMemo } from 'react';
import {
  buildTireGeometry,
  getTireTreadTexture,
} from './VehicleGeometryUtils';

interface VehicleWheelAssemblyProps {
  radius: number;
  width: number;
  spokeStyle: 'fortuner_10' | 'bmw_m_twin';
  caliperColor: string;
  isLeft: boolean;
}

export function VehicleWheelAssembly({
  radius,
  width,
  spokeStyle,
  caliperColor,
  isLeft,
}: VehicleWheelAssemblyProps) {
  const tireGeo = useMemo(
    () => buildTireGeometry(radius, width),
    [radius, width]
  );
  const treadTex = useMemo(() => getTireTreadTexture(), []);

  useEffect(() => {
    return () => {
      tireGeo.dispose();
    };
  }, [tireGeo]);

  const rimRadius = radius * 0.65;
  const sideSign = isLeft ? 1 : -1;
  const spokeCount = spokeStyle === 'fortuner_10' ? 5 : 5;

  return (
    <group>
      {/* Sculpted Grooved Rubber Tire */}
      <mesh geometry={tireGeo} castShadow receiveShadow>
        <meshStandardMaterial
          map={treadTex}
          color="#1b1d21"
          roughness={0.82}
          metalness={0.05}
        />
      </mesh>

      {/* Inner Dark Alloy Barrel */}
      <mesh rotation={[0, 0, Math.PI / 2]}>
        <cylinderGeometry args={[rimRadius, rimRadius, width * 0.78, 24]} />
        <meshStandardMaterial color="#1f2937" metalness={0.75} roughness={0.35} />
      </mesh>

      {/* Ventilated Steel Brake Rotor & Painted Caliper */}
      <mesh
        position={[sideSign * width * 0.08, 0, 0]}
        rotation={[0, 0, Math.PI / 2]}
      >
        <cylinderGeometry
          args={[rimRadius * 0.74, rimRadius * 0.74, 0.03, 24]}
        />
        <meshStandardMaterial color="#94a3b8" metalness={0.88} roughness={0.28} />
      </mesh>
      <mesh position={[sideSign * width * 0.11, rimRadius * 0.38, rimRadius * 0.28]}>
        <boxGeometry args={[0.07, rimRadius * 0.28, rimRadius * 0.34]} />
        <meshStandardMaterial
          color={caliperColor}
          metalness={0.5}
          roughness={0.35}
        />
      </mesh>

      {/* Outer Alloy Rim Lip */}
      <mesh
        position={[sideSign * width * 0.38, 0, 0]}
        rotation={[0, sideSign > 0 ? Math.PI / 2 : -Math.PI / 2, 0]}
      >
        <torusGeometry args={[rimRadius * 0.94, 0.024, 8, 28]} />
        <meshStandardMaterial color="#e2e8f0" metalness={0.9} roughness={0.18} />
      </mesh>

      {/* Machined Alloy Spokes */}
      {Array.from({ length: spokeCount }).map((_, idx) => {
        const ang = (idx / spokeCount) * Math.PI * 2;
        if (spokeStyle === 'bmw_m_twin') {
          return (
            <group key={idx} rotation={[ang, 0, 0]}>
              <mesh
                position={[sideSign * width * 0.33, rimRadius * 0.45, 0.036]}
                rotation={[0.14, 0, 0]}
              >
                <boxGeometry args={[0.03, rimRadius * 0.88, 0.03]} />
                <meshStandardMaterial
                  color="#e2e8f0"
                  metalness={0.92}
                  roughness={0.16}
                />
              </mesh>
              <mesh
                position={[sideSign * width * 0.33, rimRadius * 0.45, -0.036]}
                rotation={[-0.14, 0, 0]}
              >
                <boxGeometry args={[0.03, rimRadius * 0.88, 0.03]} />
                <meshStandardMaterial
                  color="#e2e8f0"
                  metalness={0.92}
                  roughness={0.16}
                />
              </mesh>
            </group>
          );
        }
        // Fortuner Legender Split Machined 10-spoke look
        return (
          <group key={idx} rotation={[ang, 0, 0]}>
            <mesh position={[sideSign * width * 0.33, rimRadius * 0.45, 0]}>
              <boxGeometry args={[0.032, rimRadius * 0.88, 0.055]} />
              <meshStandardMaterial
                color="#e2e8f0"
                metalness={0.9}
                roughness={0.18}
              />
            </mesh>
            <mesh
              position={[sideSign * width * 0.31, rimRadius * 0.45, 0]}
              rotation={[Math.PI / 5, 0, 0]}
            >
              <boxGeometry args={[0.025, rimRadius * 0.84, 0.032]} />
              <meshStandardMaterial
                color="#1f2937"
                metalness={0.7}
                roughness={0.35}
              />
            </mesh>
          </group>
        );
      })}

      {/* Center Hub Cap */}
      <mesh
        position={[sideSign * width * 0.36, 0, 0]}
        rotation={[0, 0, Math.PI / 2]}
      >
        <cylinderGeometry args={[rimRadius * 0.2, rimRadius * 0.2, 0.05, 16]} />
        <meshStandardMaterial color="#111827" metalness={0.7} roughness={0.25} />
      </mesh>
    </group>
  );
}
