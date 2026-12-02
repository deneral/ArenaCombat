/**
 * THREE DISTINCT MONSTER RIGS — fully procedural, no assets.
 *
 *   Sentinel  — armored halberd construct: steel plates, glowing visor/core,
 *               two-handed halberd for sweeps, thrusts and overhead leaps.
 *   Berserker — hunched clawed beast: mane, horns, fangs, knuckle-running
 *               gait, tail; claw crosses, pounces and rearing mauls.
 *   Colossus  — stone golem: boulder shoulders, runic cracks, crystal growths,
 *               massive fists; wide swings, shoulder charges and leap slams.
 *
 * The Enemy class owns the state machine and drives `rig.update(dt, ctx)`.
 * Rigs own limb animation + the telegraph glow only; they never touch the
 * root group transform (position / yaw stay with Enemy).
 */
import * as THREE from 'three';
import { ENEMIES, type EnemyDef } from './data';
import type { EnemyState } from './enemy';

export interface MonsterCtx {
  state: EnemyState;
  def: EnemyDef;
  /** Wall-clock seconds (for idle sway). */
  t: number;
  /** 0..1 planar movement speed (drives the walk cycle). */
  move01: number;
  /** Windup progress 0..1, or -1 when not winding up. */
  windupP: number;
  /** Active (execution) progress 0..1, or -1 when not active. */
  activeP: number;
  /** Attack hitbox shape of the running attack (null when none). */
  attackShape: 'arc' | 'line' | 'circle' | null;
  /** Slam leap progress 0..1 (airborne -> landed), or -1 when not leaping. */
  leapP: number;
}

export interface MonsterRig {
  group: THREE.Group;
  /** Telegraph glow: emissive intensity ramp on visor/eyes/crystals (0..~2.5). */
  setGlow(intensity: number, colorHex?: number): void;
  update(dt: number, ctx: MonsterCtx): void;
  dispose(scene: THREE.Scene): void;
}

// ---------------------------------------------------------------- shared helpers

const lerpTo = (cur: number, target: number, rate: number, dt: number): number =>
  cur + (target - cur) * (1 - Math.exp(-rate * dt));

function mkMesh(geo: THREE.BufferGeometry, mat: THREE.Material, cast = true): THREE.Mesh {
  const m = new THREE.Mesh(geo, mat);
  m.castShadow = cast;
  m.receiveShadow = true;
  return m;
}

/** Two-segment limb: root pivot -> upper mesh -> mid pivot -> lower mesh -> end. */
interface Limb {
  root: THREE.Group;
  mid: THREE.Group;
  end: THREE.Group;
}

function buildLimb(
  parent: THREE.Object3D,
  x: number, y: number, z: number,
  upperGeo: THREE.BufferGeometry, lowerGeo: THREE.BufferGeometry,
  jointGeo: THREE.BufferGeometry,
  mat: THREE.Material,
  upperLen: number, lowerLen: number,
  endOffset = 0
): Limb {
  const root = new THREE.Group();
  root.position.set(x, y, z);
  parent.add(root);

  const upper = mkMesh(upperGeo, mat);
  upper.position.y = -upperLen / 2;
  root.add(upper);

  const joint = mkMesh(jointGeo, mat);
  joint.position.y = -upperLen;
  root.add(joint);

  const mid = new THREE.Group();
  mid.position.y = -upperLen;
  root.add(mid);

  const lower = mkMesh(lowerGeo, mat);
  lower.position.y = -lowerLen / 2;
  mid.add(lower);

  const end = new THREE.Group();
  end.position.y = -lowerLen + endOffset;
  mid.add(end);

  return { root, mid, end };
}

function glowMaterial(def: EnemyDef): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color: 0x0a0a0c,
    emissive: new THREE.Color(def.glow),
    emissiveIntensity: 0.4,
    roughness: 0.4,
    metalness: 0.1,
  });
}

abstract class BaseRig implements MonsterRig {
  group = new THREE.Group();
  protected walkPhase = 0;
  protected glowMats: THREE.MeshStandardMaterial[] = [];
  protected disposables: (THREE.BufferGeometry | THREE.Material)[] = [];
  private glowHex = -1;

  protected track<T extends THREE.BufferGeometry | THREE.Material>(x: T): T {
    this.disposables.push(x);
    return x;
  }

  setGlow(intensity: number, colorHex?: number): void {
    if (colorHex !== undefined) this.glowHex = colorHex;
    if (this.glowHex === -1) return;
    for (const m of this.glowMats) {
      m.emissive.setHex(this.glowHex);
      m.emissiveIntensity = intensity;
    }
  }

  protected advanceWalk(dt: number, move01: number): void {
    if (move01 > 0.04) this.walkPhase += dt * (1.6 + 9 * move01);
  }

  abstract update(dt: number, ctx: MonsterCtx): void;

  dispose(scene: THREE.Scene): void {
    scene.remove(this.group);
    for (const d of this.disposables) d.dispose();
  }
}

// ================================================================
//  THE SENTINEL — armored halberd construct
// ================================================================

class SentinelRig extends BaseRig {
  private torso = new THREE.Group();
  private head = new THREE.Group();
  private armL!: Limb;
  private armR!: Limb;
  private legL!: Limb;
  private legR!: Limb;
  private halberd = new THREE.Group();

