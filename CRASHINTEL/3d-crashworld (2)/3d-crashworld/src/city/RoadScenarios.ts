import type { WeatherPresetId } from './CityConfig';
import {
  getRoadLanePose,
  PARKING_AREAS,
  ROUNDABOUT_DEFS,
} from './RoadNetworkData';

export type RoadScenarioCategory =
  | 'urban'
  | 'highway'
  | 'curved'
  | 'junction'
  | 'roundabout'
  | 'grade_separated'
  | 'mountain'
  | 'parking';

export interface RoadScenarioDef {
  index: number;
  id: string;
  title: string;
  category: RoadScenarioCategory;
  description: string;
  weatherPreset: WeatherPresetId;
  primaryPose: {
    position: [number, number, number];
    yaw: number;
  };
  companionPose: {
    position: [number, number, number];
    yaw: number;
  };
  cameraPosition: [number, number, number];
  cameraTarget: [number, number, number];
  roadRef: string;
}

function poseFromRoad(
  roadId: string,
  t: number,
  laneIndex: number
): { position: [number, number, number]; yaw: number } {
  const p = getRoadLanePose(roadId, t, laneIndex);
  if (!p) {
    return { position: [-238, 0.35, 178], yaw: 0 };
  }
  return { position: [p.x, p.y, p.z], yaw: p.yaw };
}

function camForPose(
  pos: [number, number, number],
  yaw: number,
  dist = 24,
  height = 11
): { cameraPosition: [number, number, number]; cameraTarget: [number, number, number] } {
  const fx = Math.sin(yaw);
  const fz = Math.cos(yaw);
  const rx = -fz;
  const rz = fx;
  return {
    cameraPosition: [
      pos[0] - fx * dist * 0.8 + rx * dist * 0.55,
      pos[1] + height,
      pos[2] - fz * dist * 0.8 + rz * dist * 0.55,
    ],
    cameraTarget: [pos[0] + fx * 4, pos[1] + 1.2, pos[2] + fz * 4],
  };
}

let cachedScenarios: RoadScenarioDef[] | null = null;

