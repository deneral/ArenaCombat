import type { SkillId } from './data';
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
import { WEAPON_CLASSES, holdsButton, type WeaponClass, type WeaponStep, type WeaponType } from './data';
import type { Effects } from './effects';
import type { CameraController } from './camera-controller';
import { buildWeaponRig, placeWeapon, type WeaponRig } from './weapons';
import { PlayerAnimator, dodgeStyleFor, type AnimInput, type DodgeStyle, type Resolved } from './player-anim';

/**
 * Apply resolved animation numbers to a body mesh. Shared with tests so the real composition is verified:
 * rotation = lean (pitch + roll) * tumble (around a horizontal axis), scale = volume-preserving squash & stretch.
 */
const _qLean = new THREE.Quaternion();
const _qTumble = new THREE.Quaternion();
const _eLean = new THREE.Euler();
const _axis = new THREE.Vector3();
export function applyResolved(body: THREE.Object3D, r: Resolved): void {
  _eLean.set(r.leanF, 0, r.leanR, 'XZY');
  _qLean.setFromEuler(_eLean);
  if (Math.abs(r.tumble) > 1e-4) {
    _axis.set(r.axisX, 0, r.axisZ).normalize();
    _qTumble.setFromAxisAngle(_axis, r.tumble);
    _qLean.multiply(_qTumble);
  }
  body.quaternion.copy(_qLean);
  body.position.set(0, r.oy, 0);
  body.scale.set(r.sx, r.sy, r.sz);
}

export type DodgeKey = 'forward' | 'back' | 'left' | 'right';
/** A dodge request: a WASD key, or a screen-space swipe vector (sy: down is +). */
export type DodgeInput = DodgeKey | { sx: number; sy: number };
export type DodgePhase = 'none' | 'startup' | 'active' | 'recovery';
export type GuardPhase = 'none' | 'guarding';
/** What the weapon HUD widget shows (see Hud.setWeaponHud). */
export type WeaponHudState =
  /** Sword & Shield: shield up / perfect-block window draining / Riposte ready. */
  | { kind: 'guard'; name: string; guarding: boolean; perfect: number; riposte: number }
  | { kind: 'chain'; name: string; hits: number; steps: number; window: number; stacks: number; maxStacks: number; bonus: number; live: boolean }
  | { kind: 'temper'; name: string; charge: number; level: number; ticks: number[]; sweet: number }
  /** Spear: lights up while the counter window (Counter-Thrust) is open. */
  | { kind: 'skewer'; name: string; ready: boolean }
  /** Chain whip: consecutive lashes towards the Snaring Lash. */
  | { kind: 'snare'; name: string; count: number; every: number; next: boolean }
  /** Longbow: draw bar + whether the next drawn shot would be a Longshot. */
  | { kind: 'draw'; name: string; charge: number; level: number; ticks: number[]; longshot: boolean };

/** Nearest-surface query against the monster's body (see Enemy.bodyGap). */
export type BodyQuery = (x: number, z: number) => { gap: number; nx: number; nz: number };

export type AttackPhase = 'none' | 'approach' | 'charge' | 'windup' | 'active' | 'recovery';

/** Numbers for the swing currently in progress (read by Game when the hit lands). */
export interface CurrentHit {
  range: number;
  dmgMult: number;
  statusMult: number;
  label: string; // '', 'CHARGED', 'MAX CHARGE', 'FINISHER'
  step: number;
}

export interface PlayerEvents {
  onAttackActive: () => void;
  onDodgeStart: (dir: THREE.Vector3) => void;
  onInvulnChange: (invuln: boolean) => void;
  onChargeLevel?: (level: number) => void;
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
  /** Skill levels from gear (empty = none). */
  skills: Partial<Record<SkillId, number>> = {};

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
  weaponClass: WeaponClass = WEAPON_CLASSES.sword;
  currentHit: CurrentHit = { range: 2.45, dmgMult: 1, statusMult: 1, label: '', step: 0 };
  private curStep: WeaponStep = WEAPON_CLASSES.sword.steps[0];
  private comboStep = 0;
  private comboT = 0;
  private approachT = 0;
  // charge (great sword)
  private pressed = false;
  private holdT = 0;
  chargeT = 0;
  chargeLevel = -1; // -1 = not yet charged
  /** Ranged aim heading; null = face the enemy. */
  aimYaw: number | null = null;
  releaseMode: 'step' | 'charged' = 'step';

