/** Semi-automatic ranged aim: locked on the monster; gyroscope (or mouse) nudges a small offset around it. */
import * as THREE from 'three';

const RAD = Math.PI / 180;
export const MAX_YAW = 0.16;
export const MAX_PITCH = 0.11;
const GAIN = 0.6; // phone degrees -> aim degrees
const FLIP = new THREE.Quaternion(-Math.SQRT1_2, 0, 0, Math.SQRT1_2); // look out of the phone's back

/** Where the back of the phone points. Independent of screen rotation (roll). */
export function deviceLook(alpha: number, beta: number, gamma: number): { yaw: number; pitch: number } {
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(beta * RAD, alpha * RAD, -gamma * RAD, 'YXZ')).multiply(FLIP);
  const f = new THREE.Vector3(0, 0, -1).applyQuaternion(q);
  return { yaw: Math.atan2(-f.x, -f.z), pitch: Math.asin(THREE.MathUtils.clamp(f.y, -1, 1)) };
}

export class Aim {
  /** Offset from the monster (rad). + yaw = left, + pitch = up. */
  yaw = 0;
  pitch = 0;
  private last: { yaw: number; pitch: number } | null = null;
  private listening = false;

  private onOrient = (e: DeviceOrientationEvent) => {
    if (e.alpha === null || e.beta === null || e.gamma === null) return;
    const now = deviceLook(e.alpha, e.beta, e.gamma);
    const prev = this.last;
    this.last = now;
    // yaw is undefined when pointing straight up / down
    if (!prev || Math.abs(now.pitch) > 1.35) return;
    const dy = Math.atan2(Math.sin(now.yaw - prev.yaw), Math.cos(now.yaw - prev.yaw));
    this.turn(dy, now.pitch - prev.pitch);
  };

  /** Must run inside a tap / click: iOS only grants motion access from a user gesture. */
  enable(): void {
    if (this.listening || typeof DeviceOrientationEvent === 'undefined') return;
    const D = DeviceOrientationEvent as unknown as { requestPermission?: () => Promise<string> };
    const listen = () => {
      if (this.listening) return;
      this.listening = true;
      window.addEventListener('deviceorientation', this.onOrient);
    };
    if (D.requestPermission) D.requestPermission().then((r) => { if (r === 'granted') listen(); }).catch(() => undefined);
    else listen();
  }

  turn(dYaw: number, dPitch: number): void {
    this.yaw = THREE.MathUtils.clamp(this.yaw + dYaw * GAIN, -MAX_YAW, MAX_YAW);
    this.pitch = THREE.MathUtils.clamp(this.pitch + dPitch * GAIN, -MAX_PITCH, MAX_PITCH);
  }

  recenter(): void {
    this.yaw = 0;
    this.pitch = 0;
  }

  dispose(): void {
    window.removeEventListener('deviceorientation', this.onOrient);
  }
}
