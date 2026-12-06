/**
 * HUB — UI only. Shown at game start and after every fight.
 *
 *   Fight   pick an opponent (one card each, details behind a tap)
 *   Forge   craft gear; weapons grouped by class
 *   Gear    loadout summary + 8 slot tiles; tapping a tile opens a picker sheet
 *   Parts   materials you own (toggle to show everything)
 *
 * Phones: tabs live in a bottom bar (thumb reach) and sheets slide up from the bottom.
 * Desktop: tabs sit under the header and sheets are centered. Styling comes from theme.ts tokens.
 */
import {
  ELEMENTS, ELEMENT_ORDER, ENEMIES, GEAR, PARTS, PART_ORDER, RARITIES, SKILLS, SKILL_ORDER, SLOTS, WEAPON_CLASSES,
  dropPool, gearById, gearForSlot,
  type AilmentType, type ElementType, type GearDef, type PartId, type SkillId, type SlotId, type WeaponType,
} from './data';
import { CONFIG, type AttackConfig } from './config';
import type { Drop, Profile } from './profile';
import { installTheme } from './theme';

type Tab = 'fight' | 'forge' | 'equip' | 'inventory';
type Sheet = { kind: 'skill'; id: SkillId } | { kind: 'slot'; id: SlotId } | null;

export interface HubResult {
  victory: boolean;
  enemyName: string;
  drops: Drop[];
}

const SOURCE_NAMES: Record<string, string> = { fangmaw: 'Fangmaw', rockhide: 'Rockhide', venomtail: 'Venomtail', shared: 'Shared' };

const ICON = {
  fight: '<svg viewBox="0 0 24 24"><path d="M5 19L19 5M14 5h5v5M5 5l14 14"/></svg>',
  forge: '<svg viewBox="0 0 24 24"><path d="M4 8h13a3 3 0 0 1-3 3h-1v3h3v3H8v-3h3v-3H8a4 4 0 0 1-4-3z"/></svg>',
  equip: '<svg viewBox="0 0 24 24"><path d="M12 3l7 3v5c0 5-3 8-7 10-4-2-7-5-7-10V6z"/></svg>',
  inventory: '<svg viewBox="0 0 24 24"><path d="M6 4h12l3 5-9 11L3 9zM3 9h18"/></svg>',
};

const TABS: { id: Tab; label: string }[] = [
  { id: 'fight', label: 'Fight' },
  { id: 'forge', label: 'Forge' },
  { id: 'equip', label: 'Gear' },
  { id: 'inventory', label: 'Parts' },
];

export class Hub {
  root: HTMLDivElement;
  private style: HTMLStyleElement;
  private body: HTMLElement;
  private sheetEl: HTMLElement;
  private tab: Tab = 'fight';
  private forgeSlot: SlotId = 'weapon';
  private result: HubResult | null = null;
  private sheet: Sheet = null;
  private showAllParts = false;
  private visible = false;
  private onClick: (e: MouseEvent) => void;