  // input buffers (real-time expiry, consumed by state machine)
  private bufferedDodge: { key: DodgeInput; expires: number } | null = null;
  private bufferedAttack = 0;
  // weapon mechanics (see WEAPON_CLASSES[*].mechanic)
  // sword & shield: guard + riposte
  guardPhase: GuardPhase = 'none';
  guardT = 0; // seconds since the shield was raised (the perfect-block window drains this)
  riposteT = 0; // remaining Riposte window (a perfect block opened it)
  // whip: consecutive lashes towards the Snaring Lash
  snareCount = 0;
  // daggers: Evasion Chain stacks
  chainStacks = 0;
  // flags of the swing in flight (set at beginAttack, read by Game when the hit lands)
  swingRiposte = false;
  swingSnare = false;
  swingSkewer = false;
  private bodyQ: BodyQuery | null = null;
  private comboBroken = false; // a hit knocked us out of the chain mid-swing
  private enemyRadius = 0.62;

  private fwd2 = new THREE.Vector2(0, 1);
  private counterGlow = 0;

  // animation
  readonly anim = new PlayerAnimator();
  private bodyMat: THREE.MeshStandardMaterial;
  private dodgeStyle: DodgeStyle = 'roll';
  private dodgeLocal = { r: 0, f: 1 };
  private releaseLevel = -1;
  private deadT = 0;
  private victory = false;
  private victoryT = 0;
  private dustT = 0;
  private preview: Resolved | null = null;
  private rig: WeaponRig | null = null;
  private weaponTint: number | null = null;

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
    this.bodyMat = mat;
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

    // charge ring (great sword)
    this.chargeMat = new THREE.MeshBasicMaterial({ color: 0xffb020, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending });
    this.chargeRing = new THREE.Mesh(new THREE.TorusGeometry(0.9, 0.05, 8, 48), this.chargeMat);
    this.chargeRing.rotation.x = -Math.PI / 2;
    this.chargeRing.position.y = 0.08;
    this.group.add(this.chargeRing);

