import * as THREE from 'three';

export type RoadCategory =
  | 'national_highway'
  | 'state_highway'
  | 'arterial'
  | 'secondary'
  | 'commercial'
  | 'residential'
  | 'industrial'
  | 'service'
  | 'flyover'
  | 'ramp'
  | 'bridge'
  | 'hill_road'
  | 'tunnel'
  | 'connecting';

export type RoadSurfaceMaterialKind =
  | 'fresh_asphalt'
  | 'weathered_asphalt'
  | 'rough_asphalt'
  | 'concrete';

export type IntersectionType =
  | 'roundabout_5way'
  | 'roundabout_4way'
  | 'roundabout_3way'
  | 'four_way'
  | 't_junction'
  | 'y_junction'
  | 'skewed'
  | 'staggered'
  | 'five_way'
  | 'highway_interchange'
  | 'flyover_ramp_merge'
  | 'underpass_portal';

export interface RoadSegmentDef {
  id: string;
  name: string;
  category: RoadCategory;
  /** Total paved carriageway width in metres */
  width: number;
  lanes: number;
  direction: 'bidirectional' | 'oneway_forward';
  speedLimitKmh: number;
  hasMedian: boolean;
  medianWidth: number;
  hasSidewalk: boolean;
  sidewalkWidth: number;
  hasCrashBarrier?: boolean;
  hasShoulder?: boolean;
  shoulderWidth?: number;
  hasBikeLane?: boolean;
  bikeLaneWidth?: number;
  hasSpeedBreakers?: boolean;
  hasUTurnBay?: boolean;
  surfaceMaterial?: RoadSurfaceMaterialKind;
  curvatureGrade?: 'straight' | 'gentle_curve' | 'sharp_curve' | 's_curve' | 'hairpin';
  /** True for elevated viaducts, ramps, and river bridges (terrain is NOT raised to meet deck) */
  isElevated: boolean;
  /** True for depressed underpass sections where terrain is carved down */
  isUnderpass?: boolean;
  /** True for bored hillside/ridge vehicular tunnels (terrain arches overhead) */
  isTunnel?: boolean;
  /** Vertical layering tier to eliminate coplanar Z-fighting at junctions */
  layerPriority: number;
  connectedIntersections: string[];
  /** [x, y_grade, z] control points */
  points: [number, number, number][];
}

export interface IntersectionNode {
  id: string;
  name: string;
  type: IntersectionType;
  position: [number, number, number];
  radius: number;
  connectedRoadIds: string[];
  hasTrafficSignal: boolean;
  hasZebraCrossings: boolean;
  /** Optional explicit approach arm bearings (radians in XZ plane) for exact stop/zebra placement */
  armAngles?: number[];
}

export interface RoundaboutDef {
  id: string;
  name: string;
  center: [number, number];
  elevation: number;
  innerRadius: number;
  outerRadius: number;
  roadwayWidth: number;
  lanes: number;
  entryCount: number;
  hasMonument: boolean;
}

export interface ParkingAreaDef {
  id: string;
  name: string;
  /** Center of paved parking lot */
  center: [number, number];
  elevation: number;
  width: number;
  depth: number;
  rotY: number;
  /** Driveway link from parking lot edge to nearest road */
  drivewayStart: [number, number];
  drivewayEnd: [number, number];
  drivewayWidth: number;
  connectedRoadId: string;
  stallRows: number;
  stallsPerRow: number;
}

export interface GoreTaperDef {
  id: string;
  name: string;
  kind: 'merge' | 'exit';
  roadId: string;
  /** Apex point on main carriageway edge */
  apex: [number, number, number];
  /** Forward unit vector along carriageway */
  forwardXZ: [number, number];
  /** Lateral direction (+1 or -1 relative to right vector) toward ramp */
  lateralSign: 1 | -1;
  lengthM: number;
  maxWidthM: number;
}

export const CENTRAL_ROUNDABOUT = {
  center: [0, 0] as [number, number],
  innerRadius: 26,
  outerRadius: 46,
  roadwayWidth: 20,
} as const;

export const ROUNDABOUT_DEFS: RoundaboutDef[] = [
  {
    id: 'int-central-roundabout',
    name: 'Amaravati Civic Monument 5-Way Roundabout',
    center: [0, 0],
    elevation: 0.28,
    innerRadius: 26,
    outerRadius: 46,
    roadwayWidth: 20,
    lanes: 3,
    entryCount: 5,
    hasMonument: true,
  },
  {
    id: 'int-jubilee-roundabout',
    name: 'Jubilee Enclave 4-Entry 2-Lane Roundabout',
    center: [535, 225],
    elevation: 0.45,
    innerRadius: 9,
    outerRadius: 19,
    roadwayWidth: 10,
    lanes: 2,
    entryCount: 4,
    hasMonument: false,
  },
  {
    id: 'int-industrial-mini-roundabout',
    name: 'Transit Logistics 3-Entry Mini Roundabout',
    center: [-455, 360],
    elevation: 0.45,
    innerRadius: 5.5,
    outerRadius: 12.5,
    roadwayWidth: 7,
    lanes: 1,
    entryCount: 3,
    hasMonument: false,
  },
];

export const PARKING_AREAS: ParkingAreaDef[] = [
  {
    id: 'park-mall-plaza',
    name: 'Central Mall Public Parking Plaza',
    center: [-350, 65],
    elevation: 0.16,
    width: 34,
    depth: 26,
    rotY: -0.22,
    drivewayStart: [-334, 65],
    drivewayEnd: [-315, 65],
    drivewayWidth: 7.5,
    connectedRoadId: 'sec-west-connector',
    stallRows: 2,
    stallsPerRow: 10,
  },
  {
    id: 'park-cbd-civic',
    name: 'CBD Civic & IT Visitor Parking',
    center: [105, -390],
    elevation: 0.35,
    width: 32,
    depth: 24,
    rotY: 0.38,
    drivewayStart: [100, -378],
    drivewayEnd: [95, -355],
    drivewayWidth: 7.5,
    connectedRoadId: 'cbd-cross-avenue',
    stallRows: 2,
    stallsPerRow: 9,
  },
  {
    id: 'park-industrial-logistics',
    name: 'Industrial & Transit Freight Bay Parking',
    center: [-595, 415],
    elevation: 0.85,
    width: 38,
    depth: 26,
    rotY: 0.72,
    drivewayStart: [-580, 422],
    drivewayEnd: [-555, 425],
    drivewayWidth: 8.5,
    connectedRoadId: 'ind-spine-road',
    stallRows: 2,
    stallsPerRow: 10,
  },
  {
    id: 'park-se-hospital',
    name: 'Garden Parkway Medical Parking Lot',
    center: [175, 170],
    elevation: 0.28,
    width: 30,
    depth: 22,
    rotY: 0.65,
    drivewayStart: [160, 173],
    drivewayEnd: [125, 175],
    drivewayWidth: 7.5,
    connectedRoadId: 'art-se-parkway',
    stallRows: 2,
    stallsPerRow: 8,
  },
];

