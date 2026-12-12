import { memo, useEffect } from 'react';
import { Environment, Lightformer, Sky } from '@react-three/drei';
import { useThree } from '@react-three/fiber';
import {
  LIGHTING_PRESETS,
  WEATHER_PRESETS,
  type LightingPresetId,
  type WeatherPresetId,
} from '../../city/CityConfig';

interface CityLightingProps {
  lightingPreset: LightingPresetId;
  weatherPreset: WeatherPresetId;
}

export const CityLighting = memo(function CityLighting({
  lightingPreset,
  weatherPreset,
}: CityLightingProps) {
  const lighting = LIGHTING_PRESETS[lightingPreset];
  const weather = WEATHER_PRESETS[weatherPreset];
  const { gl } = useThree();

  useEffect(() => {
    gl.toneMappingExposure = lighting.exposure;
  }, [gl, lighting.exposure]);

  const fogNear = lighting.fogNear * weather.fogMultiplier;
  const fogFar = lighting.fogFar * weather.fogMultiplier;
  const sunIntensity = lighting.sunIntensity * weather.sunIntensityMultiplier;

  return (
    <>
      <color attach="background" args={[lighting.fogColor]} />
      <fog attach="fog" args={[lighting.fogColor, fogNear, fogFar]} />

      {!lighting.isNight && (
        <Sky
          distance={450000}
          sunPosition={lighting.sunPosition}
          turbidity={lighting.skyTurbidity}
          rayleigh={lighting.skyRayleigh}
          mieCoefficient={lighting.skyMieCoefficient}
          mieDirectionalG={lighting.skyMieDirectionalG}
        />
      )}

      {/* Multi-angle Procedural HDRI reflections for realistic automotive paint, glass, and towers */}
      <Environment resolution={128} frames={1}>
        <Lightformer
          form="rect"
          intensity={lighting.isNight ? 0.42 : 1.85}
          color={lighting.hemiSkyColor}
          scale={[50, 24, 1]}
          position={[0, 22, 0]}
          rotation={[Math.PI / 2, 0, 0]}
        />
        <Lightformer
          form="circle"
          intensity={lighting.isNight ? 0.3 : 2.6}
          color={lighting.sunColor}
          scale={[16, 16, 1]}
          position={[28, 18, 16]}
        />
        {/* Horizon reflection bands for authentic side-panel and windshield reflections */}
        <Lightformer
          form="rect"
          intensity={lighting.isNight ? 0.55 : 1.15}
          color="#e0f2fe"
          scale={[60, 5, 1]}
          position={[0, 3, -35]}
        />
        <Lightformer
          form="rect"
          intensity={lighting.isNight ? 0.45 : 0.95}
          color="#fef3c7"
          scale={[60, 5, 1]}
          position={[0, 3, 35]}
          rotation={[0, Math.PI, 0]}
        />
        <Lightformer
          form="rect"
          intensity={lighting.isNight ? 0.4 : 0.9}
          color="#cbd5e1"
          scale={[60, 5, 1]}
          position={[-35, 3, 0]}
          rotation={[0, Math.PI / 2, 0]}
        />
        <Lightformer
          form="rect"
          intensity={lighting.isNight ? 0.4 : 0.9}
          color="#cbd5e1"
          scale={[60, 5, 1]}
          position={[35, 3, 0]}
          rotation={[0, -Math.PI / 2, 0]}
        />
        <Lightformer
          form="rect"
          intensity={0.38}
          color={lighting.hemiGroundColor}
          scale={[70, 70, 1]}
          position={[0, -14, 0]}
          rotation={[-Math.PI / 2, 0, 0]}
        />
      </Environment>

      <ambientLight
        color={lighting.ambientColor}
        intensity={lighting.ambientIntensity}
      />
      <hemisphereLight
        args={[
          lighting.hemiSkyColor,
          lighting.hemiGroundColor,
          lighting.hemiIntensity,
        ]}
      />
      <directionalLight
        position={lighting.sunPosition}
        color={lighting.sunColor}
        intensity={sunIntensity}
        castShadow
        shadow-mapSize-width={1024}
        shadow-mapSize-height={1024}
        shadow-camera-near={50}
        shadow-camera-far={2400}
        shadow-camera-left={-750}
        shadow-camera-right={750}
        shadow-camera-top={750}
        shadow-camera-bottom={-750}
        shadow-bias={-0.00025}
        shadow-normalBias={0.03}
      />
    </>
  );
});
