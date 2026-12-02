/**
 * Game — the orchestrator.
 *
 * Owns the renderer/scene, the fixed update order, the time-scale system
 * (hitstop + perfect-dodge slow motion), combat resolution (damage, perfect
 * dodge detection, stagger, counterattack window) and round management.
 *
 * Update order per frame:
 *   real dt -> time scale -> sim dt ->
 *   player -> enemy -> separation -> combat resolution -> stagger decay ->
 *   effects -> camera (real dt) -> HUD (real dt) -> debug -> render
 */
import * as THREE from 'three';
import { CONFIG, movesetConfig, type AttackId } from './config';
import { buildArena } from './arena';
import { AudioEngine } from './audio';
import { Effects, Telegraphs } from './effects';
import { CameraController } from './camera-controller';
import { Player, type AttackSwingInfo } from './player';
import { Enemy, type HitboxSample } from './enemy';
import { Hud } from './hud';
import { Hub, type HubResult } from './hub';
import { Profile } from './profile';
import { ELEMENTS, MOVESETS, PARTS, RARITIES, enemyById, gearById, type Ailments } from './data';
import type { AilmentType } from './data';
import { DebugOverlay } from './debug';
import { meleeInRange, pointInArc, pointInLunge, pointInCircle } from './combat-math';

export class Game {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;
  private arena: ReturnType<typeof buildArena>;
  private fx: Effects;
  private telegraphs: Telegraphs;
  private audio = new AudioEngine();
  private camCtl: CameraController;
  private hud: Hud;
  private hub: Hub;
  profile = new Profile();
  private currentEnemyId = 'sentinel';
  private pendingResult: HubResult | null = null;
  private dbg: DebugOverlay;
  player: Player;
  enemy: Enemy;

  // --- timing ---
  private raf = 0;
  private lastReal = 0;
  simTime = 0;
  timeScale = 1;
  private hitstopT = 0;
  private hitstopScale = 1;
  private slowmoT = 0; // remaining real seconds of perfect-dodge slow-mo

  // --- combat flow ---
  private counterT = 0; // counterattack window remaining (sim time)
  round = 1;
  perfectCount = 0;
  lastPerfectAt: number | null = null;
  private roundState: 'hub' | 'fighting' | 'victory' | 'defeat' = 'hub';
  private restartT = 0; // real seconds until auto reset
  private prevEnemyState = 'idle' as string;
  private prevPlayerAttack = 'none' as string;
  private wasCharging = false;
  private afterimageTimer = 0;
  private fpsAcc = 0;
  private fpsFrames = 0;
  private fps = 60;
  private debugTimer = 0;

  // dispose bookkeeping
  private onKeyDown: (e: KeyboardEvent) => void;
  private onKeyUp: (e: KeyboardEvent) => void;
  private onMouseDown: (e: MouseEvent) => void;
  private onMouseUp: (e: MouseEvent) => void;
  private onContext: (e: Event) => void;
  private onResize: () => void;
  private onTouchStart: (e: TouchEvent) => void;
  private onTouchEnd: (e: TouchEvent) => void;
  private touch: { x: number; y: number; t: number } | null = null;
  private lastTouchAt = 0;