export const GORE_TAPERS: GoreTaperDef[] = [
  {
    id: 'gore-nh-west-exit',
    name: 'NH-65 Westbound Exit Deceleration Taper',
    kind: 'exit',
    roadId: 'nh-main-corridor',
    apex: [-745, 2.35, 355],
    forwardXZ: [0.89, -0.45],
    lateralSign: 1,
    lengthM: 48,
    maxWidthM: 6.5,
  },
  {
    id: 'gore-nh-west-north-exit',
    name: 'NH-65 North Service Diverge Taper',
    kind: 'exit',
    roadId: 'nh-main-corridor',
    apex: [-765, 2.5, 362],
    forwardXZ: [0.89, -0.45],
    lateralSign: -1,
    lengthM: 46,
    maxWidthM: 6.5,
  },
  {
    id: 'gore-nh-east-merge',
    name: 'NH-65 Eastbound Service Acceleration Merge',
    kind: 'merge',
    roadId: 'nh-main-corridor',
    apex: [255, 0.3, -25],
    forwardXZ: [0.91, -0.41],
    lateralSign: 1,
    lengthM: 52,
    maxWidthM: 6.8,
  },
  {
    id: 'gore-flyover-east-touchdown',
    name: 'Central Flyover Eastbound Merge into NH-65',
    kind: 'merge',
    roadId: 'nh-main-corridor',
    apex: [355, 0.33, -74],
    forwardXZ: [0.9, -0.44],
    lateralSign: -1,
    lengthM: 44,
    maxWidthM: 5.8,
  },
];

export const INTERSECTION_NODES: IntersectionNode[] = [
  {
    id: 'int-central-roundabout',
    name: 'Amaravati Civic Monument 5-Way Roundabout',
    type: 'roundabout_5way',
    position: [0, 0.28, 0],
    radius: 46,
    connectedRoadIds: [
      'art-nw-cbd',
      'art-ne-lakefront',
      'art-east-approach',
      'art-se-parkway',
      'comm-sw-boulevard',
    ],
    hasTrafficSignal: false,
    hasZebraCrossings: true,
  },
  {
    id: 'int-jubilee-roundabout',
    name: 'Jubilee Enclave 4-Entry 2-Lane Roundabout',
    type: 'roundabout_4way',
    position: [535, 0.45, 225],
    radius: 19,
    connectedRoadIds: ['res-street-1', 'res-street-north-south'],
    hasTrafficSignal: false,
    hasZebraCrossings: true,
  },
  {
    id: 'int-industrial-mini-roundabout',
    name: 'Transit Logistics 3-Entry Mini Roundabout',
    type: 'roundabout_3way',
    position: [-455, 0.45, 360],
    radius: 12.5,
    connectedRoadIds: ['ind-cross-road', 'ind-west-spur'],
    hasTrafficSignal: false,
    hasZebraCrossings: true,
  },
  {
    id: 'int-cbd-4way',
    name: 'Hitech Towers 4-Way Junction',
    type: 'four_way',
    position: [-225, 0.4, -330],
    radius: 20,
    connectedRoadIds: ['art-nw-cbd', 'cbd-cross-avenue', 'ring-inner-north'],
    hasTrafficSignal: true,
    hasZebraCrossings: true,
  },
  {
    id: 'int-commercial-4way',
    name: 'MG Commercial Square 4-Way Junction',
    type: 'four_way',
    position: [-270, 0.25, 205],
    radius: 20,
    connectedRoadIds: ['comm-sw-boulevard', 'ind-spine-road', 'sec-west-connector'],
    hasTrafficSignal: true,
    hasZebraCrossings: true,
  },
  {
    id: 'int-nh-west-interchange',
    name: 'NH-65 West Flyover Entry/Exit Interchange',
    type: 'highway_interchange',
    position: [-520, 0.4, 240],
    radius: 24,
    connectedRoadIds: [
      'nh-main-corridor',
      'nh-service-south',
      'nh-service-north',
      'flyover-main-viaduct',
      'ind-cross-road',
    ],
    hasTrafficSignal: true,
    hasZebraCrossings: true,
  },
  {
    id: 'int-lakefront-t',
    name: 'Lakefront Promenade T-Junction',
    type: 't_junction',
    position: [245, 0.25, -280],
    radius: 18,
    connectedRoadIds: ['art-ne-lakefront', 'cbd-cross-avenue'],
    hasTrafficSignal: true,
    hasZebraCrossings: true,
  },
  {
    id: 'int-east-residential-5way',
    name: 'East Residential Multi-Way Junction',
    type: 'five_way',
    position: [575, 0.5, 114],
    radius: 19,
    connectedRoadIds: [
      'bridge-east-river',
      'art-east-residential',
      'res-street-north-south',
      'sh-coastal-corridor',
    ],
    hasTrafficSignal: true,
    hasZebraCrossings: true,
  },
  {
    id: 'int-se-parkway-t',
    name: 'Garden Parkway T-Junction',
    type: 't_junction',
    position: [245, 0.3, 335],
    radius: 16,
    connectedRoadIds: ['art-se-parkway', 'res-street-2'],
    hasTrafficSignal: true,
    hasZebraCrossings: true,
  },
  {
    id: 'int-east-coastal-y',
    name: 'East Coastal Highway Y-Junction',
    type: 'y_junction',
    position: [920, 2.2, 188],
    radius: 15,
    connectedRoadIds: ['art-east-residential', 'hwy-east-2lane'],
    hasTrafficSignal: false,
    hasZebraCrossings: false,
  },
  {
    id: 'int-skewed-west-link',
    name: 'West Service Skewed Crossing',
    type: 'skewed',
    position: [-299, 0.28, 114],
    radius: 15,
    connectedRoadIds: ['sec-west-connector', 'nh-service-north'],
    hasTrafficSignal: true,
    hasZebraCrossings: true,
  },
  {
    id: 'int-staggered-parkway',
    name: 'Lotus Villa Staggered Junction',
    type: 'staggered',
    position: [390, 0.4, 345],
    radius: 14,
    connectedRoadIds: ['conn-villa-lane', 'res-street-2'],
    hasTrafficSignal: false,
    hasZebraCrossings: true,
  },
  {
    id: 'int-underpass-cbd',
    name: 'Cyber-Gate Underpass Crossing',
    type: 'underpass_portal',
    position: [-115, -4.6, -170],
    radius: 16,
    connectedRoadIds: ['sec-underpass-tube', 'art-nw-cbd'],
    hasTrafficSignal: false,
    hasZebraCrossings: false,
  },
];

/**
 * Complete connected Indian road network covering urban roads, 2/4/6/8-lane highways,
 * curved roads, flyovers, underpasses, mountain tunnel, ramps, merge/exit tapers,
 * roundabouts, and parking connectors with zero orphan endpoints.
 */
