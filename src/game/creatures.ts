/**
 * Procedural monster rigs (three.js primitives only). Three families, one bone structure each:
 *   beast — low four-legged sprinter (wolf, bear) with mane/plate overlays
 *   insect — wide segmented arthropod (scorpion, mantis) with fore-limb weapon pairs
 *   drake  — bipedal winged wyvern (ember drake, thunder drake)
 *
 * A family rig DRAWS the shared bone set and animates the family's clip set from the enemy state
 * machine; a SPECIES adds its own shapes over those bones (head, horns, plates, wings), its colors
 * and its skin texture. Rigs face +Z with the origin on the ground.
 */
import * as THREE from 'three';
import type { EnemyDef } from './data';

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

/** Bone-like capsule connecting two points (wing fingers, antennae...). */
function boneBetween(a: THREE.Vector3, b: THREE.Vector3, r: number, mat: THREE.Material): THREE.Mesh {
  const d = b.clone().sub(a);
  const len = d.length();
  const m = mesh(new THREE.CapsuleGeometry(r, Math.max(0.01, len - 2 * r), 3, 6), mat);
  m.position.copy(a).addScaledVector(d, 0.5);
  m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.clone().normalize());
  return m;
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

// ------------------------------------------------------------------ species skins

/** One distinct skin patch per species. */
export type TexKind = 'fur' | 'stone' | 'chitin' | 'mantid' | 'drakeScale' | 'stormScale';

/**
 * Species skin: a tiny 64x64 grayscale patch tinted by the material color — wolf fur streaks, cracked
 * granite, scorpion gloss bands, mantid sheen weave, drake scale scallops, storm-rain streaks.
 * Built from raw bytes (no DOM), so it works headless in tests.
 */
function skin(kind: TexKind): THREE.DataTexture {
  const S = 64;
  const data = new Uint8Array(S * S * 4);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const n = hash(x * 7.13 + y * 3.71 + kind.length * 31);
      let v: number;
      if (kind === 'fur') {
        v = 208 + Math.sin(x * 1.9 + n * 9) * 12 + n * 22;
      } else if (kind === 'stone') {
        const crack = Math.abs(((x + y * 2) % 16) - 8) < 1 || Math.abs((x * 2 - y) % 23) < 1;
        v = crack ? 158 + n * 14 : 206 + n * 26;
      } else if (kind === 'chitin') {
        v = (y % 8 < 2 ? 236 : 204) + Math.sin(x * 0.9) * 8 + n * 10;
      } else if (kind === 'mantid') {
        v = 210 + Math.sin((x + y) * 0.92) * 16 + Math.sin(x * 0.31 - y * 0.22) * 6 + n * 8;
      } else if (kind === 'drakeScale') {
        v = 198 + Math.sin(y * 0.62 + Math.sin(x * 0.33) * 2.4) * 20 + n * 8;
      } else {
        v = 196 + Math.sin(x * 0.8 - y * 1.55) * 15 + Math.sin(x * 0.24 + y * 0.13) * 7 + n * 9;
      }
      const i = (y * S + x) * 4;
      const c = Math.max(120, Math.min(255, v));
      data[i] = data[i + 1] = data[i + 2] = c;
      data[i + 3] = 255;
    }
  }
  const t = new THREE.DataTexture(data, S, S, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(2, 2);
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearFilter;
  t.colorSpace = THREE.SRGBColorSpace;
  t.needsUpdate = true;
  return t;
}

// ================================================================== BEASTS (quadruped)

export interface BeastShape {
  bulk: number;
  /** Extra width multiplier (stockier legs and stance). */
  stocky: number;
  head: 'wolf' | 'bear';
  ears: 'pointy' | 'round';
  /** Spine overlay: fur ridge spikes (wolf) or grown granite plates (bear). */
  mane: 'fur' | 'plates';
  tail: 'bushy' | 'stub';
  skin: TexKind;
}