  constructor(def: EnemyDef) {
    super();
    const steel = this.track(new THREE.MeshStandardMaterial({ color: def.color, metalness: 0.85, roughness: 0.38 }));
    const dark = this.track(new THREE.MeshStandardMaterial({ color: 0x1c2027, metalness: 0.7, roughness: 0.5 }));
    const trim = this.track(new THREE.MeshStandardMaterial({ color: 0x323848, metalness: 0.9, roughness: 0.3 }));
    const glow = this.track(glowMaterial(def));
    this.glowMats.push(glow);

    this.torso.position.y = 1.12;
    this.group.add(this.torso);

    // chest + waist
    const chest = mkMesh(this.track(new THREE.BoxGeometry(0.6, 0.52, 0.38)), steel);
    chest.position.y = 0.18;
    const waist = mkMesh(this.track(new THREE.BoxGeometry(0.42, 0.26, 0.3)), dark);
    waist.position.y = -0.18;
    this.torso.add(chest, waist);

    // glowing trim strips + core gem (the "red glow" ramp lives here)
    for (const [y, w] of [[0.3, 0.46], [0.12, 0.4]] as const) {
      const strip = mkMesh(this.track(new THREE.BoxGeometry(w, 0.035, 0.02)), glow, false);
      strip.position.set(0, y, 0.2);
      this.torso.add(strip);
    }
    const core = mkMesh(this.track(new THREE.OctahedronGeometry(0.09)), glow);
    core.position.set(0, 0.44, 0.21);
    this.torso.add(core);

    // pauldrons
    for (const sx of [-1, 1]) {
      const p = mkMesh(this.track(new THREE.SphereGeometry(0.2, 14, 10)), trim);
      p.scale.set(1.25, 0.75, 1);
      p.position.set(sx * 0.38, 0.38, 0);
      this.torso.add(p);
    }

    // head: helmet, visor slit, crest
    this.head.position.set(0, 0.62, 0.02);
    const helmet = mkMesh(this.track(new THREE.BoxGeometry(0.3, 0.3, 0.32)), steel);
    const visor = mkMesh(this.track(new THREE.BoxGeometry(0.24, 0.05, 0.03)), glow, false);
    visor.position.set(0, 0.02, 0.17);
    const crest = mkMesh(this.track(new THREE.BoxGeometry(0.05, 0.14, 0.24)), dark);
    crest.position.set(0, 0.2, 0);
    this.head.add(helmet, visor, crest);
    this.torso.add(this.head);

    // arms (right hand carries the halberd)
    const armGeoU = this.track(new THREE.CapsuleGeometry(0.07, 0.3, 5, 10));
    const armGeoL = this.track(new THREE.CapsuleGeometry(0.065, 0.28, 5, 10));
    const jointGeo = this.track(new THREE.SphereGeometry(0.075, 8, 8));
    this.armL = buildLimb(this.torso, -0.34, 0.3, 0, armGeoU, armGeoL, jointGeo, steel, 0.36, 0.38);
    this.armR = buildLimb(this.torso, 0.34, 0.3, 0, armGeoU, armGeoL, jointGeo, steel, 0.36, 0.38);
    for (const arm of [this.armL, this.armR]) {
      const fist = mkMesh(this.track(new THREE.BoxGeometry(0.15, 0.17, 0.17)), trim);
      arm.end.add(fist);
    }

    // halberd: shaft + axe head + spear tip, gripped in the right fist
    {
      const shaft = mkMesh(this.track(new THREE.CylinderGeometry(0.022, 0.022, 2.15, 8)), dark);
      shaft.rotation.x = Math.PI / 2;
      const axeHead = mkMesh(this.track(new THREE.BoxGeometry(0.05, 0.24, 0.2)), trim);
      axeHead.position.set(0, 0.1, 0.55);
      const axeEdge = mkMesh(this.track(new THREE.ConeGeometry(0.13, 0.22, 3)), steel);
      axeEdge.rotation.z = Math.PI;
      axeEdge.rotation.y = Math.PI / 2;
      axeEdge.position.set(0, 0.1, 0.44);
      const spear = mkMesh(this.track(new THREE.ConeGeometry(0.045, 0.26, 6)), steel);
      spear.rotation.x = Math.PI / 2;
      spear.position.set(0, 0, 1.15);
      const butt = mkMesh(this.track(new THREE.ConeGeometry(0.035, 0.14, 6)), trim);
      butt.rotation.x = -Math.PI / 2;
      butt.position.set(0, 0, -1.0);
      this.halberd.add(shaft, axeHead, axeEdge, spear, butt);
      this.halberd.position.set(0, 0.1, 0.35);
      this.armR.end.add(this.halberd);
    }

    // legs
    const legGeoU = this.track(new THREE.CapsuleGeometry(0.08, 0.26, 5, 10));
    const legGeoL = this.track(new THREE.CapsuleGeometry(0.065, 0.24, 5, 10));
    const kneeGeo = this.track(new THREE.SphereGeometry(0.08, 8, 8));
    this.legL = buildLimb(this.group, -0.15, 0.72, 0, legGeoU, legGeoL, kneeGeo, steel, 0.34, 0.3);
    this.legR = buildLimb(this.group, 0.15, 0.72, 0, legGeoU, legGeoL, kneeGeo, steel, 0.34, 0.3);
    for (const leg of [this.legL, this.legR]) {
      const foot = mkMesh(this.track(new THREE.BoxGeometry(0.16, 0.1, 0.28)), dark);
      foot.position.set(0, 0.05, 0.07);
      leg.end.add(foot);
    }
  }

