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
  private chargeEl: HTMLElement;
  private chargeFill: HTMLElement;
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
        <div class="hud-warn" data-warn></div>
      </div>
      <div class="hud-hitlabel" data-hitlabel></div>
      <div class="hud-perfect" data-perfect>PERFECT</div>
      <div class="hud-player">
        <div class="hud-counter" data-counter>
          <svg viewBox="0 0 36 36" class="hud-ring"><circle class="bg" cx="18" cy="18" r="15.5"/><circle class="fg" cx="18" cy="18" r="15.5"/></svg>
          <span>COUNTER</span>
        </div>
        <div class="hud-charge" data-charge><i></i></div>
        <div class="hud-prow"><span class="ac-label">HP</span><span class="hud-hp ac-num" data-php></span></div>
        <div class="ac-bar hud-pbar"><i></i></div>
      </div>
      <div class="hud-hints" data-hints>
        <span class="mouse"><b>Click</b> attack · hold to charge &nbsp; <b>W A S D</b> roll &nbsp; <b>R</b> restart &nbsp; <b>Esc</b> hub</span>
        <span class="touch"><b>Tap</b> attack · hold to charge &nbsp; <b>Swipe</b> roll</span>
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
    this.chargeEl = this.q('[data-charge]');
    this.chargeFill = this.q('[data-charge] i');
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

  /** Name of the attack being wound up (shown under the enemy bar), or null. */
  setWarning(name: string | null): void {
    const txt = name ? name.toUpperCase() : '';
    if (txt === this.warnCache) return;
    this.warnCache = txt;
    this.warnEl.textContent = txt;
    this.warnEl.classList.toggle('on', !!name);
  }

  /** Great sword charge bar: p 0..1, or -1 to hide. level: -1 none, 0 charged, 1 max. */
  setCharge(p: number, level: number): void {
    if (p < 0) {
      this.chargeEl.classList.remove('on');
      return;
    }
    this.chargeEl.classList.add('on');
    this.chargeFill.style.transform = `scaleX(${p})`;
    this.chargeFill.style.background = level >= 1 ? '#ff3a18' : level === 0 ? 'var(--ac-orange)' : 'var(--ac-amber)';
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
.hud-warn{position:absolute;left:50%;top:100%;transform:translateX(-50%);margin-top:8px;padding:3px 12px;border-radius:var(--ac-r-pill);background:var(--ac-ember-dim);border:1px solid var(--ac-ember);color:var(--ac-ember-hi);font-size:var(--ac-fs-label);font-weight:900;letter-spacing:.24em;white-space:nowrap;opacity:0;transition:opacity .1s}
.hud-warn.on{opacity:1;animation:hudwarn .3s infinite alternate}
@keyframes hudwarn{from{transform:translateX(-50%) scale(1)}to{transform:translateX(-50%) scale(1.06)}}

.hud-player{position:absolute;bottom:calc(var(--ac-s5) + var(--ac-safe-b));left:50%;transform:translateX(-50%);width:min(300px,56vw)}
.hud-prow{display:flex;justify-content:space-between;align-items:baseline;margin-bottom:4px}
.hud-pbar{height:8px;background:rgba(10,12,18,.7);box-shadow:0 0 0 1px var(--ac-line-strong)}
.hud-charge{height:4px;margin-bottom:8px;border-radius:var(--ac-r-pill);background:rgba(10,12,18,.7);overflow:hidden;position:relative;opacity:0;transition:opacity .1s}
.hud-charge.on{opacity:1}
.hud-charge i{position:absolute;inset:0;transform-origin:left center;transform:scaleX(0)}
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
