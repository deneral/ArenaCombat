/**
 * Debug mode (toggle with ` or F3):
 *  - live state readout: enemy state / attack / phase timers, player dodge +
 *    invulnerability, stagger, time scale, FPS
 *  - hitbox visualization (wireframes matching the actual hit shapes)
 *  - live config sliders for the most important combat parameters
 * Must never interfere with normal gameplay — pure read-only + CONFIG mutation.
 */
import * as THREE from 'three';
import { CONFIG } from './config';
import type { Enemy, HitboxSample } from './enemy';
import type { Player } from './player';
import type { CameraController } from './camera-controller';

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

export interface DebugActions {
  heal: () => void;
  toggleGodMode: () => boolean;
  damageEnemy: (amount: number) => void;
  killEnemy: () => void;
  forceAttack: (id: string) => void;
  reset: () => void;
  setWeapon: (weapon: string) => void;
}

interface Slider {
  label: string;
  min: number;
  max: number;
  step: number;
  get: () => number;
  set: (v: number) => void;
}

export class DebugOverlay {
  root: HTMLDivElement;
  visible = false;
  private style: HTMLStyleElement;
  private info: HTMLPreElement;
  private panel: HTMLDivElement;
  private sliders: { input: HTMLInputElement; s: Slider }[] = [];
  private hbGroup = new THREE.Group();
  private scene: THREE.Scene;
  private fps = 60;
  private actions: DebugActions;
  private godMode = false;

