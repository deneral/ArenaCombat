/**
 * Procedural monster rigs (three.js primitives only). Three clearly different silhouettes:
 *   wolf     — low, long, fast quadruped
 *   golem    — huge, blocky, rocky biped with glowing cracks
 *   scorpion — wide segmented body, 8 legs, two pincers, big curling tail
 *
 * A rig only DRAWS; Enemy owns the logic and feeds it a RigPose each frame.
 * Rigs face +Z with the origin on the ground.
 */
import * as THREE from 'three';
import type { ModelId } from './data';

export interface RigPose {
  t: number;
  dt: number;
  state: string; // enemy state
  attackId: string | null;
  windupP: number; // 0..1 during windup
  activeP: number; // 0..1 during active
  recoverP: number; // 0..1 during recovery
  moving: number; // 0..1 leg swing amplitude while walking
  /** Walk cycle phase in radians, advanced by distance travelled (so feet follow the ground speed). */
  gait: number;
  burrowP: number; // 0..1 how far underground (scorpion burrow)
  /** Telegraph glow strength (0 = none .. ~2.4) and its color. */
  glow: number;
  glowColor: number;
}

export interface Rig {
  root: THREE.Group;
  update(p: RigPose): void;
  dispose(): void;
}

// ------------------------------------------------------------------ helpers

const lerp = THREE.MathUtils.lerp;
const damp = (cur: number, target: number, dt: number, rate = 12) => lerp(cur, target, 1 - Math.exp(-rate * dt));

function mesh(geo: THREE.BufferGeometry, mat: THREE.Material): THREE.Mesh {
  const m = new THREE.Mesh(geo, mat);
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

/** Capsule hanging down from a pivot at the group origin. */
function limb(length: number, radius: number, mat: THREE.Material): { pivot: THREE.Group; mesh: THREE.Mesh } {
  const pivot = new THREE.Group();
  const m = mesh(new THREE.CapsuleGeometry(radius, Math.max(0.01, length - 2 * radius), 4, 8), mat);
  m.position.y = -length / 2;
  pivot.add(m);
  return { pivot, mesh: m };
}

function hash(n: number): number {
  const s = Math.sin(n * 12.9898) * 43758.5453;
  return s - Math.floor(s);
}

/** Irregular rock: icosahedron with deterministic vertex jitter. */
function rockGeo(r: number, seed: number, sx = 1, sy = 1, sz = 1): THREE.BufferGeometry {
  const g = new THREE.IcosahedronGeometry(r, 1);
  const pos = g.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const k = 1 + (hash(Math.round(x * 31) + Math.round(y * 57) * 3 + Math.round(z * 91) * 7 + seed) - 0.5) * 0.38;
    pos.setXYZ(i, x * k * sx, y * k * sy, z * k * sz);
  }
  g.computeVertexNormals();
  return g;
}

function setGlow(mats: THREE.MeshStandardMaterial[], color: number, intensity: number): void {
  for (const m of mats) {
    m.emissive.setHex(color);
    m.emissiveIntensity = intensity;
  }
}

function disposeRoot(root: THREE.Object3D): void {
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.geometry) m.geometry.dispose();
    const mat = m.material as THREE.Material | THREE.Material[] | undefined;
    if (Array.isArray(mat)) mat.forEach((x) => x.dispose());
    else if (mat) mat.dispose();
  });
}

const std = (color: number, rough = 0.8, metal = 0.05, flat = false) =>
  new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal, flatShading: flat, emissive: 0x000000, emissiveIntensity: 0 });

// ================================================================== WOLF