  update(dt: number, ctx: MonsterCtx): void {
    this.advanceWalk(dt, ctx.move01);
    const t = ctx.t;
    const p = ctx.windupP >= 0 ? ctx.windupP : 0;
    const a = ctx.activeP >= 0 ? ctx.activeP : 0;
    const swing = Math.sin(this.walkPhase);
    const kSlow = Math.min(1, dt * 7);
    const kFast = Math.min(1, dt * 26); // attack execution is snappy

    // defaults (idle / walk)
    let torsoY = 1.12 + Math.sin(t * 1.7) * 0.012;
    let torsoRotX = 0.02;
    let torsoRotY = 0;
    let headRotY = Math.sin(t * 0.7) * 0.06;
    let armLX = 0.1 - swing * 0.28 * ctx.move01;
    let armRX = 0.1 + swing * 0.28 * ctx.move01;
    let armRY = 0;
    let armLZ = -0.06;
    let armRZ = 0.06;
    let legSwing = swing * 0.55 * ctx.move01;
    let legCrouch = 0;

    if (ctx.state === 'windup') {
      if (ctx.attackShape === 'arc') {          // coil the halberd to the right
        torsoRotY = -0.5 * p; torsoRotX = -0.08 * p;
        armRX = -0.5 * p; armRY = -1.35 * p; armRZ = -0.3 * p;
        armLX = 0.25 * p;
      } else if (ctx.attackShape === 'line') {  // cock the halberd back
        torsoRotY = -0.18 * p; torsoRotX = -0.12 * p;
        armRX = -1.15 * p; armRY = -0.25 * p;
        armLX = 0.35 * p;
      } else {                                   // raise the halberd overhead
        armRX = -2.45 * p; armLX = -2.0 * p;
        torsoY += 0.08 * p; torsoRotX = -0.14 * p;
        headRotY = 0;
      }
    } else if (ctx.state === 'active') {
      if (ctx.attackShape === 'arc') {           // big horizontal sweep
        torsoRotY = lerpTo(-0.5, 0.6, 22, a);
        armRY = lerpTo(-1.35, 1.75, 24, a);
        armRX = lerpTo(-0.5, -0.15, 22, a);
        torsoRotX = 0.14;
      } else if (ctx.attackShape === 'line') {   // thrust
        armRX = lerpTo(-1.15, 0.55, 26, a);
        armRY = lerpTo(-0.25, 0, 26, a);
        torsoRotX = lerpTo(-0.12, 0.3, 22, a);
        torsoRotY = lerpTo(-0.18, 0.12, 22, a);
      } else {                                    // crash down from the leap
        const land = Math.min(a / 0.55, 1); // impact by 55%
        armRX = lerpTo(-2.45, 0.5, 24, land);
        armLX = lerpTo(-2.0, 0.4, 24, land);
        torsoY -= 0.16 * land;
        torsoRotX = 0.22 * land;
        legCrouch = 0.5 * land;
      }
    } else if (ctx.state === 'recovery') {
      torsoRotX = 0.1; torsoY -= 0.02; armRX = 0.3; armLX = 0.2;
    } else if (ctx.state === 'staggered') {
      this.torsoRotZ = Math.sin(t * 9) * 0.15;
      armLX = 0.15; armRX = 0.15; torsoY -= 0.04;
    } else if (ctx.state === 'paralyzed') {
      armLX = -0.25; armRX = -0.25; // locked mid-frame, twitch handled by enemy glow
    } else if (ctx.state === 'dead') {
      armLX = 0.4; armRX = 0.4; torsoY -= 0.05;
    }

    if (ctx.leapP >= 0 && ctx.leapP < 1) {      // airborne: tuck the legs
      legCrouch = -0.65;
      armLZ = -0.35; armRZ = 0.35;
    }

    // apply
    this.torso.position.y = lerpTo(this.torso.position.y, torsoY, ctx.state === 'active' ? 18 : 8, dt);
    this.torso.rotation.x = lerpTo(this.torso.rotation.x, torsoRotX, ctx.state === 'active' ? kFast : kSlow, dt);
    this.torso.rotation.y = lerpTo(this.torso.rotation.y, torsoRotY, ctx.state === 'active' ? kFast : kSlow, dt);
    this.head.rotation.y = lerpTo(this.head.rotation.y, headRotY, kSlow, dt);
    this.armL.root.rotation.set(lerpTo(this.armL.root.rotation.x, armLX, ctx.state === 'active' ? kFast : kSlow, dt), 0, lerpTo(this.armL.root.rotation.z, armLZ, kSlow, dt));
    this.armR.root.rotation.set(lerpTo(this.armR.root.rotation.x, armRX, ctx.state === 'active' ? kFast : kSlow, dt), lerpTo(this.armR.root.rotation.y, armRY, ctx.state === 'active' ? kFast : kSlow, dt), lerpTo(this.armR.root.rotation.z, armRZ, kSlow, dt));
    this.armL.mid.rotation.x = lerpTo(this.armL.mid.rotation.x, -0.25 + (ctx.state === 'active' && ctx.attackShape === 'line' ? 0.2 : 0), kSlow, dt);
    this.armR.mid.rotation.x = lerpTo(this.armR.mid.rotation.x, ctx.state === 'windup' && ctx.attackShape === 'line' ? 0.5 * p : -0.25, ctx.state === 'active' ? kFast : kSlow, dt);
    this.legL.root.rotation.x = lerpTo(this.legL.root.rotation.x, legSwing + legCrouch, kSlow, dt);
    this.legR.root.rotation.x = lerpTo(this.legR.root.rotation.x, -legSwing + legCrouch, kSlow, dt);
    this.legL.mid.rotation.x = lerpTo(this.legL.mid.rotation.x, Math.max(0, legSwing) * 0.6 + legCrouch * 0.5, kSlow, dt);
    this.legR.mid.rotation.x = lerpTo(this.legR.mid.rotation.x, Math.max(0, -legSwing) * 0.6 + legCrouch * 0.5, kSlow, dt);
  }

