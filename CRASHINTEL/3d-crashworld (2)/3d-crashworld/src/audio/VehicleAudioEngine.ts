import type { WeatherPresetId } from '../city/CityConfig';
import type { VehicleId } from '../vehicles/VehicleCatalog';

/**
 * Procedural Web Audio Engine Synthesizer for CRASHINTEL AI:
 * Generates continuous vehicle-specific engine harmonics (Toyota diesel SUV vs Mercedes V8 BiTurbo note),
 * tire rolling noise, tire slip screech, collision impact thuds, and rain ambience
 * with zero external audio asset failures.
 */
export class VehicleAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private engineOscA: OscillatorNode | null = null;
  private engineOscB: OscillatorNode | null = null;
  private engineGain: GainNode | null = null;
  private screechGain: GainNode | null = null;
  private rainGain: GainNode | null = null;
  private isMuted = false;
  private initialized = false;

  public start(): void {
    if (this.initialized) {
      if (this.ctx?.state === 'suspended') {
        void this.ctx.resume();
      }
      return;
    }

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtx) return;

    const ctx = new AudioCtx();
    const master = ctx.createGain();
    master.gain.value = this.isMuted ? 0 : 0.28;
    master.connect(ctx.destination);

    // Engine dual-oscillator synth routed through low-pass filter
    const engineFilter = ctx.createBiquadFilter();
    engineFilter.type = 'lowpass';
    engineFilter.frequency.value = 320;

    const engineGain = ctx.createGain();
    engineGain.gain.value = 0.14;

    const oscA = ctx.createOscillator();
    oscA.type = 'sawtooth';
    oscA.frequency.value = 55;

    const oscB = ctx.createOscillator();
    oscB.type = 'triangle';
    oscB.frequency.value = 110;

    oscA.connect(engineFilter);
    oscB.connect(engineFilter);
    engineFilter.connect(engineGain);
    engineGain.connect(master);

    // Filtered noise buffer for tire screech & rain ambience
    const bufferSize = ctx.sampleRate * 2;
    const noiseBuffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const data = noiseBuffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      data[i] = Math.random() * 2 - 1;
    }

    const screechSrc = ctx.createBufferSource();
    screechSrc.buffer = noiseBuffer;
    screechSrc.loop = true;
    const screechFilter = ctx.createBiquadFilter();
    screechFilter.type = 'bandpass';
    screechFilter.frequency.value = 1450;
    screechFilter.Q.value = 4.5;
    const screechGain = ctx.createGain();
    screechGain.gain.value = 0;
    screechSrc.connect(screechFilter);
    screechFilter.connect(screechGain);
    screechGain.connect(master);

    const rainSrc = ctx.createBufferSource();
    rainSrc.buffer = noiseBuffer;
    rainSrc.loop = true;
    const rainFilter = ctx.createBiquadFilter();
    rainFilter.type = 'lowpass';
    rainFilter.frequency.value = 950;
    const rainGain = ctx.createGain();
    rainGain.gain.value = 0;
    rainSrc.connect(rainFilter);
    rainFilter.connect(rainGain);
    rainGain.connect(master);

    oscA.start();
    oscB.start();
    screechSrc.start();
    rainSrc.start();

    this.ctx = ctx;
    this.masterGain = master;
    this.engineOscA = oscA;
    this.engineOscB = oscB;
    this.engineGain = engineGain;
    this.screechGain = screechGain;
    this.rainGain = rainGain;
    this.initialized = true;
  }

  public setMuted(muted: boolean): void {
    this.isMuted = muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(
        muted ? 0 : 0.28,
        this.ctx.currentTime,
        0.05
      );
    }
  }

  public update(
    vehicleId: VehicleId,
    rpm: number,
    throttle: number,
    lateralSlip: number,
    speedKmh: number,
    weather: WeatherPresetId,
    impactSeverity: number
  ): void {
    if (!this.initialized || !this.ctx) return;
    const now = this.ctx.currentTime;

    const basePitch = vehicleId === 'mercedes_gls_580' ? 46 : 38;
    const rpmNorm = Math.max(0, Math.min(1, (rpm - 800) / 5600));
    const freq = basePitch + rpmNorm * (vehicleId === 'mercedes_gls_580' ? 128 : 92);

    this.engineOscA?.frequency.setTargetAtTime(freq, now, 0.04);
    this.engineOscB?.frequency.setTargetAtTime(freq * 1.98, now, 0.04);
    this.engineGain?.gain.setTargetAtTime(
      0.08 + rpmNorm * 0.12 + throttle * 0.06,
      now,
      0.06
    );

    const slipIntensity =
      speedKmh > 12 && lateralSlip > 1.8
        ? Math.min(0.22, (lateralSlip - 1.8) * 0.035)
        : 0;
    this.screechGain?.gain.setTargetAtTime(slipIntensity, now, 0.05);

    const rainVol =
      weather === 'heavy_rain' ? 0.14 : weather === 'light_rain' ? 0.07 : 0;
    this.rainGain?.gain.setTargetAtTime(rainVol, now, 0.2);

    if (impactSeverity > 0.15) {
      this.playCollisionThud(impactSeverity);
    }
  }

  private playCollisionThud(severity: number): void {
    if (!this.ctx || !this.masterGain || this.isMuted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(115, now);
    osc.frequency.exponentialRampToValueAtTime(32, now + 0.22);
    gain.gain.setValueAtTime(Math.min(0.65, severity * 0.7), now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.25);
  }

  public dispose(): void {
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
      this.initialized = false;
    }
  }
}
