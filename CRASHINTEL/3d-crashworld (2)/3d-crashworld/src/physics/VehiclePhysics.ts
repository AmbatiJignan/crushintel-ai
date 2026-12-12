import {
  getCityBuildings,
  type BuildingPlacement,
} from '../city/BuildingLayoutData';
import type { WeatherPresetId } from '../city/CityConfig';
import {
  getNearestSafeRoadPose,
  PLAYABLE_CITY_RADIUS,
} from '../city/RoadNetworkData';
import {
  getDrivableSurfaceInfo,
  getRoadBoundaryContainment,
  type DrivableSurfaceType,
} from '../city/SurfaceGrip';
import {
  DEFAULT_STEERING_SETTINGS,
  type SteeringSettings,
} from '../city/SteeringSettings';
import { VEHICLE_CATALOG, type VehicleId } from '../vehicles/VehicleCatalog';

export interface VehicleControlInput {
  throttle: number; // 0..1
  brake: number; // 0..1
  steer: number; // -1 (right) .. +1 (left)
  handbrake: boolean;
  boost: boolean;
}

export interface VehiclePhysicsState {
  vehicleId: VehicleId;
  x: number;
  y: number;
  z: number;
  yaw: number;
  vx: number;
  vz: number;
  yawRate: number;
  steerAngle: number;
  wheelSpinAngle: number;
  pitchRad: number;
  rollRad: number;
  speedMs: number;
  speedKmh: number;
  rpm: number;
  gear: string;
  lateralSlip: number;
  isBraking: boolean;
  isReversing: boolean;
  surfaceType: DrivableSurfaceType;
  gripMultiplier: number;
  damageHealth: number; // 100..0
  damageLevel: 0 | 1 | 2 | 3;
  lastImpactSeverity: number; // 0..1 transient per step
}

export function createInitialVehicleState(
  vehicleId: VehicleId,
  position: [number, number, number],
  yaw: number
): VehiclePhysicsState {
  const surf = getDrivableSurfaceInfo(
    position[0],
    position[2],
    position[1],
    'clear'
  );
  return {
    vehicleId,
    x: position[0],
    y: surf.elevation,
    z: position[2],
    yaw,
    vx: 0,
    vz: 0,
    yawRate: 0,
    steerAngle: 0,
    wheelSpinAngle: 0,
    pitchRad: 0,
    rollRad: 0,
    speedMs: 0,
    speedKmh: 0,
    rpm: 850,
    gear: 'N',
    lateralSlip: 0,
    isBraking: false,
    isReversing: false,
    surfaceType: surf.surfaceType,
    gripMultiplier: surf.gripMultiplier,
    damageHealth: 100,
    damageLevel: 0,
    lastImpactSeverity: 0,
  };
}

let cachedBuildings: BuildingPlacement[] | null = null;

function resolveVehicleCollisions(
  state: VehiclePhysicsState,
  halfW: number,
  halfL: number
): number {
  if (!cachedBuildings) cachedBuildings = getCityBuildings();
  let maxImpact = 0;

  // 1. Building OBB Collisions
  const carRadius = Math.max(halfW, halfL) * 0.88;
  for (let i = 0; i < cachedBuildings.length; i++) {
    const b = cachedBuildings[i];
    const bHalfW = b.width * 0.5 + carRadius;
    const bHalfD = b.depth * 0.5 + carRadius;

    const dx = state.x - b.x;
    const dz = state.z - b.z;
    if (Math.abs(dx) > bHalfW + bHalfD || Math.abs(dz) > bHalfW + bHalfD) {
      continue;
    }

    const cos = Math.cos(-b.rotY);
    const sin = Math.sin(-b.rotY);
    const lx = dx * cos - dz * sin;
    const lz = dx * sin + dz * cos;

    if (Math.abs(lx) < bHalfW && Math.abs(lz) < bHalfD) {
      const penX = bHalfW - Math.abs(lx);
      const penZ = bHalfD - Math.abs(lz);

      let nxLocal = 0;
      let nzLocal = 0;
      let pushLx = lx;
      let pushLz = lz;
      if (penX < penZ) {
        nxLocal = lx >= 0 ? 1 : -1;
        pushLx = nxLocal * bHalfW;
      } else {
        nzLocal = lz >= 0 ? 1 : -1;
        pushLz = nzLocal * bHalfD;
      }

      const wCos = Math.cos(b.rotY);
      const wSin = Math.sin(b.rotY);
      state.x = b.x + pushLx * wCos - pushLz * wSin;
      state.z = b.z + pushLx * wSin + pushLz * wCos;

      const nx = nxLocal * wCos - nzLocal * wSin;
      const nz = nxLocal * wSin + nzLocal * wCos;

      const vn = state.vx * nx + state.vz * nz;
      if (vn < 0) {
        const impact = Math.min(1, Math.abs(vn) / 22);
        if (impact > maxImpact) maxImpact = impact;
        state.vx -= 1.32 * vn * nx;
        state.vz -= 1.32 * vn * nz;
        state.vx *= 0.8;
        state.vz *= 0.8;
      }
    }
  }

  // 2. Outer City Perimeter Boundary Wall Collision
  const r = Math.hypot(state.x, state.z);
  const maxR = PLAYABLE_CITY_RADIUS - 2.5;
  if (r > maxR) {
    const nx = -state.x / r;
    const nz = -state.z / r;
    state.x = (state.x / r) * maxR;
    state.z = (state.z / r) * maxR;
    const vn = state.vx * nx + state.vz * nz;
    if (vn < 0) {
      const impact = Math.min(1, Math.abs(vn) / 24);
      if (impact > maxImpact) maxImpact = impact;
      state.vx -= 1.3 * vn * nx;
      state.vz -= 1.3 * vn * nz;
    }
  }

  return maxImpact;
}

