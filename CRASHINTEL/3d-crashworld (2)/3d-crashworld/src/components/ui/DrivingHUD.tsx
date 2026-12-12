import { useEffect, useRef } from 'react';
import {
  Camera,
  Car,
  Compass,
  Flag,
  Gamepad2,
  Lightbulb,
  MapPin,
  Navigation,
  Pause,
  Play,
  RotateCcw,
  Sliders,
  Volume2,
  VolumeX,
  Wrench,
} from 'lucide-react';
import {
  LIGHTING_PRESETS,
  WEATHER_PRESETS,
  type LightingPresetId,
  type WeatherPresetId,
} from '../../city/CityConfig';
import { getRacingCheckpoints, getRacingCircuitSamples } from '../../city/RacingCircuitData';
import type { CityDestination } from '../../city/RoadNavigation';
import {
  getPrecomputedRoadCurves,
  PLAYABLE_CITY_RADIUS,
} from '../../city/RoadNetworkData';
import { VEHICLE_CATALOG, type VehicleId } from '../../vehicles/VehicleCatalog';
import {
  DRIVING_CAMERA_LABELS,
  DRIVING_CAMERA_ORDER,
  type DrivingCameraMode,
  type DrivingTelemetry,
} from '../vehicles/PlayerVehicleRig';

interface DrivingHUDProps {
  vehicleId: VehicleId;
  telemetry: DrivingTelemetry;
  drivingCamera: DrivingCameraMode;
  isRacingMode: boolean;
  isPaused: boolean;
  isMuted: boolean;
  gamepadConnected: boolean;
  lightingPreset: LightingPresetId;
  weatherPreset: WeatherPresetId;
  headlightsOn: boolean;
  highBeam: boolean;
  leftIndicator: boolean;
  rightIndicator: boolean;
  hazardOn: boolean;
  onSelectCamera: (cam: DrivingCameraMode) => void;
  onTogglePause: () => void;
  onResetVehicle: () => void;
  onRepairVehicle: () => void;
  onToggleMute: () => void;
  onToggleHeadlights: () => void;
  onToggleHighBeam: () => void;
  onToggleLeftIndicator: () => void;
  onToggleRightIndicator: () => void;
  onToggleHazard: () => void;
  onSelectLighting: (l: LightingPresetId) => void;
  onSelectWeather: (w: WeatherPresetId) => void;
  onOpenGarage: () => void;
  onOpenScenarios: () => void;
  onOpenSettings: () => void;
  onOpenNavigation: () => void;
  activeDestination: CityDestination | null;
  onCancelNavigation: () => void;
  onExitDriving: () => void;
}