export const ROAD_SEGMENTS: RoadSegmentDef[] = [
  // 1. Central 5-way Radiating Arterials (start cleanly at roundabout perimeter r=45m)
  {
    id: 'art-nw-cbd',
    name: 'IT Corridor CBD Boulevard',
    category: 'arterial',
    width: 26,
    lanes: 6,
    direction: 'bidirectional',
    speedLimitKmh: 60,
    hasMedian: true,
    medianWidth: 2.6,
    hasSidewalk: true,
    sidewalkWidth: 3.2,
    hasBikeLane: true,
    bikeLaneWidth: 1.8,
    hasUTurnBay: true,
    surfaceMaterial: 'weathered_asphalt',
    curvatureGrade: 'straight',
    isElevated: false,
    layerPriority: 2,
    connectedIntersections: ['int-central-roundabout', 'int-cbd-4way', 'int-underpass-cbd'],
    points: [
      [-25, 0.25, -37],
      [-115, 0.3, -170],
      [-225, 0.4, -330],
      [-340, 0.8, -500],
      [-460, 2.2, -680],
    ],
  },
  {
    id: 'art-ne-lakefront',
    name: 'Lakefront Promenade Arterial',
    category: 'arterial',
    width: 24,
    lanes: 4,
    direction: 'bidirectional',
    speedLimitKmh: 50,
    hasMedian: true,
    medianWidth: 2.2,
    hasSidewalk: true,
    sidewalkWidth: 3.5,
    hasBikeLane: true,
    bikeLaneWidth: 1.6,
    surfaceMaterial: 'weathered_asphalt',
    curvatureGrade: 'gentle_curve',
    isElevated: false,
    layerPriority: 2,
    connectedIntersections: ['int-central-roundabout', 'int-lakefront-t'],
    points: [
      [29, 0.25, -34],
      [130, 0.25, -145],
      [245, 0.25, -280],
      [345, 0.4, -440],
      [410, 0.8, -620],
    ],
  },
  {
    id: 'art-east-approach',
    name: 'East Riverfront Avenue (West Approach)',
    category: 'arterial',
    width: 24,
    lanes: 4,
    direction: 'bidirectional',
    speedLimitKmh: 60,
    hasMedian: true,
    medianWidth: 2.2,
    hasSidewalk: true,
    sidewalkWidth: 3.0,
    surfaceMaterial: 'weathered_asphalt',
    curvatureGrade: 'straight',
    isElevated: false,
    layerPriority: 2,
    connectedIntersections: ['int-central-roundabout'],
    points: [
      [43, 0.25, 8],
      [150, 0.25, 28],
      [270, 0.4, 52],
    ],
  },
  {
    id: 'bridge-east-river',
    name: 'Godavari East Riverfront Multi-Span Bridge',
    category: 'bridge',
    width: 24,
    lanes: 4,
    direction: 'bidirectional',
    speedLimitKmh: 60,
    hasMedian: true,
    medianWidth: 2.0,
    hasSidewalk: true,
    sidewalkWidth: 2.5,
    hasCrashBarrier: true,
    surfaceMaterial: 'concrete',
    curvatureGrade: 'straight',
    isElevated: true,
    layerPriority: 5,
    connectedIntersections: ['int-east-residential-5way'],
    points: [
      [270, 0.4, 52],
      [330, 4.9, 64],
      [420, 6.4, 82],
      [510, 4.9, 100],
      [575, 0.5, 114],
    ],
  },
  {
    id: 'art-east-residential',
    name: 'East Residential Continuation',
    category: 'arterial',
    width: 22,
    lanes: 4,
    direction: 'bidirectional',
    speedLimitKmh: 50,
    hasMedian: true,
    medianWidth: 2.0,
    hasSidewalk: true,
    sidewalkWidth: 2.8,
    surfaceMaterial: 'weathered_asphalt',
    curvatureGrade: 'gentle_curve',
    isElevated: false,
    layerPriority: 2,
    connectedIntersections: ['int-east-residential-5way', 'int-east-coastal-y'],
    points: [
      [575, 0.5, 114],
      [710, 0.8, 142],
      [920, 2.2, 188],
    ],
  },
  {
    id: 'art-se-parkway',
    name: 'South-East Garden Parkway',
    category: 'arterial',
    width: 22,
    lanes: 4,
    direction: 'bidirectional',
    speedLimitKmh: 50,
    hasMedian: true,
    medianWidth: 2.0,
    hasSidewalk: true,
    sidewalkWidth: 3.0,
    hasBikeLane: true,
    bikeLaneWidth: 1.5,
    hasSpeedBreakers: true,
    surfaceMaterial: 'weathered_asphalt',
    curvatureGrade: 'straight',
    isElevated: false,
    layerPriority: 2,
    connectedIntersections: ['int-central-roundabout', 'int-se-parkway-t'],
    points: [
      [25, 0.25, 36],
      [125, 0.25, 175],
      [245, 0.3, 335],
      [370, 0.65, 510],
      [510, 0.8, 700],
    ],
  },
  {
    id: 'comm-sw-boulevard',
    name: 'MG Commercial Boulevard',
    category: 'commercial',
    width: 25,
    lanes: 4,
    direction: 'bidirectional',
    speedLimitKmh: 40,
    hasMedian: true,
    medianWidth: 2.2,
    hasSidewalk: true,
    sidewalkWidth: 3.8,
    hasBikeLane: true,
    bikeLaneWidth: 1.6,
    hasSpeedBreakers: true,
    surfaceMaterial: 'weathered_asphalt',
    curvatureGrade: 'gentle_curve',
    isElevated: false,
    layerPriority: 2,
    connectedIntersections: ['int-central-roundabout', 'int-commercial-4way'],
    points: [
      [-35, 0.25, 26],
      [-145, 0.25, 110],
      [-270, 0.25, 205],
      [-405, 0.35, 310],
      [-555, 0.8, 425],
    ],
  },

  // 2. National Highway (8-lane divided expressway) + Parallel Service Roads + Merge/Exit Slip Ramps
  {
    id: 'nh-main-corridor',
    name: 'NH-65 8-Lane Urban National Expressway',
    category: 'national_highway',
    width: 36,
    lanes: 8,
    direction: 'bidirectional',
    speedLimitKmh: 100,
    hasMedian: true,
    medianWidth: 3.2,
    hasSidewalk: false,
    sidewalkWidth: 0,
    hasCrashBarrier: true,
    hasShoulder: true,
    shoulderWidth: 2.2,
    hasUTurnBay: true,
    surfaceMaterial: 'fresh_asphalt',
    curvatureGrade: 'gentle_curve',
    isElevated: false,
    layerPriority: 3,
    connectedIntersections: ['int-nh-west-interchange'],
    points: [
      [-1220, 14.0, 595],
      [-860, 3.2, 410],
      [-520, 0.4, 240],
      [-230, 0.25, 125],
      [45, 0.25, 68],
      [255, 0.3, -25],
      [480, 0.5, -135],
      [740, 1.4, -105],
      [1040, 6.5, -75],
      [1260, 11.5, -45],
    ],
  },
  {
    id: 'nh-service-south',
    name: 'NH-65 South Service Road',
    category: 'service',
    width: 10.5,
    lanes: 2,
    direction: 'oneway_forward',
    speedLimitKmh: 40,
    hasMedian: false,
    medianWidth: 0,
    hasSidewalk: true,
    sidewalkWidth: 2.0,
    surfaceMaterial: 'weathered_asphalt',
    curvatureGrade: 'gentle_curve',
    isElevated: false,
    layerPriority: 1,
    connectedIntersections: ['int-nh-west-interchange'],
    points: [
      [-760, 2.2, 395],
      [-505, 0.4, 272],
      [-220, 0.25, 160],
      [55, 0.25, 102],
      [270, 0.3, 12],
    ],
  },
  {
    id: 'nh-service-north',
    name: 'NH-65 North Service Road',
    category: 'service',
    width: 10.5,
    lanes: 2,
    direction: 'oneway_forward',
    speedLimitKmh: 40,
    hasMedian: false,
    medianWidth: 0,
    hasSidewalk: true,
    sidewalkWidth: 2.0,
    surfaceMaterial: 'weathered_asphalt',
    curvatureGrade: 'gentle_curve',
    isElevated: false,
    layerPriority: 1,
    connectedIntersections: ['int-nh-west-interchange', 'int-skewed-west-link'],
    points: [
      [-780, 2.4, 335],
      [-535, 0.4, 206],
      [-245, 0.25, 92],
      [35, 0.25, 34],
      [240, 0.3, -60],
    ],
  },
  {
    id: 'ramp-nh-west-exit',
    name: 'NH-65 Westbound Deceleration Exit Ramp',
    category: 'ramp',
    width: 8.5,
    lanes: 1,
    direction: 'oneway_forward',
    speedLimitKmh: 50,
    hasMedian: false,
    medianWidth: 0,
    hasSidewalk: false,
    sidewalkWidth: 0,
    hasShoulder: true,
    shoulderWidth: 1.2,
    surfaceMaterial: 'fresh_asphalt',
    curvatureGrade: 'gentle_curve',
    isElevated: false,
    layerPriority: 2,
    connectedIntersections: [],
    points: [
      [-860, 3.2, 410],
      [-810, 2.7, 395],
      [-760, 2.2, 395],
    ],
  },
  {
    id: 'ramp-nh-north-exit',
    name: 'NH-65 North Service Diverge Ramp',
    category: 'ramp',
    width: 8.5,
    lanes: 1,
    direction: 'oneway_forward',
    speedLimitKmh: 50,
    hasMedian: false,
    medianWidth: 0,
    hasSidewalk: false,
    sidewalkWidth: 0,
    hasShoulder: true,
    shoulderWidth: 1.2,
    surfaceMaterial: 'fresh_asphalt',
    curvatureGrade: 'gentle_curve',
    isElevated: false,
    layerPriority: 2,
    connectedIntersections: [],
    points: [
      [-860, 3.2, 410],
      [-818, 2.8, 365],
      [-780, 2.4, 335],
    ],
  },
  {
    id: 'ramp-nh-east-merge',
    name: 'NH-65 Eastbound Acceleration Merge Lane',
    category: 'ramp',
    width: 8.5,
    lanes: 1,
    direction: 'oneway_forward',
    speedLimitKmh: 60,
    hasMedian: false,
    medianWidth: 0,
    hasSidewalk: false,
    sidewalkWidth: 0,
    hasShoulder: true,
    shoulderWidth: 1.2,
    surfaceMaterial: 'fresh_asphalt',
    curvatureGrade: 'gentle_curve',
    isElevated: false,
    layerPriority: 2,
    connectedIntersections: [],
    points: [
      [270, 0.3, 12],
      [262, 0.3, -8],
      [255, 0.3, -25],
    ],
  },

  // 3. State Highways (4-Lane Coastal Highway + 2-Lane East Connector Highway)
  {
    id: 'sh-coastal-corridor',
    name: 'SH-14 Lakefront 4-Lane State Highway',
    category: 'state_highway',
    width: 20,
    lanes: 4,
    direction: 'bidirectional',
    speedLimitKmh: 70,
    hasMedian: true,
    medianWidth: 1.8,
    hasSidewalk: true,
    sidewalkWidth: 2.2,
    hasCrashBarrier: true,
    hasShoulder: true,
    shoulderWidth: 1.5,
    surfaceMaterial: 'fresh_asphalt',
    curvatureGrade: 'gentle_curve',
    isElevated: false,
    layerPriority: 2,
    connectedIntersections: ['int-east-residential-5way'],
    points: [
      [575, 0.5, 114],
      [675, 0.8, 10],
      [785, 1.4, -95],
      [1040, 2.6, -210],
      [1175, 6.5, -460],
      [1120, 12.0, -760],
    ],
  },
  {
    id: 'hwy-east-2lane',
    name: 'SH-14B East 2-Lane Suburb Connector Highway',
    category: 'state_highway',
    width: 11.5,
    lanes: 2,
    direction: 'bidirectional',
    speedLimitKmh: 70,
    hasMedian: false,
    medianWidth: 0,
    hasSidewalk: false,
    sidewalkWidth: 0,
    hasCrashBarrier: true,
    hasShoulder: true,
    shoulderWidth: 1.5,
    surfaceMaterial: 'rough_asphalt',
    curvatureGrade: 'gentle_curve',
    isElevated: false,
    layerPriority: 1,
    connectedIntersections: ['int-east-coastal-y'],
    points: [
      [785, 1.4, -95],
      [885, 1.8, 45],
      [920, 2.2, 188],
      [710, 0.8, 255],
      [735, 0.9, 390],
      [645, 0.85, 555],
      [510, 0.8, 700],
    ],
  },

  // 4. Elevated Multi-Level Flyovers & Connected Curved Entry/Exit Ramps
  {
    id: 'flyover-main-viaduct',
    name: 'Central Elevated Flyover Viaduct',
    category: 'flyover',
    width: 19,
    lanes: 4,
    direction: 'bidirectional',
    speedLimitKmh: 70,
    hasMedian: true,
    medianWidth: 1.4,
    hasSidewalk: false,
    sidewalkWidth: 0,
    hasCrashBarrier: true,
    surfaceMaterial: 'concrete',
    curvatureGrade: 'gentle_curve',
    isElevated: true,
    layerPriority: 5,
    connectedIntersections: ['int-nh-west-interchange'],
    points: [
      [-520, 0.4, 240],
      [-340, 6.5, 162],
      [-180, 11.8, 95],
      [0, 12.6, 18],
      [175, 11.4, -48],
      [285, 6.0, -68],
      [355, 0.33, -74],
    ],
  },
  {
    id: 'flyover-cross-overpass',
    name: 'Cyber-Towers Cross Overpass',
    category: 'flyover',
    width: 16,
    lanes: 4,
    direction: 'bidirectional',
    speedLimitKmh: 60,
    hasMedian: true,
    medianWidth: 1.2,
    hasSidewalk: false,
    sidewalkWidth: 0,
    hasCrashBarrier: true,
    surfaceMaterial: 'concrete',
    curvatureGrade: 'straight',
    isElevated: true,
    layerPriority: 6,
    connectedIntersections: [],
    points: [
      [-358, 0.4, -148],
      [-235, 6.8, -45],
      [-120, 10.5, 45],
      [-15, 7.2, 130],
      [125, 0.25, 175],
    ],
  },
  {
    id: 'flyover-ramp-west',
    name: 'Flyover West Loop Entry/Exit Ramp',
    category: 'ramp',
    width: 9.5,
    lanes: 2,
    direction: 'oneway_forward',
    speedLimitKmh: 45,
    hasMedian: false,
    medianWidth: 0,
    hasSidewalk: false,
    sidewalkWidth: 0,
    hasCrashBarrier: true,
    surfaceMaterial: 'concrete',
    curvatureGrade: 'sharp_curve',
    isElevated: true,
    layerPriority: 5,
    connectedIntersections: [],
    points: [
      [-180, 11.8, 95],
      [-125, 9.2, 165],
      [-55, 4.8, 155],
      [-15, 0.25, 117],
    ],
  },
  {
    id: 'flyover-ramp-east',
    name: 'Flyover East Loop Exit Ramp',
    category: 'ramp',
    width: 9.5,
    lanes: 2,
    direction: 'oneway_forward',
    speedLimitKmh: 45,
    hasMedian: false,
    medianWidth: 0,
    hasSidewalk: false,
    sidewalkWidth: 0,
    hasCrashBarrier: true,
    surfaceMaterial: 'concrete',
    curvatureGrade: 'sharp_curve',
    isElevated: true,
    layerPriority: 5,
    connectedIntersections: [],
    points: [
      [175, 11.4, -48],
      [185, 8.2, -135],
      [155, 3.8, -185],
      [185, 0.25, -225],
    ],
  },

  // 5. Depressed Underpass Crossing beneath IT Corridor CBD Boulevard (Fully Connected)
  {
    id: 'sec-underpass-tube',
    name: 'Cyber-Gate Concrete Vehicular Underpass',
    category: 'secondary',
    width: 15,
    lanes: 4,
    direction: 'bidirectional',
    speedLimitKmh: 50,
    hasMedian: true,
    medianWidth: 1.0,
    hasSidewalk: false,
    sidewalkWidth: 0,
    surfaceMaterial: 'concrete',
    curvatureGrade: 'gentle_curve',
    isElevated: false,
    isUnderpass: true,
    layerPriority: 1,
    connectedIntersections: ['int-underpass-cbd'],
    points: [
      [-285, 0.3, -55],
      [-235, 0.3, -95],
      [-175, -2.5, -135],
      [-115, -4.6, -170],
      [-50, -2.4, -205],
      [25, 0.3, -245],
      [185, 0.25, -225],
    ],
  },

  // 6. Secondary Roads, Inner Urban Ring & Connectors
  {
    id: 'ring-inner-north',
    name: 'CBD Inner Ring Road',
    category: 'secondary',
    width: 18,
    lanes: 4,
    direction: 'bidirectional',
    speedLimitKmh: 50,
    hasMedian: true,
    medianWidth: 1.4,
    hasSidewalk: true,
    sidewalkWidth: 2.6,
    surfaceMaterial: 'weathered_asphalt',
    curvatureGrade: 'long_curve' as never,
    isElevated: false,
    layerPriority: 1,
    connectedIntersections: ['int-cbd-4way'],
    points: [
      [-285, 0.3, -55],
      [-225, 0.4, -330],
      [-95, 0.35, -345],
      [45, 0.3, -315],
      [185, 0.25, -225],
      [240, 0.25, -90],
      [210, 0.25, 40],
    ],
  },
  {
    id: 'cbd-cross-avenue',
    name: 'Hitech Towers Avenue',
    category: 'commercial',
    width: 18,
    lanes: 4,
    direction: 'bidirectional',
    speedLimitKmh: 45,
    hasMedian: true,
    medianWidth: 1.4,
    hasSidewalk: true,
    sidewalkWidth: 3.0,
    surfaceMaterial: 'weathered_asphalt',
    curvatureGrade: 'gentle_curve',
    isElevated: false,
    layerPriority: 1,
    connectedIntersections: ['int-cbd-4way', 'int-lakefront-t'],
    points: [
      [-430, 0.6, -240],
      [-225, 0.4, -330],
      [-70, 0.35, -375],
      [95, 0.3, -355],
      [245, 0.25, -280],
    ],
  },
  {
    id: 'sec-west-connector',
    name: 'West Commercial-CBD Secondary Link',
    category: 'secondary',
    width: 15,
    lanes: 2,
    direction: 'bidirectional',
    speedLimitKmh: 45,
    hasMedian: false,
    medianWidth: 0,
    hasSidewalk: true,
    sidewalkWidth: 2.4,
    surfaceMaterial: 'weathered_asphalt',
    curvatureGrade: 'gentle_curve',
    isElevated: false,
    layerPriority: 1,
    connectedIntersections: ['int-commercial-4way', 'int-skewed-west-link'],
    points: [
      [-270, 0.25, 205],
      [-315, 0.3, 65],
      [-285, 0.3, -55],
      [-358, 0.4, -148],
      [-430, 0.6, -240],
    ],
  },

  // 7. Residential Street Grid & Narrow Connecting Streets (All Connected)
  {
    id: 'res-street-1',
    name: 'Jubilee Enclave Main Street',
    category: 'residential',
    width: 12,
    lanes: 2,
    direction: 'bidirectional',
    speedLimitKmh: 30,
    hasMedian: false,
    medianWidth: 0,
    hasSidewalk: true,
    sidewalkWidth: 2.0,
    hasSpeedBreakers: true,
    surfaceMaterial: 'weathered_asphalt',
    curvatureGrade: 'gentle_curve',
    isElevated: false,
    layerPriority: 1,
    connectedIntersections: ['int-jubilee-roundabout'],
    points: [
      [165, 0.25, 225],
      [340, 0.3, 210],
      [535, 0.45, 225],
      [710, 0.8, 255],
    ],
  },
  {
    id: 'res-street-2',
    name: 'Banjara Colony Cross Road',
    category: 'residential',
    width: 11,
    lanes: 2,
    direction: 'bidirectional',
    speedLimitKmh: 30,
    hasMedian: false,
    medianWidth: 0,
    hasSidewalk: true,
    sidewalkWidth: 1.8,
    hasSpeedBreakers: true,
    surfaceMaterial: 'weathered_asphalt',
    curvatureGrade: 'straight',
    isElevated: false,
    layerPriority: 1,
    connectedIntersections: ['int-se-parkway-t', 'int-staggered-parkway'],
    points: [
      [245, 0.3, 335],
      [420, 0.4, 345],
      [595, 0.6, 365],
      [735, 0.9, 390],
    ],
  },
  {
    id: 'res-street-north-south',
    name: 'Greenpark Residential Spine',
    category: 'residential',
    width: 12,
    lanes: 2,
    direction: 'bidirectional',
    speedLimitKmh: 35,
    hasMedian: false,
    medianWidth: 0,
    hasSidewalk: true,
    sidewalkWidth: 2.0,
    surfaceMaterial: 'weathered_asphalt',
    curvatureGrade: 'gentle_curve',
    isElevated: false,
    layerPriority: 1,
    connectedIntersections: ['int-east-residential-5way', 'int-jubilee-roundabout'],
    points: [
      [575, 0.5, 114],
      [535, 0.45, 225],
      [495, 0.45, 355],
      [445, 0.6, 485],
      [370, 0.6, 510],
    ],
  },
  {
    id: 'conn-villa-lane',
    name: 'Lotus Villa Narrow Connecting Lane',
    category: 'connecting',
    width: 8.5,
    lanes: 2,
    direction: 'bidirectional',
    speedLimitKmh: 25,
    hasMedian: false,
    medianWidth: 0,
    hasSidewalk: true,
    sidewalkWidth: 1.4,
    hasSpeedBreakers: true,
    surfaceMaterial: 'rough_asphalt',
    curvatureGrade: 's_curve',
    isElevated: false,
    layerPriority: 1,
    connectedIntersections: ['int-staggered-parkway'],
    points: [
      [270, 0.4, 52],
      [295, 0.3, 120],
      [355, 0.3, 210],
      [390, 0.4, 345],
      [325, 0.45, 455],
    ],
  },

  // 8. Industrial & Transit Zone Roads
  {
    id: 'ind-spine-road',
    name: 'Industrial & Logistics Spine',
    category: 'industrial',
    width: 18,
    lanes: 4,
    direction: 'bidirectional',
    speedLimitKmh: 45,
    hasMedian: false,
    medianWidth: 0,
    hasSidewalk: true,
    sidewalkWidth: 2.2,
    surfaceMaterial: 'rough_asphalt',
    curvatureGrade: 'sharp_curve',
    isElevated: false,
    layerPriority: 1,
    connectedIntersections: ['int-commercial-4way'],
    points: [
      [-555, 0.8, 425],
      [-640, 1.0, 520],
      [-510, 0.9, 645],
      [-320, 0.6, 590],
      [-230, 0.4, 430],
      [-270, 0.25, 205],
    ],
  },
  {
    id: 'ind-cross-road',
    name: 'Transit Terminal Link',
    category: 'industrial',
    width: 15,
    lanes: 2,
    direction: 'bidirectional',
    speedLimitKmh: 40,
    hasMedian: false,
    medianWidth: 0,
    hasSidewalk: true,
    sidewalkWidth: 2.2,
    surfaceMaterial: 'rough_asphalt',
    curvatureGrade: 'gentle_curve',
    isElevated: false,
    layerPriority: 1,
    connectedIntersections: ['int-nh-west-interchange', 'int-industrial-mini-roundabout'],
    points: [
      [-520, 0.4, 240],
      [-455, 0.45, 360],
      [-405, 0.5, 495],
      [-402, 0.7, 613],
    ],
  },
  {
    id: 'ind-west-spur',
    name: 'Industrial Mini-Roundabout West Connector',
    category: 'industrial',
    width: 12,
    lanes: 2,
    direction: 'bidirectional',
    speedLimitKmh: 35,
    hasMedian: false,
    medianWidth: 0,
    hasSidewalk: true,
    sidewalkWidth: 1.8,
    surfaceMaterial: 'rough_asphalt',
    curvatureGrade: 'straight',
    isElevated: false,
    layerPriority: 1,
    connectedIntersections: ['int-industrial-mini-roundabout'],
    points: [
      [-455, 0.45, 360],
      [-505, 0.6, 392],
      [-555, 0.8, 425],
    ],
  },

  // 9. Winding Mountain-Side S-Curve, Hairpin Switchback Road & Bored Mountain Tunnel
  {
    id: 'hill-scenic-drive',
    name: 'Kailasagiri Hilltop S-Curve & Hairpin Road',
    category: 'hill_road',
    width: 13,
    lanes: 2,
    direction: 'bidirectional',
    speedLimitKmh: 35,
    hasMedian: false,
    medianWidth: 0,
    hasSidewalk: true,
    sidewalkWidth: 1.6,
    hasCrashBarrier: true,
    hasShoulder: true,
    shoulderWidth: 1.2,
    surfaceMaterial: 'rough_asphalt',
    curvatureGrade: 'hairpin',
    isElevated: false,
    layerPriority: 1,
    connectedIntersections: [],
    points: [
      [-460, 2.2, -680],
      [-580, 14.0, -820],
      [-360, 22.0, -960],
      [-140, 26.5, -885],
      [95, 19.5, -935],
      [310, 7.5, -775],
      [410, 0.8, -620],
    ],
  },
  {
    id: 'tunnel-kailasagiri',
    name: 'Kailasagiri Ridge Vehicular Mountain Tunnel',
    category: 'tunnel',
    width: 13,
    lanes: 2,
    direction: 'bidirectional',
    speedLimitKmh: 60,
    hasMedian: false,
    medianWidth: 0,
    hasSidewalk: false,
    sidewalkWidth: 0,
    hasCrashBarrier: true,
    surfaceMaterial: 'concrete',
    curvatureGrade: 'gentle_curve',
    isElevated: false,
    isTunnel: true,
    layerPriority: 1,
    connectedIntersections: [],
    points: [
      [-580, 14.0, -820],
      [-370, 15.2, -855],
      [-120, 17.0, -860],
      [95, 19.5, -935],
    ],
  },

  // 10. Outer City Perimeter Ring Road & GP Circuit Link
  {
    id: 'perimeter-ring-west',
    name: 'Outer Ring Highway (West-North Perimeter)',
    category: 'state_highway',
    width: 18,
    lanes: 4,
    direction: 'bidirectional',
    speedLimitKmh: 80,
    hasMedian: true,
    medianWidth: 1.6,
    hasSidewalk: false,
    sidewalkWidth: 0,
    hasCrashBarrier: true,
    hasShoulder: true,
    shoulderWidth: 1.6,
    surfaceMaterial: 'fresh_asphalt',
    curvatureGrade: 'long_curve' as never,
    isElevated: false,
    layerPriority: 2,
    connectedIntersections: [],
    points: [
      [-1140, 11.4, 555],
      [-1110, 14.5, 120],
      [-1040, 18.0, -390],
      [-820, 20.0, -840],
      [-460, 2.2, -680],
    ],
  },
  {
    id: 'perimeter-ring-south',
    name: 'Outer Ring Highway (South-East Perimeter)',
    category: 'state_highway',
    width: 18,
    lanes: 4,
    direction: 'bidirectional',
    speedLimitKmh: 80,
    hasMedian: true,
    medianWidth: 1.6,
    hasSidewalk: false,
    sidewalkWidth: 0,
    hasCrashBarrier: true,
    hasShoulder: true,
    shoulderWidth: 1.6,
    surfaceMaterial: 'fresh_asphalt',
    curvatureGrade: 'long_curve' as never,
    isElevated: false,
    layerPriority: 2,
    connectedIntersections: [],
    points: [
      [-1140, 11.4, 555],
      [-740, 3.0, 860],
      [-180, 2.0, 960],
      [340, 1.4, 880],
      [510, 1.4, 700],
    ],
  },
  {
    id: 'circuit-access-link',
    name: 'CRASHINTEL GP Circuit Access Spur',
    category: 'connecting',
    width: 14,
    lanes: 2,
    direction: 'bidirectional',
    speedLimitKmh: 50,
    hasMedian: false,
    medianWidth: 0,
    hasSidewalk: true,
    sidewalkWidth: 1.8,
    surfaceMaterial: 'fresh_asphalt',
    curvatureGrade: 'straight',
    isElevated: false,
    layerPriority: 1,
    connectedIntersections: [],
    points: [
      [370, 0.6, 510],
      [445, 0.75, 480],
    ],
  },
];

