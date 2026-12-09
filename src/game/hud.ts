/**
 * Combat HUD — quiet by default.
 *
 *   top centre   enemy: name + live ailments, one thin HP bar, a warning pill only while a big attack winds up
 *   top left     retreat button (touch has no ESC)
 *   bottom       player HP bar; the great sword charge bar and the counter ring appear only when relevant
 *   centre       short-lived call-outs (PERFECT, CHARGED...) and victory / defeat
 *   controls     one faint hint line that fades after a few seconds
 *
 * Built once, mutated cheaply every frame. All colors / sizes come from theme.ts tokens.
 */
import { installTheme } from './theme';
import type { WeaponHudState } from './player';

export interface HudOptions {
  onMenu?: () => void;
}

export class Hud {
  root: HTMLDivElement;
  private style: HTMLStyleElement;

  private phpFill: HTMLElement;
  private ehpFill: HTMLElement;
  private ehpText: HTMLElement;
  private phpText: HTMLElement;
  private enemyName: HTMLElement;
  private statusRow: HTMLElement;
  private warnEl: HTMLElement;
  private warnName: HTMLElement;
  private warnBar: HTMLElement;
  private wName: HTMLElement;
  private wNote: HTMLElement;
  private wBody: HTMLElement;
  private wKind = '';
  private wEls: Record<string, HTMLElement | HTMLElement[]> = {};
  private wCache = '';
  private hitLabel: HTMLElement;
  private hitLabelTimer = 0;
  private warnCache = '';
  private perfectPopup: HTMLElement;
  private counterChip: HTMLElement;
  private counterFill: HTMLElement;
  private vignette: HTMLElement;
  private flashWhite: HTMLElement;
  private overlay: HTMLElement;
  private overlayTitle: HTMLElement;
  private overlaySub: HTMLElement;
  private hints: HTMLElement;

  private perfectTimer = 0;
  private vignetteT = 0;
  private hintT = 0;
  private statusCache = '';
  private onClick: (e: MouseEvent) => void;

  constructor(mount: HTMLElement, private opts: HudOptions = {}) {
    installTheme();
    this.style = document.createElement('style');
    this.style.textContent = CSS;
    document.head.appendChild(this.style);

    this.root = document.createElement('div');
    this.root.className = 'hud';
    this.root.innerHTML = `
      <button class="ac-icon-btn hud-menu" data-ui data-act="menu" aria-label="Retreat to hub" title="Retreat to hub (Esc)">&#9776;</button>
      <div class="hud-enemy">
        <div class="hud-erow">
          <span class="hud-ename" data-ename>ENEMY</span>
          <span class="hud-status" data-status></span>
          <span class="hud-hp ac-num" data-ehp></span>
        </div>
        <div class="ac-bar hud-ebar"><i></i></div>
        <div class="hud-warn" data-warn><span data-warn-name></span><i data-warn-bar></i></div>
      </div>
      <div class="hud-hitlabel" data-hitlabel></div>
      <div class="hud-perfect" data-perfect>PERFECT</div>
      <div class="hud-player">
        <div class="hud-counter" data-counter>
          <svg viewBox="0 0 36 36" class="hud-ring"><circle class="bg" cx="18" cy="18" r="15.5"/><circle class="fg" cx="18" cy="18" r="15.5"/></svg>
          <span>COUNTER</span>
        </div>
        <div class="hud-weapon" data-weapon><div class="hud-wlabel"><span class="ac-label" data-wname></span><span class="hud-wnote" data-wnote></span></div><div class="hud-wbody" data-wbody></div></div>
        <div class="hud-prow"><span class="ac-label">HP</span><span class="hud-hp ac-num" data-php></span></div>
        <div class="ac-bar hud-pbar"><i></i></div>
      </div>
      <div class="hud-hints" data-hints>
        <span class="mouse"><b>Click</b> attack · hold to charge / guard / draw &nbsp; <b>W A S D</b> roll &nbsp; <b>R</b> restart &nbsp; <b>Esc</b> hub</span>
        <span class="touch"><b>Tap</b> attack · hold to charge / guard / draw &nbsp; <b>Swipe</b> roll</span>
      </div>
      <div class="hud-vignette" data-vignette></div>
      <div class="hud-flash" data-flash></div>
      <div class="hud-overlay" data-overlay>
        <div class="hud-ov-title" data-ov-title></div>
        <div class="hud-ov-sub" data-ov-sub></div>
      </div>
    `;
    mount.appendChild(this.root);

    this.phpFill = this.q('.hud-pbar i');
    this.ehpFill = this.q('.hud-ebar i');
    this.phpText = this.q('[data-php]');
    this.ehpText = this.q('[data-ehp]');
    this.enemyName = this.q('[data-ename]');
    this.statusRow = this.q('[data-status]');
    this.warnEl = this.q('[data-warn]');
    this.warnName = this.q('[data-warn-name]');
    this.warnBar = this.q('[data-warn-bar]');
    this.wName = this.q('[data-wname]');
    this.wNote = this.q('[data-wnote]');
    this.wBody = this.q('[data-wbody]');
    this.hitLabel = this.q('[data-hitlabel]');
    this.perfectPopup = this.q('[data-perfect]');
    this.counterChip = this.q('[data-counter]');
    this.counterFill = this.q('.hud-ring .fg');
    this.vignette = this.q('[data-vignette]');
    this.flashWhite = this.q('[data-flash]');
    this.overlay = this.q('[data-overlay]');
    this.overlayTitle = this.q('[data-ov-title]');
    this.overlaySub = this.q('[data-ov-sub]');
    this.hints = this.q('[data-hints]');

    this.phpFill.style.background = 'var(--ac-white)';
    this.ehpFill.style.background = 'linear-gradient(90deg,var(--ac-ember),var(--ac-ember-hi))';

    this.onClick = (e: MouseEvent) => {
      const b = (e.target as HTMLElement).closest('[data-act="menu"]');
      if (b) this.opts.onMenu?.();
    };
    this.root.addEventListener('click', this.onClick);
  }

