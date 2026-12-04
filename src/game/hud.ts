/**
 * Minimal combat UI — DOM overlay built once, mutated cheaply each frame.
 * Enemy HP: centered, wide, top of screen (+ active poison / paralysis chips).
 * Player HP: bottom of screen, under the player.
 * No stagger display. PERFECT DODGE popup / counter chip / damage vignette /
 * victory-defeat overlays.
 */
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

  private perfectTimer = 0;
  private vignetteT = 0;
  private statusCache = '';

  constructor(mount: HTMLElement) {
    this.style = document.createElement('style');
    this.style.textContent = CSS;
    document.head.appendChild(this.style);

    this.root = document.createElement('div');
    this.root.className = 'acp-hud';
    this.root.innerHTML = `
      <div class="acp-enemy">
        <div class="acp-ename" data-ename>ENEMY</div>
        <div class="acp-bar acp-ehp"><i></i></div>
        <div class="acp-esub"><span data-ehp></span></div>
        <div class="acp-status" data-status></div>
        <div class="acp-warn" data-warn></div>
      </div>
      <div class="acp-hitlabel" data-hitlabel></div>
      <div class="acp-perfect" data-perfect>PERFECT DODGE</div>
      <div class="acp-counter" data-counter>
        <svg viewBox="0 0 36 36" class="acp-counter-svg"><circle class="acp-cbg" cx="18" cy="18" r="15.5"/><circle class="acp-cfg" cx="18" cy="18" r="15.5"/></svg>
        <span>COUNTER</span>
      </div>
      <div class="acp-player">
        <div class="acp-charge" data-charge><i></i></div>
        <div class="acp-bar acp-php"><i></i></div>
        <div class="acp-psub" data-php></div>
      </div>
      <div class="acp-bottom">
        <span><b>LMB / TAP</b> Attack <em>(hold: charge great sword)</em></span><span><b>W A S D / SWIPE</b> Dodge</span><span><b>R</b> Restart</span><span><b>ESC</b> Hub</span><span><b>&#96;</b> Debug</span>
      </div>
      <div class="acp-vignette" data-vignette></div>
      <div class="acp-flash" data-flash></div>
      <div class="acp-overlay" data-overlay>
        <div class="acp-ov-title" data-ov-title></div>
        <div class="acp-ov-sub" data-ov-sub></div>
      </div>
    `;
    mount.appendChild(this.root);

    this.phpFill = this.q('.acp-php i');
    this.ehpFill = this.q('.acp-ehp i');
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
    this.counterFill = this.q('.acp-cfg');
    this.vignette = this.q('[data-vignette]');
    this.flashWhite = this.q('[data-flash]');
    this.overlay = this.q('[data-overlay]');
    this.overlayTitle = this.q('[data-ov-title]');
    this.overlaySub = this.q('[data-ov-sub]');
  }

  private q(sel: string): HTMLElement {
    const el = this.root.querySelector(sel);
    if (!el) throw new Error(`HUD element missing: ${sel}`);
    return el as HTMLElement;
  }

  /** Name of the attack being wound up (shown under the enemy bar), or null. */
  setWarning(name: string | null): void {
    const txt = name ? `\u26A0 ${name.toUpperCase()}` : '';
    if (txt === this.warnCache) return;
    this.warnCache = txt;
    this.warnEl.textContent = txt;
    this.warnEl.classList.toggle('acp-on', !!name);
  }

  /** Great sword charge bar: p 0..1, or -1 to hide. level: -1 none, 0 charged, 1 max. */
  setCharge(p: number, level: number): void {
    if (p < 0) {
      this.chargeEl.classList.remove('acp-on');
      return;
    }
    this.chargeEl.classList.add('acp-on');
    this.chargeFill.style.transform = `scaleX(${p})`;
    this.chargeFill.style.background = level >= 1 ? '#ff3a18' : level === 0 ? '#ff9a20' : '#ffe08a';
  }

  showHitLabel(text: string): void {
    this.hitLabel.textContent = text;
    this.hitLabel.classList.add('acp-on');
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
    this.phpText.textContent = `${Math.ceil(playerHp)} / ${playerMax}`;
    this.ehpText.textContent = `${Math.ceil(enemyHp)} / ${enemyMax}`;
  }

  /** Only ACTIVE poison / paralysis are shown (remaining seconds). Stagger is never displayed. */
  setAilments(poison: number, paralysis: number): void {
    let html = '';
    if (poison > 0) html += `<span class="acp-chip acp-poison"><i></i>POISON ${poison.toFixed(1)}s</span>`;
    if (paralysis > 0) html += `<span class="acp-chip acp-para"><i></i>PARALYZED ${paralysis.toFixed(1)}s</span>`;
    if (html !== this.statusCache) {
      this.statusRow.innerHTML = html;
      this.statusCache = html;
    }
  }

  showPerfect(): void {
    this.perfectTimer = 1;
    this.perfectPopup.classList.add('acp-on');
    this.flashWhite.classList.add('acp-on');
  }

  setCounter(frac: number): void {
    // frac: remaining fraction of the counter window, <0 = hidden
    if (frac < 0) {
      this.counterChip.classList.remove('acp-on');
      return;
    }
    this.counterChip.classList.add('acp-on');
    const C = 2 * Math.PI * 15.5;
    this.counterFill.style.strokeDashoffset = `${C * (1 - frac)}`;
  }

  damageVignette(): void {
    this.vignetteT = 1;
    this.vignette.classList.add('acp-on');
  }

  showOverlay(title: string, sub: string): void {
    this.overlayTitle.textContent = title;
    this.overlaySub.textContent = sub;
    this.overlay.classList.add('acp-on');
  }

  hideOverlay(): void {
    this.overlay.classList.remove('acp-on');
  }

  /** rdt = real dt — HUD animations run in real time (readable during slow-mo). */
  update(rdt: number): void {
    if (this.hitLabelTimer > 0) {
      this.hitLabelTimer -= rdt;
      if (this.hitLabelTimer <= 0) this.hitLabel.classList.remove('acp-on');
    }
    if (this.perfectTimer > 0) {
      this.perfectTimer -= rdt * 1.6;
      if (this.perfectTimer <= 0) {
        this.perfectPopup.classList.remove('acp-on');
        this.flashWhite.classList.remove('acp-on');
      }
    }
    if (this.vignetteT > 0) {
      this.vignetteT -= rdt * 1.4;
      if (this.vignetteT <= 0) this.vignette.classList.remove('acp-on');
    }
  }

  dispose(): void {
    this.style.remove();
    this.root.remove();
  }
}