  constructor(private mount: HTMLDivElement) {
    // ---- renderer ----
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.domElement.style.display = 'block';
    mount.appendChild(this.renderer.domElement);

    this.camera = new THREE.PerspectiveCamera(CONFIG.camera.fov, window.innerWidth / window.innerHeight, 0.1, 120);
    this.arena = buildArena(this.scene);
    this.fx = new Effects(this.scene);
    this.telegraphs = new Telegraphs(this.scene);
    this.camCtl = new CameraController(this.camera);

    this.hud = new Hud(mount);
    this.hub = new Hub(mount, this.profile, (id) => this.startFight(id));
    this.dbg = new DebugOverlay(mount, this.scene);

    // ---- entities ----
    this.player = new Player(this.scene, this.fx, this.camCtl, {
      onAttackActive: (info) => this.onPlayerAttackActive(info),
      onDodgeStart: () => this.onPlayerDodgeStart(),
      onInvulnChange: () => undefined,
      onChargeStart: () => this.audio.chargeStart(),
      onChargeReady: () => this.audio.chargeReady(),
    });
    this.enemy = new Enemy(this.scene, this.telegraphs, this.audio, () => this.simTime);

    // ---- input ----
    this.onKeyDown = (e: KeyboardEvent) => {
      this.audio.unlock();
      if (e.repeat) return;
      const k = e.key.toLowerCase();
      if (this.roundState === 'hub') return; // hub is mouse-driven
      switch (k) {
        case 'escape': this.openHub(null); break;
        case 'w': this.player.requestDodge('forward'); break;
        case 's': this.player.requestDodge('back'); break;
        case 'a': this.player.requestDodge('left'); break;
        case 'd': this.player.requestDodge('right'); break;
        case 'r': this.resetRound(false); break;
        case '`': case 'f3': this.dbg.toggle(); break;
      }
    };
    this.onKeyUp = () => undefined;
    this.onMouseDown = (e: MouseEvent) => {
      this.audio.unlock();
      if (performance.now() - this.lastTouchAt < 600) return; // ignore emulated mouse after touch
      if (e.button === 0 && this.roundState === 'fighting' && !this.dbg.isUiEvent(e.target as HTMLElement | null)) this.player.pressAttack();
    };
    this.onMouseUp = (e: MouseEvent) => {
      if (e.button === 0 && this.roundState === 'fighting') this.player.releaseAttack();
    };
    // touch: SWIPE = dodge in the swipe direction (camera-relative), TAP = attack,
    // HOLD = greatsword charge (press starts charging, release unleashes)
    this.onTouchStart = (e: TouchEvent) => {
      this.audio.unlock();
      if (this.roundState !== 'fighting' || e.touches.length !== 1) { this.touch = null; return; }
      const t = e.touches[0];
      this.touch = { x: t.clientX, y: t.clientY, t: performance.now() };
      if (this.player.moveset === 'greatsword') this.player.pressAttack();
    };
    this.onTouchEnd = (e: TouchEvent) => {
      const start = this.touch;
      this.touch = null;
      if (!start || this.roundState !== 'fighting') return;
      const t = e.changedTouches[0];
      if (!t) return;
      this.lastTouchAt = performance.now();
      e.preventDefault();
      const dx = t.clientX - start.x;
      const dy = t.clientY - start.y;
      if (Math.hypot(dx, dy) >= 28) {
        this.player.cancelCharge(); // swiping away aborts the charge
        this.player.requestDodge({ sx: dx, sy: dy });
      } else if (this.player.moveset === 'greatsword') {
        this.player.releaseAttack(); // tap = quick swing, hold = charged release
      } else {
        this.player.requestAttack();
      }
    };
    this.onContext = (e: Event) => e.preventDefault();
    this.onResize = () => {
      this.renderer.setSize(window.innerWidth, window.innerHeight);
      this.camera.aspect = window.innerWidth / window.innerHeight;
      this.camera.updateProjectionMatrix();
    };
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('mousedown', this.onMouseDown);
    window.addEventListener('mouseup', this.onMouseUp);
    window.addEventListener('contextmenu', this.onContext);
    window.addEventListener('resize', this.onResize);
    window.addEventListener('touchstart', this.onTouchStart, { passive: true });
    window.addEventListener('touchend', this.onTouchEnd, { passive: false });

    this.enemy.configure(enemyById(this.currentEnemyId));
    this.resetRound(false);
    this.openHub(null);
    this.lastReal = performance.now() / 1000;

    // ---- external test API (debugging & automated testing only) ----
    (window as unknown as Record<string, unknown>).__game = {
      config: CONFIG,
      state: () => this.snapshot(),
      debug: {
        toggleDebug: () => this.dbg.toggle(),
        teleport: (x: number, z: number) => this.player.teleport(x, z),
        forceAttack: (id: AttackId) => this.enemy.forceAttack(id, this.player.pos),
        setGodMode: (on: boolean) => { (CONFIG as { god?: boolean }).god = on; },
        damageEnemy: (n: number) => this.enemy.takeDamage(n),
        damagePlayer: (n: number) => this.player.takeDamage(n),
        reset: () => this.resetRound(false),
        refs: () => ({ player: this.player, enemy: this.enemy }),
      },
    };
  }

