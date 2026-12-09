/**
 * DEV PANEL — cheats, animation lab, live tuning and state readout.
 *
 * Open with the floating DEV button (works on touch) or ` / F3. Tabs:
 *   Cheats  god mode, one-hit kills, heal/kill, ailments, force enemy attacks, switch enemy,
 *           weapon class override, time scale, profile cheats (unlock gear, materials, reset save)
 *   Anim    trigger real dodges / swings, dodge style, clip viewer with scrubber, live animation tuning
 *   Tune    combat + camera sliders (mutate CONFIG live)
 *   Info    live enemy / player state, hitbox wireframes toggle
 * Never interferes with normal play when closed. On phones the panel is a bottom sheet.
 */
import * as THREE from 'three';
import { CONFIG } from './config';
import type { Enemy, HitboxSample } from './enemy';
import type { Player } from './player';
import type { CameraController } from './camera-controller';
import { ENEMIES, WEAPON_CLASSES, type WeaponType } from './data';
import { ANIM_CLIPS, clipById, type AnimClip } from './player-anim';
import { installTheme, Z } from './theme';

export interface DebugContext {
  enemy: Enemy;
  player: Player;
  camCtl: CameraController;
  timeScale: number;
  round: number;
  perfectCount: number;
  lastPerfectAt: number | null;
  simTime: number;
}

export type DevFlag = 'god' | 'freeze' | 'onehit' | 'counter' | 'hitboxes';
export type DevAction =
  | 'healPlayer' | 'hurtPlayer' | 'killPlayer' | 'killEnemy' | 'healEnemy' | 'restart' | 'perfect' | 'nearEnemy'
  | 'poison' | 'paralysis' | 'stagger' | 'enemy' | 'attack'
  | 'unlockAll' | 'give10' | 'give99' | 'maxLevels' | 'resetSave'
  | 'dodge' | 'swing' | 'flinch' | 'pulse' | 'impact';

/** What the panel needs from the game. Implemented by Game. */
export interface DevHost {
  player(): Player;
  inFight(): boolean;
  flag(f: DevFlag): boolean;
  setFlag(f: DevFlag, on: boolean): void;
  weaponOverride(): WeaponType | null;
  setWeaponOverride(w: WeaponType | null): void;
  devTimeScale(): number;
  setDevTimeScale(v: number): void;
  act(a: DevAction, arg?: string): void;
}

interface Slider {
  label: string;
  min: number;
  max: number;
  step: number;
  get: () => number;
  set: (v: number) => void;
}

type Tab = 'cheats' | 'anim' | 'tune' | 'info';

const COMBAT_SLIDERS: Slider[] = [
  { label: 'Dodge distance (m)', min: 1, max: 8, step: 0.1, get: () => CONFIG.player.dodge.distance, set: (v) => (CONFIG.player.dodge.distance = v) },
  { label: 'Dodge i-frames (s)', min: 0.05, max: 0.5, step: 0.01, get: () => CONFIG.player.dodge.active, set: (v) => (CONFIG.player.dodge.active = v) },
  { label: 'Dodge startup (s)', min: 0.02, max: 0.2, step: 0.01, get: () => CONFIG.player.dodge.startup, set: (v) => (CONFIG.player.dodge.startup = v) },
  { label: 'Dodge recovery (s)', min: 0.05, max: 0.5, step: 0.01, get: () => CONFIG.player.dodge.recovery, set: (v) => (CONFIG.player.dodge.recovery = v) },
  { label: 'Player damage x', min: 0.2, max: 5, step: 0.1, get: () => CONFIG.tuning.playerDamageMult, set: (v) => (CONFIG.tuning.playerDamageMult = v) },
  { label: 'Enemy damage x', min: 0.1, max: 3, step: 0.1, get: () => CONFIG.tuning.enemyDamageMult, set: (v) => (CONFIG.tuning.enemyDamageMult = v) },
  { label: 'Enemy speed x', min: 0.2, max: 3, step: 0.1, get: () => CONFIG.tuning.enemySpeedMult, set: (v) => (CONFIG.tuning.enemySpeedMult = v) },
  { label: 'Windup duration x', min: 0.3, max: 2.5, step: 0.05, get: () => CONFIG.tuning.windupMult, set: (v) => (CONFIG.tuning.windupMult = v) },
  { label: 'Ailment threshold x', min: 0.2, max: 3, step: 0.05, get: () => CONFIG.ailments.thresholdMult, set: (v) => (CONFIG.ailments.thresholdMult = v) },
  { label: 'Hitstop (s)', min: 0, max: 0.3, step: 0.01, get: () => CONFIG.hitstop.onPlayerHit.duration, set: (v) => (CONFIG.hitstop.onPlayerHit.duration = v) },
  { label: 'Slow-mo scale', min: 0.05, max: 1, step: 0.05, get: () => CONFIG.perfectDodge.slowmoScale, set: (v) => (CONFIG.perfectDodge.slowmoScale = v) },
  { label: 'Slow-mo hold (s)', min: 0.1, max: 1.2, step: 0.05, get: () => CONFIG.perfectDodge.slowmoHold, set: (v) => (CONFIG.perfectDodge.slowmoHold = v) },
  { label: 'Counter window (s)', min: 0.5, max: 5, step: 0.1, get: () => CONFIG.perfectDodge.counterWindow, set: (v) => (CONFIG.perfectDodge.counterWindow = v) },
  { label: 'Camera distance', min: 3, max: 12, step: 0.1, get: () => CONFIG.camera.distance, set: (v) => (CONFIG.camera.distance = v) },
  { label: 'Camera height', min: 1, max: 5, step: 0.1, get: () => CONFIG.camera.height, set: (v) => (CONFIG.camera.height = v) },
  { label: 'Camera right offset', min: 0, max: 2.5, step: 0.05, get: () => CONFIG.camera.rightOffset, set: (v) => (CONFIG.camera.rightOffset = v) },
];