  private q(sel: string): HTMLElement {
    const el = this.root.querySelector(sel);
    if (!el) throw new Error(`HUD element missing: ${sel}`);
    return el as HTMLElement;
  }

  /** Show the control hints for a few seconds (call at the start of a fight). */
  showHints(): void {
    this.hintT = 7;
    this.hints.classList.add('on');
  }

  /** Name of the attack being wound up + how far the wind-up is (0..1), shown under the enemy bar. */
  setWarning(name: string | null, progress = 0): void {
    const txt = name ? name.toUpperCase() : '';
    if (txt !== this.warnCache) {
      this.warnCache = txt;
      this.warnName.textContent = txt;
      this.warnEl.classList.toggle('on', !!name);
    }
    if (name) this.warnBar.style.transform = `scaleX(${Math.max(0, Math.min(1, progress))})`;
  }

  /**
   * The widget for the equipped weapon's mechanic:
   *   guard   sword & shield: a shield that glows during the perfect-block window, gold while the Riposte window is open
   *   chain   daggers: 4 hit pips + dodge stacks + a window bar that survives dodges
   *   temper  great sword: charge bar with level ticks and a shrinking sweet spot at max charge
   *   skewer  spear: a spear point that lights up while the counter window is open
   *   snare   chain whip: 3 pips filling towards the Snaring Lash
   *   draw    longbow: draw bar with level ticks + the Deadeye (Longshot) range pip
   */
  setWeaponHud(w: WeaponHudState): void {
    if (this.wKind !== w.kind) this.buildWeaponWidget(w);
    const cls = (el: HTMLElement | HTMLElement[], on: boolean, c = 'on') => (Array.isArray(el) ? el : [el]).forEach((e) => e.classList.toggle(c, on));
    if (w.kind === 'guard') {
      cls(this.wBody, w.guarding, 'live');
      cls(this.wBody, w.perfect > 0, 'perfect');
      cls(this.wBody, w.riposte > 0, 'riposte');
      (this.wEls.perfect as HTMLElement).style.transform = `scaleX(${w.guarding ? Math.max(0.001, w.perfect) : 0})`;
      this.wNote.textContent = w.riposte > 0 ? 'RIPOSTE READY' : w.perfect > 0 ? 'PARRY NOW' : '';
    } else if (w.kind === 'chain') {
      (this.wEls.pips as HTMLElement[]).forEach((e, i) => e.classList.toggle('on', i < w.hits));
      (this.wEls.stacks as HTMLElement[]).forEach((e, i) => e.classList.toggle('on', i < w.stacks));
      cls(this.wBody, w.live, 'live');
      (this.wEls.window as HTMLElement).style.transform = `scaleX(${w.window})`;
      this.wNote.textContent = w.bonus > 0 ? `+${Math.round(w.bonus * 100)}% DMG` : '';
    } else if (w.kind === 'temper') {
      const bar = this.wEls.fill as HTMLElement;
      const key = `${w.charge.toFixed(2)}|${w.level}|${w.sweet.toFixed(2)}`;
      if (key !== this.wCache) {
        this.wCache = key;
        bar.style.transform = `scaleX(${Math.max(0, w.charge)})`;
        bar.style.background = w.level >= 1 ? '#ff3a18' : w.level === 0 ? 'var(--ac-orange)' : 'var(--ac-amber)';
        cls(this.wBody, w.charge >= 0, 'live');
        cls(this.wBody, w.sweet >= 0, 'sweet');
        (this.wEls.sweet as HTMLElement).style.opacity = w.sweet >= 0 ? String(0.35 + 0.65 * w.sweet) : '0';
        this.wNote.textContent = w.sweet >= 0 ? 'RELEASE!' : w.level === 0 ? 'CHARGED' : '';
      }
    } else if (w.kind === 'skewer') {
      cls(this.wEls.tip as HTMLElement, w.ready);
      cls(this.wBody, w.ready, 'live');
      this.wNote.textContent = w.ready ? 'COUNTER-THRUST READY' : '';
    } else if (w.kind === 'snare') {
      (this.wEls.pips as HTMLElement[]).forEach((e, i) => e.classList.toggle('on', i < w.count));
      cls(this.wBody, w.next, 'next');
      this.wNote.textContent = w.next ? 'SNARING LASH!' : `${w.count}/${w.every - 1}`;
    } else {
      // draw (longbow)
      const bar = this.wEls.fill as HTMLElement;
      const key = `${w.charge.toFixed(2)}|${w.level}|${w.longshot}`;
      if (key !== this.wCache) {
        this.wCache = key;
        bar.style.transform = `scaleX(${Math.max(0, w.charge)})`;
        bar.style.background = w.level >= 1 ? '#ff3a18' : w.level === 0 ? 'var(--ac-orange)' : 'var(--ac-amber)';
        cls(this.wBody, w.charge >= 0, 'live');
        (this.wEls.ls as HTMLElement).classList.toggle('on', w.longshot);
        this.wNote.textContent = w.level >= 1 ? 'FULL DRAW' : w.level === 0 ? 'DRAWN' : w.longshot ? 'LONGSHOT RANGE' : '';
      }
    }
  }