  start(): void {
    const tick = () => {
      this.raf = requestAnimationFrame(tick);
      this.frame();
    };
    this.raf = requestAnimationFrame(tick);
  }

  // ================================================================
  //  MAIN FRAME
  // ================================================================

  private frame(): void {
    const nowReal = performance.now() / 1000;
    let rdt = nowReal - this.lastReal;
    this.lastReal = nowReal;
    rdt = Math.min(Math.max(rdt, 0), CONFIG.meta.fixedClampDt);
    if (rdt <= 0) return;

    // fps
    this.fpsAcc += rdt;
    this.fpsFrames++;
    if (this.fpsAcc >= 0.5) {
      this.fps = this.fpsFrames / this.fpsAcc;
      this.fpsAcc = 0;
      this.fpsFrames = 0;
      this.dbg.setFps(this.fps);
    }

    // ---- hub: no simulation, just keep the arena rendered behind the UI ----
    if (this.roundState === 'hub') {
      this.renderer.render(this.scene, this.camera);
      return;
    }

    // ---- time scale: hitstop > slow-mo > normal ----
    if (this.hitstopT > 0) {
      this.hitstopT -= rdt;
      this.timeScale = this.hitstopScale;
    } else if (this.slowmoT > 0) {
      this.slowmoT -= rdt;
      const PD = CONFIG.perfectDodge;
      if (this.slowmoT > PD.slowmoRelease) this.timeScale = PD.slowmoScale;
      else this.timeScale = THREE.MathUtils.lerp(1, PD.slowmoScale, this.slowmoT / PD.slowmoRelease);
    } else {
      this.timeScale = 1;
    }

    const dt = rdt * this.timeScale;
    this.simTime += dt;

    // ---- update entities ----
    this.player.update(dt, this.enemy.pos);
    this.enemy.update(dt, this.player.pos);
    this.separateBodies();

    // slam landing impact (single-frame flag from the enemy)
    if (this.enemy.landedThisFrame && this.roundState === 'fighting') {
      const def = this.enemy.attackDef;
      if (def) {
        this.fx.ring(this.enemy.pos.clone().setY(0.05), def.range, 0.55, 0xff5a48, 0.35);
        this.fx.ring(this.enemy.pos.clone().setY(0.05), def.range * 0.55, 0.4, 0xff2418, 0.3);
        this.fx.sparks(new THREE.Vector3(this.enemy.pos.x, 0.6, this.enemy.pos.z), 30, 'red');
        this.camCtl.addTrauma(0.55);
        this.audio.slam();
      }
    }

    // greatsword charge hum follows the charge fraction
    const charging = this.player.chargePhase === 'charging';
    if (charging) this.audio.chargeProgress(this.player.chargeFrac);
    else if (this.wasCharging) this.audio.chargeStop();
    this.wasCharging = charging;

    // ---- resolve combat ----
    this.resolvePlayerAttack();
    this.resolveEnemyAttack();
    if (this.counterT > 0) {
      this.counterT -= dt;
      if (this.counterT <= 0) this.player.setCounterGlow(false);
    }
    this.enemy.decayAilments(dt);

    // ---- VFX & audio bookkeeping ----
    this.spawnDodgeAfterimages(dt);
    this.enemyStateEffects();
    this.playerAttackWhiffCheck();
    this.fx.update(dt);

    // ---- camera / HUD / debug (real time) ----
    this.camCtl.update(rdt, this.player.pos, this.enemy.pos, this.timeScale < 1 ? 0.985 : 1);
    this.hud.update(rdt);
    this.hudTick();
    this.debugTick(rdt);

    // ---- round management ----
    if (this.roundState === 'fighting') {
      if (this.enemy.dead) this.enterVictory();
      else if (this.player.dead) this.enterDefeat();
    }
    this.roundTick(rdt);

    this.renderer.render(this.scene, this.camera);
  }

