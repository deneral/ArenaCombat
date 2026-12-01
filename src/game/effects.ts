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

  /** Player slash crescent in front of the player. */
  slash(pos: THREE.Vector3, rotY: number): void {
    const geo = new THREE.RingGeometry(0.55, 1.05, 24, 1, -1.1, 2.2);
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

/**
 * Telegraph indicators — persistent meshes controlled by the enemy attack state
 * (unlike one-shot Fx). Opacity pulses ramp up with windup progress.
 */
export class Telegraphs {
  private scene: THREE.Scene;
  private current: {
    mesh: THREE.Mesh;
    mat: THREE.MeshBasicMaterial;
    type: 'arc' | 'line' | 'circle';
  } | null = null;
  private basePos = new THREE.Vector3();

  constructor(scene: THREE.Scene) {
    this.scene = scene;
  }

  show(type: 'arc' | 'line' | 'circle', opts: { pos: THREE.Vector3; rotY: number; radius: number; arcSpanDeg?: number; length?: number; width?: number }): void {
    this.clear();
    this.basePos = opts.pos.clone();
    const mat = new THREE.MeshBasicMaterial({
      color: 0xff2418,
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
    this.current = { mesh, mat, type };
  }

  /** Rotate an existing indicator (lunge aim tracking) without rebuilding geometry. */
  setRotation(rotY: number, length: number, radius: number): void {
    if (!this.current || this.current.type !== 'line') return;
    this.current.mesh.rotation.z = rotY + Math.PI;
    const fw = new THREE.Vector3(Math.sin(rotY), 0, Math.cos(rotY));
    this.current.mesh.position.set(this.basePos.x, 0.024, this.basePos.z).addScaledVector(fw, (length + radius) / 2 - 0.2);
  }

  /** p = windup progress 0..1 — glow + opacity ramp. */
  progress(p: number): void {
    if (!this.current) return;
    const base = 0.1 + 0.32 * p;
    const pulse = 0.5 + 0.5 * Math.sin(performance.now() / 90);
    this.current.mat.opacity = base + 0.14 * p * pulse;
  }

  /** Flash at execution moment, then the caller clears it. */
  flash(): void {
    if (!this.current) return;
    this.current.mat.opacity = 0.95;
    this.current.mat.color.setHex(0xff6a50);
  }

  clear(): void {
    if (!this.current) return;
    this.scene.remove(this.current.mesh);
    this.current.mesh.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.geometry) m.geometry.dispose();
      const mat = m.material as THREE.Material | THREE.Material[] | undefined;
      if (Array.isArray(mat)) mat.forEach((x) => x.dispose());
      else if (mat) mat.dispose();
    });
    this.current = null;
  }

  activeType(): 'arc' | 'line' | 'circle' | null {
    return this.current?.type ?? null;
  }
}
