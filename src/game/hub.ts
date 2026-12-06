/**
 * HUB — UI only. Shown at game start and after every fight.
 * Tabs: Choose Fight · Forge Gear · Equipment · Inventory.
 * Every skill chip is tappable and opens a detail card.
 * Pure DOM; reads/writes the Profile, tells Game which enemy to fight.
 */
import {
  ELEMENTS, ELEMENT_ORDER, ENEMIES, GEAR, PARTS, PART_ORDER, RARITIES, SKILLS, SKILL_ORDER, SLOTS, WEAPON_CLASSES,
  dropPool, gearById, gearForSlot,
  type AilmentType, type ElementType, type GearDef, type PartId, type SkillId, type SlotId,
} from './data';
import { CONFIG, type AttackConfig } from './config';
import type { Drop, Profile } from './profile';

type Tab = 'fight' | 'forge' | 'equip' | 'inventory';

export interface HubResult {
  victory: boolean;
  enemyName: string;
  drops: Drop[];
}

const SOURCE_NAMES: Record<string, string> = { fangmaw: 'Fangmaw', rockhide: 'Rockhide', venomtail: 'Venomtail', shared: 'Shared' };

export class Hub {
  root: HTMLDivElement;
  private style: HTMLStyleElement;
  private body: HTMLElement;
  private modal: HTMLElement;
  private tab: Tab = 'fight';
  private forgeSlot: SlotId = 'weapon';
  private result: HubResult | null = null;
  private skillOpen: SkillId | null = null;
  private visible = false;
  private onClick: (e: MouseEvent) => void;

