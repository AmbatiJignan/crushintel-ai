import { useMemo, useState } from 'react';
import { Car, Compass, MapPin, Play, RotateCcw, X } from 'lucide-react';
import {
  getRoadScenarios,
  type RoadScenarioCategory,
  type RoadScenarioDef,
} from '../../city/RoadScenarios';
import { VEHICLE_CATALOG, type VehicleId } from '../../vehicles/VehicleCatalog';

interface RoadScenarioModalProps {
  activeScenario: RoadScenarioDef | null;
  selectedVehicle: VehicleId;
  showCompanionVehicle: boolean;
  onSelectScenario: (
    scenario: RoadScenarioDef,
    vehicleId: VehicleId,
    launchDrive: boolean,
    withCompanion: boolean
  ) => void;
  onReturnToCity: () => void;
  onClose: () => void;
}

const CATEGORY_LABELS: Record<RoadScenarioCategory | 'all', string> = {
  all: 'All (25)',
  urban: 'Urban',
  highway: 'Highway',
  curved: 'Curved',
  junction: 'Junctions',
  roundabout: 'Roundabouts',
  grade_separated: 'Flyover/Underpass/Tunnel',
  mountain: 'Sloped/Mountain',
  parking: 'Parking',
};

export function RoadScenarioModal({
  activeScenario,
  selectedVehicle,
  showCompanionVehicle,
  onSelectScenario,
  onReturnToCity,
  onClose,
}: RoadScenarioModalProps) {
  const scenarios = useMemo(() => getRoadScenarios(), []);
  const [category, setCategory] = useState<RoadScenarioCategory | 'all'>('all');
  const [vehicleId, setVehicleId] = useState<VehicleId>(selectedVehicle);
  const [withCompanion, setWithCompanion] = useState<boolean>(
    showCompanionVehicle
  );

  const filtered = useMemo(
    () =>
      category === 'all'
        ? scenarios
        : scenarios.filter((s) => s.category === category),
    [scenarios, category]
  );

  return (
    <div
      role="dialog"
      aria-label="Road Scenario Testing Gallery"
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 40,
        background: 'rgba(6, 10, 20, 0.78)',
        backdropFilter: 'blur(10px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '20px',
      }}
    >
      <div
        style={{
          width: 'min(1080px, 96vw)',
          maxHeight: '88vh',
          display: 'flex',
          flexDirection: 'column',
          background: '#0b1220',
          border: '1px solid rgba(148, 163, 184, 0.28)',
          borderRadius: '18px',
          boxShadow: '0 24px 60px rgba(0, 0, 0, 0.65)',
          overflow: 'hidden',
          color: '#f8fafc',
        }}
      >
        {/* Header */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '16px 20px',
            borderBottom: '1px solid rgba(148, 163, 184, 0.18)',
            gap: '12px',
            flexWrap: 'wrap',
          }}
        >
          <div>
            <h2 style={{ margin: 0, fontSize: '18px', fontWeight: 800 }}>
              CRASHINTEL Road Scenario Testing Gallery (25 Real-World Road Types)
            </h2>
            <p style={{ margin: '4px 0 0', fontSize: '12px', color: '#94a3b8' }}>
              Every scenario loads directly onto the upgraded connected city road
              network with live Fortuner & Mercedes GLS 580 physics.
            </p>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            {activeScenario && (
              <button
                type="button"
                onClick={() => {
                  onReturnToCity();
                  onClose();
                }}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                  background: '#1e293b',
                  border: '1px solid rgba(148, 163, 184, 0.35)',
                  borderRadius: '8px',
                  padding: '6px 12px',
                  fontSize: '12px',
                  fontWeight: 600,
                  color: '#e2e8f0',
                }}
              >
                <RotateCcw size={13} aria-hidden="true" />
                <span>Return to City</span>
              </button>
            )}
            <button
              type="button"
              aria-label="Close Road Scenario Gallery"
              onClick={onClose}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                background: '#1e293b',
                border: '1px solid rgba(148, 163, 184, 0.3)',
                borderRadius: '8px',
                padding: '6px',
                color: '#cbd5e1',
              }}
            >
              <X size={16} aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Vehicle & Category Controls */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '12px',
            padding: '12px 20px',
            background: 'rgba(15, 23, 42, 0.7)',
            borderBottom: '1px solid rgba(148, 163, 184, 0.14)',
            flexWrap: 'wrap',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
            <span style={{ fontSize: '12px', fontWeight: 600, color: '#94a3b8' }}>
              Primary Vehicle:
            </span>
            {(['toyota_fortuner', 'mercedes_gls_580'] as VehicleId[]).map((vid) => (
              <button
                key={vid}
                type="button"
                onClick={() => setVehicleId(vid)}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                  padding: '5px 11px',
                  borderRadius: '8px',
                  fontSize: '12px',
                  fontWeight: 700,
                  background: vehicleId === vid ? '#2563eb' : '#1e293b',
                  border: `1px solid ${vehicleId === vid ? '#93c5fd' : 'rgba(148,163,184,0.28)'}`,
                  color: '#ffffff',
                }}
              >
                <Car size={13} aria-hidden="true" />
                <span>{VEHICLE_CATALOG[vid].shortName}</span>
              </button>
            ))}

            <label
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                fontSize: '12px',
                color: '#cbd5e1',
                marginLeft: '8px',
                cursor: 'pointer',
              }}
            >
              <input
                type="checkbox"
                checked={withCompanion}
                onChange={(e) => setWithCompanion(e.target.checked)}
                style={{ accentColor: '#3b82f6' }}
              />
              <span>Show 2nd Vehicle (Reconstruction Pair)</span>
            </label>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
            {(Object.keys(CATEGORY_LABELS) as (RoadScenarioCategory | 'all')[]).map(
              (cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setCategory(cat)}
                  style={{
                    padding: '4px 10px',
                    borderRadius: '999px',
                    fontSize: '11px',
                    fontWeight: 600,
                    background: category === cat ? '#0284c7' : '#1e293b',
                    border: `1px solid ${category === cat ? '#7dd3fc' : 'rgba(148,163,184,0.2)'}`,
                    color: '#f8fafc',
                  }}
                >
                  {CATEGORY_LABELS[cat]}
                </button>
              )
            )}
          </div>
        </div>

        {/* Scenario Grid */}
        <div
          style={{
            overflowY: 'auto',
            padding: '16px 20px',
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fill, minmax(290px, 1fr))',
            gap: '12px',
          }}
        >
          {filtered.map((sc) => {
            const isActive = activeScenario?.id === sc.id;
            return (
              <div
                key={sc.id}
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  justifyContent: 'space-between',
                  gap: '10px',
                  padding: '14px',
                  borderRadius: '12px',
                  background: isActive
                    ? 'rgba(37, 99, 235, 0.16)'
                    : 'rgba(15, 23, 42, 0.85)',
                  border: `1px solid ${
                    isActive ? '#60a5fa' : 'rgba(148, 163, 184, 0.2)'
                  }`,
                }}
              >
                <div>
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: '8px',
                    }}
                  >
                    <span style={{ fontSize: '14px', fontWeight: 700 }}>
                      {sc.title}
                    </span>
                    <span
                      style={{
                        fontSize: '10px',
                        textTransform: 'uppercase',
                        padding: '2px 7px',
                        borderRadius: '999px',
                        background: 'rgba(56, 189, 248, 0.15)',
                        color: '#7dd3fc',
                        border: '1px solid rgba(56, 189, 248, 0.3)',
                      }}
                    >
                      {sc.category.replace('_', ' ')}
                    </span>
                  </div>
                  <p
                    style={{
                      margin: '6px 0 0',
                      fontSize: '12px',
                      color: '#94a3b8',
                      lineHeight: 1.4,
                    }}
                  >
                    {sc.description}
                  </p>
                  <div
                    style={{
                      marginTop: '6px',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '4px',
                      fontSize: '11px',
                      color: '#64748b',
                    }}
                  >
                    <MapPin size={11} aria-hidden="true" />
                    <span>{sc.roadRef}</span>
                  </div>
                </div>

                <div style={{ display: 'flex', gap: '8px' }}>
                  <button
                    type="button"
                    onClick={() =>
                      onSelectScenario(sc, vehicleId, true, withCompanion)
                    }
                    style={{
                      flex: 1,
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: '5px',
                      background: 'linear-gradient(135deg, #2563eb 0%, #0ea5e9 100%)',
                      border: '1px solid #93c5fd',
                      borderRadius: '8px',
                      padding: '6px 10px',
                      fontSize: '12px',
                      fontWeight: 700,
                      color: '#ffffff',
                    }}
                  >
                    <Play size={12} aria-hidden="true" />
                    <span>Drive Vehicle</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      onSelectScenario(sc, vehicleId, false, withCompanion)
                    }
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: '5px',
                      background: '#1e293b',
                      border: '1px solid rgba(148, 163, 184, 0.3)',
                      borderRadius: '8px',
                      padding: '6px 10px',
                      fontSize: '12px',
                      fontWeight: 600,
                      color: '#e2e8f0',
                    }}
                  >
                    <Compass size={12} aria-hidden="true" />
                    <span>Inspect View</span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
