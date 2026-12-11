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
import { CONFIG, type AttackId } from './config';
import { buildArena } from './arena';
import { AudioEngine } from './audio';
import { Effects, Telegraphs } from './effects';
import { CameraController } from './camera-controller';
import { Player } from './player';
import { Enemy, type HitboxSample } from './enemy';
import { Hud } from './hud';
import { Hub, type HubResult } from './hub';
import { Profile } from './profile';
import { ELEMENTS, PARTS, WEAPON_CLASSES, enemyById } from './data';
import type { AilmentType } from './data';
import { DebugOverlay, type DevAction, type DevFlag, type DevHost } from './debug';
import type { DodgeKey } from './player';
import type { WeaponType } from './data';
import { holdsButton } from './data';
import { installTheme } from './theme';
import { pointInArc, pointInLunge, pointInCircle } from './combat-math';
import { buildArrow } from './weapons';
import { Aim } from './aim';
import { RANK_DMG, RANK_HP, objective } from './story';
import { damageTaken, hitBonus } from './skillfx';
import { Reticle } from './reticle';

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
  private currentEnemyId = 'fangmaw';
  private pendingResult: HubResult | null = null;
  private dbg: DebugOverlay;
  // dev panel state
  private devFlags: Record<DevFlag, boolean> = { god: false, freeze: false, onehit: false, counter: false, hitboxes: true };
  private devWeapon: WeaponType | null = null;
  private devTimeScale = 1;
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
  private adrenalineT = 0;
  private rank = 1;
  private combo = 0;
  private lastHitAt = -9;
  private stoodOnce = false;

  private get skills() {
    return this.profile.loadout().skillLevels;
  }

  private get counterWindow() {
    return CONFIG.perfectDodge.counterWindow * (this.skills.patient_counter ? 1.6 : 1);
  }

  private hurtFor(raw: number): void {
    let dmg = damageTaken(raw, this.profile.loadout().mods.defense);
    if (dmg >= this.player.hp && this.skills.last_stand && !this.stoodOnce) {
      this.stoodOnce = true;
      dmg = this.player.hp - 1;
      this.hud.showHitLabel('LAST STAND');
    }
    this.player.takeDamage(dmg);
  }
  round = 1;
  perfectCount = 0;
  lastPerfectAt: number | null = null;
  private roundState: 'hub' | 'fighting' | 'victory' | 'defeat' = 'hub';
  private restartT = 0; // real seconds until auto reset
  private prevEnemyState = 'idle' as string;
  private prevPlayerAttack = 'none' as string;
  private afterimageTimer = 0;
  private fpsAcc = 0;
  private fpsFrames = 0;
  private fps = 60;
  private debugTimer = 0;

  private aim = new Aim();
  private reticle!: Reticle;
  private enemyTop = 2;
  private onAimMouse = (e: MouseEvent) => {
    if (this.roundState === 'fighting' && this.player.weaponClass.ranged && performance.now() - this.lastTouchAt > 600) {
      this.aim.turn(-e.movementX * 0.004, -e.movementY * 0.003);
    }
  };
  /** iOS grants motion access only from a gesture. */
  private onGesture = () => { if (this.roundState === 'fighting' && this.player.weaponClass.ranged) this.aim.enable(); };

  /** Arrows in flight (longbow). Aim locks at release. */
  private arrows: {
    group: THREE.Group;
    pos: THREE.Vector3;
    dir: THREE.Vector3;
    travelled: number;
    dmgMult: number;
    statusMult: number;
    label: string;
    drawn: boolean;
  }[] = [];

  // dispose bookkeeping
  private onKeyDown: (e: KeyboardEvent) => void;
  private onKeyUp: (e: KeyboardEvent) => void;
  private onMouseDown: (e: MouseEvent) => void;
  private onMouseUp: (e: MouseEvent) => void;
  private onTouchMove: (e: TouchEvent) => void;
  private onContext: (e: Event) => void;
  private onResize: () => void;
  private onTouchStart: (e: TouchEvent) => void;
  private onTouchEnd: (e: TouchEvent) => void;
  private touch: { x: number; y: number; t: number; holding: boolean; swiped: boolean } | null = null;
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
    // iOS: stops the long-press loupe / selection (game input listens on window and still fires)
    this.renderer.domElement.addEventListener('touchstart', (e) => e.preventDefault(), { passive: false });

    this.camera = new THREE.PerspectiveCamera(CONFIG.camera.fov, window.innerWidth / window.innerHeight, 0.1, 120);
    this.arena = buildArena(this.scene);
    this.fx = new Effects(this.scene);
    this.telegraphs = new Telegraphs(this.scene);
    this.camCtl = new CameraController(this.camera);

    installTheme();
    this.hud = new Hud(mount, { onMenu: () => this.openHub(null) });
    this.hub = new Hub(mount, this.profile, (id, rank) => { this.startFight(id, rank); this.onGesture(); });
    this.reticle = new Reticle(mount, () => { this.aim.enable(); this.aim.recenter(); });
    window.addEventListener('mousemove', this.onAimMouse);
    window.addEventListener('click', this.onGesture);
    window.addEventListener('touchend', this.onGesture);
    this.dbg = new DebugOverlay(mount, this.scene, this.devHost());

    // ---- entities ----
    this.player = new Player(this.scene, this.fx, this.camCtl, {
      onAttackActive: () => this.onPlayerAttackActive(),
      onDodgeStart: () => this.onPlayerDodgeStart(),
      onInvulnChange: () => undefined,
      onChargeLevel: (level) => {
        if (!this.player.weaponClass.ranged || level < 0) return;
        this.audio.chargeLevel(level);
        navigator.vibrate?.(level ? [30, 40, 60] : 30);
        this.fx.ring(this.player.pos.clone(), 1.2 + level, 0.35, level ? 0xff4a20 : 0xffc233, 0.2);
      },
    });
    this.enemy = new Enemy(this.scene, this.telegraphs, this.audio, () => this.simTime);

    // ---- input ----
    this.onKeyDown = (e: KeyboardEvent) => {
      this.audio.unlock();
      if (e.repeat) return;
      const k = e.key.toLowerCase();
      if (k === '`' || k === 'f3') { this.dbg.toggle(); return; }
      if (this.roundState === 'hub') return; // hub is mouse-driven
      switch (k) {
        case 'escape': this.openHub(null); break;
        case 'w': this.player.requestDodge('forward'); break;
        case 's': this.player.requestDodge('back'); break;
        case 'a': this.player.requestDodge('left'); break;
        case 'd': this.player.requestDodge('right'); break;
        case 'r': this.resetRound(false); break;
      }
    };
    this.onKeyUp = () => undefined;
    this.onMouseDown = (e: MouseEvent) => {
      this.audio.unlock();
      if (performance.now() - this.lastTouchAt < 600) return; // ignore emulated mouse after touch
      if (e.button === 0 && this.roundState === 'fighting' && !isUi(e.target)) this.player.pressAttack();
    };
    this.onMouseUp = (e: MouseEvent) => {
      if (performance.now() - this.lastTouchAt < 600) return;
      if (isUi(e.target)) { this.player.releaseAttack(); return; }
      if (e.button === 0) this.player.releaseAttack();
    };
    // touch: SWIPE = dodge in the swipe direction (camera-relative), TAP = attack
    this.onTouchStart = (e: TouchEvent) => {
      this.audio.unlock();
      if (this.roundState !== 'fighting' || e.touches.length !== 1 || isUi(e.target)) { this.touch = null; return; }
      const t = e.touches[0];
      this.touch = { x: t.clientX, y: t.clientY, t: performance.now(), holding: false, swiped: false };
    };
    // moving far = swipe: dodge right away (and drop a held charge)
    this.onTouchMove = (e: TouchEvent) => {
      const st = this.touch;
      if (!st || st.swiped || this.roundState !== 'fighting') return;
      const t = e.touches[0];
      if (!t) return;
      const dx = t.clientX - st.x;
      const dy = t.clientY - st.y;
      if (Math.hypot(dx, dy) >= (st.holding && this.player.weaponClass.ranged ? 70 : 28)) {
        st.swiped = true;
        this.lastTouchAt = performance.now();
        this.player.cancelHold();
        this.player.requestDodge({ sx: dx, sy: dy });
      }
    };
    this.onTouchEnd = (e: TouchEvent) => {
      const st = this.touch;
      this.touch = null;
      if (!st || this.roundState !== 'fighting') return;
      this.lastTouchAt = performance.now();
      e.preventDefault();
      if (st.swiped) return;
      if (st.holding) this.player.releaseAttack();
      else this.player.requestAttack(); // tap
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
    window.addEventListener('touchmove', this.onTouchMove, { passive: true });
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
        setGodMode: (on: boolean) => { this.devFlags.god = on; (CONFIG as { god?: boolean }).god = on; },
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
      this.reticle.update(false, -1, [], false);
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

    const dt = rdt * this.timeScale * this.devTimeScale;
    this.simTime += dt;

    // ---- update entities ----
    // touch hold -> charge / guard (great sword, longbow, sword & shield): holding still for a moment starts it
    const holdFor = holdsButton(this.player.weaponClass);
    if (this.touch && !this.touch.holding && !this.touch.swiped && holdFor !== null
        && performance.now() - this.touch.t > holdFor * 1000 + 60) {
      this.touch.holding = true;
      this.player.beginHold();
    }
    const ranged = !!this.player.weaponClass.ranged;
    this.player.aimYaw = ranged
      ? Math.atan2(this.enemy.pos.x - this.player.pos.x, this.enemy.pos.z - this.player.pos.z) + this.aim.yaw
      : null;
    this.adrenalineT = Math.max(0, this.adrenalineT - rdt);
    const pa = this.player.attackPhase;
    this.player.update(dt, this.enemy.pos, this.enemy.radius, (x, z) => this.enemy.bodyGap(x, z));
    const idleEnemy = this.enemy.state === 'idle' || this.enemy.state === 'position';
    if (!(this.devFlags.freeze && idleEnemy)) {
      this.enemy.update(dt, this.player.pos, {
        attacking: pa === 'approach' || pa === 'charge' || pa === 'windup' || pa === 'active',
        vulnerable: pa === 'recovery' || this.player.dodgePhase === 'recovery',
      });
    }
    if (this.devFlags.counter && this.roundState === 'fighting' && !this.player.dead) {
      this.counterT = this.counterWindow;
      this.player.setCounterGlow(true);
    }
    this.separateBodies();

    // ---- resolve combat ----
    this.resolvePlayerAttack();
    this.updateArrows(dt);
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
    this.reticleTick(ranged);
    this.dbg.tick(rdt);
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

  /** Player melee: damage only when the swing actually connects. Ranged weapons fire projectiles instead. */
  private resolvePlayerAttack(): void {
    if (this.roundState !== 'fighting' || this.player.weaponClass.ranged) return;
    const H = this.player.currentHit;
    if (this.player.attackPhase === 'active' && !this.player.attackHasHit && !this.enemy.dead && !this.enemy.burrowed) {
      // reach is measured to the monster's nearest body surface (a wolf's head counts, its center does not)
      const inRange = this.enemy.bodyGap(this.player.pos.x, this.player.pos.z).gap <= H.range;
      if (!inRange) return;
      this.player.attackHasHit = true;
      const contact = new THREE.Vector3(
        (this.player.pos.x + this.enemy.pos.x) / 2,
        1.15,
        (this.player.pos.z + this.enemy.pos.z) / 2,
      );
      this.playerHitEnemy(H.dmgMult, H.statusMult, H.label, contact);
    }
  }

  /**
   * Shared damage/ailment/feedback pipeline for every landed player hit (melee swings AND arrows).
   * `mult` = the swing's damage multiplier, `label` = the HUD call-out (may be upgraded by the caller's bonuses).
   */
  private playerHitEnemy(dmgMult: number, statusMult: number, label: string, contact: THREE.Vector3): void {
    const H = this.player.currentHit;
    const countered = this.counterT > 0;
    const staggered = this.enemy.state === 'staggered';
    const L = this.profile.loadout();
    const m = this.player.weaponClass.mechanic;

    // weapon raw damage (Attack Up) + element damage (enemy weakness x Elemental Attack)
    const phys = Math.max(1, L.damage) * L.mods.attackMult;
    const elemMult = L.element ? this.enemy.def.elemMult[L.element.type] : 0;
    const elem = L.element ? L.element.value * elemMult * L.mods.elementMult : 0;
    let dmg = (phys + elem) * dmgMult * CONFIG.tuning.playerDamageMult;
    let ailMult = 1;
    if (countered) {
      // Spear Counter-Thrust: the counter hit is a leaping skewer for double damage instead of the usual bonus
      const counterMult = m.kind === 'skewer' && this.player.swingSkewer
        ? m.mult + L.mods.counterDmg
        : CONFIG.perfectDodge.counterDamageMult + L.mods.counterDmg;
      dmg *= counterMult;
      ailMult = CONFIG.perfectDodge.counterStaggerMult;
      this.counterT = 0; // single enhanced attack
      this.player.setCounterGlow(false);
      this.audio.counter();
    }
    if (staggered) dmg *= CONFIG.ailments.stagger.damageTakenMultiplier;
    const now = performance.now() / 1000;
    this.combo = now - this.lastHitAt < 2 ? this.combo + 1 : 0;
    this.lastHitAt = now;
    const bonus = hitBonus(L.skillLevels, {
      hpFrac: this.player.hp / this.player.maxHp,
      enemyHpFrac: this.enemy.hp / this.enemy.maxHp,
      helpless: staggered || this.enemy.state === 'paralyzed',
      adrenaline: this.adrenalineT > 0,
      combo: this.combo,
      charged: this.player.releaseMode === 'charged',
      roll: Math.random(),
    });
    dmg *= bonus.mult;
    if (bonus.crit) label = label ? `CRIT ${label}` : 'CRIT';
    const heal = Math.min(dmg, this.enemy.hp) * 0.02 * L.skillLevels.life_steal;
    if (!this.player.dead) this.player.hp = Math.min(this.player.maxHp, this.player.hp + heal);
    if (this.devFlags.onehit) dmg = 99999;

    this.enemy.takeDamage(dmg);
    // status weapons: buildup of ONE ailment per hit (scaled by the matching skill)
    const st = L.status;
    const buildMult = !st ? 1 : st.type === 'poison' ? L.mods.poisonBuild : st.type === 'paralysis' ? L.mods.paralysisBuild : L.mods.staggerBuild;
    const fired = this.enemy.dead || !st ? [] : this.enemy.applyAilments(
      { [st.type]: st.value * buildMult * statusMult * ailMult },
      L.mods.poisonDmg
    );
    // Chain whip Snaring Lash: extra stagger buildup + tangled legs
    if (m.kind === 'snare' && this.player.swingSnare && !this.enemy.dead) {
      if (this.enemy.applyAilments({ stagger: m.buildup * ailMult }, L.mods.poisonDmg).includes('stagger')) fired.push('stagger');
      this.enemy.tangle(m.root * (L.skillLevels.snare_master ? 1.6 : 1));
      this.fx.ring(this.enemy.pos.clone(), 2.0, 0.45, 0xffa44a, 0.35);
      this.fx.sparks(new THREE.Vector3(contact.x, 0.4, contact.z), 12, 'white');
    }

    // feedback
    const big = dmgMult >= 1.5 || label === 'RIPOSTE' || label === 'COUNTER-THRUST';
    this.fx.sparks(contact, big ? 26 : dmgMult < 0.7 ? 8 : 16, 'white');
    this.fx.flash(contact, big ? 0.45 : 0.28, 0xffffff);
    if (label) this.hud.showHitLabel(label);
    if (L.element) {
      const hex = ELEMENTS[L.element.type].hex;
      this.fx.flash(contact, elemMult > 1 ? 0.6 : 0.4, hex, 0.22);
      if (elemMult > 1) this.fx.ring(contact.clone().setY(0.05), 1.3, 0.3, hex, 0.3);
    }
    this.audio.hitEnemy();
    this.player.hitConnected(big ? 1.5 : dmgMult < 0.7 ? 0.5 : 1);
    this.hitstop(big ? { duration: CONFIG.hitstop.onPlayerHit.duration * 1.6, scale: CONFIG.hitstop.onPlayerHit.scale } : dmgMult < 0.7 ? { duration: 0.04, scale: 0.1 } : CONFIG.hitstop.onPlayerHit);
    this.camCtl.addTrauma(big ? 0.34 : dmgMult < 0.7 ? 0.1 : 0.22);
    this.ailmentFx(fired);
    void H;
  }

  /** Direction from the camera to the pointer: the monster's middle, nudged by the aim offset. */
  private aimDir(): THREE.Vector3 {
    this.camera.updateMatrixWorld();
    const dir = new THREE.Vector3(this.enemy.pos.x, this.enemyTop * 0.5, this.enemy.pos.z).sub(this.camera.position).normalize();
    const up = new THREE.Vector3(0, 1, 0);
    const right = dir.clone().cross(up).normalize();
    return dir.applyAxisAngle(right, this.aim.pitch).applyAxisAngle(up, this.aim.yaw);
  }

  /** First thing under the pointer: monster, ground, or max range. */
  private aimPoint(): { point: THREE.Vector3; onEnemy: boolean } {
    const dir = this.aimDir();
    const start = Math.max(0, this.camera.position.distanceTo(this.player.pos) - 0.5);
    const p = this.camera.position.clone().addScaledVector(dir, start);
    for (let d = 0; d < CONFIG.bow.maxDist; d += 0.2) {
      if (!this.enemy.dead && !this.enemy.burrowed && p.y <= this.enemyTop && this.enemy.bodyGap(p.x, p.z).gap <= 0.1) {
        return { point: p, onEnemy: true };
      }
      if (p.y <= 0.05) break;
      p.addScaledVector(dir, 0.2);
    }
    return { point: p, onEnemy: false };
  }

  private reticleTick(ranged: boolean): void {
    const on = ranged && this.roundState === 'fighting';
    if (!on) return this.reticle.update(false, -1, [], false);
    this.enemyTop = this.enemy.top();
    const screen = this.camera.position.clone().addScaledVector(this.aimDir(), 10).project(this.camera);
    this.reticle.update(
      true,
      this.player.attackPhase === 'charge' ? this.player.chargeT : -1,
      this.player.weaponClass.charge!.levels.map((l) => l.time),
      this.aimPoint().onEnemy,
      ((screen.x + 1) / 2) * this.mount.clientWidth,
      ((1 - screen.y) / 2) * this.mount.clientHeight,
    );
  }

  /** Arrows in flight: straight line, aim locked at release; Deadeye scores range, shoves punish point-blank. */
  private updateArrows(dt: number): void {
    const B = CONFIG.bow;
    const m = this.player.weaponClass.mechanic;
    for (let i = this.arrows.length - 1; i >= 0; i--) {
      const a = this.arrows[i];
      const step = B.arrowSpeed * (this.skills.ballistics ? 1.4 : 1) * dt;
      // sub-steps so a fast arrow cannot skip through a thin body part
      const n = Math.max(1, Math.ceil(step / 0.2));
      let hit = false;
      for (let k = 0; k < n && !hit; k++) {
        a.travelled += step / n;
        a.pos.addScaledVector(a.dir, step / n);
        hit = !this.enemy.dead && !this.enemy.burrowed && a.pos.y <= this.enemyTop + B.arrowRadius
          && this.enemy.bodyGap(a.pos.x, a.pos.z).gap <= B.arrowRadius;
        if (a.pos.y <= 0) break;
      }
      a.group.position.copy(a.pos);
      const wall = a.pos.y <= 0 || Math.hypot(a.pos.x, a.pos.z) >= CONFIG.arena.radius - 0.25;
      if (hit) {
        // Deadeye: drawn shots from afar are Longshots (+damage); arrows shoved home up close lose damage
        const dist = Math.hypot(this.enemy.pos.x - this.player.pos.x, this.enemy.pos.z - this.player.pos.z);
        let mult = a.dmgMult;
        let statusMult = a.statusMult;
        let label = a.label;
        if (a.drawn && m.kind === 'deadeye') {
          if (dist >= m.minDist) {
            const far = m.bonus + 0.1 * this.skills.deadeye_up;
            mult *= 1 + far;
            statusMult *= 1 + far;
            label = 'LONGSHOT';
          } else if (dist < m.closeDist) {
            mult *= 1 - m.closePenalty;
            statusMult *= 1 - m.closePenalty;
            label = 'SHOVE';
          }
        }
        this.playerHitEnemy(mult, statusMult, label, a.pos.clone());
      }
      if (hit || wall || a.travelled >= B.maxDist) {
        if (!hit && (wall || a.travelled >= B.maxDist)) {
          this.fx.sparks(a.pos.clone(), 4, 'white');
        }
        this.scene.remove(a.group);
        a.group.traverse((o) => {
          const mesh = o as THREE.Mesh;
          if (mesh.geometry) mesh.geometry.dispose();
          const mat = mesh.material as THREE.Material | undefined;
          mat?.dispose();
        });
        this.arrows.splice(i, 1);
      }
    }
  }

  private clearArrows(): void {
    for (const a of this.arrows) {
      this.scene.remove(a.group);
      a.group.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (mesh.geometry) mesh.geometry.dispose();
        const mat = mesh.material as THREE.Material | undefined;
        mat?.dispose();
      });
    }
    this.arrows = [];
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
    } else if (this.player.guarding && !this.player.dead && !this.devFlags.god) {
      // ---- SWORD & SHIELD GUARD ----
      this.enemy.attackResolved = true;
      const def = this.enemy.attackDef!;
      const m = this.player.weaponClass.mechanic;
      const contact = new THREE.Vector3(
        (this.player.pos.x + this.enemy.pos.x) / 2,
        1.0,
        (this.player.pos.z + this.enemy.pos.z) / 2,
      );
      if (m.kind === 'riposte' && this.player.guardT <= m.perfect + 0.12 * this.skills.perfect_guard) {
        // PERFECT BLOCK: no damage, the monster stumbles, Riposte window opens
        this.player.perfectBlocked();
        this.enemy.addStagger(m.staggerGain);
        this.hitstop({ duration: 0.16, scale: 0.05 });
        this.camCtl.kickFov(CONFIG.camera.fovKickPerfect * 0.6);
        this.camCtl.addTrauma(0.3);
        this.audio.counter();
        this.fx.ring(this.player.pos.clone(), 1.6, 0.4, 0x36e0d8, 0.3);
        this.fx.flash(contact, 0.5, 0x36e0d8, 0.25);
        this.fx.sparks(contact, 22, 'white');
        this.hud.showHitLabel('PERFECT BLOCK');
      } else {
        // regular block: chip damage through the shield
        const chip = def.damage * CONFIG.tuning.enemyDamageMult * this.enemy.def.damageMult
          * (m.kind === 'riposte' ? m.chip : 0.25) * (1 - 0.25 * this.skills.guard_up);
        this.hurtFor(chip);
        this.audio.hitEnemy();
        this.camCtl.addTrauma(0.2);
        this.hitstop({ duration: 0.06, scale: 0.2 });
        this.fx.sparks(contact, 14, 'white');
        this.fx.flash(contact, 0.3, 0xffffff, 0.2);
      }
    } else if (!this.player.dead && !this.devFlags.god) {
      // ---- PLAYER HIT ----
      this.enemy.attackResolved = true;
      const def = this.enemy.attackDef!;
      const dmg = def.damage * CONFIG.tuning.enemyDamageMult * this.enemy.def.damageMult;
      this.hurtFor(dmg);
      this.player.hurt(this.enemy.pos.x, this.enemy.pos.z);
      this.player.interrupt();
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

  private triggerPerfectDodge(hb?: HitboxSample): void {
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
    this.player.perfectDodged();
    this.enemy.addStagger(PD.staggerGain); // small stagger from a perfect dodge
    this.counterT = this.counterWindow;
    this.adrenalineT = 6;
    this.player.setCounterGlow(true);
    void hb;
  }

  // ================================================================
  //  AUX SYSTEMS
  // ================================================================

  /**
   * The player is never inside the monster: anything closer than the capsule radius to its nearest body surface is
   * pushed out (except while the monster itself is lunging through, or burrowed). The monster is not pushed.
   */
  private separateBodies(): void {
    if (this.enemy.dead || this.player.dead) return;
    if (this.enemy.burrowed) return;
    if (this.enemy.state === 'active' && this.enemy.attackDef?.hitbox === 'line') return;
    const p = this.player.pos;
    const g = this.enemy.bodyGap(p.x, p.z);
    const min = CONFIG.player.radius + 0.1;
    if (g.gap < min) {
      p.x += g.nx * (min - g.gap);
      p.z += g.nz * (min - g.gap);
    }
  }

  private onPlayerAttackActive(): void {
    this.audio.swing();
    const facing = this.player.group.rotation.y;
    const fwd = new THREE.Vector3(Math.sin(facing), 0, Math.cos(facing));
    const p = this.player.pos.clone().addScaledVector(fwd, 0.55);
    const H = this.player.currentHit;
    const wc = this.player.weaponClass.id;
    if (wc === 'bow') {
      // arrows fly to whatever is under the aim pointer at release
      const origin = this.player.pos.clone().addScaledVector(fwd, 0.5);
      origin.y = 1.12;
      this.enemyTop = this.enemy.top();
      const dir = this.aimPoint().point.sub(origin).normalize();
      const group = buildArrow(weaponTint(this.profile.loadout()));
      group.position.copy(origin);
      group.lookAt(origin.clone().add(dir));
      this.scene.add(group);
      this.arrows.push({
        group, pos: origin.clone(), dir, travelled: 0,
        dmgMult: H.dmgMult, statusMult: H.statusMult, label: H.label,
        drawn: this.player.attackReleaseLevel >= 0,
      });
      this.fx.flash(origin.clone().addScaledVector(dir, 0.5), 0.18, 0xfff2cc, 0.16);
      return;
    }
    if (wc === 'spear') {
      // thrust: a tight vertical crescent where the point lands
      this.fx.slash(p, facing, 0.75, Math.PI / 2);
      return;
    }
    if (wc === 'whip') {
      // crack: a wide low arc sweeping out to the lash's full range
      const wide = H.label === 'SNARING LASH';
      this.fx.trailArc(this.player.pos.clone(), facing, this.player.currentHit.range * 0.95, 0xffffff);
      if (wide) this.fx.ring(this.player.pos.clone().addScaledVector(fwd, this.player.currentHit.range * 0.6), 1.6, 0.35, 0xffa44a, 0.3);
      return;
    }
    const scale = wc === 'greatsword' ? 1.35 + (H.label ? 0.35 : 0) : wc === 'dagger' ? 0.75 : 1;
    const tilt = wc === 'dagger' ? (H.step % 2 ? 0.7 : -0.7) : 0;
    this.fx.slash(p, facing, scale, tilt);
    if (wc === 'greatsword') {
      // heavy swings shake the ground where the blade lands
      const impact = this.player.pos.clone().addScaledVector(fwd, Math.min(H.range * 0.75, 2.6));
      this.fx.ring(impact, H.label ? 3.2 : 2.0, 0.4, 0xffb020, 0.25);
      this.fx.sparks(new THREE.Vector3(impact.x, 0.2, impact.z), H.label ? 22 : 10, 'white');
      this.camCtl.addTrauma(H.label ? 0.3 : 0.12);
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
        this.fx.afterimage(this.player.group, this.player.body);
      }
    } else {
      this.afterimageTimer = 0;
    }
  }

  /** One-shot VFX/audio keyed off enemy state transitions. */
  private enemyStateEffects(): void {
    const s = this.enemy.state;
    if (s !== this.prevEnemyState) {
      const def = this.enemy.attackDef;
      if (s === 'active' && def) {
        const c = this.enemy.attackCenter();
        if (def.hitbox === 'circle') {
          // ground impact (self slam or on the locked target spot)
          this.fx.ring(c.clone(), def.range, 0.55, 0xff5a48, 0.35);
          this.fx.ring(c.clone(), def.range * 0.55, 0.4, 0xff2418, 0.3);
          this.fx.sparks(new THREE.Vector3(c.x, 0.6, c.z), def.burrow ? 34 : 26, def.burrow ? 'white' : 'red');
          this.camCtl.addTrauma(def.burrow ? 0.5 : 0.45);
        } else if (def.hitbox === 'arc') {
          this.fx.trailArc(this.enemy.pos.clone(), this.enemy.heading, def.range);
          this.camCtl.addTrauma(0.18);
        } else {
          this.fx.flash(new THREE.Vector3(this.enemy.pos.x, 1.2, this.enemy.pos.z), 0.4, 0xff5a48);
          this.camCtl.addTrauma(0.2);
        }
      } else if (s === 'windup' && def?.burrow) {
        this.fx.ring(this.enemy.pos.clone(), 1.8, 0.5, 0xb6a070, 0.4);
        this.fx.sparks(new THREE.Vector3(this.enemy.pos.x, 0.3, this.enemy.pos.z), 18, 'white');
      }
      this.prevEnemyState = s;
    }
  }

  /** Whiff sound when the player swing reaches recovery without connecting (arrows may still be flying). */
  private playerAttackWhiffCheck(): void {
    const a = this.player.attackPhase;
    if (a === 'recovery' && this.prevPlayerAttack === 'active' && !this.player.attackHasHit && !this.player.weaponClass.ranged) {
      this.audio.whiff();
      this.player.attackMissed(); // the whip loses its lash rhythm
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
    const e = this.enemy;
    this.hud.setWarning(e.state === 'windup' && e.attackDef ? e.attackDef.name : null, e.windupProgress);
    this.hud.setWeaponHud(this.player.weaponHud);
    this.hud.setCounter(this.counterT > 0 ? Math.min(1, this.counterT / this.counterWindow) : -1);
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
      this.player.currentHit.range, // reach is measured from the player to the nearest body surface
      this.enemy.bodyCircles()
    );
  }

  private enterVictory(): void {
    if (this.roundState !== 'fighting') return;
    this.roundState = 'victory';
    this.player.setVictory(true);
    this.restartT = 2.8;
    this.audio.victory();
    const def = this.enemy.def;
    const drops = this.profile.rollDrops(def.id, Math.random, this.rank);
    this.profile.addParts(drops);
    this.profile.registerWin(def.id);
    this.pendingResult = { victory: true, enemyName: def.name, drops };
    const list = drops.length ? drops.map((d) => `${PARTS[d.part].name} ×${d.amount} (${d.rarity})`).join('  ·  ') : 'no parts dropped';
    const next = this.profile.advance(def.id, this.rank) ? objective(this.profile.progress) : null;
    this.hud.showOverlay('VICTORY', `Spoils: ${list}${next ? ` — New: ${next.target ? `${enemyById(next.target.id).name} rank ${next.target.rank}` : next.chapter}` : ''}`);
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
    this.clearArrows();
    this.hud.hideOverlay();
    this.hud.setVisible(false);
    this.hub.show(result);
  }

  /** Hub -> arena with the chosen opponent and the equipped gear. */
  startFight(enemyId: string, rank = 1): void {
    this.rank = rank;
    this.currentEnemyId = enemyId;
    const base = enemyById(enemyId);
    this.enemy.configure({ ...base, maxHp: Math.round(base.maxHp * RANK_HP[rank - 1]), damageMult: base.damageMult * RANK_DMG[rank - 1] });
    this.camCtl.enemySize = this.enemy.radius;
    this.hud.setEnemy(`${this.enemy.def.name} · Rank ${rank}`);
    this.hub.hide();
    this.hud.setVisible(true);
    this.hud.showHints();
    this.resetRound(false);
  }

  resetRound(next: boolean): void {
    if (next) this.round++;
    const L = this.profile.loadout();
    this.player.applyGear(L.mods.hp, L.mods.iframes);
    this.player.skills = L.skillLevels;
    this.adrenalineT = this.combo = 0;
    this.stoodOnce = false;
    this.player.setWeapon(this.devWeapon ?? L.wtype, weaponTint(L));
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
    this.aim.recenter();
    this.fx.clear();
    this.clearArrows();
    this.telegraphs.clear();
    this.hud.hideOverlay();
    this.camCtl.reset();
    this.camCtl.snap(this.player.pos, this.enemy.pos);
  }

  // ================================================================
  //  DEV PANEL HOST
  // ================================================================

  private devHost(): DevHost {
    return {
      player: () => this.player,
      inFight: () => this.roundState === 'fighting',
      flag: (f) => this.devFlags[f],
      setFlag: (f, on) => {
        this.devFlags[f] = on;
        if (f === 'god') (CONFIG as { god?: boolean }).god = on;
        if (f === 'counter' && !on) { this.counterT = 0; this.player.setCounterGlow(false); }
      },
      weaponOverride: () => this.devWeapon,
      setWeaponOverride: (w) => {
        this.devWeapon = w;
        this.player.setWeapon(w ?? this.profile.loadout().wtype, weaponTint(this.profile.loadout()));
      },
      devTimeScale: () => this.devTimeScale,
      setDevTimeScale: (v) => { this.devTimeScale = v; },
      act: (a, arg) => this.devAct(a, arg),
    };
  }

  private devAct(a: DevAction, arg?: string): void {
    const fighting = this.roundState === 'fighting';
    switch (a) {
      case 'unlockAll': this.profile.unlockAll(); this.hub.refresh(); return;
      case 'give10': this.profile.giveAll(10); this.hub.refresh(); return;
      case 'give99': this.profile.giveAll(99); this.hub.refresh(); return;
      case 'maxLevels': this.profile.maxLevels(); this.hub.refresh(); return;
      case 'resetSave': this.profile.reset(); this.hub.refresh(); return;
      case 'enemy': if (arg) this.startFight(arg); return;
      case 'restart': this.resetRound(false); return;
    }
    if (!fighting) return;
    const p = this.player;
    const e = this.enemy;
    switch (a) {
      case 'healPlayer': if (p.dead) this.resetRound(false); else p.hp = p.maxHp; break;
      case 'hurtPlayer': p.takeDamage(200); p.hurt(e.pos.x, e.pos.z); this.hud.damageVignette(); break;
      case 'killPlayer': p.takeDamage(99999); break;
      case 'killEnemy': e.takeDamage(99999); break;
      case 'healEnemy': if (e.dead) this.resetRound(false); else e.hp = e.maxHp; break;
      case 'perfect': this.triggerPerfectDodge(); break;
      case 'nearEnemy': {
        const dx = p.pos.x - e.pos.x;
        const dz = p.pos.z - e.pos.z;
        const m = Math.hypot(dx, dz) || 1;
        const d = e.radius + 2.2;
        p.teleport(e.pos.x + (dx / m) * d, e.pos.z + (dz / m) * d);
        break;
      }
      case 'poison':
      case 'paralysis':
      case 'stagger': this.ailmentFx(e.applyAilments({ [a]: 9999 }, 1)); break;
      case 'attack': if (arg) e.forceAttack(arg, p.pos); break;
      case 'dodge': p.requestDodge(arg as DodgeKey); break;
      case 'swing': p.pressAttack(); p.releaseAttack(); break;
      case 'flinch': p.hurt(e.pos.x, e.pos.z); break;
      case 'impact': p.hitConnected(1.5); break;
      case 'pulse': p.anim.pulse(); break;
    }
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
    window.removeEventListener('touchmove', this.onTouchMove);
    window.removeEventListener('contextmenu', this.onContext);
    window.removeEventListener('resize', this.onResize);
    window.removeEventListener('touchstart', this.onTouchStart);
    window.removeEventListener('touchend', this.onTouchEnd);
    this.telegraphs.clear();
    this.fx.clear();
    this.clearArrows();
    this.player.dispose(this.scene);
    this.enemy.dispose(this.scene);
    this.arena.dispose();
    window.removeEventListener('mousemove', this.onAimMouse);
    window.removeEventListener('click', this.onGesture);
    window.removeEventListener('touchend', this.onGesture);
    this.aim.dispose();
    this.reticle.dispose();
    this.hud.dispose();
    this.hub.dispose();
    this.dbg.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
    delete (window as unknown as Record<string, unknown>).__game;
  }
}

/** True when a DOM event came from a button / panel (HUD, hub, dev) and must not act as game input. */
function isUi(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest('[data-ui]') !== null;
}

const STATUS_TINT = { poison: 0x6be04a, paralysis: 0xffe14a, stagger: 0xffa44a } as const;

/** Blade tint of the equipped weapon: its element color, else its ailment color, else plain steel. */
function weaponTint(L: { element: { type: 'fire' | 'water' | 'thunder' } | null; status: { type: 'poison' | 'paralysis' | 'stagger' } | null }): number | null {
  if (L.element) return ELEMENTS[L.element.type].hex;
  if (L.status) return STATUS_TINT[L.status.type];
  return null;
}
