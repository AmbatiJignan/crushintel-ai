export type LightingPresetId =
  | 'morning'
  | 'afternoon'
  | 'golden_hour'
  | 'evening'
  | 'night';

export type WeatherPresetId =
  | 'clear'
  | 'cloudy'
  | 'light_rain'
  | 'heavy_rain'
  | 'light_fog';

export interface LightingPresetConfig {
  id: LightingPresetId;
  label: string;
  sunPosition: [number, number, number];
  sunColor: string;
  sunIntensity: number;
  ambientColor: string;
  ambientIntensity: number;
  hemiSkyColor: string;
  hemiGroundColor: string;
  hemiIntensity: number;
  fogColor: string;
  fogNear: number;
  fogFar: number;
  skyTurbidity: number;
  skyRayleigh: number;
  skyMieCoefficient: number;
  skyMieDirectionalG: number;
  exposure: number;
  isNight: boolean;
}

export const WORLD_CONFIG = {
  /** 1 Three.js world unit = 1 metre */
  unitsPerMetre: 1,
  /** Initial world footprint: 3000m x 3000m */
  worldSize: 3000,
  halfWorldSize: 1500,
  /** Elevation bounds in metres */
  baseElevation: 0,
  maxHillElevation: 115,
  waterLevel: -2.2,
} as const;

export const ROAD_DIMENSIONS = {
  nationalHighway: {
    carriagewayWidth: 12.5,
    medianWidth: 3.0,
    shoulderWidth: 2.5,
    serviceRoadWidth: 7.0,
    totalWidth: 48,
  },
  arterial: {
    carriagewayWidth: 10.5,
    medianWidth: 2.4,
    sidewalkWidth: 3.0,
    totalWidth: 29.4,
  },
  commercial: {
    carriagewayWidth: 8.5,
    medianWidth: 1.5,
    sidewalkWidth: 3.5,
    totalWidth: 25.5,
  },
  residential: {
    carriagewayWidth: 7.0,
    sidewalkWidth: 1.8,
    totalWidth: 10.6,
  },
} as const;

export const LIGHTING_PRESETS: Record<LightingPresetId, LightingPresetConfig> = {
  morning: {
    id: 'morning',
    label: 'Morning',
    sunPosition: [420, 220, 310],
    sunColor: '#fff1d6',
    sunIntensity: 2.4,
    ambientColor: '#cde2ff',
    ambientIntensity: 0.45,
    hemiSkyColor: '#9ecbff',
    hemiGroundColor: '#5c5346',
    hemiIntensity: 0.75,
    fogColor: '#c9dff5',
    fogNear: 380,
    fogFar: 2600,
    skyTurbidity: 4.5,
    skyRayleigh: 1.6,
    skyMieCoefficient: 0.005,
    skyMieDirectionalG: 0.8,
    exposure: 1.0,
    isNight: false,
  },
  afternoon: {
    id: 'afternoon',
    label: 'Bright Afternoon',
    sunPosition: [260, 560, 220],
    sunColor: '#fffaf0',
    sunIntensity: 3.1,
    ambientColor: '#dcecff',
    ambientIntensity: 0.5,
    hemiSkyColor: '#8dc5ff',
    hemiGroundColor: '#665b4c',
    hemiIntensity: 0.85,
    fogColor: '#bfd9f2',
    fogNear: 450,
    fogFar: 2900,
    skyTurbidity: 2.8,
    skyRayleigh: 1.15,
    skyMieCoefficient: 0.004,
    skyMieDirectionalG: 0.76,
    exposure: 1.05,
    isNight: false,
  },
  golden_hour: {
    id: 'golden_hour',
    label: 'Golden Hour',
    sunPosition: [680, 95, -240],
    sunColor: '#ffad5c',
    sunIntensity: 2.95,
    ambientColor: '#ffd4a8',
    ambientIntensity: 0.56,
    hemiSkyColor: '#ffad78',
    hemiGroundColor: '#4c4036',
    hemiIntensity: 0.82,
    fogColor: '#e0b088',
    fogNear: 320,
    fogFar: 2300,
    skyTurbidity: 9.2,
    skyRayleigh: 2.8,
    skyMieCoefficient: 0.009,
    skyMieDirectionalG: 0.86,
    exposure: 1.0,
    isNight: false,
  },
  evening: {
    id: 'evening',
    label: 'Evening',
    sunPosition: [-520, 55, -360],
    sunColor: '#ff8e5c',
    sunIntensity: 1.2,
    ambientColor: '#6c82b5',
    ambientIntensity: 0.35,
    hemiSkyColor: '#566fa8',
    hemiGroundColor: '#252630',
    hemiIntensity: 0.55,
    fogColor: '#526285',
    fogNear: 260,
    fogFar: 2000,
    skyTurbidity: 10,
    skyRayleigh: 3.2,
    skyMieCoefficient: 0.012,
    skyMieDirectionalG: 0.85,
    exposure: 0.92,
    isNight: false,
  },
  night: {
    id: 'night',
    label: 'Night',
    sunPosition: [-220, -120, -280],
    sunColor: '#7b9cff',
    sunIntensity: 0.32,
    ambientColor: '#1f2b47',
    ambientIntensity: 0.42,
    hemiSkyColor: '#223359',
    hemiGroundColor: '#0e111a',
    hemiIntensity: 0.45,
    fogColor: '#0d1424',
    fogNear: 180,
    fogFar: 1750,
    skyTurbidity: 10,
    skyRayleigh: 0.4,
    skyMieCoefficient: 0.005,
    skyMieDirectionalG: 0.7,
    exposure: 0.88,
    isNight: true,
  },
};

export interface WeatherPresetConfig {
  id: WeatherPresetId;
  label: string;
  fogMultiplier: number;
  sunIntensityMultiplier: number;
}

export const WEATHER_PRESETS: Record<WeatherPresetId, WeatherPresetConfig> = {
  clear: {
    id: 'clear',
    label: 'Clear',
    fogMultiplier: 1.0,
    sunIntensityMultiplier: 1.0,
  },
  cloudy: {
    id: 'cloudy',
    label: 'Cloudy',
    fogMultiplier: 0.78,
    sunIntensityMultiplier: 0.62,
  },
  light_rain: {
    id: 'light_rain',
    label: 'Light Rain',
    fogMultiplier: 0.58,
    sunIntensityMultiplier: 0.48,
  },
  heavy_rain: {
    id: 'heavy_rain',
    label: 'Heavy Rain',
    fogMultiplier: 0.4,
    sunIntensityMultiplier: 0.34,
  },
  light_fog: {
    id: 'light_fog',
    label: 'Light Fog',
    fogMultiplier: 0.42,
    sunIntensityMultiplier: 0.72,
  },
};
