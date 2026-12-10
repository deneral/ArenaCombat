/**
 * Player weapon models: low-poly sword, twin daggers and great sword built from three.js primitives.
 *
 * The capsule body stays a bare capsule; the weapon floats at its "hands". Weapons are NOT children of the
 * (squashed) body: placeWeapon() positions them from the body's resolved pose so they follow lean, tumble and
 * squash without being distorted by it. Model origin = grip center, blade along +Y.
 *
 * Elemental / status weapons get a tinted, softly glowing blade (tint = element or ailment color).
 */
import * as THREE from 'three';
import type { WeaponType } from './data';

/** Distance from the grip origin to the blade tip (m). */


/** One hand's transform in the BODY frame (+Z forward, right = -X), before the body pose is applied. */
export interface WeaponXf {
  x: number;
  y: number;
  z: number;
  rx: number;
  ry: number;
  rz: number;
  /** Extra whirl around the body's vertical axis (rotates both position and orientation). */
  spin: number;
  vis: number;
}

export interface WeaponRig {
  group: THREE.Group;
  main: THREE.Group;
  off: THREE.Group | null;
  type: WeaponType;
  dispose(): void;
}

interface BladeSpec {
  L: number; // blade length
  w: number; // blade width at the base
  t: number; // blade thickness
  grip: number; // grip length
  guardW: number;
  guardT: number;
  pommel: number; // pommel radius
  fuller: boolean;
}

const SPECS: Record<'sword' | 'dagger' | 'greatsword', BladeSpec> = {
  sword: { L: 1.05, w: 0.13, t: 0.042, grip: 0.24, guardW: 0.36, guardT: 0.055, pommel: 0.045, fuller: true },
  dagger: { L: 0.46, w: 0.075, t: 0.03, grip: 0.14, guardW: 0.18, guardT: 0.036, pommel: 0.034, fuller: false },
  greatsword: { L: 1.65, w: 0.25, t: 0.075, grip: 0.5, guardW: 0.62, guardT: 0.08, pommel: 0.07, fuller: true },
};

/** Distance from the grip origin to the blade tip (m). */
export const WEAPON_TIP: Record<WeaponType, number> = {
  sword: SPECS.sword.grip / 2 + SPECS.sword.guardT + SPECS.sword.L,
  dagger: SPECS.dagger.grip / 2 + SPECS.dagger.guardT + SPECS.dagger.L,
  greatsword: SPECS.greatsword.grip / 2 + SPECS.greatsword.guardT + SPECS.greatsword.L,
  spear: 1.45,
  whip: 1.15,
  bow: 0.85,
};

function bladeGeometry(w: number, L: number, t: number): THREE.ExtrudeGeometry {
  const s = new THREE.Shape();
  s.moveTo(-w / 2, 0);
  s.lineTo(w / 2, 0);
  s.lineTo(w * 0.46, L * 0.86);
  s.lineTo(0, L);
  s.lineTo(-w * 0.46, L * 0.86);
  s.closePath();
  const bevel = t * 0.3;
  const g = new THREE.ExtrudeGeometry(s, { depth: t, bevelEnabled: true, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 1 });
  g.translate(0, 0, -t / 2);
  return g;
}

/** Shared material palette for every hand-built weapon (bright satin steel — no env map in the arena). */
function mats(tint: number | null) {
  return {
    steel: new THREE.MeshStandardMaterial({
      color: 0xe4e9f0, metalness: 0.3, roughness: 0.38,
      emissive: tint ?? 0x232b36, emissiveIntensity: tint ? 0.6 : 0.5,
    }),
    brass: new THREE.MeshStandardMaterial({ color: 0xc9a050, metalness: 0.35, roughness: 0.45, emissive: 0x2a1f0a, emissiveIntensity: 0.5 }),
    leather: new THREE.MeshStandardMaterial({ color: 0x2f2119, roughness: 0.92, metalness: 0 }),
    dark: new THREE.MeshStandardMaterial({ color: 0x8e949e, metalness: 0.3, roughness: 0.5 }),
  };
}

function meshAt(geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number, parent: THREE.Object3D): THREE.Mesh {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  m.castShadow = true;
  parent.add(m);
  return m;
}

