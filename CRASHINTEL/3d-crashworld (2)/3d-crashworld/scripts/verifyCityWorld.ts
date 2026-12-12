import assert from 'node:assert/strict';
import { getCityBuildings } from '../src/city/BuildingLayoutData.ts';
import {
  getRacingCheckpoints,
  getRacingCircuitCurve,
  getRacingCircuitProximity,
} from '../src/city/RacingCircuitData.ts';
import {
  CENTRAL_ROUNDABOUT,
  getGroundRoadProximity,
  getPrecomputedRoadCurves,
  getRoadLanePose,
  GORE_TAPERS,
  INTERSECTION_NODES,
  isPointClearOfAllRoads,
  PARKING_AREAS,
  PLAYABLE_CITY_RADIUS,
  ROAD_SEGMENTS,
  ROUNDABOUT_DEFS,
} from '../src/city/RoadNetworkData.ts';
import {
  CITY_DESTINATIONS,
  computeRoadRoute,
  getRoadNavigationGraph,
} from '../src/city/RoadNavigation.ts';
import { getRoadScenarios } from '../src/city/RoadScenarios.ts';
import {
  getDrivableSurfaceInfo,
  getRoadBoundaryContainment,
} from '../src/city/SurfaceGrip.ts';
import {
  getTerrainHeight,
  getWaterCarvingDepth,
  WATER_SURFACE_Y,
} from '../src/city/TerrainHeight.ts';
import {
  applyScenarioSelection,
  computeReconstructionFrame,
  getScaledTimelineStages,
  precomputeReconstructionContext,
  resolveVehicleSeparation,
} from '../src/reconstruction/ReconstructionTimeline.ts';
import { mapDamageToVehicle } from '../src/reconstruction/DamageMappingEngine.ts';
import {
  computeZoneCameraOffset,
  getVehicleAxes,
  VEHICLE_GLB_CONVENTIONS,
  vehicleLocalToWorld,
} from '../src/reconstruction/VehicleOrientationHelper.ts';
import type { ReconstructionPayload } from '../src/types/reconstruction.ts';
import { getCityVegetation } from '../src/city/VegetationData.ts';
import {
  createInitialVehicleState,
  recoverVehicleToNearestRoad,
  stepVehiclePhysics,
} from '../src/physics/VehiclePhysics.ts';
import {
  DRIVING_SPAWN_POINTS,
  VEHICLE_CATALOG,
} from '../src/vehicles/VehicleCatalog.ts';

console.log('Running CRASHINTEL AI 3D City Validation Suite...');

// 1. Terrain Heightfield Validation across 3000m x 3000m
let maxH = -Infinity;
let minH = Infinity;
let waterSamples = 0;
for (let x = -1450; x <= 1450; x += 50) {
  for (let z = -1450; z <= 1450; z += 50) {
    const h = getTerrainHeight(x, z);
    assert.ok(Number.isFinite(h), `Non-finite terrain height at (${x}, ${z})`);
    if (h > maxH) maxH = h;
    if (h < minH) minH = h;
    if (h < WATER_SURFACE_Y) waterSamples++;
  }
}
assert.ok(maxH > 45, `Expected perimeter hills > 45m, got ${maxH.toFixed(2)}m`);
assert.ok(minH < WATER_SURFACE_Y, `Expected carved water beds < ${WATER_SURFACE_Y}m`);
assert.ok(waterSamples > 20, `Expected significant lake/river area, got ${waterSamples} grid cells`);
console.log(
  `[PASS] Terrain heightfield verified: range [${minH.toFixed(2)}m, ${maxH.toFixed(2)}m], ${waterSamples} underwater cells.`
);

// 2. Road Network, Flyover, Bridge, Roundabout & Intersection Validation
const curves = getPrecomputedRoadCurves();
assert.ok(curves.length >= 22, `Expected >= 22 road segments, got ${curves.length}`);

const roadIds = new Set(ROAD_SEGMENTS.map((r) => r.id));
for (const node of INTERSECTION_NODES) {
  for (const rid of node.connectedRoadIds) {
    assert.ok(
      roadIds.has(rid),
      `Intersection ${node.id} references missing road ${rid}`
    );
  }
}

