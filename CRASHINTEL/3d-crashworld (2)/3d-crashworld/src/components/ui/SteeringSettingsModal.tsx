import { RotateCcw, Sliders, X } from 'lucide-react';
import {
  DEFAULT_STEERING_SETTINGS,
  type SteeringSettings,
} from '../../city/SteeringSettings';

interface SteeringSettingsModalProps {
  settings: SteeringSettings;
  onChange: (next: SteeringSettings) => void;
  onClose: () => void;
}

export function SteeringSettingsModal({
  settings,
  onChange,
  onClose,
}: SteeringSettingsModalProps) {
  const updateField = <K extends keyof SteeringSettings>(
    key: K,
    val: SteeringSettings[K]
  ) => {
    onChange({ ...settings, [key]: val });
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Steering and Driving Settings"
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 99999999,
        background: 'rgba(6, 10, 20, 0.85)',
        backdropFilter: 'blur(12px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '20px',
      }}
    >
      <div
        style={{
          width: 'min(540px, 100%)',
          maxHeight: '90vh',
          overflowY: 'auto',
          background: '#0f172a',
          border: '1px solid rgba(148, 163, 184, 0.3)',
          borderRadius: '18px',
          padding: '20px',
          display: 'flex',
          flexDirection: 'column',
          gap: '14px',
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <Sliders size={18} color="#38bdf8" />
            <strong style={{ fontSize: '16px' }}>
              Steering & Driving Settings
            </strong>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Settings"
            style={{
              background: 'rgba(30,41,59,0.8)',
              border: '1px solid rgba(148,163,184,0.3)',
              borderRadius: '8px',
              padding: '6px',
              display: 'inline-flex',
            }}
          >
            <X size={16} />
          </button>
        </div>

        <SliderRow
          label="Steering Sensitivity"
          value={settings.steeringSensitivity}
          min={0.4}
          max={2.0}
          step={0.05}
          suffix="x"
          onChange={(v) => updateField('steeringSensitivity', v)}
        />
        <SliderRow
          label="Steering Response Speed"
          value={settings.steeringResponseSpeed}
          min={0.5}
          max={2.0}
          step={0.05}
          suffix="x"
          onChange={(v) => updateField('steeringResponseSpeed', v)}
        />
        <SliderRow
          label="Steering Return-to-Center Speed"
          value={settings.steeringReturnSpeed}
          min={0.5}
          max={2.0}
          step={0.05}
          suffix="x"
          onChange={(v) => updateField('steeringReturnSpeed', v)}
        />
        <SliderRow
          label="Controller / Analog Dead Zone"
          value={settings.steeringDeadZone}
          min={0}
          max={0.3}
          step={0.02}
          suffix=""
          onChange={(v) => updateField('steeringDeadZone', v)}
        />
        <SliderRow
          label="Max Steering Angle"
          value={Math.round(settings.maxSteeringPercent * 100)}
          min={60}
          max={100}
          step={2}
          suffix="%"
          onChange={(v) => updateField('maxSteeringPercent', v / 100)}
        />
        <SliderRow
          label="Camera Sensitivity"
          value={settings.cameraSensitivity}
          min={0.5}
          max={2.0}
          step={0.05}
          suffix="x"
          onChange={(v) => updateField('cameraSensitivity', v)}
        />
        <SliderRow
          label="Camera Smoothing"
          value={settings.cameraSmoothing}
          min={0.5}
          max={2.0}
          step={0.05}
          suffix="x"
          onChange={(v) => updateField('cameraSmoothing', v)}
        />

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: '1fr 1fr',
            gap: '8px',
            marginTop: '4px',
          }}
        >
          <ToggleRow
            label="Speed-Sensitive Steering"
            checked={settings.speedSensitiveSteering}
            onChange={(v) => updateField('speedSensitiveSteering', v)}
          />
          <ToggleRow
            label="Steering Assistance"
            checked={settings.steeringAssist}
            onChange={(v) => updateField('steeringAssist', v)}
          />
          <ToggleRow
            label="Invert Steering"
            checked={settings.invertSteering}
            onChange={(v) => updateField('invertSteering', v)}
          />
          <ToggleRow
            label="Road-Only Driving Boundary"
            checked={settings.roadOnlyContainment}
            onChange={(v) => updateField('roadOnlyContainment', v)}
          />
        </div>

        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            marginTop: '8px',
          }}
        >
          <button
            type="button"
            onClick={() => onChange({ ...DEFAULT_STEERING_SETTINGS })}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              background: 'rgba(30, 41, 59, 0.85)',
              border: '1px solid rgba(148, 163, 184, 0.3)',
              borderRadius: '10px',
              padding: '8px 12px',
              fontSize: '12px',
              fontWeight: 600,
            }}
          >
            <RotateCcw size={14} />
            <span>Reset to Default</span>
          </button>

          <button
            type="button"
            onClick={onClose}
            style={{
              background: '#2563eb',
              border: '1px solid #93c5fd',
              borderRadius: '10px',
              padding: '8px 18px',
              fontSize: '13px',
              fontWeight: 700,
            }}
          >
            Save & Resume
          </button>
        </div>
      </div>
    </div>
  );
}

function SliderRow({
  label,
  value,
  min,
  max,
  step,
  suffix,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  suffix: string;
  onChange: (val: number) => void;
}) {
  return (
    <label style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          fontSize: '12px',
        }}
      >
        <span style={{ color: '#cbd5e1' }}>{label}</span>
        <strong>
          {value.toFixed(step < 1 ? 2 : 0)}
          {suffix}
        </strong>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        style={{ width: '100%', accentColor: '#3b82f6' }}
      />
    </label>
  );
}

function ToggleRow({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (val: boolean) => void;
}) {
  return (
    <label
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: '8px',
        background: 'rgba(30,41,59,0.55)',
        border: '1px solid rgba(148,163,184,0.2)',
        borderRadius: '10px',
        padding: '8px 10px',
        fontSize: '12px',
        cursor: 'pointer',
      }}
    >
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        style={{ accentColor: '#3b82f6' }}
      />
      <span>{label}</span>
    </label>
  );
}