  private torsoRotZ = 0;
}

// ================================================================
//  THE BERSERKER — hunched clawed beast
// ================================================================

class BerserkerRig extends BaseRig {
  private torso = new THREE.Group();
  private head = new THREE.Group();
  private jaw = new THREE.Group();
  private armL!: Limb;
  private armR!: Limb;
  private legL!: Limb;
  private legR!: Limb;
  private tail: THREE.Group[] = [];
  private torsoRotZ = 0;

  constructor(def: EnemyDef) {
    super();
    const flesh = this.track(new THREE.MeshStandardMaterial({ color: def.color, roughness: 0.92, metalness: 0.02 }));
    const fur = this.track(new THREE.MeshStandardMaterial({ color: 0x2e150f, roughness: 0.98, metalness: 0 }));
    const bone = this.track(new THREE.MeshStandardMaterial({ color: 0xd8cfb8, roughness: 0.6, metalness: 0.05 }));
    const glow = this.track(glowMaterial(def));
    this.glowMats.push(glow);

    this.torso.position.y = 1.02;
    this.torso.rotation.x = 0.5; // hunch
    this.group.add(this.torso);

    const body = mkMesh(this.track(new THREE.CapsuleGeometry(0.31, 0.58, 7, 12)), flesh);
    this.torso.add(body);

    // mane ring around the shoulders
    for (let i = 0; i < 7; i++) {
      const ang = Math.PI * (0.08 + 0.84 * (i / 6)); // across the top/back
      const spike = mkMesh(this.track(new THREE.ConeGeometry(0.085, 0.3, 5)), fur);
      const r = 0.3;
      spike.position.set(Math.cos(ang) * r * 0.95, 0.34 + Math.sin(ang) * r * 0.62, -0.12 - Math.sin(ang) * r * 0.24);
      spike.rotation.x = -0.7 - Math.sin(ang) * 0.4;
      this.torso.add(spike);
    }
    // spine spikes
    for (let i = 0; i < 4; i++) {
      const spike = mkMesh(this.track(new THREE.ConeGeometry(0.05, 0.22, 5)), bone);
      spike.position.set(0, 0.3 - i * 0.06, -0.22 - i * 0.13);
      spike.rotation.x = -1.0;
      this.torso.add(spike);
    }

    // head: skull, snout, jaw with fangs, horns, glowing eyes
    this.head.position.set(0, 0.4, 0.32);
    this.torso.add(this.head);
    const skull = mkMesh(this.track(new THREE.SphereGeometry(0.17, 12, 10)), flesh);
    skull.scale.set(0.92, 0.85, 1.12);
    const snout = mkMesh(this.track(new THREE.BoxGeometry(0.13, 0.11, 0.17)), flesh);
    snout.position.set(0, -0.02, 0.2);
    this.head.add(skull, snout);
    // fangs from the upper jaw
    for (const sx of [-1, 1]) {
      const fang = mkMesh(this.track(new THREE.ConeGeometry(0.018, 0.075, 5)), bone);
      fang.position.set(sx * 0.05, -0.07, 0.24);
      fang.rotation.x = Math.PI;
      this.head.add(fang);
    }
    // lower jaw group (animates a roar on windup)
    this.jaw.position.set(0, -0.09, 0.08);
    const jawMesh = mkMesh(this.track(new THREE.BoxGeometry(0.11, 0.05, 0.15)), fur);
    jawMesh.position.z = 0.09;
    this.jaw.add(jawMesh);
    for (let i = 0; i < 3; i++) {
      const tooth = mkMesh(this.track(new THREE.ConeGeometry(0.012, 0.045, 4)), bone);
      tooth.position.set((i - 1) * 0.035, 0.04, 0.13);
      this.jaw.add(tooth);
    }
    this.head.add(this.jaw);
    // eyes + horns
    for (const sx of [-1, 1]) {
      const eye = mkMesh(this.track(new THREE.SphereGeometry(0.032, 8, 8)), glow, false);
      eye.position.set(sx * 0.07, 0.06, 0.14);
      this.head.add(eye);
      const horn = mkMesh(this.track(new THREE.ConeGeometry(0.05, 0.36, 6)), bone);
      horn.position.set(sx * 0.1, 0.14, -0.06);
      horn.rotation.set(-2.1, 0, sx * 0.45);
      this.head.add(horn);
    }

    // long clawed arms
    const armGeoU = this.track(new THREE.CapsuleGeometry(0.105, 0.34, 5, 10));
    const armGeoL = this.track(new THREE.CapsuleGeometry(0.085, 0.36, 5, 10));
    const elbowGeo = this.track(new THREE.SphereGeometry(0.11, 8, 8));
    this.armL = buildLimb(this.torso, -0.32, 0.26, 0.06, armGeoU, armGeoL, elbowGeo, flesh, 0.44, 0.5);
    this.armR = buildLimb(this.torso, 0.32, 0.26, 0.06, armGeoU, armGeoL, elbowGeo, flesh, 0.44, 0.5);
    for (const arm of [this.armL, this.armR]) {
      for (let i = 0; i < 3; i++) {
        const claw = mkMesh(this.track(new THREE.ConeGeometry(0.02, 0.16, 5)), bone);
        claw.position.set((i - 1) * 0.055, 0.02, 0.05);
        claw.rotation.x = 2.45;
        arm.end.add(claw);
      }
    }

    // digitigrade legs
    const legGeoU = this.track(new THREE.CapsuleGeometry(0.1, 0.3, 5, 10));
    const legGeoL = this.track(new THREE.CapsuleGeometry(0.075, 0.3, 5, 10));
    const kneeGeo = this.track(new THREE.SphereGeometry(0.1, 8, 8));
    this.legL = buildLimb(this.group, -0.17, 0.8, -0.04, legGeoU, legGeoL, kneeGeo, flesh, 0.36, 0.34);
    this.legR = buildLimb(this.group, 0.17, 0.8, -0.04, legGeoU, legGeoL, kneeGeo, flesh, 0.36, 0.34);
    for (const leg of [this.legL, this.legR]) {
      const paw = mkMesh(this.track(new THREE.BoxGeometry(0.14, 0.09, 0.24)), fur);
      paw.position.set(0, 0.04, 0.06);
      leg.end.add(paw);
      leg.root.rotation.x = -0.45; // thigh forward
      leg.mid.rotation.x = 0.95;   // shin back — bent beast legs
    }

    // tail (3 segments, sways)
    let parent: THREE.Object3D = this.torso;
    for (let i = 0; i < 3; i++) {
      const seg = new THREE.Group();
      seg.position.set(0, i === 0 ? 0.0 : 0, i === 0 ? -0.4 : -0.22);
      const mesh = mkMesh(this.track(new THREE.ConeGeometry(0.07 - i * 0.018, 0.26, 6)), flesh);
      mesh.rotation.x = Math.PI / 2 + 0.15;
      mesh.position.z = -0.11;
      seg.add(mesh);
      parent.add(seg);
      this.tail.push(seg);
      parent = seg;
    }
  }