  constructor(mount: HTMLElement, private profile: Profile, private onFight: (enemyId: string) => void) {
    installTheme();
    this.style = document.createElement('style');
    this.style.textContent = CSS;
    document.head.appendChild(this.style);

    this.root = document.createElement('div');
    this.root.className = 'hub';
    this.root.dataset.ui = '';
    this.root.style.display = 'none';
    this.root.innerHTML = `
      <header class="hub-head"><div class="hub-title">ARENA <span>COMBAT</span></div></header>
      <nav class="hub-nav">
        ${TABS.map((t) => `<button data-tab="${t.id}">${ICON[t.id]}<span>${t.label}</span></button>`).join('')}
      </nav>
      <main class="hub-body" data-body></main>
      <div class="hub-sheet" data-sheet data-act="closesheet"></div>
    `;
    mount.appendChild(this.root);
    this.body = this.root.querySelector('[data-body]') as HTMLElement;
    this.sheetEl = this.root.querySelector('[data-sheet]') as HTMLElement;

    this.onClick = (e: MouseEvent) => {
      const t = (e.target as HTMLElement).closest('[data-act],[data-tab]') as HTMLElement | null;
      if (!t || !this.root.contains(t)) return;
      if (t.dataset.tab) {
        this.tab = t.dataset.tab as Tab;
        this.sheet = null;
        this.render();
        this.body.scrollTop = 0;
        return;
      }
      // the sheet backdrop closes only when the backdrop itself is tapped, not its card
      if (t.dataset.act === 'closesheet' && e.target !== t && !(e.target as HTMLElement).closest('[data-close]')) return;
      switch (t.dataset.act) {
        case 'fight': this.onFight(t.dataset.id!); break;
        case 'slot': this.forgeSlot = t.dataset.id as SlotId; this.render(); break;
        case 'forge': this.profile.forge(t.dataset.id!); this.render(); break;
        case 'equip':
          this.profile.equip(t.dataset.slot as SlotId, t.dataset.id === '' ? null : t.dataset.id!);
          this.sheet = null;
          this.render();
          break;
        case 'dismiss': this.result = null; this.render(); break;
        case 'skill': this.sheet = { kind: 'skill', id: t.dataset.id as SkillId }; this.renderSheet(); break;
        case 'pick': this.sheet = { kind: 'slot', id: t.dataset.id as SlotId }; this.renderSheet(); break;
        case 'closesheet': this.sheet = null; this.renderSheet(); break;
        case 'parts': this.showAllParts = !this.showAllParts; this.render(); break;
        case 'goto': this.tab = t.dataset.id as Tab; this.render(); break;
      }
    };
    this.root.addEventListener('click', this.onClick);
  }

  get isOpen(): boolean {
    return this.visible;
  }

  show(result: HubResult | null = null): void {
    this.result = result;
    this.tab = 'fight';
    this.sheet = null;
    this.visible = true;
    this.root.style.display = 'flex';
    this.render();
  }

  hide(): void {
    this.visible = false;
    this.root.style.display = 'none';
  }

  /** Re-render in place (used by the dev panel after it changes the profile). */
  refresh(): void {
    if (this.visible) this.render();
  }

  // ------------------------------------------------------------ rendering

  private render(): void {
    this.root.querySelectorAll('.hub-nav button').forEach((b) => {
      b.classList.toggle('on', (b as HTMLElement).dataset.tab === this.tab);
    });
    let html = this.result ? this.spoilsHtml(this.result) : '';
    switch (this.tab) {
      case 'fight': html += this.fightHtml(); break;
      case 'forge': html += this.forgeHtml(); break;
      case 'equip': html += this.equipHtml(); break;
      case 'inventory': html += this.inventoryHtml(); break;
    }
    const keep = this.body.scrollTop;
    this.body.innerHTML = html;
    this.body.scrollTop = keep;
    this.renderSheet();
  }

  private renderSheet(): void {
    const s = this.sheet;
    if (!s) {
      this.sheetEl.classList.remove('on');
      this.sheetEl.innerHTML = '';
      return;
    }
    this.sheetEl.innerHTML = s.kind === 'skill' ? this.skillSheetHtml(s.id) : this.slotSheetHtml(s.id);
    this.sheetEl.classList.add('on');
  }

  /** Skill card: what it does, per-level effect, your current level and which gear gives it. */
  private skillSheetHtml(id: SkillId): string {
    const sk = SKILLS[id];
    const L = this.profile.loadout();
    const pts = L.skillPoints[id];
    const lvl = L.skillLevels[id];
    const sources = SLOTS.map((s) => {
      const g = this.profile.equipped[s.id] ? gearById(this.profile.equipped[s.id]!) : undefined;
      const p = g?.skills?.[id] ?? 0;
      return p > 0 ? `<li>${g!.name} <b>+${p}</b></li>` : '';
    }).join('');
    const rows = Array.from({ length: sk.max }, (_, i) => i + 1)
      .map((l) => `<div class="hub-lvl ${l === lvl ? 'cur' : l < lvl ? 'done' : ''}"><b>Lv ${l}</b><span>${sk.effect(l)}</span></div>`)
      .join('');
    return `
      <div class="hub-card-sheet">
        <button class="hub-x" data-close data-act="closesheet" aria-label="Close">×</button>
        <div class="hub-sheet-title" style="color:var(--ac-sky)">${sk.name}</div>
        <p class="hub-note">${sk.desc}</p>
        <div class="hub-lvls">${rows}</div>
        <div class="hub-foot">
          <div>Points <b>${pts}</b> / ${sk.max}${pts > sk.max ? ' <span class="hub-dim">(extra wasted)</span>' : ''}</div>
          ${sources ? `<ul class="hub-src">${sources}</ul>` : '<div class="hub-dim">No equipped gear gives this skill.</div>'}
        </div>
      </div>`;
  }