/** Off-hand buckler: round steel disc, brass rim, steel boss. Origin = disc center, facing +Z. */
function buildShield(): THREE.Group {
  const g = new THREE.Group();
  const M = mats(null);
  const disc = meshAt(new THREE.CylinderGeometry(0.3, 0.3, 0.045, 18), M.steel, 0, 0, 0, g);
  disc.rotation.x = Math.PI / 2; // axis along Z: the face points forward
  meshAt(new THREE.TorusGeometry(0.3, 0.024, 8, 28), M.brass, 0, 0, 0.01, g); // rim
  meshAt(new THREE.SphereGeometry(0.085, 12, 10), M.dark, 0, 0, 0.045, g); // boss
  meshAt(new THREE.BoxGeometry(0.16, 0.07, 0.06), M.leather, 0, 0, -0.05, g); // hand strap
  return g;
}

/** Long spear: ash shaft, brass collar, leaf head, butt spike. Origin = grip center, head along +Y. */
function buildSpear(tint: number | null): THREE.Group {
  const g = new THREE.Group();
  const M = mats(tint);
  meshAt(new THREE.CylinderGeometry(0.026, 0.026, 2.1, 10), M.dark, 0, 0, 0, g); // shaft
  meshAt(new THREE.CylinderGeometry(0.033, 0.033, 0.34, 10), M.leather, 0, 0, 0, g); // grip wrap
  meshAt(new THREE.CylinderGeometry(0.04, 0.04, 0.06, 10), M.brass, 0, 1.07, 0, g); // collar
  meshAt(bladeGeometry(0.085, 0.34, 0.03), M.steel, 0, 1.1, 0, g); // leaf head
  const butt = meshAt(new THREE.ConeGeometry(0.03, 0.1, 8), M.brass, 0, -1.06, 0, g); // butt spike
  butt.rotation.x = Math.PI;
  if (tint !== null) {
    const glow = new THREE.Mesh(
      bladeGeometry(0.13, 0.37, 0.06),
      new THREE.MeshBasicMaterial({ color: tint, transparent: true, opacity: 0.26, blending: THREE.AdditiveBlending, depthWrite: false }),
    );
    glow.position.y = 1.09;
    g.add(glow);
  }
  return g;
}

/** Chain whip: leather handle, hanging lash of shrinking links, steel barb. Origin = grip center, lash along +Y. */
function buildWhip(tint: number | null): THREE.Group {
  const g = new THREE.Group();
  const M = mats(tint);
  meshAt(new THREE.CylinderGeometry(0.03, 0.026, 0.24, 10), M.leather, 0, 0, 0, g); // handle
  meshAt(new THREE.SphereGeometry(0.036, 10, 8), M.brass, 0, -0.14, 0, g); // pommel
  // the lash: links shrink along a gentle S-curve so a static mesh still reads as a moving whip
  const LINKS = 8;
  for (let i = 0; i < LINKS; i++) {
    const f = i / (LINKS - 1);
    const y = 0.13 + f * 0.92;
    const x = Math.sin(f * 4.2) * 0.05 * (1 - f * 0.6);
    const r = 0.042 * (1 - f * 0.55);
    const link = meshAt(new THREE.TorusGeometry(r, 0.011, 6, 10), i % 2 ? M.dark : M.steel, x, y, 0, g);
    link.rotation.y = (i % 2 ? 1 : 0.7) + f * 0.6;
  }
  const barb = meshAt(new THREE.OctahedronGeometry(0.05), M.steel, Math.sin(4.2) * 0.02, 1.1, 0, g); // steel barb
  barb.rotation.z = 0.4;
  if (tint !== null) {
    barb.material = new THREE.MeshStandardMaterial({ color: 0xe4e9f0, metalness: 0.3, roughness: 0.38, emissive: tint, emissiveIntensity: 0.7 });
  }
  return g;
}

