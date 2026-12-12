export type CameraModeId =
  | 'aerial'
  | 'top'
  | 'street'
  | 'side'
  | 'follow'
  | 'cinematic';

export interface CameraPreset {
  id: CameraModeId;
  label: string;
  badgeLabel: string;
  description: string;
  position: [number, number, number];
  target: [number, number, number];
  fov: number;
  minDistance: number;
  maxDistance: number;
  maxPolarAngle: number;
}

export const CAMERA_MODE_PRESETS: Record<CameraModeId, CameraPreset> = {
  aerial: {
    id: 'aerial',
    label: 'Aerial',
    badgeLabel: 'Aerial View',
    description:
      'High-altitude citywide orbit over roads, flyovers, districts, and lake.',
    position: [-460, 215, 490],
    target: [20, 12, -80],
    fov: 50,
    minDistance: 50,
    maxDistance: 1900,
    maxPolarAngle: Math.PI * 0.47,
  },
  top: {
    id: 'top',
    label: 'Top',
    badgeLabel: 'Top View',
    description:
      'Near-vertical overhead inspection of the 5-way roundabout and intersections.',
    position: [0, 480, 18],
    target: [0, 0, 0],
    fov: 46,
    minDistance: 70,
    maxDistance: 2100,
    maxPolarAngle: Math.PI * 0.16,
  },
  street: {
    id: 'street',
    label: 'Street',
    badgeLabel: 'Street Level View',
    description:
      'Pedestrian eye-level (~1.7m) along MG Commercial Boulevard with collision.',
    position: [-238, 1.95, 178],
    target: [-130, 5.2, 96],
    fov: 60,
    minDistance: 1.5,
    maxDistance: 120,
    maxPolarAngle: Math.PI * 0.56,
  },
  side: {
    id: 'side',
    label: 'Side',
    badgeLabel: 'Side View',
    description:
      'Panoramic lateral view across the river and bridge toward the skyline.',
    position: [590, 28, 130],
    target: [-45, 28, -145],
    fov: 45,
    minDistance: 35,
    maxDistance: 1500,
    maxPolarAngle: Math.PI * 0.49,
  },
  follow: {
    id: 'follow',
    label: 'Follow',
    badgeLabel: 'Follow View',
    description:
      'Smooth forward exploration along the National Highway & Flyover corridor.',
    position: [-390, 16, 195],
    target: [-60, 11, 45],
    fov: 54,
    minDistance: 8,
    maxDistance: 650,
    maxPolarAngle: Math.PI * 0.49,
  },
  cinematic: {
    id: 'cinematic',
    label: 'Cinematic',
    badgeLabel: 'Cinematic View',
    description:
      'Sweeping architectural camera tour framing flyovers, skyline, and lake.',
    position: [-370, 74, -310],
    target: [20, 30, -40],
    fov: 44,
    minDistance: 40,
    maxDistance: 1600,
    maxPolarAngle: Math.PI * 0.48,
  },
};

export const CAMERA_MODE_ORDER: CameraModeId[] = [
  'aerial',
  'top',
  'street',
  'side',
  'follow',
  'cinematic',
];