  constructor(mount: HTMLElement, scene: THREE.Scene, actions: DebugActions) {
    this.actions = actions;
    this.scene = scene;
    this.style = document.createElement('style');
    this.style.textContent = DEBUG_CSS;
    document.head.appendChild(this.style);

    this.root = document.createElement('div');
    this.root.className = 'dbg';
    this.root.innerHTML = `
      <pre class="dbg-info"></pre>
      <div class="dbg-panel">
        <div class="dbg-title">DEVELOPER TOOLS</div>
        <div class="dbg-actions">
          <button data-dev="heal">Heal player</button>
          <button data-dev="god">God mode: OFF</button>
          <button data-dev="damage">Damage enemy −25%</button>
          <button data-dev="kill">Defeat enemy</button>
          <button data-dev="reset">Reset encounter</button>
        </div>
        <label class="dbg-select-label" for="dbg-attack">Force enemy attack</label>
        <select id="dbg-attack">
          <option value="snap">Snap</option><option value="pounce">Pounce</option>
          <option value="rend">Rending Claws</option><option value="hammer">Hammer Fist</option>
          <option value="slam">Ground Slam</option><option value="boulder">Boulder Toss</option>
          <option value="pinch">Claw Pinch</option><option value="stinger">Tail Stinger</option>
          <option value="burrow">Burrow Ambush</option>
        </select>
        <button class="dbg-force" data-dev="force">Trigger attack</button>
        <label class="dbg-select-label" for="dbg-weapon">Test weapon moveset</label>
        <select id="dbg-weapon"><option value="sword">Sword</option><option value="dagger">Daggers</option><option value="greatsword">Great Sword</option></select>
        <button class="dbg-force" data-dev="weapon">Equip test weapon</button>
        <div class="dbg-title dbg-tuning-title">COMBAT TUNING</div>
      </div>
    .dbg-actions{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:5px;margin-bottom:10px}
.dbg-actions button,.dbg-force{border:1px solid rgba(255,255,255,.16);background:#222a35;color:#e8edf4;border-radius:4px;padding:7px 8px;font:600 10px var(--font-geist-sans,sans-serif);cursor:pointer}
.dbg-actions button:hover,.dbg-force:hover{border-color:#8fa4ba;background:#303b49}
.dbg-actions button.active{background:#315c51;border-color:#67c9a8}
.dbg-select-label{display:block;color:#a7adba;font-size:10px;margin:8px 0 4px}
.dbg-panel select{width:100%;padding:7px;background:#171d27;color:#e8edf4;border:1px solid rgba(255,255,255,.18);border-radius:4px}
.dbg-force{width:100%;margin-top:5px}
.dbg-tuning-title{margin-top:14px;padding-top:10px;border-top:1px solid rgba(255,255,255,.12)}
@media(max-width:700px){.dbg{top:8px;right:8px;max-width:calc(100vw - 16px)}.dbg-info{max-width:calc(100vw - 16px);font-size:9px}.dbg-panel{max-height:58vh;max-width:calc(100vw - 16px)}.dbg-row label{flex-basis:125px}} 
`;
    mount.appendChild(this.root);
    this.info = this.root.querySelector('.dbg-info') as HTMLPreElement;
    this.panel = this.root.querySelector('.dbg-panel') as HTMLDivElement;

    scene.add(this.hbGroup);
    this.buildSliders();
    this.panel.addEventListener('click', (event) => {
      const button = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-dev]');
      if (!button) return;
      const action = button.dataset.dev;
      if (action === 'heal') this.actions.heal();
      if (action === 'god') {
        this.godMode = this.actions.toggleGodMode();
        button.textContent = `God mode: ${this.godMode ? 'ON' : 'OFF'}.dbg-actions{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:5px;margin-bottom:10px}
.dbg-actions button,.dbg-force{border:1px solid rgba(255,255,255,.16);background:#222a35;color:#e8edf4;border-radius:4px;padding:7px 8px;font:600 10px var(--font-geist-sans,sans-serif);cursor:pointer}
.dbg-actions button:hover,.dbg-force:hover{border-color:#8fa4ba;background:#303b49}
.dbg-actions button.active{background:#315c51;border-color:#67c9a8}
.dbg-select-label{display:block;color:#a7adba;font-size:10px;margin:8px 0 4px}
.dbg-panel select{width:100%;padding:7px;background:#171d27;color:#e8edf4;border:1px solid rgba(255,255,255,.18);border-radius:4px}
.dbg-force{width:100%;margin-top:5px}
.dbg-tuning-title{margin-top:14px;padding-top:10px;border-top:1px solid rgba(255,255,255,.12)}
@media(max-width:700px){.dbg{top:8px;right:8px;max-width:calc(100vw - 16px)}.dbg-info{max-width:calc(100vw - 16px);font-size:9px}.dbg-panel{max-height:58vh;max-width:calc(100vw - 16px)}.dbg-row label{flex-basis:125px}} 
`;
        button.classList.toggle('active', this.godMode);
      }
      if (action === 'damage') this.actions.damageEnemy(0.25);
      if (action === 'kill') this.actions.killEnemy();
      if (action === 'reset') this.actions.reset();
      if (action === 'weapon') {
        const select = this.panel.querySelector<HTMLSelectElement>('#dbg-weapon');
        if (select) this.actions.setWeapon(select.value);
      }
      if (action === 'force') {
        const select = this.panel.querySelector<HTMLSelectElement>('#dbg-attack');
        if (select) this.actions.forceAttack(select.value);
      }
    });
    this.setVisible(false);
  }

  setVisible(v: boolean): void {
    this.visible = v;
    this.root.style.display = v ? 'block' : 'none';
    this.hbGroup.visible = v;
  }

  /** True when a pointer event originated inside the debug panel (don't treat as attack). */
  isUiEvent(target: HTMLElement | null): boolean {
    return this.visible && target !== null && this.panel.contains(target);
  }

  toggle(): void {
    this.setVisible(!this.visible);
  }

  setFps(f: number): void {
    this.fps = f;
  }

  private buildSliders(): void {
    const defs: Slider[] = [
      { label: 'Dodge distance (m)', min: 1, max: 8, step: 0.1, get: () => CONFIG.player.dodge.distance, set: (v) => (CONFIG.player.dodge.distance = v) },
      { label: 'Dodge i-frame window (s)', min: 0.05, max: 0.5, step: 0.01, get: () => CONFIG.player.dodge.active, set: (v) => (CONFIG.player.dodge.active = v) },
      { label: 'Dodge startup (s)', min: 0.02, max: 0.2, step: 0.01, get: () => CONFIG.player.dodge.startup, set: (v) => (CONFIG.player.dodge.startup = v) },
      { label: 'Dodge recovery (s)', min: 0.05, max: 0.5, step: 0.01, get: () => CONFIG.player.dodge.recovery, set: (v) => (CONFIG.player.dodge.recovery = v) },
      { label: 'Player damage mult', min: 0.2, max: 5, step: 0.1, get: () => CONFIG.tuning.playerDamageMult, set: (v) => (CONFIG.tuning.playerDamageMult = v) },
      { label: 'Enemy damage mult', min: 0.1, max: 3, step: 0.1, get: () => CONFIG.tuning.enemyDamageMult, set: (v) => (CONFIG.tuning.enemyDamageMult = v) },
      { label: 'Enemy speed mult', min: 0.2, max: 3, step: 0.1, get: () => CONFIG.tuning.enemySpeedMult, set: (v) => (CONFIG.tuning.enemySpeedMult = v) },
      { label: 'Windup duration mult', min: 0.3, max: 2.5, step: 0.05, get: () => CONFIG.tuning.windupMult, set: (v) => (CONFIG.tuning.windupMult = v) },
      { label: 'Ailment threshold mult', min: 0.2, max: 3, step: 0.05, get: () => CONFIG.ailments.thresholdMult, set: (v) => (CONFIG.ailments.thresholdMult = v) },
      { label: 'Hitstop duration (s)', min: 0, max: 0.3, step: 0.01, get: () => CONFIG.hitstop.onPlayerHit.duration, set: (v) => (CONFIG.hitstop.onPlayerHit.duration = v) },
      { label: 'Slow-mo intensity', min: 0.05, max: 1, step: 0.05, get: () => CONFIG.perfectDodge.slowmoScale, set: (v) => (CONFIG.perfectDodge.slowmoScale = v) },
      { label: 'Slow-mo hold (s)', min: 0.1, max: 1.2, step: 0.05, get: () => CONFIG.perfectDodge.slowmoHold, set: (v) => (CONFIG.perfectDodge.slowmoHold = v) },
      { label: 'Counter window (s)', min: 0.5, max: 5, step: 0.1, get: () => CONFIG.perfectDodge.counterWindow, set: (v) => (CONFIG.perfectDodge.counterWindow = v) },
      { label: 'Camera distance', min: 3, max: 12, step: 0.1, get: () => CONFIG.camera.distance, set: (v) => (CONFIG.camera.distance = v) },
      { label: 'Camera height', min: 1, max: 5, step: 0.1, get: () => CONFIG.camera.height, set: (v) => (CONFIG.camera.height = v) },
      { label: 'Camera right offset', min: 0, max: 2.5, step: 0.05, get: () => CONFIG.camera.rightOffset, set: (v) => (CONFIG.camera.rightOffset = v) },
    ];
    for (const s of defs) {
      const row = document.createElement('div');
      row.className = 'dbg-row';
      const lab = document.createElement('label');
      lab.textContent = s.label;
      const inp = document.createElement('input');
      inp.type = 'range';
      inp.min = String(s.min);
      inp.max = String(s.max);
      inp.step = String(s.step);
      inp.value = String(s.get());
      const val = document.createElement('span');
      val.textContent = s.get().toFixed(2);
      inp.addEventListener('input', () => {
        const v = parseFloat(inp.value);
        s.set(v);
        val.textContent = v.toFixed(2);
      });
      row.append(lab, inp, val);
      this.panel.appendChild(row);
      this.sliders.push({ input: inp, s });
    }
  }

  /** Draw wireframe shapes for live hitboxes + player attack reach. */
  updateHitboxes(hb: HitboxSample | null, playerAttackActive: boolean, playerPos: THREE.Vector3, playerFacing: number, enemyPos: THREE.Vector3, reach: number): void {
    if (!this.visible) return;
    // clear previous frame's viz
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

    // player attack reach indicator while attacking
    if (playerAttackActive) {
      const geo = new THREE.RingGeometry(reach - 0.05, reach, 48);
      const mat = new THREE.MeshBasicMaterial({ color: 0xffffff, wireframe: true, transparent: true, opacity: 0.5 });
      const m = new THREE.Mesh(geo, mat);
      m.position.set(playerPos.x, 0.06, playerPos.z);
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
    const def = e.attackDef;
    let attackLine = 'attack: —';
    if (def && e.attackId) {
      const phase =
        e.state === 'windup' ? `windup ${e.attackT.toFixed(2)}/${(def.windup * CONFIG.tuning.windupMult).toFixed(2)}` :
        e.state === 'active' ? `ACTIVE ${e.attackT.toFixed(2)}/${def.active}` :
        e.state === 'recovery' ? `recovery ${e.attackT.toFixed(2)}/${def.recovery}` : '';
      attackLine = `attack: ${def.name} [${phase}] resolved=${e.attackResolved} perfect=${e.perfectDodged}.dbg-actions{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:5px;margin-bottom:10px}
.dbg-actions button,.dbg-force{border:1px solid rgba(255,255,255,.16);background:#222a35;color:#e8edf4;border-radius:4px;padding:7px 8px;font:600 10px var(--font-geist-sans,sans-serif);cursor:pointer}
.dbg-actions button:hover,.dbg-force:hover{border-color:#8fa4ba;background:#303b49}
.dbg-actions button.active{background:#315c51;border-color:#67c9a8}
.dbg-select-label{display:block;color:#a7adba;font-size:10px;margin:8px 0 4px}
.dbg-panel select{width:100%;padding:7px;background:#171d27;color:#e8edf4;border:1px solid rgba(255,255,255,.18);border-radius:4px}
.dbg-force{width:100%;margin-top:5px}
.dbg-tuning-title{margin-top:14px;padding-top:10px;border-top:1px solid rgba(255,255,255,.12)}
@media(max-width:700px){.dbg{top:8px;right:8px;max-width:calc(100vw - 16px)}.dbg-info{max-width:calc(100vw - 16px);font-size:9px}.dbg-panel{max-height:58vh;max-width:calc(100vw - 16px)}.dbg-row label{flex-basis:125px}} 
`;
    }
    const inv = p.invulnerable;
    const lastPerfect = ctx.lastPerfectAt !== null ? `${(ctx.simTime - ctx.lastPerfectAt).toFixed(1)}s ago` : 'never';
    const hb = e.getHitbox(); // read-only sample: advances lunge prevNose... see note
    const hbText = hb ? `${hb.type}${hb.radius !== undefined ? ` r=${hb.radius.toFixed(2)}` : ''}` : 'none';

    this.info.textContent = [
      `FPS ${this.fps.toFixed(0)}   timeScale ${ctx.timeScale.toFixed(2)}   round ${ctx.round}   perfects ${ctx.perfectCount}`,
      ``,
      `ENEMY`,
      `  state: ${e.state.toUpperCase()}`,
      `  ${attackLine}`,
      `  hp ${e.hp.toFixed(0)}/${e.maxHp}   (${e.def.name})`,
      `  buildup  poison ${e.buildups.poison.toFixed(0)}/${e.threshold('poison').toFixed(0)}  paralysis ${e.buildups.paralysis.toFixed(0)}/${e.threshold('paralysis').toFixed(0)}  stagger ${e.buildups.stagger.toFixed(0)}/${e.threshold('stagger').toFixed(0)}`,
      `  poison ${e.poisonActive ? e.poisonRemaining.toFixed(1) + 's' : 'off'}   paralysis ${e.state === 'paralyzed' ? (CONFIG.ailments.paralysis.duration - e.paralysisT).toFixed(1) + 's' : 'off'}`,
      `  hitbox: ${hbText}`,
      `  next attack allowed in ${Math.max(0, e.nextAttackAllowedAt - ctx.simTime).toFixed(2)}s`,
      ``,
      `PLAYER`,
      `  dodge: ${p.dodgePhase.toUpperCase()}${p.dodgePhase !== 'none' ? ` (${p.dodgePhaseT.toFixed(2)}s, dir: ${p.dodgeDirLabel})` : ''}`,
      `  invulnerable: ${inv ? 'YES' : 'no'}`,
      `  attack: ${p.attackPhase.toUpperCase()}${p.attackPhase !== 'none' ? ` (${p.attackPhaseT.toFixed(2)}s)` : ''}`,
      `  hp ${p.hp.toFixed(0)}/${p.maxHp}`,
      `  perfect dodge: last ${lastPerfect} (count ${ctx.perfectCount})`,
      ``,
      `cam dist ${CONFIG.camera.distance.toFixed(1)}  height ${CONFIG.camera.height.toFixed(1)}  right ${CONFIG.camera.rightOffset.toFixed(2)}`,
    ].join('\n');
  }

  dispose(): void {
    this.style.remove();
    this.root.remove();
    this.scene.remove(this.hbGroup);
  }
}

