/**
 * Visual feedback: pooled particles, slash arcs, dodge afterimages, shockwave rings,
 * telegraph indicators and hit flashes. All procedural — no assets.
 */
import * as THREE from 'three';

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
  ownsGeo?: boolean; // true when the geometry was created for this item only
}

export class Effects {
  private items: FxItem[] = [];
  private scene: THREE.Scene;

  // shared geometry/materials
  private sparkGeo = new THREE.SphereGeometry(0.05, 6, 6);
  private sparkMatWhite = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 1 });
  private sparkMatRed = new THREE.MeshBasicMaterial({ color: 0xff4a3d, transparent: true, opacity: 1 });
  private ghostGeo = new THREE.CapsuleGeometry(0.42, 0.95, 6, 12);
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

  /** Dodge afterimage: fading capsule ghost. */
  afterimage(pos: THREE.Vector3, rotY: number, lean: THREE.Euler): void {
    const mesh = new THREE.Mesh(this.ghostGeo, this.ghostMat.clone());
    mesh.position.copy(pos);
    mesh.rotation.y = rotY;
    mesh.rotation.x = lean.x;
    mesh.rotation.z = lean.z;
    this.push(mesh, 0.22, { scaleStart: 1, scaleEnd: 0.9, fadeCurve: (t) => 0.32 * (1 - t), ownsGeo: false });
  }

  /** Player slash crescent in front of the player (parametrized per weapon). */
  slash(
    pos: THREE.Vector3,
    rotY: number,
    opts?: { size?: number; color?: number; life?: number; span?: number; tilt?: number }
  ): void {
    const size = opts?.size ?? 1;
    const span = opts?.span ?? 2.2;
    const geo = new THREE.RingGeometry(0.55 * size, 1.05 * size, 24, 1, -span / 2, span);
    const mat = new THREE.MeshBasicMaterial({
      color: opts?.color ?? 0xffffff,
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
    mesh.rotation.z = rotY - Math.PI / 2 + (opts?.tilt ?? 0);
    this.push(mesh, opts?.life ?? 0.16, { scaleStart: 0.7, scaleEnd: 1.5, fadeCurve: (t) => 0.9 * (1 - t * t) });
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
      it.mesh.scale.setScalar(s);
      if (it.mat) it.mat.opacity = Math.max(it.fadeCurve ? it.fadeCurve(t) : 1 - t, 0);
    }
  }
}

interface TelegraphLayer { mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial }
interface TerminusLayer extends TelegraphLayer { dir: THREE.Vector3; length: number; base: THREE.Vector3 }

/**
 * Telegraph indicators — persistent meshes controlled by the enemy attack state
 * (unlike one-shot Fx).
 *
 * READABILITY LAYERS (all ramp with windup progress p):
 *   1. fill      — the exact hitbox shape, color shifts orange -> deep red
 *   2. edge      — bright outline ring on the zone border (arc / circle)
 *   3. shrink    — a ring contracting from 1.6x radius onto the zone edge
 *                  ("the ring closes = the hit lands")
 *   4. terminus  — line attacks get a crossbar at the travel end point
 *   5. pulse     — circle attacks get a pulsing center dot on the target spot
 *   6. strobe    — final 20% of windup flashes fast: GET OUT NOW
 */
export class Telegraphs {
  private scene: THREE.Scene;
  private current: {
    mesh: THREE.Mesh;
    mat: THREE.MeshBasicMaterial;
    type: 'arc' | 'line' | 'circle';
    radius: number;
    // extra readability layers
    edge?: TelegraphLayer;
    shrink?: TelegraphLayer;
    terminus?: TerminusLayer;
    pulse?: TelegraphLayer;
  } | null = null;
  private basePos = new THREE.Vector3();

  constructor(scene: THREE.Scene) {
    this.scene = scene;
  }

  private layer(color = 0xff2418, opacity = 0.5): TelegraphLayer {
    const mat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const mesh = new THREE.Mesh(new THREE.BufferGeometry(), mat);
    return { mesh, mat };
  }