  update(dt: number, ctx: MonsterCtx): void {
    this.advanceWalk(dt, ctx.move01);
    const t = ctx.t;
    const p = ctx.windupP >= 0 ? ctx.windupP : 0;
    const a = ctx.activeP >= 0 ? ctx.activeP : 0;
    const swing = Math.sin(this.walkPhase);
    const kSlow = Math.min(1, dt * 8);
    const kFast = Math.min(1, dt * 26);

    // defaults: hunched, head scanning, tail sway
    let hunch = 0.5 + Math.sin(t * 2.1) * 0.025;
    let torsoY = 1.02 + Math.sin(t * 4.2) * 0.02 * (0.4 + ctx.move01);
    let torsoRotY = 0;
    let headRotY = Math.sin(t * 1.1) * 0.1;
    let jawOpen = 0.1 + Math.sin(t * 2.4) * 0.05;
    let armLX = 0.35 - swing * 0.75 * ctx.move01;
    let armRX = 0.35 + swing * 0.75 * ctx.move01;
    let armRY = 0;
    let armRZ = 0;
    let armLZ = 0;
    let legBase = -0.45;
    let legSwing = swing * 0.8 * ctx.move01;

    if (ctx.state === 'windup') {
      jawOpen = 0.25 + 0.5 * p; // roaring while charging
      if (ctx.attackShape === 'arc') {        // coil one claw up and back
        torsoRotY = -0.42 * p; hunch += 0.06 * p;
        armRX = -1.85 * p; armRY = -0.5 * p; armRZ = -0.5 * p;
        armLX = 0.5 * p;
      } else if (ctx.attackShape === 'line') { // crouch low to pounce
        hunch = 0.5 + 0.42 * p; torsoY -= 0.22 * p;
        armLX = 0.7 * p; armRX = 0.7 * p;
        legBase = -0.45 - 0.75 * p;
      } else {                                 // rear up, claws overhead
        hunch = 0.5 - 0.38 * p; torsoY += 0.12 * p;
        armRX = -2.35 * p; armLX = -2.0 * p;
        headRotY = 0;
      }
    } else if (ctx.state === 'active') {
      if (ctx.attackShape === 'arc') {        // claw rakes across
        torsoRotY = lerpTo(-0.42, 0.55, 22, a);
        armRX = lerpTo(-1.85, 0.75, 24, a);
        armRY = lerpTo(-0.5, 0.45, 24, a);
        armRZ = lerpTo(-0.5, -0.1, 24, a);
        hunch = 0.72;
      } else if (ctx.attackShape === 'line') { // pounce: everything extends
        hunch = lerpTo(0.92, 0.98, 18, a);
        armRX = lerpTo(0.7, -1.5, 20, a);
        armLX = lerpTo(0.7, -1.2, 20, a);
        legBase = lerpTo(-1.2, 0.9, 18, a);
        torsoRotY = 0;
      } else {                                  // crash down from the rear
        const land = Math.min(a / 0.55, 1);
        armRX = lerpTo(-2.35, 0.6, 24, land);
        armLX = lerpTo(-2.0, 0.55, 24, land);
        hunch = lerpTo(0.12, 0.55, 20, land);
        torsoY -= 0.14 * land;
      }
    } else if (ctx.state === 'recovery') {
      hunch += 0.06; armLX = 0.2; armRX = 0.2;
    } else if (ctx.state === 'staggered') {
      this.torsoRotZ = Math.sin(t * 9) * 0.16;
      hunch = 0.62; armLX = 0.5; armRX = 0.5; jawOpen = 0.5;
    } else if (ctx.state === 'paralyzed') {
      hunch = 0.45; armLX = -0.5; armRX = -0.5; jawOpen = 0.35;
    } else if (ctx.state === 'dead') {
      hunch = 0.85; armLX = 0.7; armRX = 0.7; jawOpen = 0.6;
    }

    if (ctx.leapP >= 0 && ctx.leapP < 1) {    // airborne: stretched, claws out
      legBase = 0.85; hunch = 0.9;
      armLZ = 0.5; armRZ = -0.5;
    }

    this.torso.position.y = lerpTo(this.torso.position.y, torsoY, ctx.state === 'active' ? 16 : 8, dt);
    this.torso.rotation.x = lerpTo(this.torso.rotation.x, hunch, ctx.state === 'active' ? kFast : kSlow, dt);
    this.torso.rotation.y = lerpTo(this.torso.rotation.y, torsoRotY, ctx.state === 'active' ? kFast : kSlow, dt);
    this.torso.rotation.z = lerpTo(this.torso.rotation.z, this.torsoRotZ, 12, dt);
    this.head.rotation.y = lerpTo(this.head.rotation.y, headRotY, kSlow, dt);
    this.jaw.rotation.x = lerpTo(this.jaw.rotation.x, jawOpen, 14, dt);
    this.armL.root.rotation.set(lerpTo(this.armL.root.rotation.x, armLX, ctx.state === 'active' ? kFast : kSlow, dt), 0, lerpTo(this.armL.root.rotation.z, armLZ, kSlow, dt));
    this.armR.root.rotation.set(lerpTo(this.armR.root.rotation.x, armRX, ctx.state === 'active' ? kFast : kSlow, dt), lerpTo(this.armR.root.rotation.y, armRY, ctx.state === 'active' ? kFast : kSlow, dt), lerpTo(this.armR.root.rotation.z, armRZ, kSlow, dt));
    this.legL.root.rotation.x = lerpTo(this.legL.root.rotation.x, legBase + legSwing, ctx.state === 'active' ? kFast : kSlow, dt);
    this.legR.root.rotation.x = lerpTo(this.legR.root.rotation.x, legBase - legSwing, ctx.state === 'active' ? kFast : kSlow, dt);
    for (let i = 0; i < this.tail.length; i++) {
      const sway = Math.sin(this.walkPhase * 0.7 + t * 1.3 + i * 0.8) * 0.16;
      this.tail[i].rotation.y = lerpTo(this.tail[i].rotation.y, sway, kSlow, dt);
      this.tail[i].rotation.x = lerpTo(this.tail[i].rotation.x, -0.1 + ctx.move01 * 0.12, kSlow, dt);
    }
  }
}

