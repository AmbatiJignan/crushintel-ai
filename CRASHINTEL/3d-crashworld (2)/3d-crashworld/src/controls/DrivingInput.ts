import { useEffect, useRef, useState } from 'react';
import type { VehicleControlInput } from '../physics/VehiclePhysics';

export interface DrivingActionCallbacks {
  onCycleCamera: () => void;
  onResetVehicle: () => void;
  onTogglePause: () => void;
  onToggleHeadlights: () => void;
  onToggleLeftIndicator: () => void;
  onToggleRightIndicator: () => void;
  onToggleHazard: () => void;
}

export function useDrivingControls(
  enabled: boolean,
  callbacks: DrivingActionCallbacks
) {
  const keysRef = useRef<Set<string>>(new Set());
  const callbacksRef = useRef(callbacks);
  callbacksRef.current = callbacks;

  const [gamepadConnected, setGamepadConnected] = useState(false);
  const prevPadButtonsRef = useRef<boolean[]>([]);

  useEffect(() => {
    const onGamepadConnect = () => setGamepadConnected(true);
    const onGamepadDisconnect = () => {
      const pads = navigator.getGamepads?.() ?? [];
      setGamepadConnected(Array.from(pads).some(Boolean));
    };

    window.addEventListener('gamepadconnected', onGamepadConnect);
    window.addEventListener('gamepaddisconnected', onGamepadDisconnect);
    return () => {
      window.removeEventListener('gamepadconnected', onGamepadConnect);
      window.removeEventListener('gamepaddisconnected', onGamepadDisconnect);
    };
  }, []);

  useEffect(() => {
    if (!enabled) {
      keysRef.current.clear();
      return;
    }

    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLSelectElement ||
        e.target instanceof HTMLTextAreaElement
      ) {
        return;
      }

      keysRef.current.add(e.code);

      if (e.repeat) return;
      if (e.code === 'KeyC') callbacksRef.current.onCycleCamera();
      else if (e.code === 'KeyR') callbacksRef.current.onResetVehicle();
      else if (e.code === 'Escape') callbacksRef.current.onTogglePause();
      else if (e.code === 'KeyL') callbacksRef.current.onToggleHeadlights();
      else if (e.code === 'KeyZ') callbacksRef.current.onToggleLeftIndicator();
      else if (e.code === 'KeyX') callbacksRef.current.onToggleRightIndicator();
      else if (e.code === 'KeyH') callbacksRef.current.onToggleHazard();
    };

    const onKeyUp = (e: KeyboardEvent) => {
      keysRef.current.delete(e.code);
    };

    const onBlur = () => {
      keysRef.current.clear();
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, [enabled]);

  const sampleInput = (): VehicleControlInput => {
    const keys = keysRef.current;
    let throttle =
      keys.has('KeyW') || keys.has('ArrowUp') ? 1 : 0;
    let brake =
      keys.has('KeyS') || keys.has('ArrowDown') ? 1 : 0;
    let steer = 0;
    if (keys.has('KeyA') || keys.has('ArrowLeft')) steer += 1;
    if (keys.has('KeyD') || keys.has('ArrowRight')) steer -= 1;

    let handbrake = keys.has('Space');
    const boost = keys.has('ShiftLeft') || keys.has('ShiftRight');

    // Optional Gamepad API merging
    const pads = navigator.getGamepads?.();
    const pad = pads ? Array.from(pads).find(Boolean) : undefined;
    if (pad) {
      const rt = pad.buttons[7]?.value ?? 0;
      const lt = pad.buttons[6]?.value ?? 0;
      if (rt > 0.08) throttle = Math.max(throttle, rt);
      if (lt > 0.08) brake = Math.max(brake, lt);

      const rawAxis = pad.axes[0] ?? 0;
      if (Math.abs(rawAxis) > 0.14) {
        // Left stick right is +1 in Web Gamepad API; steering left is +1 in our vehicle coords
        steer = Math.max(-1, Math.min(1, steer - rawAxis));
      }
      if (pad.buttons[0]?.pressed) handbrake = true;

      // Edge-triggered button actions (Y=3 camera, B=1 reset, Start=9 pause)
      const prev = prevPadButtonsRef.current;
      const btnY = Boolean(pad.buttons[3]?.pressed);
      const btnB = Boolean(pad.buttons[1]?.pressed);
      const btnStart = Boolean(pad.buttons[9]?.pressed);

      if (btnY && !prev[3]) callbacksRef.current.onCycleCamera();
      if (btnB && !prev[1]) callbacksRef.current.onResetVehicle();
      if (btnStart && !prev[9]) callbacksRef.current.onTogglePause();

      prev[3] = btnY;
      prev[1] = btnB;
      prev[9] = btnStart;
    }

    return { throttle, brake, steer, handbrake, boost };
  };

  return { sampleInput, gamepadConnected };
}