export const PLAYABLE_CITY_RADIUS = 1280;

export interface PrecomputedRoadCurve {
  def: RoadSegmentDef;
  curve: THREE.CatmullRomCurve3;
  length: number;
  samples: THREE.Vector3[];
}

let cachedCurves: PrecomputedRoadCurve[] | null = null;

export function getPrecomputedRoadCurves(): PrecomputedRoadCurve[] {
  if (cachedCurves) return cachedCurves;

  cachedCurves = ROAD_SEGMENTS.map((def) => {
    const vectors = def.points.map(([x, y, z]) => new THREE.Vector3(x, y, z));
    const curve = new THREE.CatmullRomCurve3(vectors, false, 'catmullrom', 0.35);
    const length = curve.getLength();
    const sampleCount = Math.max(24, Math.ceil(length / 7));
    const samples = curve.getSpacedPoints(sampleCount);
    return { def, curve, length, samples };
  });

  return cachedCurves;
}

export interface RoadProximityInfo {
  distance: number;
  roadHalfWidth: number;
  roadElevation: number;
  isOnPavedSurface: boolean;
  isInsideCorridor: boolean;
  isUnderpass: boolean;
  isTunnel: boolean;
  isParking: boolean;
}

export function getParkingProximity(
  x: number,
  z: number,
  extraClearance = 0
): { distance: number; elevation: number; isInside: boolean } {
  let minD = Infinity;
  let bestElev = 0.25;

  for (let i = 0; i < PARKING_AREAS.length; i++) {
    const p = PARKING_AREAS[i];
    const cos = Math.cos(-p.rotY);
    const sin = Math.sin(-p.rotY);
    const dx = x - p.center[0];
    const dz = z - p.center[1];
    const lx = dx * cos - dz * sin;
    const lz = dx * sin + dz * cos;
    const ex = Math.max(0, Math.abs(lx) - p.width * 0.5);
    const ez = Math.max(0, Math.abs(lz) - p.depth * 0.5);
    const dLot = Math.hypot(ex, ez);
    if (dLot < minD) {
      minD = dLot;
      bestElev = p.elevation;
    }

    // Check driveway connector strip
    const abx = p.drivewayEnd[0] - p.drivewayStart[0];
    const abz = p.drivewayEnd[1] - p.drivewayStart[1];
    const lenSq = abx * abx + abz * abz;
    if (lenSq > 1e-4) {
      const t = Math.max(
        0,
        Math.min(
          1,
          ((x - p.drivewayStart[0]) * abx + (z - p.drivewayStart[1]) * abz) / lenSq
        )
      );
      const px = p.drivewayStart[0] + abx * t;
      const pz = p.drivewayStart[1] + abz * t;
      const dDrive = Math.hypot(x - px, z - pz) - p.drivewayWidth * 0.5;
      if (dDrive < minD) {
        minD = dDrive;
        bestElev = p.elevation;
      }
    }
  }

  return {
    distance: minD,
    elevation: bestElev,
    isInside: minD <= extraClearance,
  };
}

