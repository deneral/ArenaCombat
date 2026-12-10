/**
 * Enemy AI + entity.
 *
 * State machine: IDLE (observe) -> POSITION -> WINDUP -> ACTIVE -> RECOVERY -> IDLE
 *                any attack state -> STAGGERED / PARALYZED (interrupt) -> IDLE
 *
 * KEY RULE: the instant WINDUP starts (the red glow fires) the monster LOCKS ITS AIM on the
 * player's position at that moment — arc heading, dash direction, or ground target circle.
 * Nothing tracks afterwards, so every attack is a committed, dodgeable strike at "where you were".
 *
 * Attack choice is data driven (EnemyDef.attacks -> CONFIG.attacks) and context aware:
 * distance windows, no-repeat memory, punishing a player who is mid-swing or mid-recovery,
 * chained follow-ups, per-monster movement style and an enraged phase below 40% HP.
 */
import * as THREE from 'three';
import { CONFIG, type AttackId, type AttackConfig } from './config';
import type { Telegraphs } from './effects';
import type { AudioEngine } from './audio';
import { ENEMIES, type EnemyDef, type Ailments, type AilmentType } from './data';
import { buildRig, type Rig, type RigPose } from './creatures';
import { circleGap, localToWorld, type Circle } from './combat-math';

export type EnemyState = 'idle' | 'position' | 'windup' | 'active' | 'recovery' | 'staggered' | 'paralyzed' | 'dead';

export interface HitboxSample {
  type: 'arc' | 'line' | 'circle';
  attackId: AttackId;
  cx?: number;
  cz?: number;
  heading?: number;
  radius?: number;
  spanHalf?: number;
  ax?: number;
  az?: number;
  bx?: number;
  bz?: number;
}

/** What the AI is allowed to know about the player. */
export interface PlayerCtx {
  attacking: boolean; // mid-swing / charging
  vulnerable: boolean; // in recovery of a dodge or attack
}

export class Enemy {
  group = new THREE.Group();
  pos = new THREE.Vector3(0, 0, 5.5);
  heading = 0;
  radius = CONFIG.enemy.radius;

  hp = CONFIG.enemy.maxHp;
  maxHp = CONFIG.enemy.maxHp;
  dead = false;

  state: EnemyState = 'idle';
  stateT = 0;

  // current attack instance
  attackId: AttackId | null = null;
  attackDef: AttackConfig | null = null;
  attackT = 0;
  attackResolved = false;
  perfectDodged = false;
  /** Direction locked when the windup began. */
  aimDir = new THREE.Vector3(0, 0, -1);
  /** Player position locked when the windup began (target circles / dashes). */
  lockedTarget = new THREE.Vector3();
  private aimHeading = 0;
  private activeDur = 0.2;
  private dashDist = 0;
  private chainWindup: number | null = null;
  lungeTraveled = 0;
  hbA = new THREE.Vector3();
  hbB = new THREE.Vector3();
  /** True while underground (burrow): cannot be hit or collided with. */
  burrowed = false;
  private burrowP = 0;

  def: EnemyDef = ENEMIES[0];
  private rig: Rig;

  buildups: Ailments = { poison: 0, paralysis: 0, stagger: 0 };
  lastHitAt = -999;
  staggerT = 0;
  paralysisT = 0;
  /** Chain whip Snare: seconds of tangled legs left (no repositioning; windups already started continue). */
  tangleT = 0;
  poisonActive = false;
  poisonRemaining = 0;
  private poisonTick = 0;
  private poisonDmgMult = 1;

  get staggerValue(): number {
    return this.buildups.stagger;
  }
  threshold(t: AilmentType): number {
    return this.def.thresholds[t] * CONFIG.ailments.thresholdMult;
  }
  get enraged(): boolean {
    return !this.dead && this.hp / this.maxHp < 0.4;
  }

  // cadence
  nextAttackAllowedAt = 0;
  observeDur = 1.0;
  strafeSign = Math.random() < 0.5 ? 1 : -1;
  strafeTimer = 0;
  private lastAttacks: AttackId[] = [];
  private moveSpeedNow = 0;
  /** Walk cycle phase (radians), advanced by DISTANCE travelled so the feet never skate. */
  gaitPhase = 0;
  private walkVelX = 0;
  private walkVelZ = 0;
  private walkSpeed = 0; // smoothed actual speed in m/s (0 outside idle / position)
  private glow = 0;

