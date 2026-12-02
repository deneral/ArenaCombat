/**
 * Enemy AI + entity.
 *
 * State machine:
 *   IDLE (observation) -> POSITION -> WINDUP -> ACTIVE -> RECOVERY -> IDLE ...
 *   any attack state -> STAGGERED (interrupt) -> IDLE
 *
 * TARGETING RULE (v2): when the windup starts — the moment the red glow and
 * the telegraph fire — the player's position is CAPTURED. Every attack aims
 * at that captured spot and NEVER tracks a moving player:
 *   sweep: arc faces the captured spot (heading locked at windup start)
 *   lunge: travels exactly to (a little past) the captured spot
 *   slam:  the enemy LEAPS onto the captured spot; the AoE lands there
 *
 * Visuals are delegated to the per-monster rigs in monsters.ts (Sentinel
 * construct, Berserker beast, Colossus golem). Attack behavior is driven by
 * CONFIG.attacks definitions; AI cadence by EnemyDef.ai.
 */
import * as THREE from 'three';
import { CONFIG, type AttackId, type AttackConfig } from './config';
import type { Telegraphs } from './effects';
import type { AudioEngine } from './audio';
import { ENEMIES, type EnemyDef, type Ailments, type AilmentType } from './data';
import { buildMonsterRig, type MonsterRig } from './monsters';

export type EnemyState = 'idle' | 'position' | 'windup' | 'active' | 'recovery' | 'staggered' | 'paralyzed' | 'dead';

export interface HitboxSample {
  type: 'arc' | 'line' | 'circle';
  attackId: AttackId;
  // arc
  cx?: number;
  cz?: number;
  heading?: number;
  radius?: number;
  spanHalf?: number;
  // line (swept segment)
  ax?: number;
  az?: number;
  bx?: number;
  bz?: number;
}

export class Enemy {
  group = new THREE.Group();
  pos = new THREE.Vector3(0, 0, 5.5);
  heading = 0; // facing yaw

  hp = CONFIG.enemy.maxHp;
  maxHp = CONFIG.enemy.maxHp;
  dead = false;

  state: EnemyState = 'idle';
  stateT = 0;

  // current attack instance
  attackId: AttackId | null = null;
  attackDef: AttackConfig | null = null;
  attackT = 0; // time inside current attack phase
  attackResolved = false; // hit or perfect-dodge already registered this attack
  perfectDodged = false;
  aimDir = new THREE.Vector3(0, 0, -1);
  lungeTraveled = 0;
  /** Total distance this lunge will travel (set at windup start from the captured spot). */
  lungeTravel = 3.6;
  /** Lunge swept-segment endpoints for the CURRENT frame's hitbox (a -> b). */
  hbA = new THREE.Vector3();
  hbB = new THREE.Vector3();

  /** Where the player STOOD when the windup (red glow) fired. All attacks aim here. */
  targetPos = new THREE.Vector3(0, 0, 0);
  /** Slam leap: start / landing point and landing flag. */
  private leapStart = new THREE.Vector3();
  leapTarget = new THREE.Vector3();
  private leapLanded = false;
  /** True on the single frame the slam lands (game uses it for impact FX). */
  landedThisFrame = false;

  // definition (stats / thresholds for the current opponent)
  def: EnemyDef = ENEMIES[0];

  // ailments — buildup lives on the enemy, values live on the weapon
  buildups: Ailments = { poison: 0, paralysis: 0, stagger: 0 };
  lastHitAt = -999;
  staggerT = 0;
  paralysisT = 0;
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

  // cadence / observation
  nextAttackAllowedAt = 0; // sim-time gate
  observeDur = 1.0;
  strafeSign = Math.random() < 0.5 ? 1 : -1;
  strafeTimer = 0;

  // telegraph glow 0..1
  private glow = 0;

  // rig (monsters.ts) + bookkeeping
  private rig: MonsterRig;
  private rigId = '';
  private scene: THREE.Scene;
  private prevPos = new THREE.Vector3();
  private move01 = 0;

  constructor(
    scene: THREE.Scene,
    private telegraphs: Telegraphs,
    private audio: AudioEngine,
    private simNow: () => number
  ) {
    this.scene = scene;
    this.rig = buildMonsterRig(ENEMIES[0], scene);
    this.group = this.rig.group;
    this.rigId = ENEMIES[0].id;
    this.group.position.set(this.pos.x, CONFIG.enemy.capsuleHeight / 2, this.pos.z);
  }