  // ================================================================
  //  COMBAT RESOLUTION
  // ================================================================

  /** Player melee: damage only when the swing actually connects. Weapon-aware
   *  (combo stage / charge multipliers from the Player state machine). */
  private resolvePlayerAttack(): void {
    if (this.roundState !== 'fighting') return;
    if (this.player.attackPhase === 'active' && !this.player.attackHasHit && !this.enemy.dead) {
      const ms = movesetConfig(this.player.moveset);
      const range = this.player.attackRange;
      const inRange = meleeInRange(this.player.pos.x, this.player.pos.z, this.enemy.pos.x, this.enemy.pos.z, range, CONFIG.enemy.radius);
      if (inRange) {
        this.player.attackHasHit = true;
        const countered = this.counterT > 0;
        const staggered = this.enemy.state === 'staggered';
        const L = this.profile.loadout();

        // weapon raw damage (Attack Up) + element damage (enemy weakness x Elemental Attack)
        // scaled by the swing multiplier (dagger combo stage / greatsword charge)
        const swingMult = this.player.swingDamageMult;
        const phys = Math.max(1, L.damage) * swingMult * L.mods.attackMult;
        const elemMult = L.element ? this.enemy.def.elemMult[L.element.type] : 0;
        const elem = L.element ? L.element.value * elemMult * L.mods.elementMult * swingMult : 0;
        let dmg = (phys + elem) * CONFIG.tuning.playerDamageMult;
        let ailMult = 1;
        if (countered) {
          dmg *= CONFIG.perfectDodge.counterDamageMult + L.mods.counterDmg;
          ailMult = CONFIG.perfectDodge.counterStaggerMult;
          this.counterT = 0; // single enhanced attack
          this.player.setCounterGlow(false);
          this.audio.counter();
        }
        if (staggered) dmg *= CONFIG.ailments.stagger.damageTakenMultiplier;

        this.enemy.takeDamage(dmg);

        // buildup: weapon status (if any) + every weapon's posture damage
        const st = L.status;
        const buildMult = !st ? 1 : st.type === 'poison' ? L.mods.poisonBuild : st.type === 'paralysis' ? L.mods.paralysisBuild : L.mods.staggerBuild;
        const combo = this.player.moveset === 'daggers' ? ms.combo : null;
        const finisher = combo && this.player.comboStage === combo.stageMult.length - 1 ? combo.finisherStagger : 0;
        const posture = ms.staggerDamage * this.player.swingStaggerMult + finisher;
        const buildup: Partial<Ailments> = {};
        if (st) buildup[st.type] = st.value * buildMult * ailMult;
        buildup.stagger = (buildup.stagger ?? 0) + posture * ailMult;
        const fired = this.enemy.dead ? [] : this.enemy.applyAilments(buildup, L.mods.poisonDmg);

        // feedback — stronger for charged hits and dagger finishers
        const powerHit = this.player.chargedSwing || (this.player.moveset === 'daggers' && this.player.comboStage === 2);
        const contact = new THREE.Vector3(
          (this.player.pos.x + this.enemy.pos.x) / 2,
          1.15,
          (this.player.pos.z + this.enemy.pos.z) / 2
        );
        this.fx.sparks(contact, powerHit ? 28 : 16, 'white');
        this.fx.flash(contact, powerHit ? 0.42 : 0.28, 0xffffff);
        if (L.element) {
          const hex = ELEMENTS[L.element.type].hex;
          this.fx.flash(contact, elemMult > 1 ? 0.6 : 0.4, hex, 0.22);
          if (elemMult > 1) this.fx.ring(contact.clone().setY(0.05), 1.3, 0.3, hex, 0.3);
        }
        if (this.player.chargedSwing) {
          this.fx.ring(new THREE.Vector3(this.player.pos.x, 0.06, this.player.pos.z), 1.7, 0.32, 0xffb43c, 0.25);
          this.camCtl.addTrauma(0.42);
        }
        this.audio.hitEnemy();
        this.hitstop(powerHit ? { duration: 0.15, scale: 0.05 } : CONFIG.hitstop.onPlayerHit);
        this.camCtl.addTrauma(powerHit ? 0.38 : 0.22);
        this.ailmentFx(fired);
      }
    }
  }