  constructor(
    private scene: THREE.Scene,
    private telegraphs: Telegraphs,
    private audio: AudioEngine,
    private simNow: () => number
  ) {
    this.rig = buildRig(ENEMIES[0]);
    this.group.add(this.rig.root);
    scene.add(this.group);
  }

  /** Apply an enemy definition: stats + a fresh model (family rig + species overlay). Call before reset(). */
  configure(def: EnemyDef): void {
    this.def = def;
    this.maxHp = def.maxHp;
    this.radius = def.radius;
    this.group.remove(this.rig.root);
    this.rig.dispose();
    this.rig = buildRig(def);
    this.group.add(this.rig.root);
    this.lastAttacks = [];
  }

  private setState(s: EnemyState): void {
    this.state = s;
    this.stateT = 0;
  }

  // ================================================================ update

  update(dt: number, playerPos: THREE.Vector3, ctx: PlayerCtx = { attacking: false, vulnerable: false }): void {
    if (this.dead) {
      this.group.rotation.z = THREE.MathUtils.lerp(this.group.rotation.z, 1.35, Math.min(1, dt * 2.2));
      this.group.position.y = THREE.MathUtils.lerp(this.group.position.y, -0.15, Math.min(1, dt * 2));
      this.animate(dt, 0);
      return;
    }

    const now = this.simNow();
    this.stateT += dt;
    this.updatePoison(dt);
    if (this.dead) return;

    const ai = this.def.ai;
    const rage = this.enraged ? 1.18 : 1;
    let moving = 0;
    const tangled = this.tangleT > 0;
    if (tangled) this.tangleT -= dt;

    switch (this.state) {
      case 'idle': {
        // punish: a player swinging / recovering up close shortens the observation pause
        const close = this.distTo(playerPos) < 5.2;
        const skip = (ctx.attacking || ctx.vulnerable) && close && now >= this.nextAttackAllowedAt;
        if (this.stateT >= this.observeDur || skip) this.setState('position');
        // keep drifting in the preferred band instead of standing still
        moving = tangled ? 0 : this.movePositionally(dt, playerPos, 0.6, rage);
        this.turnToHeading(this.walkHeading(playerPos), dt, 5);
        break;
      }

      case 'position': {
        moving = tangled ? 0 : this.movePositionally(dt, playerPos, 1, rage);
        this.turnToHeading(this.walkHeading(playerPos), dt, CONFIG.enemy.turnLerp);
        if (now >= this.nextAttackAllowedAt) {
          const pick = this.chooseAttack(this.distTo(playerPos), ctx);
          if (pick) this.startAttack(pick, playerPos);
        }
        if (this.stateT > 6) this.setState('idle');
        break;
      }

      case 'windup': {
        const def = this.attackDef!;
        // AIM IS LOCKED: only turn toward the locked heading (never toward the live player)
        this.turnToHeading(this.aimHeading, dt, 14);
        this.attackT += dt;
        this.updateTelegraph(def);
        if (def.burrow) this.burrowP = Math.min(1, this.attackT / (this.effWindup(def) * 0.7));
        this.burrowed = !!def.burrow && this.burrowP > 0.85;
        if (this.attackT >= this.effWindup(def)) this.enterActive();
        break;
      }

      case 'active': {
        const def = this.attackDef!;
        this.attackT += dt;
        this.executeActive(dt, def);
        if (this.attackT >= this.activeDur) this.enterRecovery(playerPos);
        break;
      }

      case 'recovery': {
        this.attackT += dt;
        const def = this.attackDef!;
        if (def.burrow) this.burrowP = Math.max(0, this.burrowP - dt * 4);
        if (this.attackT >= def.recovery) {
          this.observeDur = THREE.MathUtils.lerp(ai.observeMin, ai.observeMax, Math.random()) / rage;
          this.nextAttackAllowedAt = now + ai.pause * 0.3;
          this.attackId = null;
          this.attackDef = null;
          this.burrowP = 0;
          this.burrowed = false;
          this.setState('idle');
        }
        break;
      }

      case 'staggered': {
        this.staggerT += dt;
        this.glow = 0;
        if (this.staggerT >= CONFIG.ailments.stagger.duration) {
          this.buildups.stagger = 0;
          this.observeDur = 0.4;
          this.setState('idle');
        }
        break;
      }

      case 'paralyzed': {
        this.paralysisT += dt;
        this.glow = 0;
        if (this.paralysisT >= CONFIG.ailments.paralysis.duration) {
          this.buildups.paralysis = 0;
          this.observeDur = 0.5;
          this.setState('idle');
        }
        break;
      }
    }

    this.clampToArena();
    const walking = this.state === 'idle' || this.state === 'position';
    if (!walking) { this.walkVelX = 0; this.walkVelZ = 0; }
    void moving;
    this.animate(dt, this.updateGait(dt, walking));
    this.syncMesh();
  }

