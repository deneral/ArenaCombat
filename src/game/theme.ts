/**
 * DESIGN SYSTEM — "Iron & Ember".
 *
 * One source of truth for the look of every DOM surface (HUD, hub, dev panel).
 * Tokens become CSS variables (--ac-*) on :root; UI files must use the variables
 * and the base classes below instead of hard-coded colors and sizes.
 *
 * Principles
 *  1. Dark forge surfaces (warm soot, leather), aged brass for frames and titles, parchment for text,
 *     one hot accent (ember). Color is meaning, never decoration: ember = primary action / danger,
 *     cyan = perfect dodge / info, amber = warning / charge, green = success / poison,
 *     element + rarity colors come from data.ts.
 *  2. Quiet by default. Labels are small caps in muted text; numbers are bright and tabular.
 *     Show only what the player needs right now; details sit behind a tap.
 *  3. Thumb first. Touch targets are at least 44px, primary navigation lives at the bottom on
 *     phones, and every screen respects the safe-area insets.
 *  4. One rhythm. 4px spacing grid, three radii, three type sizes for body text, one label style.
 *  5. Real art over vector chrome. Icons are PNG glyphs (public/img/icons, game-icons.net, CC BY 3.0) drawn
 *     through CSS masks so one cream glyph can be tinted by rarity / element. Headings use Cinzel, hub body text
 *     Crimson Text; HUD and dev panel keep the system sans for legibility at small sizes.
 */

export const PALETTE = {
  // surfaces (dark to light): warm soot and leather
  bg0: '#0c0a08',
  bg1: '#14100d',
  bg2: '#1c1612',
  bg3: '#271f19',
  line: 'rgba(233,220,184,0.1)',
  lineStrong: 'rgba(233,220,184,0.22)',
  scrim: 'rgba(8,6,5,0.8)',
  // text: parchment
  tx0: '#f1e6c8',
  tx1: '#b9ab8b',
  tx2: '#7d7260',
  // brass: frames, titles, ornaments
  brass: '#b8924a',
  brassHi: '#e3c27e',
  brassDim: 'rgba(184,146,74,0.3)',
  // accents
  ember: '#ff5a48',
  emberHi: '#ff7a68',
  emberDim: 'rgba(255,90,72,0.16)',
  cyan: '#36e0d8',
  cyanDim: 'rgba(54,224,216,0.14)',
  amber: '#ffb020',
  green: '#6be04a',
  yellow: '#ffe14a',
  orange: '#ffa44a',
  sky: '#7fd0ff',
  white: '#ffffff',
} as const;

export const SPACE = { 1: 4, 2: 8, 3: 12, 4: 16, 5: 24, 6: 32 } as const;
export const RADIUS = { sm: 6, md: 10, lg: 16, pill: 999 } as const;
export const TYPE = { label: 11, small: 12, body: 14, title: 18, display: 28 } as const;
export const TOUCH_MIN = 44;
export const Z = { hud: 10, hub: 30, dev: 45 } as const;

const toKebab = (k: string) => k.replace(/[A-Z]/g, (m) => '-' + m.toLowerCase());

function variables(): string {
  const v: string[] = [];
  for (const [k, val] of Object.entries(PALETTE)) v.push(`--ac-${toKebab(k)}:${val}`);
  for (const [k, val] of Object.entries(SPACE)) v.push(`--ac-s${k}:${val}px`);
  for (const [k, val] of Object.entries(RADIUS)) v.push(`--ac-r-${k}:${val}px`);
  for (const [k, val] of Object.entries(TYPE)) v.push(`--ac-fs-${k}:${val}px`);
  v.push(`--ac-touch:${TOUCH_MIN}px`);
  v.push(`--ac-font:system-ui,-apple-system,'Segoe UI',Roboto,'Helvetica Neue',Arial,sans-serif`);
  v.push(`--ac-display:'Cinzel','Trajan Pro',Georgia,'Times New Roman',serif`);
  v.push(`--ac-serif:'Crimson Text',Georgia,'Times New Roman',serif`);
  v.push(`--ac-mono:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace`);
  v.push('--ac-safe-t:env(safe-area-inset-top,0px)');
  v.push('--ac-safe-b:env(safe-area-inset-bottom,0px)');
  v.push('--ac-safe-l:env(safe-area-inset-left,0px)');
  v.push('--ac-safe-r:env(safe-area-inset-right,0px)');
  return `:root{${v.join(';')}}`;
}