  private ailmentFx(fired: AilmentType[]): void {
    const e = this.enemy.pos;
    for (const t of fired) {
      if (t === 'stagger') {
        this.fx.ring(e.clone(), 2.6, 0.5, 0xffce54, 0.6);
        this.fx.sparks(new THREE.Vector3(e.x, 1.6, e.z), 22, 'red');
        this.camCtl.addTrauma(0.4);
      } else if (t === 'poison') {
        this.fx.ring(e.clone(), 2.2, 0.6, 0x6be04a, 0.3);
        this.fx.flash(new THREE.Vector3(e.x, 1.2, e.z), 0.5, 0x6be04a, 0.3);
      } else {
        this.fx.ring(e.clone(), 2.6, 0.5, 0xffe14a, 0.4);
        this.fx.flash(new THREE.Vector3(e.x, 1.2, e.z), 0.55, 0xffe14a, 0.3);
        this.camCtl.addTrauma(0.3);
      }
    }
  }

  /** Enemy hitbox vs player — damage, or PERFECT DODGE on i-frame overlap. */
  private resolveEnemyAttack(): void {
    if (this.roundState !== 'fighting') return;
    const hb = this.enemy.getHitbox();
    if (!hb || this.enemy.attackResolved) return;

    const p = this.player.pos;
    const pr = CONFIG.player.radius;
    let overlap = false;
    if (hb.type === 'arc') {
      overlap = pointInArc(p.x, p.z, pr, hb.cx!, hb.cz!, hb.heading!, hb.radius!, hb.spanHalf!);
    } else if (hb.type === 'line') {
      overlap = pointInLunge(p.x, p.z, pr, hb.ax!, hb.az!, hb.bx!, hb.bz!, hb.radius!);
    } else {
      overlap = pointInCircle(p.x, p.z, pr, hb.cx!, hb.cz!, hb.radius!);
    }
    if (!overlap) return;

    if (this.player.invulnerable && !this.player.dead) {
      // ---- PERFECT DODGE ----
      this.enemy.attackResolved = true;
      this.enemy.perfectDodged = true;
      this.triggerPerfectDodge(hb);
    } else if (!this.player.dead && !(CONFIG as { god?: boolean }).god) {
      // ---- PLAYER HIT ----
      this.enemy.attackResolved = true;
      const def = this.enemy.attackDef!;
      const dmg = def.damage * CONFIG.tuning.enemyDamageMult * this.enemy.def.damageMult * (1 - this.profile.loadout().mods.defense);
      this.player.takeDamage(dmg);
      this.audio.hurt();
      this.hud.damageVignette();
      this.hitstop(CONFIG.hitstop.onEnemyHit);
      this.camCtl.addTrauma(0.5);
      this.fx.sparks(new THREE.Vector3(p.x, 1.2, p.z), 12, 'red');
    }
  }

  // ================================================================
  //  PERFECT DODGE
  // ================================================================

  private triggerPerfectDodge(hb: HitboxSample): void {
    const PD = CONFIG.perfectDodge;
    // time dilation
    this.slowmoT = PD.slowmoHold + PD.slowmoRelease;
    this.hitstopT = 0;
    // feedback
    this.audio.perfect();
    this.hud.showPerfect();
    this.fx.ring(this.player.pos.clone(), 2.3, 0.55, 0x36e0d8, 0.25);
    this.fx.flash(new THREE.Vector3(this.player.pos.x, 1.1, this.player.pos.z), 0.34, 0x36e0d8, 0.24);
    this.camCtl.kickFov(CONFIG.camera.fovKickPerfect);
    this.camCtl.addTrauma(0.16);
    // reward
    this.perfectCount++;
    this.lastPerfectAt = this.simTime;
    this.enemy.addStagger(PD.staggerGain); // small stagger from a perfect dodge
    this.counterT = PD.counterWindow;
    this.player.setCounterGlow(true);
    void hb;
  }