  /** Slot picker: every owned piece for the slot, tap to equip. */
  private slotSheetHtml(slot: SlotId): string {
    const label = SLOTS.find((s) => s.id === slot)!.label;
    const cur = this.profile.equipped[slot];
    const empty = slot === 'weapon' ? '' : `
      <button class="hub-opt ${!cur ? 'on' : ''}" data-act="equip" data-slot="${slot}" data-id="">
        <span class="hub-opt-name hub-dim">Empty</span>${!cur ? '<i>✓</i>' : ''}
      </button>`;
    const opts = this.profile.ownedFor(slot).map((g) => `
      <button class="hub-opt ${g.id === cur ? 'on' : ''}" data-act="equip" data-slot="${slot}" data-id="${g.id}">
        <span class="hub-opt-main"><span class="hub-opt-name">${g.name}</span><span class="hub-tags">${this.gearTagsHtml(g, false)}</span></span>
        ${g.id === cur ? '<i>✓</i>' : ''}
      </button>`).join('');
    return `
      <div class="hub-card-sheet">
        <button class="hub-x" data-close data-act="closesheet" aria-label="Close">×</button>
        <div class="hub-sheet-title">${label}</div>
        <div class="hub-opts">${empty}${opts}</div>
      </div>`;
  }

  private partPill(p: PartId, amount?: number): string {
    const d = PARTS[p];
    return `<span class="ac-chip" style="color:${d.color};border-color:${d.color}">${d.name}${amount ? ` ×${amount}` : ''}</span>`;
  }

  private spoilsHtml(r: HubResult): string {
    const list = r.drops.length
      ? r.drops.map((d) => this.partPill(d.part, d.amount)).join('')
      : '<span class="hub-dim">no parts dropped</span>';
    return r.victory
      ? `<div class="hub-banner win"><div class="hub-banner-top"><b>VICTORY</b><span>${r.enemyName} defeated</span><button data-act="dismiss" aria-label="Dismiss">×</button></div><div class="hub-tags">${list}</div></div>`
      : `<div class="hub-banner lose"><div class="hub-banner-top"><b>DEFEATED</b><span>${r.enemyName} won this round</span><button data-act="dismiss" aria-label="Dismiss">×</button></div></div>`;
  }

  private elementChip(type: ElementType, value: number): string {
    const el = ELEMENTS[type];
    return `<span class="ac-chip" style="color:${el.color};border-color:${el.color}">${el.name} <b style="color:inherit">${value}</b></span>`;
  }

  private statusChip(type: AilmentType, value: number): string {
    const c = type === 'poison' ? 'var(--ac-green)' : type === 'paralysis' ? 'var(--ac-yellow)' : 'var(--ac-orange)';
    const label = type === 'poison' ? 'Poison' : type === 'paralysis' ? 'Paralysis' : 'Stagger';
    return `<span class="ac-chip" style="color:${c};border-color:${c}">${label} <b style="color:inherit">${value}</b></span>`;
  }

  private skillChip(id: SkillId, pts: number): string {
    return `<button class="ac-chip hub-skillchip" data-act="skill" data-id="${id}">${SKILLS[id].name} <b>+${pts}</b></button>`;
  }

  /** Weapon: class + raw damage + (element OR status). Armor / trinket: skills only. */
  private gearTagsHtml(g: GearDef, showClass = true): string {
    if (g.slot === 'weapon') {
      let h = showClass ? `<span class="ac-chip"><b>${WEAPON_CLASSES[g.wtype ?? 'sword'].name}</b></span>` : '';
      h += `<span class="ac-chip">Dmg <b>${g.damage ?? 0}</b></span>`;
      if (g.element) h += this.elementChip(g.element.type, g.element.value);
      if (g.status) h += this.statusChip(g.status.type, g.status.value);
      return h;
    }
    let h = '';
    for (const id of SKILL_ORDER) {
      const pts = g.skills?.[id] ?? 0;
      if (pts > 0) h += this.skillChip(id, pts);
    }
    return h;
  }