  effWindup(def: AttackConfig): number {
    const base = this.chainWindup ?? def.windup;
    return base * CONFIG.tuning.windupMult * this.def.windupMult * (this.enraged ? 0.9 : 1);
  }

  /** Body circles in world space (empty while burrowed: nothing to bump into). */
  bodyCircles(): Circle[] {
    if (this.burrowed) return [];
    return this.def.body.map((b) => {
      const o = localToWorld(this.heading, b.x, b.z);
      return { x: this.pos.x + o.x, z: this.pos.z + o.z, r: b.r };
    });
  }

  /** Distance from a point to the nearest body surface (negative = inside) + push-out direction. */
  /** Height of the model, for arrows aimed in 3D. */
  top(): number {
    return new THREE.Box3().setFromObject(this.rig.root).max.y;
  }

  bodyGap(x: number, z: number): { gap: number; nx: number; nz: number } {
    const c = this.bodyCircles();
    if (!c.length) return { gap: Infinity, nx: 0, nz: 1 };
    return circleGap(x, z, c);
  }

  /** 0..1 progress of the current windup (drives the HUD telegraph bar). */
  get windupProgress(): number {
    return this.state === 'windup' && this.attackDef ? Math.min(1, this.attackT / this.effWindup(this.attackDef)) : 0;
  }

  private distTo(p: THREE.Vector3): number {
    return Math.hypot(p.x - this.pos.x, p.z - this.pos.z);
  }

  private faceToward(p: THREE.Vector3, dt: number, lerp: number): void {
    this.turnToHeading(Math.atan2(p.x - this.pos.x, p.z - this.pos.z), dt, lerp);
  }

  private turnToHeading(target: number, dt: number, lerp: number): void {
    const k = 1 - Math.exp(-lerp * dt);
    let d = target - this.heading;
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    this.heading += d * k;
  }

  // ================================================================ attack choice

  /**
   * Weighted choice among attacks whose distance window covers the player, with memory
   * (no spamming), punish bonuses for quick attacks and an enraged bias to the big ones.
   */
  private chooseAttack(d: number, ctx: PlayerCtx): AttackId | null {
    const entries: { id: AttackId; w: number }[] = [];
    for (const a of this.def.attacks) {
      const def = CONFIG.attacks[a.id as keyof typeof CONFIG.attacks] as AttackConfig | undefined;
      if (!def || def.selectable === false) continue;
      const reach = def.maxRange * this.def.rangeMult;
      if (d < def.minRange || d > reach) continue;
      let w = a.weight;
      if (this.lastAttacks[0] === a.id) w *= 0.3;
      if (this.lastAttacks[0] === a.id && this.lastAttacks[1] === a.id) w *= 0.1;
      const quick = def.windup < 1.0;
      if (quick && (ctx.vulnerable || ctx.attacking)) w *= 2.2; // punish
      if (!quick && ctx.vulnerable) w *= 1.3;
      if (this.enraged && !quick) w *= 1.25;
      entries.push({ id: a.id, w });
    }
    if (entries.length === 0) return null;
    const total = entries.reduce((s, e) => s + e.w, 0);
    let r = Math.random() * total;
    for (const e of entries) {
      r -= e.w;
      if (r <= 0) return e.id;
    }
    return entries[entries.length - 1].id;
  }