  private buildWeaponWidget(w: WeaponHudState): void {
    this.wKind = w.kind;
    this.wCache = '';
    this.wName.textContent = w.name.toUpperCase();
    this.wNote.textContent = '';
    this.wEls = {};
    const mk = (n: number, c: string) => Array.from({ length: n }, () => `<i class="${c}"></i>`).join('');
    if (w.kind === 'guard') {
      this.wBody.className = 'hud-wbody guard';
      this.wBody.innerHTML = `<div class="hud-shield"><i data-w="perfect"></i></div>`;
      this.wEls.perfect = this.wBody.querySelector('[data-w="perfect"]') as HTMLElement;
    } else if (w.kind === 'chain') {
      this.wBody.className = 'hud-wbody chain';
      this.wBody.innerHTML = `<div class="row">${mk(w.steps, 'pip')}<span class="gap"></span>${mk(w.maxStacks, 'stk')}</div><div class="hud-wline"><i data-w="window"></i></div>`;
      this.wEls.pips = [...this.wBody.querySelectorAll('.pip')] as HTMLElement[];
      this.wEls.stacks = [...this.wBody.querySelectorAll('.stk')] as HTMLElement[];
      this.wEls.window = this.wBody.querySelector('[data-w="window"]') as HTMLElement;
    } else if (w.kind === 'temper') {
      this.wBody.className = 'hud-wbody temper';
      this.wBody.innerHTML = `<div class="hud-wbar"><i data-w="fill"></i><b data-w="sweet"></b>${w.ticks.map((t) => `<u style="left:${t * 100}%"></u>`).join('')}</div>`;
      this.wEls.fill = this.wBody.querySelector('[data-w="fill"]') as HTMLElement;
      this.wEls.sweet = this.wBody.querySelector('[data-w="sweet"]') as HTMLElement;
    } else if (w.kind === 'skewer') {
      this.wBody.className = 'hud-wbody skewer';
      this.wBody.innerHTML = `<div class="row"><i class="tip"></i></div>`;
      this.wEls.tip = this.wBody.querySelector('.tip') as HTMLElement;
    } else if (w.kind === 'snare') {
      this.wBody.className = 'hud-wbody snare';
      this.wBody.innerHTML = `<div class="row">${mk(w.every - 1, 'pip')}<i class="tip snare-tip"></i></div>`;
      this.wEls.pips = [...this.wBody.querySelectorAll('.pip')] as HTMLElement[];
    } else {
      // draw (longbow)
      this.wBody.className = 'hud-wbody draw';
      this.wBody.innerHTML = `<div class="row"><div class="hud-wbar grow"><i data-w="fill"></i>${w.ticks.map((t) => `<u style="left:${t * 100}%"></u>`).join('')}</div><i class="ls"></i></div>`;
      this.wEls.fill = this.wBody.querySelector('[data-w="fill"]') as HTMLElement;
      this.wEls.ls = this.wBody.querySelector('.ls') as HTMLElement;
    }
  }

