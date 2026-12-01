/**
 * Player: pure white capsule. Controls: LMB attack, WASD directional dodge.
 * Dodge = startup (no i-frames) -> active (invulnerable) -> recovery.
 * Attack = windup -> active (hit window) -> recovery (cooldown, anti-mash).
 *
 * All timings come from CONFIG; every phase is exposed for the debug HUD.
 */
import * as THREE from 'three';
import { CONFIG } from './config';
import { dodgeDirFromKey, dodgeDirFromScreen, dodgeSpeedAt } from './combat-math';
import type { Effects } from './effects';
import type { CameraController } from './camera-controller';

export type DodgeKey = 'forward' | 'back' | 'left' | 'right';
/** A dodge request: a WASD key, or a screen-space swipe vector (sy: down is +). */
export type DodgeInput = DodgeKey | { sx: number; sy: number };
export type DodgePhase = 'none' | 'startup' | 'active' | 'recovery';
export type AttackPhase = 'none' | 'windup' | 'active' | 'recovery';

export interface PlayerEvents {
  onAttackActive: () => void;
  onDodgeStart: (dir: THREE.Vector3) => void;
  onInvulnChange: (invuln: boolean) => void;
}

export class Player {
  group = new THREE.Group(); // world position container
  body = new THREE.Group(); // animated child (lean/tilt)
  pos = new THREE.Vector3(0, 0, -5.5);

  hp = CONFIG.player.maxHp;
  maxHp = CONFIG.player.maxHp;
  dead = false;

  // gear-derived stats (set by Game from the equipped loadout)
  iframeBonus = 0;

  // dodge state
  dodgePhase: DodgePhase = 'none';
  dodgePhaseT = 0;
  dodgeDir = new THREE.Vector3(0, 0, 1);
  dodgeDirLabel = '';
  invulnerable = false;

  // attack state
  attackPhase: AttackPhase = 'none';
  attackPhaseT = 0;
  attackHasHit = false;

  // input buffers (real-time expiry, consumed by state machine)
  private bufferedDodge: { key: DodgeInput; expires: number } | null = null;
  private bufferedAttack = 0;

  private fwd2 = new THREE.Vector2(0, 1);
  private counterGlow = 0;