  private costHtml(g: GearDef): string {
    const keys = Object.keys(g.cost);
    if (!keys.length) return '<span class="hub-dim">Starter gear</span>';
    return keys
      .sort((a, b) => RARITIES.findIndex((r) => r.id === PARTS[a].rarity) - RARITIES.findIndex((r) => r.id === PARTS[b].rarity))
      .map((p) => {
        const need = g.cost[p] ?? 0;
        const have = this.profile.partCount(p);
        return `<span class="hub-cost ${have >= need ? 'ok' : 'no'}" style="--c:${PARTS[p].color}">${PARTS[p].name} ${have}/${need}</span>`;
      })
      .join('');
  }

  private dropTableHtml(enemyId: string): string {
    return RARITIES.map((r) => {
      const pool = dropPool(enemyId, r.id);
      const names = pool.map((p) => `<span style="color:${PARTS[p.part].color}">${PARTS[p.part].name}${PARTS[p.part].source === 'shared' ? '*' : ''}</span>`).join(', ');
      return `<div class="hub-drop"><b style="color:${r.color}">${r.name} ${r.weight}%</b><span>${names}</span></div>`;
    }).join('');
  }

  // ---------------------------------------------------------------- tabs

  private loadoutLine(): string {
    const w = this.profile.equipped.weapon ? gearById(this.profile.equipped.weapon) : undefined;
    const L = this.profile.loadout();
    const wc = WEAPON_CLASSES[L.wtype];
    const extra = L.element ? ` · ${ELEMENTS[L.element.type].name}` : L.status ? ` · ${L.status.type}` : '';
    return `<button class="hub-loadout" data-act="goto" data-id="equip"><span class="ac-label">Loadout</span><b>${w?.name ?? 'Unarmed'}</b><span class="hub-dim">${wc.name} · ${L.damage}${extra}</span><i>›</i></button>`;
  }

  private fightHtml(): string {
    const cards = ENEMIES.map((e) => {
      const th = e.thresholds;
      const atk = e.attacks.map((a) => (CONFIG.attacks as Record<string, AttackConfig>)[a.id].name).join(' · ');
      const weak = ELEMENT_ORDER.filter((t) => e.elemMult[t] > 1)
        .map((t) => `<span class="ac-chip" style="color:${ELEMENTS[t].color};border-color:${ELEMENTS[t].color}">Weak: ${ELEMENTS[t].name}</span>`).join('');
      const resist = ELEMENT_ORDER.filter((t) => e.elemMult[t] < 1).map((t) => ELEMENTS[t].name).join(', ');
      const wins = this.profile.wins[e.id] ?? 0;
      return `
      <article class="ac-card hub-enemy">
        <div class="hub-enemy-top">
          <div><div class="hub-name">${e.name}</div><div class="ac-label">${e.title}</div></div>
          ${wins ? `<span class="ac-chip">Wins <b>${wins}</b></span>` : ''}
        </div>
        <p class="hub-note">${e.desc}</p>
        <div class="hub-tags"><span class="ac-chip">HP <b>${e.maxHp}</b></span>${weak}</div>
        <details class="hub-details">
          <summary>Details</summary>
          <div class="hub-kv"><span>Attacks</span><b>${atk}</b></div>
          <div class="hub-kv"><span>Poison / Paralysis / Stagger</span><b>${th.poison} / ${th.paralysis} / ${th.stagger}</b></div>
          ${resist ? `<div class="hub-kv"><span>Resists</span><b>${resist}</b></div>` : ''}
          <div class="ac-label" style="margin:10px 0 2px">Drops · ${e.rolls} rolls per kill</div>
          ${this.dropTableHtml(e.id)}
          <div class="hub-dim">* shared material</div>
        </details>
        <button class="ac-btn primary hub-fight" data-act="fight" data-id="${e.id}">Fight</button>
      </article>`;
    }).join('');
    return `${this.loadoutLine()}<div class="hub-grid">${cards}</div>`;
  }