const ANIM_SLIDERS: Slider[] = [
  { label: 'Intensity', min: 0, max: 2, step: 0.05, get: () => CONFIG.anim.intensity, set: (v) => (CONFIG.anim.intensity = v) },
  { label: 'Idle breathing', min: 0, max: 3, step: 0.1, get: () => CONFIG.anim.idle, set: (v) => (CONFIG.anim.idle = v) },
  { label: 'Hurt flinch', min: 0, max: 3, step: 0.1, get: () => CONFIG.anim.hurt, set: (v) => (CONFIG.anim.hurt = v) },
  { label: 'Roll squash (height)', min: 0.4, max: 1, step: 0.02, get: () => CONFIG.anim.rollSquash, set: (v) => (CONFIG.anim.rollSquash = v) },
  { label: 'Roll spins', min: 1, max: 3, step: 1, get: () => CONFIG.anim.rollSpins, set: (v) => (CONFIG.anim.rollSpins = v) },
  { label: 'Slide lean (rad)', min: 0.2, max: 1.4, step: 0.05, get: () => CONFIG.anim.slideLean, set: (v) => (CONFIG.anim.slideLean = v) },
  { label: 'Pose follow speed', min: 6, max: 60, step: 1, get: () => CONFIG.anim.follow, set: (v) => (CONFIG.anim.follow = v) },
];

export class DebugOverlay {
  root: HTMLDivElement;
  visible = false;
  private style: HTMLStyleElement;
  private fab: HTMLButtonElement;
  private panel: HTMLDivElement;
  private status: HTMLElement;
  private content: HTMLElement;
  private tabBtns: HTMLElement;
  private tab: Tab = 'cheats';
  private refreshers: (() => void)[] = [];
  private infoEl: HTMLPreElement | null = null;
  private lastInfo = '';
  private poseEl: HTMLElement | null = null;
  private hbGroup = new THREE.Group();
  private scene: THREE.Scene;
  private fps = 60;
  private confirmReset = false;

  // clip viewer
  private clip: AnimClip | null = null;
  private clipT = 0;
  private clipPlaying = true;
  private clipLoop = true;
  private clipSpeed = 0.5;
  private clipScrub: HTMLInputElement | null = null;
  private clipTime: HTMLElement | null = null;

  constructor(mount: HTMLElement, scene: THREE.Scene, private host: DevHost) {
    installTheme();
    this.scene = scene;
    this.style = document.createElement('style');
    this.style.textContent = CSS;
    document.head.appendChild(this.style);

    this.root = document.createElement('div');
    this.root.className = 'dev';
    this.root.dataset.ui = '';
    this.root.innerHTML = `
      <button class="dev-fab" data-fab aria-label="Dev panel">DEV</button>
      <div class="dev-panel" data-panel>
        <div class="dev-status ac-num" data-status></div>
        <div class="dev-tabs" data-tabs>
          <button data-t="cheats">Cheats</button><button data-t="anim">Anim</button><button data-t="tune">Tune</button><button data-t="info">Info</button>
        </div>
        <div class="dev-content" data-content></div>
      </div>`;
    mount.appendChild(this.root);
    this.fab = this.root.querySelector('[data-fab]') as HTMLButtonElement;
    this.panel = this.root.querySelector('[data-panel]') as HTMLDivElement;
    this.status = this.root.querySelector('[data-status]') as HTMLElement;
    this.content = this.root.querySelector('[data-content]') as HTMLElement;
    this.tabBtns = this.root.querySelector('[data-tabs]') as HTMLElement;

    this.fab.addEventListener('click', () => this.toggle());
    this.tabBtns.addEventListener('click', (e) => {
      const t = (e.target as HTMLElement).closest('[data-t]') as HTMLElement | null;
      if (!t) return;
      // tapping the active tab collapses the panel so the arena is visible while testing
      if (t.dataset.t === this.tab) this.panel.classList.toggle('collapsed');
      else {
        this.panel.classList.remove('collapsed');
        this.setTab(t.dataset.t as Tab);
      }
    });

    scene.add(this.hbGroup);
    this.setVisible(false);
  }

