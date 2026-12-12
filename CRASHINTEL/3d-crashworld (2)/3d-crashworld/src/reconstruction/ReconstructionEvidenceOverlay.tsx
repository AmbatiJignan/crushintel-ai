import React from 'react';
import { Line, Html } from '@react-three/drei';
import type { ReconstructionPayload } from '../types/reconstruction';
import type { ReconstructionFrameState } from './ReconstructionTimeline';

interface ReconstructionEvidenceOverlayProps {
  payload: ReconstructionPayload;
  frame: ReconstructionFrameState;
  showPaths: boolean;
  showMarkers: boolean;
}

export const ReconstructionEvidenceOverlay: React.FC<ReconstructionEvidenceOverlayProps> = ({
  payload,
  frame,
  showPaths,
  showMarkers,
}) => {
  const isAssumedPath = payload.is_illustrative_only;
  const [cx, cy, cz] = frame.collisionPoint;
  const impactLabel = payload.collision.impact_type.value || 'undetermined';
  const skidLength = payload.collision.skid_length_m.value;

  return (
    <group name="reconstruction-evidence-overlay">
      {/* Trajectory lines (dashed when illustrative / ASSUMED) */}
      {showPaths && frame.trajectoryA.length >= 2 && (
        <Line
          points={frame.trajectoryA}
          color="#38bdf8"
          lineWidth={3}
          dashed={isAssumedPath}
          dashSize={0.9}
          gapSize={0.5}
        />
      )}
      {showPaths && frame.trajectoryB.length >= 2 && (
        <Line
          points={frame.trajectoryB}
          color="#f59e0b"
          lineWidth={3}
          dashed={isAssumedPath}
          dashSize={0.9}
          gapSize={0.5}
        />
      )}

      {/* Measured skid mark path on road surface */}
      {showMarkers && frame.skidTrailPoints.length >= 2 && (
        <>
          <Line
            points={frame.skidTrailPoints}
            color="#1e293b"
            lineWidth={6}
          />
          <Line
            points={frame.skidTrailPoints.map(([x, y, z]) => [x, y + 0.03, z])}
            color="#f43f5e"
            lineWidth={2}
            dashed
            dashSize={0.45}
            gapSize={0.3}
          />
        </>
      )}

      {/* Collision reticle + uncertainty ring */}
      {showMarkers && (
        <group position={[cx, cy, cz]}>
          <mesh rotation={[-Math.PI / 2, 0, 0]}>
            <ringGeometry args={[1.4, 1.85, 36]} />
            <meshBasicMaterial
              color={frame.impactActive ? '#ef4444' : '#f97316'}
              transparent
              opacity={frame.impactActive ? 0.92 : 0.65}
            />
          </mesh>
          <mesh rotation={[-Math.PI / 2, 0, 0]}>
            <ringGeometry args={[2.9, 3.15, 48]} />
            <meshBasicMaterial
              color={isAssumedPath ? '#eab308' : '#38bdf8'}
              transparent
              opacity={0.45}
            />
          </mesh>
          <mesh position={[0, 1.35, 0]}>
            <octahedronGeometry args={[0.26, 0]} />
            <meshStandardMaterial
              color="#ef4444"
              emissive="#ef4444"
              emissiveIntensity={frame.impactActive ? 1.8 : 0.7}
            />
          </mesh>
          <Html position={[0, 2.75, 0]} center distanceFactor={16} zIndexRange={[15, 0]}>
            <div
              style={{
                background: 'rgba(15, 23, 42, 0.9)',
                color: '#f8fafc',
                border: '1px solid rgba(249, 115, 22, 0.85)',
                borderRadius: '6px',
                padding: '3px 8px',
                fontSize: '11px',
                whiteSpace: 'nowrap',
                pointerEvents: 'none',
              }}
            >
              <strong>Point of Impact</strong> · {impactLabel.replace(/_/g, ' ').toUpperCase()}
              {typeof skidLength === 'number' ? ` · Skid ${skidLength} m` : ' · Skid UNKNOWN'}
              {' · '}
              <span style={{ color: '#fbbf24' }}>
                {payload.collision.impact_type.provenance}
              </span>
            </div>
          </Html>
        </group>
      )}
    </group>
  );
};