  private forgeHtml(): string {
    const chips = SLOTS.map((s) => `<button class="ac-chip ${s.id === this.forgeSlot ? 'on' : ''}" data-act="slot" data-id="${s.id}">${s.label}</button>`).join('');
    const row = (g: GearDef) => {
      const owned = this.profile.owned.has(g.id);
      const can = this.profile.canForge(g);
      const btn = owned
        ? '<button class="ac-btn" disabled>Owned</button>'
        : can
          ? `<button class="ac-btn primary" data-act="forge" data-id="${g.id}">Forge</button>`
          : '<button class="ac-btn" disabled>Need parts</button>';
      return `
      <div class="hub-row ${can ? 'can' : ''}">
        <div class="hub-row-main">
          <div class="hub-row-title">${g.name}</div>
          <div class="hub-tags">${this.gearTagsHtml(g, false)}</div>
          <div class="hub-tags">${this.costHtml(g)}</div>
        </div>
        ${btn}
      </div>`;
    };
    let list: string;
    if (this.forgeSlot === 'weapon') {
      const groups: WeaponType[] = ['sword', 'dagger', 'greatsword'];
      list = groups.map((wt) => {
        const wc = WEAPON_CLASSES[wt];
        const rows = gearForSlot('weapon').filter((g) => (g.wtype ?? 'sword') === wt).map(row).join('');
        return `<div class="hub-group"><div class="ac-label">${wc.name}</div><p class="hub-note">${wc.desc}</p></div>${rows}`;
      }).join('');
    } else {
      list = gearForSlot(this.forgeSlot).map(row).join('');
    }
    return `<div class="hub-chips">${chips}</div><div class="hub-list">${list}</div>`;
  }

  private equipHtml(): string {
    const total = this.profile.loadout();
    const w = this.profile.equipped.weapon ? gearById(this.profile.equipped.weapon) : undefined;
    const wc = WEAPON_CLASSES[total.wtype];
    const skills = SKILL_ORDER.filter((id) => total.skillPoints[id] > 0).map((id) => {
      const pts = total.skillPoints[id];
      return `<button class="ac-chip hub-skillchip" data-act="skill" data-id="${id}">${SKILLS[id].name} <b>Lv ${total.skillLevels[id]}</b>${pts > SKILLS[id].max ? '<span class="hub-dim"> max</span>' : ''}</button>`;
    }).join('');
    const summary = `
      <section class="ac-card hub-summary">
        <div class="hub-enemy-top"><div><div class="hub-name">${w?.name ?? 'Unarmed'}</div><div class="ac-label">${wc.name}</div></div></div>
        <div class="hub-tags">
          <span class="ac-chip">Dmg <b>${total.damage}</b></span>
          ${total.element ? this.elementChip(total.element.type, total.element.value) : ''}
          ${total.status ? this.statusChip(total.status.type, total.status.value) : ''}
        </div>
        <div class="ac-label" style="margin-top:12px">Active skills</div>
        <div class="hub-tags">${skills || '<span class="hub-dim">None. Equip armor or trinkets.</span>'}</div>
      </section>`;
    const tiles = SLOTS.map((s) => {
      const cur = this.profile.equipped[s.id];
      const g = cur ? gearById(cur) : undefined;
      let sub = '';
      if (g?.slot === 'weapon') sub = `${WEAPON_CLASSES[g.wtype ?? 'sword'].name} · ${g.damage}`;
      else if (g) sub = SKILL_ORDER.filter((id) => (g.skills?.[id] ?? 0) > 0).map((id) => `${SKILLS[id].name} +${g.skills![id]}`).join(', ');
      return `
      <button class="hub-tile ${g ? '' : 'empty'}" data-act="pick" data-id="${s.id}">
        <span class="ac-label">${s.label}</span>
        <span class="hub-tile-name">${g ? g.name : 'Empty'}</span>
        <span class="hub-tile-sub">${sub}</span>
      </button>`;
    }).join('');
    return `${summary}<div class="hub-tiles">${tiles}</div>`;
  }