export const BEAST_SHAPES: Record<string, BeastShape> = {
  fangmaw: { bulk: 1, stocky: 1, head: 'wolf', ears: 'pointy', mane: 'fur', tail: 'bushy', skin: 'fur' },
  stonehide: { bulk: 1.45, stocky: 1.16, head: 'bear', ears: 'round', mane: 'plates', tail: 'stub', skin: 'stone' },
};
function buildBeast(color: number, glow: number, s: BeastShape): Rig {
  const root = new THREE.Group();
  const texs: THREE.Texture[] = [];
  const bodyTex = skin(s.skin);
  texs.push(bodyTex);
  const fur = std(color, 0.95, 0);
  fur.map = bodyTex;
  const furDark = std(new THREE.Color(color).multiplyScalar(0.55).getHex(), 0.95, 0);
  const belly = std(new THREE.Color(color).multiplyScalar(1.5).getHex(), 0.95, 0);
  const bone = std(0xe8e2d0, 0.6, 0);
  const plateMat = std(new THREE.Color(color).multiplyScalar(0.72).getHex(), 1, 0.05, true);
  const mats = [fur, furDark, belly, plateMat];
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

  // spine overlay: fur ridge or grown granite plates
  if (s.mane === 'plates') {
    for (let i = 0; i < 5; i++) {
      const p = mesh(rockGeo(0.34 - i * 0.03, 40 + i), plateMat);
      p.scale.set(1.5, 0.55, 1.2);
      p.position.set(0, 0.46, 0.66 - i * 0.31);
      p.rotation.x = -0.15 + i * 0.05;
      torso.add(p);
    }
    for (const sx of [-0.3, 0.3]) {
      const hump = mesh(rockGeo(0.28, 52), plateMat);
      hump.scale.set(1.2, 0.62, 1.15);
      hump.position.set(sx, 0.34, 0.42);
      torso.add(hump);
    }
    const hipPlate = mesh(rockGeo(0.3, 60), plateMat);
    hipPlate.scale.set(1.35, 0.5, 1.1);
    hipPlate.position.set(0, 0.4, -0.52);
    torso.add(hipPlate);
  } else {
    for (let i = 0; i < 6; i++) {
      const spike = mesh(new THREE.ConeGeometry(0.09, 0.3, 6), furDark);
      spike.position.set(0, 0.42 - i * 0.012, 0.62 - i * 0.22);
      spike.rotation.x = -0.5 + i * 0.12;
      torso.add(spike);
    }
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

  if (s.head === 'bear') {
    const skull = mesh(new THREE.SphereGeometry(0.3, 14, 12), fur);
    skull.scale.set(1.04, 0.95, 1);
    head.add(skull);
    const muzzle = mesh(new THREE.SphereGeometry(0.17, 10, 8), furDark);
    muzzle.scale.set(1.05, 0.78, 1.1);
    muzzle.position.set(0, -0.09, 0.3);
    head.add(muzzle);
    const nose = mesh(new THREE.SphereGeometry(0.06, 8, 8), std(0x111111, 0.4));
    nose.position.set(0, -0.04, 0.44);
    head.add(nose);
  } else {
    const skull = mesh(new THREE.SphereGeometry(0.26, 14, 12), fur);
    skull.scale.set(1, 0.92, 1.1);
    head.add(skull);
    const snout = mesh(new THREE.BoxGeometry(0.2, 0.15, 0.36), furDark);
    snout.position.set(0, -0.05, 0.3);
    head.add(snout);
    const nose = mesh(new THREE.SphereGeometry(0.05, 8, 8), std(0x111111, 0.4));
    nose.position.set(0, -0.0, 0.5);
    head.add(nose);
  }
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
    t2.position.set(sx, -0.1, 0.4);
    head.add(t2);
  }
  head.add(jaw);
  for (const sx of [-0.15, 0.15]) {
    if (s.ears === 'round') {
      const ear = mesh(new THREE.SphereGeometry(0.11, 8, 8), furDark);
      ear.scale.set(1, 1.1, 0.6);
      ear.position.set(sx, 0.24, -0.04);
      head.add(ear);
    } else {
      const ear = mesh(new THREE.ConeGeometry(0.08, 0.26, 6), furDark);
      ear.position.set(sx, 0.26, -0.04);
      ear.rotation.z = -sx * 1.2;
      head.add(ear);
    }
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.045, 8, 8), eyeMat);
    eye.position.set(sx * 0.9, 0.07, 0.2);
    head.add(eye);
  }

  // tail
  const tail = new THREE.Group();
  tail.position.set(0, 0.12, -0.72);
  torso.add(tail);
  const tailLen = s.tail === 'bushy' ? 0.55 : 0.3;
  const tailMesh = mesh(new THREE.CapsuleGeometry(s.tail === 'bushy' ? 0.1 : 0.11, tailLen, 4, 8), furDark);
  tailMesh.position.y = -tailLen / 2;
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

  // species bulk: the whole shared rig scales, width first
  root.scale.set(s.bulk * s.stocky, s.bulk, s.bulk);

  let tailWag = 0;
  const cur = { crouch: 0, headX: 0, jaw: 0.1, pitch: 0, swipe: 0, stretch: 0, rise: 0 };
  const bearRise = s.head === 'bear';

  return {
    root,
    update(p) {
      const idle = p.state === 'idle' || p.state === 'position';
      const id = p.attackId ?? '';
      let crouchT = 0, headT = 0, jawT = 0.1, pitchT = 0, swipeT = 0, stretchT = 0, tailUp = 0, riseT = 0;
      if (p.state === 'windup') {
        const e = p.windupP;
        if (id === 'pounce') { crouchT = 0.34 * e; headT = 0.35 * e; jawT = 0.6 * e; pitchT = 0.12 * e; tailUp = 0.4 * e; }
        else if (id === 'snap') { crouchT = 0.2 * e; headT = -0.4 * e; jawT = 0.8 * e; pitchT = -0.08 * e; }
        else if (id === 'slam') { riseT = 0.3 * e; crouchT = 0.1 * e; pitchT = -0.32 * e; jawT = 0.5 * e; headT = -0.2 * e; }
        else if (id === 'charge') { crouchT = 0.32 * e; headT = -0.35 * e; pitchT = -0.14 * e; jawT = 0.5 * e; tailUp = 0.2 * e; }
        else if (id === 'maul' || id === 'rake') { crouchT = 0.18 * e; headT = -0.2 * e; jawT = 0.5 * e; swipeT = -0.9 * e; pitchT = -0.1 * e; riseT = 0.12 * e; }
        else { crouchT = 0.18 * e; headT = -0.2 * e; jawT = 0.5 * e; swipeT = -0.9 * e; pitchT = -0.1 * e; }
      } else if (p.state === 'active') {
        const e = p.activeP;
        if (id === 'pounce') { stretchT = 1; pitchT = 0.18; headT = 0.1; jawT = 0.9; crouchT = -0.1; }
        else if (id === 'snap') { headT = 0.5; jawT = Math.sin(p.activeP * Math.PI) * 0.1; pitchT = 0.15; }
        else if (id === 'slam') { riseT = -0.12; pitchT = 0.45 * e; crouchT = 0.2; swipeT = 0.9; jawT = 0.7; }
        else if (id === 'charge') { stretchT = 1; pitchT = 0.1; headT = 0.15; jawT = 0.9; }
        else if (id === 'maul' || id === 'rake') { swipeT = 1.0; crouchT = 0.12; headT = 0.15; jawT = 0.7; }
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
      cur.rise = damp(cur.rise, riseT, p.dt, 10);

      torso.position.y = 0.88 - cur.crouch + cur.rise + (idle ? Math.sin(p.t * 2.4) * 0.012 : 0) - cur.stretch * 0.1;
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
        if (front && cur.swipe !== 0 && i === 0) { a = -0.7 * Math.abs(cur.swipe) + cur.swipe * 0.1; b = 0.5 * Math.abs(cur.swipe); }
        if (cur.crouch > 0.02) { a += front ? 0.5 * cur.crouch * 2 : -0.4 * cur.crouch * 2; b += 0.6 * cur.crouch * 2; }
        if (bearRise && cur.rise > 0.02) { a += front ? -0.55 * cur.rise * 2 : 0.35 * cur.rise * 2; b += 0.4 * cur.rise; }
        l.up.rotation.x = damp(l.up.rotation.x, a, p.dt, 22);
        l.low.rotation.x = damp(l.low.rotation.x, b, p.dt, 22);
      });

      setGlow(mats, p.glowColor, p.glow * 0.55);
      eyeMat.color.setHex(p.glow > 0.05 ? 0xff2010 : glow);
      eyeMat.color.multiplyScalar(1 + p.glow * 0.4);
    },
    dispose() {
      disposeRoot(root);
      texs.forEach((t) => t.dispose());
    },
  };
}

