/**
 * Camera controller — over-the-right-shoulder, always oriented toward the enemy.
 *
 * Behavior:
 *  - Anchors BEHIND the player along the player->enemy axis, offset up + right.
 *  - Always looks at a point between player and enemy (biased toward the enemy),
 *    so the enemy stays framed even when close.
 *  - Auto-distance: grows with player-enemy separation so both stay in frame.
 *  - Smoothed with frame-rate independent damping (no input latency feel:
 *    player/enemy positions are sampled directly, only the smoothing is damped).
 *  - Clamped above the ground and inside the arena so it never clips.
 *  - Small trauma-based shake + FOV kick for impact moments.
 */
import * as THREE from 'three';
import { CONFIG } from './config';

export class CameraController {
  private cam: THREE.PerspectiveCamera;
  private pos = new THREE.Vector3(0, 3, -9);
  private look = new THREE.Vector3(0, 1.2, 0);
  private trauma = 0;
  private fovKick = 0;
  private baseFov: number;
  private time = 0;

  constructor(camera: THREE.PerspectiveCamera) {
    this.cam = camera;
    this.baseFov = CONFIG.camera.fov;
    camera.fov = this.baseFov;
    camera.updateProjectionMatrix();
  }

  addTrauma(v: number): void {
    this.trauma = Math.min(this.trauma + v, 1);
  }

  kickFov(v: number): void {
    this.fovKick = Math.min(this.fovKick + v, 14);
  }

  /** Instantly re-seed the camera (round start) — avoids swooping. */
  snap(player: THREE.Vector3, enemy: THREE.Vector3): void {
    const anchor = this.desired(player, enemy);
    this.pos.copy(anchor.pos);
    this.look.copy(anchor.look);
    this.cam.position.copy(this.pos);
    this.cam.lookAt(this.look);
    this.trauma = 0;
    this.fovKick = 0;
  }

  /** Extra framing for big monsters (golem): pull back and look higher. */
  enemySize = 0.62;

  private desired(player: THREE.Vector3, enemy: THREE.Vector3): { pos: THREE.Vector3; look: THREE.Vector3 } {
    const C = CONFIG.camera;
    const big = Math.max(0, this.enemySize - 0.62);
    const toEnemy = new THREE.Vector3(enemy.x - player.x, 0, enemy.z - player.z);
    const sep = toEnemy.length();
    if (sep < 0.001) toEnemy.set(0, 0, 1);
    else toEnemy.normalize();

    // right vector on the XZ plane: right = forward x up (three.js is right-handed, Y up).
    // Looking along `toEnemy`, the viewer's right hand points at (-fz, 0, fx), so the
    // rightOffset shifts the camera over the player's RIGHT shoulder as documented.
    const right = new THREE.Vector3(-toEnemy.z, 0, toEnemy.x);

    // auto distance: keep both in frame when separation grows
    let dist = C.distance + sep * C.separationGain;
    dist = THREE.MathUtils.clamp(dist, C.minDistance, C.maxDistance) + big * 2.4;
    // when very close to the enemy, pull back a touch so the enemy is not in your face
    if (sep < 2.2) dist += (2.2 - sep) * 0.9;

    const desiredPos = new THREE.Vector3(
      player.x - toEnemy.x * dist + right.x * C.rightOffset,
      player.y + C.height + big * 1.3,
      player.z - toEnemy.z * dist + right.z * C.rightOffset
    );

    // ground clearance + keep inside arena bounds (never clip through wall/ground)
    desiredPos.y = Math.max(desiredPos.y, C.groundClearance);
    const r = CONFIG.arena.radius - 0.4;
    const horiz = Math.hypot(desiredPos.x, desiredPos.z);
    if (horiz > r) {
      desiredPos.x = (desiredPos.x / horiz) * r;
      desiredPos.z = (desiredPos.z / horiz) * r;
    }

    // look target: between player and enemy, biased to enemy, raised
    const look = new THREE.Vector3(
      player.x + (enemy.x - player.x) * C.lookTargetEnemyBias,
      C.lookHeight + big * 1.5,
      player.z + (enemy.z - player.z) * C.lookTargetEnemyBias
    );
    return { pos: desiredPos, look };
  }

  /** Set while a ranged weapon aims: the screen centre IS the aim. */
  aim: { yaw: number; pitch: number } | null = null;
  /** Narrower FOV as the bow draws. */
  zoom = 1;

  /** dt here is REAL time — the camera stays smooth during hitstop/slow-mo. */
  update(rdt: number, player: THREE.Vector3, enemy: THREE.Vector3, targetFovMult = 1): void {
    const C = CONFIG.camera;
    this.time += rdt;

    const { pos: dPos, look: dLook } = this.desired(player, enemy);
    const a = this.aim;
    if (a) {
      const fx = Math.sin(a.yaw);
      const fz = Math.cos(a.yaw);
      dPos.set(player.x - fx * 3.6 - fz * 0.75, Math.max(0.9, 2.5 - a.pitch * 1.5), player.z - fz * 3.6 + fx * 0.75);
      const c = Math.cos(a.pitch) * 10;
      dLook.set(dPos.x + fx * c, dPos.y + Math.sin(a.pitch) * 10, dPos.z + fz * c);
    }

    // frame-rate independent exponential damping
    const kPos = 1 - Math.exp(-C.posDamp * rdt);
    const kLook = 1 - Math.exp(-C.lookDamp * rdt);
    // aiming must not lag behind the gyroscope
    this.pos.lerp(dPos, a ? 1 - Math.exp(-25 * rdt) : kPos);
    this.look.lerp(dLook, a ? 1 - Math.exp(-30 * rdt) : kLook);

    // trauma shake (decays quadratically; offsets are small)
    this.trauma = Math.max(0, this.trauma - rdt * 1.9);
    const sh = this.trauma * this.trauma * C.shakeMax;
    const ox = sh * Math.sin(this.time * 61.7) * 2.0;
    const oy = sh * Math.sin(this.time * 49.3 + 1.7) * 1.3;
    const oz = sh * Math.sin(this.time * 53.9 + 3.1) * 2.0;

    this.cam.position.set(this.pos.x + ox, Math.max(this.pos.y + oy, C.groundClearance), this.pos.z + oz);
    this.cam.lookAt(this.look);

    // FOV kick (perfect dodge) — decays fast
    this.fovKick = Math.max(0, this.fovKick - rdt * 26);
    const targetFov = (this.baseFov + this.fovKick) * targetFovMult * this.zoom;
    if (Math.abs(this.cam.fov - targetFov) > 0.05) {
      this.cam.fov = targetFov;
      this.cam.updateProjectionMatrix();
    }
  }

  /** Current smoothed forward on the XZ plane (used as the dodge basis). */
  forwardXZ(out: THREE.Vector2): THREE.Vector2 {
    const dir = new THREE.Vector3();
    this.cam.getWorldDirection(dir);
    out.set(dir.x, dir.z);
    if (out.lengthSq() < 1e-6) out.set(0, 1);
    out.normalize();
    return out;
  }

  reset(): void {
    this.trauma = 0;
    this.fovKick = 0;
    this.cam.fov = this.baseFov;
    this.cam.updateProjectionMatrix();
  }
}