  constructor(mount: HTMLElement, private profile: Profile, private onFight: (enemyId: string) => void) {
    this.style = document.createElement('style');
    this.style.textContent = CSS;
    document.head.appendChild(this.style);

    this.root = document.createElement('div');
    this.root.className = 'hub-root';
    this.root.style.display = 'none';
    this.root.innerHTML = `
      <div class="hub-head">
        <div class="hub-title">ARENA <span>COMBAT</span></div>
        <nav class="hub-nav">
          <button data-tab="fight">Choose Fight</button>
          <button data-tab="forge">Forge Gear</button>
          <button data-tab="equip">Equipment</button>
          <button data-tab="inventory">Inventory</button>
        </nav>
      </div>
      <div class="hub-body" data-body></div>
      <div class="hub-modal" data-modal></div>
    `;
    mount.appendChild(this.root);
    this.body = this.root.querySelector('[data-body]') as HTMLElement;
    this.modal = this.root.querySelector('[data-modal]') as HTMLElement;

    this.onClick = (e: MouseEvent) => {
      const t = (e.target as HTMLElement).closest('[data-act],[data-tab]') as HTMLElement | null;
      if (!t || !this.root.contains(t)) return;
      if (t.dataset.tab) {
        this.tab = t.dataset.tab as Tab;
        this.skillOpen = null;
        this.render();
        return;
      }
      switch (t.dataset.act) {
        case 'fight': this.onFight(t.dataset.id!); break;
        case 'slot': this.forgeSlot = t.dataset.id as SlotId; this.render(); break;
        case 'forge': this.profile.forge(t.dataset.id!); this.render(); break;
        case 'equip': this.profile.equip(t.dataset.slot as SlotId, t.dataset.id === '' ? null : t.dataset.id!); this.render(); break;
        case 'dismiss': this.result = null; this.render(); break;
        case 'skill': this.skillOpen = t.dataset.id as SkillId; this.renderModal(); break;
        case 'closeskill': this.skillOpen = null; this.renderModal(); break;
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
    this.skillOpen = null;
    this.visible = true;
    this.root.style.display = 'flex';
    this.render();
  }

  hide(): void {
    this.visible = false;
    this.root.style.display = 'none';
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
    this.body.innerHTML = html;
    this.renderModal();
  }

  /** Tapping any skill chip opens this card: what it does, per-level effect, your current level. */
  private renderModal(): void {
    const id = this.skillOpen;
    if (!id) {
      this.modal.classList.remove('on');
      this.modal.innerHTML = '';
      return;
    }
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
    this.modal.innerHTML = `
      <div class="hub-modal-card">
        <button class="hub-x" data-act="closeskill">×</button>
        <div class="hub-modal-title">${sk.name}</div>
        <div class="hub-desc big">${sk.desc}</div>
        <div class="hub-lvls">${rows}</div>
        <div class="hub-modal-foot">
          <div>Your points: <b>${pts}</b> / ${sk.max} ${pts > sk.max ? '<span class="hub-dim">(extra points are wasted)</span>' : ''}</div>
          <div>Current level: <b>${lvl > 0 ? 'Lv ' + lvl + ' — ' + sk.effect(lvl) : 'not active'}</b></div>
          ${sources ? `<ul class="hub-src">${sources}</ul>` : '<div class="hub-dim">No equipped gear gives this skill.</div>'}
        </div>
      </div>`;
    this.modal.classList.add('on');
  }

  private partPill(p: PartId, amount?: number): string {
    const d = PARTS[p];
    return `<span class="hub-pill rar-${d.rarity}" style="color:${d.color};border-color:${d.color}">${d.name}${amount ? ` ×${amount}` : ''}</span>`;
  }

  private spoilsHtml(r: HubResult): string {
    const list = r.drops.length
      ? r.drops.map((d) => this.partPill(d.part, d.amount)).join('')
      : '<span class="hub-dim">no parts dropped</span>';
    return r.victory
      ? `<div class="hub-banner win"><b>VICTORY</b> — ${r.enemyName} defeated. ${list}<button data-act="dismiss">×</button></div>`
      : `<div class="hub-banner lose"><b>DEFEATED</b> — ${r.enemyName} won this round. No spoils.<button data-act="dismiss">×</button></div>`;
  }

  private elementChip(type: ElementType, value: number): string {
    const el = ELEMENTS[type];
    return `<span class="hub-stat elem" style="color:${el.color};border-color:${el.color}">${el.name} <b>${value}</b></span>`;
  }

  private statusChip(type: AilmentType, value: number): string {
    const label = type === 'poison' ? 'Poison' : type === 'paralysis' ? 'Paralysis' : 'Stagger';
    return `<span class="hub-stat ${type}">${label} <b>${value}</b></span>`;
  }

  /** Tappable skill chip. */
  private skillChip(id: SkillId, pts: number): string {
    return `<button class="hub-stat skill" data-act="skill" data-id="${id}" title="Tap for details">${SKILLS[id].name} <b>+${pts}</b> <i>ⓘ</i></button>`;
  }

  /** Weapon: class + raw damage + (element OR status). Armor / trinket: skills only. */
  private gearTagsHtml(g: GearDef): string {
    let h = '';
    if (g.slot === 'weapon') {
      const wc = WEAPON_CLASSES[g.wtype ?? 'sword'];
      h += `<span class="hub-stat wclass" title="${wc.desc}">${wc.name}</span>`;
      h += `<span class="hub-stat damage">Damage <b>${g.damage ?? 0}</b></span>`;
      if (g.element) h += this.elementChip(g.element.type, g.element.value);
      if (g.status) h += this.statusChip(g.status.type, g.status.value);
      if (!g.element && !g.status) h += '<span class="hub-dim">plain</span>';
      return h;
    }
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

  private fightHtml(): string {
    const cards = ENEMIES.map((e) => {
      const th = e.thresholds;
      const atk = e.attacks.map((a) => (CONFIG.attacks as Record<string, AttackConfig>)[a.id].name).join(' · ');
      const elems = ELEMENT_ORDER.map((t) => {
        const m = e.elemMult[t];
        const tag = m > 1 ? 'weak' : m < 1 ? 'resist' : 'neutral';
        return `<span class="hub-elem ${tag}" style="--c:${ELEMENTS[t].color}">${ELEMENTS[t].name} ${Math.round(m * 100)}%</span>`;
      }).join(' ');
      return `
      <div class="hub-card">
        <div class="hub-card-title">${e.name} <small>${e.title}</small></div>
        <div class="hub-desc">${e.desc}</div>
        <div class="hub-kv"><span>HP</span><b>${e.maxHp}</b></div>
        <div class="hub-kv"><span>Attacks</span><b class="hub-drops">${atk}</b></div>
        <div class="hub-kv"><span>Poison / Paralysis / Stagger</span><b>${th.poison} / ${th.paralysis} / ${th.stagger}</b></div>
        <div class="hub-kv"><span>Elements</span><b class="hub-drops">${elems}</b></div>
        <div class="hub-kv"><span>Victories</span><b>${this.profile.wins[e.id] ?? 0}</b></div>
        <details class="hub-details"><summary>Drops · ${e.rolls} rarity rolls per kill</summary>${this.dropTableHtml(e.id)}<div class="hub-dim">* shared material, drops from any monster</div></details>
        <button class="hub-btn" data-act="fight" data-id="${e.id}">FIGHT</button>
      </div>`;
    }).join('');
    return `<h2>Choose your opponent</h2><div class="hub-grid">${cards}</div>`;
  }

  private forgeHtml(): string {
    const chips = SLOTS.map((s) => `<button class="hub-chip ${s.id === this.forgeSlot ? 'on' : ''}" data-act="slot" data-id="${s.id}">${s.label}</button>`).join('');
    const rows = gearForSlot(this.forgeSlot).map((g) => {
      const owned = this.profile.owned.has(g.id);
      const can = this.profile.canForge(g);
      const btn = owned
        ? '<button class="hub-btn small" disabled>Owned</button>'
        : can
          ? `<button class="hub-btn small" data-act="forge" data-id="${g.id}">Forge</button>`
          : '<button class="hub-btn small" disabled>Missing parts</button>';
      const wdesc = g.slot === 'weapon' ? `<div class="hub-desc">${WEAPON_CLASSES[g.wtype ?? 'sword'].desc}</div>` : '';
      return `
      <div class="hub-row">
        <div class="hub-row-main">
          <div class="hub-row-title">${g.name}</div>
          <div class="hub-desc">${g.desc}</div>
          ${wdesc}
          <div class="hub-stats">${this.gearTagsHtml(g)}</div>
          <div class="hub-costs">${this.costHtml(g)}</div>
        </div>
        ${btn}
      </div>`;
    }).join('');
    return `<h2>Forge gear</h2><div class="hub-chips">${chips}</div><div class="hub-list">${rows}</div>${this.partsStrip()}`;
  }

  private equipHtml(): string {
    const rows = SLOTS.map((s) => {
      const cur = this.profile.equipped[s.id];
      const curGear = cur ? gearById(cur) : undefined;
      const opts = this.profile.ownedFor(s.id)
        .map((g) => `<button class="hub-chip ${g.id === cur ? 'on' : ''}" data-act="equip" data-slot="${s.id}" data-id="${g.id}">${g.name}</button>`)
        .join('');
      const empty = s.id === 'weapon' ? '' : `<button class="hub-chip ${!cur ? 'on' : ''}" data-act="equip" data-slot="${s.id}" data-id="">Empty</button>`;
      return `
      <div class="hub-row">
        <div class="hub-slot">${s.label}</div>
        <div class="hub-row-main">
          <div class="hub-row-title">${curGear ? curGear.name : '<span class="hub-dim">— empty —</span>'}</div>
          <div class="hub-stats">${curGear ? this.gearTagsHtml(curGear) : ''}</div>
          <div class="hub-chips tight">${empty}${opts}</div>
        </div>
      </div>`;
    }).join('');
    const total = this.profile.loadout();
    const wc = WEAPON_CLASSES[total.wtype];
    const weaponTags = [
      `<span class="hub-stat wclass" title="${wc.desc}">${wc.name}</span>`,
      `<span class="hub-stat damage">Damage <b>${total.damage}</b></span>`,
      total.element ? this.elementChip(total.element.type, total.element.value) : '',
      total.status ? this.statusChip(total.status.type, total.status.value) : '',
    ].join('');
    const skills = SKILL_ORDER.map((id) => {
      const pts = total.skillPoints[id];
      if (pts <= 0) return '';
      const lvl = total.skillLevels[id];
      const over = pts > SKILLS[id].max ? ` <span class="hub-dim">(${pts} pts, max ${SKILLS[id].max})</span>` : '';
      return `<button class="hub-skill" data-act="skill" data-id="${id}"><b>${SKILLS[id].name} Lv ${lvl}</b> — ${SKILLS[id].effect(lvl)}${over} <i>ⓘ</i></button>`;
    }).join('');
    return `<h2>Equipment</h2>
      <div class="hub-total"><span class="hub-dim">WEAPON</span> ${weaponTags}</div>
      <div class="hub-skills"><span class="hub-dim">ACTIVE SKILLS · tap for details</span>${skills || '<div class="hub-dim">none — equip armor or trinkets</div>'}</div>
      <div class="hub-list">${rows}</div>`;
  }

  private inventoryHtml(): string {
    const sections = [...RARITIES].reverse().map((r) => {
      const items = PART_ORDER.filter((p) => PARTS[p].rarity === r.id).map((p) => {
        const n = this.profile.partCount(p);
        const d = PARTS[p];
        return `
        <div class="hub-part ${n ? '' : 'zero'}" style="--c:${d.color}">
          <div class="hub-part-n">${n}</div>
          <div class="hub-part-name">${d.name}</div>
          <div class="hub-part-src">${SOURCE_NAMES[d.source]}</div>
          <div class="hub-desc">${d.desc}</div>
        </div>`;
      }).join('');
      return `<h2 style="color:${r.color}">${r.name}</h2><div class="hub-parts">${items}</div>`;
    }).join('');
    const owned = GEAR.filter((g) => this.profile.owned.has(g.id))
      .map((g) => `<span class="hub-pill">${g.name}${this.profile.equipped[g.slot] === g.id ? ' ✓' : ''}</span>`).join('');
    return `${sections}<h2>Owned gear</h2><div class="hub-owned">${owned}</div>`;
  }

  private partsStrip(): string {
    const have = PART_ORDER.filter((p) => this.profile.partCount(p) > 0);
    if (!have.length) return '<div class="hub-strip"><span class="hub-dim">No materials yet — defeat monsters to collect them.</span></div>';
    return `<div class="hub-strip">${have.map((p) => `<span style="color:${PARTS[p].color}">${PARTS[p].name} <b>${this.profile.partCount(p)}</b></span>`).join('')}</div>`;
  }

  dispose(): void {
    this.root.removeEventListener('click', this.onClick);
    this.style.remove();
    this.root.remove();
  }
}

const CSS = `
.hub-root{
  --hub-bg:#101820;--hub-surface:#18232d;--hub-surface-2:#202e39;--hub-line:#34434d;
  --hub-text:#e8e4d8;--hub-muted:#a5ada9;--hub-dim:#77847f;--hub-accent:#d77b52;--hub-accent-hi:#ed9a6e;
  --hub-teal:#79aaa0;position:absolute;inset:0;z-index:30;display:flex;flex-direction:column;
  background:linear-gradient(145deg,rgba(13,21,28,.98),rgba(17,25,32,.97));color:var(--hub-text);
  font-family:var(--font-geist-sans,'Segoe UI',sans-serif);pointer-events:auto;user-select:none
}
.hub-head{display:flex;align-items:center;gap:26px;padding:18px clamp(16px,4vw,48px) 14px;border-bottom:1px solid var(--hub-line);background:rgba(10,17,23,.82);flex-wrap:wrap}
.hub-title{font-size:16px;font-weight:850;letter-spacing:.22em;color:var(--hub-text);white-space:nowrap}
.hub-title span{color:var(--hub-accent-hi)}
.hub-nav{display:flex;gap:5px;flex:1;min-width:0;overflow-x:auto;scrollbar-width:none}
.hub-nav::-webkit-scrollbar{display:none}
.hub-nav button{background:transparent;border:1px solid transparent;color:var(--hub-muted);padding:9px 13px;border-radius:5px;font-size:10px;letter-spacing:.12em;text-transform:uppercase;font-weight:750;cursor:pointer;white-space:nowrap}
.hub-nav button:hover{color:var(--hub-text);background:rgba(255,255,255,.04)}
.hub-nav button.on{background:rgba(215,123,82,.15);border-color:rgba(215,123,82,.55);color:#f0a27e}
.hub-body{flex:1;overflow:auto;padding:clamp(16px,3vw,30px) clamp(16px,4vw,48px) 48px;max-width:1120px;width:100%;margin:0 auto;overscroll-behavior:contain}
.hub-body h2{font-size:11px;letter-spacing:.2em;text-transform:uppercase;color:var(--hub-teal);margin:5px 0 15px}
.hub-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,260px),1fr));gap:12px}
.hub-card{background:linear-gradient(155deg,rgba(32,46,57,.92),rgba(23,34,43,.96));border:1px solid var(--hub-line);border-radius:8px;padding:16px;display:flex;flex-direction:column;gap:8px;min-width:0}
.hub-card-title{font-size:16px;font-weight:800;letter-spacing:.04em}
.hub-card-title small{display:block;font-size:10px;font-weight:650;letter-spacing:.16em;color:var(--hub-teal);margin:3px 0 0;text-transform:uppercase}
.hub-desc{font-size:12px;color:var(--hub-muted);line-height:1.5}
.hub-desc.big{font-size:13px;margin:6px 0 12px;color:var(--hub-text)}
.hub-kv{display:flex;justify-content:space-between;gap:12px;font-size:11px;color:var(--hub-muted);padding-top:5px;border-top:1px solid rgba(255,255,255,.045)}
.hub-kv b{color:var(--hub-text);font-weight:650;text-align:right}
.hub-drops{font-size:11px}
.hub-details{font-size:11px;color:var(--hub-muted);border-top:1px solid var(--hub-line);padding-top:8px}
.hub-details summary{cursor:pointer;font-weight:700;letter-spacing:.04em}
.hub-drop{display:flex;flex-direction:column;gap:2px;margin:7px 0;font-size:11px}
.hub-btn{margin-top:auto;background:var(--hub-accent);border:1px solid var(--hub-accent);color:#171b1d;padding:11px 16px;border-radius:5px;font-weight:850;letter-spacing:.16em;font-size:11px;cursor:pointer;min-height:40px}
.hub-btn:hover:not(:disabled){background:var(--hub-accent-hi);border-color:var(--hub-accent-hi)}
.hub-btn:disabled{background:var(--hub-surface-2);border-color:var(--hub-line);color:var(--hub-dim);cursor:default}
.hub-btn.small{margin:0;letter-spacing:.08em;white-space:nowrap;min-width:92px}
.hub-chips{display:flex;flex-wrap:wrap;gap:6px;margin-bottom:14px}
.hub-chips.tight{margin:8px 0 0}
.hub-chip{background:var(--hub-surface-2);border:1px solid var(--hub-line);color:var(--hub-text);padding:7px 11px;border-radius:5px;font-size:10px;font-weight:700;letter-spacing:.04em;cursor:pointer}
.hub-chip:hover{border-color:var(--hub-teal)}
.hub-chip.on{background:rgba(121,170,160,.17);color:#a8d1c6;border-color:var(--hub-teal)}
.hub-list{display:flex;flex-direction:column;gap:9px}
.hub-row{display:flex;align-items:center;gap:14px;background:var(--hub-surface);border:1px solid var(--hub-line);border-radius:7px;padding:13px 14px;min-width:0}
.hub-row-main{flex:1;min-width:0}
.hub-row-title{font-size:13px;font-weight:800;letter-spacing:.03em;margin-bottom:3px}
.hub-slot{width:88px;font-size:10px;letter-spacing:.14em;text-transform:uppercase;color:var(--hub-teal);font-weight:750}
.hub-stats,.hub-costs{display:flex;flex-wrap:wrap;gap:5px;margin-top:7px}
.hub-stat{font-size:10px;padding:3px 7px;border-radius:4px;background:rgba(255,255,255,.055);color:var(--hub-muted);border:0;font-family:inherit}
.hub-stat b{color:var(--hub-text);margin-left:3px}
.hub-stat.elem{border:1px solid;background:transparent}
.hub-stat.wclass{background:rgba(121,170,160,.14);color:#a8d1c6;font-weight:750}
.hub-stat.skill{color:#a8d1c6;background:rgba(121,170,160,.1);cursor:pointer}
.hub-stat.skill:hover{background:rgba(121,170,160,.2)}
.hub-stat i,.hub-skill i{font-style:normal;opacity:.7;margin-left:2px}
.hub-skills{display:flex;flex-direction:column;align-items:flex-start;gap:4px;margin:0 0 14px;font-size:12px}
.hub-skill{background:none;border:0;color:var(--hub-muted);font-family:inherit;font-size:12px;padding:4px 0;cursor:pointer;text-align:left}
.hub-skill:hover{color:var(--hub-text)}
.hub-skill b{color:var(--hub-teal)}
.hub-elem{font-size:10px;padding:2px 6px;border-radius:4px;border:1px solid var(--c);color:var(--c)}
.hub-elem.weak{background:rgba(255,255,255,.1);font-weight:800}
.hub-elem.resist{opacity:.5}
.hub-stat.poison{color:#8fbd78}.hub-stat.paralysis{color:#dfc879}.hub-stat.stagger{color:#d99a68}.hub-stat.damage{color:var(--hub-accent-hi)}
.hub-cost{font-size:10px;padding:3px 7px;border-radius:4px;border:1px solid var(--c);color:var(--c)}
.hub-cost.no{opacity:.45}
.hub-dim{color:var(--hub-dim);font-size:11px}
.hub-total{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-bottom:14px}
.hub-strip{display:flex;flex-wrap:wrap;gap:12px;margin-top:16px;padding-top:12px;border-top:1px solid var(--hub-line);font-size:11px}
.hub-strip b{color:var(--hub-text)}
.hub-parts{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,165px),1fr));gap:9px;margin-bottom:22px}
.hub-part{border:1px solid var(--c);border-radius:6px;padding:10px 11px;background:var(--hub-surface)}
.hub-part.zero{opacity:.38}
.hub-part-n{font-size:23px;font-weight:900;color:var(--c)}
.hub-part-name{font-size:12px;font-weight:750}
.hub-part-src{font-size:9px;letter-spacing:.14em;text-transform:uppercase;color:var(--hub-muted);margin-bottom:3px}
.hub-owned{display:flex;flex-wrap:wrap;gap:6px}
.hub-pill{font-size:10px;padding:4px 8px;border-radius:4px;background:var(--hub-surface-2);border:1px solid var(--hub-line);margin-left:4px;font-weight:700}
.hub-banner{display:flex;align-items:center;gap:7px;flex-wrap:wrap;padding:11px 13px;border-radius:6px;margin-bottom:16px;font-size:12px;background:var(--hub-surface);border:1px solid var(--hub-line)}
.hub-banner.win{border-color:rgba(121,170,160,.55)}
.hub-banner.lose{border-color:rgba(215,123,82,.55)}
.hub-banner b{letter-spacing:.14em;margin-right:4px}
.hub-banner button{margin-left:auto;background:none;border:0;color:var(--hub-muted);font-size:20px;cursor:pointer}
.hub-modal{position:absolute;inset:0;display:none;align-items:center;justify-content:center;background:rgba(4,8,11,.78);z-index:5;padding:16px}
.hub-modal.on{display:flex}
.hub-modal-card{position:relative;width:min(440px,100%);max-height:85%;overflow:auto;background:var(--hub-surface);border:1px solid var(--hub-teal);border-radius:8px;padding:22px}
.hub-modal-title{font-size:19px;font-weight:900;letter-spacing:.06em;color:var(--hub-teal)}
.hub-x{position:absolute;top:8px;right:12px;background:none;border:0;color:var(--hub-muted);font-size:24px;cursor:pointer}
.hub-lvls{display:flex;flex-direction:column;gap:4px;margin-bottom:14px}
.hub-lvl{display:flex;gap:12px;font-size:11px;padding:7px 9px;border-radius:5px;background:rgba(255,255,255,.035);color:var(--hub-muted)}
.hub-lvl b{width:44px;color:var(--hub-text)}
.hub-lvl.done{color:var(--hub-text)}
.hub-lvl.cur{background:rgba(121,170,160,.16);color:var(--hub-text);outline:1px solid rgba(121,170,160,.6)}
.hub-modal-foot{font-size:11px;color:var(--hub-muted);display:flex;flex-direction:column;gap:6px}
.hub-modal-foot b{color:var(--hub-text)}
.hub-src{margin:2px 0 0;padding-left:18px}
@media(max-width:640px){
 .hub-head{display:block;padding:13px 14px 10px}
 .hub-title{font-size:14px;margin-bottom:10px}
 .hub-nav{margin:0 -14px;padding:0 14px;gap:4px}
 .hub-nav button{padding:9px 11px;font-size:9px}
 .hub-body{padding:16px 13px 32px}
 .hub-grid{grid-template-columns:1fr;gap:9px}
 .hub-card{padding:14px}
 .hub-row{align-items:flex-start;gap:9px;padding:11px}
 .hub-slot{width:68px;padding-top:3px;font-size:9px}
 .hub-row .hub-btn.small{min-width:76px;padding:9px 8px;font-size:9px}
 .hub-banner{font-size:11px}
}
@media(hover:none){.hub-btn,.hub-chip,.hub-nav button{min-height:42px}}
`;