  private inventoryHtml(): string {
    const anyOwned = PART_ORDER.some((p) => this.profile.partCount(p) > 0);
    const sections = [...RARITIES].reverse().map((r) => {
      const ids = PART_ORDER.filter((p) => PARTS[p].rarity === r.id && (this.showAllParts || this.profile.partCount(p) > 0));
      if (!ids.length) return '';
      const items = ids.map((p) => {
        const n = this.profile.partCount(p);
        const d = PARTS[p];
        return `
        <div class="hub-part ${n ? '' : 'zero'}" style="--c:${d.color}" title="${d.desc}">
          <div class="hub-part-n">${n}</div>
          <div class="hub-part-name">${d.name}</div>
          <div class="ac-label">${SOURCE_NAMES[d.source]}</div>
        </div>`;
      }).join('');
      return `<div class="ac-label" style="color:${r.color};margin:16px 0 8px">${r.name}</div><div class="hub-parts">${items}</div>`;
    }).join('');
    const empty = !anyOwned && !this.showAllParts ? '<p class="hub-note" style="margin-top:24px">No materials yet. Defeat monsters to collect them.</p>' : '';
    return `<div class="hub-chips"><button class="ac-chip ${this.showAllParts ? 'on' : ''}" data-act="parts">Show all materials</button></div>${empty}${sections}`;
  }

  dispose(): void {
    this.root.removeEventListener('click', this.onClick);
    this.style.remove();
    this.root.remove();
  }
}