export function stepVehiclePhysics(
  state: VehiclePhysicsState,
  input: VehicleControlInput,
  weather: WeatherPresetId,
  dt: number,
  settings: SteeringSettings = DEFAULT_STEERING_SETTINGS
): void {
  const spec = VEHICLE_CATALOG[state.vehicleId];
  const centerSurf = getDrivableSurfaceInfo(state.x, state.z, state.y, weather);
  state.surfaceType = centerSurf.surfaceType;
  state.gripMultiplier = centerSurf.gripMultiplier;

  const fwdX = Math.sin(state.yaw);
  const fwdZ = Math.cos(state.yaw);
  const rightX = Math.cos(state.yaw);
  const rightZ = -Math.sin(state.yaw);

  // Decompose world velocity into vehicle forward & lateral speeds
  let vLong = state.vx * fwdX + state.vz * fwdZ;
  let vLat = state.vx * rightX + state.vz * rightZ;

  const absSpeed = Math.abs(vLong);
  const speedRatio = Math.min(1, (absSpeed * 3.6) / spec.maxSpeedKmh);

  // Speed-sensitive steering limit + user Steering Settings
  const maxSteerBase = spec.maxSteerRad * settings.maxSteeringPercent;
  const maxSteerAtSpeed = settings.speedSensitiveSteering
    ? maxSteerBase * (1 - spec.steerSpeedSensitivity * speedRatio)
    : maxSteerBase;
  const rawSteer = settings.invertSteering ? -input.steer : input.steer;
  const shapedSteer =
    Math.abs(rawSteer) < settings.steeringDeadZone
      ? 0
      : Math.max(-1, Math.min(1, rawSteer * settings.steeringSensitivity));
  const targetSteer = shapedSteer * maxSteerAtSpeed;
  const steerRate =
    Math.abs(shapedSteer) > 0.05
      ? 4.8 * settings.steeringResponseSpeed
      : 6.5 * settings.steeringReturnSpeed;
  state.steerAngle +=
    (targetSteer - state.steerAngle) * Math.min(1, steerRate * dt);

  // Longitudinal drive / brake / reverse forces
  const grip = centerSurf.gripMultiplier;
  let driveForce = 0;
  let braking = false;
  let reversing = false;

  if (input.throttle > 0.02) {
    const boostMult = input.boost ? 1.28 : 1.0;
    const speedFalloff = Math.max(0.18, 1 - speedRatio * 0.72);
    driveForce +=
      input.throttle * spec.maxEngineForce * boostMult * speedFalloff * Math.min(1.1, grip);
  }

  if (input.brake > 0.02) {
    if (vLong > 0.8) {
      // Forward braking
      driveForce -= input.brake * spec.maxBrakeForce * grip;
      braking = true;
    } else {
      // Reverse gear engagement
      reversing = true;
      if (vLong > -13) {
        driveForce -= input.brake * spec.maxEngineForce * 0.58 * grip;
      }
    }
  }

  if (input.handbrake) {
    braking = true;
    if (absSpeed > 0.4) {
      driveForce -= Math.sign(vLong) * spec.maxBrakeForce * 0.55 * grip;
    } else {
      vLong = 0;
    }
  }

  // Aero drag + surface rolling resistance + downhill/uphill gravity component
  const aeroDrag = 0.44 * vLong * Math.abs(vLong);
  const rollDrag =
    absSpeed > 0.1
      ? Math.sign(vLong) * centerSurf.rollingResistance * spec.massKg * 9.81
      : 0;
  const slopeGravity = -Math.sin(state.pitchRad) * spec.massKg * 9.81 * 0.55;

  const netLongForce = driveForce - aeroDrag - rollDrag + slopeGravity;
  const accelLong = netLongForce / spec.massKg;
  vLong += accelLong * dt;

  // Enforce max speed & clean deadband stop at idle
  const maxForwardMs = (spec.maxSpeedKmh * (input.boost ? 1.08 : 1.0)) / 3.6;
  if (vLong > maxForwardMs) vLong = maxForwardMs;
  if (vLong < -14) vLong = -14;
  if (
    Math.abs(vLong) < 0.08 &&
    input.throttle < 0.02 &&
    input.brake < 0.02
  ) {
    vLong = 0;
  }

  // Bicycle steering + lateral tire friction (supports controlled handbrake drift)
  const effectiveGrip =
    spec.lateralGrip * grip * (input.handbrake ? 0.36 : 1.0);
  const targetYawRate =
    absSpeed > 0.25
      ? (vLong / spec.wheelbase) * Math.tan(state.steerAngle)
      : 0;

  // Understeer reduction when pushing hard at high speed on wet/loose surfaces
  const understeerFactor = Math.min(
    1,
    effectiveGrip / Math.max(0.65, speedRatio * 1.1)
  );
  const handbrakeOversteer =
    input.handbrake && absSpeed > 5 ? input.steer * 0.85 : 0;
  state.yawRate +=
    (targetYawRate * understeerFactor + handbrakeOversteer - state.yawRate) *
    Math.min(1, 10 * dt);
  state.yaw += state.yawRate * dt;

  // Lateral slip damping
  const latDamping = Math.exp(-effectiveGrip * 5.8 * dt);
  vLat *= latDamping;
  state.lateralSlip =
    Math.abs(vLat) + (input.handbrake && absSpeed > 4 ? 2.5 : 0);

  // Reconstruct world velocity and advance position
  const newFwdX = Math.sin(state.yaw);
  const newFwdZ = Math.cos(state.yaw);
  const newRightX = Math.cos(state.yaw);
  const newRightZ = -Math.sin(state.yaw);

  state.vx = newFwdX * vLong + newRightX * vLat;
  state.vz = newFwdZ * vLong + newRightZ * vLat;
  state.x += state.vx * dt;
  state.z += state.vz * dt;

  // Resolve building & boundary collisions
  let impact = resolveVehicleCollisions(
    state,
    spec.width * 0.5,
    spec.length * 0.5
  );

  // Road-only driving containment (prevents driving into lakes, hills, forests, or grass)
  if (settings.roadOnlyContainment) {
    const boundary = getRoadBoundaryContainment(state.x, state.z, state.y);
    if (!boundary.isOnValidSurface) {
      const nx = boundary.inwardNormalX;
      const nz = boundary.inwardNormalZ;
      const vn = state.vx * nx + state.vz * nz;
      // Gentle shoulder resistance as car touches road shoulder
      if (vn < 0) {
        state.vx += nx * Math.min(18, boundary.offRoadDistance * 12) * dt;
        state.vz += nz * Math.min(18, boundary.offRoadDistance * 12) * dt;
      }
      // Hard curb/guardrail barrier at 2.4m past pavement edge (never teleports)
      if (boundary.offRoadDistance > 2.4) {
        const push = boundary.offRoadDistance - 2.4;
        state.x += nx * push;
        state.z += nz * push;
        if (vn < 0) {
          impact = Math.max(impact, Math.min(0.6, Math.abs(vn) / 28));
          state.vx -= 1.15 * vn * nx;
          state.vz -= 1.15 * vn * nz;
          state.vx *= 0.88;
          state.vz *= 0.88;
        }
      }
    }
  }

  state.lastImpactSeverity = impact;
  if (impact > 0.14) {
    state.damageHealth = Math.max(0, state.damageHealth - impact * 22);
    state.damageLevel =
      state.damageHealth > 80
        ? 0
        : state.damageHealth > 52
          ? 1
          : state.damageHealth > 25
            ? 2
            : 3;
  }

  // 4-wheel surface contact sampling for true terrain/flyover/bridge pitch & roll
  const wbHalf = spec.wheelbase * 0.5;
  const trHalf = spec.trackWidth * 0.5;
  const yFL = getDrivableSurfaceInfo(
    state.x + newFwdX * wbHalf + newRightX * trHalf,
    state.z + newFwdZ * wbHalf + newRightZ * trHalf,
    state.y,
    weather
  ).elevation;
  const yFR = getDrivableSurfaceInfo(
    state.x + newFwdX * wbHalf - newRightX * trHalf,
    state.z + newFwdZ * wbHalf - newRightZ * trHalf,
    state.y,
    weather
  ).elevation;
  const yRL = getDrivableSurfaceInfo(
    state.x - newFwdX * wbHalf + newRightX * trHalf,
    state.z - newFwdZ * wbHalf + newRightZ * trHalf,
    state.y,
    weather
  ).elevation;
  const yRR = getDrivableSurfaceInfo(
    state.x - newFwdX * wbHalf - newRightX * trHalf,
    state.z - newFwdZ * wbHalf - newRightZ * trHalf,
    state.y,
    weather
  ).elevation;

  const avgY = (yFL + yFR + yRL + yRR) * 0.25;
  state.y += (avgY - state.y) * Math.min(1, 22 * dt);

  // Road slope pitch + dynamic accel squat / brake dive
  const roadPitch = Math.atan2((yFL + yFR) * 0.5 - (yRL + yRR) * 0.5, spec.wheelbase);
  const dynamicPitch = THREE_CLAMP(-accelLong * 0.0045, -0.045, 0.045);
  state.pitchRad +=
    (-roadPitch + dynamicPitch - state.pitchRad) * Math.min(1, 14 * dt);

  // Road camber roll + cornering weight-transfer roll
  const roadRoll = Math.atan2((yFL + yRL) * 0.5 - (yFR + yRR) * 0.5, spec.trackWidth);
  const lateralAccel = vLong * state.yawRate;
  const cornerRoll = THREE_CLAMP(
    (lateralAccel / (spec.rollStiffness * 28)),
    -0.08,
    0.08
  );
  state.rollRad +=
    (roadRoll + cornerRoll - state.rollRad) * Math.min(1, 12 * dt);

  // Wheel rotation & telemetry
  state.wheelSpinAngle =
    (state.wheelSpinAngle + (vLong / spec.wheelRadius) * dt) % (Math.PI * 2);
  state.speedMs = Math.hypot(state.vx, state.vz);
  state.speedKmh = Math.round(state.speedMs * 3.6);
  state.isBraking = braking;
  state.isReversing = reversing || vLong < -0.3;

  // Automatic 6-speed transmission + RPM simulation
  if (state.isReversing) {
    state.gear = 'R';
    state.rpm = Math.min(6200, 1100 + state.speedKmh * 110);
  } else if (state.speedKmh < 2 && input.throttle < 0.05) {
    state.gear = 'N';
    state.rpm = 850;
  } else {
    const thresholds = [0, 32, 62, 98, 138, 185];
    let gearNum = 1;
    for (let g = 1; g < thresholds.length; g++) {
      if (state.speedKmh >= thresholds[g]) gearNum = g + 1;
    }
    state.gear = String(gearNum);
    const low = thresholds[gearNum - 1];
    const high = thresholds[gearNum] ?? spec.maxSpeedKmh;
    const gearFrac = Math.max(
      0,
      Math.min(1, (state.speedKmh - low) / Math.max(15, high - low))
    );
    state.rpm = Math.round(
      1400 + gearFrac * 4600 + (input.throttle > 0.2 ? 650 : 0)
    );
  }
}

export function recoverVehicleToNearestRoad(
  state: VehiclePhysicsState
): string {
  const safe = getNearestSafeRoadPose(state.x, state.z);
  state.x = safe.x;
  state.y = safe.y;
  state.z = safe.z;
  state.yaw = safe.yaw;
  state.vx = 0;
  state.vz = 0;
  state.yawRate = 0;
  state.pitchRad = 0;
  state.rollRad = 0;
  state.steerAngle = 0;
  return safe.roadName;
}

function THREE_CLAMP(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}
