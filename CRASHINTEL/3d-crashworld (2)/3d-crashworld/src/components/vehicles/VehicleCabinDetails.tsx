interface VehicleCabinDetailsProps {
  floorY: number;
  dashY: number;
  roofY: number;
  driverX: number;
  seatBaseY: number;
  isSuv: boolean;
}

/**
 * Shared detailed interior furnishings & solid underbody floorpan for both vehicles:
 * pedals, steering column, glovebox, AC vents, cup holders, door panels w/ speakers,
 * headrests, seatbelts, sun visors, dome light, and solid dark underbody chassis pan.
 */
export function VehicleCabinDetails({
  floorY,
  dashY,
  roofY,
  driverX,
  seatBaseY,
  isSuv,
}: VehicleCabinDetailsProps) {
  return (
    <group name="cabin-furnishings">
      {/* Solid Underbody Floorpan & Floor Carpet (prevents wheel-well/underside see-through) */}
      <mesh position={[0, floorY, -0.15]} receiveShadow>
        <boxGeometry args={[1.64, 0.08, 3.85]} />
        <meshStandardMaterial color="#101216" roughness={0.92} />
      </mesh>

      {/* Left & Right Interior Door Panels, Armrests & Speakers */}
      {[-0.84, 0.84].map((dx, idx) => (
        <group key={idx} position={[dx, floorY + 0.36, -0.1]}>
          <mesh>
            <boxGeometry args={[0.07, 0.56, 2.15]} />
            <meshStandardMaterial color="#181b22" roughness={0.78} />
          </mesh>
          {/* Armrest Pad */}
          <mesh position={[dx > 0 ? -0.05 : 0.05, 0.05, 0.1]}>
            <boxGeometry args={[0.08, 0.06, 0.65]} />
            <meshStandardMaterial color="#272c36" roughness={0.65} />
          </mesh>
          {/* Door Speaker Grille */}
          <mesh position={[dx > 0 ? -0.04 : 0.04, -0.14, 0.45]} rotation={[0, 0, Math.PI / 2]}>
            <cylinderGeometry args={[0.09, 0.09, 0.02, 14]} />
            <meshStandardMaterial color="#0f172a" metalness={0.5} roughness={0.4} />
          </mesh>
        </group>
      ))}

      {/* Steering Column & Accelerator / Brake Pedals */}
      <mesh position={[driverX, dashY - 0.1, 0.35]} rotation={[-0.35, 0, 0]}>
        <cylinderGeometry args={[0.045, 0.055, 0.28, 10]} />
        <meshStandardMaterial color="#1f2937" roughness={0.7} />
      </mesh>
      <mesh position={[driverX - 0.09, floorY + 0.16, 0.56]} rotation={[-0.45, 0, 0]}>
        <boxGeometry args={[0.055, 0.13, 0.02]} />
        <meshStandardMaterial color="#94a3b8" metalness={0.8} roughness={0.25} />
      </mesh>
      <mesh position={[driverX + 0.04, floorY + 0.17, 0.56]} rotation={[-0.4, 0, 0]}>
        <boxGeometry args={[0.09, 0.1, 0.02]} />
        <meshStandardMaterial color="#1f2937" roughness={0.8} />
      </mesh>

      {/* Dashboard AC Vents, Glovebox & Cup Holders */}
      {[-0.56, -0.18, 0.18, 0.56].map((vx, idx) => (
        <mesh key={idx} position={[vx, dashY - 0.01, 0.34]}>
          <boxGeometry args={[0.11, 0.05, 0.04]} />
          <meshStandardMaterial color="#0f172a" roughness={0.45} />
        </mesh>
      ))}
      <mesh position={[0.42, dashY - 0.14, 0.36]}>
        <boxGeometry args={[0.42, 0.16, 0.04]} />
        <meshStandardMaterial color="#1e222a" roughness={0.7} />
      </mesh>
      {/* Cup Holders & Gear Selector Lever */}
      {[-0.06, 0.06].map((cx, idx) => (
        <mesh key={idx} position={[cx, floorY + 0.28, -0.04]}>
          <cylinderGeometry args={[0.04, 0.04, 0.05, 12]} />
          <meshStandardMaterial color="#0b0e14" roughness={0.5} />
        </mesh>
      ))}
      <mesh position={[0, floorY + 0.36, 0.16]} rotation={[-0.18, 0, 0]}>
        <cylinderGeometry args={[0.018, 0.024, 0.14, 10]} />
        <meshStandardMaterial color="#cbd5e1" metalness={0.75} roughness={0.25} />
      </mesh>

      {/* Front Seat Headrests & Seatbelt Straps */}
      {[-0.38, 0.38].map((sx, idx) => (
        <group key={idx} position={[sx, seatBaseY, -0.22]}>
          <mesh position={[0, 0.72, -0.24]}>
            <boxGeometry args={[0.22, 0.18, 0.11]} />
            <meshStandardMaterial color="#181c24" roughness={0.65} />
          </mesh>
          <mesh position={[sx > 0 ? 0.22 : -0.22, 0.42, -0.22]} rotation={[0, 0, sx > 0 ? -0.25 : 0.25]}>
            <boxGeometry args={[0.03, 0.62, 0.02]} />
            <meshStandardMaterial color="#090b10" roughness={0.8} />
          </mesh>
        </group>
      ))}

      {/* Sun Visors & Roof Interior Dome Light */}
      {[-0.38, 0.38].map((vx, idx) => (
        <mesh key={idx} position={[vx, roofY - 0.08, 0.38]} rotation={[0.35, 0, 0]}>
          <boxGeometry args={[0.34, 0.11, 0.02]} />
          <meshStandardMaterial color="#272b35" roughness={0.85} />
        </mesh>
      ))}
      <mesh position={[0, roofY - 0.04, 0.22]}>
        <boxGeometry args={[0.14, 0.025, 0.08]} />
        <meshStandardMaterial color="#fef3c7" emissive="#fde68a" emissiveIntensity={0.4} />
      </mesh>

      {/* SUV Rear Bench Seating (Fortuner has 2nd/3rd row visible through side glass) */}
      {isSuv && (
        <group position={[0, seatBaseY + 0.04, -1.05]}>
          <mesh>
            <boxGeometry args={[1.42, 0.16, 0.5]} />
            <meshStandardMaterial color="#1e2229" roughness={0.68} />
          </mesh>
          <mesh position={[0, 0.34, -0.22]} rotation={[-0.14, 0, 0]}>
            <boxGeometry args={[1.4, 0.56, 0.14]} />
            <meshStandardMaterial color="#1e2229" roughness={0.68} />
          </mesh>
        </group>
      )}
    </group>
  );
}