// ================================================================
//  THE COLOSSUS — stone golem
// ================================================================

class ColossusRig extends BaseRig {
  private torso = new THREE.Group();
  private head = new THREE.Group();
  private armL!: Limb;
  private armR!: Limb;
  private legL!: Limb;
  private legR!: Limb;
  private crystals: THREE.Mesh[] = [];
  private torsoRotZ = 0;

  constructor(def: EnemyDef) {
    super();
    const stone = this.track(new THREE.MeshStandardMaterial({ color: def.color, roughness: 0.95, metalness: 0.02, flatShading: true }));
    const stoneDark = this.track(new THREE.MeshStandardMaterial({ color: 0x2f3329, roughness: 0.98, metalness: 0.02, flatShading: true }));
    const moss = this.track(new THREE.MeshStandardMaterial({ color: 0x3a5a30, roughness: 1, metalness: 0 }));
    const glow = this.track(glowMaterial(def));
    this.glowMats.push(glow);

    this.torso.position.y = 1.32;
    this.group.add(this.torso);

    // boulder torso + belly
    const body = mkMesh(this.track(new THREE.IcosahedronGeometry(0.55, 0)), stone);
    body.scale.set(1.2, 1.05, 0.95);
    const belly = mkMesh(this.track(new THREE.IcosahedronGeometry(0.4, 0)), stoneDark);
    belly.position.set(0, -0.34, 0.12);
    belly.scale.set(1, 0.8, 0.9);
    this.torso.add(body, belly);

    // shoulder boulders
    for (const sx of [-1, 1]) {
      const shoulder = mkMesh(this.track(new THREE.IcosahedronGeometry(0.31, 0)), stone);
      shoulder.position.set(sx * 0.6, 0.3, 0);
      this.torso.add(shoulder);
    }

    // sunken head + glowing eye bar
    this.head.position.set(0, 0.56, 0.2);
    const skull = mkMesh(this.track(new THREE.BoxGeometry(0.3, 0.26, 0.3)), stoneDark);
    const eyeBar = mkMesh(this.track(new THREE.BoxGeometry(0.2, 0.05, 0.03)), glow, false);
    eyeBar.position.set(0, 0.02, 0.16);
    this.head.add(skull, eyeBar);
    this.torso.add(this.head);

    // runic cracks (glow) + crystal growths + moss
    for (const [y, w, rot] of [[0.18, 0.34, 0.5], [-0.05, 0.22, -0.4]] as const) {
      const crack = mkMesh(this.track(new THREE.BoxGeometry(w, 0.035, 0.02)), glow, false);
      crack.position.set(0, y, 0.52);
      crack.rotation.z = rot;
      this.torso.add(crack);
    }
    const crystalSpots: [number, number, number, number][] = [
      [0, 0.5, -0.35, 0.12], [-0.5, 0.45, -0.3, 0.09], [0.52, 0.42, -0.25, 0.08], [-0.2, 0.62, 0.15, 0.1], [0.3, 0.66, 0.1, 0.07],
    ];
    for (const [x, y, z, r] of crystalSpots) {
      const c = mkMesh(this.track(new THREE.OctahedronGeometry(r)), glow);
      c.position.set(x, y, z);
      c.rotation.set(Math.random() * 0.8 - 0.4, Math.random() * Math.PI, Math.random() * 0.8 - 0.4);
      c.scale.y = 1.6;
      this.torso.add(c);
      this.crystals.push(c);
    }
    for (const [x, y, z, r] of [[-0.62, 0.1, 0.3, 0.16], [0.3, 0.05, 0.5, 0.13], [0.15, -0.4, -0.4, 0.14]] as const) {
      const m = mkMesh(this.track(new THREE.SphereGeometry(r, 8, 6)), moss);
      m.scale.y = 0.35;
      m.position.set(x, y, z);
      this.torso.add(m);
    }

    // MASSIVE arms with huge fists
    const armGeoU = this.track(new THREE.CylinderGeometry(0.15, 0.13, 0.5, 8));
    const armGeoL = this.track(new THREE.CylinderGeometry(0.18, 0.15, 0.55, 8));
    const elbowGeo = this.track(new THREE.SphereGeometry(0.17, 8, 8));
    this.armL = buildLimb(this.torso, -0.64, 0.2, 0, armGeoU, armGeoL, elbowGeo, stone, 0.56, 0.62);
    this.armR = buildLimb(this.torso, 0.64, 0.2, 0, armGeoU, armGeoL, elbowGeo, stone, 0.56, 0.62);
    for (const arm of [this.armL, this.armR]) {
      const fist = mkMesh(this.track(new THREE.BoxGeometry(0.4, 0.36, 0.38)), stoneDark);
      arm.end.add(fist);
      for (let i = 0; i < 2; i++) {
        const knuckle = mkMesh(this.track(new THREE.BoxGeometry(0.09, 0.09, 0.09)), stone);
        knuckle.position.set(-0.11 + i * 0.22, 0.05, 0.18);
        arm.end.add(knuckle);
      }
    }

    // short stone legs
    const legGeoU = this.track(new THREE.CylinderGeometry(0.15, 0.13, 0.3, 8));
    const legGeoL = this.track(new THREE.CylinderGeometry(0.12, 0.1, 0.26, 8));
    const kneeGeo = this.track(new THREE.SphereGeometry(0.14, 8, 8));
    this.legL = buildLimb(this.group, -0.26, 0.66, 0, legGeoU, legGeoL, kneeGeo, stone, 0.34, 0.3);
    this.legR = buildLimb(this.group, 0.26, 0.66, 0, legGeoU, legGeoL, kneeGeo, stone, 0.34, 0.3);
    for (const leg of [this.legL, this.legR]) {
      const foot = mkMesh(this.track(new THREE.BoxGeometry(0.34, 0.14, 0.4)), stoneDark);
      foot.position.set(0, 0.06, 0.08);
      leg.end.add(foot);
    }
  }