function buildWolf(color: number, glow: number): Rig {
  const root = new THREE.Group();
  const fur = std(color, 0.95, 0);
  const furDark = std(new THREE.Color(color).multiplyScalar(0.55).getHex(), 0.95, 0);
  const belly = std(new THREE.Color(color).multiplyScalar(1.5).getHex(), 0.95, 0);
  const bone = std(0xe8e2d0, 0.6, 0);
  const mats = [fur, furDark, belly];
  const eyeMat = new THREE.MeshBasicMaterial({ color: glow });

  const torso = new THREE.Group();
  torso.position.y = 0.88;
  root.add(torso);
  const chest = mesh(new THREE.SphereGeometry(0.42, 16, 12), fur);
  chest.scale.set(1, 1.05, 1.2);
  chest.position.z = 0.34;
  const rear = mesh(new THREE.SphereGeometry(0.36, 16, 12), fur);
  rear.scale.set(1, 1.0, 1.15);
  rear.position.z = -0.4;
  const waist = mesh(new THREE.CapsuleGeometry(0.3, 0.5, 4, 10), furDark);
  waist.rotation.x = Math.PI / 2;
  const under = mesh(new THREE.SphereGeometry(0.34, 12, 8), belly);
  under.scale.set(0.9, 0.5, 1.7);
  under.position.set(0, -0.22, 0);
  torso.add(chest, rear, waist, under);
  // mane / spine ridge
  for (let i = 0; i < 6; i++) {
    const spike = mesh(new THREE.ConeGeometry(0.09, 0.3, 6), furDark);
    spike.position.set(0, 0.42 - i * 0.012, 0.62 - i * 0.22);
    spike.rotation.x = -0.5 + i * 0.12;
    torso.add(spike);
  }

  // head + neck
  const neck = new THREE.Group();
  neck.position.set(0, 0.14, 0.7);
  torso.add(neck);
  const neckMesh = mesh(new THREE.CapsuleGeometry(0.2, 0.25, 4, 8), fur);
  neckMesh.rotation.x = Math.PI / 2.6;
  neckMesh.position.set(0, 0.05, 0.12);
  neck.add(neckMesh);
  const head = new THREE.Group();
  head.position.set(0, 0.1, 0.3);
  neck.add(head);
  const skull = mesh(new THREE.SphereGeometry(0.26, 14, 12), fur);
  skull.scale.set(1, 0.92, 1.1);
  head.add(skull);
  const snout = mesh(new THREE.BoxGeometry(0.2, 0.15, 0.36), furDark);
  snout.position.set(0, -0.05, 0.3);
  head.add(snout);
  const nose = mesh(new THREE.SphereGeometry(0.05, 8, 8), std(0x111111, 0.4));
  nose.position.set(0, -0.0, 0.5);
  head.add(nose);
  const jaw = new THREE.Group();
  jaw.position.set(0, -0.12, 0.12);
  const jawMesh = mesh(new THREE.BoxGeometry(0.16, 0.07, 0.34), furDark);
  jawMesh.position.set(0, -0.02, 0.19);
  jaw.add(jawMesh);
  for (const sx of [-0.06, 0.06]) {
    const t = mesh(new THREE.ConeGeometry(0.022, 0.09, 5), bone);
    t.position.set(sx, 0.05, 0.3);
    jaw.add(t);
    const t2 = mesh(new THREE.ConeGeometry(0.022, 0.09, 5), bone);
    t2.rotation.x = Math.PI;
    t2.position.set(sx, 0.0, 0.34);
    t2.position.y = 0.18;
    head.add(t2);
    t2.position.set(sx, -0.1, 0.4);
  }
  head.add(jaw);
  for (const sx of [-0.15, 0.15]) {
    const ear = mesh(new THREE.ConeGeometry(0.08, 0.26, 6), furDark);
    ear.position.set(sx, 0.26, -0.04);
    ear.rotation.z = -sx * 1.2;
    head.add(ear);
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.045, 8, 8), eyeMat);
    eye.position.set(sx * 0.9, 0.07, 0.2);
    head.add(eye);
  }

  // tail
  const tail = new THREE.Group();
  tail.position.set(0, 0.12, -0.72);
  torso.add(tail);
  const tailMesh = mesh(new THREE.CapsuleGeometry(0.1, 0.55, 4, 8), furDark);
  tailMesh.position.y = -0.28;
  tail.add(tailMesh);

  // legs: [pivot, lower pivot]
  type Leg = { up: THREE.Group; low: THREE.Group; phase: number };
  const legs: Leg[] = [];
  const addLeg = (x: number, z: number, phase: number, front: boolean) => {
    const up = new THREE.Group();
    up.position.set(x, 0.93, z);
    const u = limb(0.46, front ? 0.12 : 0.14, fur);
    up.add(u.pivot);
    const low = new THREE.Group();
    low.position.y = -0.44;
    const l = limb(0.46, 0.085, furDark);
    low.add(l.pivot);
    const paw = mesh(new THREE.SphereGeometry(0.1, 8, 6), furDark);
    paw.scale.set(1, 0.6, 1.4);
    paw.position.set(0, -0.46, 0.05);
    low.add(paw);
    u.pivot.add(low);
    low.position.y = -0.44;
    root.add(up);
    legs.push({ up: u.pivot, low, phase });
    u.pivot.parent!.position.set(x, 0.93, z);
  };
  addLeg(-0.24, 0.5, 0, true);
  addLeg(0.24, 0.5, Math.PI, true);
  addLeg(-0.24, -0.5, Math.PI, false);
  addLeg(0.24, -0.5, 0, false);

  let tailWag = 0;
  const cur = { crouch: 0, headX: 0, jaw: 0.1, pitch: 0, swipe: 0, stretch: 0 };

  return {
    root,
    update(p) {
      const idle = p.state === 'idle' || p.state === 'position';
      let crouchT = 0, headT = 0, jawT = 0.1, pitchT = 0, swipeT = 0, stretchT = 0, tailUp = 0;
      if (p.state === 'windup') {
        const id = p.attackId ?? '';
        const e = p.windupP;
        if (id === 'pounce') { crouchT = 0.34 * e; headT = 0.35 * e; jawT = 0.6 * e; pitchT = 0.12 * e; tailUp = 0.4 * e; }
        else if (id === 'snap') { crouchT = 0.2 * e; headT = -0.4 * e; jawT = 0.8 * e; pitchT = -0.08 * e; }
        else { crouchT = 0.18 * e; headT = -0.2 * e; jawT = 0.5 * e; swipeT = -0.9 * e; pitchT = -0.1 * e; }
      } else if (p.state === 'active') {
        const id = p.attackId ?? '';
        if (id === 'pounce') { stretchT = 1; pitchT = 0.18; headT = 0.1; jawT = 0.9; crouchT = -0.1; }
        else if (id === 'snap') { headT = 0.5; jawT = Math.sin(p.activeP * Math.PI) * 0.1; pitchT = 0.15; }
        else { swipeT = 1.0; crouchT = 0.12; headT = 0.15; jawT = 0.7; }
      } else if (p.state === 'recovery') {
        crouchT = 0.1 * (1 - p.recoverP);
        jawT = 0.3 * (1 - p.recoverP);
      }
      cur.crouch = damp(cur.crouch, crouchT, p.dt, 14);
      cur.headX = damp(cur.headX, headT, p.dt, 14);
      cur.jaw = damp(cur.jaw, jawT, p.dt, 18);
      cur.pitch = damp(cur.pitch, pitchT, p.dt, 12);
      cur.swipe = damp(cur.swipe, swipeT, p.dt, 20);
      cur.stretch = damp(cur.stretch, stretchT, p.dt, 24);

      torso.position.y = 0.88 - cur.crouch + (idle ? Math.sin(p.t * 2.4) * 0.012 : 0) - cur.stretch * 0.1;
      torso.rotation.x = cur.pitch;
      neck.rotation.x = cur.headX * 0.5;
      head.rotation.x = cur.headX * 0.6 + (idle ? Math.sin(p.t * 1.3) * 0.05 : 0);
      jaw.rotation.x = cur.jaw;
      tailWag = damp(tailWag, tailUp, p.dt, 6);
      tail.rotation.x = 0.8 - tailWag - cur.stretch * 0.5;
      tail.rotation.z = Math.sin(p.t * (idle ? 3 : 8)) * (0.25 + p.moving * 0.2);

      // gait
      legs.forEach((l, i) => {
        const front = i < 2;
        let a = Math.sin(p.gait + l.phase) * 0.8 * p.moving;
        let b = Math.max(0, Math.sin(p.gait + l.phase + 1.2)) * 0.7 * p.moving;
        // poses override the gait
        if (cur.stretch > 0.01) { a = front ? -1.0 * cur.stretch : 0.9 * cur.stretch; b = 0.2 * cur.stretch; }
        if (front && cur.swipe !== 0 && i === 1) { a = -1.1 * Math.abs(cur.swipe) + cur.swipe * 0.3; b = 0.9 * Math.abs(cur.swipe); }
        if (cur.crouch > 0.02) { a += front ? 0.5 * cur.crouch * 2 : -0.4 * cur.crouch * 2; b += 0.6 * cur.crouch * 2; }
        l.up.rotation.x = damp(l.up.rotation.x, a, p.dt, 22);
        l.low.rotation.x = damp(l.low.rotation.x, b, p.dt, 22);
      });

      setGlow(mats, p.glowColor, p.glow * 0.55);
      eyeMat.color.setHex(p.glow > 0.05 ? 0xff2010 : glow);
      eyeMat.color.multiplyScalar(1 + p.glow * 0.4);
    },
    dispose() {
      disposeRoot(root);
    },
  };
}

