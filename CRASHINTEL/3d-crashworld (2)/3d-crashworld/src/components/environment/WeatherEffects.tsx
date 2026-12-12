import { memo, useEffect, useMemo, useRef } from 'react';
import { Cloud, Clouds, Stars } from '@react-three/drei';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import type { LightingPresetId, WeatherPresetId } from '../../city/CityConfig';

interface WeatherEffectsProps {
  lightingPreset: LightingPresetId;
  weatherPreset: WeatherPresetId;
}

// Procedural cloud sprite. drei's <Cloud> defaults to fetching cloud.png from
// a public CDN (rawcdn.githack.com) — that remote fetch suspended the whole
// scene on a blank screen until it resolved, and failed the entire viewport
// offline. A generated puff texture renders identically with zero network.
let cachedCloudTexture: THREE.CanvasTexture | null = null;

function getCloudTexture(): THREE.CanvasTexture {
  if (cachedCloudTexture) return cachedCloudTexture;
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const puffs: Array<[number, number, number]> = [
    [128, 150, 86],
    [84, 138, 58],
    [172, 140, 62],
    [108, 118, 52],
    [150, 116, 48],
    [64, 156, 40],
    [194, 158, 42],
    [128, 168, 66],
  ];
  for (const [x, y, r] of puffs) {
    const gradient = ctx.createRadialGradient(x, y, 0, x, y, r);
    gradient.addColorStop(0, 'rgba(255,255,255,0.5)');
    gradient.addColorStop(0.55, 'rgba(255,255,255,0.24)');
    gradient.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = gradient;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  cachedCloudTexture = new THREE.CanvasTexture(canvas);
  return cachedCloudTexture;
}

export const WeatherEffects = memo(function WeatherEffects({
  lightingPreset,
  weatherPreset,
}: WeatherEffectsProps) {
  const rainRef = useRef<THREE.Points | null>(null);
  const isNight = lightingPreset === 'night';
  const isSunset = lightingPreset === 'golden_hour';
  const isRain =
    weatherPreset === 'light_rain' || weatherPreset === 'heavy_rain';
  const isHeavyRain = weatherPreset === 'heavy_rain';
  const isCloudy = weatherPreset === 'cloudy' || isRain;

  const cloudTextureUrl = useMemo(
    () => (getCloudTexture().image as HTMLCanvasElement).toDataURL('image/png'),
    []
  );

  const cloudColor = isNight
    ? '#1e293b'
    : isSunset
      ? '#ffd0a1'
      : isCloudy
        ? '#cbd5e1'
        : '#ffffff';

  const rainGeo = useMemo(() => {
    const count = 2400;
    const positions = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      positions[i * 3] = (Math.random() - 0.5) * 420;
      positions[i * 3 + 1] = Math.random() * 140;
      positions[i * 3 + 2] = (Math.random() - 0.5) * 420;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    return g;
  }, []);

  useEffect(() => {
    return () => {
      rainGeo.dispose();
    };
  }, [rainGeo]);

  useFrame((state, rawDelta) => {
    if (!isRain || !rainRef.current) return;
    const dt = Math.min(rawDelta, 0.05);
    const pos = rainRef.current.geometry.attributes
      .position as THREE.BufferAttribute;
    const camPos = state.camera.position;

    for (let i = 0; i < pos.count; i++) {
      let y = pos.getY(i) - 58 * dt;
      if (y < 0) y = 140;
      pos.setY(i, y);
    }
    pos.needsUpdate = true;

    rainRef.current.position.set(
      camPos.x,
      Math.max(0, camPos.y - 60),
      camPos.z
    );
  });

  return (
    <group name="weather-and-clouds">
      {isNight && (
        <Stars
          radius={1900}
          depth={120}
          count={2600}
          factor={4}
          saturation={0.2}
          fade
          speed={0.4}
        />
      )}

      <Clouds
        material={THREE.MeshBasicMaterial}
        limit={200}
        texture={cloudTextureUrl}
      >
        <Cloud
          seed={11}
          segments={18}
          bounds={[160, 26, 120]}
          volume={65}
          color={cloudColor}
          opacity={isCloudy ? 0.62 : 0.36}
          position={[-420, 270, -480]}
        />
        <Cloud
          seed={24}
          segments={16}
          bounds={[190, 28, 130]}
          volume={72}
          color={cloudColor}
          opacity={isCloudy ? 0.6 : 0.34}
          position={[340, 290, -560]}
        />
        <Cloud
          seed={37}
          segments={14}
          bounds={[150, 22, 110]}
          volume={55}
          color={cloudColor}
          opacity={isCloudy ? 0.55 : 0.3}
          position={[40, 310, 380]}
        />
      </Clouds>

      {isRain && (
        <points ref={rainRef} geometry={rainGeo}>
          <pointsMaterial
            color="#cbd5e1"
            size={isHeavyRain ? 0.8 : 0.55}
            transparent
            opacity={isHeavyRain ? 0.78 : 0.55}
            sizeAttenuation
          />
        </points>
      )}
    </group>
  );
});