let groundRoadErrors = 0;
let elevatedRoadCount = 0;
for (const { def, samples } of curves) {
  for (const pt of samples) {
    assert.ok(
      Number.isFinite(pt.x) && Number.isFinite(pt.y) && Number.isFinite(pt.z),
      `Non-finite point on road ${def.id}`
    );
  }
  if (def.isElevated) {
    elevatedRoadCount++;
    const mid = samples[Math.floor(samples.length / 2)];
    const terrainY = getTerrainHeight(mid.x, mid.z);
    assert.ok(
      mid.y > terrainY + 2.5,
      `Elevated road ${def.id} mid-span (${mid.y.toFixed(2)}m) too close to terrain (${terrainY.toFixed(2)}m)`
    );
  } else if (!def.isUnderpass && !def.isTunnel) {
    // Check mid-segment terrain-to-road flush alignment
    for (let i = 1; i < samples.length - 1; i += 3) {
      const pt = samples[i];
      const prox = getGroundRoadProximity(pt.x, pt.z, 0);
      const tH = getTerrainHeight(pt.x, pt.z);
      if (Math.abs(pt.y - tH) > 1.2 && prox.distance <= 0) {
        groundRoadErrors++;
      }
    }
  }
}
assert.equal(groundRoadErrors, 0, `Found ${groundRoadErrors} ground road elevation mismatches`);
assert.ok(elevatedRoadCount >= 5, `Expected >= 5 elevated flyover/ramp/bridge structures`);
assert.ok(CENTRAL_ROUNDABOUT.outerRadius > CENTRAL_ROUNDABOUT.innerRadius);
console.log(
  `[PASS] Road network verified: ${curves.length} continuous curves, ${INTERSECTION_NODES.length} intersections, ${elevatedRoadCount} elevated structures.`
);

// 3. Building Placement, Archetypes & Zero Road/Building Overlap Validation
const buildings = getCityBuildings();
assert.ok(buildings.length >= 120, `Expected >= 120 buildings, got ${buildings.length}`);

const archetypes = new Set(buildings.map((b) => b.archetype));
const requiredArchetypes = [
  'signature_spire',
  'glass_skyscraper',
  'it_park_twin',
  'shopping_mall',
  'commercial_retail',
  'hotel_tower',
  'highrise_apartment',
  'midrise_apartment',
  'indian_house',
  'hospital',
  'school_campus',
  'transit_terminal',
  'petrol_station',
  'government_bhavan',
  'fire_station',
  'police_station',
  'warehouse',
  'factory',
];
for (const req of requiredArchetypes) {
  assert.ok(archetypes.has(req as never), `Missing required building archetype: ${req}`);
}

let roadOverlapCount = 0;
let waterOverlapCount = 0;
for (const b of buildings) {
  assert.ok(Number.isFinite(b.y), `Building ${b.id} has non-finite elevation`);
  const clearance = Math.max(b.width, b.depth) * 0.42;
  if (!isPointClearOfAllRoads(b.x, b.z, clearance)) {
    roadOverlapCount++;
  }
  if (getWaterCarvingDepth(b.x, b.z) > 0.35) {
    waterOverlapCount++;
  }
}
assert.equal(roadOverlapCount, 0, `Found ${roadOverlapCount} buildings overlapping roads`);
assert.equal(waterOverlapCount, 0, `Found ${waterOverlapCount} buildings inside water bodies`);
console.log(
  `[PASS] Buildings verified: ${buildings.length} buildings across ${archetypes.size} distinct archetypes, 0 road/water overlaps.`
);

// 4. Vegetation Road & Water Clearance Check
const veg = getCityVegetation();
const allTrees = [...veg.neemTrees, ...veg.palmTrees, ...veg.banyanTrees];
assert.ok(allTrees.length >= 600, `Expected >= 600 trees, got ${allTrees.length}`);
let treeConflicts = 0;
for (const t of allTrees) {
  if (!isPointClearOfAllRoads(t.x, t.z, 0.8) || getWaterCarvingDepth(t.x, t.z) > 0.3) {
    treeConflicts++;
  }
}
assert.equal(treeConflicts, 0, `Found ${treeConflicts} trees inside roads or deep water`);
console.log(
  `[PASS] Vegetation verified: ${veg.neemTrees.length} Neem, ${veg.palmTrees.length} Palm, ${veg.banyanTrees.length} Banyan trees, ${veg.medianShrubs.length} median shrubs (0 conflicts).`
);

// 5. Racing Circuit, Surface Grip & Elevated Flyover Deck Continuity
const circuitCurve = getRacingCircuitCurve();
const circuitLen = circuitCurve.getLength();
const checkpoints = getRacingCheckpoints();
assert.ok(circuitLen > 1800, `Expected racing circuit > 1800m, got ${circuitLen.toFixed(0)}m`);
assert.equal(checkpoints.length, 8);
const startCp = checkpoints[0];
const trackSurf = getDrivableSurfaceInfo(
  startCp.position.x,
  startCp.position.z,
  startCp.position.y,
  'clear'
);
assert.equal(trackSurf.surfaceType, 'racing_asphalt');
assert.ok(trackSurf.gripMultiplier > 1.1);

const rainSurf = getDrivableSurfaceInfo(
  startCp.position.x,
  startCp.position.z,
  startCp.position.y,
  'heavy_rain'
);
assert.equal(rainSurf.surfaceType, 'heavy_rain');
assert.ok(rainSurf.gripMultiplier < trackSurf.gripMultiplier);