export function getGroundRoadProximity(
  x: number,
  z: number,
  extraClearance = 0
): RoadProximityInfo {
  const curves = getPrecomputedRoadCurves();
  let minDist = Infinity;
  let bestHalfWidth = 10;
  let bestElevation = 0.25;
  let bestUnderpass = false;
  let bestTunnel = false;
  let bestParking = false;

  // Check all Roundabouts (Large 5-way, Jubilee 4-way, Industrial 3-way)
  for (let i = 0; i < ROUNDABOUT_DEFS.length; i++) {
    const rb = ROUNDABOUT_DEFS[i];
    const distFromCenter = Math.hypot(x - rb.center[0], z - rb.center[1]);
    if (distFromCenter < rb.outerRadius + 18) {
      const d = Math.max(0, distFromCenter - rb.outerRadius);
      if (d < minDist) {
        minDist = d;
        bestHalfWidth = 0;
        bestElevation = rb.elevation;
        bestUnderpass = false;
        bestTunnel = false;
      }
    }
  }

  // Check Parking Areas & Driveways
  const park = getParkingProximity(x, z, extraClearance);
  if (park.distance < minDist) {
    minDist = park.distance;
    bestHalfWidth = 0;
    bestElevation = park.elevation;
    bestUnderpass = false;
    bestTunnel = false;
    bestParking = park.distance <= 0.5;
  }

  for (let i = 0; i < curves.length; i++) {
    const { def, samples } = curves[i];
    if (def.isElevated) continue;

    const halfW =
      def.width * 0.5 +
      (def.hasShoulder ? def.shoulderWidth ?? 1.5 : 0) +
      (def.hasSidewalk ? def.sidewalkWidth : 2.5);
    for (let j = 0; j < samples.length - 1; j++) {
      const a = samples[j];
      const b = samples[j + 1];
      const abx = b.x - a.x;
      const abz = b.z - a.z;
      const abLenSq = abx * abx + abz * abz;
      if (abLenSq < 1e-6) continue;

      let t = ((x - a.x) * abx + (z - a.z) * abz) / abLenSq;
      if (t < 0) t = 0;
      else if (t > 1) t = 1;

      const px = a.x + abx * t;
      const pz = a.z + abz * t;
      const d = Math.hypot(x - px, z - pz);
      const edgeDist = d - halfW;

      // Tunnel interior stays buried beneath ridge terrain except near portals (j < 4 or j > samples.length - 5)
      const isTunnelMid =
        Boolean(def.isTunnel) && j >= 4 && j <= samples.length - 5;
      if (isTunnelMid && extraClearance > 0) continue;

      // Upper crossing road takes terrain priority over depressed underpass right at the crossing box
      if (
        edgeDist < minDist &&
        !(bestElevation > -1 && def.isUnderpass && minDist < 4)
      ) {
        minDist = edgeDist;
        bestHalfWidth = halfW;
        bestElevation = a.y + (b.y - a.y) * t;
        bestUnderpass = Boolean(def.isUnderpass);
        bestTunnel = Boolean(def.isTunnel);
        bestParking = false;
      }
    }
  }

  return {
    distance: minDist,
    roadHalfWidth: bestHalfWidth,
    roadElevation: bestElevation,
    isOnPavedSurface: minDist <= 0,
    isInsideCorridor: minDist <= extraClearance,
    isUnderpass: bestUnderpass,
    isTunnel: bestTunnel,
    isParking: bestParking,
  };
}