  // ================================================================
  //  AUX SYSTEMS
  // ================================================================

  /** Keep capsules from interpenetrating (except during attack travel — hitbox rules). */
  private separateBodies(): void {
    if (this.enemy.dead || this.player.dead) return;
    if (this.enemy.state === 'active') return; // lunge / slam leap: no pushback mid-attack
    const dx = this.enemy.pos.x - this.player.pos.x;
    const dz = this.enemy.pos.z - this.player.pos.z;
    const d = Math.hypot(dx, dz);
    const minD = CONFIG.enemy.radius + CONFIG.player.radius + 0.18;
    if (d < minD && d > 0.0001) {
      const push = (minD - d) / 2;
      const nx = dx / d;
      const nz = dz / d;
      this.player.pos.x -= nx * push;
      this.player.pos.z -= nz * push;
      this.enemy.pos.x += nx * push;
      this.enemy.pos.z += nz * push;
    }
  }

  private onPlayerAttackActive(info: AttackSwingInfo): void {
    const facing = this.player.group.rotation.y;
    const fwd = new THREE.Vector3(Math.sin(facing), 0, Math.cos(facing));
    const p = this.player.pos.clone().addScaledVector(fwd, 0.55);
    switch (info.moveset) {
      case 'daggers': {
        // quick crossing cuts; the finisher is a wide X
        this.audio.swingLight();
        const tilt = (info.comboStage % 2 === 0 ? 1 : -1) * 0.45;
        const finisher = info.comboStage === 2;
        this.fx.slash(p, facing, { size: finisher ? 1.0 : 0.72, life: 0.12, span: finisher ? 2.6 : 1.9, tilt });
        if (finisher) this.fx.slash(p, facing, { size: 0.9, life: 0.14, span: 2.3, tilt: -tilt * 1.35 });
        break;
      }
      case 'greatsword': {
        this.audio.swingHeavy();
        this.fx.slash(p, facing, {
          size: info.charged ? 1.75 : 1.4,
          life: 0.24,
          span: info.charged ? 3.4 : 2.8,
          color: info.charged ? 0xffcf6a : 0xffffff,
          tilt: info.charged ? 0 : 0.35,
        });
        if (info.charged) this.fx.ring(this.player.pos.clone().setY(0.06), 1.5, 0.3, 0xffb43c, 0.2);
        break;
      }
      default: {
        this.audio.swing();
        this.fx.slash(p, facing, { size: 1, span: 2.2 });
      }
    }
  }

  private onPlayerDodgeStart(): void {
    this.audio.dodge();
    this.fx.ring(this.player.pos.clone(), 1.05, 0.22, 0xffffff, 0.3);
  }

  private spawnDodgeAfterimages(dt: number): void {
    if (this.player.dodgePhase === 'active' || this.player.dodgePhase === 'startup') {
      this.afterimageTimer -= dt;
      if (this.afterimageTimer <= 0) {
        this.afterimageTimer = CONFIG.player.dodge.afterimageInterval;
        this.fx.afterimage(this.player.group.position, this.player.group.rotation.y, this.player.body.rotation);
      }
    } else {
      this.afterimageTimer = 0;
    }
  }

  /** One-shot VFX/audio keyed off enemy state transitions. */
  private enemyStateEffects(): void {
    const s = this.enemy.state;
    if (s !== this.prevEnemyState) {
      if (s === 'active') {
        const def = this.enemy.attackDef!;
        if (def.hitbox === 'circle') {
          // leap takeoff — the slam impact FX fire on landing (frame loop)
          this.fx.sparks(new THREE.Vector3(this.enemy.pos.x, 0.4, this.enemy.pos.z), 12, 'red');
        } else if (def.hitbox === 'arc') {
          this.fx.trailArc(this.enemy.pos.clone(), this.enemy.heading, def.range);
          this.camCtl.addTrauma(0.18);
        } else {
          this.fx.flash(new THREE.Vector3(this.enemy.pos.x, 1.2, this.enemy.pos.z), 0.4, 0xff5a48);
          this.camCtl.addTrauma(0.2);
        }
      }
      this.prevEnemyState = s;
    }
  }