const CSS = `
.acp-hud{position:absolute;inset:0;pointer-events:none;font-family:var(--font-geist-sans,'Segoe UI',sans-serif);color:#e8e8ee;user-select:none;z-index:10}
.acp-enemy{position:absolute;top:18px;left:50%;transform:translateX(-50%);width:min(820px,80vw);text-align:center}
.acp-ename{font-size:13px;letter-spacing:.34em;color:#d6dae3;font-weight:800;margin-bottom:6px;text-shadow:0 2px 6px rgba(0,0,0,.8)}
.acp-bar{height:12px;background:rgba(10,12,18,.72);border:1px solid rgba(255,255,255,.18);border-radius:3px;overflow:hidden;position:relative}
.acp-bar i{position:absolute;inset:0;transform-origin:left center;transition:transform .12s ease-out;border-radius:2px}
.acp-ehp{height:14px}
.acp-ehp i{background:linear-gradient(90deg,#c93a2c,#ff5a48)}
.acp-php i{background:linear-gradient(90deg,#d8dce2,#ffffff)}
.acp-esub{font-size:11px;color:#b7bcc7;margin-top:4px;font-variant-numeric:tabular-nums;letter-spacing:.08em}
.acp-status{display:flex;justify-content:center;gap:8px;margin-top:6px;min-height:20px}
.acp-chip{display:inline-flex;align-items:center;gap:6px;font-size:10px;font-weight:800;letter-spacing:.18em;padding:3px 9px;border-radius:12px;background:rgba(8,10,16,.75);border:1px solid}
.acp-chip i{width:7px;height:7px;border-radius:50%;background:currentColor;box-shadow:0 0 8px currentColor}
.acp-poison{color:#6be04a;border-color:rgba(107,224,74,.6)}
.acp-para{color:#ffe14a;border-color:rgba(255,225,74,.6)}
.acp-player{position:absolute;bottom:40px;left:50%;transform:translateX(-50%);width:min(380px,56vw);text-align:center}
.acp-psub{font-size:11px;color:#b7bcc7;margin-top:4px;font-variant-numeric:tabular-nums;letter-spacing:.08em}
.acp-warn{margin-top:4px;min-height:20px;font-size:14px;font-weight:900;letter-spacing:.28em;color:#ff5a48;text-shadow:0 0 12px rgba(255,40,20,.8),0 2px 4px rgba(0,0,0,.8);opacity:0}
.acp-warn.acp-on{opacity:1;animation:acpwarn .28s infinite alternate}
@keyframes acpwarn{from{transform:scale(1);color:#ffb020}to{transform:scale(1.07);color:#ff3a18}}
.acp-hitlabel{position:absolute;top:56%;left:50%;transform:translate(-50%,-50%) scale(.8);font-size:22px;font-weight:900;letter-spacing:.3em;color:#ffb020;text-shadow:0 0 16px rgba(255,150,30,.9),0 2px 4px rgba(0,0,0,.7);opacity:0;transition:opacity .08s,transform .08s}
.acp-hitlabel.acp-on{opacity:1;transform:translate(-50%,-50%) scale(1.05)}
.acp-charge{height:6px;margin-bottom:8px;background:rgba(10,12,18,.72);border:1px solid rgba(255,255,255,.18);border-radius:3px;overflow:hidden;position:relative;opacity:0;transition:opacity .1s}
.acp-charge.acp-on{opacity:1}
.acp-charge i{position:absolute;inset:0;transform-origin:left center;transform:scaleX(0)}
.acp-bottom em{font-style:normal;color:#6d7280}
.acp-perfect{position:absolute;top:34%;left:50%;transform:translate(-50%,-50%) scale(.7);font-size:26px;font-weight:900;letter-spacing:.3em;color:#7ff3e8;text-shadow:0 0 18px rgba(54,224,216,.9),0 2px 4px rgba(0,0,0,.6);opacity:0;transition:opacity .09s,transform .09s}
.acp-perfect.acp-on{opacity:1;transform:translate(-50%,-50%) scale(1.06)}
.acp-flash{position:absolute;inset:0;background:radial-gradient(ellipse at center,rgba(140,240,230,.16),transparent 62%);opacity:0;transition:opacity .1s}
.acp-flash.acp-on{opacity:1}
.acp-vignette{position:absolute;inset:0;background:radial-gradient(ellipse at center,transparent 46%,rgba(190,30,20,.55) 100%);opacity:0;transition:opacity .25s}
.acp-vignette.acp-on{opacity:1}
.acp-counter{position:absolute;top:118px;left:50%;transform:translateX(-50%);display:flex;align-items:center;gap:8px;opacity:0;transition:opacity .12s;background:rgba(8,16,18,.72);border:1px solid rgba(54,224,216,.6);border-radius:20px;padding:4px 12px 4px 6px;font-size:11px;font-weight:800;letter-spacing:.24em;color:#7ff3e8}
.acp-counter.acp-on{opacity:1}
.acp-counter-svg{width:26px;height:26px;transform:rotate(-90deg)}
.acp-counter-svg .acp-cbg{fill:none;stroke:rgba(54,224,216,.25);stroke-width:3}
.acp-counter-svg .acp-cfg{fill:none;stroke:#36e0d8;stroke-width:3;stroke-dasharray:97.4;stroke-dashoffset:0;stroke-linecap:round}
.acp-bottom{position:absolute;bottom:12px;left:50%;transform:translateX(-50%);display:flex;flex-wrap:wrap;justify-content:center;gap:4px 22px;max-width:94vw;font-size:11px;color:#828792;letter-spacing:.12em}
@media (pointer:coarse){.acp-bottom{display:none}.acp-player{bottom:22px}}
.acp-bottom b{color:#c3c7cf;font-weight:700}
.acp-overlay{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;background:rgba(6,8,12,.55);opacity:0;pointer-events:none;transition:opacity .4s}
.acp-overlay.acp-on{opacity:1}
.acp-ov-title{font-size:44px;font-weight:900;letter-spacing:.3em;text-shadow:0 0 26px rgba(255,255,255,.35)}
.acp-ov-sub{font-size:13px;letter-spacing:.2em;color:#aeb3bd;text-align:center;max-width:80vw}
`;