/** Recurve longbow. +Y = limbs, +Z = toward the target; the string sits behind the grip (-Z). */
function buildBow(tint: number | null): THREE.Group {
  const g = new THREE.Group();
  const M = mats(tint);
  const wood = new THREE.MeshStandardMaterial({ color: 0x8a4f24, roughness: 0.55, emissive: tint ?? 0x1c0d04, emissiveIntensity: tint ? 0.3 : 0.5 });
  const horn = new THREE.MeshStandardMaterial({ color: 0xe8dcc0, roughness: 0.4 });
  const V = (y: number, z: number) => new THREE.Vector3(0, y, z);
  meshAt(new THREE.CylinderGeometry(0.034, 0.034, 0.18, 12), M.leather, 0, 0, 0, g);
  for (const y of [-0.1, 0.1]) meshAt(new THREE.CylinderGeometry(0.042, 0.042, 0.035, 12), M.brass, 0, y, 0, g);
  const limbs = [1, -1].map((s) => {
    const limb = new THREE.Group();
    limb.position.y = s * 0.11;
    const curve = new THREE.CatmullRomCurve3([V(0, 0), V(s * 0.22, 0.02), V(s * 0.48, -0.07), V(s * 0.68, -0.17), V(s * 0.8, -0.13), V(s * 0.86, -0.07)]);
    // flat, tapering limb: five tube slices of shrinking width
    for (let i = 0; i < 5; i++) {
      const part = new THREE.CatmullRomCurve3(Array.from({ length: 5 }, (_, j) => curve.getPoint((i + j / 4) / 5)));
      const m = meshAt(new THREE.TubeGeometry(part, 6, 0.026 - i * 0.0036, 8), i === 4 ? horn : wood, 0, 0, 0, limb);
      m.scale.x = 1.7;
    }
    meshAt(new THREE.SphereGeometry(0.017, 8, 6), M.brass, 0, s * 0.86, -0.07, limb);
    g.add(limb);
    return limb;
  });
  const halves = [0, 1].map(() => meshAt(new THREE.CylinderGeometry(0.004, 0.004, 1, 5), horn, 0, 0, 0, g));
  const arrow = buildArrow(tint);
  arrow.scale.set(1.3, 1.3, 1.3);
  g.add(arrow);
  const glowMat = new THREE.MeshBasicMaterial({ color: 0xffc233, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
  const glow = new THREE.Mesh(new THREE.SphereGeometry(0.07, 12, 8), glowMat);
  const halo = new THREE.Mesh(new THREE.TorusGeometry(0.15, 0.012, 6, 32, Math.PI * 1.6), glowMat);
  g.add(glow, halo);

  /** draw 0..1 pulls the string and flexes the limbs; level 1 = glowing head, 2 = red head + spinning halo. */
  g.userData.setDraw = (draw: number, level: number, time: number) => {
    const bend = 0.2 * draw;
    limbs[0].rotation.x = -bend;
    limbs[1].rotation.x = bend;
    const tipY = 0.11 + 0.86 * Math.cos(bend) - 0.07 * Math.sin(bend);
    const tipZ = -0.86 * Math.sin(bend) - 0.07 * Math.cos(bend);
    const nockZ = tipZ - draw * 0.34;
    halves.forEach((h, i) => {
      const s = i ? -1 : 1;
      const d = V(s * tipY, tipZ - nockZ);
      h.scale.y = d.length();
      h.position.set(0, (s * tipY) / 2, (tipZ + nockZ) / 2);
      h.quaternion.setFromUnitVectors(V(1, 0), d.normalize());
    });
    arrow.visible = draw > 0;
    arrow.position.z = nockZ + 0.39;
    glow.visible = level >= 0;
    halo.visible = level >= 1;
    glow.position.z = halo.position.z = nockZ + 0.85;
    glowMat.color.setHex(level >= 1 ? 0xff4a20 : 0xffc233);
    glow.scale.setScalar((level >= 1 ? 1.5 : 1) * (1 + 0.2 * Math.sin(time * 14)));
    halo.rotation.z = time * 9;
  };
  g.userData.setDraw(0, -1, 0);
  return g;
}

/** Arrow projectile mesh: thin shaft, steel head, three fletch vanes. Points along +Z (its travel direction). */
export function buildArrow(tint: number | null): THREE.Group {
  const g = new THREE.Group();
  const M = mats(tint);
  meshAt(new THREE.CylinderGeometry(0.011, 0.011, 0.6, 8), M.dark, 0, 0, 0, g).rotation.x = Math.PI / 2; // shaft
  meshAt(new THREE.ConeGeometry(0.028, 0.1, 8), tint !== null ? new THREE.MeshStandardMaterial({ color: 0xe4e9f0, metalness: 0.3, roughness: 0.38, emissive: tint, emissiveIntensity: 0.8 }) : M.steel, 0, 0, 0.34, g); // head
  for (let i = 0; i < 3; i++) {
    const v = meshAt(new THREE.BoxGeometry(0.012, 0.07, 0.1), M.leather, 0, 0, -0.24, g);
    v.rotation.z = (i / 3) * Math.PI * 2;
    v.position.set(Math.sin((i / 3) * Math.PI * 2) * 0.02, Math.cos((i / 3) * Math.PI * 2) * 0.02, -0.24);
  }
  return g;
}

/** Blade weapons built from a BladeSpec (sword, dagger, great sword). Model origin = grip center, blade along +Y. */
function buildOne(type: 'sword' | 'dagger' | 'greatsword', tint: number | null): THREE.Group {
  const sp = SPECS[type];
  const g = new THREE.Group();

  const { steel, brass, leather, dark } = mats(tint);

  const add = (geo: THREE.BufferGeometry, mat: THREE.Material, y: number): THREE.Mesh => {
    const m = new THREE.Mesh(geo, mat);
    m.position.y = y;
    m.castShadow = true;
    g.add(m);
    return m;
  };

  const gripR = type === 'greatsword' ? 0.032 : type === 'dagger' ? 0.02 : 0.026;
  add(new THREE.CylinderGeometry(gripR, gripR, sp.grip, 10), leather, 0);
  add(new THREE.SphereGeometry(sp.pommel, 10, 8), brass, -sp.grip / 2 - sp.pommel * 0.6);
  const guardY = sp.grip / 2 + sp.guardT / 2;
  add(new THREE.BoxGeometry(sp.guardW, sp.guardT, sp.t * 3.2), brass, guardY);

  const bladeY = sp.grip / 2 + sp.guardT;
  add(bladeGeometry(sp.w, sp.L, sp.t), steel, bladeY);
  if (sp.fuller) {
    const f = add(new THREE.BoxGeometry(sp.w * 0.18, sp.L * 0.62, sp.t * 1.5), dark, bladeY + sp.L * 0.4);
    f.castShadow = false;
  }

  if (tint !== null) {
    // soft additive aura hugging the blade
    const glow = new THREE.Mesh(
      bladeGeometry(sp.w * 1.7, sp.L * 1.04, sp.t * 2.4),
      new THREE.MeshBasicMaterial({ color: tint, transparent: true, opacity: 0.26, blending: THREE.AdditiveBlending, depthWrite: false }),
    );
    glow.position.y = bladeY - sp.L * 0.01;
    g.add(glow);
  }
  return g;
}

/** Build the weapon rig for a class. `tint` = element / ailment color (0xRRGGBB) or null for plain steel.
 *  Sword & Shield: main = blade, off = buckler. Daggers: twin blades. */
export function buildWeaponRig(type: WeaponType, tint: number | null): WeaponRig {
  const group = new THREE.Group();
  let main: THREE.Group;
  let off: THREE.Group | null = null;
  switch (type) {
    case 'dagger':
      main = buildOne('dagger', tint);
      off = buildOne('dagger', tint);
      break;
    case 'sword':
      main = buildOne('sword', tint);
      off = buildShield();
      break;
    case 'spear': main = buildSpear(tint); break;
    case 'whip': main = buildWhip(tint); break;
    case 'bow': main = buildBow(tint); break;
    default: main = buildOne(type, tint); break;
  }
  group.add(main);
  if (off) group.add(off);
  return {
    group, main, off, type,
    dispose() {
      group.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.geometry) m.geometry.dispose();
        const mat = m.material as THREE.Material | THREE.Material[] | undefined;
        if (Array.isArray(mat)) mat.forEach((x) => x.dispose());
        else mat?.dispose();
      });
      group.removeFromParent();
    },
  };
}

