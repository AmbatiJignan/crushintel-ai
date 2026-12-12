export interface SteeringSettings {
  steeringSensitivity: number; // 0.4 .. 2.0
  steeringResponseSpeed: number; // 0.5 .. 2.0
  steeringReturnSpeed: number; // 0.5 .. 2.0
  steeringDeadZone: number; // 0.0 .. 0.3
  maxSteeringPercent: number; // 0.6 .. 1.0
  steeringAssist: boolean;
  speedSensitiveSteering: boolean;
  cameraSensitivity: number; // 0.5 .. 2.0
  cameraSmoothing: number; // 0.5 .. 2.0
  invertSteering: boolean;
  roadOnlyContainment: boolean;
}

export const DEFAULT_STEERING_SETTINGS: SteeringSettings = {
  steeringSensitivity: 1.0,
  steeringResponseSpeed: 1.0,
  steeringReturnSpeed: 1.0,
  steeringDeadZone: 0.12,
  maxSteeringPercent: 1.0,
  steeringAssist: true,
  speedSensitiveSteering: true,
  cameraSensitivity: 1.0,
  cameraSmoothing: 1.0,
  invertSteering: false,
  roadOnlyContainment: true,
};

const STORAGE_KEY = 'crashintel_steering_settings_v1';

export function loadSteeringSettings(): SteeringSettings {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_STEERING_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<SteeringSettings>;
    return { ...DEFAULT_STEERING_SETTINGS, ...parsed };
  } catch {
    return { ...DEFAULT_STEERING_SETTINGS };
  }
}

export function saveSteeringSettings(settings: SteeringSettings): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage quota / privacy mode failures
  }
}