export function isPointClearOfAllRoads(
  x: number,
  z: number,
  clearanceMetres: number
): boolean {
  const ground = getGroundRoadProximity(x, z, clearanceMetres);
  if (ground.isInsideCorridor) return false;

  for (let i = 0; i < ROUNDABOUT_DEFS.length; i++) {
    const rb = ROUNDABOUT_DEFS[i];
    if (
      Math.hypot(x - rb.center[0], z - rb.center[1]) <
      rb.outerRadius + clearanceMetres
    ) {
      return false;
    }
  }

  const curves = getPrecomputedRoadCurves();
  for (let i = 0; i < curves.length; i++) {
    const { def, samples } = curves[i];
    if (!def.isElevated) continue;
    const halfW = def.width * 0.5 + clearanceMetres;
    for (let j = 0; j < samples.length; j++) {
      const s = samples[j];
      if (Math.hypot(x - s.x, z - s.z) < halfW) {
        return false;
      }
    }
  }
  return true;
}

export interface NearestRoadFrame {
  distance: number;
  rotY: number;
  nearestX: number;
  nearestZ: number;
  roadId: string;
}

/**
 * Computes the tangent orientation and distance to the nearest ground road
 * so buildings align cleanly parallel/facing toward their adjacent street.
 */
export function getNearestRoadFrame(x: number, z: number): NearestRoadFrame {
  const curves = getPrecomputedRoadCurves();
  let minDist = Infinity;
  let bestRotY = 0;
  let bestX = x;
  let bestZ = z;
  let bestId = '';

  for (let i = 0; i < curves.length; i++) {
    const { def, samples } = curves[i];
    if (def.isElevated || def.isTunnel) continue;

    for (let j = 0; j < samples.length - 1; j++) {
      const a = samples[j];
      const b = samples[j + 1];
      const abx = b.x - a.x;
      const abz = b.z - a.z;
      const abLenSq = abx * abx + abz * abz;
      if (abLenSq < 1e-6) continue;

      let t = ((x - a.x) * abx + (z - a.z) * abz) / abLenSq;
      if (t < 0) t = 0;
      else if (t > 1) t = 1;

      const px = a.x + abx * t;
      const pz = a.z + abz * t;
      const d = Math.hypot(x - px, z - pz);
      if (d < minDist) {
        minDist = d;
        bestX = px;
        bestZ = pz;
        bestId = def.id;
        bestRotY = Math.atan2(px - x, pz - z);
      }
    }
  }

  return {
    distance: minDist,
    rotY: bestRotY,
    nearestX: bestX,
    nearestZ: bestZ,
    roadId: bestId,
  };
}