  show(type: 'arc' | 'line' | 'circle', opts: { pos: THREE.Vector3; rotY: number; radius: number; arcSpanDeg?: number; length?: number; width?: number }): void {
    this.clear();
    this.basePos = opts.pos.clone();
    const mat = new THREE.MeshBasicMaterial({
      color: 0xff8c42,
      transparent: true,
      opacity: 0.0,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    let mesh: THREE.Mesh;
    if (type === 'arc') {
      const span = ((opts.arcSpanDeg ?? 170) * Math.PI) / 180;
      const geo = new THREE.RingGeometry(Math.max(opts.radius * 0.35, 0.2), opts.radius, 48, 1, -span / 2, span);
      mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(opts.pos.x, 0.024, opts.pos.z);
      mesh.rotation.x = -Math.PI / 2;
      // flat XY->XZ with Rx(-90deg) maps local angle 0 to world +X; sector
      // centered on heading requires a world-Y pre-rotation of (rotY - 90deg)
      mesh.rotation.z = opts.rotY - Math.PI / 2;
    } else if (type === 'line') {
      const geo = new THREE.PlaneGeometry(opts.width ?? 1.3, (opts.length ?? 4) + (opts.radius ?? 1));
      mesh = new THREE.Mesh(geo, mat);
      // plane XY -> lay flat on ground, pointing along rotY
      mesh.position.set(opts.pos.x, 0.024, opts.pos.z);
      mesh.rotation.x = -Math.PI / 2;
      mesh.rotation.z = opts.rotY + Math.PI;
      // offset forward so the strip starts at the enemy
      const fw = new THREE.Vector3(Math.sin(opts.rotY), 0, Math.cos(opts.rotY));
      mesh.position.addScaledVector(fw, ((opts.length ?? 4) + (opts.radius ?? 1)) / 2 - 0.2);
    } else {
      const geo = new THREE.RingGeometry(opts.radius - 0.09, opts.radius, 72);
      mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(opts.pos.x, 0.024, opts.pos.z);
      mesh.rotation.x = -Math.PI / 2;
      const fillGeo = new THREE.CircleGeometry(opts.radius - 0.12, 72);
      const fill = new THREE.Mesh(fillGeo, mat.clone());
      fill.position.set(opts.pos.x, 0.022, opts.pos.z);
      fill.rotation.x = -Math.PI / 2;
      mesh.add(fill);
    }
    this.scene.add(mesh);

    const radius = opts.radius;
    const extras: NonNullable<Telegraphs['current']> = { mesh, mat, type, radius };

    if (type === 'arc' || type === 'circle') {
      // bright edge ring on the zone border
      const edge = this.layer(0xff3b1e, 0.35);
      edge.mesh = new THREE.Mesh(new THREE.RingGeometry(radius - 0.05, radius + 0.05, 72), edge.mat);
      edge.mesh.position.set(opts.pos.x, 0.028, opts.pos.z);
      edge.mesh.rotation.x = -Math.PI / 2;
      this.scene.add(edge.mesh);
      extras.edge = edge;

      // contracting warning ring (closes onto the edge as the windup completes)
      const shrink = this.layer(0xff5a2c, 0.4);
      shrink.mesh = new THREE.Mesh(new THREE.RingGeometry(0.955, 1, 72), shrink.mat);
      shrink.mesh.position.set(opts.pos.x, 0.026, opts.pos.z);
      shrink.mesh.rotation.x = -Math.PI / 2;
      this.scene.add(shrink.mesh);
      extras.shrink = shrink;
    }

    if (type === 'line') {
      // travel terminus: a crossbar where the strike will END
      const terminus: TerminusLayer = { ...this.layer(0xff3b1e, 0.55), dir: new THREE.Vector3(0, 0, 1), length: 0, base: new THREE.Vector3() };
      const w = (opts.width ?? 1.3) * 1.1;
      terminus.mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, 0.22), terminus.mat);
      const dir = new THREE.Vector3(Math.sin(opts.rotY), 0, Math.cos(opts.rotY));
      terminus.mesh.position.copy(opts.pos).addScaledVector(dir, (opts.length ?? 4) + (opts.radius ?? 1) * 0.4);
      terminus.mesh.position.y = 0.03;
      terminus.mesh.rotation.x = -Math.PI / 2;
      terminus.mesh.rotation.z = opts.rotY + Math.PI;
      this.scene.add(terminus.mesh);
      terminus.dir = dir;
      terminus.length = (opts.length ?? 4) + (opts.radius ?? 1) * 0.4;
      terminus.base = opts.pos.clone();
      extras.terminus = terminus;
    }

    if (type === 'circle') {
      // pulsing center dot on the exact target spot
      const pulse = this.layer(0xff2418, 0.8);
      pulse.mesh = new THREE.Mesh(new THREE.CircleGeometry(0.28, 24), pulse.mat);
      pulse.mesh.position.set(opts.pos.x, 0.03, opts.pos.z);
      pulse.mesh.rotation.x = -Math.PI / 2;
      this.scene.add(pulse.mesh);
      extras.pulse = pulse;
    }

    this.current = extras;
  }

