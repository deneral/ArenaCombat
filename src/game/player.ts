/**
 * Player: pure white capsule. Controls: LMB attack (tap / hold for greatsword
 * charge), WASD directional dodge.
 *
 * MOVINGSETS (from the equipped weapon, CONFIG.player.movesets):
 *   sword      — balanced single hits
 *   daggers    — very fast 3-hit combos (third hit is a finisher)
 *   greatsword — slow heavy swings; hold LMB to charge a big hit
 *
 * AUTO STEP-IN: when an attack starts out of range, the player automatically
 * steps toward the enemy until inside hit range (capped per swing).
 *
 * Dodge = startup (no i-frames) -> active (invulnerable) -> recovery.
 * Attack = windup -> active (hit window) -> recovery (cooldown, anti-mash).
 */
import * as THREE from 'three';
import { CONFIG, movesetConfig, type MovesetConfig } from './config';
import { dodgeDirFromKey, dodgeDirFromScreen, dodgeSpeedAt } from './combat-math';
import type { MovesetId } from './data';
import type { Effects } from './effects';
import type { CameraController } from './camera-controller';

export type DodgeKey = 'forward' | 'back' | 'left' | 'right';
/** A dodge request: a WASD key, or a screen-space swipe vector (sy: down is +). */
export type DodgeInput = DodgeKey | { sx: number; sy: number };
export type DodgePhase = 'none' | 'startup' | 'active' | 'recovery';
export type AttackPhase = 'none' | 'windup' | 'active' | 'recovery';

export interface AttackSwingInfo {
  moveset: MovesetId;
  comboStage: number; // daggers combo stage of THIS swing
  charged: boolean; // greatsword fully-or-partially charged swing
  chargeFrac: number; // 0..1
}

export interface PlayerEvents {
  onAttackActive: (info: AttackSwingInfo) => void;
  onDodgeStart: (dir: THREE.Vector3) => void;
  onInvulnChange: (invuln: boolean) => void;
  onChargeStart: () => void;
  onChargeReady: () => void;
}

/** How long an attack windup may hold while the auto step-in closes the gap. */
const ATTACK_HOLD_MAX = 1.1;

export class Player {
  group = new THREE.Group(); // world position container
  body = new THREE.Group(); // animated child (lean/tilt)
  pos = new THREE.Vector3(0, 0, -5.5);

  hp = CONFIG.player.maxHp;
  maxHp = CONFIG.player.maxHp;
  dead = false;

  // gear-derived stats (set by Game from the equipped loadout)
  iframeBonus = 0;
  moveset: MovesetId = 'sword';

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

  // daggers combo
  comboStage = 0; // stage of the CURRENT swing (0..2)
  private comboChainUntil = 0; // real-time window to chain into next stage
  get comboChainOpen(): boolean {
    return this.moveset === 'daggers' && performance.now() / 1000 < this.comboChainUntil;
  }

  // greatsword charge
  chargePhase: 'none' | 'charging' = 'none';
  chargeT = 0;
  chargeFrac = 0; // 0..1 while charging
  private chargeReadyFired = false;
  private chargedFrac = 0; // resolved at release
  chargedSwing = false;

  // resolved per-swing multipliers (read by Game during the active window)
  swingDamageMult = 1;
  swingStaggerMult = 1;
  swingRangeBonus = 0;

  // input buffers (real-time expiry, consumed by state machine)
  private bufferedDodge: { key: DodgeInput; expires: number } | null = null;
  private bufferedAttack = 0;

  private fwd2 = new THREE.Vector2(0, 1);
  private counterGlow = 0;
  private bodyMat: THREE.MeshStandardMaterial;
  private chargeMat: THREE.MeshBasicMaterial;
  private chargeRing!: THREE.Mesh;