  setVisible(v: boolean): void {
    this.visible = v;
    this.panel.style.display = v ? 'flex' : 'none';
    this.fab.classList.toggle('on', v);
    this.fab.textContent = v ? '×' : 'DEV';
    this.hbGroup.visible = v && this.host.flag('hitboxes');
    if (v) this.setTab(this.tab);
    else this.stopClip();
  }

  /** True when a pointer event originated inside the dev UI (don't treat as attack). */
  isUiEvent(target: HTMLElement | null): boolean {
    return target !== null && this.root.contains(target);
  }

  toggle(): void {
    this.setVisible(!this.visible);
  }

  setFps(f: number): void {
    this.fps = f;
  }

  // ------------------------------------------------------------------ tabs

  private setTab(t: Tab): void {
    this.tab = t;
    if (t !== 'anim') this.stopClip();
    this.tabBtns.querySelectorAll('button').forEach((b) => b.classList.toggle('on', (b as HTMLElement).dataset.t === t));
    this.refreshers = [];
    this.infoEl = null;
    this.poseEl = null;
    this.clipScrub = null;
    this.clipTime = null;
    this.content.innerHTML = '';
    if (t === 'cheats') this.buildCheats();
    else if (t === 'anim') this.buildAnim();
    else if (t === 'tune') this.buildTune();
    else this.buildInfo();
  }

  // ------------------------------------------------------------------ widgets

  private section(title: string): HTMLElement {
    const s = document.createElement('section');
    s.className = 'dev-sec';
    const h = document.createElement('div');
    h.className = 'ac-label';
    h.textContent = title;
    s.appendChild(h);
    this.content.appendChild(s);
    return s;
  }

  private grid(parent: HTMLElement): HTMLElement {
    const g = document.createElement('div');
    g.className = 'dev-grid';
    parent.appendChild(g);
    return g;
  }

  private button(parent: HTMLElement, label: string, fn: (b: HTMLButtonElement) => void, cls = ''): HTMLButtonElement {
    const b = document.createElement('button');
    b.className = `dev-btn ${cls}`;
    b.textContent = label;
    b.addEventListener('click', () => fn(b));
    parent.appendChild(b);
    return b;
  }

  private toggleRow(parent: HTMLElement, label: string, get: () => boolean, set: (v: boolean) => void): void {
    const b = document.createElement('button');
    b.className = 'dev-toggle';
    const paint = () => {
      b.classList.toggle('on', get());
      b.innerHTML = `<span>${label}</span><i>${get() ? 'ON' : 'OFF'}</i>`;
    };
    b.addEventListener('click', () => {
      set(!get());
      paint();
    });
    paint();
    this.refreshers.push(paint);
    parent.appendChild(b);
  }

  private segmented<T extends string>(parent: HTMLElement, opts: [string, T][], get: () => T, set: (v: T) => void): void {
    const wrap = document.createElement('div');
    wrap.className = 'dev-seg';
    const paint = () => wrap.querySelectorAll('button').forEach((b, i) => b.classList.toggle('on', opts[i][1] === get()));
    opts.forEach(([label, val]) => {
      const b = document.createElement('button');
      b.textContent = label;
      b.addEventListener('click', () => {
        set(val);
        paint();
      });
      wrap.appendChild(b);
    });
    paint();
    this.refreshers.push(paint);
    parent.appendChild(wrap);
  }

  private slider(parent: HTMLElement, s: Slider): void {
    const row = document.createElement('div');
    row.className = 'dev-slider';
    const top = document.createElement('div');
    const lab = document.createElement('span');
    lab.textContent = s.label;
    const val = document.createElement('b');
    val.className = 'ac-num';
    top.append(lab, val);
    const inp = document.createElement('input');
    inp.type = 'range';
    inp.min = String(s.min);
    inp.max = String(s.max);
    inp.step = String(s.step);
    const paint = () => {
      inp.value = String(s.get());
      val.textContent = s.get().toFixed(2);
    };
    inp.addEventListener('input', () => {
      const v = parseFloat(inp.value);
      s.set(v);
      val.textContent = v.toFixed(2);
    });
    paint();
    this.refreshers.push(paint);
    row.append(top, inp);
    parent.appendChild(row);
  }

  private act(a: DevAction, arg?: string): void {
    this.host.act(a, arg);
  }

