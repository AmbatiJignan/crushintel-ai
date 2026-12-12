import {
  Camera,
  Car,
  Compass,
  Crosshair,
  Film,
  Footprints,
  Home,
  Map as MapIcon,
  MapPin,
  Maximize2,
  Minimize2,
  Mouse,
  Move,
  Navigation,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Shield,
  Sun,
  Tag,
  ZoomIn,
} from 'lucide-react';
import {
  LIGHTING_PRESETS,
  WEATHER_PRESETS,
  type LightingPresetId,
  type WeatherPresetId,
} from '../../city/CityConfig';
import { CITY_DISTRICTS, type DistrictId } from '../../city/CityZones';
import type { RoadScenarioDef } from '../../city/RoadScenarios';
import {
  CAMERA_MODE_ORDER,
  CAMERA_MODE_PRESETS,
  type CameraModeId,
} from '../../controls/CameraModes';

interface CrashIntelHUDProps {
  cameraMode: CameraModeId;
  interactionTool: 'rotate' | 'pan';
  isAutoPlaying: boolean;
  lightingPreset: LightingPresetId;
  weatherPreset: WeatherPresetId;
  cameraSpeed: number;
  showLabels: boolean;
  isFullscreen: boolean;
  selectedDistrict: DistrictId | null;
  activeScenario: RoadScenarioDef | null;
  onSelectCameraMode: (mode: CameraModeId) => void;
  onCycleCameraMode: () => void;
  onResetView: () => void;
  onToggleAutoPlay: () => void;
  onSelectInteractionTool: (tool: 'rotate' | 'pan') => void;
  onSelectLighting: (preset: LightingPresetId) => void;
  onSelectWeather: (weather: WeatherPresetId) => void;
  onChangeCameraSpeed: (speed: number) => void;
  onToggleLabels: () => void;
  onToggleFullscreen: () => void;
  onSelectDistrict: (districtId: DistrictId) => void;
  onOpenGarage: () => void;
  onOpenScenarios: () => void;
  onOpenReconstruct: () => void;
  onStartPresentation: () => void;
  onReturnToCity: () => void;
}

function CameraModeIcon({ mode }: { mode: CameraModeId }) {
  switch (mode) {
    case 'aerial':
      return <Compass size={18} aria-hidden="true" />;
    case 'top':
      return <Crosshair size={18} aria-hidden="true" />;
    case 'street':
      return <Footprints size={18} aria-hidden="true" />;
    case 'side':
      return <Camera size={18} aria-hidden="true" />;
    case 'follow':
      return <Navigation size={18} aria-hidden="true" />;
    case 'cinematic':
      return <Film size={18} aria-hidden="true" />;
  }
}