  constructor(scene: THREE.Scene, private fx: Effects, private camCtl: CameraController, private events: PlayerEvents) {
    // pure white capsule, no features, no equipment
    const capsuleGeo = new THREE.CapsuleGeometry(CONFIG.player.radius, CONFIG.player.capsuleHeight - 2 * CONFIG.player.radius, 8, 16);
    this.bodyMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.35,
      metalness: 0.0,
      emissive: 0xffffff,
      emissiveIntensity: 0.08,
    });
    const mesh = new THREE.Mesh(capsuleGeo, this.bodyMat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    this.body.add(mesh);

    // counterattack indicator ring (hidden until window opens)
    const ringGeo = new THREE.TorusGeometry(0.72, 0.035, 8, 40);
    this.chargeMat = new THREE.MeshBasicMaterial({ color: 0xffb43c, transparent: true, opacity: 0.0, depthWrite: false, blending: THREE.AdditiveBlending });
    const mat = new THREE.MeshBasicMaterial({ color: 0x36e0d8, transparent: true, opacity: 0.0, depthWrite: false });
    const ring = new THREE.Mesh(ringGeo, mat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.06;
    this.group.add(ring);
    this.counterMat = mat;

    // greatsword charge ring (grows + brightens while charging)
    const chargeGeo = new THREE.TorusGeometry(0.8, 0.05, 8, 48);
    this.chargeRing = new THREE.Mesh(chargeGeo, this.chargeMat);
    this.chargeRing.rotation.x = -Math.PI / 2;
    this.chargeRing.position.y = 0.08;
    this.chargeRing.visible = false;
    this.group.add(this.chargeRing);

    this.group.add(this.body);
    scene.add(this.group);
  }

  private counterMat: THREE.MeshBasicMaterial;

  private get movesetCfg(): MovesetConfig {
    return movesetConfig(this.moveset);
  }

  /** Effective melee reach of the current swing (center-to-center). */
  get attackRange(): number {
    return this.movesetCfg.range + this.swingRangeBonus;
  }

  // ---------------- input (called by Game) ----------------

  requestDodge(key: DodgeInput): void {
    const now = performance.now() / 1000;
    if (this.canStartDodge()) {
      this.beginDodge(key);
    } else {
      this.bufferedDodge = { key, expires: now + CONFIG.player.dodge.inputBuffer };
    }
  }

  /** LMB press / touch start. Sword + daggers attack instantly; greatsword begins charging. */
  pressAttack(): void {
    if (this.dead) return;
    if (this.moveset === 'greatsword') {
      if (this.canStartAttack()) this.beginCharge();
      else this.bufferedAttack = performance.now() / 1000 + this.movesetCfg.inputBuffer; // buffered as a plain swing
      return;
    }
    this.requestAttack();
  }

  /** LMB release / touch end. Greatsword: unleash (charged if held, normal on quick tap). */
  releaseAttack(): void {
    if (this.dead || this.moveset !== 'greatsword' || this.chargePhase !== 'charging') return;
    const C = this.movesetCfg.charge!;
    this.chargedFrac = this.chargeT >= C.min ? Math.min(1, this.chargeT / C.max) : 0;
    this.chargedSwing = this.chargedFrac > 0;
    this.chargePhase = 'none';
    this.chargeT = 0;
    this.chargeFrac = 0;
    this.chargeRing.visible = false;
    this.beginAttack();
  }

  requestAttack(): void {
    if (this.canStartAttack()) this.beginAttack();
    else this.bufferedAttack = performance.now() / 1000 + this.movesetCfg.inputBuffer;
  }

  private canStartDodge(): boolean {
    // dodging is always allowed and CANCELS a greatsword charge
    return !this.dead && this.dodgePhase === 'none' && this.attackPhase === 'none';
  }

  private canStartAttack(): boolean {
    return !this.dead && this.attackPhase === 'none' && this.dodgePhase === 'none' && this.chargePhase !== 'charging';
  }

  private beginDodge(key: DodgeInput): void {
    // a dodge cancels a greatsword charge (no swing)
    this.cancelCharge();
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

  /** Abort a greatsword charge without swinging (e.g. the touch became a swipe). */
  cancelCharge(): void {
    if (this.chargePhase !== 'charging') return;
    this.chargePhase = 'none';
    this.chargeT = 0;
    this.chargeFrac = 0;
    this.chargeReadyFired = false;
    this.chargeRing.visible = false;
  }

  private beginCharge(): void {
    this.chargePhase = 'charging';
    this.chargeT = 0;
    this.chargeFrac = 0;
    this.chargeReadyFired = false;
    this.chargedFrac = 0;
    this.chargedSwing = false;
    this.chargeRing.visible = true;
    this.events.onChargeStart();
  }

  private beginAttack(): void {
    this.attackPhase = 'windup';
    this.attackPhaseT = 0;
    this.attackHasHit = false;
    this.bufferedAttack = 0;

    // resolve per-swing multipliers
    const cfg = this.movesetCfg;
    if (this.moveset === 'daggers' && cfg.combo) {
      const now = performance.now() / 1000;
      this.comboStage = now < this.comboChainUntil ? (this.comboStage + 1) % cfg.combo.stageMult.length : 0;
      this.swingDamageMult = cfg.combo.stageMult[this.comboStage] ?? 1;
      this.swingStaggerMult = this.swingDamageMult;
      this.swingRangeBonus = this.comboStage === cfg.combo.stageMult.length - 1 ? 0.3 : 0; // finisher reaches further
    } else if (this.moveset === 'greatsword' && cfg.charge) {
      const frac = this.chargedFrac;
      this.swingDamageMult = 1 + (cfg.charge.maxMult - 1) * frac;
      this.swingStaggerMult = 1 + (cfg.charge.maxStaggerMult - 1) * frac;
      this.swingRangeBonus = cfg.charge.rangeBonus * frac;
    } else {
      this.swingDamageMult = 1;
      this.swingStaggerMult = 1;
      this.swingRangeBonus = 0;
    }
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

    this.updateCharge(dt, enemyPos);
    this.updateDodge(dt);
    this.updateAttack(dt, enemyPos);
    this.clampToArena();
    this.syncMesh();
  }

  private updateCharge(dt: number, enemyPos: THREE.Vector3): void {
    if (this.chargePhase !== 'charging') return;
    const C = this.movesetCfg.charge!;
    this.chargeT += dt;
    this.chargeFrac = Math.min(1, this.chargeT / C.max);
    if (!this.chargeReadyFired && this.chargeFrac >= 1) {
      this.chargeReadyFired = true;
      this.events.onChargeReady();
    }
    // slow drift toward the enemy while charging (keeps the weapon in play)
    const dx = enemyPos.x - this.pos.x;
    const dz = enemyPos.z - this.pos.z;
    const d = Math.hypot(dx, dz);
    const desired = this.movesetCfg.range + CONFIG.enemy.radius - 0.2;
    if (d > desired && d > 0.001) {
      const step = Math.min(2.2 * dt, d - desired);
      this.pos.x += (dx / d) * step;
      this.pos.z += (dz / d) * step;
    }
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
    const A = this.movesetCfg;
    if (this.attackPhase === 'none') {
      if (this.bufferedAttack && performance.now() / 1000 < this.bufferedAttack && this.canStartAttack()) {
        this.beginAttack();
      }
      return;
    }
    this.attackPhaseT += dt;
    switch (this.attackPhase) {
      case 'windup': {
        // AUTO STEP-IN: keep closing while the swing winds up. The windup
        // HOLDS until the player is inside hit range (max ATTACK_HOLD_MAX),
        // so an attack committed from any distance still connects.
        this.autoStep(dt, enemyPos, A.range);
        const gap = this.rangeGap(enemyPos, A.range);
        const ready = this.attackPhaseT >= A.windup && (gap <= 0 || this.attackPhaseT >= A.windup + ATTACK_HOLD_MAX);
        if (ready) {
          this.attackPhase = 'active';
          this.attackPhaseT = 0;
          this.events.onAttackActive({
            moveset: this.moveset,
            comboStage: this.comboStage,
            charged: this.chargedSwing,
            chargeFrac: this.chargedFrac,
          });
        }
        break;
      }
      case 'active':
        // auto step-in keeps closing during the hit window too
        this.autoStep(dt, enemyPos, A.range);
        // small forward lunge step for reach + feel
        const toEnemy = new THREE.Vector3(enemyPos.x - this.pos.x, 0, enemyPos.z - this.pos.z);
        if (toEnemy.lengthSq() > 0.0001) toEnemy.normalize();
        this.pos.addScaledVector(toEnemy, (A.lungeStep / A.active) * dt);
        if (this.attackPhaseT >= A.active) {
          this.attackPhase = 'recovery';
          this.attackPhaseT = 0;
        }
        break;
      case 'recovery':
        if (this.attackPhaseT >= A.recovery) {
          // daggers: open the chain window
          if (this.moveset === 'daggers' && A.combo) {
            this.comboChainUntil = performance.now() / 1000 + A.combo.window;
          }
          this.attackPhase = 'none';
          this.attackPhaseT = 0;
          this.attackHasHit = false;
          this.chargedSwing = false;
          this.chargedFrac = 0;
        }
        break;
    }
  }

  /** Distance beyond hit range to the enemy (0 when already in range). */
  private rangeGap(enemyPos: THREE.Vector3, range: number): number {
    const d = Math.hypot(enemyPos.x - this.pos.x, enemyPos.z - this.pos.z);
    return Math.max(0, d - (range + CONFIG.enemy.radius - 0.12));
  }

  /**
   * AUTO STEP-IN: once an attack is committed, the player automatically moves
   * into hit range of the enemy — from ANY gap. The speed adapts so the
   * player arrives by the end of the active window (capped at 18 m/s).
   */
  private autoStep(dt: number, enemyPos: THREE.Vector3, range: number): void {
    const A = this.movesetCfg;
    const dx = enemyPos.x - this.pos.x;
    const dz = enemyPos.z - this.pos.z;
    const d = Math.hypot(dx, dz);
    const desired = range + CONFIG.enemy.radius - 0.12;
    if (d <= desired || d < 0.001) return;
    const gap = d - desired;
    // while the windup holds, close at full speed; once active, arrive by the
    // end of the hit window
    const timeLeft = this.attackPhase === 'windup'
      ? Math.max(0, A.windup - this.attackPhaseT) + A.active
      : Math.max(0, A.active - this.attackPhaseT);
    const speed = this.attackPhase === 'windup' && this.attackPhaseT > A.windup
      ? 18 // holding the windup: sprint
      : Math.min(Math.max(gap / Math.max(timeLeft, 0.05), A.autoStepSpeed), 18);
    const step = Math.min(speed * dt, gap);
    if (step <= 0) return;
    this.pos.x += (dx / d) * step;
    this.pos.z += (dz / d) * step;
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

    // attack pose per moveset
    if (this.attackPhase === 'windup') {
      if (this.moveset === 'greatsword') this.body.rotation.x = -0.22 * (this.chargedSwing ? 1.4 : 1); // big wind-up back
      else if (this.moveset === 'daggers') {
        this.body.rotation.x = 0.08;
        this.body.rotation.z = (this.comboStage % 2 === 0 ? 1 : -1) * 0.16; // alternate slashes
      } else this.body.rotation.x = 0.12;
    } else if (this.attackPhase === 'active') {
      if (this.moveset === 'greatsword') this.body.rotation.x = -0.55 * (this.chargedSwing ? 1.35 : 1);
      else if (this.moveset === 'daggers') {
        this.body.rotation.x = -0.3;
        this.body.rotation.z = (this.comboStage % 2 === 0 ? -1 : 1) * 0.24;
      } else this.body.rotation.x = -0.5;
    } else if (this.attackPhase === 'recovery') {
      const k = 1 - this.attackPhaseT / this.movesetCfg.recovery;
      this.body.rotation.x = 0.25 * k;
    }

    // charge stance + growing gold ring
    if (this.chargePhase === 'charging') {
      this.body.position.y = -0.06;
      this.body.rotation.x = -0.1 * this.chargeFrac;
      const s = 0.85 + 0.35 * this.chargeFrac;
      this.chargeRing.scale.setScalar(s);
      this.chargeMat.opacity = 0.25 + 0.65 * this.chargeFrac + (this.chargeFrac >= 1 ? 0.25 * Math.sin(performance.now() / 60) : 0);
      this.chargeRing.rotation.z += 0.15;
      this.bodyMat.emissiveIntensity = 0.08 + 0.5 * this.chargeFrac;
    } else {
      this.bodyMat.emissiveIntensity = THREE.MathUtils.lerp(this.bodyMat.emissiveIntensity, 0.08, 0.2);
      if (!this.chargeRing.visible) this.chargeMat.opacity = 0;
    }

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
      this.chargePhase = 'none';
      this.chargeRing.visible = false;
    }
  }

  /** Apply gear: max HP, dodge i-frame bonus, weapon moveset. */
  applyGear(hpBonus: number, iframes: number, moveset: MovesetId): void {
    this.maxHp = CONFIG.player.maxHp + Math.round(hpBonus);
    this.iframeBonus = iframes;
    this.moveset = moveset;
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
    this.chargePhase = 'none';
    this.chargeT = 0;
    this.chargeFrac = 0;
    this.chargedSwing = false;
    this.chargedFrac = 0;
    this.comboStage = 0;
    this.comboChainUntil = 0;
    this.swingDamageMult = 1;
    this.swingRangeBonus = 0;
    this.chargeRing.visible = false;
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