  // ------------------------------------------------------------------ Cheats

  private buildCheats(): void {
    const fight = this.host.inFight();

    const you = this.section('Player');
    this.toggleRow(you, 'God mode', () => this.host.flag('god'), (v) => this.host.setFlag('god', v));
    this.toggleRow(you, 'One-hit kills', () => this.host.flag('onehit'), (v) => this.host.setFlag('onehit', v));
    this.toggleRow(you, 'Counter always ready', () => this.host.flag('counter'), (v) => this.host.setFlag('counter', v));
    const yg = this.grid(you);
    this.button(yg, 'Heal', () => this.act('healPlayer'));
    this.button(yg, 'Hurt 20', () => this.act('hurtPlayer'));
    this.button(yg, 'Perfect dodge', () => this.act('perfect'));
    this.button(yg, 'Die', () => this.act('killPlayer'), 'danger');
    this.button(yg, 'Next to enemy', () => this.act('nearEnemy'));

    const en = this.section('Enemy');
    this.toggleRow(en, 'Freeze AI', () => this.host.flag('freeze'), (v) => this.host.setFlag('freeze', v));
    const eg = this.grid(en);
    this.button(eg, 'Full heal', () => this.act('healEnemy'));
    this.button(eg, 'Kill', () => this.act('killEnemy'), 'danger');
    this.button(eg, 'Poison', () => this.act('poison'));
    this.button(eg, 'Paralyze', () => this.act('paralysis'));
    this.button(eg, 'Stagger', () => this.act('stagger'));
    const sw = this.grid(this.section('Fight this enemy'));
    for (const e of ENEMIES) this.button(sw, e.name, () => this.act('enemy', e.id));

    const fa = this.section('Force enemy attack');
    const fg = this.grid(fa);
    for (const id of Object.keys(CONFIG.attacks)) {
      const def = (CONFIG.attacks as Record<string, { name: string; selectable?: boolean }>)[id];
      this.button(fg, def.name, () => this.act('attack', id));
    }

    const wp = this.section('Weapon class (test)');
    this.segmented<string>(
      wp,
      [['Gear', ''], ...(Object.keys(WEAPON_CLASSES) as WeaponType[]).map((w) => [WEAPON_CLASSES[w].name, w] as [string, string])],
      () => this.host.weaponOverride() ?? '',
      (v) => this.host.setWeaponOverride(v === '' ? null : (v as WeaponType)),
    );

    const tm = this.section('Time');
    this.slider(tm, { label: 'Time scale', min: 0.05, max: 2, step: 0.05, get: () => this.host.devTimeScale(), set: (v) => this.host.setDevTimeScale(v) });
    const tg = this.grid(tm);
    this.button(tg, 'Restart round', () => this.act('restart'));

    const pf = this.section('Profile (works in the hub)');
    const pg = this.grid(pf);
    this.button(pg, 'Unlock all gear', () => this.act('unlockAll'));
    this.button(pg, '+10 materials', () => this.act('give10'));
    this.button(pg, '+99 materials', () => this.act('give99'));
    this.button(pg, 'Max gear Lv 20', () => this.act('maxLevels'));
    this.button(pg, this.confirmReset ? 'Tap again to wipe' : 'Reset save', (b) => {
      if (!this.confirmReset) {
        this.confirmReset = true;
        b.textContent = 'Tap again to wipe';
        window.setTimeout(() => {
          this.confirmReset = false;
          b.textContent = 'Reset save';
        }, 3000);
        return;
      }
      this.confirmReset = false;
      b.textContent = 'Reset save';
      this.act('resetSave');
    }, 'danger');

    if (!fight) {
      const note = document.createElement('p');
      note.className = 'dev-note';
      note.textContent = 'Enemy and player cheats need a fight. Start one from the hub.';
      this.content.prepend(note);
    }
  }

  // ------------------------------------------------------------------ Anim