    this.group.add(this.body);
    scene.add(this.group);
    this.setWeapon('sword', null);
  }

  private counterMat: THREE.MeshBasicMaterial;
  private chargeMat: THREE.MeshBasicMaterial;
  private chargeRing: THREE.Mesh;

  // ---------------- input (called by Game) ----------------

  /** The 3D weapon currently held (tests / debugging). */
  get weaponRig(): WeaponRig | null {
    return this.rig;
  }

  /** Equip a weapon class. `tint` colors the blade (element / ailment color) or null for plain steel. */
  setWeapon(t: WeaponType, tint: number | null = this.weaponTint): void {
    this.weaponClass = WEAPON_CLASSES[t];
    this.curStep = this.weaponClass.steps[0];
    if (!this.rig || this.rig.type !== t || tint !== this.weaponTint) {
      this.rig?.dispose();
      this.weaponTint = tint;
      this.rig = buildWeaponRig(t, tint);
      this.group.add(this.rig.group);
    }
    this.comboStep = 0;
    this.comboT = 0;
    this.chainStacks = 0;
    this.endGuard();
    this.riposteT = 0;
    this.snareCount = 0;
    this.clearSwingFlags();
    this.cancelAttack();
  }

  requestDodge(key: DodgeInput): void {
    const now = performance.now() / 1000;
    // dodge cancels the approach dash and a held charge
    if (this.attackPhase === 'approach' || this.attackPhase === 'charge') this.cancelAttack();
    if (this.canStartDodge()) {
      this.beginDodge(key);
    } else {
      this.bufferedDodge = { key, expires: now + CONFIG.player.dodge.inputBuffer };
    }
  }

  /** Quick attack input (tap / click of a non-charge weapon). */
  requestAttack(): void {
    if (this.canStartAttack()) {
      this.beginAttack();
    } else {
      this.bufferedAttack = performance.now() / 1000 + CONFIG.player.attackInputBuffer;
    }
  }

  /** Attack button pressed. Hold weapons (charge, guard) wait to tell tap from hold; others attack at once. */
  pressAttack(): void {
    if (holdsButton(this.weaponClass) === null) {
      this.requestAttack();
      return;
    }
    this.pressed = true;
    this.holdT = 0;
  }

  /** Attack button released: ends a charge / a guard (release strike or tap). */
  releaseAttack(): void {
    if (holdsButton(this.weaponClass) === null) return;
    const wasPressed = this.pressed;
    this.pressed = false;
    if (this.guardPhase === 'guarding') {
      this.endGuard(); // shield down; not a tap
      return;
    }
    if (this.attackPhase === 'charge') {
      this.releaseCharge();
    } else if (wasPressed && this.holdT < (holdsButton(this.weaponClass) ?? 0)) {
      this.requestAttack(); // tap
    }
  }

  /** Touch: explicit hold start / cancel (swipe turns a hold into a dodge). */
  beginHold(): void {
    const h = holdsButton(this.weaponClass);
    if (h === null) return;
    this.pressed = true;
    this.holdT = h;
  }

  cancelHold(): void {
    this.pressed = false;
    if (this.attackPhase === 'charge') this.cancelAttack();
    if (this.guardPhase === 'guarding') this.endGuard();
  }

  private cancelAttack(): void {
    if (this.attackPhase === 'approach' || this.attackPhase === 'charge') {
      this.attackPhase = 'none';
      this.attackPhaseT = 0;
    }
    this.chargeT = 0;
    this.chargeLevel = -1;
    this.chargeMat.opacity = 0;
  }

  /**
   * A dodge may start while idle, and may CANCEL an attack depending on the weapon (WEAPON_CLASSES[*].dodgeCancel):
   * daggers cancel wind-up and recovery, the sword the later part of its recovery, the great sword only its late
   * recovery. Never during the active (damaging) frames.
   */
  private canStartDodge(): boolean {
    if (this.dead || this.dodgePhase !== 'none') return false;
    if (this.attackPhase === 'none') return true;
    const c = this.weaponClass.dodgeCancel;
    if (this.attackPhase === 'windup') return c.windup;
    if (this.attackPhase === 'recovery') return c.recovery < 1 && this.attackPhaseT >= this.curStep.recovery * c.recovery;
    return false;
  }

  /** Leaving an attack for a dodge: a finished swing still counts for the combo, a cancelled wind-up does not. */
  private abortAttackForDodge(): void {
    if (this.attackPhase === 'recovery') this.advanceCombo();
    this.attackPhase = 'none';
    this.attackPhaseT = 0;
    this.attackHasHit = false;
    this.clearSwingFlags();
  }

  private clearSwingFlags(): void {
    this.swingRiposte = false;
    this.swingSnare = false;
    this.swingSkewer = false;
  }

  /** Combo bookkeeping once a swing is done (normal end of recovery, or cancelled into a dodge). */
  private advanceCombo(): void {
    const W = this.weaponClass;
    this.clearSwingFlags();
    if (this.comboBroken) {
      this.comboBroken = false;
      this.comboStep = 0;
      this.comboT = 0;
      return;
    }
    if (W.steps.length > 1 && this.releaseMode === 'step') {
      const wasLast = this.comboStep >= W.steps.length - 1;
      this.comboStep = wasLast ? 0 : this.comboStep + 1;
      this.comboT = wasLast ? 0 : W.comboWindow;
      if (wasLast) this.chainStacks = 0; // the chain is complete
    } else {
      this.comboStep = 0;
      this.comboT = 0;
    }
  }

  private canStartAttack(): boolean {
    return !this.dead && this.attackPhase === 'none' && this.dodgePhase === 'none' && this.guardPhase === 'none';
  }

  private canStartGuard(): boolean {
    return !this.dead && this.guardPhase === 'none' && this.dodgePhase === 'none' && this.attackPhase === 'none';
  }

  /** Raise the shield (sword & shield). The first `perfect` seconds are the PERFECT BLOCK window. */
  private beginGuard(): void {
    if (!this.canStartGuard()) return;
    this.guardPhase = 'guarding';
    this.guardT = 0;
    this.bufferedAttack = 0;
  }

  private endGuard(): void {
    this.guardPhase = 'none';
    this.guardT = 0;
  }

  private beginDodge(key: DodgeInput): void {
    // direction relative to the camera's current view (camera faces the enemy)
    this.camCtl.forwardXZ(this.fwd2);
    const d = typeof key === 'string'
      ? dodgeDirFromKey(key, this.fwd2.x, this.fwd2.y)
      : dodgeDirFromScreen(key.sx, key.sy, this.fwd2.x, this.fwd2.y);
    this.dodgeDir.set(d.x, 0, d.z).normalize();
    this.dodgeDirLabel = typeof key === 'string' ? key : 'swipe';
    // direction in the character's own frame (drives roll axis / slide lean)
    const ry = this.group.rotation.y;
    const fx = Math.sin(ry);
    const fz = Math.cos(ry);
    this.dodgeLocal.f = this.dodgeDir.x * fx + this.dodgeDir.z * fz;
    this.dodgeLocal.r = this.dodgeDir.x * -fz + this.dodgeDir.z * fx;
    this.dodgeStyle = dodgeStyleFor(this.dodgeLocal.f);
    // Evasion Chain: dodging in the middle of a dagger chain keeps it and powers up the next hits
    const m = this.weaponClass.mechanic;
    const midChain = this.attackPhase !== 'none' || this.comboT > 0;
    if (m.kind === 'chain' && midChain && this.releaseMode === 'step') {
      this.chainStacks = Math.min(m.maxStacks + 2 * (this.skills.chain_master ?? 0), this.chainStacks + 1);
    }
    // the shield drops the instant a dodge starts
    if (this.guardPhase === 'guarding') this.endGuard();
    this.abortAttackForDodge();
    this.dodgePhase = 'startup';
    this.dodgePhaseT = 0;
    this.bufferedDodge = null;
    this.events.onDodgeStart(this.dodgeDir);
  }

  /** Pick the step (combo-aware), set its numbers and either dash in or start the windup. */
  private beginAttack(): void {
    const steps = this.weaponClass.steps;
    this.comboStep = this.comboT > 0 && steps.length > 1 ? this.comboStep % steps.length : 0;
    this.curStep = steps[this.comboStep];
    const last = steps.length > 1 && this.comboStep === steps.length - 1;
    this.currentHit = {
      range: this.curStep.range,
      dmgMult: this.curStep.dmgMult,
      statusMult: this.curStep.statusMult,
      label: last ? 'FINISHER' : '',
      step: this.comboStep,
    };
    const m = this.weaponClass.mechanic;
    this.clearSwingFlags();
    if (m.kind === 'riposte' && this.riposteT > 0) {
      // Riposte: a perfect block spent on one empowered slash
      this.swingRiposte = true;
      this.riposteT = 0;
      this.currentHit.dmgMult *= m.riposteMult;
      this.currentHit.statusMult *= m.riposteMult;
      this.currentHit.label = 'RIPOSTE';
    } else if (m.kind === 'skewer' && this.counterGlow > 0) {
      // Counter-Thrust: leaps in during the counter window (the damage doubles in Game's counter logic)
      this.swingSkewer = true;
      this.currentHit.label = 'COUNTER-THRUST';
      this.currentHit.range += m.rangeBonus;
      this.curStep = { ...this.curStep, lunge: this.curStep.lunge + m.lungeBonus };
    } else if (m.kind === 'snare' && this.snareCount >= m.every - 1) {
      // the next lash that lands is the Snaring Lash (applied by Game on the hit)
      this.swingSnare = true;
      this.currentHit.label = 'SNARING LASH';
    } else if (m.kind === 'chain' && this.chainStacks > 0) {
      const k = 1 + m.perStack * this.chainStacks;
      this.currentHit.dmgMult *= k;
      this.currentHit.statusMult *= k;
      if (!last) this.currentHit.label = `CHAIN +${Math.round((k - 1) * 100)}%`;
    }
    this.releaseMode = 'step';
    this.startApproachOrWindup();
  }

  private beginCharge(): void {
    this.attackPhase = 'charge';
    this.attackPhaseT = 0;
    this.chargeT = this.holdT * this.chargeSpeed; // time already held counts toward the charge
    this.chargeLevel = -1;
    this.bufferedAttack = 0;
  }

  /** Fire the held great sword with whatever charge level was reached. */
  private releaseCharge(): void {
    const ch = this.weaponClass.charge!;
    let lvl = -1;
    ch.levels.forEach((l, i) => { if (this.chargeT >= l.time) lvl = i; });
    const rel = ch.release;
    this.curStep = rel;
    if (lvl >= 0) {
      const L = ch.levels[lvl];
      this.currentHit = { range: rel.range + L.rangeBonus, dmgMult: L.dmgMult, statusMult: L.statusMult, label: L.label, step: 0 };
      // Tempering: release right after reaching MAX CHARGE
      const m = this.weaponClass.mechanic;
      const last = ch.levels.length - 1;
      if (m.kind === 'temper' && lvl === last && this.chargeT - ch.levels[last].time <= m.window) {
        this.currentHit.dmgMult *= m.bonus;
        this.currentHit.statusMult *= m.bonus;
        this.currentHit.label = 'TEMPERED';
      }
    } else {
      this.currentHit = { range: rel.range, dmgMult: rel.dmgMult, statusMult: rel.statusMult, label: '', step: 0 };
    }
    this.releaseMode = 'charged';
    this.releaseLevel = lvl;
    this.chargeT = 0;
    this.chargeLevel = -1;
    this.chargeMat.opacity = 0;
    this.startApproachOrWindup();
  }

  /** Distance from a point to the monster's body surface + the push-out normal (falls back to one circle). */
  private gapAt(x: number, z: number): { gap: number; nx: number; nz: number } {
    if (this.bodyQ) return this.bodyQ(x, z);
    const dx = x - this.target.x;
    const dz = z - this.target.z;
    const d = Math.hypot(dx, dz) || 1;
    return { gap: d - this.enemyRadius, nx: dx / d, nz: dz / d };
  }

  /** The player never walks into the monster: the closest the capsule center may get to its surface. */
  private get minGap(): number {
    return CONFIG.player.radius + 0.1;
  }

  private startApproachOrWindup(): void {
    this.attackHasHit = false;
    this.bufferedAttack = 0;
    this.attackPhaseT = 0;
    this.approachT = 0;
    // ranged classes never dash in: the shot flies from where you stand
    if (this.weaponClass.ranged) {
      this.attackPhase = 'windup';
      return;
    }
    // out of reach? dash in first
    if (!this.weaponClass.ranged) this.currentHit.range *= 1 + 0.06 * (this.skills.reach ?? 0);
    const reach = this.currentHit.range - CONFIG.player.approach.stopMargin;
    this.attackPhase = this.gapAt(this.pos.x, this.pos.z).gap > reach ? 'approach' : 'windup';
  }

  private target = new THREE.Vector3(0, 0, 5.5);

  /** Live reference to the enemy position (used to decide whether to dash in when attacking). */
  setTarget(pos: THREE.Vector3, radius: number): void {
    this.target = pos;
    this.enemyRadius = radius;
  }

  // ---------------- weapon mechanics ----------------

  /** The Riposte window drains; the whip's lash count needs no timer (only misses / hits reset it). */
  private updateMechanics(dt: number): void {
    if (this.riposteT > 0) this.riposteT = Math.max(0, this.riposteT - dt);
  }

  /** Our swing connected (recoil + mechanics). Called by Game once the hit is fully resolved. */
  hitConnected(strength = 1): void {
    this.anim.impact(strength);
    const m = this.weaponClass.mechanic;
    if (m.kind === 'snare') {
      // consecutive lashes towards the Snaring Lash; the snare itself resets the count
      this.snareCount = this.swingSnare ? 0 : Math.min(m.every - 1, this.snareCount + 1);
    }
    // the swing's mechanic story is told: its flags retire with the hit
    this.clearSwingFlags();
  }

  /** A swing whiffed (called by Game on recovery without a hit): the whip loses its rhythm. */
  attackMissed(): void {
    if (this.weaponClass.mechanic.kind === 'snare') this.snareCount = 0;
  }

  /** A perfect dodge rewards the weapon: an extra chain stack (daggers). The spear's Counter-Thrust reads
   *  the counter window (counterGlow) directly, the sword's Riposte comes from perfect blocks instead. */
  perfectDodged(): void {
    const m = this.weaponClass.mechanic;
    if (m.kind === 'chain') {
      this.chainStacks = Math.min(m.maxStacks + 2 * (this.skills.chain_master ?? 0), this.chainStacks + 1);
    }
  }

  /** A PERFECT BLOCK connected on the shield (called by Game): open the Riposte window. */
  perfectBlocked(): void {
    const m = this.weaponClass.mechanic;
    if (m.kind !== 'riposte') return;
    this.riposteT = m.riposteWindow;
    this.anim.pulse();
    this.anim.hurt(0, 0.001); // a tiny spring pop, not a flinch
  }

  /** What the HUD widget shows for the equipped weapon. */
  get weaponHud(): WeaponHudState {
    const m = this.weaponClass.mechanic;
    if (m.kind === 'riposte') {
      return {
        kind: 'guard', name: m.name,
        guarding: this.guardPhase === 'guarding',
        perfect: this.guardPhase === 'guarding' ? Math.max(0, 1 - this.guardT / m.perfect) : 0,
        riposte: this.riposteT > 0 ? this.riposteT / m.riposteWindow : 0,
      };
    }
    if (m.kind === 'chain') {
      const W = this.weaponClass;
      const attacking = this.attackPhase !== 'none' && this.releaseMode === 'step';
      const hits = attacking ? this.comboStep + (this.attackPhase === 'recovery' ? 1 : 0) : this.comboT > 0 ? this.comboStep : 0;
      const live = attacking || this.comboT > 0 || this.dodgePhase !== 'none' && this.chainStacks > 0;
      return {
        kind: 'chain', name: m.name, hits: Math.min(W.steps.length, hits), steps: W.steps.length,
        window: this.comboT > 0 ? Math.min(1, this.comboT / (W.comboWindow + 0.3)) : 0,
        stacks: this.chainStacks, maxStacks: m.maxStacks + 2 * (this.skills.chain_master ?? 0), bonus: m.perStack * this.chainStacks, live,
      };
    }
    if (m.kind === 'temper') {
      const ch = this.weaponClass.charge!;
      const last = ch.levels[ch.levels.length - 1];
      const charging = this.attackPhase === 'charge';
      const sweet = charging && this.chargeLevel === ch.levels.length - 1 ? Math.max(0, 1 - (this.chargeT - last.time) / m.window) : -1;
      return {
        kind: 'temper', name: m.name, charge: charging ? Math.min(1, this.chargeT / last.time) : -1,
        level: this.chargeLevel, ticks: ch.levels.map((l) => l.time / last.time), sweet,
      };
    }
    if (m.kind === 'skewer') {
      return { kind: 'skewer', name: m.name, ready: this.counterGlow > 0 };
    }
    if (m.kind === 'snare') {
      return { kind: 'snare', name: m.name, count: this.snareCount, every: m.every, next: this.swingSnare };
    }
    // deadeye (bow)
    const ch = this.weaponClass.charge!;
    const last = ch.levels[ch.levels.length - 1];
    const dist = Math.hypot(this.target.x - this.pos.x, this.target.z - this.pos.z);
    return {
      kind: 'draw', name: m.name,
      charge: this.attackPhase === 'charge' ? Math.min(1, this.chargeT / last.time) : -1,
      level: this.chargeLevel,
      ticks: ch.levels.map((l) => l.time / last.time),
      longshot: dist >= m.minDist,
    };
  }

  /** True while the shield is up (Game blocks incoming hits against this). */
  get guarding(): boolean {
    return this.guardPhase === 'guarding';
  }

  /** Charge level of the swing in flight: -1 = tap / quick shot, >= 0 = a charge release (drawn arrow, charged swing). */
  get attackReleaseLevel(): number {
    return this.releaseMode === 'charged' ? this.releaseLevel : -1;
  }

  // ---------------- simulation ----------------

  update(dt: number, enemyPos: THREE.Vector3, enemyRadius = 0.62, body: BodyQuery | null = null): void {
    this.enemyRadius = enemyRadius;
    this.target = enemyPos;
    this.bodyQ = body;
    this.updateMechanics(dt);
    if (this.dead) {
      this.deadT += dt;
      this.pos.y = Math.max(this.pos.y - dt * 2, 0);
      this.syncMesh(dt);
      return;
    }
    if (this.victory) this.victoryT += dt;

    // face the enemy (smooth) — combat stance
    const face = Math.atan2(enemyPos.x - this.pos.x, enemyPos.z - this.pos.z);
    this.group.rotation.y = this.aimYaw ?? face;

    this.updateDodge(dt);
    this.updateAttack(dt, enemyPos);
    this.clampToArena();
    this.updateDust(dt);
    this.syncMesh(dt);
  }

  /** Dust puffs: rolls and slides kick up dirt, dashes and heavy recoveries scuff the floor. */
  private updateDust(dt: number): void {
    if (!CONFIG.anim.dust) return;
    const rolling = this.dodgePhase === 'active' || (this.dodgePhase === 'recovery' && this.dodgePhaseT < 0.1);
    const dashing = this.attackPhase === 'approach';
    if (!rolling && !dashing) {
      this.dustT = 0;
      return;
    }
    this.dustT -= dt;
    if (this.dustT > 0) return;
    this.dustT = dashing ? 0.05 : this.dodgeStyle === 'slide' ? 0.03 : 0.045;
    const dir = dashing
      ? this.fwd2.set(this.target.x - this.pos.x, this.target.z - this.pos.z).normalize()
      : this.fwd2.set(this.dodgeDir.x, this.dodgeDir.z);
    this.fx.dust(this.pos, dir.x, dir.y, this.dodgeStyle === 'slide' && !dashing ? 3 : 2);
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
          // the chain survives the roll: give the next hit a fair window after landing
          if (this.comboT > 0) this.comboT = Math.max(this.comboT, this.weaponClass.comboWindow + 0.3);
        }
        break;
    }
    if (wasInvuln !== this.invulnerable) this.events.onInvulnChange(this.invulnerable);

    // movement along the dodge trajectory
    const speed = dodgeSpeedAt(this.dodgePhase === 'startup' ? 'startup' : this.dodgePhase === 'active' ? 'active' : 'recovery', this.dodgePhaseT, { ...D, distance: D.distance * (1 + 0.1 * (this.skills.evade_distance ?? 0)) });
    this.pos.addScaledVector(this.dodgeDir, speed * dt);
  }

  private updateAttack(dt: number, enemyPos: THREE.Vector3): void {
    const W = this.weaponClass;
    const m = W.mechanic;
    // hold -> charge (great sword, longbow) or -> guard (sword & shield)
    if (this.pressed) {
      this.holdT += dt;
      if (m.kind === 'riposte' && this.holdT >= m.holdToGuard && this.canStartGuard()) this.beginGuard();
      if (W.charge && this.attackPhase === 'none' && this.holdT >= W.charge.holdToCharge && this.canStartAttack()) this.beginCharge();
    }
    if (this.guardPhase === 'guarding') this.guardT += dt;
    if (this.attackPhase === 'none') {
      if (this.comboT > 0 && this.dodgePhase === 'none') {
        this.comboT -= dt;
        if (this.comboT <= 0) this.chainStacks = 0; // chain timed out
      }
      if (this.bufferedAttack && performance.now() / 1000 < this.bufferedAttack && this.canStartAttack()) {
        this.beginAttack();
      }
      return;
    }
    const step = this.curStep;
    this.attackPhaseT += dt;
    switch (this.attackPhase) {
      case 'charge': {
        const lv = W.charge!.levels;
        const before = this.chargeLevel;
        this.chargeT = Math.min(this.chargeT + dt * this.chargeSpeed, lv[lv.length - 1].time + 0.4);
        lv.forEach((l, i) => { if (this.chargeT >= l.time) this.chargeLevel = i; });
        if (this.chargeLevel !== before) {
          this.anim.pulse();
          this.events.onChargeLevel?.(this.chargeLevel);
        }
        break;
      }
      case 'approach': {
        const A = CONFIG.player.approach;
        this.approachT += dt;
        const g = this.gapAt(this.pos.x, this.pos.z);
        const reach = Math.max(this.currentHit.range - A.stopMargin, this.minGap);
        if (g.gap > reach && this.approachT < A.maxTime) {
          // dash toward the nearest part of the body and stop at striking distance (never inside it)
          const move = Math.min(A.speed * dt, g.gap - reach);
          this.pos.x -= g.nx * move;
          this.pos.z -= g.nz * move;
        } else {
          this.attackPhase = 'windup';
          this.attackPhaseT = 0;
        }
        break;
      }
      case 'windup':
        if (this.attackPhaseT >= step.windup) {
          this.attackPhase = 'active';
          this.attackPhaseT = 0;
          this.events.onAttackActive();
        }
        break;
      case 'active':
        // forward step during the swing: reach + feel
        {
          const g = this.gapAt(this.pos.x, this.pos.z);
          const move = Math.max(0, Math.min((step.lunge / step.active) * dt, g.gap - this.minGap));
          this.pos.x -= g.nx * move;
          this.pos.z -= g.nz * move;
        }
        if (this.attackPhaseT >= step.active) {
          this.attackPhase = 'recovery';
          this.attackPhaseT = 0;
        }
        break;
      case 'recovery':
        if (this.attackPhaseT >= step.recovery) {
          this.attackPhase = 'none';
          this.attackPhaseT = 0;
          this.attackHasHit = false;
          this.advanceCombo();
        }
        break;
    }
    void enemyPos;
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

  private buildAnimInput(): AnimInput {
    const D = CONFIG.player.dodge;
    const m = this.weaponClass.mechanic;
    const input: AnimInput = {
      weapon: this.weaponClass.id,
      dead: this.dead,
      deadT: this.deadT,
      victory: this.victory,
      victoryT: this.victoryT,
      counterReady: this.counterGlow > 0,
      dodge: null,
      attack: null,
      guard: null,
    };
    if (this.guardPhase === 'guarding') {
      const gm = this.weaponClass.mechanic.kind === 'riposte' ? this.weaponClass.mechanic : null;
      input.guard = { t: this.guardT, perfect: gm ? Math.max(0, 1 - this.guardT / gm.perfect) : 0, riposte: this.riposteT > 0 };
      return input;
    }
    if (this.dodgePhase !== 'none') {
      input.dodge = {
        phase: this.dodgePhase,
        t: this.dodgePhaseT,
        startup: D.startup,
        active: D.active + this.iframeBonus,
        recovery: D.recovery,
        r: this.dodgeLocal.r,
        f: this.dodgeLocal.f,
        style: this.dodgeStyle,
      };
    } else if (this.attackPhase !== 'none') {
      const ch = this.weaponClass.charge;
      const lastLevelTime = ch ? ch.levels[ch.levels.length - 1].time : 1;
      const releasing = this.releaseMode === 'charged';
      const power = this.swingRiposte || this.swingSkewer || this.swingSnare ? 1 : 0;
      input.attack = {
        phase: this.attackPhase,
        t: this.attackPhaseT,
        weapon: this.weaponClass.id,
        step: this.comboStep,
        windup: this.curStep.windup,
        active: this.curStep.active,
        recovery: this.curStep.recovery,
        charge: Math.min(1, this.chargeT / lastLevelTime),
        chargeLevel: this.attackPhase === 'charge' ? this.chargeLevel : releasing ? this.releaseLevel : -1,
        charged: releasing && this.attackPhase !== 'charge' && this.attackPhase !== 'approach',
        power,
      };
    }
    return input;
  }

  private syncMesh(dt = 0): void {
    this.group.position.set(this.pos.x, this.pos.y + CONFIG.player.capsuleHeight / 2, this.pos.z);

    // procedural body animation (see player-anim.ts)
    const r = this.preview ?? this.anim.update(dt, this.buildAnimInput());
    applyResolved(this.body, r);
    if (this.rig) placeWeapon(this.rig, r, this.body.quaternion, r.wa, r.wb);
    const setDraw = this.rig?.main.userData.setDraw as ((d: number, l: number, t: number) => void) | undefined;
    if (setDraw) {
      const ch = this.weaponClass.charge!;
      const full = ch.levels[ch.levels.length - 1].time;
      let draw = 0;
      let level = -1;
      if (this.attackPhase === 'charge') {
        draw = Math.max(0.05, Math.min(1, this.chargeT / full));
        level = this.chargeLevel;
      } else if (this.attackPhase === 'windup') {
        level = this.releaseMode === 'charged' ? this.releaseLevel : -1;
        draw = level >= 1 ? 1 : level === 0 ? 0.55 : 0.35;
      }
      setDraw(draw, level, performance.now() / 1000);
    }

    // emissive flash (hurt, charge heat, counter ready); resting look is the plain white capsule
    if (r.glow > 0.01) {
      this.bodyMat.emissive.setHex(r.glowHex);
      this.bodyMat.emissiveIntensity = 0.08 + r.glow * 0.85;
    } else {
      this.bodyMat.emissive.setHex(0xffffff);
      this.bodyMat.emissiveIntensity = 0.08;
    }

    // charge ring: grows and heats up with the charge level
    if (this.attackPhase === 'charge') {
      const lv = this.weaponClass.charge!.levels;
      const f = Math.min(1, this.chargeT / lv[lv.length - 1].time);
      this.chargeRing.scale.setScalar(0.5 + f * 0.9);
      this.chargeMat.opacity = 0.3 + 0.5 * f;
      this.chargeMat.color.setHex(this.chargeLevel >= 1 ? 0xff3a18 : this.chargeLevel === 0 ? 0xff9a20 : 0xffe08a);
    }

    // counter glow ring
    const target = this.counterGlow;
    this.counterMat.opacity = THREE.MathUtils.lerp(this.counterMat.opacity, target * 0.85, 0.15);
    if (this.counterMat.opacity > 0.02) {
      this.counterMat.color.setHSL(0.48, 0.9, 0.55 + 0.1 * Math.sin(performance.now() / 140));
    }
  }

  /** Dev panel: show an exact authored pose (null = back to live animation). */
  setPreview(r: Resolved | null): void {
    this.preview = r;
    if (r) this.syncMesh(0);
  }

  /** Victory pose once the enemy is down. */
  setVictory(on: boolean): void {
    if (on && !this.victory) this.victoryT = 0;
    this.victory = on;
  }

  /** Flinch away from a damage source at world (x, z). */
  hurt(fromX: number, fromZ: number): void {
    let dx = this.pos.x - fromX;
    let dz = this.pos.z - fromZ;
    const m = Math.hypot(dx, dz) || 1;
    dx /= m;
    dz /= m;
    const ry = this.group.rotation.y;
    const fx = Math.sin(ry);
    const fz = Math.cos(ry);
    this.anim.hurt(dx * -fz + dz * fx, dx * fx + dz * fz);
  }

  // ---------------- combat API ----------------

  setCounterGlow(on: boolean): void {
    this.counterGlow = on ? 1 : 0;
  }

  takeDamage(dmg: number): void {
    this.hp = Math.max(0, this.hp - dmg);
    if (this.hp <= 0) {
      this.dead = true;
      this.deadT = 0;
      this.dodgePhase = 'none';
      this.attackPhase = 'none';
      this.invulnerable = false;
    }
  }

  /** Taking a hit knocks you out of a held charge / approach dash / guard, and ends any Riposte window. */
  interrupt(): void {
    this.riposteT = 0;
    this.snareCount = 0;
    this.chainStacks = 0;
    this.comboT = 0;
    this.comboStep = 0;
    this.comboBroken = true;
    this.endGuard();
    if (this.attackPhase === 'charge' || this.attackPhase === 'approach') this.cancelAttack();
    this.pressed = false;
  }

  private get chargeSpeed(): number {
    return 1 + 0.12 * (this.skills.quick_charge ?? 0);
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
    this.comboStep = 0;
    this.comboT = 0;
    this.riposteT = 0;
    this.snareCount = 0;
    this.endGuard();
    this.clearSwingFlags();
    this.comboBroken = false;
    this.pressed = false;
    this.cancelAttack();
    this.invulnerable = false;
    this.counterGlow = 0;
    this.deadT = 0;
    this.victory = false;
    this.victoryT = 0;
    this.releaseLevel = -1;
    this.preview = null;
    this.anim.reset();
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