// ================================================================== GOLEM

function buildGolem(color: number, glow: number): Rig {
  const root = new THREE.Group();
  const rock = std(color, 1, 0, true);
  const rockDark = std(new THREE.Color(color).multiplyScalar(0.62).getHex(), 1, 0, true);
  const moss = std(0x4b6b3a, 1, 0, true);
  const crack = std(0x2a1208, 0.6, 0, false);
  crack.emissive.setHex(glow);
  const mats = [rock, rockDark];
  const crackMats = [crack];
  const eyeMat = new THREE.MeshBasicMaterial({ color: glow });

  const hips = new THREE.Group();
  hips.position.y = 2.0;
  root.add(hips);
  hips.add(mesh(rockGeo(0.62, 1, 1.25, 0.7, 0.95), rockDark));

  const torso = new THREE.Group();
  torso.position.y = 0.55;
  hips.add(torso);
  torso.add(mesh(rockGeo(0.95, 2, 1.15, 1.0, 0.85), rock));
  const chestPlate = mesh(rockGeo(0.55, 3, 1.4, 0.8, 0.5), rockDark);
  chestPlate.position.set(0, 0.15, 0.62);
  torso.add(chestPlate);
  // glowing cracks (thin emissive slabs)
  const crackDefs: [number, number, number, number, number][] = [
    [0, 0.25, 0.9, 0.06, 0.8], [-0.35, -0.1, 0.85, 0.05, 0.5], [0.4, 0.05, 0.8, 0.05, 0.6], [0, 0.6, 0.8, 0.05, 0.35],
  ];
  crackDefs.forEach(([x, y, z, w, h], i) => {
    const c = mesh(new THREE.BoxGeometry(w, h, 0.05), crack);
    c.position.set(x, y, z);
    c.rotation.z = (i % 2 ? 1 : -1) * (0.3 + i * 0.12);
    c.castShadow = false;
    torso.add(c);
  });
  const mossPatch = mesh(rockGeo(0.3, 9, 1.4, 0.35, 1), moss);
  mossPatch.position.set(-0.45, 0.82, 0.1);
  torso.add(mossPatch);

  const headG = new THREE.Group();
  headG.position.set(0, 1.1, 0.12);
  torso.add(headG);
  headG.add(mesh(rockGeo(0.4, 4, 1, 0.85, 1), rock));
  const brow = mesh(new THREE.BoxGeometry(0.55, 0.1, 0.2), rockDark);
  brow.position.set(0, 0.08, 0.32);
  headG.add(brow);
  for (const sx of [-0.14, 0.14]) {
    const e = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.05, 0.05), eyeMat);
    e.position.set(sx, 0.0, 0.36);
    headG.add(e);
  }

  // arms: shoulder pivot -> upper -> elbow -> forearm + fist
  type Arm = { sh: THREE.Group; el: THREE.Group; side: number };
  const arms: Arm[] = [];
  for (const side of [-1, 1]) {
    const sh = new THREE.Group();
    sh.position.set(side * 1.15, 0.75, 0);
    const pad = mesh(rockGeo(0.55, 5 + side, 1, 0.8, 1), rock);
    sh.add(pad);
    const upper = limb(1.1, 0.3, rockDark);
    upper.pivot.position.y = -0.1;
    sh.add(upper.pivot);
    const el = new THREE.Group();
    el.position.y = -1.0;
    upper.pivot.add(el);
    const fore = limb(0.95, 0.34, rock);
    el.add(fore.pivot);
    const fist = mesh(rockGeo(0.62, 7 + side, 1, 0.9, 1), rock);
    fist.position.y = -1.05;
    el.add(fist);
    const armCrack = mesh(new THREE.BoxGeometry(0.05, 0.6, 0.05), crack);
    armCrack.position.set(0, -0.45, 0.3);
    armCrack.castShadow = false;
    el.add(armCrack);
    torso.add(sh);
    arms.push({ sh, el, side });
  }

  // legs
  type Leg = { hip: THREE.Group; knee: THREE.Group; phase: number };
  const legs: Leg[] = [];
  for (const side of [-1, 1]) {
    const hip = new THREE.Group();
    hip.position.set(side * 0.5, -0.1, 0);
    const up = limb(0.95, 0.38, rockDark);
    hip.add(up.pivot);
    const knee = new THREE.Group();
    knee.position.y = -0.9;
    up.pivot.add(knee);
    const low = limb(0.8, 0.36, rock);
    knee.add(low.pivot);
    const foot = mesh(rockGeo(0.5, 11 + side, 1.1, 0.5, 1.5), rockDark);
    foot.position.set(0, -0.85, 0.15);
    knee.add(foot);
    hips.add(hip);
    legs.push({ hip, knee, phase: side > 0 ? 0 : Math.PI });
  }

  // boulder prop (visible while preparing / throwing it)
  const boulder = mesh(rockGeo(0.8, 21), rock);
  boulder.visible = false;
  torso.add(boulder);

  const cur = { lean: 0, rise: 0, armL: 0, armR: 0, elL: 0, elR: 0, twist: 0, side: 0, bob: 0 };

  return {
    root,
    update(p) {
      const idle = p.state === 'idle' || p.state === 'position';
      const id = p.attackId ?? '';
      let lean = 0, rise = 0, aL = 0, aR = 0, eL = 0, eR = 0, twist = 0;
      let showBoulder = false;
      if (idle) {
        aL = 0.12 + Math.sin(p.t * 1.5) * 0.04; aR = aL; eL = -0.25; eR = -0.25;
      } else if (p.state === 'windup') {
        const e = p.windupP;
        if (id === 'hammer') { aR = -3.0 * e; eR = -0.7 * e; aL = -0.3 * e; lean = -0.3 * e; twist = 0.5 * e; rise = 0.1 * e; }
        else if (id === 'backhand') { aL = -1.5 * e; eL = -0.3; twist = -0.9 * e; lean = -0.1 * e; }
        else if (id === 'slam') { aL = aR = -3.0 * e; eL = eR = -0.5 * e; lean = -0.35 * e; rise = 0.28 * e; }
        else { aL = aR = -2.9 * e; eL = eR = -0.9 * e; lean = -0.4 * e; rise = 0.25 * e; showBoulder = true; }
      } else if (p.state === 'active') {
        const e = p.activeP;
        if (id === 'hammer') { aR = -3.0 + 3.9 * e; eR = -0.3; lean = 0.4 * e; twist = 0.5 - 1.1 * e; }
        else if (id === 'backhand') { aL = -1.5 + 1.0 * e; twist = -0.9 + 1.9 * e; eL = -0.3; }
        else if (id === 'slam') { aL = aR = -3.0 + 4.0 * e; eL = eR = -0.2; lean = 0.5 * e; rise = -0.15 * e; }
        else { aL = aR = -2.9 + 3.6 * e; eL = eR = -0.3; lean = 0.3 * e; showBoulder = e < 0.15; }
      } else if (p.state === 'recovery') {
        lean = 0.3 * (1 - p.recoverP);
        aL = aR = 0.2; eL = eR = -0.3;
      } else if (p.state === 'staggered' || p.state === 'paralyzed') {
        lean = 0.25; aL = aR = 0.3; eL = eR = -0.6;
      }
      cur.lean = damp(cur.lean, lean, p.dt, 9);
      cur.rise = damp(cur.rise, rise, p.dt, 9);
      cur.armL = damp(cur.armL, aL, p.dt, 11);
      cur.armR = damp(cur.armR, aR, p.dt, 11);
      cur.elL = damp(cur.elL, eL, p.dt, 11);
      cur.elR = damp(cur.elR, eR, p.dt, 11);
      cur.twist = damp(cur.twist, twist, p.dt, 10);

      const stomp = Math.sin(p.gait);
      cur.bob = damp(cur.bob, Math.abs(stomp) * 0.12 * p.moving, p.dt, 16);
      hips.position.y = 2.0 + cur.rise - cur.bob + (idle ? Math.sin(p.t * 1.4) * 0.025 : 0);
      torso.rotation.x = cur.lean;
      torso.rotation.y = cur.twist;
      hips.rotation.z = stomp * 0.05 * p.moving;
      arms[0].sh.rotation.x = cur.armL;
      arms[1].sh.rotation.x = cur.armR;
      arms[0].el.rotation.x = cur.elL;
      arms[1].el.rotation.x = cur.elR;
      arms[0].sh.rotation.z = 0.12;
      arms[1].sh.rotation.z = -0.12;
      legs.forEach((l) => {
        const a = Math.sin(p.gait + l.phase) * 0.55 * p.moving;
        l.hip.rotation.x = damp(l.hip.rotation.x, a - cur.rise * 0.2, p.dt, 14);
        l.knee.rotation.x = damp(l.knee.rotation.x, Math.max(0, -a) * 0.9 + cur.lean * 0.4, p.dt, 14);
      });

      boulder.visible = showBoulder;
      boulder.position.set(0, 2.3, 0.35);
      boulder.rotation.y = p.t * 0.5;

      setGlow(mats, p.glowColor, p.glow * 0.4);
      for (const m of crackMats) {
        m.emissive.setHex(p.glow > 0.05 ? p.glowColor : glow);
        m.emissiveIntensity = 0.9 + p.glow * 0.9 + Math.sin(p.t * 3) * 0.1;
      }
      eyeMat.color.setHex(p.glow > 0.05 ? 0xff2010 : glow);
    },
    dispose() {
      disposeRoot(root);
    },
  };
}