// Verify elevated flyover deck tracking at (0, 12.6, 18)
const flyoverSurf = getDrivableSurfaceInfo(0, 18, 12.6, 'clear');
assert.equal(flyoverSurf.isElevatedDeck, true);
assert.ok(flyoverSurf.elevation > 11.5);
assert.ok(getRacingCircuitProximity(startCp.position.x, startCp.position.z).isOnTrack);
console.log(
  `[PASS] Racing circuit (${circuitLen.toFixed(0)}m, 8 checkpoints), surface grip & flyover deck elevation verified.`
);

// 6. Vehicle Catalog & 120Hz Physics Simulation (Toyota Fortuner Legender vs Mercedes-Benz GLS 580)
assert.ok(VEHICLE_CATALOG.mercedes_gls_580.massKg > VEHICLE_CATALOG.toyota_fortuner.massKg);
assert.ok(VEHICLE_CATALOG.mercedes_gls_580.maxSpeedKmh > VEHICLE_CATALOG.toyota_fortuner.maxSpeedKmh);
assert.ok(DRIVING_SPAWN_POINTS.length >= 5);

const sp0 = DRIVING_SPAWN_POINTS[0];
const simVehicle = (id: 'toyota_fortuner' | 'mercedes_gls_580') => {
  const st = createInitialVehicleState(id, sp0.position, sp0.yaw);
  // Accelerate 3 seconds along road heading
  for (let i = 0; i < 360; i++) {
    stepVehiclePhysics(
      st,
      { throttle: 1, brake: 0, steer: 0, handbrake: false, boost: false },
      'clear',
      1 / 120
    );
  }
  const speedAfter3s = st.speedKmh;
  const yawBeforeTurn = st.yaw;
  // Steer left & brake 1.5 seconds
  for (let i = 0; i < 180; i++) {
    stepVehiclePhysics(
      st,
      { throttle: 0, brake: 1, steer: 0.7, handbrake: false, boost: false },
      'clear',
      1 / 120
    );
  }
  return {
    speedAfter3s,
    yawDelta: st.yaw - yawBeforeTurn,
    finalSpeed: st.speedKmh,
    state: st,
  };
};

const toyotaSim = simVehicle('toyota_fortuner');
const mercedesSim = simVehicle('mercedes_gls_580');
assert.ok(toyotaSim.speedAfter3s > 35, `Toyota failed to accelerate: ${toyotaSim.speedAfter3s}`);
assert.ok(mercedesSim.speedAfter3s > toyotaSim.speedAfter3s, 'Mercedes GLS 580 should accelerate faster than Fortuner');
assert.ok(Math.abs(mercedesSim.yawDelta) > 0.05, 'Steering failed to change heading');

// Test boundary clamp & safe road recovery
const outState = createInitialVehicleState('mercedes_gls_580', [PLAYABLE_CITY_RADIUS + 100, 5, 0], 0);
stepVehiclePhysics(outState, { throttle: 1, brake: 0, steer: 0, handbrake: false, boost: false }, 'clear', 1 / 120);
assert.ok(Math.hypot(outState.x, outState.z) <= PLAYABLE_CITY_RADIUS);
const roadName = recoverVehicleToNearestRoad(outState);
assert.ok(roadName.length > 0 && outState.speedKmh === 0);
console.log(
  `[PASS] Vehicle physics verified: Fortuner 0-3s=${toyotaSim.speedAfter3s} km/h, Mercedes GLS 580 0-3s=${mercedesSim.speedAfter3s} km/h, boundary & recovery pass.`
);

// 7. A* Road Navigation Graph & Road-Only Containment Verification
const navGraph = getRoadNavigationGraph();
assert.ok(navGraph.length > 200, `Expected > 200 navigation nodes, got ${navGraph.length}`);
for (const dest of CITY_DESTINATIONS) {
  const route = computeRoadRoute(-238, 0.35, 178, dest.x, dest.y, dest.z);
  assert.ok(
    route.waypoints.length >= 2 && route.totalDistanceM >= 0,
    `Failed to find road route from MG Blvd to ${dest.name}`
  );
}
const lakeCheck = getRoadBoundaryContainment(760, -480, 0);
assert.equal(lakeCheck.isOnValidSurface, false, 'Middle of Eastern Lake must NOT be drivable');
const roadCheck = getRoadBoundaryContainment(-238, 178, 0.3);
assert.equal(roadCheck.isOnValidSurface, true, 'MG Commercial Blvd must be drivable');
console.log(
  `[PASS] A* Navigation verified across ${CITY_DESTINATIONS.length} destinations (${navGraph.length} graph nodes) + road-only containment active.`
);

// 8. Complete Road Connectivity, Parking, Multi-Roundabout, Tunnel & 25-Scenario Compatibility
assert.ok(ROUNDABOUT_DEFS.length >= 3, 'Expected >= 3 roundabouts');
assert.ok(PARKING_AREAS.length >= 4, 'Expected >= 4 parking areas');
assert.ok(GORE_TAPERS.length >= 4, 'Expected >= 4 merge/exit gore tapers');

