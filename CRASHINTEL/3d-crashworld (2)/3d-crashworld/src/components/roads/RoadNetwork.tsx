import { memo, useEffect, useMemo } from 'react';
import * as THREE from 'three';
import type { WeatherPresetId } from '../../city/CityConfig';
import {
  CENTRAL_ROUNDABOUT,
  getPrecomputedRoadCurves,
  INTERSECTION_NODES,
  PARKING_AREAS,
  ROUNDABOUT_DEFS,
  type RoadSurfaceMaterialKind,
} from '../../city/RoadNetworkData';
import {
  applyVertexColor,
  normalizeAndMergeGeometries,
} from '../../utils/GeometryBatcher';
import {
  getRoadMaterialTextures,
  getSidewalkPaverTextures,
} from '../../utils/PBRTextures';
import {
  buildLaneMarkingsGeometry,
  buildRibbonGeometry,
  computeFlyoverPiers,
} from './RoadGeometryBuilder';

interface RoadNetworkProps {
  weatherPreset: WeatherPresetId;
}

export const RoadNetwork = memo(function RoadNetwork({ weatherPreset }: RoadNetworkProps) {
  const precomputed = useMemo(() => getPrecomputedRoadCurves(), []);
  const freshAsphaltTex = useMemo(
    () => getRoadMaterialTextures('fresh_asphalt', 1, 1),
    []
  );
  const weatheredAsphaltTex = useMemo(
    () => getRoadMaterialTextures('weathered_asphalt', 1, 1),
    []
  );
  const roughAsphaltTex = useMemo(
    () => getRoadMaterialTextures('rough_asphalt', 1, 1),
    []
  );
  const concreteRoadTex = useMemo(
    () => getRoadMaterialTextures('concrete', 1, 1),
    []
  );
  const shoulderTex = useMemo(
    () => getRoadMaterialTextures('shoulder', 1, 1),
    []
  );
  const sidewalkTex = useMemo(() => getSidewalkPaverTextures(1, 1), []);

  const {
    roadBySurface,
    mergedShoulder,
    mergedSidewalk,
    mergedCurb,
    mergedMedian,
    mergedParapet,
    mergedBarrier,
    mergedGirder,
    mergedTunnelConcrete,
    mergedTunnelLights,
    mergedPiers,
    whiteMarkings,
    yellowMarkings,
    bikeLaneMarkings,
  } = useMemo(() => {
    const surfaceBuckets: Record<RoadSurfaceMaterialKind, THREE.BufferGeometry[]> = {
      fresh_asphalt: [],
      weathered_asphalt: [],
      rough_asphalt: [],
      concrete: [],
    };
    const shGeos: THREE.BufferGeometry[] = [];
    const sGeos: THREE.BufferGeometry[] = [];
    const cGeos: THREE.BufferGeometry[] = [];
    const mGeos: THREE.BufferGeometry[] = [];
    const pGeos: THREE.BufferGeometry[] = [];
    const bGeos: THREE.BufferGeometry[] = [];
    const gGeos: THREE.BufferGeometry[] = [];
    const tArches: {
      x: number;
      y: number;
      z: number;
      rotY: number;
      len: number;
      width: number;
      isPortal: boolean;
    }[] = [];

    for (const item of precomputed) {
      const { def, curve, length } = item;
      const step = def.isElevated ? 3.5 : 4.5;
      const layerLift = 0.015 + def.layerPriority * 0.008;
      const surface: RoadSurfaceMaterialKind =
        def.surfaceMaterial ??
        (def.isElevated || def.isUnderpass || def.isTunnel
          ? 'concrete'
          : def.category === 'national_highway' ||
              def.category === 'state_highway'
            ? 'fresh_asphalt'
            : def.category === 'hill_road' || def.category === 'industrial'
              ? 'rough_asphalt'
              : 'weathered_asphalt');

      surfaceBuckets[surface].push(
        buildRibbonGeometry(
          curve,
          def.width,
          0,
          layerLift,
          14,
          step,
          0.08
        )
      );

      // Paved road shoulders on highways & mountain roads
      if (def.hasShoulder && (def.shoulderWidth ?? 0) > 0) {
        const sw = def.shoulderWidth ?? 1.5;
        const shOff = def.width * 0.5 + sw * 0.5;
        shGeos.push(
          buildRibbonGeometry(curve, sw, -shOff, layerLift - 0.01, 10, step, 0.08),
          buildRibbonGeometry(curve, sw, shOff, layerLift - 0.01, 10, step, 0.08)
        );
      }

      if (def.hasMedian && def.medianWidth > 0) {
        mGeos.push(
          buildRibbonGeometry(
            curve,
            def.medianWidth,
            0,
            layerLift + 0.2,
            10,
            step,
            0.24
          )
        );
      }

      if (def.hasSidewalk && def.sidewalkWidth > 0) {
        const shoulderPad = def.hasShoulder ? (def.shoulderWidth ?? 0) : 0;
        const swOffset = def.width * 0.5 + shoulderPad + def.sidewalkWidth * 0.5;
        const curbOffset = def.width * 0.5 + shoulderPad + 0.14;
        sGeos.push(
          buildRibbonGeometry(
            curve,
            def.sidewalkWidth,
            -swOffset,
            layerLift + 0.16,
            10,
            step,
            0.22
          ),
          buildRibbonGeometry(
            curve,
            def.sidewalkWidth,
            swOffset,
            layerLift + 0.16,
            10,
            step,
            0.22
          )
        );
        cGeos.push(
          buildRibbonGeometry(
            curve,
            0.28,
            -curbOffset,
            layerLift + 0.19,
            6,
            step,
            0.24
          ),
          buildRibbonGeometry(
            curve,
            0.28,
            curbOffset,
            layerLift + 0.19,
            6,
            step,
            0.24
          )
        );
      }

      if (def.hasCrashBarrier && !def.isElevated && !def.isTunnel) {
        const shoulderPad = def.hasShoulder ? (def.shoulderWidth ?? 0) : 0;
        const railOff = def.width * 0.5 + shoulderPad + 0.45;
        bGeos.push(
          buildRibbonGeometry(
            curve,
            0.22,
            -railOff,
            layerLift + 0.72,
            6,
            step,
            0.32
          ),
          buildRibbonGeometry(
            curve,
            0.22,
            railOff,
            layerLift + 0.72,
            6,
            step,
            0.32
          )
        );
      }

      if (def.isElevated) {
        gGeos.push(
          buildRibbonGeometry(
            curve,
            def.width * 0.88,
            0,
            -0.06,
            12,
            step,
            1.35
          )
        );
        const railOffset = def.width * 0.5 + 0.3;
        pGeos.push(
          buildRibbonGeometry(curve, 0.55, -railOffset, 1.05, 8, step, 1.15),
          buildRibbonGeometry(curve, 0.55, railOffset, 1.05, 8, step, 1.15)
        );
      }

      // Bored Mountain Tunnel Concrete Barrel & Portals
      if (def.isTunnel) {
        const segCount = Math.max(18, Math.floor(length / 18));
        const tPts = curve.getSpacedPoints(segCount);
        for (let i = 1; i < segCount - 1; i++) {
          const pA = tPts[i];
          const pB = tPts[i + 1];
          const mid = new THREE.Vector3().lerpVectors(pA, pB, 0.5);
          const segLen = pA.distanceTo(pB) + 1.4;
          const rotY = Math.atan2(pB.x - pA.x, pB.z - pA.z);
          tArches.push({
            x: mid.x,
            y: mid.y,
            z: mid.z,
            rotY,
            len: segLen,
            width: def.width + 1.8,
            isPortal: i === 1 || i === segCount - 2,
          });
        }
      }
    }

    // Batch tunnel segments, underpass walls, and flyover piers
    const tunnelConcList: THREE.BufferGeometry[] = [];
    const tunnelLightList: THREE.BufferGeometry[] = [];
    const unitBox = new THREE.BoxGeometry(1, 1, 1);
    const pushBoxWorld = (
      bucket: THREE.BufferGeometry[],
      baseMat: THREE.Matrix4,
      lx: number,
      ly: number,
      lz: number,
      sx: number,
      sy: number,
      sz: number,
      colorHex?: string
    ) => {
      const g = unitBox.clone();
      const lm = new THREE.Matrix4().compose(
        new THREE.Vector3(lx, ly, lz),
        new THREE.Quaternion(),
        new THREE.Vector3(sx, sy, sz)
      );
      g.applyMatrix4(new THREE.Matrix4().multiplyMatrices(baseMat, lm));
      if (colorHex) applyVertexColor(g, colorHex);
      bucket.push(g);
    };

    for (const seg of tArches) {
      const m = new THREE.Matrix4().compose(
        new THREE.Vector3(seg.x, seg.y, seg.z),
        new THREE.Quaternion().setFromEuler(new THREE.Euler(0, seg.rotY, 0)),
        new THREE.Vector3(1, 1, 1)
      );
      const wallCol = seg.isPortal ? '#94a3b8' : '#7a828c';
      pushBoxWorld(tunnelConcList, m, -seg.width * 0.5, 2.7, 0, 0.9, 5.4, seg.len, wallCol);
      pushBoxWorld(tunnelConcList, m, seg.width * 0.5, 2.7, 0, 0.9, 5.4, seg.len, wallCol);
      pushBoxWorld(tunnelConcList, m, 0, 5.4, 0, seg.width + 0.9, 0.9, seg.len, '#8a929c');
      pushBoxWorld(tunnelLightList, m, 0, 4.88, 0, 1.4, 0.14, seg.len * 0.45);
    }

    const underpassM = new THREE.Matrix4().compose(
      new THREE.Vector3(-115, -4.6, -170),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(0, -0.58, 0)),
      new THREE.Vector3(1, 1, 1)
    );
    pushBoxWorld(tunnelConcList, underpassM, -8.8, 2.5, 0, 1.2, 5.4, 68, '#7c838d');
    pushBoxWorld(tunnelConcList, underpassM, 8.8, 2.5, 0, 1.2, 5.4, 68, '#7c838d');
    pushBoxWorld(tunnelConcList, underpassM, 0, 4.5, 0, 18.8, 0.9, 28, '#94a3b8');

    const flyoverPiers = computeFlyoverPiers(precomputed);
    const pierList: THREE.BufferGeometry[] = [];
    for (const pier of flyoverPiers) {
      const shaftHeight = Math.max(1, pier.yTop - pier.yBottom);
      const pm = new THREE.Matrix4().compose(
        new THREE.Vector3(pier.x, 0, pier.z),
        new THREE.Quaternion().setFromEuler(new THREE.Euler(0, pier.rotY, 0)),
        new THREE.Vector3(1, 1, 1)
      );
      const cyl = new THREE.CylinderGeometry(1.25, 1.45, shaftHeight, 10);
      const clm = new THREE.Matrix4().makeTranslation(0, pier.yBottom + shaftHeight * 0.5, 0);
      cyl.applyMatrix4(new THREE.Matrix4().multiplyMatrices(pm, clm));
      applyVertexColor(cyl, '#7c838d');
      pierList.push(cyl);
      pushBoxWorld(pierList, pm, 0, pier.yTop - 0.35, 0, pier.width, 1.3, 2.8, '#8c939e');
    }
    unitBox.dispose();

    const markings = buildLaneMarkingsGeometry(precomputed);

    return {
      roadBySurface: {
        fresh_asphalt: normalizeAndMergeGeometries(surfaceBuckets.fresh_asphalt, false),
        weathered_asphalt: normalizeAndMergeGeometries(surfaceBuckets.weathered_asphalt, false),
        rough_asphalt: normalizeAndMergeGeometries(surfaceBuckets.rough_asphalt, false),
        concrete: normalizeAndMergeGeometries(surfaceBuckets.concrete, false),
      },
      mergedShoulder: normalizeAndMergeGeometries(shGeos, false),
      mergedSidewalk: normalizeAndMergeGeometries(sGeos, false),
      mergedCurb: normalizeAndMergeGeometries(cGeos, false),
      mergedMedian: normalizeAndMergeGeometries(mGeos, false),
      mergedParapet: normalizeAndMergeGeometries(pGeos, false),
      mergedBarrier: normalizeAndMergeGeometries(bGeos, false),
      mergedGirder: normalizeAndMergeGeometries(gGeos, false),
      mergedTunnelConcrete: normalizeAndMergeGeometries(tunnelConcList, true),
      mergedTunnelLights: normalizeAndMergeGeometries(tunnelLightList, false),
      mergedPiers: normalizeAndMergeGeometries(pierList, true),
      whiteMarkings: markings.whiteMarkings,
      yellowMarkings: markings.yellowMarkings,
      bikeLaneMarkings: markings.bikeLaneMarkings,
    };
  }, [precomputed]);

  useEffect(() => {
    return () => {
      [
        roadBySurface.fresh_asphalt,
        roadBySurface.weathered_asphalt,
        roadBySurface.rough_asphalt,
        roadBySurface.concrete,
        mergedShoulder,
        mergedSidewalk,
        mergedCurb,
        mergedMedian,
        mergedParapet,
        mergedBarrier,
        mergedGirder,
        mergedTunnelConcrete,
        mergedTunnelLights,
        mergedPiers,
        whiteMarkings,
        yellowMarkings,
        bikeLaneMarkings,
      ].forEach((g) => g?.dispose());
    };
  }, [
    roadBySurface,
    mergedShoulder,
    mergedSidewalk,
    mergedCurb,
    mergedMedian,
    mergedParapet,
    mergedBarrier,
    mergedGirder,
    mergedTunnelConcrete,
    mergedTunnelLights,
    mergedPiers,
    whiteMarkings,
    yellowMarkings,
    bikeLaneMarkings,
  ]);

  const isWet =
    weatherPreset === 'light_rain' || weatherPreset === 'heavy_rain';

  const zebraAngles = useMemo(
    () => [
      Math.atan2(-37, -25),
      Math.atan2(-34, 29),
      Math.atan2(8, 43),
      Math.atan2(36, 25),
      Math.atan2(26, -35),
    ],
    []
  );

  const texByKind = (kind: RoadSurfaceMaterialKind) => {
    switch (kind) {
      case 'fresh_asphalt':
        return freshAsphaltTex;
      case 'rough_asphalt':
        return roughAsphaltTex;
      case 'concrete':
        return concreteRoadTex;
      default:
        return weatheredAsphaltTex;
    }
  };

  return (
    <group name="complete-road-network">
      {/* Multi-Surface PBR Road Carriageways (Fresh/Weathered/Rough Asphalt & Concrete) */}
      {(['fresh_asphalt', 'weathered_asphalt', 'rough_asphalt', 'concrete'] as RoadSurfaceMaterialKind[]).map(
        (kind) => {
          const geo = roadBySurface[kind];
          if (!geo) return null;
          const tex = texByKind(kind);
          const isConcrete = kind === 'concrete';
          return (
            <mesh key={`road-surface-${kind}`} geometry={geo} receiveShadow>
              <meshStandardMaterial
                map={tex.map}
                normalMap={tex.normalMap}
                normalScale={
                  new THREE.Vector2(
                    kind === 'rough_asphalt' ? 0.95 : 0.72,
                    kind === 'rough_asphalt' ? 0.95 : 0.72
                  )
                }
                roughnessMap={tex.roughnessMap}
                roughness={
                  isWet ? (isConcrete ? 0.34 : 0.24) : isConcrete ? 0.88 : 0.85
                }
                metalness={isWet ? 0.22 : 0.03}
                envMapIntensity={isWet ? 1.65 : 0.62}
                polygonOffset
                polygonOffsetFactor={-1}
              />
            </mesh>
          );
        }
      )}

      {/* Highway & Mountain Road Paved Shoulders */}
      {mergedShoulder && (
        <mesh geometry={mergedShoulder} receiveShadow>
          <meshStandardMaterial
            map={shoulderTex.map}
            normalMap={shoulderTex.normalMap}
            roughnessMap={shoulderTex.roughnessMap}
            roughness={isWet ? 0.35 : 0.92}
            metalness={0.02}
          />
        </mesh>
      )}

      {/* Sidewalks / Pedestrian Footpaths & Concrete Curbs */}
      {mergedSidewalk && (
        <mesh geometry={mergedSidewalk} receiveShadow>
          <meshStandardMaterial
            map={sidewalkTex.map}
            normalMap={sidewalkTex.normalMap}
            roughnessMap={sidewalkTex.roughnessMap}
            roughness={isWet ? 0.42 : 0.88}
            metalness={0.03}
          />
        </mesh>
      )}
      {mergedCurb && (
        <mesh geometry={mergedCurb} receiveShadow>
          <meshStandardMaterial
            map={concreteRoadTex.map}
            color="#a1a8b0"
            roughness={0.86}
            metalness={0.03}
          />
        </mesh>
      )}

      {/* Central Medians */}
      {mergedMedian && (
        <mesh geometry={mergedMedian} receiveShadow>
          <meshStandardMaterial
            map={sidewalkTex.map}
            color="#65735c"
            roughness={0.88}
            metalness={0.04}
          />
        </mesh>
      )}

      {/* W-Beam Galvanized Steel Crash Barriers */}
      {mergedBarrier && (
        <mesh geometry={mergedBarrier} castShadow receiveShadow>
          <meshStandardMaterial
            color="#cbd5e1"
            metalness={0.75}
            roughness={0.35}
          />
        </mesh>
      )}

      {/* Elevated Flyover & Bridge Box Girders */}
      {mergedGirder && (
        <mesh geometry={mergedGirder} castShadow receiveShadow>
          <meshStandardMaterial
            map={concreteRoadTex.map}
            color="#8a9099"
            roughness={0.84}
            metalness={0.05}
          />
        </mesh>
      )}

      {/* Bridge & Flyover Parapet Crash Barriers */}
      {mergedParapet && (
        <mesh geometry={mergedParapet} castShadow receiveShadow>
          <meshStandardMaterial
            color="#cbd5e1"
            roughness={0.76}
            metalness={0.08}
          />
        </mesh>
      )}

      {/* Road Markings: White Lines/Arrows/Gore/Crosswalks, Yellow Center/Median, Green Bike Lanes */}
      <mesh geometry={whiteMarkings} receiveShadow>
        <meshStandardMaterial
          color="#f1f5f9"
          roughness={0.55}
          polygonOffset
          polygonOffsetFactor={-8}
        />
      </mesh>
      <mesh geometry={yellowMarkings} receiveShadow>
        <meshStandardMaterial
          color="#facc15"
          roughness={0.55}
          polygonOffset
          polygonOffsetFactor={-8}
        />
      </mesh>
      <mesh geometry={bikeLaneMarkings} receiveShadow>
        <meshStandardMaterial
          color="#15803d"
          roughness={0.72}
          polygonOffset
          polygonOffsetFactor={-7}
        />
      </mesh>

      {/* Kailasagiri Bored Mountain Tunnel Concrete Barrel & Underpass Retaining Walls */}
      {mergedTunnelConcrete && (
        <mesh geometry={mergedTunnelConcrete} castShadow receiveShadow>
          <meshStandardMaterial
            vertexColors
            map={concreteRoadTex.map}
            roughness={0.85}
          />
        </mesh>
      )}
      {mergedTunnelLights && (
        <mesh geometry={mergedTunnelLights}>
          <meshStandardMaterial
            color="#fef3c7"
            emissive="#fbbf24"
            emissiveIntensity={1.35}
          />
        </mesh>
      )}

      {/* Flyover & River Bridge T-Shaped Concrete Piers */}
      {mergedPiers && (
        <mesh geometry={mergedPiers} castShadow receiveShadow>
          <meshStandardMaterial
            vertexColors
            map={concreteRoadTex.map}
            roughness={0.84}
            metalness={0.05}
          />
        </mesh>
      )}

      {/* Intersection Pavement Aprons (arm-aligned stop lines & crosswalks built in RoadGeometryBuilder) */}
      {INTERSECTION_NODES.filter(
        (n) =>
          n.type !== 'roundabout_5way' &&
          n.type !== 'roundabout_4way' &&
          n.type !== 'roundabout_3way' &&
          n.type !== 'underpass_portal'
      ).map((node) => (
        <mesh
          key={node.id}
          position={[node.position[0], node.position[1] + 0.048, node.position[2]]}
          rotation={[-Math.PI / 2, 0, 0]}
          receiveShadow
        >
          <circleGeometry args={[node.radius * 0.72, 32]} />
          <meshStandardMaterial
            map={weatheredAsphaltTex.map}
            normalMap={weatheredAsphaltTex.normalMap}
            roughness={isWet ? 0.24 : 0.85}
            metalness={isWet ? 0.22 : 0.03}
            polygonOffset
            polygonOffsetFactor={-4}
          />
        </mesh>
      ))}

      {/* Secondary Multi-Entry Roundabouts (Jubilee 4-Way 2-Lane & Industrial 3-Way Single-Lane) */}
      {ROUNDABOUT_DEFS.filter((rb) => rb.id !== 'int-central-roundabout').map(
        (rb) => (
          <group
            key={rb.id}
            position={[rb.center[0], rb.elevation + 0.045, rb.center[1]]}
          >
            <mesh rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
              <ringGeometry
                args={[rb.innerRadius, rb.outerRadius + 2.5, 48]}
              />
              <meshStandardMaterial
                map={weatheredAsphaltTex.map}
                normalMap={weatheredAsphaltTex.normalMap}
                roughness={isWet ? 0.24 : 0.84}
                metalness={isWet ? 0.22 : 0.03}
                polygonOffset
                polygonOffsetFactor={-5}
              />
            </mesh>
            {rb.lanes >= 2 && (
              <mesh
                position={[0, 0.025, 0]}
                rotation={[-Math.PI / 2, 0, 0]}
                receiveShadow
              >
                <ringGeometry
                  args={[
                    rb.innerRadius + rb.roadwayWidth * 0.48,
                    rb.innerRadius + rb.roadwayWidth * 0.52,
                    48,
                  ]}
                />
                <meshStandardMaterial color="#f1f5f9" roughness={0.6} />
              </mesh>
            )}
            <mesh position={[0, 0.22, 0]} castShadow receiveShadow>
              <cylinderGeometry
                args={[rb.innerRadius, rb.innerRadius + 0.4, 0.44, 36]}
              />
              <meshStandardMaterial color="#9ca3af" roughness={0.8} />
            </mesh>
            <mesh position={[0, 0.46, 0]} receiveShadow>
              <cylinderGeometry
                args={[
                  Math.max(2, rb.innerRadius - 1.2),
                  Math.max(2, rb.innerRadius - 1.2),
                  0.1,
                  36,
                ]}
              />
              <meshStandardMaterial color="#3f7328" roughness={0.92} />
            </mesh>
          </group>
        )
      )}

      {/* Paved Parking Areas with Driveways, Curbs, Stalls & Wheel Stops */}
      {PARKING_AREAS.map((park) => {
        const dx = park.drivewayEnd[0] - park.drivewayStart[0];
        const dz = park.drivewayEnd[1] - park.drivewayStart[1];
        const driveLen = Math.hypot(dx, dz);
        const driveAngle = Math.atan2(dx, dz);
        const stallW = (park.width - 6) / park.stallsPerRow;

        return (
          <group key={park.id}>
            {/* Access Driveway Connecting Lot to Adjacent Road */}
            <mesh
              position={[
                (park.drivewayStart[0] + park.drivewayEnd[0]) * 0.5,
                park.elevation + 0.035,
                (park.drivewayStart[1] + park.drivewayEnd[1]) * 0.5,
              ]}
              rotation={[0, driveAngle, 0]}
              receiveShadow
            >
              <boxGeometry
                args={[park.drivewayWidth, 0.1, driveLen + 4]}
              />
              <meshStandardMaterial
                map={weatheredAsphaltTex.map}
                roughness={isWet ? 0.25 : 0.86}
                metalness={isWet ? 0.2 : 0.03}
              />
            </mesh>

            {/* Main Parking Plaza Apron */}
            <group
              position={[park.center[0], park.elevation + 0.04, park.center[1]]}
              rotation={[0, park.rotY, 0]}
            >
              <mesh receiveShadow>
                <boxGeometry args={[park.width, 0.12, park.depth]} />
                <meshStandardMaterial
                  map={weatheredAsphaltTex.map}
                  normalMap={weatheredAsphaltTex.normalMap}
                  roughness={isWet ? 0.25 : 0.86}
                  metalness={isWet ? 0.2 : 0.03}
                />
              </mesh>
              {/* Concrete Perimeter Curbs */}
              <mesh position={[0, 0.15, -park.depth * 0.5]} castShadow>
                <boxGeometry args={[park.width + 0.4, 0.22, 0.35]} />
                <meshStandardMaterial color="#9ca3af" roughness={0.85} />
              </mesh>
              <mesh position={[-park.width * 0.5, 0.15, 0]} castShadow>
                <boxGeometry args={[0.35, 0.22, park.depth]} />
                <meshStandardMaterial color="#9ca3af" roughness={0.85} />
              </mesh>
              <mesh position={[park.width * 0.5, 0.15, 0]} castShadow>
                <boxGeometry args={[0.35, 0.22, park.depth]} />
                <meshStandardMaterial color="#9ca3af" roughness={0.85} />
              </mesh>

              {/* Painted White Stall Lines & Concrete Wheel Stops */}
              {Array.from({ length: park.stallsPerRow + 1 }).map((_, idx) => {
                const lx = -park.width * 0.5 + 3 + idx * stallW;
                return (
                  <group key={`stall-line-${idx}`}>
                    <mesh
                      position={[lx, 0.075, -park.depth * 0.5 + 3.2]}
                      rotation={[-Math.PI / 2, 0, 0]}
                    >
                      <planeGeometry args={[0.14, 5.2]} />
                      <meshStandardMaterial color="#f8fafc" roughness={0.6} />
                    </mesh>
                    {park.stallRows > 1 && (
                      <mesh
                        position={[lx, 0.075, park.depth * 0.5 - 3.2]}
                        rotation={[-Math.PI / 2, 0, 0]}
                      >
                        <planeGeometry args={[0.14, 5.2]} />
                        <meshStandardMaterial color="#f8fafc" roughness={0.6} />
                      </mesh>
                    )}
                  </group>
                );
              })}

              {Array.from({ length: park.stallsPerRow }).map((_, idx) => {
                const sx = -park.width * 0.5 + 3 + (idx + 0.5) * stallW;
                return (
                  <mesh
                    key={`wheelstop-${idx}`}
                    position={[sx, 0.12, -park.depth * 0.5 + 1.2]}
                  >
                    <boxGeometry args={[1.6, 0.12, 0.18]} />
                    <meshStandardMaterial
                      color={idx === 0 ? '#3b82f6' : '#eab308'}
                      roughness={0.7}
                    />
                  </mesh>
                );
              })}
            </group>
          </group>
        );
      })}

      {/* Central 5-Way Monument Roundabout (0, 0, 0) */}
      <group position={[0, 0.285, 0]}>
        <mesh rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
          <ringGeometry
            args={[
              CENTRAL_ROUNDABOUT.innerRadius,
              CENTRAL_ROUNDABOUT.outerRadius + 4,
              64,
            ]}
          />
          <meshStandardMaterial
            map={weatheredAsphaltTex.map}
            normalMap={weatheredAsphaltTex.normalMap}
            roughness={isWet ? 0.22 : 0.84}
            metalness={isWet ? 0.24 : 0.04}
            polygonOffset
            polygonOffsetFactor={-5}
          />
        </mesh>

        <mesh
          position={[0, 0.035, 0]}
          rotation={[-Math.PI / 2, 0, 0]}
          receiveShadow
        >
          <ringGeometry
            args={[
              CENTRAL_ROUNDABOUT.innerRadius + 9.2,
              CENTRAL_ROUNDABOUT.innerRadius + 9.55,
              64,
            ]}
          />
          <meshStandardMaterial color="#f1f5f9" roughness={0.6} />
        </mesh>

        <mesh position={[0, 0.28, 0]} castShadow receiveShadow>
          <cylinderGeometry
            args={[
              CENTRAL_ROUNDABOUT.innerRadius,
              CENTRAL_ROUNDABOUT.innerRadius + 0.6,
              0.56,
              48,
            ]}
          />
          <meshStandardMaterial color="#9ca3af" roughness={0.8} />
        </mesh>
        <mesh position={[0, 0.58, 0]} receiveShadow>
          <cylinderGeometry
            args={[
              CENTRAL_ROUNDABOUT.innerRadius - 1.8,
              CENTRAL_ROUNDABOUT.innerRadius - 1.8,
              0.12,
              48,
            ]}
          />
          <meshStandardMaterial color="#3f7328" roughness={0.92} />
        </mesh>

        <mesh position={[0, 1.4, 0]} castShadow receiveShadow>
          <cylinderGeometry args={[6.5, 8.2, 1.6, 24]} />
          <meshStandardMaterial color="#d6d3cd" roughness={0.75} />
        </mesh>
        <mesh position={[0, 3.2, 0]} castShadow receiveShadow>
          <cylinderGeometry args={[3.4, 4.6, 2.2, 16]} />
          <meshStandardMaterial color="#e7e2d8" roughness={0.65} />
        </mesh>
        <mesh position={[0, 13.5, 0]} castShadow receiveShadow>
          <cylinderGeometry args={[0.9, 2.3, 19, 12]} />
          <meshStandardMaterial
            color="#f1ede4"
            roughness={0.5}
            metalness={0.15}
          />
        </mesh>
        <mesh position={[0, 24.5, 0]} castShadow>
          <coneGeometry args={[1.05, 3.5, 12]} />
          <meshStandardMaterial
            color="#d97706"
            roughness={0.32}
            metalness={0.65}
          />
        </mesh>

        {zebraAngles.map((ang, idx) => {
          const dist = CENTRAL_ROUNDABOUT.outerRadius + 2.5;
          const zx = Math.cos(ang) * dist;
          const zz = Math.sin(ang) * dist;
          return (
            <group
              key={`zebra-${idx}`}
              position={[zx, 0.045, zz]}
              rotation={[0, -ang + Math.PI / 2, 0]}
            >
              {[-6, -4, -2, 0, 2, 4, 6].map((offset) => (
                <mesh
                  key={offset}
                  position={[offset, 0, 0]}
                  rotation={[-Math.PI / 2, 0, 0]}
                  receiveShadow
                >
                  <planeGeometry args={[0.95, 4.2]} />
                  <meshStandardMaterial color="#f8fafc" roughness={0.6} />
                </mesh>
              ))}
            </group>
          );
        })}
      </group>
    </group>
  );
});