export interface SafeRoadPose {
  x: number;
  y: number;
  z: number;
  yaw: number;
  roadName: string;
}

/**
 * Finds the nearest safe paved ground road position and tangent yaw
 * for vehicle spawning and recovery ('R').
 */
export function getNearestSafeRoadPose(x: number, z: number): SafeRoadPose {
  const curves = getPrecomputedRoadCurves();
  let bestDist = Infinity;
  let bestPose: SafeRoadPose = {
    x: -145,
    y: 0.35,
    z: 110,
    yaw: Math.atan2(110, -85),
    roadName: 'MG Commercial Boulevard',
  };

  for (let i = 0; i < curves.length; i++) {
    const { def, samples } = curves[i];
    if (def.isElevated || def.isUnderpass || def.isTunnel) continue;

    for (let j = 0; j < samples.length - 1; j++) {
      const a = samples[j];
      const b = samples[j + 1];
      const d = Math.hypot(x - a.x, z - a.z);
      if (d < bestDist) {
        bestDist = d;
        const dx = b.x - a.x;
        const dz = b.z - a.z;
        bestPose = {
          x: a.x,
          y: a.y + 0.2,
          z: a.z,
          yaw: Math.atan2(dx, dz),
          roadName: def.name,
        };
      }
    }
  }
  return bestPose;
}