export function getRoadScenarios(): RoadScenarioDef[] {
  if (cachedScenarios) return cachedScenarios;

  const make = (
    index: number,
    id: string,
    title: string,
    category: RoadScenarioCategory,
    description: string,
    roadId: string,
    tA: number,
    laneA: number,
    tB: number,
    laneB: number,
    weatherPreset: WeatherPresetId = 'clear',
    camDist = 26,
    camHeight = 12
  ): RoadScenarioDef => {
    const primaryPose = poseFromRoad(roadId, tA, laneA);
    const companionPose = poseFromRoad(roadId, tB, laneB);
    const cam = camForPose(primaryPose.position, primaryPose.yaw, camDist, camHeight);
    return {
      index,
      id,
      title,
      category,
      description,
      weatherPreset,
      primaryPose,
      companionPose,
      cameraPosition: cam.cameraPosition,
      cameraTarget: cam.cameraTarget,
      roadRef: roadId,
    };
  };

  const mallPark = PARKING_AREAS[0];
  const parkPrimary: { position: [number, number, number]; yaw: number } = {
    position: [mallPark.center[0] - 5, mallPark.elevation + 0.15, mallPark.center[1] + 5],
    yaw: mallPark.rotY,
  };
  const parkCompanion: { position: [number, number, number]; yaw: number } = {
    position: [mallPark.center[0] + 5, mallPark.elevation + 0.15, mallPark.center[1] - 4],
    yaw: mallPark.rotY + Math.PI * 0.5,
  };
  const parkCam = camForPose(parkPrimary.position, parkPrimary.yaw, 24, 12);

  const centralRb = ROUNDABOUT_DEFS[0];
  const rb1Angle = 0.6;
  const rb1Radius = (centralRb.innerRadius + centralRb.outerRadius) * 0.5;
  const rbPrimary = {
    position: [
      centralRb.center[0] + Math.cos(rb1Angle) * rb1Radius,
      centralRb.elevation + 0.12,
      centralRb.center[1] + Math.sin(rb1Angle) * rb1Radius,
    ] as [number, number, number],
    yaw: Math.atan2(-Math.sin(rb1Angle), Math.cos(rb1Angle)),
  };
  const rbCompanion = {
    position: [
      centralRb.center[0] + Math.cos(rb1Angle + 0.35) * (rb1Radius - 3.5),
      centralRb.elevation + 0.12,
      centralRb.center[1] + Math.sin(rb1Angle + 0.35) * (rb1Radius - 3.5),
    ] as [number, number, number],
    yaw: Math.atan2(-Math.sin(rb1Angle + 0.35), Math.cos(rb1Angle + 0.35)),
  };
  const rbCam = camForPose(rbPrimary.position, rbPrimary.yaw, 34, 18);

  const miniRb = ROUNDABOUT_DEFS[2];
  const miniR = (miniRb.innerRadius + miniRb.outerRadius) * 0.5;
  const miniPrimary = {
    position: [miniRb.center[0] + miniR, miniRb.elevation + 0.12, miniRb.center[1]] as [
      number,
      number,
      number,
    ],
    yaw: 0,
  };
  const miniCompanion = {
    position: [miniRb.center[0], miniRb.elevation + 0.12, miniRb.center[1] - miniR] as [
      number,
      number,
      number,
    ],
    yaw: Math.PI * 0.5,
  };
  const miniCam = camForPose(miniPrimary.position, miniPrimary.yaw, 24, 14);

  cachedScenarios = [
    make(1, 'straight_urban', '01. Straight Urban Road', 'urban', '6-lane IT Corridor CBD Boulevard straight alignment with bike lanes.', 'art-nw-cbd', 0.48, 0, 0.51, 0),
    make(2, 'curved_urban', '02. Curved Urban Road', 'curved', 'Sweeping urban curve along CBD Inner Ring Road.', 'ring-inner-north', 0.52, 0, 0.55, 2),
    make(3, 's_curve', '03. S-Curve', 'curved', 'Reverse S-curve alignment on Kailasagiri Hilltop Drive.', 'hill-scenic-drive', 0.52, 0, 0.55, 1),
    make(4, 'four_lane_highway', '04. Four-Lane Highway', 'highway', 'SH-14 Lakefront 4-lane divided highway with steel guardrails.', 'sh-coastal-corridor', 0.32, 0, 0.35, 0),
    make(5, 'highway_merge', '05. Highway Merging Lane', 'highway', 'Acceleration merge ramp & gore taper entering NH-65 Expressway.', 'ramp-nh-east-merge', 0.3, 0, 0.85, 0),
    make(6, 'highway_exit', '06. Highway Exit Ramp', 'highway', 'Deceleration exit ramp & diverge gore off NH-65 Expressway.', 'ramp-nh-west-exit', 0.3, 0, 0.78, 0),
    make(7, 't_junction', '07. T-Junction', 'junction', 'Signalized Lakefront Promenade T-junction approach.', 'art-ne-lakefront', 0.44, 0, 0.47, 2),
    make(8, 'four_way_intersection', '08. Four-Way Intersection', 'junction', 'MG Commercial Square 4-way signalized crossing.', 'comm-sw-boulevard', 0.44, 0, 0.47, 2),
    make(9, 'skewed_intersection', '09. Skewed Intersection', 'junction', 'Oblique skewed crossing where West Connector meets NH-65 North Service.', 'sec-west-connector', 0.38, 0, 0.41, 1),
    {
      index: 10,
      id: 'roundabout',
      title: '10. Roundabout (Single-Lane)',
      category: 'roundabout',
      description: '3-entry single-lane mini roundabout in the Industrial Transit zone.',
      weatherPreset: 'clear',
      primaryPose: miniPrimary,
      companionPose: miniCompanion,
      cameraPosition: miniCam.cameraPosition,
      cameraTarget: miniCam.cameraTarget,
      roadRef: 'int-industrial-mini-roundabout',
    },
    {
      index: 11,
      id: 'multilane_roundabout',
      title: '11. Multilane Roundabout',
      category: 'roundabout',
      description: 'Central 5-way multilane civic monument roundabout.',
      weatherPreset: 'clear',
      primaryPose: rbPrimary,
      companionPose: rbCompanion,
      cameraPosition: rbCam.cameraPosition,
      cameraTarget: rbCam.cameraTarget,
      roadRef: 'int-central-roundabout',
    },
    make(12, 'flyover', '12. Flyover', 'grade_separated', 'Elevated 4-lane Central Flyover Viaduct above roundabout.', 'flyover-main-viaduct', 0.48, 0, 0.51, 0),
    make(13, 'underpass', '13. Underpass', 'grade_separated', 'Concrete Cyber-Gate vehicular underpass beneath CBD Boulevard.', 'sec-underpass-tube', 0.46, 0, 0.5, 0),
    make(14, 'tunnel', '14. Tunnel', 'grade_separated', 'Kailasagiri bored mountain ridge tunnel with interior lighting.', 'tunnel-kailasagiri', 0.25, 0, 0.35, 1, 'clear', 24, 9),
    make(15, 'steep_downhill', '15. Steep Downhill Road', 'mountain', 'Steep descending grade down Kailasagiri Eastern ridge.', 'hill-scenic-drive', 0.72, 0, 0.75, 0),
    make(16, 'steep_uphill', '16. Steep Uphill Road', 'mountain', 'Steep ascending mountain climb with roadside crash barriers.', 'hill-scenic-drive', 0.14, 0, 0.17, 0),
    make(17, 'mountain_hairpin', '17. Mountain Hairpin Bend', 'mountain', 'Tight elevated mountain switchback with double-yellow no-passing line.', 'hill-scenic-drive', 0.34, 0, 0.38, 1),
    make(18, 'narrow_residential', '18. Narrow Residential Street', 'urban', 'Lotus Villa 8.5m narrow connecting street with speed-breakers.', 'conn-villa-lane', 0.45, 0, 0.49, 1),
    make(19, 'wet_asphalt', '19. Wet Asphalt Road', 'highway', 'NH-65 Expressway under light rain with reduced tire grip & specular reflections.', 'nh-main-corridor', 0.36, 1, 0.38, 1, 'light_rain'),
    make(20, 'central_divider', '20. Road with Central Divider', 'highway', '8-lane NH-65 divided carriageway with raised central median & U-turn bay.', 'nh-main-corridor', 0.45, 0, 0.47, 4),
    make(21, 'multilevel_crossing', '21. Multi-Level Road Crossing', 'grade_separated', 'Cyber-Towers Cross Overpass spanning above CBD & NH-65 corridors.', 'flyover-cross-overpass', 0.46, 0, 0.5, 2),
    make(22, 'curved_highway_ramp', '22. Curved Highway Ramp', 'curved', 'Elevated sweeping loop exit ramp descending from Central Flyover.', 'flyover-ramp-east', 0.38, 0, 0.48, 0),
    {
      index: 23,
      id: 'parking_area',
      title: '23. Parking Area',
      category: 'parking',
      description: 'Central Mall paved parking plaza with marked stalls, wheel stops & road driveway.',
      weatherPreset: 'clear',
      primaryPose: parkPrimary,
      companionPose: parkCompanion,
      cameraPosition: parkCam.cameraPosition,
      cameraTarget: parkCam.cameraTarget,
      roadRef: 'park-mall-plaza',
    },
    make(24, 'lane_change', '24. Lane-Change Scenario', 'highway', 'Adjacent multi-lane positions along 8-lane NH-65 Expressway.', 'nh-main-corridor', 0.28, 0, 0.295, 2),
    make(25, 'road_split_merge', '25. Road Split & Merge Scenario', 'highway', 'West Loop flyover split & service road merge corridor.', 'flyover-ramp-west', 0.42, 0, 0.65, 0),
  ];

  return cachedScenarios;
}