function formatLapTime(ms: number): string {
  const totalSec = Math.max(0, ms / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = Math.floor(totalSec % 60);
  const tenths = Math.floor((ms % 1000) / 10);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(tenths).padStart(2, '0')}`;
}

export function DrivingHUD({
  vehicleId,
  telemetry,
  drivingCamera,
  isRacingMode,
  isPaused,
  isMuted,
  gamepadConnected,
  lightingPreset,
  weatherPreset,
  headlightsOn,
  highBeam,
  leftIndicator,
  rightIndicator,
  hazardOn,
  onSelectCamera,
  onTogglePause,
  onResetVehicle,
  onRepairVehicle,
  onToggleMute,
  onToggleHeadlights,
  onToggleHighBeam,
  onToggleLeftIndicator,
  onToggleRightIndicator,
  onToggleHazard,
  onSelectLighting,
  onSelectWeather,
  onOpenGarage,
  onOpenScenarios,
  onOpenSettings,
  onOpenNavigation,
  activeDestination,
  onCancelNavigation,
  onExitDriving,
}: DrivingHUDProps) {
  const minimapRef = useRef<HTMLCanvasElement | null>(null);
  const spec = VEHICLE_CATALOG[vehicleId];

  // Real-time Canvas Minimap Updater
  useEffect(() => {
    const canvas = minimapRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const size = 164;
    const half = size * 0.5;
    const scale = (half - 10) / PLAYABLE_CITY_RADIUS;
    const toMapX = (wx: number) => half + wx * scale;
    const toMapY = (wz: number) => half + wz * scale;

    ctx.clearRect(0, 0, size, size);
    ctx.fillStyle = 'rgba(10, 16, 30, 0.9)';
    ctx.fillRect(0, 0, size, size);

    // City Boundary Circle
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.45)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(half, half, PLAYABLE_CITY_RADIUS * scale, 0, Math.PI * 2);
    ctx.stroke();

    // Road Network
    const curves = getPrecomputedRoadCurves();
    for (const { def, samples } of curves) {
      ctx.strokeStyle = def.isElevated
        ? '#f59e0b'
        : def.category === 'national_highway'
          ? '#60a5fa'
          : '#64748b';
      ctx.lineWidth = def.category === 'national_highway' ? 2.2 : 1.2;
      ctx.beginPath();
      samples.forEach((p, idx) => {
        const mx = toMapX(p.x);
        const my = toMapY(p.z);
        if (idx === 0) ctx.moveTo(mx, my);
        else ctx.lineTo(mx, my);
      });
      ctx.stroke();
    }

    // Racing Circuit & Checkpoints
    const circuitSamples = getRacingCircuitSamples();
    ctx.strokeStyle = isRacingMode ? '#22c55e' : 'rgba(34, 197, 94, 0.45)';
    ctx.lineWidth = isRacingMode ? 2.4 : 1.4;
    ctx.beginPath();
    circuitSamples.forEach((p, idx) => {
      const mx = toMapX(p.x);
      const my = toMapY(p.z);
      if (idx === 0) ctx.moveTo(mx, my);
      else ctx.lineTo(mx, my);
    });
    ctx.closePath();
    ctx.stroke();

    if (isRacingMode) {
      const cps = getRacingCheckpoints();
      cps.forEach((cp) => {
        ctx.fillStyle =
          cp.index === telemetry.activeCheckpointIndex ? '#22c55e' : '#38bdf8';
        ctx.beginPath();
        ctx.arc(
          toMapX(cp.position.x),
          toMapY(cp.position.z),
          cp.index === telemetry.activeCheckpointIndex ? 3.8 : 2.2,
          0,
          Math.PI * 2
        );
        ctx.fill();
      });
    }

    // Active Navigation Route Line on Minimap
    if (telemetry.navRoutePoints.length >= 2) {
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      telemetry.navRoutePoints.forEach(([rx, rz], idx) => {
        const mx = toMapX(rx);
        const my = toMapY(rz);
        if (idx === 0) ctx.moveTo(mx, my);
        else ctx.lineTo(mx, my);
      });
      ctx.stroke();
    }

    // Player Vehicle Arrow
    const px = toMapX(telemetry.x);
    const py = toMapY(telemetry.z);
    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(-telemetry.yaw);
    ctx.fillStyle = '#f8fafc';
    ctx.beginPath();
    ctx.moveTo(0, 6);
    ctx.lineTo(-4.5, -5);
    ctx.lineTo(0, -2.5);
    ctx.lineTo(4.5, -5);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }, [telemetry, isRacingMode]);

  const rpmRatio = Math.min(1, telemetry.rpm / 6800);
  const surfaceLabel = telemetry.surfaceType.replace('_', ' ').toUpperCase();

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        pointerEvents: 'none',
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'space-between',
        padding: '14px',
        zIndex: 20,
      }}
    >
      {/* Cockpit Severe Damage Windshield Crack SVG Overlay */}
      {drivingCamera === 'cockpit' && telemetry.damageLevel >= 3 && (
        <svg
          aria-hidden="true"
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          style={{
            position: 'fixed',
            inset: 0,
            width: '100%',
            height: '100%',
            opacity: 0.45,
            pointerEvents: 'none',
          }}
        >
          <path
            d="M22,12 L34,28 L29,42 M34,28 L48,33 M34,28 L21,31 L14,44"
            stroke="#e2e8f0"
            strokeWidth="0.35"
            fill="none"
          />
        </svg>
      )}

      {/* Cockpit Virtual Rear-View Compass Badge (compact top-center overhead mirror position) */}
      {drivingCamera === 'cockpit' && (
        <div
          style={{
            position: 'fixed',
            top: '116px',
            left: '50%',
            transform: 'translateX(-50%)',
            background: 'rgba(11, 18, 33, 0.78)',
            border: '1px solid rgba(148, 163, 184, 0.28)',
            borderRadius: '999px',
            padding: '2px 12px',
            fontSize: '10px',
            color: '#cbd5e1',
          }}
        >
          MIRROR HDG {Math.round(((telemetry.yaw * 180) / Math.PI + 360) % 360)}°
        </div>
      )}

      {/* Top Row: Telemetry Pill + Racing Banner + Quick Controls */}
      <div
        style={{
          display: 'flex',
          alignItems: 'flex-start',
          justifyContent: 'space-between',
          gap: '10px',
          flexWrap: 'wrap',
        }}
      >
        {/* Top-Left Vehicle & Grip Pill */}
        <div
          style={{
            pointerEvents: 'auto',
            background: 'var(--hud-bg)',
            border: '1px solid var(--hud-border)',
            borderRadius: '14px',
            padding: '8px 14px',
            backdropFilter: 'blur(12px)',
            display: 'flex',
            alignItems: 'center',
            gap: '12px',
          }}
        >
          <Car size={18} color="#60a5fa" aria-hidden="true" />
          <div>
            <div style={{ fontWeight: 700, fontSize: '13px' }}>{spec.shortName}</div>
            <div style={{ fontSize: '11px', color: 'var(--hud-muted)' }}>
              {isRacingMode ? 'GP Racing' : 'Free Drive'} •{' '}
              {DRIVING_CAMERA_LABELS[drivingCamera]}
            </div>
          </div>
          <div
            style={{
              borderLeft: '1px solid var(--hud-border)',
              paddingLeft: '10px',
              fontSize: '11px',
            }}
          >
            <div style={{ color: '#38bdf8', fontWeight: 600 }}>{surfaceLabel}</div>
            <div style={{ color: 'var(--hud-muted)' }}>
              Grip {Math.round(telemetry.gripMultiplier * 100)}%
            </div>
          </div>
          {gamepadConnected && (
            <span
              title="Gamepad Connected"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '4px',
                fontSize: '11px',
                color: '#4ade80',
                background: 'rgba(34,197,94,0.16)',
                padding: '3px 8px',
                borderRadius: '999px',
              }}
            >
              <Gamepad2 size={13} />
              <span>PAD</span>
            </span>
          )}
        </div>

        {/* Top-Center Racing Checkpoint & Lap Banner */}
        {isRacingMode && (
          <div
            style={{
              pointerEvents: 'auto',
              background: 'var(--hud-bg)',
              border: '1px solid rgba(56, 189, 248, 0.45)',
              borderRadius: '14px',
              padding: '8px 16px',
              backdropFilter: 'blur(12px)',
              display: 'flex',
              alignItems: 'center',
              gap: '14px',
            }}
          >
            <Flag size={16} color="#22c55e" aria-hidden="true" />
            <div style={{ fontSize: '12px' }}>
              <strong>LAP {telemetry.lap}</strong> •{' '}
              <span style={{ fontVariantNumeric: 'tabular-nums' }}>
                {formatLapTime(telemetry.lapTimeMs)}
              </span>
              {telemetry.bestLapMs !== null && (
                <span style={{ color: '#4ade80', marginLeft: '8px' }}>
                  Best {formatLapTime(telemetry.bestLapMs)}
                </span>
              )}
            </div>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '6px',
                borderLeft: '1px solid var(--hud-border)',
                paddingLeft: '12px',
                fontSize: '12px',
              }}
            >
              <Navigation
                size={15}
                color="#22c55e"
                style={{
                  transform: `rotate(${(-telemetry.nextCheckpointAngleRad * 180) / Math.PI}deg)`,
                }}
              />
              <span>
                CP {telemetry.activeCheckpointIndex === 0 ? 'FINISH' : telemetry.activeCheckpointIndex}{' '}
                ({telemetry.nextCheckpointDist}m)
              </span>
            </div>
          </div>
        )}

        {/* Top-Center GPS Navigation Guidance Banner */}
        {activeDestination && telemetry.navInstruction && (
          <div
            style={{
              pointerEvents: 'auto',
              background: 'var(--hud-bg)',
              border: '1px solid rgba(56, 189, 248, 0.5)',
              borderRadius: '14px',
              padding: '8px 14px',
              backdropFilter: 'blur(12px)',
              display: 'flex',
              alignItems: 'center',
              gap: '10px',
              fontSize: '12px',
            }}
          >
            <MapPin size={15} color="#38bdf8" />
            <div>
              <strong>{telemetry.navInstruction}</strong>
              <span style={{ color: 'var(--hud-muted)', marginLeft: '8px' }}>
                {telemetry.navRemainingM !== null
                  ? telemetry.navRemainingM >= 1000
                    ? `${(telemetry.navRemainingM / 1000).toFixed(2)} km`
                    : `${telemetry.navRemainingM} m`
                  : ''}{' '}
                {telemetry.navEtaSec !== null ? `• ~${telemetry.navEtaSec}s` : ''}
              </span>
            </div>
            <button
              type="button"
              onClick={onCancelNavigation}
              style={{
                background: 'rgba(239,68,68,0.2)',
                border: '1px solid rgba(248,113,113,0.4)',
                borderRadius: '6px',
                padding: '2px 7px',
                fontSize: '11px',
              }}
            >
              End
            </button>
          </div>
        )}

        {/* Top-Right Action Toolbar */}
        <div
          style={{
            pointerEvents: 'auto',
            background: 'var(--hud-bg)',
            border: '1px solid var(--hud-border)',
            borderRadius: '14px',
            padding: '7px 10px',
            backdropFilter: 'blur(12px)',
            display: 'flex',
            alignItems: 'center',
            gap: '6px',
            flexWrap: 'wrap',
          }}
        >
          <select
            aria-label="Driving Camera Mode"
            value={drivingCamera}
            onChange={(e) => onSelectCamera(e.target.value as DrivingCameraMode)}
            style={selectStyle}
          >
            {DRIVING_CAMERA_ORDER.map((c) => (
              <option key={c} value={c}>
                {DRIVING_CAMERA_LABELS[c]}
              </option>
            ))}
          </select>

          <select
            aria-label="Lighting Preset"
            value={lightingPreset}
            onChange={(e) => onSelectLighting(e.target.value as LightingPresetId)}
            style={selectStyle}
          >
            {Object.values(LIGHTING_PRESETS).map((l) => (
              <option key={l.id} value={l.id}>
                {l.label}
              </option>
            ))}
          </select>

          <select
            aria-label="Weather Preset"
            value={weatherPreset}
            onChange={(e) => onSelectWeather(e.target.value as WeatherPresetId)}
            style={selectStyle}
          >
            {Object.values(WEATHER_PRESETS).map((w) => (
              <option key={w.id} value={w.id}>
                {w.label}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={onToggleMute}
            title={isMuted ? 'Unmute Audio' : 'Mute Audio'}
            style={btnStyle(false)}
          >
            {isMuted ? <VolumeX size={14} /> : <Volume2 size={14} />}
          </button>

          <button
            type="button"
            onClick={onResetVehicle}
            title="Reset Vehicle to Safe Road (R)"
            style={btnStyle(false)}
          >
            <RotateCcw size={14} />
            <span>Reset</span>
          </button>

          {telemetry.damageLevel > 0 && (
            <button
              type="button"
              onClick={onRepairVehicle}
              title="Repair Vehicle Damage"
              style={btnStyle(true)}
            >
              <Wrench size={14} />
              <span>Repair</span>
            </button>
          )}

          <button
            type="button"
            onClick={onTogglePause}
            style={btnStyle(isPaused)}
          >
            {isPaused ? <Play size={14} /> : <Pause size={14} />}
            <span>{isPaused ? 'Resume' : 'Pause'}</span>
          </button>

          <button type="button" onClick={onOpenNavigation} style={btnStyle(Boolean(activeDestination))}>
            <MapPin size={14} />
            <span>GPS Map</span>
          </button>

          <button type="button" onClick={onOpenSettings} style={btnStyle(false)}>
            <Sliders size={14} />
            <span>Steering</span>
          </button>

          <button type="button" onClick={onOpenScenarios} style={btnStyle(false)}>
            <MapPin size={14} />
            <span>Scenarios</span>
          </button>

          <button type="button" onClick={onOpenGarage} style={btnStyle(false)}>
            <Car size={14} />
            <span>Garage</span>
          </button>

          <button type="button" onClick={onExitDriving} style={btnStyle(false)}>
            <Compass size={14} />
            <span>City Views</span>
          </button>
        </div>
      </div>

      {/* Bottom Row: Real-Time Minimap + Light Controls + Digital Speedometer */}
      <div
        style={{
          display: 'flex',
          alignItems: 'flex-end',
          justifyContent: 'space-between',
          gap: '12px',
        }}
      >
        {/* Bottom-Left: Real-Time Minimap */}
        <div
          style={{
            pointerEvents: 'auto',
            background: 'var(--hud-bg)',
            border: '1px solid var(--hud-border)',
            borderRadius: '14px',
            padding: '8px',
            backdropFilter: 'blur(12px)',
          }}
        >
          <canvas
            ref={minimapRef}
            width={164}
            height={164}
            style={{
              display: 'block',
              borderRadius: '10px',
              border: '1px solid rgba(148,163,184,0.2)',
            }}
          />
          <div
            style={{
              fontSize: '10px',
              color: 'var(--hud-muted)',
              textAlign: 'center',
              marginTop: '4px',
            }}
          >
            3000m City & GP Map
          </div>
        </div>

        {/* Bottom-Center: Camera & Vehicle Lighting Quick Pills */}
        <div
          style={{
            pointerEvents: 'auto',
            background: 'var(--hud-bg)',
            border: '1px solid var(--hud-border)',
            borderRadius: '12px',
            padding: '6px 10px',
            display: 'flex',
            alignItems: 'center',
            gap: '6px',
            flexWrap: 'wrap',
          }}
        >
          <button
            type="button"
            onClick={() => {
              const idx = DRIVING_CAMERA_ORDER.indexOf(drivingCamera);
              onSelectCamera(
                DRIVING_CAMERA_ORDER[(idx + 1) % DRIVING_CAMERA_ORDER.length]
              );
            }}
            style={btnStyle(false)}
          >
            <Camera size={13} />
            <span>Cam (C)</span>
          </button>
          <button
            type="button"
            onClick={onToggleHeadlights}
            style={btnStyle(headlightsOn)}
          >
            <Lightbulb size={13} />
            <span>Lights (L)</span>
          </button>
          {headlightsOn && (
            <button
              type="button"
              onClick={onToggleHighBeam}
              style={btnStyle(highBeam)}
            >
              <span>High Beam</span>
            </button>
          )}
          <button
            type="button"
            onClick={onToggleLeftIndicator}
            style={btnStyle(leftIndicator)}
          >
            <span>◀ (Z)</span>
          </button>
          <button
            type="button"
            onClick={onToggleHazard}
            style={btnStyle(hazardOn)}
          >
            <span>Hazard (H)</span>
          </button>
          <button
            type="button"
            onClick={onToggleRightIndicator}
            style={btnStyle(rightIndicator)}
          >
            <span>(X) ▶</span>
          </button>
        </div>

        {/* Bottom-Right: Digital Speedometer, Gear, RPM & Health */}
        <div
          style={{
            pointerEvents: 'auto',
            minWidth: '205px',
            background: 'var(--hud-bg)',
            border: '1px solid var(--hud-border)',
            borderRadius: '14px',
            padding: '12px 16px',
            backdropFilter: 'blur(12px)',
          }}
        >
          <div
            style={{
              display: 'flex',
              alignItems: 'baseline',
              justifyContent: 'space-between',
            }}
          >
            <div>
              <span
                style={{
                  fontSize: '34px',
                  fontWeight: 800,
                  fontVariantNumeric: 'tabular-nums',
                  lineHeight: 1,
                }}
              >
                {telemetry.speedKmh}
              </span>
              <span
                style={{
                  fontSize: '12px',
                  color: 'var(--hud-muted)',
                  marginLeft: '4px',
                }}
              >
                km/h
              </span>
            </div>
            <div
              style={{
                background: 'var(--hud-active)',
                borderRadius: '8px',
                padding: '4px 10px',
                fontWeight: 800,
                fontSize: '16px',
              }}
            >
              {telemetry.gear}
            </div>
          </div>

          {/* RPM Bar */}
          <div
            style={{
              height: '6px',
              background: 'rgba(148, 163, 184, 0.2)',
              borderRadius: '999px',
              marginTop: '8px',
              overflow: 'hidden',
            }}
          >
            <div
              style={{
                height: '100%',
                width: `${Math.round(rpmRatio * 100)}%`,
                background:
                  rpmRatio > 0.85
                    ? '#ef4444'
                    : rpmRatio > 0.6
                      ? '#f59e0b'
                      : '#38bdf8',
                transition: 'width 0.06s linear',
              }}
            />
          </div>

          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              fontSize: '11px',
              color: 'var(--hud-muted)',
              marginTop: '6px',
            }}
          >
            <span>{telemetry.rpm} RPM</span>
            <span
              style={{
                color:
                  telemetry.damageHealth < 55
                    ? '#f87171'
                    : telemetry.damageHealth < 85
                      ? '#fbbf24'
                      : '#4ade80',
              }}
            >
              Integrity {telemetry.damageHealth}%
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}

const selectStyle: React.CSSProperties = {
  background: 'var(--hud-surface)',
  color: 'var(--hud-text)',
  border: '1px solid var(--hud-border)',
  borderRadius: '8px',
  padding: '4px 8px',
  fontSize: '12px',
};

function btnStyle(active: boolean): React.CSSProperties {
  return {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '5px',
    background: active ? 'var(--hud-active)' : 'var(--hud-surface)',
    border: `1px solid ${active ? 'var(--hud-active-border)' : 'var(--hud-border)'}`,
    borderRadius: '8px',
    padding: '5px 9px',
    fontSize: '11px',
    fontWeight: 600,
  };
}