/** Shared building blocks. Surfaces compose these: .ac-btn, .ac-chip, .ac-card, .ac-label, .ac-bar, .ac-icon-btn. */
const BASE = `
.ico{display:inline-block;flex:none;width:1em;height:1em;background-color:currentColor;-webkit-mask:var(--i) center/contain no-repeat;mask:var(--i) center/contain no-repeat}
.ac-label{font-size:var(--ac-fs-label);letter-spacing:.16em;text-transform:uppercase;font-weight:700;color:var(--ac-tx2)}
.ac-num{font-variant-numeric:tabular-nums;color:var(--ac-tx0);font-weight:700}
.ac-card{background:var(--ac-bg2);border:1px solid var(--ac-line);border-radius:var(--ac-r-lg);padding:var(--ac-s4)}
.ac-btn{appearance:none;border:1px solid var(--ac-line-strong);background:var(--ac-bg3);color:var(--ac-tx0);min-height:var(--ac-touch);padding:0 var(--ac-s5);border-radius:var(--ac-r-md);font:700 var(--ac-fs-small)/1 var(--ac-font);letter-spacing:.14em;text-transform:uppercase;cursor:pointer;touch-action:manipulation;transition:background .12s,border-color .12s,transform .06s}
.ac-btn:active:not(:disabled){transform:scale(.97)}
.ac-btn.primary{background:var(--ac-ember);border-color:var(--ac-ember);color:#fff}
.ac-btn.primary:hover:not(:disabled){background:var(--ac-ember-hi)}
.ac-btn.ghost{background:transparent}
.ac-btn:disabled{background:var(--ac-bg2);border-color:var(--ac-line);color:var(--ac-tx2);cursor:default}
.ac-icon-btn{appearance:none;display:grid;place-items:center;width:var(--ac-touch);height:var(--ac-touch);border-radius:var(--ac-r-pill);border:1px solid var(--ac-line-strong);background:var(--ac-scrim);color:var(--ac-tx1);font:700 16px/1 var(--ac-font);cursor:pointer;touch-action:manipulation;pointer-events:auto}
.ac-icon-btn:hover{color:var(--ac-tx0);border-color:var(--ac-tx2)}
.ac-chip{display:inline-flex;align-items:center;gap:6px;min-height:28px;padding:0 10px;border-radius:var(--ac-r-pill);border:1px solid var(--ac-line-strong);background:transparent;color:var(--ac-tx1);font:600 var(--ac-fs-label)/1 var(--ac-font);letter-spacing:.06em;white-space:nowrap}
.ac-chip b{color:var(--ac-tx0)}
button.ac-chip{cursor:pointer;touch-action:manipulation}
.ac-chip.on{background:var(--ac-white);border-color:var(--ac-white);color:var(--ac-bg0)}
.ac-chip.on b{color:var(--ac-bg0)}
.ac-bar{position:relative;height:8px;border-radius:var(--ac-r-pill);background:rgba(255,255,255,.1);overflow:hidden}
.ac-bar>i{position:absolute;inset:0;transform-origin:left center;border-radius:inherit;transition:transform .12s ease-out}
`;

export const THEME_CSS = `${variables()}\n${BASE}`;

const STYLE_ID = 'ac-theme';

/** Inject the tokens once (idempotent). Call from every UI module constructor. */
export function installTheme(): void {
  if (typeof document === 'undefined' || document.getElementById(STYLE_ID)) return;
  const s = document.createElement('style');
  s.id = STYLE_ID;
  s.textContent = THEME_CSS;
  document.head.appendChild(s);
}