// Verify 0 unreachable road segments across the entire city network
const unreachableRoads: string[] = [];
for (const { def, curve } of curves) {
  const mid = curve.getPointAt(0.5);
  const route = computeRoadRoute(-238, 0.35, 178, mid.x, mid.y, mid.z);
  if (route.waypoints.length === 0) unreachableRoads.push(def.id);
}
assert.equal(
  unreachableRoads.length,
  0,
  `Unreachable roads found: ${unreachableRoads.join(', ')}`
);

// Verify Parking Areas & Tunnel are drivable in SurfaceGrip + Containment
for (const park of PARKING_AREAS) {
  const cont = getRoadBoundaryContainment(park.center[0], park.center[1], park.elevation);
  assert.equal(cont.isOnValidSurface, true, `Parking lot ${park.id} must be drivable`);
}
const tunnelPose = getRoadLanePose('tunnel-kailasagiri', 0.5, 0);
assert.ok(tunnelPose !== null, 'Tunnel lane pose must resolve');
const tunnelSurf = getDrivableSurfaceInfo(tunnelPose.x, tunnelPose.z, tunnelPose.y, 'heavy_rain');
assert.ok(Math.abs(tunnelSurf.elevation - tunnelPose.y) < 1.0, 'Tunnel deck elevation must stay inside tunnel');
assert.ok(tunnelSurf.gripMultiplier > 0.9, 'Tunnel interior remains dry even in heavy rain');

// Verify all 25 Road Scenarios with both Fortuner & Mercedes GLS 580 physics
const scenarios = getRoadScenarios();
assert.equal(scenarios.length, 25, `Expected 25 road scenarios, got ${scenarios.length}`);
for (const sc of scenarios) {
  for (const vid of ['toyota_fortuner', 'mercedes_gls_580'] as const) {
    const st = createInitialVehicleState(vid, sc.primaryPose.position, sc.primaryPose.yaw);
    assert.ok(
      Number.isFinite(st.x) && Number.isFinite(st.y) && Number.isFinite(st.z),
      `Scenario ${sc.id} produced non-finite spawn for ${vid}`
    );
    const startY = st.y;
    for (let step = 0; step < 60; step++) {
      stepVehiclePhysics(
        st,
        { throttle: 0.7, brake: 0, steer: 0, handbrake: false, boost: false },
        sc.weatherPreset,
        1 / 120
      );
    }
    assert.ok(
      Number.isFinite(st.x) && Number.isFinite(st.y) && Number.isFinite(st.z),
      `Scenario ${sc.id} produced non-finite motion for ${vid}`
    );
    assert.ok(
      Math.abs(st.y - startY) < 4.5,
      `Scenario ${sc.id} unexpected vertical jump (${st.y - startY}m) for ${vid}`
    );
    const cont = getRoadBoundaryContainment(st.x, st.z, st.y);
    assert.equal(
      cont.isOnValidSurface,
      true,
      `Scenario ${sc.id} (${vid}) left valid paved surface during straight approach`
    );
  }
}
console.log(
  `[PASS] 0 unreachable roads (${curves.length} segments), ${ROUNDABOUT_DEFS.length} roundabouts, ${PARKING_AREAS.length} parking lots, ${GORE_TAPERS.length} gore tapers, tunnel, and all 25 scenarios verified for Fortuner & Mercedes GLS 580.`
);

