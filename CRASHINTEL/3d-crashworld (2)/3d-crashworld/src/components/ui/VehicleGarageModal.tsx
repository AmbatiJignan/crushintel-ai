import { Suspense, useRef, useState } from 'react';
import { Environment, Lightformer, OrbitControls } from '@react-three/drei';
import { Canvas, useFrame } from '@react-three/fiber';
import { Car, Check, Flag, Gauge, MapPin, Play, Shield, X } from 'lucide-react';
import * as THREE from 'three';
import {
  DRIVING_SPAWN_POINTS,
  VEHICLE_CATALOG,
  type VehicleId,
} from '../../vehicles/VehicleCatalog';
import { VehicleModelLoader } from '../vehicles/VehicleModelLoader';

interface VehicleGarageModalProps {
  initialVehicle: VehicleId;
  initialMode: 'free_drive' | 'racing';
  onStartDriving: (
    vehicleId: VehicleId,
    mode: 'free_drive' | 'racing',
    spawnId: string
  ) => void;
  onClose: () => void;
}

function ShowroomTurntable({ vehicleId }: { vehicleId: VehicleId }) {
  const spinGroupRef = useRef<THREE.Group | null>(null);
  const chassisRef = useRef<THREE.Group | null>(null);
  const flRef = useRef<THREE.Group | null>(null);
  const frRef = useRef<THREE.Group | null>(null);
  const wheelsRef = useRef<(THREE.Group | null)[]>([]);
  const steerWheelRef = useRef<THREE.Group | null>(null);

  useFrame((_, rawDelta) => {
    if (spinGroupRef.current) {
      spinGroupRef.current.rotation.y += Math.min(rawDelta, 0.05) * 0.25;
    }
  });

  return (
    <>
      <color attach="background" args={['#0d1526']} />
      <ambientLight intensity={0.65} />
      <directionalLight position={[6, 9, 7]} intensity={2.4} castShadow />
      <directionalLight position={[-6, 4, -5]} intensity={1.1} color="#93c5fd" />
      <Environment resolution={128} frames={1}>
        <Lightformer
          form="rect"
          intensity={2.2}
          color="#ffffff"
          scale={[12, 6, 1]}
          position={[0, 7, 2]}
          rotation={[Math.PI / 2, 0, 0]}
        />
        <Lightformer
          form="rect"
          intensity={1.4}
          color="#bae6fd"
          scale={[10, 4, 1]}
          position={[5, 3, 5]}
        />
      </Environment>

      {/* Neutral Showroom Inspection Plinth */}
      <mesh position={[0, -0.04, 0]} receiveShadow>
        <cylinderGeometry args={[4.4, 4.6, 0.08, 48]} />
        <meshStandardMaterial color="#1e293b" roughness={0.45} metalness={0.35} />
      </mesh>
      <mesh position={[0, 0.005, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <ringGeometry args={[4.1, 4.3, 48]} />
        <meshBasicMaterial color="#3b82f6" />
      </mesh>

      <group ref={spinGroupRef} rotation={[0, 0.68, 0]}>
        <VehicleModelLoader
          vehicleId={vehicleId}
          chassisTiltRef={chassisRef}
          flSteerRef={flRef}
          frSteerRef={frRef}
          wheelSpinRefs={wheelsRef}
          steeringWheelRef={steerWheelRef}
          headlightsOn
          highBeam={false}
          isBraking={false}
          isReversing={false}
          leftSignalActive={false}
          rightSignalActive={false}
          damageLevel={0}
          isNight={false}
        />
      </group>

      <OrbitControls
        enablePan={false}
        minDistance={3.6}
        maxDistance={10}
        maxPolarAngle={Math.PI * 0.48}
      />
    </>
  );
}

export function VehicleGarageModal({
  initialVehicle,
  initialMode,
  onStartDriving,
  onClose,
}: VehicleGarageModalProps) {
  const [selectedVehicle, setSelectedVehicle] =
    useState<VehicleId>(initialVehicle);
  const [driveMode, setDriveMode] = useState<'free_drive' | 'racing'>(
    initialMode
  );
  const [spawnId, setSpawnId] = useState<string>(
    initialMode === 'racing' ? 'racing_grid' : 'mg_boulevard'
  );

  const spec = VEHICLE_CATALOG[selectedVehicle];

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="CRASHINTEL AI Vehicle Selection Garage"
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 99999999,
        background: 'rgba(6, 10, 20, 0.88)',
        backdropFilter: 'blur(14px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '20px',
      }}
    >
      <div
        style={{
          width: 'min(1080px, 100%)',
          maxHeight: '92vh',
          overflowY: 'auto',
          background: '#0f172a',
          border: '1px solid rgba(148, 163, 184, 0.28)',
          borderRadius: '20px',
          boxShadow: '0 24px 64px rgba(0,0,0,0.65)',
          display: 'grid',
          gridTemplateColumns: 'minmax(320px, 1.15fr) minmax(300px, 0.85fr)',
        }}
      >
        {/* Left: Live 360° 3D Vehicle Inspection Viewport */}
        <div
          style={{
            position: 'relative',
            minHeight: '420px',
            background: '#0d1526',
            borderRight: '1px solid rgba(148, 163, 184, 0.18)',
          }}
        >
          <Canvas
            shadows
            camera={{ position: [4.6, 2.1, 4.9], fov: 40 }}
            gl={{ antialias: true, toneMapping: THREE.ACESFilmicToneMapping }}
          >
            <Suspense fallback={null}>
              <ShowroomTurntable vehicleId={selectedVehicle} />
            </Suspense>
          </Canvas>
          <div
            style={{
              position: 'absolute',
              top: '14px',
              left: '14px',
              background: 'rgba(11, 18, 33, 0.82)',
              border: '1px solid rgba(148, 163, 184, 0.3)',
              borderRadius: '999px',
              padding: '5px 12px',
              fontSize: '11px',
              color: '#cbd5e1',
            }}
          >
            Drag to inspect 360° • Scroll to zoom
          </div>
          <div
            style={{
              position: 'absolute',
              bottom: '14px',
              left: '14px',
              right: '14px',
              background: 'rgba(11, 18, 33, 0.85)',
              border: '1px solid rgba(148, 163, 184, 0.24)',
              borderRadius: '12px',
              padding: '10px 14px',
            }}
          >
            <div style={{ fontWeight: 700, fontSize: '15px' }}>{spec.name}</div>
            <div style={{ fontSize: '12px', color: '#94a3b8', marginTop: '2px' }}>
              {spec.tagline}
            </div>
          </div>
        </div>

        {/* Right: Vehicle Selector, Specs, Spawn Location & Mode */}
        <div
          style={{
            padding: '22px',
            display: 'flex',
            flexDirection: 'column',
            gap: '16px',
          }}
        >
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
              <Shield size={20} color="#38bdf8" aria-hidden="true" />
              <span style={{ fontWeight: 800, fontSize: '16px' }}>
                VEHICLE GARAGE
              </span>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Vehicle Garage"
              style={{
                background: 'rgba(30, 41, 59, 0.8)',
                border: '1px solid rgba(148, 163, 184, 0.3)',
                borderRadius: '8px',
                padding: '6px',
                display: 'inline-flex',
              }}
            >
              <X size={16} aria-hidden="true" />
            </button>
          </div>

          {/* Vehicle Cards */}
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
            {(['toyota_fortuner', 'mercedes_gls_580'] as VehicleId[]).map((id) => {
              const item = VEHICLE_CATALOG[id];
              const active = selectedVehicle === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setSelectedVehicle(id)}
                  style={{
                    textAlign: 'left',
                    padding: '12px',
                    borderRadius: '12px',
                    background: active
                      ? 'rgba(37, 99, 235, 0.24)'
                      : 'rgba(30, 41, 59, 0.6)',
                    border: `1.5px solid ${
                      active ? '#60a5fa' : 'rgba(148, 163, 184, 0.25)'
                    }`,
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      fontWeight: 700,
                      fontSize: '13px',
                    }}
                  >
                    <span>{item.shortName}</span>
                    {active && <Check size={14} color="#60a5fa" />}
                  </div>
                  <div
                    style={{
                      fontSize: '11px',
                      color: '#94a3b8',
                      marginTop: '4px',
                    }}
                  >
                    {item.category}
                  </div>
                </button>
              );
            })}
          </div>

          {/* Real-World Technical Spec Bars */}
          <div
            style={{
              background: 'rgba(15, 23, 42, 0.9)',
              border: '1px solid rgba(148, 163, 184, 0.2)',
              borderRadius: '12px',
              padding: '12px',
              display: 'grid',
              gridTemplateColumns: '1fr 1fr',
              gap: '8px 14px',
              fontSize: '12px',
            }}
          >
            <div>
              <span style={{ color: '#94a3b8' }}>Top Speed:</span>{' '}
              <strong>{spec.maxSpeedKmh} km/h</strong>
            </div>
            <div>
              <span style={{ color: '#94a3b8' }}>Curb Mass:</span>{' '}
              <strong>{spec.massKg} kg</strong>
            </div>
            <div>
              <span style={{ color: '#94a3b8' }}>Wheelbase:</span>{' '}
              <strong>{spec.wheelbase} m</strong>
            </div>
            <div>
              <span style={{ color: '#94a3b8' }}>Clearance:</span>{' '}
              <strong>{Math.round(spec.rideHeight * 1000)} mm</strong>
            </div>
          </div>

          {/* Driving Mode Toggle */}
          <div>
            <div
              style={{
                fontSize: '12px',
                fontWeight: 600,
                color: '#cbd5e1',
                marginBottom: '6px',
              }}
            >
              Experience Mode
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
              <button
                type="button"
                onClick={() => {
                  setDriveMode('free_drive');
                  if (spawnId === 'racing_grid') setSpawnId('mg_boulevard');
                }}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '6px',
                  padding: '9px',
                  borderRadius: '10px',
                  background:
                    driveMode === 'free_drive'
                      ? '#2563eb'
                      : 'rgba(30, 41, 59, 0.7)',
                  border: '1px solid rgba(148, 163, 184, 0.28)',
                  fontSize: '12px',
                  fontWeight: 600,
                }}
              >
                <Car size={14} aria-hidden="true" />
                <span>Free Drive City</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setDriveMode('racing');
                  setSpawnId('racing_grid');
                }}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '6px',
                  padding: '9px',
                  borderRadius: '10px',
                  background:
                    driveMode === 'racing'
                      ? '#2563eb'
                      : 'rgba(30, 41, 59, 0.7)',
                  border: '1px solid rgba(148, 163, 184, 0.28)',
                  fontSize: '12px',
                  fontWeight: 600,
                }}
              >
                <Flag size={14} aria-hidden="true" />
                <span>CRASHINTEL GP Race</span>
              </button>
            </div>
          </div>

          {/* Starting Location */}
          <label style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
            <span
              style={{
                fontSize: '12px',
                fontWeight: 600,
                color: '#cbd5e1',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
              }}
            >
              <MapPin size={13} aria-hidden="true" />
              Starting Location
            </span>
            <select
              value={spawnId}
              onChange={(e) => setSpawnId(e.target.value)}
              disabled={driveMode === 'racing'}
              style={{
                background: 'rgba(30, 41, 59, 0.85)',
                color: '#f8fafc',
                border: '1px solid rgba(148, 163, 184, 0.3)',
                borderRadius: '10px',
                padding: '9px 12px',
                fontSize: '13px',
              }}
            >
              {DRIVING_SPAWN_POINTS.map((sp) => (
                <option key={sp.id} value={sp.id}>
                  {sp.label}
                </option>
              ))}
            </select>
          </label>

          {/* Controls Quick Reference */}
          <div
            style={{
              fontSize: '11px',
              color: '#94a3b8',
              lineHeight: 1.5,
              background: 'rgba(30, 41, 59, 0.45)',
              padding: '8px 10px',
              borderRadius: '8px',
            }}
          >
            <strong>Controls:</strong> W/S or ↑/↓ Drive & Reverse • A/D or ←/→ Steer •
            Space Handbrake • Shift Boost • C Camera • L Lights • Z/X/H Signals • R Reset
          </div>

          <button
            type="button"
            onClick={() => onStartDriving(selectedVehicle, driveMode, spawnId)}
            style={{
              marginTop: 'auto',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '8px',
              background: 'linear-gradient(135deg, #2563eb 0%, #0ea5e9 100%)',
              border: '1px solid #93c5fd',
              borderRadius: '12px',
              padding: '12px 18px',
              fontWeight: 700,
              fontSize: '14px',
            }}
          >
            <Play size={16} aria-hidden="true" />
            <span>
              Start {driveMode === 'racing' ? 'GP Race' : 'Free Drive'} in{' '}
              {spec.shortName}
            </span>
            <Gauge size={16} aria-hidden="true" />
          </button>
        </div>
      </div>
    </div>
  );
}
