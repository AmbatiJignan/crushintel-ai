import * as THREE from 'three';
import {
  getRoadLanePose,
  ROAD_SEGMENTS,
} from '../city/RoadNetworkData';
import { getDrivableSurfaceInfo } from '../city/SurfaceGrip';
import type { WeatherPresetId } from '../city/CityConfig';
import { VEHICLE_CATALOG } from '../vehicles/VehicleCatalog';
import type {
  ReconstructionPayload,
  TimelinePhaseName,
  TimelineStageSpec,
  VehicleReconstructionSpec,
} from '../types/reconstruction';

export interface VehiclePoseFrame {
  vehicleId: 'vehicle_a' | 'vehicle_b';
  model: 'toyota_fortuner' | 'mercedes_gls_580';
  displayName: string;
  position: [number, number, number];
  yaw: number;
  pitch: number;
  chassisPitchRad: number;
  wheelSpinRad: number;
  steerRad: number;
  isBraking: boolean;
  isReversing: boolean;
  hazardOn: boolean;
  displaySpeedKmh: number;
  damageCount: number;
  primaryDamageZone: string | null;
  highlightDamage: boolean;
}

export interface ReconstructionFrameState {
  timeS: number;
  durationS: number;
  phase: TimelinePhaseName;
  phaseLabel: string;
  collisionPoint: [number, number, number];
  collisionYaw: number;
  impactActive: boolean;
  impactPulse01: number;
  damageActive: boolean;
  minClearanceM: number;
  vehicles: {
    vehicle_a: VehiclePoseFrame;
    vehicle_b: VehiclePoseFrame;
  };
  trajectoryA: [number, number, number][];
  trajectoryB: [number, number, number][];
  skidTrailPoints: [number, number, number][];
  roadLengthM: number;
}

export interface PrecomputedReconstructionContext {
  durationS: number;
  stages: TimelineStageSpec[];
  roadId: string;
  roadLen: number;
  weather: WeatherPresetId;
  impactType: string;
  specA: VehicleReconstructionSpec;
  specB: VehicleReconstructionSpec;
  sharedCollT: number;
  collisionCenter: { x: number; y: number; z: number; yaw: number; pitch: number };
  tPreStart: number;
  tCollStart: number;
  tCollEnd: number;
  tPostEnd: number;
  trajectoryA: [number, number, number][];
  trajectoryB: [number, number, number][];
  skidTrailPoints: [number, number, number][];
}