  private buildAnim(): void {
    const play = this.section('Trigger (real mechanics)');
    const pad = document.createElement('div');
    pad.className = 'dev-pad';
    const mk = (label: string, dir: string, area: string) => {
      const b = this.button(pad, label, () => this.act('dodge', dir));
      b.style.gridArea = area;
    };
    mk('▲', 'forward', 'u');
    mk('◀', 'left', 'l');
    mk('▶', 'right', 'r');
    mk('▼', 'back', 'd');
    const sb = this.button(pad, 'Swing', () => this.act('swing'), 'primary');
    sb.style.gridArea = 'c';
    play.appendChild(pad);

    const st = this.section('Dodge style');
    this.segmented<string>(
      st,
      [['Auto', 'auto'], ['Roll', 'roll'], ['Slide', 'slide']],
      () => CONFIG.anim.dodgeStyle,
      (v) => (CONFIG.anim.dodgeStyle = v as 'auto' | 'roll' | 'slide'),
    );
    this.toggleRow(st, 'Dust puffs', () => CONFIG.anim.dust, (v) => (CONFIG.anim.dust = v));

    const re = this.section('Reactions');
    const rg = this.grid(re);
    this.button(rg, 'Flinch', () => this.act('flinch'));
    this.button(rg, 'Impact', () => this.act('impact'));
    this.button(rg, 'Pulse', () => this.act('pulse'));

    const cv = this.section('Clip viewer');
    const sel = document.createElement('select');
    sel.className = 'dev-select';
    sel.innerHTML = `<option value="">Live (off)</option>` + this.clipOptions();
    sel.value = this.clip?.id ?? '';
    sel.addEventListener('change', () => {
      if (!sel.value) this.stopClip();
      else this.startClip(sel.value);
      this.syncClipControls();
    });
    cv.appendChild(sel);
    const cg = this.grid(cv);
    this.button(cg, 'Play / pause', () => {
      if (!this.clip) return;
      this.clipPlaying = !this.clipPlaying;
    });
    this.toggleRow(cv, 'Loop', () => this.clipLoop, (v) => (this.clipLoop = v));
    this.slider(cv, { label: 'Speed', min: 0.05, max: 2, step: 0.05, get: () => this.clipSpeed, set: (v) => (this.clipSpeed = v) });
    const scrub = document.createElement('div');
    scrub.className = 'dev-slider';
    scrub.innerHTML = `<div><span>Scrub</span><b class="ac-num" data-ct>0.00s</b></div><input type="range" min="0" max="1" step="0.001" value="0" />`;
    this.clipScrub = scrub.querySelector('input') as HTMLInputElement;
    this.clipTime = scrub.querySelector('[data-ct]') as HTMLElement;
    this.clipScrub.addEventListener('input', () => {
      if (!this.clip) return;
      this.clipPlaying = false;
      this.clipT = parseFloat(this.clipScrub!.value) * this.clip.duration;
      this.applyClip();
    });
    cv.appendChild(scrub);
    this.poseEl = document.createElement('pre');
    this.poseEl.className = 'dev-pose';
    cv.appendChild(this.poseEl);

    const tu = this.section('Animation tuning');
    for (const s of ANIM_SLIDERS) this.slider(tu, s);
  }

  private clipOptions(): string {
    const groups = new Map<string, AnimClip[]>();
    for (const c of ANIM_CLIPS) groups.set(c.group, [...(groups.get(c.group) ?? []), c]);
    return [...groups.entries()]
      .map(([g, list]) => `<optgroup label="${g}">${list.map((c) => `<option value="${c.id}">${c.label}</option>`).join('')}</optgroup>`)
      .join('');
  }

  private startClip(id: string): void {
    this.clip = clipById(id) ?? null;
    this.clipT = 0;
    this.clipPlaying = true;
    this.applyClip();
  }

  private stopClip(): void {
    if (!this.clip) return;
    this.clip = null;
    this.host.player().setPreview(null);
  }

  private syncClipControls(): void {
    if (this.clipScrub) this.clipScrub.value = this.clip ? String(this.clipT / this.clip.duration) : '0';
  }

  private applyClip(): void {
    if (!this.clip) return;
    const p = this.host.player();
    const r = p.anim.evaluate(this.clip.at(Math.min(this.clipT, this.clip.duration), p.weaponClass.id));
    p.setPreview(r);
    if (this.clipScrub) this.clipScrub.value = String(Math.min(1, this.clipT / this.clip.duration));
    if (this.clipTime) this.clipTime.textContent = `${this.clipT.toFixed(2)}s / ${this.clip.duration.toFixed(2)}s`;
    if (this.poseEl) {
      this.poseEl.textContent =
        `lean fwd ${r.leanF.toFixed(2)}  right ${r.leanR.toFixed(2)}\n` +
        `tumble ${((r.tumble * 180) / Math.PI).toFixed(0)}deg  squash ${r.sy.toFixed(2)}  y ${r.oy.toFixed(2)}`;
    }
  }

  /** Called every frame in real time: advances the clip viewer. */
  tick(rdt: number): void {
    if (!this.clip || !this.visible) return;
    if (this.clipPlaying) {
      this.clipT += rdt * this.clipSpeed;
      if (this.clipT >= this.clip.duration) {
        if (this.clipLoop) this.clipT %= this.clip.duration;
        else {
          this.clipT = this.clip.duration;
          this.clipPlaying = false;
        }
      }
    }
    this.applyClip();
  }

  // ------------------------------------------------------------------ Tune / Info

  private buildTune(): void {
    const s = this.section('Combat and camera');
    for (const d of COMBAT_SLIDERS) this.slider(s, d);
  }