export interface RoadLanePose {
  roadId: string;
  roadName: string;
  category: RoadCategory;
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  laneWidth: number;
  lateralOffset: number;
}

/**
 * Computes exact 3D lane-centerline pose along any road segment (including elevated flyovers,
 * underpasses, tunnels, curves, and highways) for vehicle placement & accident reconstruction.
 * Uses Indian LHT convention: laneIndex 0..(lanes/2 - 1) travel forward, remaining lanes travel opposite.
 */
export function getRoadLanePose(
  roadId: string,
  t: number,
  laneIndex = 0
): RoadLanePose | null {
  const curves = getPrecomputedRoadCurves();
  const item = curves.find((c) => c.def.id === roadId);
  if (!item) return null;

  const { def, curve } = item;
  const clampedT = Math.max(0.02, Math.min(0.98, t));
  const pt = curve.getPointAt(clampedT);
  const tan = curve.getTangentAt(clampedT).normalize();
  const lenXZ = Math.hypot(tan.x, tan.z) || 1;
  const fx = tan.x / lenXZ;
  const fz = tan.z / lenXZ;
  const rx = -fz;
  const rz = fx;

  const totalLanes = Math.max(1, def.lanes);
  const idx = Math.max(0, Math.min(totalLanes - 1, laneIndex));
  const halfRoad = def.width * 0.5;

  let lateralOffset = 0;
  let headingSign = 1;

  if (def.direction === 'oneway_forward') {
    const laneW = def.width / totalLanes;
    lateralOffset = -halfRoad + laneW * (idx + 0.5);
    headingSign = 1;
  } else if (def.hasMedian && totalLanes >= 2) {
    const lanesPerSide = Math.max(1, Math.floor(totalLanes / 2));
    const carriagewayW = halfRoad - def.medianWidth * 0.5;
    const laneW = carriagewayW / lanesPerSide;
    if (idx < lanesPerSide) {
      // Forward carriageway (left side in Indian LHT: -right vector)
      lateralOffset = -(def.medianWidth * 0.5 + laneW * (idx + 0.5));
      headingSign = 1;
    } else {
      const oppIdx = idx - lanesPerSide;
      lateralOffset = def.medianWidth * 0.5 + laneW * (oppIdx + 0.5);
      headingSign = -1;
    }
  } else {
    const lanesPerSide = Math.max(1, Math.floor(totalLanes / 2));
    const laneW = def.width / totalLanes;
    if (idx < lanesPerSide) {
      lateralOffset = -(laneW * (idx + 0.5));
      headingSign = 1;
    } else {
      const oppIdx = idx - lanesPerSide;
      lateralOffset = laneW * (oppIdx + 0.5);
      headingSign = -1;
    }
  }

  const x = pt.x + rx * lateralOffset;
  const z = pt.z + rz * lateralOffset;
  const yaw = Math.atan2(fx * headingSign, fz * headingSign);
  const pitch = Math.atan2(tan.y * headingSign, lenXZ);

  return {
    roadId: def.id,
    roadName: def.name,
    category: def.category,
    x,
    y: pt.y + 0.08,
    z,
    yaw,
    pitch,
    laneWidth: def.width / totalLanes,
    lateralOffset,
  };
}