// ================================================================== SCORPION

function buildScorpion(color: number, glow: number): Rig {
  const root = new THREE.Group();
  const shell = std(color, 0.35, 0.35);
  const shellDark = std(new THREE.Color(color).multiplyScalar(0.55).getHex(), 0.35, 0.4);
  const shellLight = std(new THREE.Color(color).multiplyScalar(1.7).getHex(), 0.4, 0.3);
  const venom = std(0x1c2b0a, 0.3, 0.1);
  venom.emissive.setHex(glow);
  const mats = [shell, shellDark, shellLight];
  const eyeMat = new THREE.MeshBasicMaterial({ color: glow });

  const body = new THREE.Group();
  body.position.y = 0.72;
  root.add(body);
  const carapace = mesh(new THREE.SphereGeometry(0.62, 16, 12), shell);
  carapace.scale.set(1.05, 0.42, 1.25);
  body.add(carapace);
  const plate = mesh(new THREE.SphereGeometry(0.4, 12, 8), shellLight);
  plate.scale.set(1, 0.35, 1.2);
  plate.position.set(0, 0.2, 0.05);
  body.add(plate);
  for (let i = 0; i < 3; i++) {
    const seg = mesh(new THREE.SphereGeometry(0.46 - i * 0.04, 12, 8), i % 2 ? shell : shellDark);
    seg.scale.set(1, 0.55, 0.75);
    seg.position.set(0, -0.04, -0.75 - i * 0.42);
    body.add(seg);
  }
  const front = mesh(new THREE.SphereGeometry(0.34, 12, 8), shellDark);
  front.scale.set(1.1, 0.6, 0.8);
  front.position.set(0, -0.02, 0.72);
  body.add(front);
  for (const sx of [-0.14, 0.14]) {
    const e = new THREE.Mesh(new THREE.SphereGeometry(0.05, 8, 8), eyeMat);
    e.position.set(sx, 0.2, 0.92);
    body.add(e);
  }
  for (const sx of [-0.3, 0.3]) {
    const e = new THREE.Mesh(new THREE.SphereGeometry(0.028, 6, 6), eyeMat);
    e.position.set(sx, 0.14, 0.82);
    body.add(e);
  }

  // 8 legs
  type Leg = { up: THREE.Group; low: THREE.Group; phase: number; side: number };
  const legs: Leg[] = [];
  const zs = [0.42, 0.14, -0.14, -0.42];
  for (const side of [-1, 1]) {
    zs.forEach((z, i) => {
      const up = new THREE.Group();
      up.position.set(side * 0.5, 0.0, z);
      const u = limb(0.55, 0.055, shellDark);
      u.pivot.rotation.z = side * 1.15; // out and up first
      u.pivot.rotation.y = side * (0.45 - i * 0.28);
      up.add(u.pivot);
      const low = new THREE.Group();
      low.position.y = -0.52;
      const l = limb(0.7, 0.045, shell);
      l.pivot.rotation.z = -side * 1.9;
      low.add(l.pivot);
      u.pivot.add(low);
      body.add(up);
      legs.push({ up: u.pivot, low: l.pivot, phase: (i % 2 ? 0 : Math.PI) + (side > 0 ? 0 : Math.PI), side });
    });
  }

  // pincers
  type Claw = { sh: THREE.Group; el: THREE.Group; jaw: THREE.Group; side: number };
  const claws: Claw[] = [];
  for (const side of [-1, 1]) {
    const sh = new THREE.Group();
    sh.position.set(side * 0.5, 0.0, 0.8);
    const upper = limb(0.6, 0.09, shellDark);
    upper.pivot.rotation.x = -1.35; // reaching forward
    sh.add(upper.pivot);
    const el = new THREE.Group();
    el.position.y = -0.58;
    upper.pivot.add(el);
    const fore = limb(0.55, 0.085, shell);
    fore.pivot.rotation.x = 0.0;
    el.add(fore.pivot);
    const hand = mesh(new THREE.SphereGeometry(0.2, 10, 8), shell);
    hand.scale.set(1.2, 0.8, 1.3);
    hand.position.y = -0.62;
    el.add(hand);
    const fixed = mesh(new THREE.ConeGeometry(0.1, 0.5, 6), shellLight);
    fixed.position.set(-side * 0.08, -0.95, 0);
    fixed.rotation.z = side * 0.12;
    fixed.rotation.x = Math.PI;
    el.add(fixed);
    const jaw = new THREE.Group();
    jaw.position.set(side * 0.1, -0.66, 0);
    const jm = mesh(new THREE.ConeGeometry(0.09, 0.46, 6), shellLight);
    jm.position.set(0, -0.26, 0);
    jm.rotation.x = Math.PI;
    jaw.add(jm);
    el.add(jaw);
    body.add(sh);
    claws.push({ sh, el, jaw, side });
  }

  // tail: chain of segments curling over the back
  const NSEG = 6;
  const tailRoot = new THREE.Group();
  tailRoot.position.set(0, 0.05, -1.95);
  body.add(tailRoot);
  const tailSegs: THREE.Group[] = [];
  let parent: THREE.Object3D = tailRoot;
  for (let i = 0; i < NSEG; i++) {
    const seg = new THREE.Group();
    if (i > 0) seg.position.y = 0.5;
    const len = 0.55;
    const r = 0.17 - i * 0.015;
    const m = mesh(new THREE.CapsuleGeometry(r, len - 2 * r, 4, 8), i % 2 ? shell : shellDark);
    m.position.y = len / 2 - 0.02;
    seg.add(m);
    parent.add(seg);
    tailSegs.push(seg);
    parent = seg;
  }
  const stingBase = mesh(new THREE.SphereGeometry(0.2, 10, 8), venom);
  stingBase.position.y = 0.6;
  const sting = mesh(new THREE.ConeGeometry(0.1, 0.45, 8), venom);
  sting.position.y = 0.9;
  parent.add(stingBase, sting);

  const tailAng = new Array(NSEG).fill(0) as number[];
  const cur = { sink: 0, rise: 0, claw: 0, jaw: 0.1, tilt: 0 };

  return {
    root,
    update(p) {
      const idle = p.state === 'idle' || p.state === 'position';
      const id = p.attackId ?? '';
      let tRoot = -0.35, tCurl = 0.52;
      let clawT = 0, jawT = 0.12, sinkT = 0, riseT = 0, tiltT = 0;

      if (idle) {
        tRoot = -0.35 + Math.sin(p.t * 1.6) * 0.08;
        tCurl = 0.52 + Math.sin(p.t * 1.6 + 1) * 0.05;
        jawT = 0.18 + Math.sin(p.t * 2.2) * 0.1;
      } else if (p.state === 'windup') {
        const e = p.windupP;
        if (id === 'stinger') { tRoot = lerp(-0.35, -0.9, e); tCurl = lerp(0.52, 0.28, e); riseT = 0.12 * e; tiltT = -0.12 * e; }
        else if (id === 'burrow') { sinkT = e; clawT = 0.8; jawT = 0.6; }
        else { clawT = e; jawT = 0.2 + 0.8 * e; tiltT = -0.06 * e; riseT = 0.08 * e; }
      } else if (p.state === 'active') {
        const e = p.activeP;
        if (id === 'stinger') { tRoot = 1.45; tCurl = 0.03; tiltT = 0.1; }
        else if (id === 'burrow') { sinkT = 1 - Math.min(1, e * 5); riseT = 0.15 * e; clawT = 1; jawT = 1; }
        else { clawT = 0.5; jawT = 0.0; tiltT = 0.1; }
      } else if (p.state === 'recovery') {
        jawT = 0.4;
      } else if (p.state === 'staggered' || p.state === 'paralyzed') {
        tRoot = -0.1; tCurl = 0.3; jawT = 0.5;
      }

      cur.sink = damp(cur.sink, sinkT, p.dt, 16);
      cur.rise = damp(cur.rise, riseT, p.dt, 10);
      cur.claw = damp(cur.claw, clawT, p.dt, 12);
      cur.jaw = damp(cur.jaw, jawT, p.dt, 18);
      cur.tilt = damp(cur.tilt, tiltT, p.dt, 10);

      body.position.y = 0.72 + cur.rise - cur.sink * 1.25 + (idle ? Math.sin(p.t * 1.8) * 0.01 : 0);
      body.rotation.x = cur.tilt;
      const fast = p.state === 'active' && id === 'stinger' ? 28 : 11;
      for (let i = 0; i < NSEG; i++) {
        const target = i === 0 ? tRoot : tCurl;
        tailAng[i] = damp(tailAng[i], target, p.dt, fast);
        tailSegs[i].rotation.x = tailAng[i];
      }
      claws.forEach((c) => {
        const open = cur.claw;
        c.sh.rotation.x = -open * 0.5;
        c.sh.rotation.z = c.side * (0.2 + open * 0.55);
        c.el.rotation.x = open * 0.5 + (idle ? Math.sin(p.t * 1.9 + c.side) * 0.1 : 0);
        c.jaw.rotation.z = c.side * cur.jaw * 1.3;
      });

      legs.forEach((l) => {
        const a = Math.sin(p.gait + l.phase) * 0.4 * p.moving;
        const lift = Math.max(0, Math.sin(p.gait + l.phase)) * 0.35 * p.moving;
        l.up.rotation.x = damp(l.up.rotation.x, a, p.dt, 20);
        l.low.rotation.x = damp(l.low.rotation.x, -lift, p.dt, 20);
      });

      setGlow(mats, p.glowColor, p.glow * 0.5);
      venom.emissiveIntensity = 0.9 + p.glow * 0.7;
      eyeMat.color.setHex(p.glow > 0.05 ? 0xff2010 : glow);
    },
    dispose() {
      disposeRoot(root);
    },
  };
}

export function buildRig(model: ModelId, color: number, glow: number): Rig {
  switch (model) {
    case 'golem': return buildGolem(color, glow);
    case 'scorpion': return buildScorpion(color, glow);
    default: return buildWolf(color, glow);
  }
}