  private buildInfo(): void {
    const s = this.section('Display');
    this.toggleRow(s, 'Hitbox wireframes', () => this.host.flag('hitboxes'), (v) => {
      this.host.setFlag('hitboxes', v);
      this.hbGroup.visible = this.visible && v;
    });
    const pre = document.createElement('pre');
    pre.className = 'dev-info';
    this.content.appendChild(pre);
    this.infoEl = pre;
    pre.textContent = this.lastInfo;
  }

  // ------------------------------------------------------------------ per-frame views

  /** Draw wireframe shapes for live hitboxes + player attack reach. */
  updateHitboxes(hb: HitboxSample | null, playerAttackActive: boolean, playerPos: THREE.Vector3, playerFacing: number, enemyPos: THREE.Vector3, reach: number, bodies: { x: number; z: number; r: number }[] = []): void {
    if (!this.visible || !this.host.flag('hitboxes')) return;
    for (const c of [...this.hbGroup.children]) {
      this.hbGroup.remove(c);
      const m = c as THREE.Mesh;
      if (m.geometry) m.geometry.dispose();
      const mat = m.material as THREE.Material | undefined;
      if (mat) mat.dispose();
    }

    const mk = (geo: THREE.BufferGeometry, color: number, pos: THREE.Vector3, rotX = -Math.PI / 2, rotZ = 0) => {
      const mat = new THREE.MeshBasicMaterial({ color, wireframe: true, transparent: true, opacity: 0.85 });
      const m = new THREE.Mesh(geo, mat);
      m.position.copy(pos);
      m.rotation.x = rotX;
      m.rotation.z = rotZ;
      this.hbGroup.add(m);
    };

    if (hb) {
      if (hb.type === 'arc') {
        const span = (hb.spanHalf ?? 1) * 2;
        const geo = new THREE.RingGeometry(0.3, hb.radius!, 40, 1, -span / 2, span);
        mk(geo, 0xff2418, new THREE.Vector3(hb.cx!, 0.05, hb.cz!), -Math.PI / 2, hb.heading! - Math.PI / 2);
      } else if (hb.type === 'line') {
        const geo = new THREE.CylinderGeometry(hb.radius!, hb.radius!, 1, 12, 1, true);
        const dx = hb.bx! - hb.ax!;
        const dz = hb.bz! - hb.az!;
        const len = Math.hypot(dx, dz);
        const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: 0xff2418, wireframe: true, transparent: true, opacity: 0.85 }));
        if (len > 0.001) {
          m.position.set((hb.ax! + hb.bx!) / 2, 0.7, (hb.az! + hb.bz!) / 2);
          m.rotation.z = Math.PI / 2;
          m.rotation.y = Math.atan2(dx, dz);
          m.scale.set(1, len + hb.radius! * 2, 1);
        } else {
          m.position.set(hb.ax!, 0.7, hb.az!);
          m.scale.set(1, hb.radius! * 2, 1);
        }
        this.hbGroup.add(m);
      } else {
        const geo = new THREE.RingGeometry(hb.radius! - 0.04, hb.radius!, 56);
        mk(geo, 0xff2418, new THREE.Vector3(hb.cx!, 0.05, hb.cz!));
      }
    }

    if (playerAttackActive) {
      const geo = new THREE.RingGeometry(reach - 0.05, reach, 48);
      const mat = new THREE.MeshBasicMaterial({ color: 0xffffff, wireframe: true, transparent: true, opacity: 0.5 });
      const m = new THREE.Mesh(geo, mat);
      m.position.set(playerPos.x, 0.06, playerPos.z);
      m.rotation.x = -Math.PI / 2;
      this.hbGroup.add(m);
    }

    // the monster's collision body (what the player cannot walk into, and what melee reach is measured to)
    for (const c of bodies) {
      const geo = new THREE.RingGeometry(Math.max(0.02, c.r - 0.03), c.r, 40);
      const mat = new THREE.MeshBasicMaterial({ color: 0x36e0d8, wireframe: true, transparent: true, opacity: 0.7 });
      const m = new THREE.Mesh(geo, mat);
      m.position.set(c.x, 0.04, c.z);
      m.rotation.x = -Math.PI / 2;
      this.hbGroup.add(m);
    }

    void enemyPos;
    void playerFacing;
  }

  updateInfo(ctx: DebugContext): void {
    if (!this.visible) return;
    const e = ctx.enemy;
    const p = ctx.player;
    this.status.textContent = `${this.fps.toFixed(0)} fps · x${ctx.timeScale.toFixed(2)} · enemy ${e.state} · you ${p.attackPhase !== 'none' ? 'atk ' + p.attackPhase : p.dodgePhase !== 'none' ? 'dodge ' + p.dodgePhase : 'idle'}`;
    if (!this.infoEl) return;

    const def = e.attackDef;
    let attackLine = 'attack: none';
    if (def && e.attackId) {
      const phase =
        e.state === 'windup' ? `windup ${e.attackT.toFixed(2)}/${(def.windup * CONFIG.tuning.windupMult).toFixed(2)}` :
        e.state === 'active' ? `ACTIVE ${e.attackT.toFixed(2)}/${def.active}` :
        e.state === 'recovery' ? `recovery ${e.attackT.toFixed(2)}/${def.recovery}` : '';
      attackLine = `attack: ${def.name} [${phase}] resolved=${e.attackResolved} perfect=${e.perfectDodged}`;
    }
    const lastPerfect = ctx.lastPerfectAt !== null ? `${(ctx.simTime - ctx.lastPerfectAt).toFixed(1)}s ago` : 'never';
    const hb = e.getHitbox();
    const hbText = hb ? `${hb.type}${hb.radius !== undefined ? ` r=${hb.radius.toFixed(2)}` : ''}` : 'none';
    const a = p.anim.last;

    this.lastInfo = [
      `round ${ctx.round}   perfects ${ctx.perfectCount}`,
      ``,
      `ENEMY ${e.def.name}`,
      `  state: ${e.state.toUpperCase()}`,
      `  ${attackLine}`,
      `  hp ${e.hp.toFixed(0)}/${e.maxHp}`,
      `  buildup poison ${e.buildups.poison.toFixed(0)}/${e.threshold('poison').toFixed(0)}`,
      `          paralysis ${e.buildups.paralysis.toFixed(0)}/${e.threshold('paralysis').toFixed(0)}`,
      `          stagger ${e.buildups.stagger.toFixed(0)}/${e.threshold('stagger').toFixed(0)}`,
      `  poison ${e.poisonActive ? e.poisonRemaining.toFixed(1) + 's' : 'off'}   paralysis ${e.state === 'paralyzed' ? (CONFIG.ailments.paralysis.duration - e.paralysisT).toFixed(1) + 's' : 'off'}`,
      `  hitbox: ${hbText}`,
      `  next attack in ${Math.max(0, e.nextAttackAllowedAt - ctx.simTime).toFixed(2)}s`,
      ``,
      `PLAYER`,
      `  dodge: ${p.dodgePhase.toUpperCase()}${p.dodgePhase !== 'none' ? ` (${p.dodgePhaseT.toFixed(2)}s, ${p.dodgeDirLabel})` : ''}`,
      `  invulnerable: ${p.invulnerable ? 'YES' : 'no'}`,
      `  attack: ${p.attackPhase.toUpperCase()}${p.attackPhase !== 'none' ? ` (${p.attackPhaseT.toFixed(2)}s)` : ''}  weapon ${p.weaponClass.name}`,
      `  hp ${p.hp.toFixed(0)}/${p.maxHp}`,
      `  perfect dodge: last ${lastPerfect}`,
      `  pose: lean ${a.leanF.toFixed(2)}/${a.leanR.toFixed(2)} squash ${a.sy.toFixed(2)} y ${a.oy.toFixed(2)}`,
      ``,
      `cam dist ${CONFIG.camera.distance.toFixed(1)}  height ${CONFIG.camera.height.toFixed(1)}  right ${CONFIG.camera.rightOffset.toFixed(2)}`,
    ].join('\n');
    this.infoEl.textContent = this.lastInfo;
  }

  dispose(): void {
    this.stopClip();
    this.style.remove();
    this.root.remove();
    this.scene.remove(this.hbGroup);
  }
}

