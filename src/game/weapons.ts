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

const SPECS: Record<WeaponType, BladeSpec> = {
  sword: { L: 1.05, w: 0.13, t: 0.042, grip: 0.24, guardW: 0.36, guardT: 0.055, pommel: 0.045, fuller: true },
  dagger: { L: 0.46, w: 0.075, t: 0.03, grip: 0.14, guardW: 0.18, guardT: 0.036, pommel: 0.034, fuller: false },
  greatsword: { L: 1.65, w: 0.25, t: 0.075, grip: 0.5, guardW: 0.62, guardT: 0.08, pommel: 0.07, fuller: true },
};

/** Distance from the grip origin to the blade tip (m). */
export const WEAPON_TIP: Record<WeaponType, number> = {
  sword: SPECS.sword.grip / 2 + SPECS.sword.guardT + SPECS.sword.L,
  dagger: SPECS.dagger.grip / 2 + SPECS.dagger.guardT + SPECS.dagger.L,
  greatsword: SPECS.greatsword.grip / 2 + SPECS.greatsword.guardT + SPECS.greatsword.L,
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

function buildOne(type: WeaponType, tint: number | null): THREE.Group {
  const sp = SPECS[type];
  const g = new THREE.Group();

  const steel = new THREE.MeshStandardMaterial({
    // no environment map in the arena, so full metal would render black: keep it a bright, slightly satin steel
    color: 0xe4e9f0, metalness: 0.3, roughness: 0.38,
    emissive: tint ?? 0x232b36, emissiveIntensity: tint ? 0.6 : 0.5,
  });
  const brass = new THREE.MeshStandardMaterial({ color: 0xc9a050, metalness: 0.35, roughness: 0.45, emissive: 0x2a1f0a, emissiveIntensity: 0.5 });
  const leather = new THREE.MeshStandardMaterial({ color: 0x2f2119, roughness: 0.92, metalness: 0 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x8e949e, metalness: 0.3, roughness: 0.5 });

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

/** Build the weapon rig for a class. `tint` = element / ailment color (0xRRGGBB) or null for plain steel. */
export function buildWeaponRig(type: WeaponType, tint: number | null): WeaponRig {
  const group = new THREE.Group();
  const main = buildOne(type, tint);
  group.add(main);
  let off: THREE.Group | null = null;
  if (type === 'dagger') {
    off = buildOne(type, tint);
    group.add(off);
  }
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