export function CrashIntelHUD({
  cameraMode,
  interactionTool,
  isAutoPlaying,
  lightingPreset,
  weatherPreset,
  cameraSpeed,
  showLabels,
  isFullscreen,
  selectedDistrict,
  activeScenario,
  onSelectCameraMode,
  onCycleCameraMode,
  onResetView,
  onToggleAutoPlay,
  onSelectInteractionTool,
  onSelectLighting,
  onSelectWeather,
  onChangeCameraSpeed,
  onToggleLabels,
  onToggleFullscreen,
  onSelectDistrict,
  onOpenGarage,
  onOpenScenarios,
  onOpenReconstruct,
  onStartPresentation,
  onReturnToCity,
}: CrashIntelHUDProps) {
  const activePreset = CAMERA_MODE_PRESETS[cameraMode];

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        pointerEvents: 'none',
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'space-between',
        padding: '16px',
        zIndex: 10,
      }}
    >
      {/* Top Bar: Active View Badge + Environment & District Controls */}
      <div
        style={{
          display: 'flex',
          alignItems: 'flex-start',
          justifyContent: 'space-between',
          gap: '12px',
          flexWrap: 'wrap',
        }}
      >
        {/* Top-Left Active View Pill */}
        <div
          style={{
            pointerEvents: 'auto',
            display: 'inline-flex',
            alignItems: 'center',
            gap: '10px',
            background: 'var(--hud-bg)',
            border: '1px solid var(--hud-border)',
            borderRadius: '999px',
            padding: '8px 16px',
            backdropFilter: 'blur(12px)',
            boxShadow: '0 8px 24px rgba(0,0,0,0.35)',
          }}
        >
          <span
            style={{
              display: 'inline-flex',
              color: '#60a5fa',
            }}
          >
            <CameraModeIcon mode={cameraMode} />
          </span>
          <span style={{ fontWeight: 700, fontSize: '14px', letterSpacing: '0.01em' }}>
            {activeScenario ? activeScenario.title : activePreset.badgeLabel}
          </span>
          <span
            style={{
              fontSize: '11px',
              color: 'var(--hud-muted)',
              borderLeft: '1px solid var(--hud-border)',
              paddingLeft: '10px',
            }}
          >
            {activeScenario ? activeScenario.roadRef : '3000m × 3000m Indian City'}
          </span>
          {activeScenario && (
            <button
              type="button"
              onClick={onReturnToCity}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '4px',
                background: 'rgba(239, 68, 68, 0.2)',
                border: '1px solid rgba(248, 113, 113, 0.45)',
                borderRadius: '999px',
                padding: '3px 10px',
                fontSize: '11px',
                fontWeight: 600,
              }}
            >
              <RotateCcw size={12} aria-hidden="true" />
              <span>Exit Scenario</span>
            </button>
          )}
          {(cameraMode === 'follow' || cameraMode === 'cinematic') && (
            <button
              type="button"
              onClick={onToggleAutoPlay}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '4px',
                background: 'var(--hud-active)',
                border: '1px solid var(--hud-active-border)',
                borderRadius: '999px',
                padding: '3px 10px',
                fontSize: '11px',
                fontWeight: 600,
              }}
            >
              {isAutoPlaying ? (
                <>
                  <Pause size={12} aria-hidden="true" />
                  <span>Pause</span>
                </>
              ) : (
                <>
                  <Play size={12} aria-hidden="true" />
                  <span>Resume</span>
                </>
              )}
            </button>
          )}
        </div>

        {/* Top-Right Compact Environment & District Controls */}
        <div
          style={{
            pointerEvents: 'auto',
            display: 'flex',
            alignItems: 'center',
            gap: '8px',
            flexWrap: 'wrap',
            background: 'var(--hud-bg)',
            border: '1px solid var(--hud-border)',
            borderRadius: '14px',
            padding: '8px 12px',
            backdropFilter: 'blur(12px)',
            boxShadow: '0 8px 24px rgba(0,0,0,0.35)',
          }}
        >
          <label
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              fontSize: '12px',
              color: 'var(--hud-muted)',
            }}
          >
            <MapPin size={14} aria-hidden="true" />
            <select
              aria-label="Select City District"
              value={selectedDistrict ?? ''}
              onChange={(e) => {
                if (e.target.value) {
                  onSelectDistrict(e.target.value as DistrictId);
                }
              }}
              style={{
                background: 'var(--hud-surface)',
                color: 'var(--hud-text)',
                border: '1px solid var(--hud-border)',
                borderRadius: '8px',
                padding: '4px 8px',
                fontSize: '12px',
              }}
            >
              <option value="" disabled>
                Jump to District...
              </option>
              {CITY_DISTRICTS.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.shortLabel}
                </option>
              ))}
            </select>
          </label>

          <label
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              fontSize: '12px',
              color: 'var(--hud-muted)',
            }}
          >
            <Sun size={14} aria-hidden="true" />
            <select
              aria-label="Lighting Preset"
              value={lightingPreset}
              onChange={(e) =>
                onSelectLighting(e.target.value as LightingPresetId)
              }
              style={{
                background: 'var(--hud-surface)',
                color: 'var(--hud-text)',
                border: '1px solid var(--hud-border)',
                borderRadius: '8px',
                padding: '4px 8px',
                fontSize: '12px',
              }}
            >
              {Object.values(LIGHTING_PRESETS).map((preset) => (
                <option key={preset.id} value={preset.id}>
                  {preset.label}
                </option>
              ))}
            </select>
          </label>

          <select
            aria-label="Weather Preset"
            value={weatherPreset}
            onChange={(e) =>
              onSelectWeather(e.target.value as WeatherPresetId)
            }
            style={{
              background: 'var(--hud-surface)',
              color: 'var(--hud-text)',
              border: '1px solid var(--hud-border)',
              borderRadius: '8px',
              padding: '4px 8px',
              fontSize: '12px',
            }}
          >
            {Object.values(WEATHER_PRESETS).map((weather) => (
              <option key={weather.id} value={weather.id}>
                {weather.label}
              </option>
            ))}
          </select>

          <label
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              fontSize: '12px',
              color: 'var(--hud-muted)',
              paddingLeft: '4px',
            }}
          >
            <span>Speed</span>
            <input
              type="range"
              aria-label="Camera Speed"
              min={0.4}
              max={2.5}
              step={0.1}
              value={cameraSpeed}
              onChange={(e) => onChangeCameraSpeed(Number(e.target.value))}
              style={{ width: '64px', accentColor: '#3b82f6' }}
            />
          </label>

          <button
            type="button"
            onClick={onToggleLabels}
            aria-pressed={showLabels}
            title="Toggle District Labels"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '5px',
              background: showLabels ? 'var(--hud-active)' : 'var(--hud-surface)',
              border: `1px solid ${
                showLabels ? 'var(--hud-active-border)' : 'var(--hud-border)'
              }`,
              borderRadius: '8px',
              padding: '5px 10px',
              fontSize: '12px',
              fontWeight: 600,
            }}
          >
            <Tag size={13} aria-hidden="true" />
            <span>Labels</span>
          </button>

          <button
            type="button"
            onClick={onOpenReconstruct}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              background: 'linear-gradient(135deg, #f59e0b 0%, #ea580c 100%)',
              border: '1px solid #fdba74',
              borderRadius: '8px',
              padding: '5px 12px',
              fontSize: '12px',
              fontWeight: 700,
              color: '#0f172a',
            }}
          >
            <Shield size={14} aria-hidden="true" />
            <span>Reconstruct Case</span>
          </button>

          <button
            type="button"
            onClick={onStartPresentation}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '5px',
              background: 'rgba(14, 165, 233, 0.16)',
              border: '1px solid rgba(56, 189, 248, 0.45)',
              borderRadius: '8px',
              padding: '5px 10px',
              fontSize: '12px',
              fontWeight: 600,
              color: '#7dd3fc',
            }}
          >
            <Film size={13} aria-hidden="true" />
            <span>Demo Guide</span>
          </button>

          <button
            type="button"
            onClick={onOpenScenarios}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              background: activeScenario
                ? 'var(--hud-active)'
                : 'rgba(14, 165, 233, 0.18)',
              border: `1px solid ${
                activeScenario ? '#60a5fa' : 'rgba(56, 189, 248, 0.45)'
              }`,
              borderRadius: '8px',
              padding: '5px 11px',
              fontSize: '12px',
              fontWeight: 700,
              color: '#e0f2fe',
            }}
          >
            <MapIcon size={14} aria-hidden="true" />
            <span>Road Scenarios (25)</span>
          </button>

          <button
            type="button"
            onClick={onOpenGarage}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              background: 'linear-gradient(135deg, #2563eb 0%, #0ea5e9 100%)',
              border: '1px solid #93c5fd',
              borderRadius: '8px',
              padding: '5px 12px',
              fontSize: '12px',
              fontWeight: 700,
              color: '#ffffff',
            }}
          >
            <Car size={14} aria-hidden="true" />
            <span>Drive / Race</span>
          </button>

          <button
            type="button"
            onClick={onToggleFullscreen}
            title={isFullscreen ? 'Exit Fullscreen' : 'Enter Fullscreen'}
            aria-label={isFullscreen ? 'Exit Fullscreen' : 'Enter Fullscreen'}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              background: 'var(--hud-surface)',
              border: '1px solid var(--hud-border)',
              borderRadius: '8px',
              padding: '5px 8px',
            }}
          >
            {isFullscreen ? (
              <Minimize2 size={14} aria-hidden="true" />
            ) : (
              <Maximize2 size={14} aria-hidden="true" />
            )}
          </button>
        </div>
      </div>

      {/* Bottom Bar Matching Reference Layout */}
      <footer
        style={{
          pointerEvents: 'auto',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '16px',
          flexWrap: 'wrap',
          background: 'var(--hud-bg)',
          border: '1px solid var(--hud-border)',
          borderRadius: '16px',
          padding: '10px 18px',
          backdropFilter: 'blur(14px)',
          boxShadow: '0 12px 32px rgba(0,0,0,0.45)',
        }}
      >
        {/* Left: Camera Controls */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
          <span
            style={{
              fontSize: '12px',
              fontWeight: 600,
              color: 'var(--hud-muted)',
              marginRight: '2px',
            }}
          >
            Camera Controls:
          </span>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              background: 'rgba(15, 23, 42, 0.55)',
              border: '1px solid var(--hud-border)',
              borderRadius: '12px',
              padding: '4px',
            }}
          >
            <ControlTile
              icon={<Mouse size={16} aria-hidden="true" />}
              label="Rotate"
              sublabel="(Drag)"
              active={interactionTool === 'rotate'}
              onClick={() => onSelectInteractionTool('rotate')}
            />
            <ControlTile
              icon={<ZoomIn size={16} aria-hidden="true" />}
              label="Zoom"
              sublabel="(Scroll)"
              active={false}
              onClick={onResetView}
            />
            <ControlTile
              icon={<Move size={16} aria-hidden="true" />}
              label="Pan"
              sublabel="(Drag)"
              active={interactionTool === 'pan'}
              onClick={() => onSelectInteractionTool('pan')}
            />
            <ControlTile
              icon={<Home size={16} aria-hidden="true" />}
              label="Reset"
              sublabel="(View)"
              active={false}
              onClick={onResetView}
            />
            <ControlTile
              icon={<RefreshCw size={16} aria-hidden="true" />}
              label="Change"
              sublabel="View"
              active={false}
              onClick={onCycleCameraMode}
            />
          </div>
        </div>

        {/* Center: View Modes (6 Perspectives) */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
          <span
            style={{
              fontSize: '12px',
              fontWeight: 600,
              color: 'var(--hud-muted)',
            }}
          >
            View Modes:
          </span>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              flexWrap: 'wrap',
            }}
          >
            {CAMERA_MODE_ORDER.map((modeId) => {
              const preset = CAMERA_MODE_PRESETS[modeId];
              const isActive = cameraMode === modeId;
              return (
                <button
                  key={modeId}
                  type="button"
                  aria-pressed={isActive}
                  onClick={() => onSelectCameraMode(modeId)}
                  title={preset.description}
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '4px',
                    minWidth: '64px',
                    padding: '7px 10px',
                    borderRadius: '10px',
                    background: isActive
                      ? 'var(--hud-active)'
                      : 'var(--hud-surface)',
                    border: `1px solid ${
                      isActive
                        ? 'var(--hud-active-border)'
                        : 'var(--hud-border)'
                    }`,
                    color: '#ffffff',
                    fontSize: '11px',
                    fontWeight: isActive ? 700 : 500,
                    transition: 'background 0.15s ease, border-color 0.15s ease',
                  }}
                >
                  <CameraModeIcon mode={modeId} />
                  <span>{preset.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Right: CRASHINTEL AI Brand Badge */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '10px',
            paddingLeft: '8px',
          }}
        >
          <div
            style={{
              width: '36px',
              height: '36px',
              borderRadius: '10px',
              background: 'linear-gradient(135deg, #2563eb 0%, #0ea5e9 100%)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              border: '1px solid rgba(147, 197, 253, 0.5)',
            }}
          >
            <Shield size={20} color="#ffffff" aria-hidden="true" />
          </div>
          <div>
            <div
              style={{
                fontWeight: 800,
                fontSize: '15px',
                letterSpacing: '0.04em',
                lineHeight: 1.1,
              }}
            >
              CRASHINTEL AI
            </div>
            <div
              style={{
                fontSize: '10px',
                color: 'var(--hud-muted)',
                letterSpacing: '0.04em',
                marginTop: '2px',
              }}
            >
              Explore • Analyze • Reconstruct
            </div>
          </div>
        </div>
      </footer>
    </div>
  );
}

function ControlTile({
  icon,
  label,
  sublabel,
  active,
  onClick,
}: {
  icon: React.ReactNode;
  label: string;
  sublabel: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      style={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: '2px',
        minWidth: '56px',
        padding: '6px 8px',
        borderRadius: '8px',
        background: active ? 'var(--hud-active)' : 'transparent',
        border: `1px solid ${
          active ? 'var(--hud-active-border)' : 'transparent'
        }`,
        fontSize: '11px',
        lineHeight: 1.15,
      }}
    >
      {icon}
      <span style={{ fontWeight: 600 }}>{label}</span>
      <span style={{ fontSize: '10px', color: 'var(--hud-muted)' }}>
        {sublabel}
      </span>
    </button>
  );
}