  /** Apply an enemy definition (stats, rig, size). Call before reset(). */
  configure(def: EnemyDef): void {
    this.def = def;
    if (def.id !== this.rigId) {
      this.rig.dispose(this.scene);
      this.rig = buildMonsterRig(def, this.scene);
      this.group = this.rig.group;
      this.rigId = def.id;
    }
    this.maxHp = def.maxHp;
    this.group.scale.setScalar(def.visualScale);
  }

  // ---------------- state machine ----------------

  private setState(s: EnemyState): void {
    this.state = s;
    this.stateT = 0;
  }

  update(dt: number, playerPos: THREE.Vector3): void {
    this.landedThisFrame = false;

    if (this.dead) {
      this.stateT += dt;
      this.group.rotation.x = THREE.MathUtils.lerp(this.group.rotation.x, Math.PI / 2.4, Math.min(1, dt * 2.4));
      this.rig.setGlow(Math.max(0, 0.8 - this.stateT * 1.2), this.def.glow);
      this.driveRig(dt, 'dead');
      return;
    }

    const now = this.simNow();
    this.stateT += dt;
    this.updatePoison(dt);
    if (this.dead) return;

    switch (this.state) {
      case 'idle': {
        this.faceToward(playerPos, dt, 4);
        // observation pause — never attacks continuously
        if (this.stateT >= this.observeDur) this.setState('position');
        break;
      }

      case 'position': {
        this.faceToward(playerPos, dt, CONFIG.enemy.turnLerp);
        this.movePositionally(dt, playerPos);
        // attack when cadence allows AND some attack is in range
        if (now >= this.nextAttackAllowedAt) {
          const d = this.distTo(playerPos);
          const pick = this.chooseAttack(d);
          if (pick) this.startAttack(pick, playerPos);
        }
        // safety: don't camp in position forever
        if (this.stateT > 6) this.setState('idle');
        break;
      }

      case 'windup': {
        // Aim is LOCKED at the captured spot from the moment the glow fired.
        const def = this.attackDef!;
        this.attackT += dt;
        this.updateTelegraph(def);
        if (this.attackT >= this.effWindup(def)) this.enterActive();
        break;
      }

      case 'active': {
        const def = this.attackDef!;
        this.attackT += dt;
        this.executeActive(dt, def);
        if (this.attackT >= def.active) this.enterRecovery();
        break;
      }

      case 'recovery': {
        this.attackT += dt;
        const def = this.attackDef!;
        // longer recovery for heavier attacks comes from the data itself
        if (this.attackT >= def.recovery) {
          this.observeDur = THREE.MathUtils.lerp(this.def.ai.observeMin, this.def.ai.observeMax, Math.random());
          this.nextAttackAllowedAt = now + this.def.ai.minPause * 0.4;
          this.attackId = null;
          this.attackDef = null;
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
    this.updateMoveSpeed(dt);
    this.animate(dt);
    this.syncMesh();
  }

  private effWindup(def: AttackConfig): number {
    return def.windup * CONFIG.tuning.windupMult * this.def.windupMult;
  }

  private distTo(p: THREE.Vector3): number {
    return Math.hypot(p.x - this.pos.x, p.z - this.pos.z);
  }

  private faceToward(p: THREE.Vector3, dt: number, lerp: number): void {
    const target = Math.atan2(p.x - this.pos.x, p.z - this.pos.z);
    const k = 1 - Math.exp(-lerp * dt);
    let d = target - this.heading;
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    this.heading += d * k;
  }

  /** Weighted choice among attacks whose [minRange,maxRange] covers current distance. */
  private chooseAttack(d: number): AttackId | null {
    const entries = (Object.keys(CONFIG.attacks) as AttackId[])
      .map((id) => ({ id, def: CONFIG.attacks[id] }))
      .filter((e) => d >= e.def.minRange && d <= e.def.maxRange);
    if (entries.length === 0) return null;
    const total = entries.reduce((s, e) => s + e.def.weight, 0);
    let r = Math.random() * total;
    for (const e of entries) {
      r -= e.def.weight;
      if (r <= 0) return e.id;
    }
    return entries[entries.length - 1].id;
  }

  /**
   * Windup starts -> the red glow fires -> CAPTURE the player position.
   * Everything (aim, lunge length, slam landing point, telegraph) is derived
   * from this captured spot. Nothing tracks a moving player.
   */
  private startAttack(id: AttackId, playerPos: THREE.Vector3): void {
    this.attackId = id;
    this.attackDef = { ...CONFIG.attacks[id] } as AttackConfig;
    const def = this.attackDef;
    // per-enemy reach (telegraph + hitbox both read the copied def)
    def.range *= this.def.rangeMult;
    if (def.lungeMaxDistance) def.lungeMaxDistance *= this.def.rangeMult;
    this.attackT = 0;
    this.attackResolved = false;
    this.perfectDodged = false;
    this.lungeTraveled = 0;
    this.leapLanded = false;
    this.landedThisFrame = false;

    // ---- capture: where the player is RIGHT NOW (the red-glow moment) ----
    this.targetPos.set(playerPos.x, 0, playerPos.z);

    // aim fully at the captured spot
    const to = new THREE.Vector3(this.targetPos.x - this.pos.x, 0, this.targetPos.z - this.pos.z);
    if (to.lengthSq() > 0.0001) this.aimDir.copy(to).normalize();
    this.heading = Math.atan2(this.aimDir.x, this.aimDir.z);

    if (def.hitbox === 'line') {
      // travel exactly to the captured spot (plus a small buffer so the nose
      // passes through where the player stood)
      const dist = this.distTo(this.targetPos);
      this.lungeTravel = Math.min(def.lungeMaxDistance ?? 3.6, dist + 1.1);
    } else if (def.hitbox === 'circle') {
      // leap target = the captured spot, clamped inside the arena
      this.leapTarget.copy(this.targetPos);
      const maxR = CONFIG.arena.radius - CONFIG.enemy.radius * this.def.visualScale - 0.25;
      const d = Math.hypot(this.leapTarget.x, this.leapTarget.z);
      if (d > maxR) this.leapTarget.multiplyScalar(maxR / d);
      this.leapStart.copy(this.pos);
    }

    this.setState('windup');
    this.audio.telegraphStart();

    // telegraph indicator geometry mirrors the ACTUAL hitbox
    const p = new THREE.Vector3(this.pos.x, 0, this.pos.z);
    if (def.telegraph === 'arc') {
      this.telegraphs.show('arc', { pos: p, rotY: this.heading, radius: def.range, arcSpanDeg: def.arcSpanDeg ?? 170 });
    } else if (def.telegraph === 'line') {
      this.telegraphs.show('line', {
        pos: p,
        rotY: this.heading,
        radius: def.range,
        length: this.lungeTravel,
        width: def.range * 2 * 0.9,
      });
    } else {
      // slam telegraph sits ON the captured player position
      this.telegraphs.show('circle', { pos: this.leapTarget.clone(), rotY: 0, radius: def.range });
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
    // seed the lunge sweep segment at the current nose position
    const noseX = this.pos.x + this.aimDir.x * (CONFIG.enemy.radius + 0.35);
    const noseZ = this.pos.z + this.aimDir.z * (CONFIG.enemy.radius + 0.35);
    this.hbA.set(noseX, 0, noseZ);
    this.hbB.copy(this.hbA);
    if (def.hitbox === 'line') this.audio.lunge();
    else if (def.hitbox === 'arc') this.audio.sweep();
    else this.audio.leap(); // slam impact sound fires on landing (game loop)
  }

  private executeActive(dt: number, def: AttackConfig): void {
    if (def.hitbox === 'line') {
      const speed = (def.lungeSpeed ?? 10) * CONFIG.tuning.enemySpeedMult * this.def.speedMult;
      const step = Math.min(speed * dt, this.lungeTravel - this.lungeTraveled);
      this.lungeTraveled += Math.max(0, step);
      this.pos.addScaledVector(this.aimDir, Math.max(0, step));
      // advance the swept segment: this frame's path goes hbA -> hbB
      this.hbA.copy(this.hbB);
      this.hbB.set(
        this.pos.x + this.aimDir.x * (CONFIG.enemy.radius + 0.35),
        0,
        this.pos.z + this.aimDir.z * (CONFIG.enemy.radius + 0.35)
      );
    } else if (def.hitbox === 'circle') {
      // LEAP onto the captured player position
      const leapDur = (def.leapFrac ?? 0.6) * def.active;
      const p1 = Math.min(1, this.attackT / leapDur);
      const eased = 1 - Math.pow(1 - p1, 1.9); // ease-out
      this.pos.x = this.leapStart.x + (this.leapTarget.x - this.leapStart.x) * eased;
      this.pos.z = this.leapStart.z + (this.leapTarget.z - this.leapStart.z) * eased;
      if (p1 >= 1 && !this.leapLanded) {
        this.leapLanded = true;
        this.landedThisFrame = true;
        this.pos.x = this.leapTarget.x;
        this.pos.z = this.leapTarget.z;
      }
    }
    // arc hitbox is static; geometry comes from the def
  }

  private enterRecovery(): void {
    const def = this.attackDef!;
    this.setState('recovery');
    this.attackT = 0;
    this.attackResolved = false;
    this.telegraphs.clear();
    this.glow = 0;
    this.nextAttackAllowedAt = this.simNow() + def.recovery + this.def.ai.minPause;
  }

  /** Leap height (m) for the slam hop; 0 when grounded. */
  get hopHeight(): number {
    if (this.state !== 'active' || !this.attackDef || this.attackDef.hitbox !== 'circle') return 0;
    const leapDur = (this.attackDef.leapFrac ?? 0.6) * this.attackDef.active;
    const p = Math.min(1, this.attackT / leapDur);
    return Math.sin(p * Math.PI) * 0.6;
  }

  /** Slam leap progress 0..1 (-1 when not leaping). */
  get leapP(): number {
    if (this.state !== 'active' || !this.attackDef || this.attackDef.hitbox !== 'circle') return -1;
    const leapDur = (this.attackDef.leapFrac ?? 0.6) * this.attackDef.active;
    return Math.min(1, this.attackT / leapDur);
  }

  /** Hitbox sample for the CURRENT active frame (null unless active & landed). Read-only. */
  getHitbox(): HitboxSample | null {
    if (this.state !== 'active' || !this.attackDef || !this.attackId) return null;
    const def = this.attackDef;
    if (def.hitbox === 'arc') {
      return {
        type: 'arc',
        attackId: this.attackId,
        cx: this.pos.x,
        cz: this.pos.z,
        heading: this.heading,
        radius: def.range,
        spanHalf: ((def.arcSpanDeg ?? 170) * Math.PI) / 180 / 2,
      };
    }
    if (def.hitbox === 'line') {
      return {
        type: 'line',
        attackId: this.attackId,
        ax: this.hbA.x,
        az: this.hbA.z,
        bx: this.hbB.x,
        bz: this.hbB.z,
        radius: def.range,
      };
    }
    // circle (slam) — centered on the CAPTURED player position; only live once landed
    if (!this.leapLanded) return null;
    return { type: 'circle', attackId: this.attackId, cx: this.leapTarget.x, cz: this.leapTarget.z, radius: def.range };
  }

  // ---------------- positioning / movement ----------------

  private movePositionally(dt: number, playerPos: THREE.Vector3): void {
    const E = CONFIG.enemy;
    const ai = this.def.ai;
    const toP = new THREE.Vector3(playerPos.x - this.pos.x, 0, playerPos.z - this.pos.z);
    const d = toP.length();
    if (d < 0.001) return;
    toP.normalize();
    const side = new THREE.Vector3(toP.z, 0, -toP.x).multiplyScalar(this.strafeSign);

    let vx = 0;
    let vz = 0;
    if (d > ai.preferredMax) {
      vx += toP.x * E.moveSpeed;
      vz += toP.z * E.moveSpeed;
    } else if (d < ai.preferredMin) {
      vx -= toP.x * E.moveSpeed * 0.7;
      vz -= toP.z * E.moveSpeed * 0.7;
    }
    // gentle strafe so the fight rotates around the arena
    this.strafeTimer += dt;
    if (this.strafeTimer > 2.6) {
      this.strafeTimer = 0;
      if (Math.random() < 0.6) this.strafeSign *= -1;
    }
    vx += side.x * E.strafeSpeed * 0.55 * ai.strafe * 1.8;
    vz += side.z * E.strafeSpeed * 0.55 * ai.strafe * 1.8;

    const m = CONFIG.tuning.enemySpeedMult * this.def.speedMult;
    this.pos.x += vx * dt * m;
    this.pos.z += vz * dt * m;
  }

  private clampToArena(): void {
    const r = CONFIG.arena.radius - CONFIG.enemy.radius * this.def.visualScale - 0.15;
    const d = Math.hypot(this.pos.x, this.pos.z);
    if (d > r) {
      this.pos.x = (this.pos.x / d) * r;
      this.pos.z = (this.pos.z / d) * r;
    }
  }

  private updateMoveSpeed(dt: number): void {
    if (dt <= 0) return;
    const speed = this.pos.distanceTo(this.prevPos) / dt;
    this.prevPos.copy(this.pos);
    this.move01 = THREE.MathUtils.clamp(speed / (CONFIG.enemy.moveSpeed * 1.4), 0, 1);
  }

  // ---------------- visual driving ----------------

  private animate(dt: number): void {
    // telegraph glow + ailment colors
    const t = performance.now() / 1000;
    let intensity = 0;
    let color = this.def.glow;
    if (this.state === 'windup') intensity = 0.15 + this.glow * 2.4;
    else if (this.state === 'active') intensity = 1.4;
    else if (this.state === 'staggered') {
      intensity = 0.3 + 0.2 * Math.sin(t * 14);
      color = 0xffce54;
    } else if (this.state === 'paralyzed') {
      intensity = 0.3 + 0.25 * Math.sin(t * 30);
      color = 0xffe14a;
    }
    this.rig.setGlow(intensity, color);
    this.driveRig(dt, this.state);
  }

  private driveRig(dt: number, state: EnemyState): void {
    this.rig.update(dt, {
      state,
      def: this.def,
      t: performance.now() / 1000,
      move01: this.move01,
      windupP: state === 'windup' ? Math.min(1, this.attackT / this.effWindup(this.attackDef!)) : -1,
      activeP: state === 'active' ? Math.min(1, this.attackT / (this.attackDef?.active ?? 1)) : -1,
      attackShape: this.attackDef ? this.attackDef.hitbox : null,
      leapP: this.leapP,
    });
  }

  private syncMesh(): void {
    this.group.position.x = this.pos.x;
    this.group.position.z = this.pos.z;
    this.group.position.y = this.hopHeight;
    this.group.rotation.y = this.heading;
    if (this.state !== 'dead') this.group.rotation.x = 0;
  }

  // ---------------- combat API ----------------

  /**
   * Adds ailment buildup. Returns the ailments that TRIGGERED this call.
   * Buildup is ignored while the enemy is staggered or paralyzed.
   */
  applyAilments(a: Partial<Ailments>, poisonDmgMult = 1): AilmentType[] {
    const fired: AilmentType[] = [];
    if (this.dead) return fired;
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

  /** Perfect-dodge helper. */
  addStagger(v: number): boolean {
    return this.applyAilments({ stagger: v }).includes('stagger');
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
      this.cancelAttack();
      this.rig.setGlow(0.8, this.def.glow);
      this.group.rotation.x = 0;
    }
  }

  private cancelAttack(): void {
    this.telegraphs.clear();
    this.audio.telegraphStop();
    this.glow = 0;
    this.attackId = null;
    this.attackDef = null;
    this.attackT = 0;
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
    this.attackId = null;
    this.attackDef = null;
    this.attackT = 0;
    this.glow = 0;
    this.leapLanded = false;
    this.landedThisFrame = false;
    this.cancelAttack();
    this.setState('idle');
    this.observeDur = 1.2;
    this.nextAttackAllowedAt = this.simNow() + 1.2;
    this.pos.set(x, 0, z);
    this.prevPos.copy(this.pos);
    this.move01 = 0;
    this.heading = Math.PI;
    this.group.rotation.set(0, this.heading, 0);
    this.group.position.set(x, 0, z);
    this.rig.setGlow(0.4, this.def.glow);
    this.syncMesh();
  }

  /** Debug/testing hooks. */
  forceAttack(id: AttackId, playerPos: THREE.Vector3): void {
    if (this.state === 'staggered' || this.state === 'paralyzed' || this.dead) return;
    this.startAttack(id, playerPos);
  }

  dispose(scene: THREE.Scene): void {
    this.rig.dispose(scene);
  }
}
