import type { VehicleId } from '../vehicles/VehicleCatalog';

export interface VehicleAxisConvention {
  model: VehicleId;
  forwardAxis: '+Z';
  upAxis: '+Y';
  leftAxis: '+X';
  rightAxis: '-X';
  groundAlignedAtY0: true;
}

export const VEHICLE_GLB_CONVENTIONS: Record<VehicleId, VehicleAxisConvention> = {
  toyota_fortuner: {
    model: 'toyota_fortuner',
    forwardAxis: '+Z',
    upAxis: '+Y',
    leftAxis: '+X',
    rightAxis: '-X',
    groundAlignedAtY0: true,
  },
  mercedes_gls_580: {
    model: 'mercedes_gls_580',
    forwardAxis: '+Z',
    upAxis: '+Y',
    leftAxis: '+X',
    rightAxis: '-X',
    groundAlignedAtY0: true,
  },
};

export interface VehicleWorldAxes {
  forward: [number, number, number];
  left: [number, number, number];
  right: [number, number, number];
}

/**
 * Given Three.js Y-rotation `yaw` (radians), return the vehicle's world-space unit
 * basis vectors matching verified GLB axes (+Z forward, +X vehicle left, -X vehicle right).
 */
export function getVehicleAxes(yaw: number): VehicleWorldAxes {
  const sinY = Math.sin(yaw) || 0;
  const cosY = Math.cos(yaw) || 0;
  const negSin = -sinY || 0;
  const negCos = -cosY || 0;
  return {
    forward: [sinY, 0, cosY],
    left: [cosY, 0, negSin],
    right: [negCos, 0, sinY],
  };
}

/**
 * Transform a vehicle-local point `[lx, ly, lz]` (+Z forward, +Y up, +X left) into world space.
 */
export function vehicleLocalToWorld(
  worldPos: [number, number, number],
  yaw: number,
  localOffset: [number, number, number],
): [number, number, number] {
  const [lx, ly, lz] = localOffset;
  const sinY = Math.sin(yaw);
  const cosY = Math.cos(yaw);
  return [
    worldPos[0] + lx * cosY + lz * sinY,
    worldPos[1] + ly,
    worldPos[2] - lx * sinY + lz * cosY,
  ];
}

/**
 * Compute an exterior camera offset `[dx, dy, dz]` facing the vehicle's actual
 * photographed damage zone so inspection cameras never point at the undamaged side.
 */
export function computeZoneCameraOffset(
  primaryZone: string | null | undefined,
  yaw: number,
  fallbackZone: string = 'front_bumper',
): [number, number, number] {
  const z = (primaryZone || fallbackZone).toLowerCase().trim();
  // Local offsets (+X = vehicle left, -X = vehicle right, +Z = vehicle front, -Z = vehicle rear)
  let localCam: [number, number, number];
  switch (z) {
    case 'right_door':
      localCam = [-5.2, 2.0, 1.3];
      break;
    case 'left_door':
      localCam = [5.2, 2.0, 1.3];
      break;
    case 'right_front':
      localCam = [-4.0, 2.0, 3.8];
      break;
    case 'left_front':
      localCam = [4.0, 2.0, 3.8];
      break;
    case 'front_bumper':
    case 'hood':
    case 'headlight':
      localCam = [2.4, 2.0, 4.9];
      break;
    case 'right_rear':
      localCam = [-4.0, 2.0, -3.8];
      break;
    case 'left_rear':
      localCam = [4.0, 2.0, -3.8];
      break;
    case 'rear_bumper':
    case 'taillight':
      localCam = [2.4, 2.1, -4.9];
      break;
    case 'roof':
    case 'windshield':
    case 'roof_or_windshield':
      localCam = [3.6, 3.8, 3.2];
      break;
    default:
      localCam = [4.2, 2.2, 3.2];
      break;
  }

  const worldPt = vehicleLocalToWorld([0, 0, 0], yaw, localCam);
  return worldPt;
}
