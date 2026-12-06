/**
 * Visual feedback: pooled particles, slash arcs, dodge afterimages, shockwave rings,
 * telegraph indicators and hit flashes. All procedural — no assets.
 */
import * as THREE from 'three';
import { CONFIG } from './config';

interface FxItem {
  mesh: THREE.Object3D;
  life: number;
  maxLife: number;
  vel?: THREE.Vector3;
  grav?: number;
  spin?: THREE.Vector3;
  scaleStart?: number;
  scaleEnd?: number;
  fadeCurve?: (t: number) => number;
  mat?: THREE.Material & { opacity: number };
  groundLock?: boolean;
  baseScale?: THREE.Vector3; // non-uniform base scale (the animated scale is multiplied onto it)
  ownsGeo?: boolean; // true when the geometry was created for this item only
}

export class Effects {
  private items: FxItem[] = [];
  private scene: THREE.Scene;

  // shared geometry/materials
  private sparkGeo = new THREE.SphereGeometry(0.05, 6, 6);
  private sparkMatWhite = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 1 });
  private sparkMatRed = new THREE.MeshBasicMaterial({ color: 0xff4a3d, transparent: true, opacity: 1 });
  private ghostGeo = new THREE.CapsuleGeometry(CONFIG.player.radius, CONFIG.player.capsuleHeight - 2 * CONFIG.player.radius, 6, 12);
  private puffGeo = new THREE.SphereGeometry(0.16, 8, 8);
  private puffMat = new THREE.MeshBasicMaterial({ color: 0xc9c6c0, transparent: true, opacity: 0.4, depthWrite: false });
  private ghostMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.35, depthWrite: false });

  constructor(scene: THREE.Scene) {
    this.scene = scene;
  }

  /** Small white impact sparks at a world point. */
  sparks(p: THREE.Vector3, count = 14, color: 'white' | 'red' = 'white'): void {
    for (let i = 0; i < count; i++) {
      const mesh = new THREE.Mesh(this.sparkGeo, (color === 'white' ? this.sparkMatWhite : this.sparkMatRed).clone());
      mesh.position.copy(p);
      const a = Math.random() * Math.PI * 2;
      const sp = 2.5 + Math.random() * 4.5;
      const el = 0.35 + Math.random() * 1.3;
      this.push(mesh, 0.32 + Math.random() * 0.2, {
        vel: new THREE.Vector3(Math.cos(a) * sp * 0.7, el, Math.sin(a) * sp * 0.7),
        grav: 10,
        scaleStart: 1,
        scaleEnd: 0.25,
        ownsGeo: false,
      });
    }
  }

  /** Dodge afterimage: a fading ghost of the animated body (keeps its tumble / squash). */
  afterimage(group: THREE.Object3D, body: THREE.Object3D): void {
    const mesh = new THREE.Mesh(this.ghostGeo, this.ghostMat.clone());
    mesh.position.set(group.position.x + body.position.x, group.position.y + body.position.y, group.position.z + body.position.z);
    mesh.quaternion.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, group.rotation.y).multiply(body.quaternion);
    this.push(mesh, 0.22, { scaleStart: 1, scaleEnd: 0.9, fadeCurve: (t) => 0.32 * (1 - t), ownsGeo: false, baseScale: body.scale.clone() });
  }

  /** Dust puffs kicked up at the player's feet; they drift against the travel direction. */
  dust(pos: THREE.Vector3, dirX: number, dirZ: number, count = 2): void {
    for (let i = 0; i < count; i++) {
      const mesh = new THREE.Mesh(this.puffGeo, this.puffMat.clone());
      mesh.position.set(pos.x + (Math.random() - 0.5) * 0.4, 0.1 + Math.random() * 0.1, pos.z + (Math.random() - 0.5) * 0.4);
      const sp = 0.8 + Math.random() * 1.2;
      this.push(mesh, 0.38 + Math.random() * 0.2, {
        vel: new THREE.Vector3(-dirX * sp + (Math.random() - 0.5) * 0.8, 0.5 + Math.random() * 0.5, -dirZ * sp + (Math.random() - 0.5) * 0.8),
        scaleStart: 0.5,
        scaleEnd: 1.6 + Math.random() * 0.8,
        fadeCurve: (t) => 0.4 * (1 - t),
        ownsGeo: false,
      });
    }
  }

  /** Player slash crescent in front of the player. */
  slash(pos: THREE.Vector3, rotY: number, scale = 1, tilt = 0): void {
    const geo = new THREE.RingGeometry(0.55 * scale, 1.05 * scale, 24, 1, -1.1, 2.2);
    const mat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.9,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.copy(pos);
    mesh.position.y = 1.05;
    mesh.rotation.x = -Math.PI / 2;
    mesh.rotation.z = rotY - Math.PI / 2;
    mesh.rotation.y = tilt;
    this.push(mesh, 0.16, { scaleStart: 0.7, scaleEnd: 1.5, fadeCurve: (t) => 0.9 * (1 - t * t) });
  }

  /** Expanding ground ring (shockwaves / perfect dodge ripple / slam). */
  ring(pos: THREE.Vector3, maxRadius: number, life: number, color = 0xffffff, from = 0.15): void {
    const geo = new THREE.RingGeometry(0.92, 1, 64);
    const mat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.copy(pos);
    mesh.position.y = 0.03;
    mesh.rotation.x = -Math.PI / 2;
    this.push(mesh, life, {
      scaleStart: from,
      scaleEnd: maxRadius,
      fadeCurve: (t) => 0.85 * (1 - t),
    });
  }

  /** Enemy melee trail arc during execution. */
  trailArc(pos: THREE.Vector3, rotY: number, radius: number, color = 0xff5a4a): void {
    const geo = new THREE.RingGeometry(radius * 0.45, radius, 26, 1, -0.9, 1.9);
    const mat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.55,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.copy(pos);
    mesh.position.y = 1.1;
    mesh.rotation.x = -Math.PI / 2;
    mesh.rotation.z = rotY - Math.PI / 2;
    this.push(mesh, 0.2, { scaleStart: 1, scaleEnd: 1.12, fadeCurve: (t) => 0.55 * (1 - t) });
  }

  /** Enemy glow flash sphere (impact moments). */
  flash(pos: THREE.Vector3, size: number, color = 0xff3b2f, life = 0.18): void {
    const geo = new THREE.SphereGeometry(size, 10, 10);
    const mat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.8,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.copy(pos);
    this.push(mesh, life, { scaleStart: 1.4, scaleEnd: 0.4, fadeCurve: (t) => 0.8 * (1 - t) });
  }

  private push(mesh: THREE.Object3D, life: number, opts: Partial<FxItem> = {}): void {
    this.scene.add(mesh);
    this.items.push({
      mesh,
      life: 0,
      maxLife: life,
      vel: opts.vel,
      grav: opts.grav,
      scaleStart: opts.scaleStart ?? 1,
      scaleEnd: opts.scaleEnd ?? 1,
      fadeCurve: opts.fadeCurve ?? ((t: number) => 1 - t),
      mat: (mesh as THREE.Mesh).material as THREE.Material & { opacity: number },
      spin: opts.spin,
      baseScale: opts.baseScale,
      ownsGeo: opts.ownsGeo ?? true,
    });
  }

  clear(): void {
    for (const it of this.items) {
      this.scene.remove(it.mesh);
      const m = (it.mesh as THREE.Mesh).material as THREE.Material | undefined;
      if (m) m.dispose();
      if (it.ownsGeo) {
        const g = (it.mesh as THREE.Mesh).geometry;
        if (g) g.dispose();
      }
    }
    this.items = [];
  }

  update(dt: number): void {
    for (let i = this.items.length - 1; i >= 0; i--) {
      const it = this.items[i];
      it.life += dt;
      const t = Math.min(it.life / it.maxLife, 1);
      if (t >= 1) {
        this.scene.remove(it.mesh);
        const m = (it.mesh as THREE.Mesh).material as THREE.Material | undefined;
        if (m) m.dispose();
        if (it.ownsGeo) {
          const g = (it.mesh as THREE.Mesh).geometry;
          if (g) g.dispose();
        }
        this.items.splice(i, 1);
        continue;
      }
      if (it.vel) {
        if (it.grav) it.vel.y -= it.grav * dt;
        it.mesh.position.addScaledVector(it.vel, dt);
        if (it.mesh.position.y < 0.05 && it.vel.y < 0) {
          it.mesh.position.y = 0.05;
          it.vel.y *= -0.35;
          it.vel.x *= 0.6;
          it.vel.z *= 0.6;
        }
      }
      if (it.spin) {
        it.mesh.rotation.x += it.spin.x * dt;
        it.mesh.rotation.y += it.spin.y * dt;
        it.mesh.rotation.z += it.spin.z * dt;
      }
      const s = it.scaleStart! + (it.scaleEnd! - it.scaleStart!) * t;
      if (it.baseScale) it.mesh.scale.copy(it.baseScale).multiplyScalar(s);
      else it.mesh.scale.setScalar(s);
      if (it.mat) it.mat.opacity = Math.max(it.fadeCurve ? it.fadeCurve(t) : 1 - t, 0);
    }
  }
}