const CSS = `
.dev{position:absolute;inset:0;pointer-events:none;z-index:${Z.dev};font-family:var(--ac-font);color:var(--ac-tx0)}
.dev-fab{position:absolute;top:calc(var(--ac-s3) + var(--ac-safe-t));right:calc(var(--ac-s3) + var(--ac-safe-r));pointer-events:auto;min-width:var(--ac-touch);height:var(--ac-touch);padding:0 14px;border-radius:var(--ac-r-pill);border:1px solid var(--ac-line-strong);background:var(--ac-scrim);color:var(--ac-tx1);font:800 11px/1 var(--ac-font);letter-spacing:.18em;cursor:pointer;touch-action:manipulation}
.dev-fab.on{background:var(--ac-ember);border-color:var(--ac-ember);color:#fff;font-size:20px;letter-spacing:0;padding:0}
.dev-panel{position:absolute;top:calc(var(--ac-touch) + var(--ac-s5) + var(--ac-safe-t));right:calc(var(--ac-s3) + var(--ac-safe-r));width:min(380px,calc(100vw - 24px));max-height:calc(100% - var(--ac-touch) - 2 * var(--ac-s5) - var(--ac-safe-t) - var(--ac-safe-b));display:none;flex-direction:column;pointer-events:auto;background:rgba(10,12,18,.94);border:1px solid var(--ac-line-strong);border-radius:var(--ac-r-lg);overflow:hidden;user-select:none;-webkit-user-select:none}
.dev-status{padding:8px 14px;font-size:var(--ac-fs-label);color:var(--ac-tx1);font-weight:600;font-family:var(--ac-mono);border-bottom:1px solid var(--ac-line);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.dev-tabs{display:flex;border-bottom:1px solid var(--ac-line)}
.dev-tabs button{flex:1;appearance:none;background:none;border:0;border-bottom:2px solid transparent;color:var(--ac-tx2);min-height:var(--ac-touch);font:700 var(--ac-fs-label)/1 var(--ac-font);letter-spacing:.14em;text-transform:uppercase;cursor:pointer;touch-action:manipulation}
.dev-tabs button.on{color:var(--ac-tx0);border-bottom-color:var(--ac-ember)}
.dev-panel.collapsed .dev-content{display:none}
.dev-content{overflow-y:auto;-webkit-overflow-scrolling:touch;overscroll-behavior:contain;padding:var(--ac-s2) var(--ac-s4) var(--ac-s5)}
.dev-sec{display:flex;flex-direction:column;gap:var(--ac-s2);margin-top:var(--ac-s4)}
.dev-note{margin:var(--ac-s3) 0 0;padding:var(--ac-s2) var(--ac-s3);border-radius:var(--ac-r-sm);background:var(--ac-ember-dim);font-size:var(--ac-fs-small);color:var(--ac-tx1)}
.dev-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(104px,1fr));gap:6px}
.dev-btn{appearance:none;min-height:40px;padding:0 8px;border-radius:var(--ac-r-md);border:1px solid var(--ac-line-strong);background:var(--ac-bg3);color:var(--ac-tx0);font:700 var(--ac-fs-small)/1.15 var(--ac-font);cursor:pointer;touch-action:manipulation}
.dev-btn:active{transform:scale(.96)}
.dev-btn.danger{color:var(--ac-ember-hi);border-color:rgba(255,90,72,.5)}
.dev-btn.primary{background:var(--ac-ember);border-color:var(--ac-ember);color:#fff}
.dev-toggle{appearance:none;display:flex;justify-content:space-between;align-items:center;min-height:40px;padding:0 12px;border-radius:var(--ac-r-md);border:1px solid var(--ac-line);background:var(--ac-bg2);color:var(--ac-tx1);font:600 var(--ac-fs-small)/1 var(--ac-font);cursor:pointer;touch-action:manipulation}
.dev-toggle i{font-style:normal;font-weight:800;font-size:var(--ac-fs-label);letter-spacing:.1em;color:var(--ac-tx2)}
.dev-toggle.on{border-color:var(--ac-green);color:var(--ac-tx0)}
.dev-toggle.on i{color:var(--ac-green)}
.dev-seg{display:flex;border:1px solid var(--ac-line-strong);border-radius:var(--ac-r-md);overflow:hidden}
.dev-seg button{flex:1;appearance:none;min-height:38px;border:0;border-right:1px solid var(--ac-line);background:transparent;color:var(--ac-tx1);font:700 var(--ac-fs-label)/1.1 var(--ac-font);cursor:pointer;padding:0 4px}
.dev-seg button:last-child{border-right:0}
.dev-seg button.on{background:var(--ac-white);color:var(--ac-bg0)}
.dev-slider{display:flex;flex-direction:column;gap:2px}
.dev-slider>div{display:flex;justify-content:space-between;font-size:var(--ac-fs-label);color:var(--ac-tx1)}
.dev-slider input{width:100%;accent-color:var(--ac-ember);height:28px;margin:0}
.dev-select{width:100%;min-height:40px;border-radius:var(--ac-r-md);border:1px solid var(--ac-line-strong);background:var(--ac-bg3);color:var(--ac-tx0);font:600 var(--ac-fs-small) var(--ac-font);padding:0 8px}
.dev-pad{display:grid;grid-template-columns:repeat(3,1fr);grid-template-areas:". u ." "l c r" ". d .";gap:6px}
.dev-pad .dev-btn{min-height:44px}
.dev-pose,.dev-info{margin:0;font:11px/1.5 var(--ac-mono);color:#cfe6d8;white-space:pre;overflow-x:auto}
.dev-info{margin-top:var(--ac-s3)}
@media (max-width:640px){
  .dev-panel{top:auto;right:0;left:0;bottom:0;width:100%;max-height:52%;border-radius:var(--ac-r-lg) var(--ac-r-lg) 0 0;border-bottom:0;padding-bottom:var(--ac-safe-b)}
}
`;