  showHitLabel(text: string): void {
    this.hitLabel.textContent = text;
    this.hitLabel.classList.add('on');
    this.hitLabelTimer = 0.7;
  }

  setVisible(v: boolean): void {
    this.root.style.display = v ? '' : 'none';
  }

  setEnemy(name: string): void {
    this.enemyName.textContent = name.toUpperCase();
    this.statusCache = '';
  }

  setBars(playerHp: number, playerMax: number, enemyHp: number, enemyMax: number): void {
    this.phpFill.style.transform = `scaleX(${Math.max(0, playerHp / playerMax)})`;
    this.ehpFill.style.transform = `scaleX(${Math.max(0, enemyHp / enemyMax)})`;
    this.phpText.textContent = `${Math.ceil(playerHp)}`;
    this.ehpText.textContent = `${Math.ceil(enemyHp)}`;
  }

  /** Only ACTIVE poison / paralysis are shown, as small dots with the remaining seconds. */
  setAilments(poison: number, paralysis: number): void {
    let html = '';
    if (poison > 0) html += `<span class="hud-chip poison"><i></i>${poison.toFixed(1)}</span>`;
    if (paralysis > 0) html += `<span class="hud-chip para"><i></i>${paralysis.toFixed(1)}</span>`;
    if (html !== this.statusCache) {
      this.statusRow.innerHTML = html;
      this.statusCache = html;
    }
  }

  showPerfect(): void {
    this.perfectTimer = 1;
    this.perfectPopup.classList.add('on');
    this.flashWhite.classList.add('on');
  }

  setCounter(frac: number): void {
    // frac: remaining fraction of the counter window, <0 = hidden
    if (frac < 0) {
      this.counterChip.classList.remove('on');
      return;
    }
    this.counterChip.classList.add('on');
    const C = 2 * Math.PI * 15.5;
    this.counterFill.style.strokeDashoffset = `${C * (1 - frac)}`;
  }

  damageVignette(): void {
    this.vignetteT = 1;
    this.vignette.classList.add('on');
  }

  showOverlay(title: string, sub: string): void {
    this.overlayTitle.textContent = title;
    this.overlaySub.textContent = sub;
    this.overlay.classList.add('on');
  }

  hideOverlay(): void {
    this.overlay.classList.remove('on');
  }

