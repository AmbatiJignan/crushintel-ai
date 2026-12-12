export type VehicleId = 'toyota_fortuner' | 'mercedes_gls_580';

export interface VehicleSpec {
  id: VehicleId;
  name: string;
  shortName: string;
  category: string;
  tagline: string;
  colorName: string;
  length: number;
  width: number;
  height: number;
  wheelbase: number;
  trackWidth: number;
  wheelRadius: number;
  wheelWidth: number;
  rideHeight: number;
  massKg: number;
  maxEngineForce: number;
  maxBrakeForce: number;
  maxSpeedKmh: number;
  maxSteerRad: number;
  steerSpeedSensitivity: number;
  lateralGrip: number;
  suspensionStiffness: number;
  rollStiffness: number;
  cockpitEyeOffset: [number, number, number];
  hoodCamOffset: [number, number, number];
  chaseDistance: number;
  chaseHeight: number;
  /** Optional external GLB URL if user drops a licensed asset into public/assets/models/vehicles/ */
  optionalGlbPath?: string;
}

export const VEHICLE_CATALOG: Record<VehicleId, VehicleSpec> = {
  toyota_fortuner: {
    id: 'toyota_fortuner',
    name: 'Toyota Fortuner Legender 4x4',
    shortName: 'Fortuner Legender',
    category: 'Full-Size Indian SUV',
    tagline: 'Platinum White Pearl • Dual-Tone Black Roof • High Clearance',
    colorName: 'Platinum White Pearl / Attitude Black',
    length: 4.782,
    width: 1.856,
    height: 1.814,
    wheelbase: 2.745,
    trackWidth: 1.57,
    wheelRadius: 0.388,
    wheelWidth: 0.265,
    rideHeight: 0.25,
    massKg: 2180,
    maxEngineForce: 13800,
    maxBrakeForce: 22000,
    maxSpeedKmh: 185,
    maxSteerRad: 0.54,
    steerSpeedSensitivity: 0.48,
    lateralGrip: 1.0,
    suspensionStiffness: 32,
    rollStiffness: 0.55,
    // RHD Indian driver seat aligned to uploaded Fortuner GLB Seat_Driver_R & Steering_Wheel
    cockpitEyeOffset: [-0.38, 1.29, -0.06],
    hoodCamOffset: [0, 1.3, 1.36],
    chaseDistance: 6.9,
    chaseHeight: 2.55,
    optionalGlbPath:
      '/assets/models/vehicles/fortuner/fortuner/fortuner-legender/models/fortuner_legender.glb',
  },
  mercedes_gls_580: {
    id: 'mercedes_gls_580',
    name: 'Mercedes-Benz GLS 580 4MATIC',
    shortName: 'Mercedes GLS 580',
    category: 'Luxury Full-Size SUV',
    tagline: 'Polar White • V8 BiTurbo 4MATIC • Multi-Spoke AMG Alloys',
    colorName: 'Polar White',
    length: 5.212,
    width: 1.997,
    height: 1.823,
    wheelbase: 3.128,
    trackWidth: 1.69,
    wheelRadius: 0.387,
    wheelWidth: 0.275,
    rideHeight: 0.24,
    massKg: 2555,
    maxEngineForce: 19600,
    maxBrakeForce: 28000,
    maxSpeedKmh: 250,
    maxSteerRad: 0.56,
    steerSpeedSensitivity: 0.32,
    lateralGrip: 1.15,
    suspensionStiffness: 42,
    rollStiffness: 0.72,
    // LHD driver cabin coordinates matching uploaded Mercedes+Benz+GLS+580.blend
    cockpitEyeOffset: [0.41, 1.38, -0.04],
    hoodCamOffset: [0, 1.34, 1.5],
    chaseDistance: 7.2,
    chaseHeight: 2.6,
    optionalGlbPath: '/assets/models/vehicles/mercedes/mercedes_gls_580.glb',
  },
};

export interface SpawnPointOption {
  id: string;
  label: string;
  position: [number, number, number];
  yaw: number;
}

export const DRIVING_SPAWN_POINTS: SpawnPointOption[] = [
  {
    id: 'mg_boulevard',
    label: 'MG Commercial Boulevard',
    position: [-238, 0.35, 178],
    yaw: Math.atan2(108, -82),
  },
  {
    id: 'roundabout',
    label: 'Central 5-Way Roundabout',
    position: [-36, 0.35, -52],
    yaw: Math.atan2(-90, -135),
  },
  {
    id: 'nh65_highway',
    label: 'NH-65 Expressway',
    position: [-390, 0.4, 185],
    yaw: Math.atan2(260, -110),
  },
  {
    id: 'lakefront_sh14',
    label: 'SH-14 Lakefront Promenade',
    position: [635, 0.65, -20],
    yaw: Math.atan2(110, -130),
  },
  {
    id: 'racing_grid',
    label: 'CRASHINTEL GP Start Grid',
    position: [580, 0.72, 620],
    yaw: Math.atan2(240, -80),
  },
];