  /** Rotate an existing indicator (lunge re-aim during windup) without rebuilding geometry. */
  setRotation(rotY: number, length: number, radius: number): void {
    if (!this.current || this.current.type !== 'line') return;
    this.current.mesh.rotation.z = rotY + Math.PI;
    const fw = new THREE.Vector3(Math.sin(rotY), 0, Math.cos(rotY));
    this.current.mesh.position.set(this.basePos.x, 0.024, this.basePos.z).addScaledVector(fw, (length + radius) / 2 - 0.2);
    if (this.current.terminus) {
      this.current.terminus.mesh.position.copy(this.basePos).addScaledVector(fw, this.current.terminus.length);
      this.current.terminus.mesh.position.y = 0.03;
      this.current.terminus.mesh.rotation.z = rotY + Math.PI;
      this.current.terminus.dir = fw;
    }
  }

  /** p = windup progress 0..1 — color shift, opacity ramp, contracting ring, strobe. */
  progress(p: number): void {
    if (!this.current) return;
    const t = performance.now() / 1000;
    // pulse speeds up with progress; final 20% becomes a hard strobe
    const pulse = 0.5 + 0.5 * Math.sin(t * (16 + 34 * p));
    const strobe = p > 0.82 ? (0.5 + 0.5 * Math.sin(t * 55)) * p : 0;

    // 1. fill: orange -> deep red, brighter with progress
    const col = new THREE.Color(0xff8c42).lerp(new THREE.Color(0xff1414), Math.min(1, p * 1.25));
    this.current.mat.color.copy(col);
    this.current.mat.opacity = 0.07 + 0.3 * p + 0.1 * p * pulse + 0.18 * strobe;

    // 2. edge ring
    if (this.current.edge) {
      this.current.edge.mat.color.copy(col);
      this.current.edge.mat.opacity = 0.3 + 0.55 * p + 0.25 * strobe;
    }

    // 3. contracting warning ring: 1.62x -> 1.0x radius
    if (this.current.shrink) {
      const r = this.current.radius * (1.62 - 0.62 * Math.min(1, p * 1.05));
      this.current.shrink.mesh.scale.setScalar(r);
      this.current.shrink.mat.color.copy(col);
      this.current.shrink.mat.opacity = (0.22 + 0.5 * p) * (0.55 + 0.45 * pulse) + 0.3 * strobe;
    }

    // 4. line terminus crossbar
    if (this.current.terminus) {
      this.current.terminus.mat.color.copy(col);
      this.current.terminus.mat.opacity = 0.35 + 0.5 * p + 0.3 * strobe;
    }

    // 5. circle center pulse dot
    if (this.current.pulse) {
      this.current.pulse.mat.color.copy(col);
      this.current.pulse.mat.opacity = (0.45 + 0.5 * pulse) * (0.4 + 0.6 * p) + 0.3 * strobe;
      this.current.pulse.mesh.scale.setScalar(0.7 + 0.5 * pulse * (0.3 + p));
    }
  }

  /** Flash at execution moment, then the caller clears it. */
  flash(): void {
    if (!this.current) return;
    this.current.mat.opacity = 0.95;
    this.current.mat.color.setHex(0xff6a50);
    if (this.current.edge) {
      this.current.edge.mat.opacity = 0.95;
      this.current.edge.mat.color.setHex(0xff6a50);
    }
    if (this.current.shrink) {
      this.current.shrink.mat.opacity = 0.9;
      this.current.shrink.mesh.scale.setScalar(this.current.radius);
    }
    if (this.current.terminus) this.current.terminus.mat.opacity = 0.95;
    if (this.current.pulse) this.current.pulse.mat.opacity = 0.95;
  }

  clear(): void {
    if (!this.current) return;
    const meshes: THREE.Object3D[] = [this.current.mesh];
    if (this.current.edge) meshes.push(this.current.edge.mesh);
    if (this.current.shrink) meshes.push(this.current.shrink.mesh);
    if (this.current.terminus) meshes.push(this.current.terminus.mesh);
    if (this.current.pulse) meshes.push(this.current.pulse.mesh);
    for (const m of meshes) {
      this.scene.remove(m);
      m.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (mesh.geometry) mesh.geometry.dispose();
        const mat = mesh.material as THREE.Material | THREE.Material[] | undefined;
        if (Array.isArray(mat)) mat.forEach((x) => x.dispose());
        else if (mat) mat.dispose();
      });
    }
    this.current = null;
  }

  activeType(): 'arc' | 'line' | 'circle' | null {
    return this.current?.type ?? null;
  }
}