  constructor(scene: THREE.Scene, private fx: Effects, private camCtl: CameraController, private events: PlayerEvents) {
    // pure white capsule, no features, no equipment
    const capsuleGeo = new THREE.CapsuleGeometry(CONFIG.player.radius, CONFIG.player.capsuleHeight - 2 * CONFIG.player.radius, 8, 16);
    const mat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.35,
      metalness: 0.0,
      emissive: 0xffffff,
      emissiveIntensity: 0.08,
    });
    const mesh = new THREE.Mesh(capsuleGeo, mat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    this.body.add(mesh);

    // counterattack indicator ring (hidden until window opens)
    const ringGeo = new THREE.TorusGeometry(0.72, 0.035, 8, 40);
    this.counterMat = new THREE.MeshBasicMaterial({ color: 0x36e0d8, transparent: true, opacity: 0.0, depthWrite: false });
    const ring = new THREE.Mesh(ringGeo, this.counterMat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.06;
    this.group.add(ring);

    this.group.add(this.body);
    scene.add(this.group);
  }

  private counterMat: THREE.MeshBasicMaterial;

  // ---------------- input (called by Game) ----------------

  requestDodge(key: DodgeInput): void {
    const now = performance.now() / 1000;
    if (this.canStartDodge()) {
      this.beginDodge(key);
    } else {
      this.bufferedDodge = { key, expires: now + CONFIG.player.dodge.inputBuffer };
    }
  }

  requestAttack(): void {
    if (this.canStartAttack()) {
      this.beginAttack();
    } else {
      this.bufferedAttack = performance.now() / 1000 + CONFIG.player.attack.inputBuffer;
    }
  }

  private canStartDodge(): boolean {
    return !this.dead && this.dodgePhase === 'none' && this.attackPhase === 'none';
  }

  private canStartAttack(): boolean {
    return !this.dead && this.attackPhase === 'none' && this.dodgePhase === 'none';
  }

  private beginDodge(key: DodgeInput): void {
    // direction relative to the camera's current view (camera faces the enemy)
    this.camCtl.forwardXZ(this.fwd2);
    const d = typeof key === 'string'
      ? dodgeDirFromKey(key, this.fwd2.x, this.fwd2.y)
      : dodgeDirFromScreen(key.sx, key.sy, this.fwd2.x, this.fwd2.y);
    this.dodgeDir.set(d.x, 0, d.z).normalize();
    this.dodgeDirLabel = typeof key === 'string' ? key : 'swipe';
    this.dodgePhase = 'startup';
    this.dodgePhaseT = 0;
    this.bufferedDodge = null;
    this.events.onDodgeStart(this.dodgeDir);
  }

  private beginAttack(): void {
    this.attackPhase = 'windup';
    this.attackPhaseT = 0;
    this.attackHasHit = false;
    this.bufferedAttack = 0;
  }

  // ---------------- simulation ----------------

  update(dt: number, enemyPos: THREE.Vector3): void {
    if (this.dead) {
      this.pos.y = Math.max(this.pos.y - dt * 2, 0);
      this.group.rotation.z = THREE.MathUtils.lerp(this.group.rotation.z, Math.PI / 2.2, Math.min(1, dt * 3));
      this.syncMesh();
      return;
    }

    // face the enemy (smooth) — combat stance
    const face = Math.atan2(enemyPos.x - this.pos.x, enemyPos.z - this.pos.z);
    this.group.rotation.y = face;

    this.updateDodge(dt);
    this.updateAttack(dt, enemyPos);
    this.clampToArena();
    this.syncMesh();
  }

  private updateDodge(dt: number): void {
    const D = CONFIG.player.dodge;
    if (this.dodgePhase === 'none') {
      // consume buffered dodge if it just became legal
      if (this.bufferedDodge && performance.now() / 1000 < this.bufferedDodge.expires && this.canStartDodge()) {
        this.beginDodge(this.bufferedDodge.key);
      }
      return;
    }
    this.dodgePhaseT += dt;
    const wasInvuln = this.invulnerable;

    switch (this.dodgePhase) {
      case 'startup':
        this.invulnerable = false;
        if (this.dodgePhaseT >= D.startup) {
          this.dodgePhase = 'active';
          this.dodgePhaseT = 0;
          this.invulnerable = true;
        }
        break;
      case 'active':
        this.invulnerable = true;
        if (this.dodgePhaseT >= D.active + this.iframeBonus) {
          this.dodgePhase = 'recovery';
          this.dodgePhaseT = 0;
          this.invulnerable = false;
        }
        break;
      case 'recovery':
        this.invulnerable = false;
        if (this.dodgePhaseT >= D.recovery) {
          this.dodgePhase = 'none';
          this.dodgePhaseT = 0;
        }
        break;
    }
    if (wasInvuln !== this.invulnerable) this.events.onInvulnChange(this.invulnerable);

    // movement along the dodge trajectory
    const speed = dodgeSpeedAt(this.dodgePhase === 'startup' ? 'startup' : this.dodgePhase === 'active' ? 'active' : 'recovery', this.dodgePhaseT, D);
    this.pos.addScaledVector(this.dodgeDir, speed * dt);
  }

  private updateAttack(dt: number, enemyPos: THREE.Vector3): void {
    const A = CONFIG.player.attack;
    if (this.attackPhase === 'none') {
      if (this.bufferedAttack && performance.now() / 1000 < this.bufferedAttack && this.canStartAttack()) {
        this.beginAttack();
      }
      return;
    }
    this.attackPhaseT += dt;
    switch (this.attackPhase) {
      case 'windup':
        if (this.attackPhaseT >= A.windup) {
          this.attackPhase = 'active';
          this.attackPhaseT = 0;
          this.events.onAttackActive();
        }
        break;
      case 'active':
        // small forward lunge step for reach + feel
        this.pos.addScaledVector(this.dodgeDir.set(enemyPos.x - this.pos.x, 0, enemyPos.z - this.pos.z).normalize(), (A.lungeStep / A.active) * dt);
        if (this.attackPhaseT >= A.active) {
          this.attackPhase = 'recovery';
          this.attackPhaseT = 0;
        }
        break;
      case 'recovery':
        if (this.attackPhaseT >= A.recovery) {
          this.attackPhase = 'none';
          this.attackPhaseT = 0;
          this.attackHasHit = false;
        }
        break;
    }
  }

  private clampToArena(): void {
    const r = CONFIG.arena.radius - CONFIG.player.radius - 0.15;
    const d = Math.hypot(this.pos.x, this.pos.z);
    if (d > r) {
      this.pos.x = (this.pos.x / d) * r;
      this.pos.z = (this.pos.z / d) * r;
    }
    this.pos.y = 0;
  }

  private syncMesh(): void {
    this.group.position.set(this.pos.x, this.pos.y + CONFIG.player.capsuleHeight / 2, this.pos.z);

    // procedural body animation ----------------------------
    this.body.rotation.set(0, 0, 0);
    this.body.position.set(0, 0, 0);

    // dodge lean + roll: tilt into the dodge direction (local space of facing)
    if (this.dodgePhase !== 'none') {
      const D = CONFIG.player.dodge;
      const total = D.startup + D.active + D.recovery;
      const t = this.dodgeElapsed() / total;
      // local-space dodge vector (relative to group facing)
      const fwd = new THREE.Vector3(Math.sin(this.group.rotation.y), 0, Math.cos(this.group.rotation.y));
      const right = new THREE.Vector3(-fwd.z, 0, fwd.x); // character's right hand
      const local = new THREE.Vector3()
        .addScaledVector(fwd, this.dodgeDir.dot(fwd))
        .addScaledVector(right, this.dodgeDir.dot(right));
      const amt = Math.sin(Math.min(t, 1) * Math.PI) * 0.55; // in-out lean (head leads into the dodge)
      this.body.rotation.x = local.z * amt;
      this.body.rotation.z = local.x * amt;
      this.body.position.y = -0.12 * Math.sin(Math.min(t, 1) * Math.PI); // slight crouch
    }

    // attack pose: quick forward jab
    if (this.attackPhase === 'windup') this.body.rotation.x = 0.12;
    else if (this.attackPhase === 'active') this.body.rotation.x = -0.5;
    else if (this.attackPhase === 'recovery') this.body.rotation.x = 0.25 * (1 - this.attackPhaseT / CONFIG.player.attack.recovery);

    // counter glow ring
    const target = this.counterGlow;
    this.counterMat.opacity = THREE.MathUtils.lerp(this.counterMat.opacity, target * 0.85, 0.15);
    if (this.counterMat.opacity > 0.02) {
      this.counterMat.color.setHSL(0.48, 0.9, 0.55 + 0.1 * Math.sin(performance.now() / 140));
    }
  }

  private dodgeElapsed(): number {
    const D = CONFIG.player.dodge;
    if (this.dodgePhase === 'startup') return this.dodgePhaseT;
    if (this.dodgePhase === 'active') return D.startup + this.dodgePhaseT;
    if (this.dodgePhase === 'recovery') return D.startup + D.active + this.dodgePhaseT;
    return 0;
  }

  // ---------------- combat API ----------------

  setCounterGlow(on: boolean): void {
    this.counterGlow = on ? 1 : 0;
  }

  takeDamage(dmg: number): void {
    this.hp = Math.max(0, this.hp - dmg);
    if (this.hp <= 0) {
      this.dead = true;
      this.dodgePhase = 'none';
      this.attackPhase = 'none';
      this.invulnerable = false;
    }
  }

  /** Apply gear: max HP and dodge i-frame bonus. */
  applyGear(hpBonus: number, iframes: number): void {
    this.maxHp = CONFIG.player.maxHp + Math.round(hpBonus);
    this.iframeBonus = iframes;
  }

  /** Debug/testing hook. */
  teleport(x: number, z: number): void {
    this.pos.set(x, 0, z);
    this.syncMesh();
  }

  reset(x: number, z: number): void {
    this.hp = this.maxHp;
    this.dead = false;
    this.dodgePhase = 'none';
    this.dodgePhaseT = 0;
    this.attackPhase = 'none';
    this.attackPhaseT = 0;
    this.invulnerable = false;
    this.counterGlow = 0;
    this.group.rotation.set(0, 0, 0);
    this.pos.set(x, 0, z);
    this.syncMesh();
  }

  dispose(scene: THREE.Scene): void {
    scene.remove(this.group);
    this.group.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.geometry) m.geometry.dispose();
      const mat = m.material as THREE.Material | THREE.Material[] | undefined;
      if (Array.isArray(mat)) mat.forEach((x) => x.dispose());
      else if (mat) mat.dispose();
    });
  }
}
