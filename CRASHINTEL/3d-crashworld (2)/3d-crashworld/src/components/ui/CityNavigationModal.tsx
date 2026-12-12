import { useEffect, useRef } from 'react';
import { MapPin, Navigation, X } from 'lucide-react';
import { getRacingCircuitSamples } from '../../city/RacingCircuitData';
import {
  CITY_DESTINATIONS,
  computeRoadRoute,
  type CityDestination,
} from '../../city/RoadNavigation';
import {
  getPrecomputedRoadCurves,
  PLAYABLE_CITY_RADIUS,
} from '../../city/RoadNetworkData';

interface CityNavigationModalProps {
  vehicleX: number;
  vehicleY: number;
  vehicleZ: number;
  activeDestination: CityDestination | null;
  onSelectDestination: (dest: CityDestination | null) => void;
  onClose: () => void;
}

export function CityNavigationModal({
  vehicleX,
  vehicleY,
  vehicleZ,
  activeDestination,
  onSelectDestination,
  onClose,
}: CityNavigationModalProps) {
  const mapCanvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = mapCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const size = 440;
    const half = size * 0.5;
    const scale = (half - 18) / PLAYABLE_CITY_RADIUS;
    const toX = (wx: number) => half + wx * scale;
    const toY = (wz: number) => half + wz * scale;

    ctx.fillStyle = '#09111f';
    ctx.fillRect(0, 0, size, size);

    // City boundary
    ctx.strokeStyle = 'rgba(148,163,184,0.4)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(half, half, PLAYABLE_CITY_RADIUS * scale, 0, Math.PI * 2);
    ctx.stroke();

    // Lake footprint hint
    ctx.fillStyle = 'rgba(19, 75, 99, 0.55)';
    ctx.beginPath();
    ctx.ellipse(toX(800), toY(-490), 280 * scale, 260 * scale, 0, 0, Math.PI * 2);
    ctx.fill();

    // Roads
    for (const { def, samples } of getPrecomputedRoadCurves()) {
      ctx.strokeStyle = def.isElevated
        ? '#f59e0b'
        : def.category === 'national_highway'
          ? '#60a5fa'
          : '#64748b';
      ctx.lineWidth = def.category === 'national_highway' ? 3 : 1.6;
      ctx.beginPath();
      samples.forEach((p, idx) => {
        if (idx === 0) ctx.moveTo(toX(p.x), toY(p.z));
        else ctx.lineTo(toX(p.x), toY(p.z));
      });
      ctx.stroke();
    }

    // Circuit
    ctx.strokeStyle = 'rgba(34,197,94,0.5)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    getRacingCircuitSamples().forEach((p, idx) => {
      if (idx === 0) ctx.moveTo(toX(p.x), toY(p.z));
      else ctx.lineTo(toX(p.x), toY(p.z));
    });
    ctx.closePath();
    ctx.stroke();

    // Active Route Preview
    if (activeDestination) {
      const route = computeRoadRoute(
        vehicleX,
        vehicleY,
        vehicleZ,
        activeDestination.x,
        activeDestination.y,
        activeDestination.z
      );
      if (route.waypoints.length >= 2) {
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 4;
        ctx.beginPath();
        route.waypoints.forEach((wp, idx) => {
          if (idx === 0) ctx.moveTo(toX(wp.x), toY(wp.z));
          else ctx.lineTo(toX(wp.x), toY(wp.z));
        });
        ctx.stroke();
      }
    }

    // Destination Pins
    for (const d of CITY_DESTINATIONS) {
      const isSelected = activeDestination?.id === d.id;
      ctx.fillStyle = isSelected ? '#22c55e' : '#f97316';
      ctx.beginPath();
      ctx.arc(toX(d.x), toY(d.z), isSelected ? 7 : 4.5, 0, Math.PI * 2);
      ctx.fill();
    }

    // Current Vehicle Dot
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(toX(vehicleX), toY(vehicleZ), 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#2563eb';
    ctx.lineWidth = 2;
    ctx.stroke();
  }, [vehicleX, vehicleY, vehicleZ, activeDestination]);

  const handleCanvasClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = mapCanvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const clickX = e.clientX - rect.left;
    const clickY = e.clientY - rect.top;

    const size = 440;
    const half = size * 0.5;
    const scale = (half - 18) / PLAYABLE_CITY_RADIUS;
    const wx = (clickX - half) / scale;
    const wz = (clickY - half) / scale;

    onSelectDestination({
      id: `custom-${Math.round(wx)}-${Math.round(wz)}`,
      name: `Selected Road Point (${Math.round(wx)}m, ${Math.round(wz)}m)`,
      category: 'Map Pin',
      x: wx,
      y: 0.4,
      z: wz,
    });
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="CRASHINTEL City GPS Navigation Map"
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 99999999,
        background: 'rgba(6, 10, 20, 0.86)',
        backdropFilter: 'blur(12px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '20px',
      }}
    >
      <div
        style={{
          width: 'min(860px, 100%)',
          maxHeight: '92vh',
          overflowY: 'auto',
          background: '#0f172a',
          border: '1px solid rgba(148, 163, 184, 0.3)',
          borderRadius: '18px',
          padding: '20px',
          display: 'grid',
          gridTemplateColumns: '440px 1fr',
          gap: '18px',
        }}
      >
        <div>
          <canvas
            ref={mapCanvasRef}
            width={440}
            height={440}
            onClick={handleCanvasClick}
            style={{
              borderRadius: '12px',
              border: '1px solid rgba(148,163,184,0.28)',
              cursor: 'crosshair',
              display: 'block',
            }}
          />
          <div style={{ fontSize: '11px', color: '#94a3b8', marginTop: '6px' }}>
            Click anywhere on the map to route via connected city roads (A* pathfinding).
          </div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <Navigation size={18} color="#38bdf8" />
              <strong style={{ fontSize: '16px' }}>GPS City Navigation</strong>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Navigation Map"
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

          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: '6px',
              overflowY: 'auto',
              maxHeight: '320px',
            }}
          >
            {CITY_DESTINATIONS.map((d) => {
              const active = activeDestination?.id === d.id;
              return (
                <button
                  key={d.id}
                  type="button"
                  onClick={() => onSelectDestination(d)}
                  style={{
                    textAlign: 'left',
                    padding: '9px 11px',
                    borderRadius: '10px',
                    background: active
                      ? 'rgba(37, 99, 235, 0.28)'
                      : 'rgba(30, 41, 59, 0.6)',
                    border: `1px solid ${
                      active ? '#60a5fa' : 'rgba(148, 163, 184, 0.22)'
                    }`,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                  }}
                >
                  <div>
                    <div style={{ fontWeight: 600, fontSize: '12px' }}>
                      {d.name}
                    </div>
                    <div style={{ fontSize: '11px', color: '#94a3b8' }}>
                      {d.category}
                    </div>
                  </div>
                  <MapPin size={15} color={active ? '#22c55e' : '#f97316'} />
                </button>
              );
            })}
          </div>

          <div style={{ display: 'flex', gap: '8px', marginTop: 'auto' }}>
            {activeDestination && (
              <button
                type="button"
                onClick={() => onSelectDestination(null)}
                style={{
                  flex: 1,
                  background: 'rgba(220, 38, 38, 0.24)',
                  border: '1px solid rgba(248, 113, 113, 0.45)',
                  borderRadius: '10px',
                  padding: '9px',
                  fontSize: '12px',
                  fontWeight: 600,
                }}
              >
                Cancel Route
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              style={{
                flex: 1,
                background: '#2563eb',
                border: '1px solid #93c5fd',
                borderRadius: '10px',
                padding: '9px',
                fontSize: '13px',
                fontWeight: 700,
              }}
            >
              Start Driving Route
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