// ================================================================== INSECTS (arthropod)

export interface InsectShape {
  /** Fore-limb weapon pair: pincers (scorpion) or scythes (mantis) over the same shoulder-elbow bones. */
  fore: 'claws' | 'scythes';
  /** Rear chain: venom stinger (scorpion) or raised abdomen (mantis). */
  tail: 'sting' | 'abdomen';
  wings: boolean;
  antennae: boolean;
  /** Body slimness (mantis 0.86) and leg splay (mantis 1.18). */
  slim: number;
  spread: number;
  /** Serrated spine ridge on the abdomen (mantis). */
  saw: boolean;
  skin: TexKind;
}

export const INSECT_SHAPES: Record<string, InsectShape> = {
  venomtail: { fore: 'claws', tail: 'sting', wings: false, antennae: false, slim: 1, spread: 1, saw: false, skin: 'chitin' },
  sawclaw: { fore: 'scythes', tail: 'abdomen', wings: true, antennae: true, slim: 0.86, spread: 1.18, saw: true, skin: 'mantid' },
};

function buildInsect(color: number, glow: number, s: InsectShape): Rig {
  const root = new THREE.Group();
  const texs: THREE.Texture[] = [];
  const bodyTex = skin(s.skin);
  texs.push(bodyTex);
  const shell = std(color, 0.35, 0.35);
  shell.map = bodyTex;
  const shellDark = std(new THREE.Color(color).multiplyScalar(0.55).getHex(), 0.35, 0.4);
  const shellLight = std(new THREE.Color(color).multiplyScalar(1.7).getHex(), 0.3, 0.45);
  const blade = std(0xb9c4a8, 0.28, 0.5, false); // mantis scythe edge
  const venom = std(0x1c2b0a, 0.3, 0.1);
  venom.emissive.setHex(glow);
  const mats = [shell, shellDark, shellLight];
  const eyeMat = new THREE.MeshBasicMaterial({ color: glow });

  const body = new THREE.Group();
  body.position.y = 0.72;
  root.add(body);
  const carapace = mesh(new THREE.SphereGeometry(0.62, 16, 12), shell);
  carapace.scale.set(1.05 * s.slim, 0.42, 1.25);
  body.add(carapace);
  const plate = mesh(new THREE.SphereGeometry(0.4, 12, 8), shellLight);
  plate.scale.set(s.slim, 0.35, s.tail === 'abdomen' ? 1.7 : 1.2); // mantis: long thorax
  plate.position.set(0, 0.2, 0.05);
  body.add(plate);
  for (let i = 0; i < 3; i++) {
    const seg = mesh(new THREE.SphereGeometry(0.46 - i * 0.04, 12, 8), i % 2 ? shell : shellDark);
    seg.scale.set(s.slim, 0.55, 0.75);
    seg.position.set(0, -0.04, -0.75 - i * 0.42);
    body.add(seg);
  }
  const front = mesh(new THREE.SphereGeometry(0.34, 12, 8), shellDark);
  front.scale.set(1.1 * s.slim, 0.6, 0.8);
  front.position.set(0, -0.02, 0.72);
  body.add(front);

  if (s.tail === 'abdomen') {
    // serrated ridge on the visible abdomen segments
    for (let i = 0; i < 5; i++) {
      const tooth = mesh(new THREE.ConeGeometry(0.05, 0.14, 5), shellLight);
      tooth.position.set(0, 0.24, -0.55 - i * 0.32);
      tooth.rotation.x = -0.5;
      body.add(tooth);
    }
  }
  // eyes
  const eyeR = s.fore === 'scythes' ? 0.09 : 0.05;
  for (const sx of [-0.14, 0.14]) {
    const e = new THREE.Mesh(new THREE.SphereGeometry(eyeR, 8, 8), eyeMat);
    e.position.set(sx, 0.2, 0.92);
    body.add(e);
  }
  if (s.fore === 'scythes') {
    for (const sx of [-0.3, 0.3]) {
      const e = new THREE.Mesh(new THREE.SphereGeometry(0.032, 6, 6), eyeMat);
      e.position.set(sx, 0.14, 0.82);
      body.add(e);
    }
    // mandibles
    for (const sx of [-0.08, 0.08]) {
      const m = mesh(new THREE.ConeGeometry(0.035, 0.16, 5), shellLight);
      m.position.set(sx, -0.02, 1.06);
      m.rotation.x = Math.PI / 2.4;
      body.add(m);
    }
  } else {
    for (const sx of [-0.3, 0.3]) {
      const e = new THREE.Mesh(new THREE.SphereGeometry(0.028, 6, 6), eyeMat);
      e.position.set(sx, 0.14, 0.82);
      body.add(e);
    }
  }
  if (s.antennae) {
    for (const sx of [-0.1, 0.1]) {
      const a = new THREE.Group();
      a.position.set(sx, 0.26, 0.95);
      const seg1 = boneBetween(new THREE.Vector3(0, 0, 0), new THREE.Vector3(sx * 2.6, 0.4, 0.34), 0.014, shellLight);
      const seg2 = boneBetween(new THREE.Vector3(sx * 2.6, 0.4, 0.34), new THREE.Vector3(sx * 4.5, 0.62, 0.86), 0.011, shellLight);
      a.add(seg1, seg2);
      body.add(a);
    }
  }

  // 8 legs
  type Leg = { up: THREE.Group; low: THREE.Group; phase: number; side: number };
  const legs: Leg[] = [];
  const zs = [0.42, 0.14, -0.14, -0.42];
  for (const side of [-1, 1]) {
    zs.forEach((z, i) => {
      const up = new THREE.Group();
      up.position.set(side * 0.5 * s.spread, 0.0, z);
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

  // fore-limb pair: pincers or scythes over the same shoulder + elbow bones
  type ForeLimb = { sh: THREE.Group; el: THREE.Group; jaw?: THREE.Group; side: number };
  const foreLimbs: ForeLimb[] = [];
  for (const side of [-1, 1]) {
    const sh = new THREE.Group();
    sh.position.set(side * 0.5 * s.slim, 0.0, 0.8);
    const upper = limb(0.6, 0.09, shellDark);
    upper.pivot.rotation.x = -1.35; // reaching forward
    sh.add(upper.pivot);
    const el = new THREE.Group();
    el.position.y = -0.58;
    upper.pivot.add(el);
    const fore = limb(0.55, 0.085, shell);
    fore.pivot.rotation.x = 0.0;
    el.add(fore.pivot);
    if (s.fore === 'scythes') {
      // a long flat scythe instead of a hand
      const scythe = mesh(new THREE.ConeGeometry(0.09, 0.95, 6), blade);
      scythe.scale.set(0.32, 1, 1);
      scythe.position.set(-side * 0.1, -1.0, 0.06);
      scythe.rotation.x = 2.5 - side * 0.1;
      el.add(scythe);
      for (let i = 0; i < 3; i++) {
        const tooth = mesh(new THREE.ConeGeometry(0.022, 0.09, 4), blade);
        tooth.position.set(-side * 0.16, -1.25 + i * 0.22, 0.1 - i * 0.03);
        tooth.rotation.z = side * 1.4;
        el.add(tooth);
      }
      foreLimbs.push({ sh, el, side });
    } else {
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
      foreLimbs.push({ sh, el, jaw, side });
    }
    body.add(sh);
  }

  // wing cases (mantis)
  type Wing = { g: THREE.Group; side: number };
  let wingCases: Wing[] = [];
  if (s.wings) {
    const wingMat = std(new THREE.Color(color).multiplyScalar(1.9).getHex(), 0.25, 0.35);
    mats.push(wingMat);
    for (const side of [-1, 1]) {
      const wc = new THREE.Group();
      wc.position.set(side * 0.16, 0.24, -0.05);
      const wm = mesh(new THREE.BoxGeometry(0.32, 0.05, 0.95), wingMat);
      wm.position.set(side * 0.19, 0.02, -0.28);
      wm.rotation.z = side * 0.16;
      wc.add(wm);
      body.add(wc);
      wingCases.push({ g: wc, side });
    }
  }

  // rear chain: venom sting (scorpion) or raised abdomen (mantis)
  const NSEG = s.tail === 'sting' ? 6 : 5;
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
  if (s.tail === 'sting') {
    const stingBase = mesh(new THREE.SphereGeometry(0.2, 10, 8), venom);
    stingBase.position.y = 0.6;
    const sting = mesh(new THREE.ConeGeometry(0.1, 0.45, 8), venom);
    sting.position.y = 0.9;
    parent.add(stingBase, sting);
  } else {
    const tip = mesh(new THREE.SphereGeometry(0.15, 10, 8), shellDark);
    tip.position.y = 0.62;
    parent.add(tip);
    for (const sx of [-0.07, 0.07]) {
      const cercus = mesh(new THREE.ConeGeometry(0.035, 0.3, 5), shellLight);
      cercus.position.set(sx, 0.72, 0.04);
      cercus.rotation.x = -0.4;
      parent.add(cercus);
    }
  }

  const tailAng = new Array(NSEG).fill(0) as number[];
  const cur = { sink: 0, rise: 0, claw: 0, jaw: 0.1, tilt: 0, wing: 0, spin: 0, tuck: 0 };
  const tBase = s.tail === 'sting' ? { root: -0.35, curl: 0.52 } : { root: -0.22, curl: 0.34 };

  return {
    root,
    update(p) {
      const idle = p.state === 'idle' || p.state === 'position';
      const id = p.attackId ?? '';
      let tRoot = tBase.root, tCurl = tBase.curl;
      let clawT = 0, jawT = 0.12, sinkT = 0, riseT = 0, tiltT = 0, wingT = 0.12, spinT = 0, tuckT = 0;

      if (idle) {
        tRoot = tBase.root + Math.sin(p.t * 1.6) * 0.08;
        tCurl = tBase.curl + Math.sin(p.t * 1.6 + 1) * 0.05;
        jawT = 0.18 + Math.sin(p.t * 2.2) * 0.1;
      } else if (p.state === 'windup') {
        const e = p.windupP;
        if (id === 'stinger') { tRoot = lerp(tBase.root, -0.9, e); tCurl = lerp(tBase.curl, 0.28, e); riseT = 0.12 * e; tiltT = -0.12 * e; }
        else if (id === 'burrow') { sinkT = e; clawT = 0.8; jawT = 0.6; }
        else if (id === 'whirl') { clawT = e; riseT = 0.14 * e; wingT = e; jawT = 0.4 * e; tuckT = 0.3 * e; }
        else if (id === 'pounce') { sinkT = 0.12 * e; tuckT = 0.7 * e; clawT = 0.7 * e; wingT = e; jawT = 0.7 * e; }
        else if (id === 'shear' || id === 'shear_b') { clawT = e; jawT = 0.2 + 0.6 * e; tiltT = -0.08 * e; riseT = 0.1 * e; }
        else { clawT = e; jawT = 0.2 + 0.8 * e; tiltT = -0.06 * e; riseT = 0.08 * e; }
      } else if (p.state === 'active') {
        const e = p.activeP;
        if (id === 'stinger') { tRoot = 1.45; tCurl = 0.03; tiltT = 0.1; }
        else if (id === 'burrow') { sinkT = 1 - Math.min(1, e * 5); riseT = 0.15 * e; clawT = 1; jawT = 1; }
        else if (id === 'whirl') { clawT = 0.9; wingT = 1; riseT = 0.12; spinT = p.activeP * Math.PI * 2; jawT = 0.5; tuckT = 0.35; }
        else if (id === 'pounce') { riseT = 0.22; tuckT = 1.0; clawT = 0.3; jawT = 1; wingT = 0.6; }
        else if (id === 'shear' || id === 'shear_b') { clawT = -0.25; jawT = 0.1; tiltT = 0.12; }
        else { clawT = 0.5; jawT = 0.0; tiltT = 0.1; }
      } else if (p.state === 'recovery') {
        if (id === 'whirl') spinT = Math.PI * 2;
        jawT = 0.4;
      } else if (p.state === 'staggered' || p.state === 'paralyzed') {
        tRoot = tBase.root * 0.3; tCurl = 0.3; jawT = 0.5;
      }

      cur.sink = damp(cur.sink, sinkT, p.dt, 16);
      cur.rise = damp(cur.rise, riseT, p.dt, 10);
      cur.tuck = damp(cur.tuck, tuckT, p.dt, 14);
      cur.claw = damp(cur.claw, clawT, p.dt, s.fore === 'scythes' ? 26 : 12);
      cur.jaw = damp(cur.jaw, jawT, p.dt, 18);
      cur.tilt = damp(cur.tilt, tiltT, p.dt, 10);
      cur.wing = damp(cur.wing, wingT, p.dt, 12);
      // the whirl un-spins: a full turn is exactly 2*pi, so wrapping back to 0 is invisible
      if (p.state === 'active' && id === 'whirl') cur.spin = spinT;
      else cur.spin = damp(cur.spin, spinT, p.dt, 26);
      if (cur.spin > Math.PI * 1.5 && spinT === 0) cur.spin -= Math.PI * 2;
      root.rotation.y = cur.spin;

      body.position.y = 0.72 + cur.rise - cur.sink * 1.25 + (idle ? Math.sin(p.t * 1.8) * 0.01 : 0);
      body.rotation.x = cur.tilt;
      const fast = p.state === 'active' && (id === 'stinger' || id === 'shear' || id === 'shear_b') ? 28 : 11;
      for (let i = 0; i < NSEG; i++) {
        const target = i === 0 ? tRoot : tCurl;
        tailAng[i] = damp(tailAng[i], target, p.dt, fast);
        tailSegs[i].rotation.x = tailAng[i];
        if (s.tail === 'abdomen') tailSegs[i].rotation.z = Math.sin(p.t * 1.1 + i * 0.6) * 0.04;
      }
      foreLimbs.forEach((c) => {
        const open = cur.claw;
        if (c.jaw) {
          // pincers: raise, spread, snap the moving jaw
          c.sh.rotation.x = -open * 0.5;
          c.sh.rotation.z = c.side * (0.2 + Math.max(0, open) * 0.55);
          c.el.rotation.x = open * 0.5 + (idle ? Math.sin(p.t * 1.9 + c.side) * 0.1 : 0);
          c.jaw.rotation.z = c.side * cur.jaw * 1.3;
        } else {
          // scythes: raised wide on the windup, then snatched across
          c.sh.rotation.x = -0.25 - Math.max(0, open) * 0.95;
          c.sh.rotation.z = c.side * (0.45 + Math.max(0, open) * 0.85);
          c.el.rotation.x = open * 0.95 + (idle ? Math.sin(p.t * 1.9 + c.side) * 0.08 : 0);
        }
      });
      wingCases.forEach((w) => {
        w.g.rotation.z = -w.side * cur.wing * 0.85;
        w.g.rotation.x = cur.wing * 0.15;
      });

      legs.forEach((l) => {
        const a = Math.sin(p.gait + l.phase) * 0.4 * p.moving;
        const lift = Math.max(0, Math.sin(p.gait + l.phase)) * 0.35 * p.moving;
        l.up.rotation.x = damp(l.up.rotation.x, a + cur.tuck * 1.0, p.dt, 20);
        l.low.rotation.x = damp(l.low.rotation.x, -lift - cur.tuck * 0.4, p.dt, 20);
      });

      setGlow(mats, p.glowColor, p.glow * 0.5);
      venom.emissiveIntensity = 0.9 + p.glow * 0.7;
      eyeMat.color.setHex(p.glow > 0.05 ? 0xff2010 : glow);
    },
    dispose() {
      disposeRoot(root);
      texs.forEach((t) => t.dispose());
    },
  };
}

// ================================================================== DRAKES (bipedal wyvern)

export interface DrakeShape {
  /** Width slimness (storm drake 0.86). */
  slim: number;
  crest: 'fins' | 'spines';
  wing: 'broad' | 'sharp';
  tailTip: 'club' | 'fin';
  /** Ember drake: glowing furnace cracks on the chest. */
  glowCracks: boolean;
  skin: TexKind;
}

export const DRAKE_SHAPES: Record<string, DrakeShape> = {
  cinderdrake: { slim: 1, crest: 'fins', wing: 'broad', tailTip: 'club', glowCracks: true, skin: 'drakeScale' },
  stormdrake: { slim: 0.86, crest: 'spines', wing: 'sharp', tailTip: 'fin', glowCracks: false, skin: 'stormScale' },
};

/** Wing membrane fan: shoulder -> wrist -> three finger tips -> trailing root. */
function wingGeo(kind: 'broad' | 'sharp', side: number): THREE.BufferGeometry {
  const wrist: [number, number, number] = [0.62, 0.05, -0.05];
  const tips: [number, number, number][] = kind === 'broad'
    ? [[1.5, 0, -0.55], [1.38, 0, -1.1], [1.02, 0, -1.5]]
    : [[1.72, 0.03, -0.45], [1.46, 0, -1.0], [0.98, 0, -1.42]];
  const back: [number, number, number] = [0.12, 0, -1.15];
  const pts: [number, number, number][] = [[0, 0, 0], wrist, ...tips, back];
  const pos: number[] = [];
  for (const [x, y, z] of pts) pos.push(x * side, y, z);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex([0, 1, 2, 0, 2, 3, 0, 3, 4, 0, 4, 5]);
  g.computeVertexNormals();
  return g;
}

function buildDrake(color: number, glow: number, s: DrakeShape): Rig {
  const root = new THREE.Group();
  const texs: THREE.Texture[] = [];
  const bodyTex = skin(s.skin);
  texs.push(bodyTex);
  const hide = std(color, 0.85, 0.1);
  hide.map = bodyTex;
  const hideDark = std(new THREE.Color(color).multiplyScalar(0.55).getHex(), 0.85, 0.1);
  const hideLight = std(new THREE.Color(color).multiplyScalar(1.55).getHex(), 0.8, 0.15);
  const boneMat = std(0xd8cdb4, 0.55, 0.1);
  const crack = std(0x1c0d05, 0.6, 0, false);
  crack.emissive.setHex(glow);
  const mats = [hide, hideDark, hideLight, boneMat];
  const eyeMat = new THREE.MeshBasicMaterial({ color: glow });

  // ---- pelvis + legs (digitigrade)
  const hips = new THREE.Group();
  hips.position.y = 1.12;
  root.add(hips);
  const pelvis = mesh(new THREE.SphereGeometry(0.4, 14, 10), hideDark);
  pelvis.scale.set(1.15 * s.slim, 0.85, 1.1);
  pelvis.position.z = -0.12;
  hips.add(pelvis);

  type Leg = { hip: THREE.Group; knee: THREE.Group; ankle: THREE.Group; side: number };
  const legs: Leg[] = [];
  for (const side of [-1, 1]) {
    const hip = new THREE.Group();
    hip.position.set(side * 0.38 * s.slim, -0.08, 0.02);
    const thigh = limb(0.52, 0.15 * s.slim, hide);
    hip.add(thigh.pivot);
    const knee = new THREE.Group();
    knee.position.y = -0.5;
    thigh.pivot.add(knee);
    const shin = limb(0.48, 0.11, hideDark);
    knee.add(shin.pivot);
    const ankle = new THREE.Group();
    ankle.position.y = -0.46;
    knee.add(ankle);
    const foot = mesh(new THREE.BoxGeometry(0.18, 0.1, 0.42), hideDark);
    foot.position.set(0, -0.14, 0.14);
    ankle.add(foot);
    for (const tx of [-0.06, 0, 0.06]) {
      const toe = mesh(new THREE.ConeGeometry(0.035, 0.12, 5), boneMat);
      toe.position.set(tx, -0.18, 0.36);
      toe.rotation.x = Math.PI / 2.1;
      ankle.add(toe);
    }
    hip.rotation.x = 0.55;
    knee.rotation.x = -1.0;
    ankle.rotation.x = 0.45;
    hips.add(hip);
    legs.push({ hip, knee, ankle, side });
  }

  // ---- chest + belly
  const chest = new THREE.Group();
  chest.position.set(0, 0.26, 0.4);
  hips.add(chest);
  const keel = mesh(new THREE.SphereGeometry(0.48, 16, 12), hide);
  keel.scale.set(1.02 * s.slim, 0.92, 1.45);
  chest.add(keel);
  const belly = mesh(new THREE.SphereGeometry(0.36, 12, 8), hideLight);
  belly.scale.set(0.85 * s.slim, 0.62, 1.1);
  belly.position.set(0, -0.22, -0.05);
  chest.add(belly);
  if (s.glowCracks) {
    // furnace chest
    const crackDefs: [number, number, number, number, number][] = [
      [0, 0.05, 0.62, 0.07, 0.7], [-0.28, -0.08, 0.58, 0.06, 0.5], [0.26, 0.02, 0.6, 0.05, 0.45],
    ];
    crackDefs.forEach(([x, y, z, w, h], i) => {
      const c = mesh(new THREE.BoxGeometry(w, h, 0.05), crack);
      c.position.set(x, y, z);
      c.rotation.z = (i % 2 ? 1 : -1) * (0.25 + i * 0.1);
      c.castShadow = false;
      chest.add(c);
    });
  }

  // ---- neck (3 segments) + head
  const neckSegs: THREE.Group[] = [];
  const neckBase = [-0.62, -0.4, -0.28];
  let parent: THREE.Object3D = chest;
  for (let i = 0; i < 3; i++) {
    const seg = new THREE.Group();
    seg.position.set(0, i === 0 ? 0.32 : 0.34, i === 0 ? 0.55 : 0);
    const m = mesh(new THREE.CapsuleGeometry(0.19 - i * 0.02, 0.3, 4, 8), i === 0 ? hide : hide);
    m.position.y = 0.14;
    seg.add(m);
    if (s.crest === 'fins') {
      const fin = mesh(rockGeo(0.14, 70 + i * 3), boneMat);
      fin.scale.set(0.18, 1, 0.5);
      fin.position.set(0, 0.24, -0.16);
      fin.rotation.x = -0.5;
      seg.add(fin);
    } else {
      const spine = mesh(new THREE.ConeGeometry(0.045, 0.26, 5), hideLight);
      spine.position.set(0, 0.26, -0.12);
      spine.rotation.x = -0.45;
      seg.add(spine);
    }
    parent.add(seg);
    neckSegs.push(seg);
    parent = seg;
  }
  const head = new THREE.Group();
  head.position.set(0, 0.34, 0.02);
  parent.add(head);
  const skull = mesh(new THREE.SphereGeometry(0.22, 14, 10), hide);
  skull.scale.set(0.9 * s.slim, 0.82, 1.2);
  head.add(skull);
  const snout = mesh(new THREE.BoxGeometry(0.15, 0.12, 0.32), hide);
  snout.position.set(0, 0.0, 0.28);
  head.add(snout);
  const brow = mesh(new THREE.BoxGeometry(0.26, 0.05, 0.14), hideDark);
  brow.position.set(0, 0.11, 0.22);
  head.add(brow);
  const jaw = new THREE.Group();
  jaw.position.set(0, -0.07, 0.05);
  const jawMesh = mesh(new THREE.BoxGeometry(0.12, 0.06, 0.3), hideDark);
  jawMesh.position.set(0, -0.01, 0.16);
  jaw.add(jawMesh);
  for (const sx of [-0.05, 0.05]) {
    const fang = mesh(new THREE.ConeGeometry(0.02, 0.08, 5), boneMat);
    fang.position.set(sx, 0.04, 0.26);
    fang.rotation.x = Math.PI;
    jaw.add(fang);
  }
  head.add(jaw);
  for (const sx of [-0.11, 0.11]) {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.04, 8, 8), eyeMat);
    eye.position.set(sx, 0.07, 0.18);
    head.add(eye);
  }
  // horns / crest
  if (s.crest === 'fins') {
    for (const sx of [-0.1, 0.1]) {
      const horn = mesh(rockGeo(0.12, 80 + sx * 10), boneMat);
      horn.scale.set(0.16, 0.7, 0.55);
      horn.position.set(sx, 0.16, -0.14);
      horn.rotation.x = -0.75;
      head.add(horn);
    }
  } else {
    for (const sx of [-0.07, 0.07]) {
      const horn = mesh(new THREE.ConeGeometry(0.035, 0.4, 5), boneMat);
      horn.position.set(sx, 0.2, -0.1);
      horn.rotation.x = -0.5;
      head.add(horn);
    }
    const spike = mesh(new THREE.ConeGeometry(0.04, 0.2, 5), hideLight);
    spike.position.set(0, 0.2, 0.02);
    head.add(spike);
  }

  // ---- tail (5 segments)
  const tailSegs: THREE.Group[] = [];
  const tailRoot = new THREE.Group();
  tailRoot.position.set(0, 0.08, -0.5);
  hips.add(tailRoot);
  let tp: THREE.Object3D = tailRoot;
  for (let i = 0; i < 5; i++) {
    const seg = new THREE.Group();
    seg.position.set(0, 0, i === 0 ? 0 : -0.48);
    const m = mesh(new THREE.CapsuleGeometry(0.14 - i * 0.018, 0.34, 4, 8), i % 2 ? hide : hideDark);
    m.rotation.x = Math.PI / 2;
    m.position.z = -0.24;
    seg.add(m);
    if (s.crest === 'spines') {
      const spine = mesh(new THREE.ConeGeometry(0.035, 0.22 - i * 0.02, 5), hideLight);
      spine.position.set(0, 0.14, -0.2);
      spine.rotation.x = -0.35;
      seg.add(spine);
    }
    tp.add(seg);
    tailSegs.push(seg);
    tp = seg;
  }
  if (s.tailTip === 'club') {
    const club = mesh(rockGeo(0.2, 91), boneMat);
    club.scale.set(1, 0.85, 1.15);
    club.position.z = -0.5;
    tp.add(club);
  } else {
    const fin = mesh(new THREE.ConeGeometry(0.12, 0.4, 6), hideLight);
    fin.scale.set(0.25, 1, 1);
    fin.position.set(0, 0.02, -0.52);
    fin.rotation.x = -Math.PI / 2.4;
    tp.add(fin);
  }

  // ---- wings
  type Wing = { g: THREE.Group; side: number };
  const wings: Wing[] = [];
  const membraneMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(color).multiplyScalar(0.55).getHex(),
    roughness: 0.9, metalness: 0, side: THREE.DoubleSide, flatShading: true,
    emissive: s.glowCracks ? 0x000000 : glow, emissiveIntensity: s.glowCracks ? 0 : 0.12,
  });
  for (const side of [-1, 1]) {
    const g = new THREE.Group();
    g.position.set(side * 0.42 * s.slim, 0.28, 0.08);
    const arm = boneBetween(new THREE.Vector3(0, 0, 0), new THREE.Vector3(side * 0.62, 0.05, -0.05), 0.07 * s.slim, hideDark);
    g.add(arm);
    const tips: [number, number, number][] = s.wing === 'broad'
      ? [[1.5, 0, -0.55], [1.38, 0, -1.1], [1.02, 0, -1.5]]
      : [[1.72, 0.03, -0.45], [1.46, 0, -1.0], [0.98, 0, -1.42]];
    for (const [x, y, z] of tips) {
      g.add(boneBetween(new THREE.Vector3(side * 0.62, 0.05, -0.05), new THREE.Vector3(side * x, y, z), 0.028, hide));
    }
    const mem = new THREE.Mesh(wingGeo(s.wing, side), membraneMat);
    mem.castShadow = false;
    mem.receiveShadow = true;
    g.add(mem);
    chest.add(g);
    wings.push({ g, side });
  }

  const cur = { rise: 0, lean: 0, twist: 0, neckX: 0, jaw: 0.06, tailSwing: 0, tailLift: 0, flap: 0, fold: 0.5, stretch: 0, crouch: 0 };

  return {
    root,
    update(p) {
      const idle = p.state === 'idle' || p.state === 'position';
      const id = p.attackId ?? '';
      const isSpit = id === 'ember_spit' || id === 'spark_spit';
      let riseT = 0, leanT = 0, twistT = 0, neckXT = 0, jawT = 0.06, tailSwT = 0, tailLiftT = 0, flapT = 0, foldT = 0.5, stretchT = 0, crouchT = 0;

      if (idle) {
        riseT = Math.sin(p.t * 1.4) * 0.02;
        neckXT = Math.sin(p.t * 0.9) * 0.06;
        jawT = 0.06 + Math.sin(p.t * 1.7) * 0.04;
        tailSwT = Math.sin(p.t * 1.1) * 0.12;
        flapT = Math.sin(p.t * 1.3) * 0.05;
      } else if (p.state === 'windup') {
        const e = p.windupP;
        if (id === 'pounce') {
          crouchT = 0.32 * e; neckXT = -0.42 * e; foldT = 0.5 - 0.35 * e; tailLiftT = 0.15 * e; flapT = 0.2 * e; jawT = 0.5 * e;
        } else if (id === 'sweep') {
          twistT = 0.55 * e; tailSwT = 0.85 * e; neckXT = -0.12 * e; jawT = 0.3 * e;
        } else if (isSpit) {
          riseT = 0.3 * e; leanT = -0.34 * e; neckXT = -0.55 * e; jawT = 0.75 * e; foldT = 0.5 - 0.4 * e; flapT = 0.25 * e;
        } else {
          crouchT = 0.2 * e; neckXT = -0.3 * e; jawT = 0.4 * e;
        }
      } else if (p.state === 'active') {
        const e = p.activeP;
        if (id === 'pounce') {
          stretchT = 1; riseT = 0.12; neckXT = 0.5; foldT = 0.1; flapT = Math.sin(e * Math.PI) * 1.1; jawT = 0.9; tailLiftT = -0.1;
        } else if (id === 'sweep') {
          twistT = -0.75; tailSwT = -1.25; leanT = 0.06; jawT = 0.25;
        } else if (isSpit) {
          riseT = -0.04; leanT = 0.2; neckXT = 0.55; jawT = 0.15; foldT = 0.1; flapT = 0.15;
        } else {
          neckXT = 0.3; jawT = 0.6;
        }
      } else if (p.state === 'recovery') {
        leanT = 0.08 * (1 - p.recoverP);
        jawT = 0.15;
      } else if (p.state === 'staggered' || p.state === 'paralyzed') {
        neckXT = 0.55; foldT = 1.05; tailLiftT = -0.25; leanT = 0.12; jawT = 0.35;
      }

      cur.rise = damp(cur.rise, riseT, p.dt, 10);
      cur.lean = damp(cur.lean, leanT, p.dt, 9);
      cur.twist = damp(cur.twist, twistT, p.dt, 12);
      cur.neckX = damp(cur.neckX, neckXT, p.dt, 14);
      cur.jaw = damp(cur.jaw, jawT, p.dt, 16);
      cur.tailSwing = damp(cur.tailSwing, tailSwT, p.dt, 12);
      cur.tailLift = damp(cur.tailLift, tailLiftT, p.dt, 10);
      cur.flap = damp(cur.flap, flapT, p.dt, 18);
      cur.fold = damp(cur.fold, foldT, p.dt, 10);
      cur.stretch = damp(cur.stretch, stretchT, p.dt, 24);
      cur.crouch = damp(cur.crouch, crouchT, p.dt, 12);

      const bob = idle ? Math.sin(p.t * 1.4) * 0.02 : Math.abs(Math.sin(p.gait)) * 0.06 * p.moving;
      hips.position.y = 1.12 + cur.rise - cur.crouch * 0.3 - cur.stretch * 0.08 - bob;
      chest.rotation.x = cur.lean;
      chest.rotation.y = cur.twist;

      // neck + head
      for (let i = 0; i < 3; i++) {
        neckSegs[i].rotation.x = neckBase[i] + cur.neckX * ((i + 1) / 3);
        neckSegs[i].rotation.y = -cur.twist * ((i + 1) / 4);
      }
      head.rotation.x = cur.neckX * 0.5;
      jaw.rotation.x = cur.jaw;

      // tail
      for (let i = 0; i < 5; i++) {
        tailSegs[i].rotation.y = cur.tailSwing * 0.3 + Math.sin(p.t * 1.2 + i * 0.5) * 0.03;
        tailSegs[i].rotation.x = 0.05 + cur.tailLift * 0.06 * (i + 1) - cur.stretch * 0.05;
      }

      // wings
      for (const w of wings) {
        w.g.rotation.z = w.side * cur.flap;
        w.g.rotation.y = w.side * cur.fold * 0.6;
        w.g.rotation.x = cur.lean * 0.4;
      }

      // legs: two-beat stalk; poses override the gait
      legs.forEach((l) => {
        const phase = l.side > 0 ? 0 : Math.PI;
        let hipT = Math.sin(p.gait + phase) * 0.5 * p.moving;
        let kneeT = -1.0 + Math.max(0, -Math.sin(p.gait + phase)) * 0.4 * p.moving;
        let ankleT = 0.45;
        if (cur.stretch > 0.1) { hipT = -0.95 * cur.stretch; kneeT = -0.3; ankleT = 0.25; }
        else if (cur.rise > 0.06) { hipT = -0.5 * cur.rise; kneeT = -0.75; ankleT = 0.35; }
        else if (cur.crouch > 0.1) { hipT = 0.75 * cur.crouch; kneeT = -1.35; ankleT = 0.7; }
        l.hip.rotation.x = damp(l.hip.rotation.x, hipT, p.dt, 16);
        l.knee.rotation.x = damp(l.knee.rotation.x, kneeT, p.dt, 16);
        l.ankle.rotation.x = damp(l.ankle.rotation.x, ankleT, p.dt, 16);
      });

      setGlow(mats, p.glowColor, p.glow * 0.45);
      for (const m of [crack, membraneMat]) {
        const isCrack = m === crack;
        m.emissive.setHex(p.glow > 0.05 && isCrack ? p.glowColor : isCrack ? glow : glow);
        m.emissiveIntensity = isCrack ? 0.9 + p.glow * 0.9 + Math.sin(p.t * 3) * 0.1 : Math.min(0.35, 0.12 + p.glow * 0.3);
      }
      eyeMat.color.setHex(p.glow > 0.05 ? 0xff2010 : glow);
    },
    dispose() {
      disposeRoot(root);
      texs.forEach((t) => t.dispose());
    },
  };
}

// ================================================================== entry point

/**
 * Builds the family rig for a species: the shared bone structure and animation set come from
 * `def.family`; the shapes over the bones, the colors and the skin texture come from the species id.
 */
export function buildRig(def: EnemyDef): Rig {
  switch (def.family) {
    case 'beast': return buildBeast(def.color, def.glow, BEAST_SHAPES[def.id] ?? BEAST_SHAPES.fangmaw);
    case 'insect': return buildInsect(def.color, def.glow, INSECT_SHAPES[def.id] ?? INSECT_SHAPES.venomtail);
    default: return buildDrake(def.color, def.glow, DRAKE_SHAPES[def.id] ?? DRAKE_SHAPES.cinderdrake);
  }
}