const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _v = new THREE.Vector3();

function place(obj: THREE.Object3D, xf: WeaponXf, body: { oy: number; sx: number; sy: number; sz: number }, bodyQ: THREE.Quaternion): void {
  const c = Math.cos(xf.spin);
  const s = Math.sin(xf.spin);
  const x = xf.x * body.sx;
  const y = xf.y * body.sy;
  const z = xf.z * body.sz;
  // whirl around the body's vertical axis, then follow the body's lean / tumble
  _v.set(x * c + z * s, y, -x * s + z * c).applyQuaternion(bodyQ);
  obj.position.set(_v.x, body.oy + _v.y, _v.z);
  _e.set(xf.rx, xf.ry + xf.spin, xf.rz, 'YXZ');
  _q.setFromEuler(_e);
  obj.quaternion.copy(bodyQ).multiply(_q);
  obj.visible = xf.vis > 0.5;
}

/** Position both hands from the resolved body pose. Rig lives under the player group (origin = body center). */
export function placeWeapon(
  rig: WeaponRig,
  body: { oy: number; sx: number; sy: number; sz: number },
  bodyQ: THREE.Quaternion,
  a: WeaponXf,
  b: WeaponXf,
): void {
  place(rig.main, a, body, bodyQ);
  if (rig.off) place(rig.off, b, body, bodyQ);
}

/** World-space blade tip of a hand (for tests / FX). Assumes `place` ran for `obj`. */
export function bladeTip(obj: THREE.Object3D, type: WeaponType, out = new THREE.Vector3()): THREE.Vector3 {
  return out.set(0, WEAPON_TIP[type], 0).applyQuaternion(obj.quaternion).add(obj.position);
}