  private startAttack(id: AttackId, playerPos: THREE.Vector3, chainWindup: number | null = null): void {
    const base = CONFIG.attacks[id as keyof typeof CONFIG.attacks] as AttackConfig;
    this.attackId = id;
    this.attackDef = { ...base };
    this.attackDef.range *= base.hitbox === 'line' ? 1 : this.def.rangeMult;
    if (this.attackDef.lungeMaxDistance) this.attackDef.lungeMaxDistance *= this.def.rangeMult;
    this.chainWindup = chainWindup;
    this.attackT = 0;
    this.attackResolved = false;
    this.perfectDodged = false;
    this.lungeTraveled = 0;

    // ---------- LOCK: where the player is RIGHT NOW (when the red glow fires) ----------
    this.lockedTarget.set(playerPos.x, 0, playerPos.z);
    const dir = new THREE.Vector3(playerPos.x - this.pos.x, 0, playerPos.z - this.pos.z);
    if (dir.lengthSq() < 0.0001) dir.set(Math.sin(this.heading), 0, Math.cos(this.heading));
    dir.normalize();
    this.aimDir.copy(dir);
    this.aimHeading = Math.atan2(dir.x, dir.z);

    const def = this.attackDef;
    this.dashDist = 0;
    this.activeDur = def.active;
    if (def.hitbox === 'line') {
      const speed = (def.lungeSpeed ?? 10) * CONFIG.tuning.enemySpeedMult * this.def.speedMult;
      const maxD = def.lungeMaxDistance ?? 3.5;
      const toTarget = this.distTo(playerPos);
      const lead = this.radius + 0.35 + (def.tipOffset ?? 0); // body nose + weapon tip ahead of the centre
      // dash far enough that the tip sweeps past the locked player position (overshoot 1.2 m)
      this.dashDist = def.dashToTarget ? Math.min(maxD, Math.max(1.5, toTarget + 1.2 - lead)) : maxD;
      this.activeDur = this.dashDist / speed + 0.06;
    }

    this.setState('windup');
    this.audio.telegraphStart();

    // telegraph mirrors the real hitbox exactly
    const p = new THREE.Vector3(this.pos.x, 0, this.pos.z);
    if (def.telegraph === 'arc') {
      this.telegraphs.show('arc', { pos: p, rotY: this.aimHeading, radius: def.range, arcSpanDeg: def.arcSpanDeg ?? 170 });
    } else if (def.telegraph === 'line') {
      // exact swept area: from the monster's centre to the final tip position + hit radius
      const reach = this.radius + 0.35 + (def.tipOffset ?? 0) + this.dashDist + def.range;
      this.telegraphs.show('line', { pos: p, rotY: this.aimHeading, radius: def.range, length: reach, width: def.range * 2 });
    } else {
      const c = def.center === 'target' ? this.lockedTarget : p;
      this.telegraphs.show('circle', { pos: new THREE.Vector3(c.x, 0, c.z), rotY: 0, radius: def.range });
    }
  }

  private updateTelegraph(def: AttackConfig): void {
    const p = Math.min(this.attackT / this.effWindup(def), 1);
    this.glow = p;
    this.audio.telegraphProgress(p);
    this.telegraphs.progress(p);
  }

  private enterActive(): void {
    const def = this.attackDef!;
    this.setState('active');
    this.attackT = 0;
    this.audio.telegraphStop();
    this.telegraphs.flash();
    this.heading = this.aimHeading; // honest hitbox: exactly the locked heading
    this.burrowed = false;

    if (def.burrow) {
      // erupt on the locked spot
      this.pos.set(this.lockedTarget.x, 0, this.lockedTarget.z);
      this.clampToArena();
      this.burrowP = 0.5;
    }
    const nose = this.nosePoint(0);
    this.hbA.copy(nose);
    this.hbB.copy(nose);
    if (def.hitbox === 'line') this.audio.lunge();
    else if (def.hitbox === 'arc') this.audio.sweep();
    else this.audio.slam();
  }

  /** Tip of a line attack after `traveled` metres. */
  private nosePoint(traveled: number): THREE.Vector3 {
    const r = this.radius + 0.35 + (this.attackDef?.tipOffset ?? 0) + traveled;
    return new THREE.Vector3(this.pos.x + this.aimDir.x * r, 0, this.pos.z + this.aimDir.z * r);
  }

  private executeActive(dt: number, def: AttackConfig): void {
    if (def.hitbox !== 'line') return;
    const speed = (def.lungeSpeed ?? 10) * CONFIG.tuning.enemySpeedMult * this.def.speedMult;
    const step = Math.max(0, Math.min(speed * dt, this.dashDist - this.lungeTraveled));
    this.lungeTraveled += step;
    if (def.moveSelf !== false) this.pos.addScaledVector(this.aimDir, step);
    this.hbA.copy(this.hbB);
    // moving monsters carry the tip with them; stationary strikes (tail) extend it
    this.hbB.copy(this.nosePoint(def.moveSelf === false ? this.lungeTraveled : 0));
  }