// 9. Accident Reconstruction Engine (OBB Non-Penetration, Timeline Determinism, 5 Scenarios)
function makeTestPayload(
  id: string,
  roadId: string,
  impactType: string,
  yawOffsetB: number,
  skidM: number | null,
  isIllustrative: boolean,
): ReconstructionPayload {
  const unknownNum = {
    value: null,
    unit: 'km/h',
    provenance: 'UNKNOWN' as const,
    source: 'test',
    confidence: null,
    explanation: 'Unknown',
    evidence_ref: null,
    eligible_for_physics: false,
  };
  const assNum = (v: number, unit: string) => ({
    value: v,
    unit,
    provenance: 'ASSUMED' as const,
    source: 'VehicleCatalog',
    confidence: null,
    explanation: 'Catalog value',
    evidence_ref: null,
    eligible_for_physics: true,
  });
  return {
    schema_version: '1.0.0',
    case_id: id,
    run_id: 'r1',
    pipeline_stage: 'RECONSTRUCTION_READY',
    reconstruction_status: isIllustrative ? 'ILLUSTRATIVE_ONLY' : 'READY',
    is_illustrative_only: isIllustrative,
    coordinate_system: { unit: 'meters', up_axis: 'Y', forward_axis: 'Z' },
    accident_description: {
      value: id,
      unit: null,
      provenance: 'USER_PROVIDED',
      source: 'test',
      confidence: null,
      explanation: 'test',
      evidence_ref: null,
      eligible_for_physics: false,
    },
    occurred_at: {
      value: null,
      unit: null,
      provenance: 'UNKNOWN',
      source: 'test',
      confidence: null,
      explanation: 'unknown',
      evidence_ref: null,
      eligible_for_physics: false,
    },
    road_scene: {
      road_id: {
        value: roadId,
        unit: null,
        provenance: 'USER_PROVIDED',
        source: 'test',
        confidence: null,
        explanation: 'test',
        evidence_ref: null,
        eligible_for_physics: false,
      },
      road_type: {
        value: 'highway',
        unit: null,
        provenance: 'USER_PROVIDED',
        source: 'test',
        confidence: null,
        explanation: 'test',
        evidence_ref: null,
        eligible_for_physics: false,
      },
      lane_count: assNum(4, 'lanes'),
      surface_condition: {
        value: 'dry',
        unit: null,
        provenance: 'USER_PROVIDED',
        source: 'test',
        confidence: null,
        explanation: 'test',
        evidence_ref: null,
        eligible_for_physics: false,
      },
      weather: {
        value: 'clear',
        unit: null,
        provenance: 'USER_PROVIDED',
        source: 'test',
        confidence: null,
        explanation: 'test',
        evidence_ref: null,
        eligible_for_physics: false,
      },
      location_label: {
        value: 'Test Junction',
        unit: null,
        provenance: 'USER_PROVIDED',
        source: 'test',
        confidence: null,
        explanation: 'test',
        evidence_ref: null,
        eligible_for_physics: false,
      },
    },
    vehicles: [
      {
        vehicle_id: 'vehicle_a',
        party: 'DRIVER_A',
        model: 'toyota_fortuner',
        display_name: 'Toyota Fortuner Legender 4x4',
        dimensions_m: {
          length: assNum(4.782, 'm'),
          width: assNum(1.856, 'm'),
          height: assNum(1.814, 'm'),
        },
        mass_kg: assNum(2180, 'kg'),
        travel_direction: {
          value: 'Forward',
          unit: null,
          provenance: 'ASSUMED',
          source: 'test',
          confidence: null,
          explanation: 'test',
          evidence_ref: null,
          eligible_for_physics: false,
        },
        speed_pre_braking_kmh: {
          value: skidM ? { low: 35, nominal: 41, high: 47 } : null,
          unit: 'km/h',
          provenance: skidM ? 'CALCULATED' : 'UNKNOWN',
          source: 'test',
          confidence: null,
          explanation: 'test',
          evidence_ref: null,
          eligible_for_physics: Boolean(skidM),
        },
        speed_claimed_kmh: unknownNum,
        speed_at_impact_kmh: unknownNum,
        motion_anchor: {
          road_id: roadId,
          lane_index: 0,
          t_initial: 0.42,
          t_collision: 0.48,
          t_final: 0.50,
          lateral_offset_m: 0,
          yaw_offset_rad: 0,
          provenance: 'ASSUMED',
        },
        damage_observations: [
          {
            image_id: 'imgA',
            evidence_url: null,
            damage_zone: 'rear_bumper',
            additional_zones: [],
            severity: 'moderate',
            description: 'Rear bumper crush',
            confidence: 0.85,
            provenance: 'AI_OBSERVED',
            verification_status: 'UNVERIFIED',
            fir_match_status: 'FULL',
          },
        ],
      },
      {
        vehicle_id: 'vehicle_b',
        party: 'DRIVER_B',
        model: 'mercedes_gls_580',
        display_name: 'Mercedes-Benz GLS 580 4MATIC',
        dimensions_m: {
          length: assNum(5.212, 'm'),
          width: assNum(1.997, 'm'),
          height: assNum(1.823, 'm'),
        },
        mass_kg: assNum(2555, 'kg'),
        travel_direction: {
          value: 'Approaching',
          unit: null,
          provenance: 'ASSUMED',
          source: 'test',
          confidence: null,
          explanation: 'test',
          evidence_ref: null,
          eligible_for_physics: false,
        },
        speed_pre_braking_kmh: {
          value: null,
          unit: 'km/h',
          provenance: 'UNKNOWN',
          source: 'test',
          confidence: null,
          explanation: 'test',
          evidence_ref: null,
          eligible_for_physics: false,
        },
        speed_claimed_kmh: unknownNum,
        speed_at_impact_kmh: unknownNum,
        motion_anchor: {
          road_id: roadId,
          lane_index: 0,
          t_initial: 0.42,
          t_collision: 0.48,
          t_final: 0.50,
          lateral_offset_m: impactType === 'side_impact' || impactType === 'undetermined_illustrative' ? 3.0 : 0,
          yaw_offset_rad: yawOffsetB,
          provenance: 'ASSUMED',
        },
        damage_observations: [],
      },
    ],
    collision: {
      impact_type: {
        value: impactType,
        unit: null,
        provenance: isIllustrative ? 'ASSUMED' : 'AI_OBSERVED',
        source: 'test',
        confidence: null,
        explanation: 'test',
        evidence_ref: null,
        eligible_for_physics: false,
      },
      road_id: roadId,
      collision_t: 0.48,
      impact_angle_deg: unknownNum,
      relative_direction: {
        value: 'same lane',
        unit: null,
        provenance: 'ASSUMED',
        source: 'test',
        confidence: null,
        explanation: 'test',
        evidence_ref: null,
        eligible_for_physics: false,
      },
      skid_length_m: {
        value: skidM,
        unit: 'm',
        provenance: skidM ? 'MEASURED' : 'UNKNOWN',
        source: 'test',
        confidence: null,
        explanation: 'test',
        evidence_ref: null,
        eligible_for_physics: Boolean(skidM),
      },
      skid_owner: {
        value: skidM ? 'DRIVER_A' : null,
        unit: null,
        provenance: skidM ? 'USER_PROVIDED' : 'UNKNOWN',
        source: 'test',
        confidence: null,
        explanation: 'test',
        evidence_ref: null,
        eligible_for_physics: false,
      },
      friction_mu: {
        value: { low: 0.5, nominal: 0.7, high: 0.8 },
        unit: 'mu',
        provenance: 'ASSUMED',
        source: 'test',
        confidence: null,
        explanation: 'test',
        evidence_ref: null,
        eligible_for_physics: true,
      },
    },
    timeline: [
      { stage_number: 1, phase: 'INITIAL_SCENE', label: 'Initial', t_start_s: 0, t_end_s: 1.5, description: 'Initial', provenance: 'ASSUMED' },
      { stage_number: 2, phase: 'PRE_IMPACT', label: 'Pre-Impact', t_start_s: 1.5, t_end_s: 5.0, description: 'Approach', provenance: 'ASSUMED' },
      { stage_number: 3, phase: 'COLLISION', label: 'Collision', t_start_s: 5.0, t_end_s: 5.8, description: 'Impact', provenance: 'ASSUMED' },
      { stage_number: 4, phase: 'POST_IMPACT', label: 'Post-Impact', t_start_s: 5.8, t_end_s: 8.2, description: 'Separation', provenance: 'ASSUMED' },
      { stage_number: 5, phase: 'FINAL_POSITIONS', label: 'Final Rest', t_start_s: 8.2, t_end_s: 10.0, description: 'Final', provenance: 'ASSUMED' },
      { stage_number: 6, phase: 'DAMAGE_INSPECTION', label: 'Inspection', t_start_s: 10.0, t_end_s: 12.0, description: 'Damage', provenance: 'AI_OBSERVED' },
    ],
    evidence: [],
    findings_summary: [],
    assumptions: ['Illustrative test payload'],
    limitations: ['Test limitation'],
  };
}