/**
 * Telegraph indicators — persistent meshes controlled by the enemy attack state
 * (unlike one-shot Fx). Opacity pulses ramp up with windup progress.
 */
export class Telegraphs {
  private scene: THREE.Scene;
  private current: {
    group: THREE.Group;
    fill: THREE.Mesh;
    outline: THREE.Mesh;
    base: THREE.Mesh;
    mats: THREE.MeshBasicMaterial[];
    type: 'arc' | 'line' | 'circle';
  } | null = null;

  constructor(scene: THREE.Scene) {
    this.scene = scene;
  }

  private mat(opacity: number): THREE.MeshBasicMaterial {
    return new THREE.MeshBasicMaterial({
      color: 0xffb020,
      transparent: true,
      opacity,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
  }

  /**
   * Clear windup telegraph: a bright OUTLINE at the exact final hitbox size, a faint BASE tint of the
   * danger area, and an inner FILL that grows from the center/start to the full area as the windup
   * progresses (amber -> red). When the fill reaches the outline the attack lands.
   * Geometry is built in the XZ plane around the group origin, which sits on the attack origin.
   */
  show(type: 'arc' | 'line' | 'circle', opts: { pos: THREE.Vector3; rotY: number; radius: number; arcSpanDeg?: number; length?: number; width?: number }): void {
    this.clear();
    const group = new THREE.Group();
    const mFill = this.mat(0.5);
    const mOut = this.mat(0.95);
    const mBase = this.mat(0.14);
    let fill: THREE.Mesh, outline: THREE.Mesh, base: THREE.Mesh;

    if (type === 'arc') {
      const span = ((opts.arcSpanDeg ?? 170) * Math.PI) / 180;
      // RingGeometry/CircleGeometry live in XY; rotate flat so local angle 0 -> world +X, sector centered on heading
      const mk = (geo: THREE.BufferGeometry, m: THREE.Material) => {
        const mesh = new THREE.Mesh(geo, m);
        mesh.rotation.x = -Math.PI / 2;
        mesh.rotation.z = opts.rotY - Math.PI / 2;
        return mesh;
      };
      base = mk(new THREE.CircleGeometry(opts.radius, 48, -span / 2, span), mBase);
      fill = mk(new THREE.CircleGeometry(opts.radius, 48, -span / 2, span), mFill);
      outline = mk(new THREE.RingGeometry(opts.radius - 0.1, opts.radius, 48, 1, -span / 2, span), mOut);
      // radial edges so the cone reads clearly
      const edge = (sign: number) => {
        const w = new THREE.Mesh(new THREE.PlaneGeometry(opts.radius, 0.08), mOut);
        w.position.set(Math.cos(sign * span / 2) * opts.radius / 2, Math.sin(sign * span / 2) * opts.radius / 2, 0);
        w.rotation.z = sign * span / 2;
        outline.add(w);
      };
      edge(1);
      edge(-1);
    } else if (type === 'line') {
      const len = opts.length ?? 4;
      const w = opts.width ?? 1.3;
      const mk = (geo: THREE.BufferGeometry, m: THREE.Material) => {
        geo.translate(0, len / 2, 0); // start at the origin, extend along local +Y
        const mesh = new THREE.Mesh(geo, m);
        mesh.rotation.x = -Math.PI / 2; // local +Y -> world -Z
        return mesh;
      };
      base = mk(new THREE.PlaneGeometry(w, len), mBase);
      fill = mk(new THREE.PlaneGeometry(w, len), mFill);
      const o = new THREE.Group() as unknown as THREE.Mesh;
      for (const sx of [-1, 1]) {
        const g = new THREE.PlaneGeometry(0.1, len);
        g.translate(sx * w / 2, len / 2, 0);
        o.add(new THREE.Mesh(g, mOut));
      }
      const tipG = new THREE.PlaneGeometry(w + 0.1, 0.12);
      tipG.translate(0, len, 0);
      o.add(new THREE.Mesh(tipG, mOut));
      o.rotation.x = -Math.PI / 2;
      outline = o;
      group.rotation.y = opts.rotY + Math.PI; // local -Z -> heading
    } else {
      base = new THREE.Mesh(new THREE.CircleGeometry(opts.radius, 72), mBase);
      fill = new THREE.Mesh(new THREE.CircleGeometry(opts.radius, 72), mFill);
      outline = new THREE.Mesh(new THREE.RingGeometry(opts.radius - 0.12, opts.radius, 72), mOut);
      for (const m of [base, fill, outline]) m.rotation.x = -Math.PI / 2;
      // crosshair so a ground-target mark is unmistakable
      const cross = new THREE.Group() as unknown as THREE.Mesh;
      for (const a of [0, Math.PI / 2]) {
        const bar = new THREE.Mesh(new THREE.PlaneGeometry(opts.radius * 2, 0.07), mOut);
        bar.rotation.z = a;
        cross.add(bar);
      }
      outline.add(cross);
    }
    base.position.y = 0.02;
    fill.position.y = 0.03;
    outline.position.y = 0.04;
    group.add(base, fill, outline);
    group.position.set(opts.pos.x, 0, opts.pos.z);
    this.scene.add(group);
    this.current = { group, fill, outline, base, mats: [mFill, mOut, mBase], type };
    this.progress(0);
  }

  /** p = windup progress 0..1 — fill grows, color shifts amber -> red, pulse speeds up near the end. */
  progress(p: number): void {
    const c = this.current;
    if (!c) return;
    const s = Math.max(0.02, p);
    if (c.type === 'line') c.fill.scale.set(1, s, 1);
    else c.fill.scale.set(s, s, 1);
    const color = new THREE.Color(0xffb020).lerp(new THREE.Color(0xff1808), Math.min(1, p * 1.25));
    const pulseRate = 6 + p * 22;
    const pulse = 0.5 + 0.5 * Math.sin(performance.now() / 1000 * pulseRate);
    const last = p > 0.82 ? 0.35 + 0.4 * pulse : 0; // final-moments strobe
    c.mats[0].color.copy(color);
    c.mats[1].color.copy(color);
    c.mats[2].color.copy(color);
    c.mats[0].opacity = 0.32 + 0.3 * p + last * 0.4;
    c.mats[1].opacity = 0.7 + 0.25 * pulse;
    c.mats[2].opacity = 0.12 + 0.1 * p;
  }

  /** Flash white-hot at the execution moment; the caller clears it shortly after. */
  flash(): void {
    const c = this.current;
    if (!c) return;
    c.fill.scale.set(1, 1, 1);
    for (const m of c.mats) {
      m.color.setHex(0xffe8d8);
      m.opacity = 0.95;
    }
  }

  /** Kept for API compatibility (aim no longer tracks — it is locked at windup start). */
  setRotation(): void {
    /* aim is locked */
  }

  clear(): void {
    if (!this.current) return;
    this.scene.remove(this.current.group);
    this.current.group.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.geometry) m.geometry.dispose();
    });
    for (const m of this.current.mats) m.dispose();
    this.current = null;
  }

  activeType(): 'arc' | 'line' | 'circle' | null {
    return this.current?.type ?? null;
  }
}