  private enterRecovery(playerPos: THREE.Vector3): void {
    const def = this.attackDef!;
    this.telegraphs.clear();
    this.glow = 0;
    this.attackResolved = false;
    // chained follow-up: re-lock on the player's CURRENT position and wind up again, fast
    if (def.chain && Math.random() < def.chain.chance && !this.dead) {
      this.lastAttacks.unshift(this.attackId!);
      this.startAttack(def.chain.to, playerPos, def.chain.windup);
      return;
    }
    this.setState('recovery');
    this.attackT = 0;
    this.lastAttacks.unshift(this.attackId!);
    this.lastAttacks.length = Math.min(this.lastAttacks.length, 3);
    this.nextAttackAllowedAt = this.simNow() + def.recovery + this.def.ai.pause;
  }

  /** Hitbox for the CURRENT active frame (null unless active). */
  getHitbox(): HitboxSample | null {
    if (this.state !== 'active' || !this.attackDef || !this.attackId) return null;
    const def = this.attackDef;
    if (def.hitbox === 'arc') {
      return {
        type: 'arc', attackId: this.attackId, cx: this.pos.x, cz: this.pos.z,
        heading: this.heading, radius: def.range, spanHalf: ((def.arcSpanDeg ?? 170) * Math.PI) / 180 / 2,
      };
    }
    if (def.hitbox === 'line') {
      return { type: 'line', attackId: this.attackId, ax: this.hbA.x, az: this.hbA.z, bx: this.hbB.x, bz: this.hbB.z, radius: def.range };
    }
    const c = def.center === 'target' ? this.lockedTarget : this.pos;
    return { type: 'circle', attackId: this.attackId, cx: c.x, cz: c.z, radius: def.range };
  }

  /** Center of the current attack's ground effect (for VFX). */
  attackCenter(): THREE.Vector3 {
    return this.attackDef?.center === 'target' ? this.lockedTarget.clone() : this.pos.clone();
  }

  // ================================================================ movement

  /** Returns 0..1 movement fraction (drives the gait). */
  private movePositionally(dt: number, playerPos: THREE.Vector3, scale: number, rage: number): number {
    const ai = this.def.ai;
    const toP = new THREE.Vector3(playerPos.x - this.pos.x, 0, playerPos.z - this.pos.z);
    const d = toP.length();
    if (d < 0.001) return 0;
    toP.normalize();
    const side = new THREE.Vector3(toP.z, 0, -toP.x).multiplyScalar(this.strafeSign);

    let vx = 0;
    let vz = 0;
    if (ai.retreatRange > 0 && d < ai.retreatRange) {
      // kiters back away to open up their long-reach attacks
      vx -= toP.x * ai.moveSpeed * 1.1;
      vz -= toP.z * ai.moveSpeed * 1.1;
    } else if (d > ai.preferredMax) {
      vx += toP.x * ai.moveSpeed;
      vz += toP.z * ai.moveSpeed;
    } else if (d < ai.preferredMin) {
      vx -= toP.x * ai.moveSpeed * 0.6;
      vz -= toP.z * ai.moveSpeed * 0.6;
    }
    this.strafeTimer += dt;
    if (this.strafeTimer > 2.2) {
      this.strafeTimer = 0;
      if (Math.random() < 0.6) this.strafeSign *= -1;
    }
    vx += side.x * ai.strafeSpeed * ai.strafeBias;
    vz += side.z * ai.strafeSpeed * ai.strafeBias;

    const m = CONFIG.tuning.enemySpeedMult * this.def.speedMult * scale * rage;
    this.pos.x += vx * dt * m;
    this.pos.z += vz * dt * m;
    const sp = Math.hypot(vx, vz) * m;
    this.walkVelX = vx * m;
    this.walkVelZ = vz * m;
    this.moveSpeedNow = THREE.MathUtils.lerp(this.moveSpeedNow, Math.min(1, sp / Math.max(ai.moveSpeed, 0.1)), Math.min(1, dt * 8));
    return this.moveSpeedNow;
  }