// Force overlap test on OBB solver
const overlapTest = resolveVehicleSeparation([0, 0, 0], 0, 4.782, 1.856, [0, 0, 1.0], 0, 5.212, 1.997, 0.08);
assert.ok(
  Math.hypot(overlapTest.posB[0] - overlapTest.posA[0], overlapTest.posB[2] - overlapTest.posA[2]) >= 4.95,
  'Vehicles must be pushed outside bumper-to-bumper OBB penetration',
);

const reconCases: Array<[string, string, string, number, number | null, boolean]> = [
  ['sc1-rear-end', 'art-nw-cbd', 'rear_end', 0, 14, false],
  ['sc2-head-on', 'nh-main-corridor', 'head_on', Math.PI, 12, false],
  ['sc3-side-impact', 'ring-inner-north', 'side_impact', 1.57, 10, false],
  ['sc4-intersection', 'comm-sw-boulevard', 'side_impact', -1.57, null, true],
  ['sc5-insufficient', 'comm-sw-boulevard', 'undetermined_illustrative', 1.57, null, true],
];

for (const [id, roadId, impact, yawOff, skidM, illu] of reconCases) {
  const payload = makeTestPayload(id, roadId, impact, yawOff, skidM, illu);
  const f1 = computeReconstructionFrame(payload, 5.2);
  const f2 = computeReconstructionFrame(payload, 5.2);
  assert.deepEqual(f1.vehicles.vehicle_a.position, f2.vehicles.vehicle_a.position, 'Timeline must be deterministic');
  assert.equal(f1.phase, 'COLLISION');
  if (skidM !== null) {
    assert.ok(f1.skidTrailPoints.length >= 2, `Expected skid ribbon for ${id}`);
  } else {
    assert.equal(f1.skidTrailPoints.length, 0, `Must not invent skid marks when UNKNOWN (${id})`);
  }
  const distBetween = Math.hypot(
    f1.vehicles.vehicle_b.position[0] - f1.vehicles.vehicle_a.position[0],
    f1.vehicles.vehicle_b.position[2] - f1.vehicles.vehicle_a.position[2],
  );
  assert.ok(distBetween >= 3.2, `Vehicles collided without separation on ${id}: dist=${distBetween}`);
  assert.ok(distBetween <= 7.2, `Vehicles stayed too far apart at COLLISION on ${id}: dist=${distBetween}`);
}

