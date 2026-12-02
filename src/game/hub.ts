/**
 * HUB — UI only. Shown at game start and after every fight.
 * Tabs: Choose Fight · Forge Gear · Equipment · Inventory.
 * Pure DOM; reads/writes the Profile, tells Game which enemy to fight.
 *
 * TAPPABLE SKILLS: every skill chip is a button — tapping it opens a details
 * panel (description + effect at every level). Materials display with their
 * rarity (common -> legendary) everywhere they appear.
 */
import {
  ELEMENTS, ELEMENT_ORDER, ENEMIES, GEAR, MOVESETS, PARTS, PART_ORDER, RARITIES, RARITY_ORDER,
  SHARED_MATS, SKILLS, SKILL_ORDER, SLOTS, gearById, gearForSlot,
  type AilmentType, type ElementType, type GearDef, type MovesetId, type PartId, type RarityId, type SlotId,
} from './data';
import type { Drop, Profile } from './profile';

type Tab = 'fight' | 'forge' | 'equip' | 'inventory';

export interface HubResult {
  victory: boolean;
  enemyName: string;
  drops: Drop[];
}

export class Hub {
  root: HTMLDivElement;
  private style: HTMLStyleElement;
  private body: HTMLElement;
  private tab: Tab = 'fight';
  private forgeSlot: SlotId = 'weapon';
  private result: HubResult | null = null;
  private visible = false;
  private openSkill: SkillRef | null = null;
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
    `;
    mount.appendChild(this.root);
    this.body = this.root.querySelector('[data-body]') as HTMLElement;

    this.onClick = (e: MouseEvent) => {
      const t = (e.target as HTMLElement).closest('[data-act],[data-tab]') as HTMLElement | null;
      if (!t || !this.root.contains(t)) return;
      if (t.dataset.tab) {
        this.tab = t.dataset.tab as Tab;
        this.render();
        return;
      }
      switch (t.dataset.act) {
        case 'fight': this.onFight(t.dataset.id!); break;
        case 'slot': this.forgeSlot = t.dataset.id as SlotId; this.render(); break;
        case 'forge': this.profile.forge(t.dataset.id!); this.render(); break;
        case 'equip': this.profile.equip(t.dataset.slot as SlotId, t.dataset.id === '' ? null : t.dataset.id!); this.render(); break;
        case 'skill': this.toggleSkill(t.dataset.id!); break;
        case 'dismiss': this.result = null; this.render(); break;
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
    this.visible = true;
    this.root.style.display = 'flex';
    this.render();
  }

  hide(): void {
    this.visible = false;
    this.root.style.display = 'none';
  }

  // ------------------------------------------------------------ skills (tappable)

  private toggleSkill(id: string): void {
    if (!id) {
      this.openSkill = null;
    } else if (this.openSkill?.id === id) {
      this.openSkill = null; // tap again to close
    } else {
      this.openSkill = { id: id as keyof typeof SKILLS, from: 'panel' };
    }
    this.render();
  }

  private skillPanelHtml(id: keyof typeof SKILLS): string {
    const s = SKILLS[id];
    const lv = this.profile.loadout().skillLevels[id] ?? 0;
    const levels = [];
    for (let i = 1; i <= s.max; i++) {
      levels.push(`<div class="hub-sp-lv ${i <= lv ? 'on' : ''}"><b>Lv ${i}</b><span>${s.effect(i)}</span></div>`);
    }
    return `
    <div class="hub-skillpanel">
      <div class="hub-sp-head">
        <b>${s.name}</b>
        <span class="hub-dim">max Lv ${s.max} · your level <b class="hub-sp-cur">${lv}</b></span>
        <button class="hub-sp-close" data-act="skill" data-id="">×</button>
      </div>
      <div class="hub-sp-desc">${s.desc}</div>
      <div class="hub-sp-levels">${levels.join('')}</div>
      <div class="hub-sp-note">Points add up across all equipped gear (armor + trinkets). Tap any skill chip to inspect it.</div>
    </div>`;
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
    if (this.openSkill) html += this.skillPanelHtml(this.openSkill.id);
    this.body.innerHTML = html;
  }

  private spoilsHtml(r: HubResult): string {
    const list = r.drops.length
      ? r.drops.map((d) => {
          const part = PARTS[d.part];
          const rar = RARITIES[part.rarity];
          return `<span class="hub-pill rar" style="--rc:${rar.color};--mc:${part.color}"><i></i>${rar.name} · ${part.name} ×${d.amount}</span>`;
        }).join('')
      : '<span class="hub-dim">no drops</span>';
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

  private movesetChip(ms: MovesetId | undefined): string {
    if (!ms) return '';
    const m = MOVESETS[ms];
    return `<span class="hub-stat moveset" style="color:${m.color};border-color:${m.color}">${m.short} <b>·</b></span>`;
  }

  /** A tappable skill chip. */
  private skillChip(id: keyof typeof SKILLS, pts: number): string {
    return `<button class="hub-stat skill" data-act="skill" data-id="${id}">${SKILLS[id].name} <b>+${pts}</b><i>?</i></button>`;
  }

  /** Weapon: moveset + raw damage + (element OR status). Armor / trinket: tappable skills. */
  private gearTagsHtml(g: GearDef): string {
    let h = '';
    if (g.slot === 'weapon') {
      h += this.movesetChip(g.moveset);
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
    const keys = Object.keys(g.cost) as PartId[];
    if (!keys.length) return '<span class="hub-dim">Starter gear</span>';
    return keys
      .map((p) => {
        const need = g.cost[p] ?? 0;
        const have = this.profile.partCount(p);
        const rar = RARITIES[PARTS[p].rarity];
        return `<span class="hub-cost ${have >= need ? 'ok' : 'no'}" style="--rc:${rar.color};--mc:${PARTS[p].color}">${PARTS[p].name} ${have}/${need}</span>`;
      })
      .join('');
  }

  private fightHtml(): string {
    const cards = ENEMIES.map((e) => {
      const th = e.thresholds;
      const carves = e.mats.map((p) => {
        const rar = RARITIES[PARTS[p].rarity];
        return `<span class="hub-carve" style="--rc:${rar.color};--mc:${PARTS[p].color}"><i>${rar.name[0]}</i>${PARTS[p].name}</span>`;
      }).join('');
      const shared = SHARED_MATS.map((p) => {
        const rar = RARITIES[PARTS[p].rarity];
        return `<span class="hub-carve" style="--rc:${rar.color};--mc:${PARTS[p].color}"><i>${rar.name[0]}</i>${PARTS[p].name}</span>`;
      }).join('');
      return `
      <div class="hub-card">
        <div class="hub-card-title">${e.name}</div>
        <div class="hub-desc">${e.desc}</div>
        <div class="hub-desc hub-hint">${e.hint}</div>
        <div class="hub-kv"><span>HP</span><b>${e.maxHp}</b></div>
        <div class="hub-kv"><span>Speed</span><b>${Math.round(e.speedMult * 100)}%</b></div>
        <div class="hub-kv"><span>Damage</span><b>${Math.round(e.damageMult * 100)}%</b></div>
        <div class="hub-kv"><span>Poison / Paralysis / Stagger</span><b>${th.poison} / ${th.paralysis} / ${th.stagger}</b></div>
        <div class="hub-kv"><span>Elements</span><b class="hub-drops">${ELEMENT_ORDER.map((t) => {
          const m = e.elemMult[t];
          const tag = m > 1 ? 'weak' : m < 1 ? 'resist' : 'neutral';
          return `<span class="hub-elem ${tag}" style="--c:${ELEMENTS[t].color}">${ELEMENTS[t].name} ${Math.round(m * 100)}%</span>`;
        }).join(' ')}</b></div>
        <div class="hub-kv"><span>Carves</span><b class="hub-drops">${carves}</b></div>
        <div class="hub-kv"><span>Shared pool</span><b class="hub-drops">${shared}</b></div>
        <div class="hub-kv"><span>Drop rolls</span><b>${e.dropRolls} × rarity roll${e.luck > 1 ? ` (+${Math.round((e.luck - 1) * 100)}% luck)` : ''}</b></div>
        <div class="hub-kv"><span>Victories</span><b>${this.profile.wins[e.id] ?? 0}</b></div>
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
      return `
      <div class="hub-row">
        <div class="hub-row-main">
          <div class="hub-row-title">${g.name}${g.moveset ? ` <span class="hub-ms-tag" style="color:${MOVESETS[g.moveset].color}">${MOVESETS[g.moveset].short}</span>` : ''}</div>
          <div class="hub-desc">${g.desc}${g.moveset ? ` <span class="hub-ms-desc">${MOVESETS[g.moveset].desc}</span>` : ''}</div>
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
        .map((g) => `<button class="hub-chip ${g.id === cur ? 'on' : ''}" data-act="equip" data-slot="${s.id}" data-id="${g.id}">${g.name}${g.moveset ? ` <i class="hub-ms-mini" style="color:${MOVESETS[g.moveset].color}">${MOVESETS[g.moveset].short}</i>` : ''}</button>`)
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
    const weaponTags = [
      this.movesetChip(total.moveset),
      `<span class="hub-stat damage">Damage <b>${total.damage}</b></span>`,
      total.element ? this.elementChip(total.element.type, total.element.value) : '',
      total.status ? this.statusChip(total.status.type, total.status.value) : '',
    ].join('');
    const skills = SKILL_ORDER.map((id) => {
      const pts = total.skillPoints[id];
      if (pts <= 0) return '';
      const lvl = total.skillLevels[id];
      const over = pts > SKILLS[id].max ? ` <span class="hub-dim">(${pts} pts, max ${SKILLS[id].max})</span>` : '';
      return `<button class="hub-skill" data-act="skill" data-id="${id}"><b>${SKILLS[id].name} Lv ${lvl}</b> — ${SKILLS[id].effect(lvl)}<i>?</i>${over}</button>`;
    }).join('');
    return `<h2>Equipment</h2>
      <div class="hub-total"><span class="hub-dim">WEAPON</span> ${weaponTags}</div>
      <div class="hub-skills"><span class="hub-dim">ACTIVE SKILLS — tap to inspect</span>${skills || '<div class="hub-dim">none — equip armor or trinkets</div>'}</div>
      <div class="hub-list">${rows}</div>`;
  }

  private inventoryHtml(): string {
    // materials grouped by rarity, rarest first
    const sections = [...RARITY_ORDER].reverse().map((rar: RarityId) => {
      const mats = PART_ORDER.filter((p) => PARTS[p].rarity === rar);
      if (!mats.length) return '';
      const cells = mats.map((p) => {
        const n = this.profile.partCount(p);
        return `
        <div class="hub-part ${n > 0 ? '' : 'empty'}" style="--c:${RARITIES[rar].color};--mc:${PARTS[p].color}">
          <div class="hub-part-rar" style="color:${RARITIES[rar].color}">${RARITIES[rar].name.toUpperCase()}</div>
          <div class="hub-part-n">${n}</div>
          <div class="hub-part-name">${PARTS[p].name}</div>
          <div class="hub-desc">${PARTS[p].desc}</div>
        </div>`;
      }).join('');
      return `<h2>${RARITIES[rar].name} materials</h2><div class="hub-parts">${cells}</div>`;
    }).join('');
    const owned = GEAR.filter((g) => this.profile.owned.has(g.id))
      .map((g) => `<span class="hub-pill">${g.name}${this.profile.equipped[g.slot] === g.id ? ' ✓' : ''}</span>`)
      .join('');
    return `${sections}<h2>Owned gear</h2><div class="hub-owned">${owned}</div>`;
  }

  private partsStrip(): string {
    return `<div class="hub-strip">${PART_ORDER.map((p) => `<span style="color:${PARTS[p].color}">${PARTS[p].name} <b style="color:${RARITIES[PARTS[p].rarity].color}">(${RARITIES[PARTS[p].rarity].name[0]})</b> <b>${this.profile.partCount(p)}</b></span>`).join('')}</div>`;
  }

  dispose(): void {
    this.root.removeEventListener('click', this.onClick);
    this.style.remove();
    this.root.remove();
  }
}

interface SkillRef {
  id: keyof typeof SKILLS;
  from: string;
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
.hub-body{flex:1;overflow:auto;padding:22px 28px 180px;max-width:1100px;width:100%;margin:0 auto}
.hub-body h2{font-size:12px;letter-spacing:.3em;text-transform:uppercase;color:#8d93a0;margin:4px 0 14px}
.hub-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:16px}
.hub-card{background:rgba(255,255,255,.04);border:1px solid rgba(255,255,255,.1);border-radius:8px;padding:18px;display:flex;flex-direction:column;gap:7px}
.hub-card-title{font-size:18px;font-weight:800;letter-spacing:.08em}
.hub-desc{font-size:12px;color:#9aa0ae;line-height:1.4}
.hub-hint{color:#7fa8c9;font-style:italic;margin-top:-3px}
.hub-kv{display:flex;justify-content:space-between;gap:12px;font-size:12px;color:#9aa0ae}
.hub-kv b{color:#e8e8ee;font-weight:600;text-align:right}
.hub-drops{font-size:11px}
.hub-carve{display:inline-flex;align-items:center;gap:4px;font-size:10px;padding:1px 7px 1px 3px;border:1px solid var(--rc);border-radius:8px;color:var(--mc);margin:1px 2px 1px 0;white-space:nowrap}
.hub-carve i{font-style:normal;font-weight:900;font-size:9px;color:var(--rc)}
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
.hub-stat{font-size:11px;padding:2px 8px;border-radius:10px;background:rgba(255,255,255,.07);color:#aeb3bd;display:inline-flex;align-items:center;gap:4px}
.hub-stat b{color:#fff;margin-left:3px}
.hub-stat.elem{border:1px solid;background:transparent}
button.hub-stat{border:0;cursor:pointer;font-family:inherit}
button.hub-stat:hover{background:rgba(127,208,255,.22)}
.hub-stat.skill{color:#7fd0ff;background:rgba(127,208,255,.1)}
.hub-stat.skill i{font-style:normal;font-weight:900;color:rgba(127,208,255,.65);font-size:10px;margin-left:2px}
.hub-stat.moveset{border:1px solid;background:transparent;font-weight:800;letter-spacing:.08em}
.hub-ms-tag{font-size:9px;font-weight:900;letter-spacing:.14em;margin-left:6px;vertical-align:middle}
.hub-ms-desc{color:#8d93a0;font-style:italic}
.hub-ms-mini{font-style:normal;font-size:9px;font-weight:900;letter-spacing:.1em;margin-left:4px}
.hub-skills{display:flex;flex-direction:column;gap:4px;margin:0 0 14px;font-size:12px}
button.hub-skill{display:block;text-align:left;background:rgba(127,208,255,.06);border:1px solid rgba(127,208,255,.18);color:#c3c7cf;border-radius:6px;padding:6px 10px;cursor:pointer;font-size:12px;font-family:inherit}
button.hub-skill:hover{border-color:rgba(127,208,255,.5)}
.hub-skill b{color:#7fd0ff}
.hub-skill i{font-style:normal;font-weight:900;color:rgba(127,208,255,.6);font-size:10px;margin-left:6px}
.hub-elem{font-size:10px;padding:1px 6px;border-radius:8px;border:1px solid var(--c);color:var(--c)}
.hub-elem.weak{background:rgba(255,255,255,.12);font-weight:800}
.hub-elem.resist{opacity:.5}
.hub-stat.poison{color:#6be04a}.hub-stat.paralysis{color:#ffe14a}.hub-stat.stagger{color:#ffa44a}.hub-stat.damage{color:#ff7a68}
.hub-cost{font-size:11px;padding:2px 8px;border-radius:10px;border:1px solid var(--rc);color:var(--mc)}
.hub-cost.no{opacity:.45}
.hub-dim{color:#6d7280;font-size:12px}
.hub-total{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-bottom:14px}
.hub-strip{display:flex;flex-wrap:wrap;gap:14px;margin-top:18px;padding-top:14px;border-top:1px solid rgba(255,255,255,.08);font-size:11px}
.hub-strip b{color:#fff}
.hub-parts{display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:12px;margin-bottom:26px}
.hub-part{border:1px solid var(--c);border-radius:8px;padding:12px;background:rgba(255,255,255,.03)}
.hub-part.empty{opacity:.38}
.hub-part-rar{font-size:9px;font-weight:900;letter-spacing:.22em;margin-bottom:6px}
.hub-part-n{font-size:28px;font-weight:900;color:var(--mc)}
.hub-part-name{font-size:13px;font-weight:700;margin-bottom:3px}
.hub-owned{display:flex;flex-wrap:wrap;gap:6px}
.hub-pill{font-size:11px;padding:3px 10px;border-radius:12px;background:rgba(255,255,255,.08);margin-left:6px;font-weight:700}
.hub-pill.rar{border:1px solid var(--rc);color:var(--mc);display:inline-flex;align-items:center;gap:6px}
.hub-pill.rar i{width:8px;height:8px;border-radius:50%;background:var(--rc);box-shadow:0 0 6px var(--rc)}
.hub-banner{display:flex;align-items:center;gap:6px;flex-wrap:wrap;padding:12px 16px;border-radius:8px;margin-bottom:18px;font-size:13px}
.hub-banner.win{background:rgba(107,224,74,.1);border:1px solid rgba(107,224,74,.4)}
.hub-banner.lose{background:rgba(255,90,72,.1);border:1px solid rgba(255,90,72,.4)}
.hub-banner b{letter-spacing:.2em;margin-right:6px}
.hub-banner button{margin-left:auto;background:none;border:0;color:#aeb3bd;font-size:20px;cursor:pointer}
.hub-skillpanel{position:sticky;bottom:14px;z-index:5;margin-top:18px;background:rgba(12,16,26,.97);border:1px solid rgba(127,208,255,.4);border-radius:10px;padding:16px 18px;box-shadow:0 12px 40px rgba(0,0,0,.6)}
.hub-sp-head{display:flex;align-items:baseline;gap:12px;flex-wrap:wrap}
.hub-sp-head b{font-size:17px;font-weight:800;color:#7fd0ff}
.hub-sp-head .hub-dim{font-size:11px}
.hub-sp-cur{color:#7fd0ff}
.hub-sp-close{margin-left:auto;background:none;border:0;color:#aeb3bd;font-size:22px;cursor:pointer;line-height:1}
.hub-sp-desc{font-size:13px;color:#c3c7cf;margin:8px 0 10px}
.hub-sp-levels{display:flex;flex-direction:column;gap:3px}
.hub-sp-lv{display:flex;gap:10px;font-size:12px;color:#9aa0ae;background:rgba(255,255,255,.03);border-radius:5px;padding:4px 10px}
.hub-sp-lv b{color:#e8e8ee;width:36px;flex:0 0 auto}
.hub-sp-lv.on{background:rgba(127,208,255,.12);border-left:2px solid #7fd0ff}
.hub-sp-lv.on b{color:#7fd0ff}
.hub-sp-note{font-size:11px;color:#6d7280;margin-top:10px}
`;