  /** rdt = real dt — HUD animations run in real time (readable during slow-mo). */
  update(rdt: number): void {
    if (this.hitLabelTimer > 0) {
      this.hitLabelTimer -= rdt;
      if (this.hitLabelTimer <= 0) this.hitLabel.classList.remove('on');
    }
    if (this.perfectTimer > 0) {
      this.perfectTimer -= rdt * 1.6;
      if (this.perfectTimer <= 0) {
        this.perfectPopup.classList.remove('on');
        this.flashWhite.classList.remove('on');
      }
    }
    if (this.vignetteT > 0) {
      this.vignetteT -= rdt * 1.4;
      if (this.vignetteT <= 0) this.vignette.classList.remove('on');
    }
    if (this.hintT > 0) {
      this.hintT -= rdt;
      if (this.hintT <= 0) this.hints.classList.remove('on');
    }
  }

  dispose(): void {
    this.root.removeEventListener('click', this.onClick);
    this.style.remove();
    this.root.remove();
  }
}

const CSS = `
.hud{position:absolute;inset:0;pointer-events:none;font-family:var(--ac-font);color:var(--ac-tx0);user-select:none;-webkit-user-select:none;z-index:10}
.hud-menu{position:absolute;top:calc(var(--ac-s3) + var(--ac-safe-t));left:calc(var(--ac-s3) + var(--ac-safe-l))}

.hud-enemy{position:absolute;top:calc(var(--ac-s3) + var(--ac-safe-t));left:50%;transform:translateX(-50%);width:min(520px,calc(100vw - 168px))}
.hud-erow{display:flex;align-items:center;gap:var(--ac-s2);margin-bottom:6px;min-height:20px}
.hud-ename{font-family:var(--ac-display);font-size:var(--ac-fs-small);font-weight:700;letter-spacing:.24em;text-shadow:0 1px 6px rgba(0,0,0,.8)}
.hud-status{display:flex;gap:6px;flex:1}
.hud-hp{font-size:var(--ac-fs-small);color:var(--ac-tx1);text-shadow:0 1px 4px rgba(0,0,0,.8)}
.hud-ebar{height:8px;background:rgba(10,12,18,.7);box-shadow:0 0 0 1px var(--ac-line-strong)}
.hud-chip{display:inline-flex;align-items:center;gap:5px;font-size:var(--ac-fs-label);font-weight:800;font-variant-numeric:tabular-nums;padding:2px 8px;border-radius:var(--ac-r-pill);background:rgba(8,10,16,.72);border:1px solid currentColor}
.hud-chip i{width:6px;height:6px;border-radius:50%;background:currentColor;box-shadow:0 0 6px currentColor}
.hud-chip.poison{color:var(--ac-green)}
.hud-chip.para{color:var(--ac-yellow)}
.hud-warn{position:absolute;left:50%;top:100%;transform:translateX(-50%);margin-top:8px;padding:3px 12px 6px;overflow:hidden;border-radius:var(--ac-r-pill);background:var(--ac-ember-dim);border:1px solid var(--ac-ember);color:var(--ac-ember-hi);font-size:var(--ac-fs-label);font-weight:900;letter-spacing:.24em;white-space:nowrap;opacity:0;transition:opacity .1s}
.hud-warn i{position:absolute;left:0;right:0;bottom:0;height:3px;background:var(--ac-ember-hi);transform-origin:left center;transform:scaleX(0)}
.hud-warn.on{opacity:1}

.hud-player{position:absolute;bottom:calc(var(--ac-s5) + var(--ac-safe-b));left:50%;transform:translateX(-50%);width:min(300px,56vw)}
.hud-prow{display:flex;justify-content:space-between;align-items:baseline;margin-bottom:4px}
.hud-pbar{height:8px;background:rgba(10,12,18,.7);box-shadow:0 0 0 1px var(--ac-line-strong)}
.hud-weapon{margin-bottom:10px}
.hud-wlabel{display:flex;justify-content:space-between;align-items:baseline;margin-bottom:5px}
.hud-wlabel .ac-label{color:var(--ac-brass)}
.hud-wnote{font:800 var(--ac-fs-label)/1 var(--ac-font);letter-spacing:.16em;color:var(--ac-amber);white-space:nowrap}
.hud-wbody .row{display:flex;align-items:center;gap:6px}
.hud-wbody .gap{width:10px}
.hud-wline{height:2px;margin-top:6px;background:rgba(255,255,255,.1);border-radius:2px;overflow:hidden;position:relative}
.hud-wline i{position:absolute;inset:0;background:var(--ac-brass-hi);transform-origin:left center;transform:scaleX(0)}
/* sword: Flow diamonds */
.hud-wbody .dia{width:16px;height:16px;transform:rotate(45deg) scale(.72);border:1px solid var(--ac-brass);background:rgba(8,6,5,.7);transition:background .1s,box-shadow .1s}
.hud-wbody .dia.on{background:var(--ac-brass-hi);box-shadow:0 0 8px rgba(227,194,126,.6)}
.hud-wbody.ready .dia.on{animation:hudflow .5s infinite alternate;background:#fff3c8}
@keyframes hudflow{from{box-shadow:0 0 6px rgba(255,220,140,.5)}to{box-shadow:0 0 16px rgba(255,220,140,1)}}
/* daggers: chain pips + evasion stacks */
.hud-wbody .pip{width:24px;height:6px;border-radius:2px;background:rgba(255,255,255,.12);transition:background .08s}
.hud-wbody .pip.on{background:var(--ac-tx0)}
.hud-wbody .pip:nth-of-type(4).on{background:var(--ac-ember-hi)}
.hud-wbody .stk{width:9px;height:9px;transform:rotate(45deg);border:1px solid var(--ac-cyan);background:transparent}
.hud-wbody .stk.on{background:var(--ac-cyan);box-shadow:0 0 8px rgba(54,224,216,.7)}
.hud-wbody.chain:not(.live) .hud-wline i{transform:scaleX(0)!important}
/* great sword: charge bar */
.hud-wbar{position:relative;height:8px;border-radius:var(--ac-r-pill);background:rgba(10,8,6,.75);box-shadow:0 0 0 1px var(--ac-line-strong);overflow:hidden}
.hud-wbar i{position:absolute;inset:0;transform-origin:left center;transform:scaleX(0)}
.hud-wbar u{position:absolute;top:0;bottom:0;width:2px;margin-left:-1px;background:rgba(255,255,255,.55)}
.hud-wbar b{position:absolute;top:0;bottom:0;right:0;width:22%;background:rgba(255,255,255,.35);opacity:0;border-left:1px solid #fff}
.hud-wbody.temper:not(.live) .hud-wbar{opacity:.55}
/* sword & shield: guard shield */
.hud-shield{position:relative;width:52px;height:14px;margin:2px 0 1px;border:1px solid var(--ac-brass);border-radius:7px 7px 10px 10px;background:rgba(8,6,5,.7);overflow:hidden}
.hud-shield i{position:absolute;inset:0;transform-origin:left center;transform:scaleX(0);background:var(--ac-cyan);box-shadow:0 0 10px rgba(54,224,216,.8)}
.hud-wbody.guard:not(.live) .hud-shield{opacity:.55}
.hud-wbody.guard.perfect .hud-shield{animation:hudflow .4s infinite alternate;border-color:var(--ac-cyan)}
.hud-wbody.guard.riposte .hud-shield{border-color:var(--ac-brass-hi)}
.hud-wbody.guard.riposte .hud-shield i{background:var(--ac-brass-hi);box-shadow:0 0 12px rgba(255,215,120,.9)}
/* spear: counter-thrust tip */
.hud-wbody .tip{width:0;height:0;border-left:12px solid transparent;border-right:12px solid transparent;border-bottom:18px solid rgba(255,255,255,.14);margin:0 2px;transition:filter .1s}
.hud-wbody .tip.on{border-bottom-color:var(--ac-cyan);filter:drop-shadow(0 0 6px rgba(54,224,216,.9))}
.hud-wbody.skewer.live .tip{animation:hudflow .5s infinite alternate}
/* whip: snare pips + gold tip */
.hud-wbody.snare .pip.on{background:var(--ac-tx0)}
.hud-wbody.snare .snare-tip{border-bottom-color:rgba(255,180,60,.45)}
.hud-wbody.snare.next .snare-tip{border-bottom-color:var(--ac-amber);filter:drop-shadow(0 0 8px rgba(255,180,40,.9));animation:hudflow .35s infinite alternate}
/* longbow: draw bar + deadeye pip */
.hud-wbar.grow{flex:1;height:8px}
.hud-wbody .ls{width:10px;height:10px;transform:rotate(45deg);border:1px solid var(--ac-cyan);background:transparent;flex:none}
.hud-wbody .ls.on{background:var(--ac-cyan);box-shadow:0 0 8px rgba(54,224,216,.7)}
.hud-wbody.draw:not(.live) .hud-wbar{opacity:.55}
.hud-counter{position:absolute;left:50%;bottom:100%;transform:translateX(-50%);margin-bottom:var(--ac-s3);display:flex;align-items:center;gap:var(--ac-s2);opacity:0;transition:opacity .12s;background:rgba(8,16,18,.72);border:1px solid var(--ac-cyan);border-radius:var(--ac-r-pill);padding:3px 12px 3px 5px;font-size:var(--ac-fs-label);font-weight:800;letter-spacing:.2em;color:var(--ac-cyan);white-space:nowrap}
.hud-counter.on{opacity:1}
.hud-ring{width:22px;height:22px;transform:rotate(-90deg)}
.hud-ring .bg{fill:none;stroke:rgba(54,224,216,.25);stroke-width:3}
.hud-ring .fg{fill:none;stroke:var(--ac-cyan);stroke-width:3;stroke-dasharray:97.4;stroke-dashoffset:0;stroke-linecap:round}

.hud-hitlabel{position:absolute;top:58%;left:50%;transform:translate(-50%,-50%) scale(.85);font-size:16px;font-weight:900;letter-spacing:.3em;color:var(--ac-amber);text-shadow:0 0 14px rgba(255,150,30,.8),0 2px 4px rgba(0,0,0,.7);opacity:0;transition:opacity .08s,transform .08s}
.hud-hitlabel.on{opacity:1;transform:translate(-50%,-50%) scale(1)}
.hud-perfect{position:absolute;top:36%;left:50%;transform:translate(-50%,-50%) scale(.8);font-family:var(--ac-display);font-size:20px;font-weight:900;letter-spacing:.3em;color:var(--ac-cyan);text-shadow:0 0 16px rgba(54,224,216,.8),0 2px 4px rgba(0,0,0,.6);opacity:0;transition:opacity .09s,transform .09s;white-space:nowrap}
.hud-perfect.on{opacity:1;transform:translate(-50%,-50%) scale(1)}
.hud-flash{position:absolute;inset:0;background:radial-gradient(ellipse at center,rgba(140,240,230,.14),transparent 62%);opacity:0;transition:opacity .1s}
.hud-flash.on{opacity:1}
.hud-vignette{position:absolute;inset:0;background:radial-gradient(ellipse at center,transparent 46%,rgba(190,30,20,.5) 100%);opacity:0;transition:opacity .25s}
.hud-vignette.on{opacity:1}

.hud-hints{position:absolute;bottom:calc(var(--ac-s2) + var(--ac-safe-b));left:50%;transform:translateX(-50%);max-width:94vw;text-align:center;font-size:var(--ac-fs-label);letter-spacing:.1em;color:var(--ac-tx1);opacity:0;transition:opacity .8s;white-space:nowrap}
.hud-hints.on{opacity:.8}
.hud-hints b{color:var(--ac-tx0)}
.hud-hints .touch{display:none}
@media (pointer:coarse){.hud-hints .mouse{display:none}.hud-hints .touch{display:inline}}

.hud-overlay{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:var(--ac-s3);background:rgba(6,8,12,.5);opacity:0;pointer-events:none;transition:opacity .4s;padding:var(--ac-s5);text-align:center}
.hud-overlay.on{opacity:1}
.hud-ov-title{font-family:var(--ac-display);color:var(--ac-brass-hi);font-size:clamp(24px,6vw,36px);font-weight:900;letter-spacing:.3em;text-indent:.3em;text-shadow:0 0 24px rgba(255,255,255,.3)}
.hud-ov-sub{font-size:var(--ac-fs-small);letter-spacing:.12em;color:var(--ac-tx1);max-width:min(560px,86vw);line-height:1.6}

@media (max-width:560px){
  .hud-ename{letter-spacing:.16em}
}
`;
