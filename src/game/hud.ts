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
  private perfectPopup: HTMLElement;
  private counterChip: HTMLElement;
  private counterFill: HTMLElement;
  private vignette: HTMLElement;
  private flashWhite: HTMLElement;
  private overlay: HTMLElement;
  private overlayTitle: HTMLElement;
  private overlaySub: HTMLElement;
  private weaponChip: HTMLElement;
  private comboPips: HTMLElement;
  private chargeWrap: HTMLElement;
  private chargeFill: HTMLElement;

  private perfectTimer = 0;
  private vignetteT = 0;
  private statusCache = '';
  private combatCache = '';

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
      </div>
      <div class="acp-perfect" data-perfect>PERFECT DODGE</div>
      <div class="acp-counter" data-counter>
        <svg viewBox="0 0 36 36" class="acp-counter-svg"><circle class="acp-cbg" cx="18" cy="18" r="15.5"/><circle class="acp-cfg" cx="18" cy="18" r="15.5"/></svg>
        <span>COUNTER</span>
      </div>
      <div class="acp-player">
        <div class="acp-weapon" data-weapon></div>
        <div class="acp-bar acp-php"><i></i></div>
        <div class="acp-psub" data-php></div>
      </div>
      <div class="acp-combat">
        <div class="acp-combo" data-combo></div>
        <div class="acp-chargewrap" data-chargewrap>
          <div class="acp-chargehead"><span>CHARGE</span><b data-chargelabel></b></div>
          <div class="acp-chargebar"><i data-chargefill></i></div>
        </div>
      </div>
      <div class="acp-bottom">
        <span><b>LMB / TAP</b> Attack</span><span><b>HOLD</b> Charge (great sword)</span><span><b>W A S D / SWIPE</b> Dodge</span><span><b>R</b> Restart</span><span><b>ESC</b> Hub</span>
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
    this.perfectPopup = this.q('[data-perfect]');
    this.counterChip = this.q('[data-counter]');
    this.counterFill = this.q('.acp-cfg');
    this.vignette = this.q('[data-vignette]');
    this.flashWhite = this.q('[data-flash]');
    this.overlay = this.q('[data-overlay]');
    this.overlayTitle = this.q('[data-ov-title]');
    this.overlaySub = this.q('[data-ov-sub]');
    this.weaponChip = this.q('[data-weapon]');
    this.comboPips = this.q('[data-combo]');
    this.chargeWrap = this.q('[data-chargewrap]');
    this.chargeFill = this.q('[data-chargefill]');
    this.chargeLabel = this.q('[data-chargelabel]');
  }

  private chargeLabel: HTMLElement;

  private q(sel: string): HTMLElement {
    const el = this.root.querySelector(sel);
    if (!el) throw new Error(`HUD element missing: ${sel}`);
    return el as HTMLElement;
  }

  setVisible(v: boolean): void {
    this.root.style.display = v ? '' : 'none';
  }

  setEnemy(name: string): void {
    this.enemyName.textContent = name.toUpperCase();
    this.statusCache = '';
  }

  /** Weapon name + moveset chip (shown under the player HP bar). */
  setWeapon(name: string, moveset: 'sword' | 'daggers' | 'greatsword'): void {
    const meta = {
      sword: { tag: 'SWORD', hint: 'balanced' },
      daggers: { tag: 'DAGGERS', hint: 'fast · 3-hit combo' },
      greatsword: { tag: 'GREAT SWORD', hint: 'heavy · hold to charge' },
    }[moveset];
    this.weaponChip.innerHTML =
      `<b>${name.toUpperCase()}</b><span class="acp-wtag acp-w-${moveset}">${meta.tag}</span><span class="acp-whint">${meta.hint}</span>`;
  }

  /** Per-frame combat state: combo pips (daggers) + charge bar (greatsword). */
  setCombatState(s: { moveset: 'sword' | 'daggers' | 'greatsword'; comboStage: number; comboChainOpen: boolean; chargeFrac: number }): void {
    let html = '';
    if (s.moveset === 'daggers') {
      for (let i = 0; i < 3; i++) {
        const on = i <= s.comboStage;
        const next = i === s.comboStage;
        html += `<i class="acp-pip ${on ? 'on' : ''} ${next ? 'next' : ''} ${i === 2 ? 'fin' : ''}"></i>`;
      }
      html += `<span class="acp-combo-label">COMBO</span>`;
    }
    if (html !== this.comboPips.innerHTML) this.comboPips.innerHTML = html;
    this.comboPips.classList.toggle('acp-on', s.moveset === 'daggers');
    this.comboPips.classList.toggle('chain', s.comboChainOpen);

    const charging = s.chargeFrac >= 0;
    this.chargeWrap.classList.toggle('acp-on', charging);
    if (charging) {
      this.chargeFill.style.transform = `scaleX(${s.chargeFrac})`;
      this.chargeWrap.classList.toggle('full', s.chargeFrac >= 1);
      this.chargeLabel.textContent = s.chargeFrac >= 1 ? 'MAX' : `${Math.round(s.chargeFrac * 100)}%`;
    }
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
.acp-weapon{display:flex;align-items:center;justify-content:center;gap:8px;margin-bottom:6px;font-size:11px;letter-spacing:.14em;min-height:18px}
.acp-weapon b{color:#e8e8ee;font-weight:800}
.acp-wtag{font-size:9px;font-weight:900;letter-spacing:.16em;padding:2px 7px;border-radius:9px;border:1px solid}
.acp-w-sword{color:#e8e8ee;border-color:rgba(232,232,238,.5)}
.acp-w-daggers{color:#7ff3e8;border-color:rgba(127,243,232,.6)}
.acp-w-greatsword{color:#ffb43c;border-color:rgba(255,180,60,.6)}
.acp-whint{color:#828792;font-size:10px;letter-spacing:.1em}
.acp-combat{position:absolute;bottom:96px;left:50%;transform:translateX(-50%);display:flex;flex-direction:column;align-items:center;gap:6px}
.acp-combo{display:flex;align-items:center;gap:5px;opacity:0;transition:opacity .12s}
.acp-combo.acp-on{opacity:1}
.acp-pip{width:9px;height:9px;transform:rotate(45deg);background:rgba(255,255,255,.14);border:1px solid rgba(255,255,255,.3);border-radius:2px}
.acp-pip.on{background:#7ff3e8;border-color:#7ff3e8;box-shadow:0 0 6px rgba(127,243,232,.8)}
.acp-pip.fin{width:12px;height:12px}
.acp-pip.next{animation:acpPipPulse 1s infinite}
.acp-combo.chain .acp-pip.next{animation:acpPipPulse .4s infinite}
@keyframes acpPipPulse{0%,100%{transform:rotate(45deg) scale(1)}50%{transform:rotate(45deg) scale(1.35)}}
.acp-combo-label{font-size:9px;font-weight:900;letter-spacing:.22em;color:#828792;margin-left:4px}
.acp-chargewrap{display:flex;flex-direction:column;gap:3px;width:min(220px,50vw);opacity:0;transition:opacity .1s}
.acp-chargewrap.acp-on{opacity:1}
.acp-chargehead{display:flex;justify-content:space-between;font-size:9px;font-weight:900;letter-spacing:.22em;color:#ffb43c}
.acp-chargehead b{font-variant-numeric:tabular-nums}
.acp-chargebar{height:7px;background:rgba(10,12,18,.75);border:1px solid rgba(255,180,60,.5);border-radius:3px;overflow:hidden}
.acp-chargebar i{display:block;height:100%;transform-origin:left center;transform:scaleX(0);background:linear-gradient(90deg,#a8742a,#ffb43c);transition:transform .05s linear}
.acp-chargewrap.full .acp-chargebar i{background:linear-gradient(90deg,#ffb43c,#ffe14a);box-shadow:0 0 10px rgba(255,180,60,.9)}
.acp-chargewrap.full .acp-chargehead b{color:#ffe14a}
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
.acp-bottom{position:absolute;bottom:12px;left:50%;transform:translateX(-50%);display:flex;gap:22px;font-size:11px;color:#828792;letter-spacing:.12em;white-space:nowrap}
.acp-bottom b{color:#c3c7cf;font-weight:700}
.acp-overlay{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;background:rgba(6,8,12,.55);opacity:0;pointer-events:none;transition:opacity .4s}
.acp-overlay.acp-on{opacity:1}
.acp-ov-title{font-size:44px;font-weight:900;letter-spacing:.3em;text-shadow:0 0 26px rgba(255,255,255,.35)}
.acp-ov-sub{font-size:13px;letter-spacing:.2em;color:#aeb3bd;text-align:center;max-width:80vw}
`;