const DEBUG_CSS = `
.dbg{position:absolute;top:14px;right:14px;z-index:30;pointer-events:none;font-family:var(--font-geist-mono,ui-monospace,monospace)}
.dbg-info{background:rgba(6,8,12,.82);border:1px solid rgba(255,255,255,.14);border-radius:6px;padding:10px 14px;font-size:11.5px;line-height:1.5;color:#cfe6d8;margin:0;max-width:430px;white-space:pre}
.dbg-panel{pointer-events:auto;margin-top:10px;background:rgba(6,8,12,.85);border:1px solid rgba(255,255,255,.14);border-radius:6px;padding:10px 12px;max-width:430px;max-height:44vh;overflow-y:auto}
.dbg-title{font-size:10px;letter-spacing:.24em;color:#8f95a0;margin-bottom:8px;font-weight:700;font-family:var(--font-geist-sans,sans-serif)}
.dbg-row{display:flex;align-items:center;gap:8px;margin:4px 0;font-size:10.5px;color:#b9c0cc}
.dbg-row label{flex:0 0 150px;color:#a7adba}
.dbg-row input[type=range]{flex:1;accent-color:#ff5a48;height:14px}
.dbg-row span{flex:0 0 40px;text-align:right;color:#e8ebf0;font-variant-numeric:tabular-nums}
.dbg-panel::-webkit-scrollbar{width:6px}
.dbg-panel::-webkit-scrollbar-thumb{background:rgba(255,255,255,.2);border-radius:3px}
.dbg-actions{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:5px;margin-bottom:10px}
.dbg-actions button,.dbg-force{border:1px solid rgba(255,255,255,.16);background:#222a35;color:#e8edf4;border-radius:4px;padding:7px 8px;font:600 10px var(--font-geist-sans,sans-serif);cursor:pointer}
.dbg-actions button:hover,.dbg-force:hover{border-color:#8fa4ba;background:#303b49}
.dbg-actions button.active{background:#315c51;border-color:#67c9a8}
.dbg-select-label{display:block;color:#a7adba;font-size:10px;margin:8px 0 4px}
.dbg-panel select{width:100%;padding:7px;background:#171d27;color:#e8edf4;border:1px solid rgba(255,255,255,.18);border-radius:4px}
.dbg-force{width:100%;margin-top:5px}
.dbg-tuning-title{margin-top:14px;padding-top:10px;border-top:1px solid rgba(255,255,255,.12)}
@media(max-width:700px){.dbg{top:8px;right:8px;max-width:calc(100vw - 16px)}.dbg-info{max-width:calc(100vw - 16px);font-size:9px}.dbg-panel{max-height:58vh;max-width:calc(100vw - 16px)}.dbg-row label{flex-basis:125px}} 
`;