  /**
   * Where the body points while repositioning. Approaching or backing off keeps the eyes on the player (walking
   * forward / backing up); circling turns the whole body into the direction of travel, up to ~45 degrees away
   * from the player, so it reads as walking instead of crab-sliding. Attacks re-aim quickly from here.
   */
  private walkHeading(playerPos: THREE.Vector3): number {
    const toPlayer = Math.atan2(playerPos.x - this.pos.x, playerPos.z - this.pos.z);
    const sp = Math.hypot(this.walkVelX, this.walkVelZ);
    if (sp < 0.4) return toPlayer;
    const travel = Math.atan2(this.walkVelX, this.walkVelZ);
    let d = travel - toPlayer;
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    // moving straight toward or away from the player: no body turn (back-pedal keeps facing them)
    const sideways = Math.sin(Math.abs(d)); // 0 toward / away, 1 pure strafe
    const turn = THREE.MathUtils.clamp(d > Math.PI / 2 ? d - Math.PI : d < -Math.PI / 2 ? d + Math.PI : d, -0.8, 0.8);
    return toPlayer + turn * Math.min(1, sideways * 1.4) * 0.9;
  }

  /** Smooth the real walking speed and advance the gait by distance travelled. */
  private updateGait(dt: number, walking: boolean): number {
    const target = walking ? Math.hypot(this.walkVelX, this.walkVelZ) : 0;
    this.walkSpeed = THREE.MathUtils.lerp(this.walkSpeed, target, Math.min(1, dt * 10));
    const g = this.def.gait;
    this.gaitPhase += (this.walkSpeed / g.stride) * Math.PI * 2 * dt;
    if (this.walkSpeed < 0.12) return 0;
    // legs reach full swing at `fullSpeed`, but any real movement shows a clear step
    return THREE.MathUtils.clamp(this.walkSpeed / g.fullSpeed, 0.4, 1);
  }

  private clampToArena(): void {
    const r = CONFIG.arena.radius - this.radius - 0.15;
    const d = Math.hypot(this.pos.x, this.pos.z);
    if (d > r) {
      this.pos.x = (this.pos.x / d) * r;
      this.pos.z = (this.pos.z / d) * r;
    }
  }

  // ================================================================ visuals

  private animate(dt: number, moving: number): void {
    const t = performance.now() / 1000;
    const def = this.attackDef;
    const wp = this.state === 'windup' && def ? Math.min(this.attackT / this.effWindup(def), 1) : 0;
    const ap = this.state === 'active' && def ? Math.min(this.attackT / Math.max(this.activeDur, 0.001), 1) : 0;
    const rp = this.state === 'recovery' && def ? Math.min(this.attackT / def.recovery, 1) : 0;

    let glow = this.state === 'windup' ? wp * 2.4 : this.state === 'active' ? 1.6 : 0;
    let color = 0xff2418;
    this.group.rotation.set(0, this.dead ? this.group.rotation.y : this.heading, this.dead ? this.group.rotation.z : 0);

    if (this.state === 'staggered') {
      this.group.rotation.z = Math.sin(t * 9) * 0.14;
      glow = 0.5 + 0.35 * Math.sin(t * 14);
      color = this.def.glow;
    } else if (this.state === 'paralyzed') {
      this.group.rotation.z = Math.sin(t * 38) * 0.04;
      glow = 0.7 + 0.5 * Math.sin(t * 30);
      color = 0xffe14a;
    }

    const pose: RigPose = {
      t, dt,
      state: this.state === 'dead' ? 'idle' : this.state,
      attackId: this.attackId,
      windupP: wp, activeP: ap, recoverP: rp,
      moving: this.state === 'idle' || this.state === 'position' ? moving : 0,
      gait: this.gaitPhase,
      burrowP: this.burrowP,
      glow: this.dead ? 0 : glow,
      glowColor: color,
    };
    this.rig.update(pose);
    // underground: invisible
    this.rig.root.visible = !this.burrowed;
  }

  private syncMesh(): void {
    this.group.position.x = this.pos.x;
    this.group.position.z = this.pos.z;
    if (!this.dead) this.group.position.y = 0;
  }

  // ================================================================ combat API

