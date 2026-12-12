import { useRef } from 'react';
import type * as THREE from 'three';
import type { WeatherPresetId } from '../../city/CityConfig';
import { getDrivableSurfaceInfo } from '../../city/SurfaceGrip';
import type { VehicleId } from '../../vehicles/VehicleCatalog';
import { VehicleModelLoader } from './VehicleModelLoader';

interface ScenarioParkedVehicleProps {
  vehicleId: VehicleId;
  position: [number, number, number];
  yaw: number;
  weatherPreset: WeatherPresetId;
  isNight: boolean;
}

/**
 * Renders a static grounded Toyota Fortuner or Mercedes GLS 580
 * at a scenario pose (for dual-vehicle inspection and reconstruction readiness).
 */
export function ScenarioParkedVehicle({
  vehicleId,
  position,
  yaw,
  weatherPreset,
  isNight,
}: ScenarioParkedVehicleProps) {
  const chassisTiltRef = useRef<THREE.Group | null>(null);
  const flSteerRef = useRef<THREE.Group | null>(null);
  const frSteerRef = useRef<THREE.Group | null>(null);
  const wheelSpinRefs = useRef<(THREE.Group | null)[]>([]);
  const steeringWheelRef = useRef<THREE.Group | null>(null);

  const surf = getDrivableSurfaceInfo(
    position[0],
    position[2],
    position[1],
    weatherPreset
  );

  return (
    <group
      name={`scenario-vehicle-${vehicleId}`}
      position={[position[0], surf.elevation, position[2]]}
      rotation={[0, yaw, 0]}
    >
      <VehicleModelLoader
        vehicleId={vehicleId}
        chassisTiltRef={chassisTiltRef}
        flSteerRef={flSteerRef}
        frSteerRef={frSteerRef}
        wheelSpinRefs={wheelSpinRefs}
        steeringWheelRef={steeringWheelRef}
        headlightsOn
        highBeam={false}
        isBraking={false}
        isReversing={false}
        leftSignalActive={false}
        rightSignalActive={false}
        damageLevel={0}
        isNight={isNight}
      />
    </group>
  );
}