  update(dt: number, ctx: MonsterCtx): void {
    this.advanceWalk(dt, ctx.move01 * 0.75); // slow, heavy gait
    const t = ctx.t;
    const p = ctx.windupP >= 0 ? ctx.windupP : 0;
    const a = ctx.activeP >= 0 ? ctx.activeP : 0;
    const swing = Math.sin(this.walkPhase);
    const kSlow = Math.min(1, dt * 5.5);
    const kFast = Math.min(1, dt * 20);
    const breathe = 1 + Math.sin(t * 1.1) * 0.012;

    let torsoY = 1.32 + Math.abs(Math.sin(this.walkPhase)) * 0.05 * ctx.move01;
    let torsoRotX = 0;
    let torsoRotY = 0;
    let headRotY = Math.sin(t * 0.5) * 0.05;
    let armLX = 0.08 - swing * 0.22 * ctx.move01;
    let armRX = 0.08 + swing * 0.22 * ctx.move01;
    let armRY = 0;
    let armRZ = 0;
    let armLZ = 0;
    let legSwing = swing * 0.42 * ctx.move01;
    let legCrouch = 0;

    if (ctx.state === 'windup') {
      if (ctx.attackShape === 'arc') {        // wind the huge fist way back
        torsoRotY = -0.68 * p; torsoRotX = -0.07 * p;
        armRX = -0.95 * p; armRY = -1.15 * p; armRZ = -0.45 * p;
        armLX = 0.3 * p;
      } else if (ctx.attackShape === 'line') { // shoulder charge stance
        torsoRotX = 0.38 * p; torsoY -= 0.1 * p;
        armLX = 0.75 * p; armRX = 0.75 * p;
        headRotY = 0;
      } else {                                 // both fists to the sky
        armRX = -2.5 * p; armLX = -2.35 * p;
        torsoY += 0.16 * p; torsoRotX = -0.18 * p;
        headRotY = 0;
      }
    } else if (ctx.state === 'active') {
      if (ctx.attackShape === 'arc') {        // massive horizontal haymaker
        torsoRotY = lerpTo(-0.68, 0.65, 20, a);
        armRY = lerpTo(-1.15, 1.35, 22, a);
        armRX = lerpTo(-0.95, -0.2, 22, a);
        armRZ = lerpTo(-0.45, -0.1, 22, a);
        torsoRotX = 0.12;
      } else if (ctx.attackShape === 'line') { // shoulder charge
        torsoRotX = lerpTo(0.38, 0.52, 18, a);
        armRX = lerpTo(0.75, -0.9, 20, a);
        armLX = lerpTo(0.75, 0.35, 20, a);
      } else {                                  // fists crash down on the landing point
        const land = Math.min(a / 0.55, 1);
        armRX = lerpTo(-2.5, 0.55, 22, land);
        armLX = lerpTo(-2.35, 0.5, 22, land);
        torsoY -= 0.22 * land;
        torsoRotX = 0.25 * land;
        legCrouch = 0.55 * land;
      }
    } else if (ctx.state === 'recovery') {
      torsoRotX = 0.08; torsoY -= 0.04; armLX = 0.15; armRX = 0.15;
    } else if (ctx.state === 'staggered') {
      this.torsoRotZ = Math.sin(t * 7) * 0.13;
      torsoY -= 0.05; armLX = 0.35; armRX = 0.35;
    } else if (ctx.state === 'paralyzed') {
      armLX = -0.3; armRX = -0.3; torsoRotX = -0.05;
    } else if (ctx.state === 'dead') {
      armLX = 0.55; armRX = 0.55; torsoY -= 0.08;
    }

    if (ctx.leapP >= 0 && ctx.leapP < 1) {    // airborne: spread-eagle, fists out
      legCrouch = -0.7;
      armLZ = 0.95; armRZ = -0.95;
      armLX = -1.1; armRX = -1.1;
    }

    this.torso.position.y = lerpTo(this.torso.position.y, torsoY, ctx.state === 'active' ? 14 : 6, dt);
    this.torso.rotation.x = lerpTo(this.torso.rotation.x, torsoRotX, ctx.state === 'active' ? kFast : kSlow, dt);
    this.torso.rotation.y = lerpTo(this.torso.rotation.y, torsoRotY, ctx.state === 'active' ? kFast : kSlow, dt);
    this.torso.rotation.z = lerpTo(this.torso.rotation.z, this.torsoRotZ, 10, dt);
    this.torso.scale.y = lerpTo(this.torso.scale.y, breathe, 3, dt);
    this.head.rotation.y = lerpTo(this.head.rotation.y, headRotY, kSlow, dt);
    this.armL.root.rotation.set(lerpTo(this.armL.root.rotation.x, armLX, ctx.state === 'active' ? kFast : kSlow, dt), 0, lerpTo(this.armL.root.rotation.z, armLZ, kSlow, dt));
    this.armR.root.rotation.set(lerpTo(this.armR.root.rotation.x, armRX, ctx.state === 'active' ? kFast : kSlow, dt), lerpTo(this.armR.root.rotation.y, armRY, ctx.state === 'active' ? kFast : kSlow, dt), lerpTo(this.armR.root.rotation.z, armRZ, kSlow, dt));
    this.legL.root.rotation.x = lerpTo(this.legL.root.rotation.x, legSwing + legCrouch, kSlow, dt);
    this.legR.root.rotation.x = lerpTo(this.legR.root.rotation.x, -legSwing + legCrouch, kSlow, dt);
    this.legL.mid.rotation.x = lerpTo(this.legL.mid.rotation.x, legCrouch * 0.45, kSlow, dt);
    this.legR.mid.rotation.x = lerpTo(this.legR.mid.rotation.x, legCrouch * 0.45, kSlow, dt);

    // crystals flare with the telegraph glow and pulse at rest
    for (const c of this.crystals) c.rotation.y += dt * (0.4 + this.ctxGlow * 2);
  }

  private ctxGlow = 0;
  setGlow(intensity: number, colorHex?: number): void {
    super.setGlow(intensity, colorHex);
    this.ctxGlow = intensity;
  }
}

// ================================================================
//  factory
// ================================================================

export function buildMonsterRig(def: EnemyDef, scene: THREE.Scene): MonsterRig {
  const byId = ENEMIES.find((e) => e.id === def.id) ?? ENEMIES[0];
  let rig: MonsterRig;
  switch (byId.id) {
    case 'berserker': rig = new BerserkerRig(byId); break;
    case 'colossus': rig = new ColossusRig(byId); break;
    default: rig = new SentinelRig(byId); break;
  }
  scene.add(rig.group);
  return rig;
}