const DEFAULT_DURATION_S = 10.0;

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = THREE.MathUtils.clamp((x - edge0) / Math.max(0.0001, edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function lerpAngle(a: number, b: number, t: number): number {
  let diff = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return a + diff * t;
}

function mapWeatherPreset(weatherValue: string | null | undefined): WeatherPresetId {
  const w = (weatherValue || '').toLowerCase();
  if (w.includes('heavy') || w.includes('storm') || w.includes('monsoon')) {
    return 'heavy_rain';
  }
  if (w.includes('rain') || w.includes('wet')) {
    return 'light_rain';
  }
  if (w.includes('fog') || w.includes('mist')) {
    return 'light_fog';
  }
  if (w.includes('cloud') || w.includes('overcast')) {
    return 'cloudy';
  }
  return 'clear';
}

export function getScaledTimelineStages(
  payload: ReconstructionPayload,
  durationOverrideS?: number,
): { stages: TimelineStageSpec[]; durationS: number } {
  const baseStages = payload.timeline;
  const baseDuration =
    baseStages.length > 0 ? baseStages[baseStages.length - 1].t_end_s : DEFAULT_DURATION_S;
  if (!durationOverrideS || Math.abs(durationOverrideS - baseDuration) < 0.05) {
    return { stages: baseStages, durationS: baseDuration };
  }
  const scale = durationOverrideS / Math.max(1.0, baseDuration);
  const scaled = baseStages.map((s, idx) => ({
    ...s,
    t_start_s: Number((s.t_start_s * scale).toFixed(2)),
    t_end_s:
      idx === baseStages.length - 1
        ? durationOverrideS
        : Number((s.t_end_s * scale).toFixed(2)),
  }));
  return { stages: scaled, durationS: durationOverrideS };
}

export function applyScenarioSelection(
  payload: ReconstructionPayload,
  scenarioId: string,
): ReconstructionPayload {
  const cand = payload.scenario_candidates?.find((c) => c.scenario_id === scenarioId);
  if (!cand || cand.vehicles.length < 2) return payload;
  return {
    ...payload,
    selected_scenario_id: cand.scenario_id,
    vehicles: cand.vehicles,
    collision: cand.collision,
    unknown_parameters: cand.unknown_parameters,
    is_illustrative_only: cand.is_illustrative,
  };
}

function getSafeRoadPose(
  roadId: string,
  t: number,
  laneIndex: number,
  weather: WeatherPresetId,
  lateralOffsetM = 0,
) {
  const clampedT = THREE.MathUtils.clamp(t, 0.03, 0.97);
  const direct =
    getRoadLanePose(roadId, clampedT, laneIndex) ??
    getRoadLanePose('art-west-avenue', clampedT, 0);
  if (!direct) {
    return {
      x: 0,
      y: 0,
      z: (clampedT - 0.5) * 120,
      yaw: 0,
      pitch: 0,
    };
  }
  const rightX = Math.cos(direct.yaw);
  const rightZ = -Math.sin(direct.yaw);
  const px = direct.x + rightX * lateralOffsetM;
  const pz = direct.z + rightZ * lateralOffsetM;
  const surface = getDrivableSurfaceInfo(px, pz, direct.y, weather);
  return {
    x: px,
    y: Number.isFinite(surface.elevation) ? Math.max(direct.y, surface.elevation) : direct.y,
    z: pz,
    yaw: direct.yaw,
    pitch: direct.pitch,
  };
}

/**
 * Compute oriented planar clearance and push-apart vector between two vehicles so their
 * chassis bounding boxes never pass through each other during collision or resting stages.
 */
export function resolveVehicleSeparation(
  posA: [number, number, number],
  yawA: number,
  lenA: number,
  widA: number,
  posB: [number, number, number],
  yawB: number,
  lenB: number,
  widB: number,
  marginM = 0.08,
): { posA: [number, number, number]; posB: [number, number, number]; clearanceM: number } {
  const dx = posB[0] - posA[0];
  const dz = posB[2] - posA[2];
  const dist = Math.hypot(dx, dz);

  const ux = dist > 0.0001 ? dx / dist : Math.sin(yawB);
  const uz = dist > 0.0001 ? dz / dist : Math.cos(yawB);

  const fwdAx = Math.sin(yawA);
  const fwdAz = Math.cos(yawA);
  const rgtAx = Math.cos(yawA);
  const rgtAz = -Math.sin(yawA);
  const extentA =
    Math.abs(ux * fwdAx + uz * fwdAz) * (lenA * 0.5) +
    Math.abs(ux * rgtAx + uz * rgtAz) * (widA * 0.5);

  const fwdBx = Math.sin(yawB);
  const fwdBz = Math.cos(yawB);
  const rgtBx = Math.cos(yawB);
  const rgtBz = -Math.sin(yawB);
  const extentB =
    Math.abs(ux * fwdBx + uz * fwdBz) * (lenB * 0.5) +
    Math.abs(ux * rgtBx + uz * rgtBz) * (widB * 0.5);

  const requiredDist = extentA + extentB + marginM;
  const clearance = dist - requiredDist;

  if (clearance < 0) {
    const push = -clearance * 0.52;
    return {
      posA: [posA[0] - ux * push, posA[1], posA[2] - uz * push],
      posB: [posB[0] + ux * push, posB[1], posB[2] + uz * push],
      clearanceM: 0,
    };
  }
  return { posA, posB, clearanceM: clearance };
}

function estimateRoadSegmentLength(roadId: string): number {
  const seg = ROAD_SEGMENTS.find((s) => s.id === roadId);
  if (!seg || seg.points.length < 2) return 140;
  let total = 0;
  for (let i = 1; i < seg.points.length; i++) {
    const [x1, y1, z1] = seg.points[i - 1];
    const [x2, y2, z2] = seg.points[i];
    total += Math.hypot(x2 - x1, y2 - y1, z2 - z1);
  }
  return Math.max(40, total);
}

function computeSideApproachPoint(
  centerX: number,
  centerY: number,
  centerZ: number,
  baseYaw: number,
  yawOffsetRad: number,
  signedOffsetAlongApproachM: number,
  lateralM: number,
  weather: WeatherPresetId,
) {
  const approachYaw = baseYaw + yawOffsetRad;
  const fwdX = Math.sin(approachYaw);
  const fwdZ = Math.cos(approachYaw);
  const rgtX = Math.cos(approachYaw);
  const rgtZ = -Math.sin(approachYaw);
  const px = centerX + fwdX * signedOffsetAlongApproachM + rgtX * lateralM;
  const pz = centerZ + fwdZ * signedOffsetAlongApproachM + rgtZ * lateralM;
  const surface = getDrivableSurfaceInfo(px, pz, centerY, weather);
  return {
    x: px,
    y: Number.isFinite(surface.elevation) ? Math.max(centerY, surface.elevation) : centerY,
    z: pz,
    yaw: approachYaw,
    pitch: 0,
  };
}

function interpolateVehicleAlongTimeline(
  spec: VehicleReconstructionSpec,
  impactType: string,
  collisionCenter: { x: number; y: number; z: number; yaw: number; pitch: number },
  roadId: string,
  roadLen: number,
  sharedCollisionT: number,
  weather: WeatherPresetId,
  timeS: number,
  tPreStart: number,
  tCollStart: number,
  tCollEnd: number,
  tPostEnd: number,
) {
  const anchor = spec.motion_anchor;
  const hasPhysicsAnchors =
    typeof anchor.start_dist_m === 'number' &&
    typeof anchor.collision_dist_m === 'number' &&
    typeof anchor.final_dist_m === 'number' &&
    (Math.abs(anchor.start_dist_m) > 0.01 || Math.abs(anchor.collision_dist_m) > 0.01);

  const approachMode =
    anchor.approach_mode ??
    ((impactType === 'side_impact' || impactType === 't_bone' || impactType === 'intersection_collision' || impactType === 'front_to_side') &&
    Math.abs(anchor.yaw_offset_rad) > 0.35
      ? 'crossing_road'
      : 'along_lane');

  const uPre = smoothstep(tPreStart, tCollStart, timeS);
  const uPost = smoothstep(tCollEnd, tPostEnd, timeS);
  const isMovingPre = timeS > tPreStart && timeS < tCollStart;
  const isMovingPost = timeS > tCollEnd && timeS < tPostEnd;

  // Suspension pitch dynamics: gentle nose-dive under braking + damped impulse compression at contact
  let chassisPitch = 0;
  if (isMovingPre && timeS > (tPreStart + tCollStart) * 0.45) {
    chassisPitch = 0.018 * Math.sin(uPre * Math.PI);
  }
  if (timeS >= tCollStart && timeS <= tCollStart + 0.55) {
    const dtCol = timeS - tCollStart;
    chassisPitch = 0.036 * Math.exp(-dtCol * 6.5) * Math.sin(dtCol * 22.0);
  }

  // Crossing road approach (T-bone, intersection, front-to-side, angled)
  if (approachMode === 'crossing_road') {
    const startDist = hasPhysicsAnchors ? (anchor.start_dist_m as number) : -19.0;
    const strikerHalfLen = VEHICLE_CATALOG[spec.model].length * 0.5;
    const contactOffset = hasPhysicsAnchors
      ? (anchor.collision_dist_m as number)
      : -(strikerHalfLen + 1.05);
    const restOffset = hasPhysicsAnchors ? (anchor.final_dist_m as number) : contactOffset + 0.65;

    let signedOffset = startDist;
    if (timeS < tPreStart) signedOffset = startDist;
    else if (timeS <= tCollStart) signedOffset = lerp(startDist, contactOffset, uPre);
    else if (timeS <= tCollEnd) signedOffset = contactOffset;
    else if (timeS <= tPostEnd) signedOffset = lerp(contactOffset, restOffset, uPost);
    else signedOffset = restOffset;

    const sidePose = computeSideApproachPoint(
      collisionCenter.x,
      collisionCenter.y,
      collisionCenter.z,
      collisionCenter.yaw,
      anchor.yaw_offset_rad,
      signedOffset,
      0,
      weather,
    );
    const wheelRadius = VEHICLE_CATALOG[spec.model].wheelRadius;
    const travelDist = Math.abs(signedOffset - startDist);
    const postDrift = anchor.post_yaw_drift_rad ?? 0.14;
    return {
      x: sidePose.x,
      y: sidePose.y,
      z: sidePose.z,
      yaw: sidePose.yaw + uPost * postDrift,
      pitch: 0,
      chassisPitch,
      wheelSpinRad: travelDist / Math.max(0.25, wheelRadius),
      steerRad: isMovingPost ? postDrift * 0.6 : 0,
      isBraking: timeS >= (tPreStart + tCollStart) * 0.5 && timeS <= tPostEnd + 0.3,
      moving: isMovingPre || isMovingPost,
    };
  }

  // Along-lane, lane-change, or stationary motion anchored to the road spline
  let startDistM = -20.0;
  let collDistM = -2.6;
  let finalDistM = -1.2;

  if (hasPhysicsAnchors) {
    startDistM = anchor.start_dist_m as number;
    collDistM = anchor.collision_dist_m as number;
    finalDistM = anchor.final_dist_m as number;
  } else {
    const isLead =
      impactType === 'rear_end'
        ? Math.abs(anchor.t_collision - anchor.t_initial) < 0.02
        : false;
    const isHeadOnB = impactType === 'head_on' && spec.vehicle_id === 'vehicle_b';
    if (impactType === 'rear_end') {
      if (isLead) {
        startDistM = 2.6;
        collDistM = 2.6;
        finalDistM = 6.2;
      } else {
        startDistM = -22.0;
        collDistM = -2.6;
        finalDistM = -0.8;
      }
    } else if (impactType === 'head_on') {
      if (isHeadOnB) {
        startDistM = 22.0;
        collDistM = 2.6;
        finalDistM = 4.2;
      } else {
        startDistM = -22.0;
        collDistM = -2.6;
        finalDistM = -4.2;
      }
    } else if (impactType === 'side_impact') {
      startDistM = -18.0;
      collDistM = 0.0;
      finalDistM = 3.2;
    } else {
      startDistM = spec.vehicle_id === 'vehicle_a' ? -14.0 : -12.0;
      collDistM = spec.vehicle_id === 'vehicle_a' ? -3.0 : 3.0;
      finalDistM = collDistM;
    }
  }

  let distOffsetM = startDistM;
  if (timeS < tPreStart) distOffsetM = startDistM;
  else if (timeS <= tCollStart) distOffsetM = lerp(startDistM, collDistM, uPre);
  else if (timeS <= tCollEnd) distOffsetM = collDistM;
  else if (timeS <= tPostEnd) distOffsetM = lerp(collDistM, finalDistM, uPost);
  else distOffsetM = finalDistM;

  // Lateral lane-change merge or post-impact lateral push
  const startLat = anchor.lateral_offset_m;
  const colLat =
    approachMode === 'lane_change'
      ? startLat - (anchor.post_lateral_drift_m ? Math.sign(anchor.post_lateral_drift_m) * 1.4 : 0)
      : startLat;
  const postLat = startLat + (anchor.post_lateral_drift_m ?? 0);

  let latOffset = startLat;
  if (approachMode === 'lane_change') {
    if (timeS < tPreStart) latOffset = startLat;
    else if (timeS <= tCollStart) latOffset = lerp(startLat, colLat, uPre);
    else if (timeS <= tCollEnd) latOffset = colLat;
    else if (timeS <= tPostEnd) latOffset = lerp(colLat, startLat + (anchor.post_lateral_drift_m ?? 0), uPost);
    else latOffset = startLat + (anchor.post_lateral_drift_m ?? 0);
  } else if (timeS > tCollEnd) {
    latOffset = lerp(startLat, postLat, uPost);
  }

  const tParam = THREE.MathUtils.clamp(
    sharedCollisionT + distOffsetM / Math.max(40, roadLen),
    0.03,
    0.97,
  );
  const pose = getSafeRoadPose(
    anchor.road_id || roadId,
    tParam,
    anchor.lane_index,
    weather,
    latOffset,
  );

  // Taper merge yaw smoothly back toward lane heading post-impact
  const baseYaw = pose.yaw + anchor.yaw_offset_rad;
  const postYawDrift = anchor.post_yaw_drift_rad ?? (
    impactType === 'head_on'
      ? (spec.vehicle_id === 'vehicle_a' ? 0.12 : -0.14)
      : (spec.vehicle_id === 'vehicle_a' ? 0.04 : -0.05)
  );
  const isHeadOnOpp = Math.abs(anchor.yaw_offset_rad) > 2.4;
  const travelDist = Math.abs(distOffsetM - startDistM);
  const wheelRadius = VEHICLE_CATALOG[spec.model].wheelRadius;
  const stationaryVeh = approachMode === 'stationary' && timeS <= tCollStart;

  return {
    x: pose.x,
    y: pose.y,
    z: pose.z,
    yaw: baseYaw + uPost * postYawDrift,
    pitch: pose.pitch * (isHeadOnOpp ? -1 : 1),
    chassisPitch,
    wheelSpinRad: stationaryVeh ? 0 : travelDist / Math.max(0.25, wheelRadius),
    steerRad: isMovingPost ? postYawDrift * 0.55 : approachMode === 'lane_change' && isMovingPre ? anchor.yaw_offset_rad * 0.45 : 0,
    isBraking: timeS >= (tPreStart + tCollStart) * 0.5 && timeS <= tPostEnd + 0.3,
    moving: !stationaryVeh && (isMovingPre || isMovingPost),
  };
}

/**
 * Precompute static road, trajectory ribbons, and skid marks once per payload/scenario/duration
 * change so per-frame animation stays light (~26x fewer road-curve queries inside useFrame).
 */
export function precomputeReconstructionContext(
  payload: ReconstructionPayload,
  durationOverrideS?: number,
): PrecomputedReconstructionContext {
  const { stages, durationS } = getScaledTimelineStages(payload, durationOverrideS);
  const stagePre = stages.find((s) => s.phase === 'PRE_IMPACT');
  const stageColl = stages.find((s) => s.phase === 'COLLISION');
  const stagePost = stages.find((s) => s.phase === 'POST_IMPACT');
  const tPreStart = stagePre?.t_start_s ?? durationS * 0.15;
  const tCollStart = stageColl?.t_start_s ?? durationS * 0.40;
  const tCollEnd = stageColl?.t_end_s ?? durationS * 0.55;
  const tPostEnd = stagePost?.t_end_s ?? durationS * 0.70;

  const roadId = payload.collision.road_id || payload.road_scene.road_id.value || 'art-nw-cbd';
  const roadLen = estimateRoadSegmentLength(roadId);
  const weather = mapWeatherPreset(payload.road_scene.weather.value);
  const impactType = payload.collision.impact_type.value || 'undetermined_illustrative';
  const specA = payload.vehicles.find((v) => v.vehicle_id === 'vehicle_a') ?? payload.vehicles[0];
  const specB = payload.vehicles.find((v) => v.vehicle_id === 'vehicle_b') ?? payload.vehicles[1];
  const sharedCollT = payload.collision.collision_t;
  const collisionCenter = getSafeRoadPose(
    roadId,
    sharedCollT,
    specA.motion_anchor.lane_index,
    weather,
    specA.motion_anchor.lateral_offset_m,
  );

  const catA = VEHICLE_CATALOG[specA.model];
  const catB = VEHICLE_CATALOG[specB.model];

  const trajectoryA: [number, number, number][] = [];
  const trajectoryB: [number, number, number][] = [];
  const samples = 24;
  for (let i = 0; i <= samples; i++) {
    const ts = (i / samples) * tPostEnd;
    const sA = interpolateVehicleAlongTimeline(
      specA, impactType, collisionCenter, roadId, roadLen, sharedCollT, weather, ts,
      tPreStart, tCollStart, tCollEnd, tPostEnd,
    );
    const sB = interpolateVehicleAlongTimeline(
      specB, impactType, collisionCenter, roadId, roadLen, sharedCollT, weather, ts,
      tPreStart, tCollStart, tCollEnd, tPostEnd,
    );
    const sepSample = resolveVehicleSeparation(
      [sA.x, sA.y, sA.z], sA.yaw, catA.length, catA.width,
      [sB.x, sB.y, sB.z], sB.yaw, catB.length, catB.width, 0.08,
    );
    trajectoryA.push([sepSample.posA[0], sepSample.posA[1] + 0.08, sepSample.posA[2]]);
    trajectoryB.push([sepSample.posB[0], sepSample.posB[1] + 0.08, sepSample.posB[2]]);
  }

  const skidTrailPoints: [number, number, number][] = [];
  const skidM = payload.collision.skid_length_m.value;
  if (typeof skidM === 'number' && skidM > 0.5) {
    const owner = payload.collision.skid_owner.value;
    const skidSpec = owner === 'DRIVER_A' || owner === 'VEHICLE_A' ? specA : specB;
    const tDelta = THREE.MathUtils.clamp(skidM / roadLen, 0.008, 0.45);
    const dirSign = Math.sign(skidSpec.motion_anchor.t_collision - skidSpec.motion_anchor.t_initial || 1);
    const tEnd = skidSpec.motion_anchor.t_collision;
    const tStart = THREE.MathUtils.clamp(tEnd - dirSign * tDelta, 0.02, 0.98);
    for (let i = 0; i <= 10; i++) {
      const p = getSafeRoadPose(
        roadId,
        lerp(tStart, tEnd, i / 10),
        skidSpec.motion_anchor.lane_index,
        weather,
        skidSpec.motion_anchor.lateral_offset_m,
      );
      skidTrailPoints.push([p.x, p.y + 0.04, p.z]);
    }
  }

  return {
    durationS,
    stages,
    roadId,
    roadLen,
    weather,
    impactType,
    specA,
    specB,
    sharedCollT,
    collisionCenter,
    tPreStart,
    tCollStart,
    tCollEnd,
    tPostEnd,
    trajectoryA,
    trajectoryB,
    skidTrailPoints,
  };
}

export function computeReconstructionFrame(
  payload: ReconstructionPayload,
  rawTimeS: number,
  durationOverrideS?: number,
  precomputed?: PrecomputedReconstructionContext,
): ReconstructionFrameState {
  const ctx = precomputed ?? precomputeReconstructionContext(payload, durationOverrideS);
  const timeS = THREE.MathUtils.clamp(rawTimeS, 0, ctx.durationS);

  const currentStage =
    ctx.stages.find((s) => timeS >= s.t_start_s && timeS <= s.t_end_s) ??
    ctx.stages[ctx.stages.length - 1] ?? {
      phase: 'INITIAL_SCENE' as TimelinePhaseName,
      label: 'Stage 1 — Scene Introduction',
    };

  const rawA = interpolateVehicleAlongTimeline(
    ctx.specA, ctx.impactType, ctx.collisionCenter, ctx.roadId, ctx.roadLen, ctx.sharedCollT,
    ctx.weather, timeS, ctx.tPreStart, ctx.tCollStart, ctx.tCollEnd, ctx.tPostEnd,
  );
  const rawB = interpolateVehicleAlongTimeline(
    ctx.specB, ctx.impactType, ctx.collisionCenter, ctx.roadId, ctx.roadLen, ctx.sharedCollT,
    ctx.weather, timeS, ctx.tPreStart, ctx.tCollStart, ctx.tCollEnd, ctx.tPostEnd,
  );

  const catA = VEHICLE_CATALOG[ctx.specA.model];
  const catB = VEHICLE_CATALOG[ctx.specB.model];

  const resolved = resolveVehicleSeparation(
    [rawA.x, rawA.y, rawA.z], rawA.yaw, catA.length, catA.width,
    [rawB.x, rawB.y, rawB.z], rawB.yaw, catB.length, catB.width, 0.08,
  );

  const speedA =
    ctx.specA.speed_pre_braking_kmh.value?.nominal ??
    ctx.specA.speed_claimed_kmh.value ??
    0;
  const speedB =
    ctx.specB.speed_pre_braking_kmh.value?.nominal ??
    ctx.specB.speed_claimed_kmh.value ??
    0;

  const isPostCollision = timeS >= ctx.tCollStart && ctx.impactType !== 'undetermined_illustrative';
  const impactActive =
    ctx.impactType !== 'undetermined_illustrative' &&
    timeS >= ctx.tCollStart &&
    timeS <= ctx.tCollEnd;
  const impactPulse01 = impactActive
    ? Math.sin(
        THREE.MathUtils.clamp((timeS - ctx.tCollStart) / Math.max(0.05, ctx.tCollEnd - ctx.tCollStart), 0, 1) *
          Math.PI,
      )
    : 0;

  return {
    timeS,
    durationS: ctx.durationS,
    phase: currentStage.phase,
    phaseLabel: currentStage.label,
    collisionPoint: [ctx.collisionCenter.x, ctx.collisionCenter.y + 0.06, ctx.collisionCenter.z],
    collisionYaw: lerpAngle(rawA.yaw, rawB.yaw, 0.5),
    impactActive,
    impactPulse01,
    damageActive: timeS >= ctx.tCollStart,
    minClearanceM: resolved.clearanceM,
    vehicles: {
      vehicle_a: {
        vehicleId: 'vehicle_a',
        model: ctx.specA.model,
        displayName: ctx.specA.display_name,
        position: resolved.posA,
        yaw: rawA.yaw,
        pitch: rawA.pitch,
        chassisPitchRad: rawA.chassisPitch,
        wheelSpinRad: rawA.wheelSpinRad,
        steerRad: rawA.steerRad,
        isBraking: rawA.isBraking,
        isReversing: false,
        hazardOn: isPostCollision,
        displaySpeedKmh: rawA.moving ? (timeS > ctx.tCollEnd ? speedA * 0.25 : speedA) : 0,
        damageCount: ctx.specA.damage_observations.length,
        primaryDamageZone:
          ctx.specA.damage_observations.find(
            (d) => d.damage_zone !== 'none_visible' && d.damage_zone !== 'unclear',
          )?.damage_zone ?? null,
        highlightDamage: currentStage.phase === 'DAMAGE_INSPECTION' || timeS >= ctx.tCollStart,
      },
      vehicle_b: {
        vehicleId: 'vehicle_b',
        model: ctx.specB.model,
        displayName: ctx.specB.display_name,
        position: resolved.posB,
        yaw: rawB.yaw,
        pitch: rawB.pitch,
        chassisPitchRad: rawB.chassisPitch,
        wheelSpinRad: rawB.wheelSpinRad,
        steerRad: rawB.steerRad,
        isBraking: rawB.isBraking,
        isReversing: false,
        hazardOn: isPostCollision,
        displaySpeedKmh: rawB.moving ? (timeS > ctx.tCollEnd ? speedB * 0.25 : speedB) : 0,
        damageCount: ctx.specB.damage_observations.length,
        primaryDamageZone:
          ctx.specB.damage_observations.find(
            (d) => d.damage_zone !== 'none_visible' && d.damage_zone !== 'unclear',
          )?.damage_zone ?? null,
        highlightDamage: currentStage.phase === 'DAMAGE_INSPECTION' || timeS >= ctx.tCollStart,
      },
    },
    trajectoryA: ctx.trajectoryA,
    trajectoryB: ctx.trajectoryB,
    skidTrailPoints: ctx.skidTrailPoints,
    roadLengthM: ctx.roadLen,
  };
}