console.log('[PASS] Reconstruction timeline, OBB non-penetration, skid provenance, and all 5 scenarios verified.');

// 10. Verified GLB Coordinate System (+X Left, -X Right, +Z Front, -Z Rear) & Stage Damage Progression
const baseObs = {
  image_id: 'img_check',
  evidence_url: null,
  damage_zone: 'front_bumper',
  additional_zones: [],
  severity: 'severe',
  description: 'Check zone',
  confidence: 0.9,
  provenance: 'AI_OBSERVED' as const,
  verification_status: 'UNVERIFIED',
  fir_match_status: null,
};

for (const model of ['toyota_fortuner', 'mercedes_gls_580'] as const) {
  const leftDoor = mapDamageToVehicle(model, 'left_door', 'left_side', baseObs);
  const rightDoor = mapDamageToVehicle(model, 'right_door', 'right_side', baseObs);
  const frontBumper = mapDamageToVehicle(model, 'front_bumper', 'front', baseObs);
  const rearBumper = mapDamageToVehicle(model, 'rear_bumper', 'rear', baseObs);
  assert.ok(leftDoor && leftDoor.center[0] > 0.6, `${model} left_door must map to +X (got ${leftDoor?.center[0]})`);
  assert.ok(rightDoor && rightDoor.center[0] < -0.6, `${model} right_door must map to -X (got ${rightDoor?.center[0]})`);
  assert.ok(frontBumper && frontBumper.center[2] > 1.8, `${model} front_bumper must map to +Z`);
  assert.ok(rearBumper && rearBumper.center[2] < -1.8, `${model} rear_bumper must map to -Z`);
}

const pRear = makeTestPayload('case-rear', 'art-nw-cbd', 'rear_end', 0, null, true);
const pSide = makeTestPayload('case-side', 'comm-sw-boulevard', 'side_impact', 1.57, null, true);
assert.equal(computeReconstructionFrame(pRear, 0.2).damageActive, false, 'INITIAL_SCENE must remain intact');
assert.equal(computeReconstructionFrame(pRear, 2.0).damageActive, false, 'PRE_IMPACT must remain intact');
assert.equal(computeReconstructionFrame(pRear, 5.2).damageActive, true, 'COLLISION must activate damage');
assert.equal(computeReconstructionFrame(pRear, 9.0).damageActive, true, 'FINAL_POSITIONS must keep damage');

const fRear = computeReconstructionFrame(pRear, 5.2);
const fSide = computeReconstructionFrame(pSide, 5.2);
assert.notDeepEqual(fRear.collisionPoint, fSide.collisionPoint, 'Different cases must produce distinct collision coordinates');

// 11. Configurable 8s / 9s / 10s duration scaling, precomputed context, and scenario candidate switching
for (const dur of [8, 9, 10] as const) {
  const scaled = getScaledTimelineStages(pRear, dur);
  assert.equal(scaled.durationS, dur, `Scaled duration must equal ${dur}s`);
  assert.equal(scaled.stages[scaled.stages.length - 1].t_end_s, dur);
  const ctx = precomputeReconstructionContext(pRear, dur);
  const fStart = computeReconstructionFrame(pRear, 0.1, dur, ctx);
  const fMid = computeReconstructionFrame(pRear, dur * 0.45, dur, ctx);
  const fEnd = computeReconstructionFrame(pRear, dur - 0.1, dur, ctx);
  assert.equal(fStart.phase, 'INITIAL_SCENE');
  assert.equal(fMid.phase, 'COLLISION');
  assert.equal(fEnd.phase, 'DAMAGE_INSPECTION');
}

const pWithCandidates: ReconstructionPayload = {
  ...pRear,
  selected_scenario_id: 'SCENARIO_A',
  scenario_candidates: [
    {
      scenario_id: 'SCENARIO_A',
      scenario_type: 'rear_end',
      title: 'Rear-End',
      summary: 'Primary',
      support_rank: 1,
      support_level: 'PRIMARY',
      is_illustrative: true,
      supporting_observations: [],
      conflicting_observations: [],
      assumptions: [],
      unknown_parameters: [],
      evidence_references: [],
      vehicles: pRear.vehicles,
      collision: pRear.collision,
    },
    {
      scenario_id: 'SCENARIO_B',
      scenario_type: 'side_impact',
      title: 'Side-Impact Alternative',
      summary: 'Alternative',
      support_rank: 2,
      support_level: 'ALTERNATIVE',
      is_illustrative: true,
      supporting_observations: [],
      conflicting_observations: [],
      assumptions: [],
      unknown_parameters: [],
      evidence_references: [],
      vehicles: pSide.vehicles,
      collision: pSide.collision,
    },
  ],
};
const switched = applyScenarioSelection(pWithCandidates, 'SCENARIO_B');
assert.equal(switched.selected_scenario_id, 'SCENARIO_B');
assert.equal(switched.collision.impact_type.value, 'side_impact');

