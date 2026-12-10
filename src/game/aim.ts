/** Ranged aiming: gyroscope (deviceorientation deltas), mouse on desktop, soft enemy tracking when neither exists. */
import * as THREE from 'three';

const RAD = Math.PI / 180;
const FLIP = new THREE.Quaternion(-Math.SQRT1_2, 0, 0, Math.SQRT1_2); // look out of the phone's back

/** Where the back of the phone points. Independent of screen rotation (roll). */
export function deviceLook(alpha: number, beta: number, gamma: number): { yaw: number; pitch: number } {
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(beta * RAD, alpha * RAD, -gamma * RAD, 'YXZ')).multiply(FLIP);
  const f = new THREE.Vector3(0, 0, -1).applyQuaternion(q);
  return { yaw: Math.atan2(-f.x, -f.z), pitch: Math.asin(THREE.MathUtils.clamp(f.y, -1, 1)) };
}

export class Aim {
  yaw = 0; // same convention as player facing: atan2(x, z)
  pitch = -0.1;
  /** True once a gyroscope or mouse has driven the aim. */
  manual = false;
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
    this.manual = true;
    this.yaw += dYaw;
    this.pitch = THREE.MathUtils.clamp(this.pitch + dPitch, -0.55, 0.6);
  }

  recenter(from: THREE.Vector3, to: THREE.Vector3): void {
    this.yaw = Math.atan2(to.x - from.x, to.z - from.z);
    this.pitch = -0.1;
  }

  dispose(): void {
    window.removeEventListener('deviceorientation', this.onOrient);
  }
}