  /** Whiff sound when the player swing reaches recovery without connecting. */
  private playerAttackWhiffCheck(): void {
    const a = this.player.attackPhase;
    if (a === 'recovery' && this.prevPlayerAttack === 'active' && !this.player.attackHasHit) {
      this.audio.whiff();
    }
    this.prevPlayerAttack = a;
  }

  private hitstop(cfg: { duration: number; scale: number }): void {
    if (cfg.duration <= 0) return;
    this.hitstopT = Math.max(this.hitstopT, cfg.duration);
    this.hitstopScale = cfg.scale;
  }

  // ================================================================
  //  HUD / DEBUG / ROUNDS
  // ================================================================

  private hudTick(): void {
    this.hud.setBars(this.player.hp, this.player.maxHp, this.enemy.hp, this.enemy.maxHp);
    this.hud.setAilments(
      this.enemy.poisonActive ? this.enemy.poisonRemaining : 0,
      this.enemy.state === 'paralyzed' ? Math.max(0, CONFIG.ailments.paralysis.duration - this.enemy.paralysisT) : 0
    );
    this.hud.setCounter(this.counterT > 0 ? this.counterT / CONFIG.perfectDodge.counterWindow : -1);
    // weapon / combo / charge combat state
    this.hud.setCombatState({
      moveset: this.player.moveset,
      comboStage: this.player.comboStage,
      comboChainOpen: this.player.comboChainOpen,
      chargeFrac: this.player.chargePhase === 'charging' ? this.player.chargeFrac : -1,
    });
  }

  private debugTick(rdt: number): void {
    this.debugTimer -= rdt;
    if (this.debugTimer > 0) return;
    this.debugTimer = 0.1;
    this.dbg.updateInfo({
      enemy: this.enemy,
      player: this.player,
      camCtl: this.camCtl,
      timeScale: this.timeScale,
      round: this.round,
      perfectCount: this.perfectCount,
      lastPerfectAt: this.lastPerfectAt,
      simTime: this.simTime,
    });
    this.dbg.updateHitboxes(
      this.enemy.getHitbox(),
      this.player.attackPhase === 'active',
      this.player.pos,
      this.player.group.rotation.y,
      this.enemy.pos,
      this.player.attackRange
    );
  }

  private enterVictory(): void {
    if (this.roundState !== 'fighting') return;
    this.roundState = 'victory';
    this.restartT = 2.8;
    this.audio.victory();
    this.audio.chargeStop();
    const def = this.enemy.def;
    // KILL -> RARITY ROLL -> ITEM ROLL (rarity pipeline in data.ts)
    const drops = this.profile.rollDrops(def.id);
    this.profile.addParts(drops);
    this.profile.registerWin(def.id);
    this.pendingResult = { victory: true, enemyName: def.name, drops };
    const list = drops.length
      ? drops.map((d) => `${RARITIES[PARTS[d.part].rarity].name} ${PARTS[d.part].name} ×${d.amount}`).join('  ·  ')
      : 'no drops';
    this.hud.showOverlay('VICTORY', `Spoils: ${list}`);
  }

  private enterDefeat(): void {
    if (this.roundState !== 'fighting') return;
    this.roundState = 'defeat';
    this.restartT = 2.8;
    this.audio.defeat();
    this.pendingResult = { victory: false, enemyName: this.enemy.def.name, drops: [] };
    this.hud.showOverlay('DEFEATED', 'Watch the red telegraphs — dodge INTO the hitbox timing for a PERFECT DODGE.');
  }

