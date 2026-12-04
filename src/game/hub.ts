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
.hub-root{position:absolute;inset:0;z-index:30;display:flex;flex-direction:column;background:rgba(8,10,16,.93);color:#e8e8ee;font-family:var(--font-geist-sans,'Segoe UI',sans-serif);pointer-events:auto;user-select:none}
.hub-head{display:flex;align-items:center;gap:28px;padding:16px 28px;border-bottom:1px solid rgba(255,255,255,.1);flex-wrap:wrap}
.hub-title{font-size:18px;font-weight:900;letter-spacing:.34em}
.hub-title span{color:#ff5a48}
.hub-nav{display:flex;gap:6px;flex-wrap:wrap}
.hub-nav button{background:transparent;border:1px solid rgba(255,255,255,.15);color:#aeb3bd;padding:8px 16px;border-radius:4px;font-size:12px;letter-spacing:.14em;text-transform:uppercase;font-weight:700;cursor:pointer}
.hub-nav button:hover{color:#fff;border-color:rgba(255,255,255,.4)}
.hub-nav button.on{background:#ff5a48;border-color:#ff5a48;color:#fff}
.hub-body{flex:1;overflow:auto;padding:22px 28px 40px;max-width:1100px;width:100%;margin:0 auto}
.hub-body h2{font-size:12px;letter-spacing:.3em;text-transform:uppercase;color:#8d93a0;margin:4px 0 14px}
.hub-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(290px,1fr));gap:16px}
.hub-card{background:rgba(255,255,255,.04);border:1px solid rgba(255,255,255,.1);border-radius:8px;padding:18px;display:flex;flex-direction:column;gap:7px}
.hub-card-title{font-size:18px;font-weight:800;letter-spacing:.08em}
.hub-card-title small{font-size:11px;font-weight:600;letter-spacing:.2em;color:#8d93a0;margin-left:6px;text-transform:uppercase}
.hub-desc{font-size:12px;color:#9aa0ae;line-height:1.4}
.hub-desc.big{font-size:13px;margin:6px 0 12px;color:#c3c7cf}
.hub-kv{display:flex;justify-content:space-between;gap:12px;font-size:12px;color:#9aa0ae}
.hub-kv b{color:#e8e8ee;font-weight:600;text-align:right}
.hub-drops{font-size:11px}
.hub-details{font-size:12px;color:#9aa0ae;border-top:1px solid rgba(255,255,255,.08);padding-top:6px}
.hub-details summary{cursor:pointer;font-weight:700;letter-spacing:.06em}
.hub-drop{display:flex;flex-direction:column;gap:1px;margin:6px 0;font-size:11px}
.hub-btn{margin-top:auto;background:#ff5a48;border:0;color:#fff;padding:10px 18px;border-radius:4px;font-weight:800;letter-spacing:.2em;font-size:12px;cursor:pointer}
.hub-btn:hover:not(:disabled){background:#ff7a68}
.hub-btn:disabled{background:rgba(255,255,255,.08);color:#6d7280;cursor:default}
.hub-btn.small{margin:0;letter-spacing:.1em;white-space:nowrap;min-width:110px}
.hub-chips{display:flex;flex-wrap:wrap;gap:6px;margin-bottom:14px}
.hub-chips.tight{margin:8px 0 0}
.hub-chip{background:rgba(255,255,255,.05);border:1px solid rgba(255,255,255,.15);color:#c3c7cf;padding:5px 12px;border-radius:14px;font-size:11px;font-weight:700;letter-spacing:.06em;cursor:pointer}
.hub-chip:hover{border-color:rgba(255,255,255,.45)}
.hub-chip.on{background:#ffffff;color:#10121a;border-color:#fff}
.hub-list{display:flex;flex-direction:column;gap:10px}
.hub-row{display:flex;align-items:center;gap:16px;background:rgba(255,255,255,.04);border:1px solid rgba(255,255,255,.09);border-radius:8px;padding:14px 16px}
.hub-row-main{flex:1;min-width:0}
.hub-row-title{font-size:14px;font-weight:800;letter-spacing:.05em;margin-bottom:3px}
.hub-slot{width:92px;font-size:11px;letter-spacing:.2em;text-transform:uppercase;color:#8d93a0;font-weight:700}
.hub-stats,.hub-costs{display:flex;flex-wrap:wrap;gap:6px;margin-top:7px}
.hub-stat{font-size:11px;padding:2px 8px;border-radius:10px;background:rgba(255,255,255,.07);color:#aeb3bd;border:0;font-family:inherit}
.hub-stat b{color:#fff;margin-left:3px}
.hub-stat.elem{border:1px solid;background:transparent}
.hub-stat.wclass{background:rgba(255,255,255,.14);color:#fff;font-weight:700}
.hub-stat.skill{color:#7fd0ff;background:rgba(127,208,255,.1);cursor:pointer}
.hub-stat.skill:hover{background:rgba(127,208,255,.25)}
.hub-stat i,.hub-skill i{font-style:normal;opacity:.7;margin-left:2px}
.hub-skills{display:flex;flex-direction:column;align-items:flex-start;gap:4px;margin:0 0 14px;font-size:12px}
.hub-skill{background:none;border:0;color:#c3c7cf;font-family:inherit;font-size:12px;padding:3px 0;cursor:pointer;text-align:left}
.hub-skill:hover{color:#fff}
.hub-skill b{color:#7fd0ff}
.hub-elem{font-size:10px;padding:1px 6px;border-radius:8px;border:1px solid var(--c);color:var(--c)}
.hub-elem.weak{background:rgba(255,255,255,.12);font-weight:800}
.hub-elem.resist{opacity:.5}
.hub-stat.poison{color:#6be04a}.hub-stat.paralysis{color:#ffe14a}.hub-stat.stagger{color:#ffa44a}.hub-stat.damage{color:#ff7a68}
.hub-cost{font-size:11px;padding:2px 8px;border-radius:10px;border:1px solid var(--c);color:var(--c)}
.hub-cost.no{opacity:.45}
.hub-dim{color:#6d7280;font-size:12px}
.hub-total{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-bottom:14px}
.hub-strip{display:flex;flex-wrap:wrap;gap:14px;margin-top:18px;padding-top:14px;border-top:1px solid rgba(255,255,255,.08);font-size:11px}
.hub-strip b{color:#fff}
.hub-parts{display:grid;grid-template-columns:repeat(auto-fill,minmax(180px,1fr));gap:10px;margin-bottom:22px}
.hub-part{border:1px solid var(--c);border-radius:8px;padding:10px 12px;background:rgba(255,255,255,.03)}
.hub-part.zero{opacity:.38}
.hub-part-n{font-size:26px;font-weight:900;color:var(--c)}
.hub-part-name{font-size:13px;font-weight:700}
.hub-part-src{font-size:10px;letter-spacing:.18em;text-transform:uppercase;color:#8d93a0;margin-bottom:3px}
.hub-owned{display:flex;flex-wrap:wrap;gap:6px}
.hub-pill{font-size:11px;padding:3px 10px;border-radius:12px;background:rgba(255,255,255,.08);border:1px solid transparent;margin-left:6px;font-weight:700}
.hub-banner{display:flex;align-items:center;gap:6px;flex-wrap:wrap;padding:12px 16px;border-radius:8px;margin-bottom:18px;font-size:13px}
.hub-banner.win{background:rgba(107,224,74,.1);border:1px solid rgba(107,224,74,.4)}
.hub-banner.lose{background:rgba(255,90,72,.1);border:1px solid rgba(255,90,72,.4)}
.hub-banner b{letter-spacing:.2em;margin-right:6px}
.hub-banner button{margin-left:auto;background:none;border:0;color:#aeb3bd;font-size:20px;cursor:pointer}
.hub-modal{position:absolute;inset:0;display:none;align-items:center;justify-content:center;background:rgba(4,6,10,.7);z-index:5;padding:20px}
.hub-modal.on{display:flex}
.hub-modal-card{position:relative;width:min(440px,100%);background:#141822;border:1px solid rgba(127,208,255,.4);border-radius:10px;padding:22px}
.hub-modal-title{font-size:20px;font-weight:900;letter-spacing:.1em;color:#7fd0ff}
.hub-x{position:absolute;top:8px;right:12px;background:none;border:0;color:#aeb3bd;font-size:24px;cursor:pointer}
.hub-lvls{display:flex;flex-direction:column;gap:4px;margin-bottom:14px}
.hub-lvl{display:flex;gap:12px;font-size:12px;padding:5px 10px;border-radius:6px;background:rgba(255,255,255,.04);color:#8d93a0}
.hub-lvl b{width:44px;color:#c3c7cf}
.hub-lvl.done{color:#c3c7cf}
.hub-lvl.cur{background:rgba(127,208,255,.18);color:#fff;outline:1px solid rgba(127,208,255,.6)}
.hub-modal-foot{font-size:12px;color:#9aa0ae;display:flex;flex-direction:column;gap:5px}
.hub-modal-foot b{color:#fff}
.hub-src{margin:2px 0 0;padding-left:18px}
`;