  applyAilments(a: Partial<Ailments>, poisonDmgMult = 1): AilmentType[] {
    const fired: AilmentType[] = [];
    if (this.dead || this.burrowed) return fired;
    this.lastHitAt = this.simNow();
    const locked = this.state === 'staggered' || this.state === 'paralyzed';
    for (const t of ['poison', 'paralysis', 'stagger'] as AilmentType[]) {
      const v = a[t] ?? 0;
      if (v <= 0) continue;
      if (locked && t !== 'poison') continue;
      this.buildups[t] += v;
      if (this.buildups[t] < this.threshold(t)) continue;
      this.buildups[t] = 0;
      if (t === 'poison') {
        this.poisonActive = true;
        this.poisonDmgMult = poisonDmgMult;
        this.poisonRemaining = CONFIG.ailments.poison.duration;
        this.poisonTick = 0;
        fired.push('poison');
      } else if (t === 'paralysis' && this.state !== 'staggered' && this.state !== 'paralyzed') {
        this.paralyze();
        fired.push('paralysis');
      } else if (t === 'stagger' && this.state !== 'staggered' && this.state !== 'paralyzed') {
        this.breakStagger();
        fired.push('stagger');
      }
    }
    return fired;
  }

  addStagger(v: number): boolean {
    return this.applyAilments({ stagger: v }).includes('stagger');
  }

  /** Chain whip Snare: the monster's legs tangle — it cannot circle or reposition for a moment. */
  tangle(sec: number): void {
    if (this.dead) return;
    this.tangleT = Math.max(this.tangleT, sec);
  }

  private breakStagger(): void {
    this.cancelAttack();
    this.setState('staggered');
    this.staggerT = 0;
    this.audio.telegraphStop();
    this.audio.staggerBreak();
  }

  private paralyze(): void {
    this.cancelAttack();
    this.setState('paralyzed');
    this.paralysisT = 0;
    this.audio.telegraphStop();
    this.audio.staggerBreak();
  }

  private updatePoison(dt: number): void {
    if (!this.poisonActive) return;
    const P = CONFIG.ailments.poison;
    this.poisonRemaining -= dt;
    this.poisonTick += dt;
    while (this.poisonTick >= P.tickEvery && !this.dead) {
      this.poisonTick -= P.tickEvery;
      this.takeDamage(P.tickDamage * this.poisonDmgMult);
    }
    if (this.poisonRemaining <= 0 || this.dead) {
      this.poisonActive = false;
      this.poisonRemaining = 0;
    }
  }

  takeDamage(dmg: number): void {
    this.hp = Math.max(0, this.hp - dmg);
    if (this.hp <= 0) {
      this.dead = true;
      this.poisonActive = false;
      this.burrowed = false;
      this.cancelAttack();
      this.setState('dead');
      this.group.rotation.set(0, this.heading, 0);
    }
  }

  private cancelAttack(): void {
    this.telegraphs.clear();
    this.audio.telegraphStop();
    this.glow = 0;
    this.attackId = null;
    this.attackDef = null;
    this.attackT = 0;
    this.chainWindup = null;
    this.burrowP = 0;
    this.burrowed = false;
  }

  decayAilments(dt: number): void {
    if (this.dead) return;
    if (this.simNow() - this.lastHitAt > CONFIG.ailments.decayDelay) {
      for (const t of ['poison', 'paralysis', 'stagger'] as AilmentType[]) {
        this.buildups[t] = Math.max(0, this.buildups[t] - CONFIG.ailments.decayRate * dt);
      }
    }
  }

  isVulnerable(): boolean {
    return this.state === 'staggered' || this.state === 'paralyzed' || this.state === 'recovery';
  }

  reset(x: number, z: number): void {
    this.hp = this.maxHp;
    this.dead = false;
    this.buildups = { poison: 0, paralysis: 0, stagger: 0 };
    this.poisonActive = false;
    this.poisonRemaining = 0;
    this.paralysisT = 0;
    this.staggerT = 0;
    this.tangleT = 0;
    this.lastAttacks = [];
    this.cancelAttack();
    this.setState('idle');
    this.observeDur = 1.2;
    this.nextAttackAllowedAt = this.simNow() + 1.2;
    this.moveSpeedNow = 0;
    this.pos.set(x, 0, z);
    this.heading = Math.PI;
    this.group.rotation.set(0, this.heading, 0);
    this.group.position.set(x, 0, z);
    this.rig.root.visible = true;
  }

  /** Debug/testing hook. */
  forceAttack(id: AttackId, playerPos: THREE.Vector3): void {
    if (this.state === 'staggered' || this.state === 'paralyzed' || this.dead) return;
    if (!(id in CONFIG.attacks)) return;
    this.startAttack(id, playerPos);
  }

  dispose(scene: THREE.Scene): void {
    scene.remove(this.group);
    this.rig.dispose();
  }
}