console.log('[PASS] GLB Left(+X)/Right(-X) damage mapping, stage damage gating, 8/9/10s durations, scenario switching, and multi-case separation verified.');

// 12. VehicleOrientationHelper & 4-way Intersection Front-to-Side Crossing Contact Verification
assert.equal(VEHICLE_GLB_CONVENTIONS.toyota_fortuner.forwardAxis, '+Z');
assert.equal(VEHICLE_GLB_CONVENTIONS.mercedes_gls_580.forwardAxis, '+Z');
const axes0 = getVehicleAxes(0);
assert.deepEqual(axes0.forward, [0, 0, 1]);
assert.deepEqual(axes0.left, [1, 0, 0]);
assert.deepEqual(axes0.right, [-1, 0, 0]);

const worldDoorPt = vehicleLocalToWorld([0, 0, 0], Math.PI / 2, [-1.0, 0.9, 0]);
assert.ok(Math.abs(worldDoorPt[2] - 1.0) < 1e-6, 'Local right (-X) rotates to +Z at yaw=+PI/2');

const camRightDoor = computeZoneCameraOffset('right_door', 0);
const camLeftDoor = computeZoneCameraOffset('left_door', 0);
assert.ok(camRightDoor[0] < -3.0, 'right_door inspection camera must sit on -X side');
assert.ok(camLeftDoor[0] > 3.0, 'left_door inspection camera must sit on +X side');

const pFrontToSide: ReconstructionPayload = {
  ...pSide,
  collision: { ...pSide.collision, road_id: 'comm-sw-boulevard', collision_t: 0.455 },
  vehicles: [
    {
      ...pSide.vehicles[0],
      motion_anchor: {
        ...pSide.vehicles[0].motion_anchor,
        road_id: 'comm-sw-boulevard',
        approach_mode: 'along_lane',
        start_dist_m: -16.0,
        collision_dist_m: 0.0,
        final_dist_m: 3.8,
        yaw_offset_rad: 0.0,
        post_lateral_drift_m: 1.4,
      },
      damage_observations: [
        { ...pSide.vehicles[0].damage_observations[0], damage_zone: 'right_door' },
      ],
    },
    {
      ...pSide.vehicles[1],
      motion_anchor: {
        ...pSide.vehicles[1].motion_anchor,
        road_id: 'comm-sw-boulevard',
        approach_mode: 'crossing_road',
        start_dist_m: -16.5,
        collision_dist_m: -(5.212 * 0.5 + 1.856 * 0.5 + 0.08),
        final_dist_m: -(5.212 * 0.5 + 1.856 * 0.5 + 0.08) + 0.85,
        yaw_offset_rad: Math.PI / 2,
      },
    },
  ],
};
const ctxFTS = precomputeReconstructionContext(pFrontToSide, 10);
const ftsImpact = computeReconstructionFrame(pFrontToSide, 4.6, 10, ctxFTS);
const aFwd = getVehicleAxes(ftsImpact.vehicles.vehicle_a.yaw).forward;
const bFwd = getVehicleAxes(ftsImpact.vehicles.vehicle_b.yaw).forward;
const headingDot = aFwd[0] * bFwd[0] + aFwd[2] * bFwd[2];
assert.ok(Math.abs(headingDot) < 0.35, `Crossing vehicles must be near perpendicular, got dot=${headingDot}`);
const dxAB = ftsImpact.vehicles.vehicle_a.position[0] - ftsImpact.vehicles.vehicle_b.position[0];
const dzAB = ftsImpact.vehicles.vehicle_a.position[2] - ftsImpact.vehicles.vehicle_b.position[2];
const distAB = Math.hypot(dxAB, dzAB) || 1;
const aimDot = (bFwd[0] * dxAB + bFwd[2] * dzAB) / distAB;
assert.ok(aimDot > 0.85, `Mercedes front bumper must point toward Fortuner flank at contact, got aimDot=${aimDot}`);
assert.ok(ftsImpact.minClearanceM >= 0, 'Front-to-side contact must maintain non-penetrating OBB separation');

console.log('[PASS] VehicleOrientationHelper & 4-way intersection front-to-side crossing orientation verified.');
console.log('ALL CRASHINTEL AI 3D WORLD CHECKS PASSED.');