const CSS = `
.hub{position:absolute;inset:0;z-index:30;display:flex;flex-direction:column;background:rgba(8,10,16,.94);color:var(--ac-tx0);font-family:var(--ac-font);user-select:none;-webkit-user-select:none;pointer-events:auto}
.hub-head{display:flex;align-items:center;padding:calc(var(--ac-s3) + var(--ac-safe-t)) calc(72px + var(--ac-safe-r)) var(--ac-s3) calc(var(--ac-s4) + var(--ac-safe-l))}
.hub-title{font-size:var(--ac-fs-body);font-weight:900;letter-spacing:.34em}
.hub-title span{color:var(--ac-ember)}

.hub-nav{display:flex;order:1;gap:var(--ac-s1);padding:0 var(--ac-s4);border-bottom:1px solid var(--ac-line)}
.hub-nav button{appearance:none;background:none;border:0;border-bottom:2px solid transparent;color:var(--ac-tx2);min-height:var(--ac-touch);padding:0 var(--ac-s4);display:flex;align-items:center;gap:var(--ac-s2);font:700 var(--ac-fs-small)/1 var(--ac-font);letter-spacing:.14em;text-transform:uppercase;cursor:pointer;touch-action:manipulation}
.hub-nav button svg{width:18px;height:18px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}
.hub-nav button:hover{color:var(--ac-tx0)}
.hub-nav button.on{color:var(--ac-tx0);border-bottom-color:var(--ac-ember)}
.hub-body{order:2;flex:1;overflow-y:auto;-webkit-overflow-scrolling:touch;overscroll-behavior:contain;padding:var(--ac-s4) calc(var(--ac-s4) + var(--ac-safe-r)) var(--ac-s6) calc(var(--ac-s4) + var(--ac-safe-l));width:100%;max-width:1040px;margin:0 auto}

.hub-note{margin:0;font-size:var(--ac-fs-small);line-height:1.5;color:var(--ac-tx1)}
.hub-dim{color:var(--ac-tx2);font-size:var(--ac-fs-small)}
.hub-name{font-size:var(--ac-fs-title);font-weight:800;letter-spacing:.06em}
.hub-tags{display:flex;flex-wrap:wrap;gap:6px}
.hub-group{margin:var(--ac-s4) 0 var(--ac-s2)}
.hub-group:first-child{margin-top:0}

.hub-loadout{appearance:none;display:flex;align-items:center;gap:var(--ac-s3);width:100%;min-height:var(--ac-touch);margin-bottom:var(--ac-s4);padding:0 var(--ac-s4);background:var(--ac-bg2);border:1px solid var(--ac-line);border-radius:var(--ac-r-md);color:var(--ac-tx0);font:600 var(--ac-fs-small)/1.2 var(--ac-font);cursor:pointer;text-align:left;touch-action:manipulation}
.hub-loadout b{font-weight:800}
.hub-loadout i{margin-left:auto;font-style:normal;font-size:20px;color:var(--ac-tx2)}

.hub-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:var(--ac-s4)}
.hub-enemy{display:flex;flex-direction:column;gap:var(--ac-s3)}
.hub-enemy-top{display:flex;justify-content:space-between;align-items:flex-start;gap:var(--ac-s3)}
.hub-details{font-size:var(--ac-fs-small);color:var(--ac-tx1);border-top:1px solid var(--ac-line);padding-top:var(--ac-s2)}
.hub-details summary{cursor:pointer;min-height:32px;display:flex;align-items:center;font-weight:700;letter-spacing:.1em;text-transform:uppercase;font-size:var(--ac-fs-label);color:var(--ac-tx2)}
.hub-kv{display:flex;justify-content:space-between;gap:var(--ac-s3);margin:4px 0}
.hub-kv b{color:var(--ac-tx0);font-weight:600;text-align:right}
.hub-drop{display:flex;flex-direction:column;gap:1px;margin:6px 0;font-size:var(--ac-fs-label)}
.hub-fight{width:100%;margin-top:auto}

.hub-chips{display:flex;gap:var(--ac-s2);margin:0 calc(-1 * var(--ac-s4)) var(--ac-s4);padding:0 var(--ac-s4);overflow-x:auto;scrollbar-width:none}
.hub-chips::-webkit-scrollbar{display:none}
.hub-chips .ac-chip{min-height:36px;padding:0 14px;flex:none}
.hub-list{display:flex;flex-direction:column;gap:var(--ac-s2)}
.hub-row{display:grid;grid-template-columns:1fr auto;align-items:center;gap:var(--ac-s3) var(--ac-s4);background:var(--ac-bg2);border:1px solid var(--ac-line);border-radius:var(--ac-r-md);padding:var(--ac-s3) var(--ac-s4)}
.hub-row.can{border-color:rgba(107,224,74,.45)}
.hub-row-main{display:flex;flex-direction:column;gap:var(--ac-s2);min-width:0}
.hub-row-title{font-size:var(--ac-fs-body);font-weight:800;letter-spacing:.04em}
.hub-row .ac-btn{min-width:112px}
.hub-cost{font-size:var(--ac-fs-label);padding:2px 8px;border-radius:var(--ac-r-pill);border:1px solid var(--c);color:var(--c)}
.hub-cost.no{opacity:.4}
.hub-skillchip{color:var(--ac-sky);border-color:rgba(127,208,255,.4)}
.hub-skillchip b{color:var(--ac-sky)}

.hub-summary{display:flex;flex-direction:column;gap:var(--ac-s2);margin-bottom:var(--ac-s4)}
.hub-tiles{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:var(--ac-s2)}
.hub-tile{appearance:none;display:flex;flex-direction:column;gap:4px;min-height:84px;padding:var(--ac-s3);background:var(--ac-bg2);border:1px solid var(--ac-line);border-radius:var(--ac-r-md);color:var(--ac-tx0);text-align:left;font-family:var(--ac-font);cursor:pointer;touch-action:manipulation}
.hub-tile:hover{border-color:var(--ac-line-strong)}
.hub-tile.empty{border-style:dashed}
.hub-tile.empty .hub-tile-name{color:var(--ac-tx2)}
.hub-tile-name{font-size:var(--ac-fs-small);font-weight:800}
.hub-tile-sub{font-size:var(--ac-fs-label);line-height:1.35;color:var(--ac-tx2);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}

.hub-parts{display:grid;grid-template-columns:repeat(auto-fill,minmax(120px,1fr));gap:var(--ac-s2)}
.hub-part{border:1px solid var(--c);border-radius:var(--ac-r-md);padding:var(--ac-s2) var(--ac-s3);background:var(--ac-bg2)}
.hub-part.zero{opacity:.35}
.hub-part-n{font-size:22px;font-weight:900;color:var(--c);font-variant-numeric:tabular-nums}
.hub-part-name{font-size:var(--ac-fs-small);font-weight:700}

.hub-banner{border-radius:var(--ac-r-md);padding:var(--ac-s3) var(--ac-s4);margin-bottom:var(--ac-s4);display:flex;flex-direction:column;gap:var(--ac-s2);font-size:var(--ac-fs-small)}
.hub-banner.win{background:rgba(107,224,74,.08);border:1px solid rgba(107,224,74,.4)}
.hub-banner.lose{background:var(--ac-ember-dim);border:1px solid rgba(255,90,72,.4)}
.hub-banner-top{display:flex;align-items:center;gap:var(--ac-s3)}
.hub-banner b{letter-spacing:.2em}
.hub-banner button{margin-left:auto;appearance:none;background:none;border:0;color:var(--ac-tx1);font-size:22px;width:var(--ac-touch);height:32px;cursor:pointer}

.hub-sheet{position:absolute;inset:0;display:none;align-items:center;justify-content:center;background:rgba(4,6,10,.72);z-index:5;padding:var(--ac-s4)}
.hub-sheet.on{display:flex}
.hub-card-sheet{position:relative;width:min(460px,100%);max-height:84%;overflow-y:auto;background:var(--ac-bg1);border:1px solid var(--ac-line-strong);border-radius:var(--ac-r-lg);padding:var(--ac-s5)}
.hub-sheet-title{font-size:var(--ac-fs-title);font-weight:900;letter-spacing:.1em;margin-bottom:var(--ac-s3);padding-right:var(--ac-s6)}
.hub-x{position:absolute;top:var(--ac-s2);right:var(--ac-s2);appearance:none;background:none;border:0;color:var(--ac-tx1);font-size:26px;width:var(--ac-touch);height:var(--ac-touch);cursor:pointer}
.hub-lvls{display:flex;flex-direction:column;gap:4px;margin:var(--ac-s3) 0}
.hub-lvl{display:flex;gap:var(--ac-s3);font-size:var(--ac-fs-small);padding:6px 10px;border-radius:var(--ac-r-sm);background:rgba(255,255,255,.04);color:var(--ac-tx2)}
.hub-lvl b{width:44px;color:var(--ac-tx1)}
.hub-lvl.done{color:var(--ac-tx1)}
.hub-lvl.cur{background:rgba(127,208,255,.16);color:var(--ac-tx0);outline:1px solid rgba(127,208,255,.55)}
.hub-foot{font-size:var(--ac-fs-small);color:var(--ac-tx1);display:flex;flex-direction:column;gap:6px}
.hub-foot b{color:var(--ac-tx0)}
.hub-src{margin:0;padding-left:18px}
.hub-opts{display:flex;flex-direction:column;gap:var(--ac-s2)}
.hub-opt{appearance:none;display:flex;align-items:center;gap:var(--ac-s3);min-height:var(--ac-touch);padding:var(--ac-s3);background:var(--ac-bg2);border:1px solid var(--ac-line);border-radius:var(--ac-r-md);color:var(--ac-tx0);text-align:left;font-family:var(--ac-font);cursor:pointer;touch-action:manipulation}
.hub-opt.on{border-color:var(--ac-white)}
.hub-opt-main{display:flex;flex-direction:column;gap:6px;flex:1;min-width:0}
.hub-opt-name{font-size:var(--ac-fs-body);font-weight:800}
.hub-opt i{font-style:normal;font-weight:900;color:var(--ac-white)}
.hub-opt .hub-skillchip{pointer-events:none}

@media (max-width:760px){
  .hub-nav{position:fixed;left:0;right:0;bottom:0;order:3;justify-content:space-around;gap:0;padding:0 var(--ac-safe-r) var(--ac-safe-b) var(--ac-safe-l);background:var(--ac-bg1);border-top:1px solid var(--ac-line-strong);border-bottom:0;z-index:6}
  .hub-nav button{flex:1;flex-direction:column;justify-content:center;gap:4px;padding:0;min-height:56px;border-bottom:0;border-top:2px solid transparent;font-size:10px;letter-spacing:.1em}
  .hub-nav button.on{border-top-color:var(--ac-ember)}
  .hub-body{padding-bottom:calc(72px + var(--ac-safe-b))}
  .hub-sheet{align-items:flex-end;padding:0}
  .hub-card-sheet{width:100%;max-height:82%;border-radius:var(--ac-r-lg) var(--ac-r-lg) 0 0;padding-bottom:calc(var(--ac-s5) + var(--ac-safe-b))}
  .hub-grid{grid-template-columns:1fr}
}
@media (max-width:520px){
  .hub-row{grid-template-columns:1fr}
  .hub-row .ac-btn{width:100%}
  .hub-tiles{grid-template-columns:repeat(2,1fr)}
}
`;