  private roundTick(rdt: number): void {
    if (this.roundState === 'victory' || this.roundState === 'defeat') {
      this.restartT -= rdt;
      if (this.restartT <= 0) this.openHub(this.pendingResult);
    }
  }

  /** Show the hub (game start, after a fight, or ESC retreat). */
  openHub(result: HubResult | null): void {
    this.roundState = 'hub';
    this.pendingResult = null;
    this.restartT = 0;
    this.audio.telegraphStop();
    this.telegraphs.clear();
    this.hud.hideOverlay();
    this.hud.setVisible(false);
    this.hub.show(result);
  }

  /** Hub -> arena with the chosen opponent and the equipped gear. */
  startFight(enemyId: string): void {
    this.currentEnemyId = enemyId;
    this.enemy.configure(enemyById(enemyId));
    this.hud.setEnemy(this.enemy.def.name);
    this.hub.hide();
    this.hud.setVisible(true);
    this.resetRound(false);
  }

  resetRound(next: boolean): void {
    if (next) this.round++;
    const L = this.profile.loadout();
    this.player.applyGear(L.mods.hp, L.mods.iframes, L.moveset);
    const weaponGear = this.profile.equipped.weapon ? gearById(this.profile.equipped.weapon) : undefined;
    this.hud.setWeapon(weaponGear?.name ?? 'Iron Blade', L.moveset);
    this.roundState = 'fighting';
    this.restartT = 0;
    this.counterT = 0;
    this.perfectCount = 0;
    this.lastPerfectAt = null;
    this.hitstopT = 0;
    this.slowmoT = 0;
    this.timeScale = 1;
    this.player.reset(0, -5.6);
    this.enemy.reset(0, 5.6);
    this.fx.clear();
    this.telegraphs.clear();
    this.hud.hideOverlay();
    this.camCtl.reset();
    this.camCtl.snap(this.player.pos, this.enemy.pos);
  }

  // ---- external snapshot (window.__game.state()) ----
  snapshot(): Record<string, unknown> {
    return {
      round: this.round,
      roundState: this.roundState,
      timeScale: this.timeScale,
      simTime: this.simTime,
      player: {
        hp: this.player.hp,
        dead: this.player.dead,
        pos: { x: this.player.pos.x, z: this.player.pos.z },
        dodgePhase: this.player.dodgePhase,
        invulnerable: this.player.invulnerable,
        attackPhase: this.player.attackPhase,
        moveset: this.player.moveset,
        comboStage: this.player.comboStage,
        chargePhase: this.player.chargePhase,
        chargeFrac: this.player.chargeFrac,
        swingDamageMult: this.player.swingDamageMult,
      },
      enemy: {
        hp: this.enemy.hp,
        dead: this.enemy.dead,
        pos: { x: this.enemy.pos.x, z: this.enemy.pos.z },
        state: this.enemy.state,
        attackId: this.enemy.attackId,
        attackT: this.enemy.attackT,
        attackResolved: this.enemy.attackResolved,
        perfectDodged: this.enemy.perfectDodged,
        buildups: { ...this.enemy.buildups },
        poisonActive: this.enemy.poisonActive,
      },
      counterT: this.counterT,
      perfectCount: this.perfectCount,
      camera: {
        x: this.camera.position.x,
        y: this.camera.position.y,
        z: this.camera.position.z,
        fov: this.camera.fov,
      },
    };
  }

  dispose(): void {
    cancelAnimationFrame(this.raf);
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('mousedown', this.onMouseDown);
    window.removeEventListener('mouseup', this.onMouseUp);
    window.removeEventListener('contextmenu', this.onContext);
    window.removeEventListener('resize', this.onResize);
    window.removeEventListener('touchstart', this.onTouchStart);
    window.removeEventListener('touchend', this.onTouchEnd);
    this.telegraphs.clear();
    this.fx.clear();
    this.player.dispose(this.scene);
    this.enemy.dispose(this.scene);
    this.arena.dispose();
    this.hud.dispose();
    this.hub.dispose();
    this.dbg.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
    delete (window as unknown as Record<string, unknown>).__game;
  }
}
