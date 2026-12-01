/**
 * Enemy AI + entity. Visual: dark capsule with two arms and red glowing eyes —
 * clearly distinct from the pure-white player capsule.
 *
 * State machine (required set):
 *   IDLE (observation) -> POSITION -> WINDUP -> ACTIVE -> RECOVERY -> IDLE ...
 *   any attack state -> STAGGERED (interrupt) -> IDLE
 *
 * Attack behavior is driven by CONFIG.attacks definitions (windup/active/recovery
 * durations, damage, hitbox type, telegraph type, ranges) — the controller only
 * interprets the data, it does not hardcode individual attacks.
 */
import * as THREE from 'three';
import { CONFIG, type AttackId, type AttackConfig } from './config';
import type { Telegraphs } from './effects';
import type { AudioEngine } from './audio';
import { ENEMIES, type EnemyDef, type Ailments, type AilmentType } from './data';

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
  /** Lunge swept-segment endpoints for the CURRENT frame's hitbox (a -> b). */
  hbA = new THREE.Vector3();
  hbB = new THREE.Vector3();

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
  observeT = 0;
  observeDur = 1.0;
  strafeSign = Math.random() < 0.5 ? 1 : -1;
  strafeTimer = 0;

  // glow
  private glow = 0;

  // mesh parts
  private torsoMat: THREE.MeshStandardMaterial;
  private armPivotL = new THREE.Group();
  private armPivotR = new THREE.Group();
  private armMeshL: THREE.Mesh;
  private armMeshR: THREE.Mesh;
  private eyes: THREE.Mesh[] = [];

  constructor(
    scene: THREE.Scene,
    private telegraphs: Telegraphs,
    private audio: AudioEngine,
    private simNow: () => number
  ) {
    const E = CONFIG.enemy;

    // torso — dark capsule
    const torsoGeo = new THREE.CapsuleGeometry(E.radius, E.capsuleHeight - 2 * E.radius, 8, 16);
    this.torsoMat = new THREE.MeshStandardMaterial({
      color: 0x141519,
      roughness: 0.55,
      metalness: 0.2,
      emissive: new THREE.Color(0xff2418),
      emissiveIntensity: 0,
    });
    const torso = new THREE.Mesh(torsoGeo, this.torsoMat);
    torso.castShadow = true;
    torso.receiveShadow = true;
    this.group.add(torso);

    // arms on shoulder pivots
    const armGeo = new THREE.CapsuleGeometry(0.14, 0.95, 6, 12);
    const mkArm = () => {
      const m = new THREE.Mesh(armGeo, this.torsoMat);
      m.castShadow = true;
      return m;
    };
    this.armMeshL = mkArm();
    this.armMeshR = mkArm();
    for (const [pivot, mesh, sx] of [
      [this.armPivotL, this.armMeshL, -1],
      [this.armPivotR, this.armMeshR, 1],
    ] as const) {
      mesh.position.y = -0.45; // arm hangs from pivot
      pivot.add(mesh);
      pivot.position.set(sx * (E.radius + 0.05), E.capsuleHeight * 0.72, 0);
      this.group.add(pivot);
    }

    // glowing eyes — instantly readable facing direction
    const eyeGeo = new THREE.SphereGeometry(0.07, 8, 8);
    const eyeMat = new THREE.MeshBasicMaterial({ color: 0xff3020 });
    for (const sx of [-0.18, 0.18]) {
      const eye = new THREE.Mesh(eyeGeo, eyeMat);
      eye.position.set(sx, E.capsuleHeight * 0.82, E.radius * 0.86);
      this.group.add(eye);
      this.eyes.push(eye);
    }

    this.group.position.set(this.pos.x, E.capsuleHeight / 2, this.pos.z);
    scene.add(this.group);
  }

  /** Apply an enemy definition (stats, tint, size). Call before reset(). */
  configure(def: EnemyDef): void {
    this.def = def;
    this.maxHp = def.maxHp;
    this.torsoMat.color.setHex(def.color);
    this.torsoMat.emissive.setHex(def.glow);
    this.group.scale.setScalar(def.visualScale);
  }

  // ---------------- state machine ----------------

  private setState(s: EnemyState): void {
    this.state = s;
    this.stateT = 0;
  }

  update(dt: number, playerPos: THREE.Vector3): void {
    if (this.dead) {
      this.group.rotation.x = THREE.MathUtils.lerp(this.group.rotation.x, Math.PI / 2.4, Math.min(1, dt * 2.4));
      this.torsoMat.emissiveIntensity = Math.max(0, this.torsoMat.emissiveIntensity - dt * 1.5);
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
        const def = this.attackDef!;
        // aim tracking (lunge locks partway through)
        if (def.hitbox === 'line') {
          const lockT = (def.lockAimAt ?? 0.65) * this.effWindup(def);
          if (this.attackT < lockT) this.updateAim(playerPos);
        } else {
          this.faceToward(playerPos, dt, 3); // gentle tracking, frozen at execution
        }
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
          this.observeDur = THREE.MathUtils.lerp(CONFIG.enemy.observeMin, CONFIG.enemy.observeMax, Math.random());
          this.nextAttackAllowedAt = now + CONFIG.enemy.minPauseBetweenAttacks * 0.4;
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

  private updateAim(p: THREE.Vector3): void {
    const dir = new THREE.Vector3(p.x - this.pos.x, 0, p.z - this.pos.z);
    if (dir.lengthSq() > 0.01) dir.normalize();
    this.aimDir.lerp(dir, 0.2).normalize();
    this.heading = Math.atan2(this.aimDir.x, this.aimDir.z);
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

  private startAttack(id: AttackId, playerPos: THREE.Vector3): void {
    this.attackId = id;
    this.attackDef = { ...CONFIG.attacks[id] } as AttackConfig;
    // per-enemy reach (telegraph + hitbox both read the copied def)
    this.attackDef.range *= this.def.rangeMult;
    if (this.attackDef.lungeMaxDistance) this.attackDef.lungeMaxDistance *= this.def.rangeMult;
    this.attackT = 0;
    this.attackResolved = false;
    this.perfectDodged = false;
    this.lungeTraveled = 0;
    this.updateAim(playerPos);
    this.setState('windup');
    this.audio.telegraphStart();

    // telegraph indicator geometry mirrors the actual hitbox
    const def = this.attackDef;
    const p = new THREE.Vector3(this.pos.x, 0, this.pos.z);
    if (def.telegraph === 'arc') {
      this.telegraphs.show('arc', { pos: p, rotY: this.heading, radius: def.range, arcSpanDeg: def.arcSpanDeg ?? 170 });
    } else if (def.telegraph === 'line') {
      this.telegraphs.show('line', {
        pos: p,
        rotY: Math.atan2(this.aimDir.x, this.aimDir.z),
        radius: def.range,
        length: def.lungeMaxDistance ?? 3.5,
        width: def.range * 2 * 0.9,
      });
    } else {
      this.telegraphs.show('circle', { pos: p, rotY: 0, radius: def.range });
    }
  }

  private updateTelegraph(def: AttackConfig): void {
    const p = Math.min(this.attackT / this.effWindup(def), 1);
    this.glow = p;
    this.audio.telegraphProgress(p);
    this.telegraphs.progress(p);
    if (def.telegraph === 'line') {
      // keep tracking visually until aim lock (rotate in place, no rebuild)
      if (this.attackT < (def.lockAimAt ?? 0.65) * this.effWindup(def)) {
        const rotY = Math.atan2(this.aimDir.x, this.aimDir.z);
        this.telegraphs.setRotation(rotY, def.lungeMaxDistance ?? 3.5, def.range);
      }
    }
  }

  private enterActive(): void {
    const def = this.attackDef!;
    this.setState('active');
    this.attackT = 0;
    this.audio.telegraphStop();
    this.telegraphs.flash();
    // freeze heading at execution (honest hitbox)
    if (def.hitbox === 'arc') this.heading = Math.atan2(this.aimDir.x, this.aimDir.z);
    // seed the lunge sweep segment at the current nose position
    const noseX = this.pos.x + this.aimDir.x * (CONFIG.enemy.radius + 0.35);
    const noseZ = this.pos.z + this.aimDir.z * (CONFIG.enemy.radius + 0.35);
    this.hbA.set(noseX, 0, noseZ);
    this.hbB.copy(this.hbA);
    if (def.hitbox === 'line') this.audio.lunge();
    else if (def.hitbox === 'arc') this.audio.sweep();
    else this.audio.slam();
  }

  private executeActive(dt: number, def: AttackConfig): void {
    if (def.hitbox === 'line') {
      const speed = (def.lungeSpeed ?? 10) * CONFIG.tuning.enemySpeedMult * this.def.speedMult;
      const step = Math.min(speed * dt, (def.lungeMaxDistance ?? 3.5) - this.lungeTraveled);
      this.lungeTraveled += Math.max(0, step);
      this.pos.addScaledVector(this.aimDir, Math.max(0, step));
      // advance the swept segment: this frame's path goes hbA -> hbB
      this.hbA.copy(this.hbB);
      this.hbB.set(
        this.pos.x + this.aimDir.x * (CONFIG.enemy.radius + 0.35),
        0,
        this.pos.z + this.aimDir.z * (CONFIG.enemy.radius + 0.35)
      );
    }
    // arc & circle hitboxes are static; their geometry comes from the def
  }

  private enterRecovery(): void {
    const def = this.attackDef!;
    this.setState('recovery');
    this.attackT = 0;
    this.attackResolved = false;
    this.telegraphs.clear();
    this.glow = 0;
    this.nextAttackAllowedAt = this.simNow() + def.recovery + CONFIG.enemy.minPauseBetweenAttacks;
  }

  /** Hitbox sample for the CURRENT active frame (null unless active). Read-only. */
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
    // circle (slam) — centered where the enemy stands
    return { type: 'circle', attackId: this.attackId, cx: this.pos.x, cz: this.pos.z, radius: def.range };
  }

  // ---------------- positioning / movement ----------------

  private movePositionally(dt: number, playerPos: THREE.Vector3): void {
    const E = CONFIG.enemy;
    const toP = new THREE.Vector3(playerPos.x - this.pos.x, 0, playerPos.z - this.pos.z);
    const d = toP.length();
    if (d < 0.001) return;
    toP.normalize();
    const side = new THREE.Vector3(toP.z, 0, -toP.x).multiplyScalar(this.strafeSign);

    let vx = 0;
    let vz = 0;
    if (d > E.preferredMax) {
      vx += toP.x * E.moveSpeed;
      vz += toP.z * E.moveSpeed;
    } else if (d < E.preferredMin) {
      vx -= toP.x * E.moveSpeed * 0.7;
      vz -= toP.z * E.moveSpeed * 0.7;
    }
    // gentle strafe so the fight rotates around the arena
    this.strafeTimer += dt;
    if (this.strafeTimer > 2.6) {
      this.strafeTimer = 0;
      if (Math.random() < 0.6) this.strafeSign *= -1;
    }
    vx += side.x * E.strafeSpeed * 0.55;
    vz += side.z * E.strafeSpeed * 0.55;

    const m = CONFIG.tuning.enemySpeedMult * this.def.speedMult;
    this.pos.x += vx * dt * m;
    this.pos.z += vz * dt * m;
  }

  private clampToArena(): void {
    const r = CONFIG.arena.radius - CONFIG.enemy.radius - 0.15;
    const d = Math.hypot(this.pos.x, this.pos.z);
    if (d > r) {
      this.pos.x = (this.pos.x / d) * r;
      this.pos.z = (this.pos.z / d) * r;
    }
  }

  // ---------------- procedural animation ----------------

  private animate(dt: number): void {
    const t = performance.now() / 1000;
    let leanF = 0; // forward lean
    let armSwing = 0; // -1 (back) .. 1 (across)
    let armRaise = 0; // 0 down .. 1 up
    let crouch = 0;

    switch (this.state) {
      case 'idle':
        leanF = 0.02;
        armRaise = 0.15 + 0.05 * Math.sin(t * 2.2);
        break;
      case 'position':
        leanF = 0.12;
        armRaise = 0.2;
        break;
      case 'windup': {
        const def = this.attackDef!;
        const p = Math.min(this.attackT / this.effWindup(def), 1);
        leanF = -0.1 - 0.18 * p; // leans BACK while charging
        if (def.hitbox === 'arc') {
          armRaise = 0.5 + 0.5 * p;
          armSwing = -0.5;
        } else if (def.hitbox === 'line') {
          armRaise = 0.4 + 0.6 * p;
        } else {
          armRaise = 0.3 + 0.7 * p;
          crouch = -0.25 * p; // body RISES during slam windup
        }
        break;
      }
      case 'active': {
        const def = this.attackDef!;
        const p = Math.min(this.attackT / def.active, 1);
        if (def.hitbox === 'arc') {
          armSwing = -0.6 + 1.4 * p;
          armRaise = 1;
          leanF = 0.25;
        } else if (def.hitbox === 'line') {
          leanF = 0.55;
          armRaise = 0.95 - 0.5 * p;
        } else {
          armRaise = 1 - 1.15 * p;
          leanF = 0.3 * p;
          crouch = 0.3 * p;
        }
        break;
      }
      case 'recovery':
        leanF = 0.3 * Math.max(0, 1 - this.attackT / (this.attackDef?.recovery ?? 1));
        armRaise = 0.1;
        crouch = 0.12;
        break;
      case 'staggered':
        // wobble
        this.group.rotation.z = Math.sin(t * 9) * 0.16;
        this.group.rotation.x = 0.15;
        armRaise = 0.05;
        crouch = 0.3;
        this.torsoMat.emissive.setHex(this.def.glow);
        this.torsoMat.emissiveIntensity = 0.25 + 0.2 * Math.sin(t * 14);
        return;
      case 'paralyzed':
        // locked, twitching, yellow arcs
        this.group.rotation.z = Math.sin(t * 38) * 0.05;
        this.group.rotation.x = 0.08;
        armRaise = 0.35;
        this.torsoMat.emissive.setHex(0xffe14a);
        this.torsoMat.emissiveIntensity = 0.3 + 0.25 * Math.sin(t * 30);
        return;
      case 'dead':
        break;
    }
    if (this.torsoMat.emissive.getHex() !== this.def.glow) this.torsoMat.emissive.setHex(this.def.glow);

    const k = Math.min(1, dt * 10);
    this.group.rotation.z = THREE.MathUtils.lerp(this.group.rotation.z, 0, k);
    this.group.rotation.x = THREE.MathUtils.lerp(this.group.rotation.x, leanF, k);
    this.group.rotation.y = this.heading;

    const setArm = (pivot: THREE.Group, swing: number) => {
      pivot.rotation.z = THREE.MathUtils.lerp(pivot.rotation.z, -armRaise * 2.5 * 0.5 + swing * 0.25, k);
      pivot.rotation.x = THREE.MathUtils.lerp(pivot.rotation.x, swing * 1.5, k);
      pivot.rotation.y = THREE.MathUtils.lerp(pivot.rotation.y, swing * 1.2, k);
    };
    setArm(this.armPivotL, armSwing);
    setArm(this.armPivotR, -armSwing);

    // body height (crouch/slam drop)
    const targetY = CONFIG.enemy.capsuleHeight / 2 - crouch * 0.5;
    this.group.position.y = THREE.MathUtils.lerp(this.group.position.y, targetY, k);
    if (this.state === 'idle' || this.state === 'position') {
      this.group.position.y += Math.sin(t * 2.2) * 0.02;
    }

    // red glow — the core telegraph signal
    const targetGlow = this.state === 'windup' ? this.glow * 2.4 : this.state === 'active' ? 1.4 : 0;
    this.torsoMat.emissiveIntensity = THREE.MathUtils.lerp(this.torsoMat.emissiveIntensity, targetGlow, Math.min(1, dt * 8));
    for (const e of this.eyes) e.scale.setScalar(1 + (this.state === 'windup' ? this.glow * 0.9 : 0));
  }

  private syncMesh(): void {
    this.group.position.x = this.pos.x;
    this.group.position.z = this.pos.z;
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
      this.torsoMat.emissiveIntensity = 0.8;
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
    this.cancelAttack();
    this.setState('idle');
    this.observeDur = 1.2;
    this.observeT = 0;
    this.nextAttackAllowedAt = this.simNow() + 1.2;
    this.pos.set(x, 0, z);
    this.heading = Math.PI;
    this.group.rotation.set(0, this.heading, 0);
    this.torsoMat.emissiveIntensity = 0;
    this.syncMesh();
  }

  /** Debug/testing hooks. */
  forceAttack(id: AttackId, playerPos: THREE.Vector3): void {
    if (this.state === 'staggered' || this.state === 'paralyzed' || this.dead) return;
    this.startAttack(id, playerPos);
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
