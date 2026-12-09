/**
 * HUB — UI only. Shown at game start and after every fight. Styled as a forge / war room:
 * soot-dark stone, leather panels with brass frames, parchment text, real PNG icons (see icons.ts).
 *
 *   Fight   one framed card per opponent (medallion portrait, weaknesses, details behind a tap)
 *   Forge   craft gear; weapons grouped by class, every item framed in its rarity color
 *   Gear    loadout summary + 8 slot tiles; tapping a tile opens a picker sheet
 *   Parts   materials you own as rarity-framed tiles (toggle to show everything)
 *
 * Phones: tabs live in an iron bar at the bottom (thumb reach) and sheets slide up from the bottom.
 * Desktop: tabs sit under the header and sheets are centered. Tokens come from theme.ts.
 */
import {
  ELEMENTS, ELEMENT_ORDER, ENEMIES, FAMILIES, FAMILY_ORDER, GEAR, PARTS, PART_ORDER, RARITIES, SKILLS, SKILL_ORDER, SLOTS, WEAPON_CLASSES,
  dropPool, gearById, gearForSlot,
  type AilmentType, type ElementType, type GearDef, type PartId, type SkillId, type SlotId, type WeaponType,
} from './data';
import { CONFIG, type AttackConfig } from './config';
import type { Drop, Profile } from './profile';
import { ico, texUrl } from './icons';
import { installTheme } from './theme';
import { MAX_LEVEL, armorMilestones, gearSource, nextRewardText, skillsAt, weaponStatsAt } from './upgrades';

type Tab = 'fight' | 'forge' | 'equip' | 'inventory';
type Sheet = { kind: 'skill'; id: SkillId } | { kind: 'slot'; id: SlotId } | null;

export interface HubResult {
  victory: boolean;
  enemyName: string;
  drops: Drop[];
}

const SOURCE_NAMES: Record<string, string> = {
  fangmaw: 'Fangmaw', stonehide: 'Stonehide', venomtail: 'Venomtail', sawclaw: 'Sawclaw',
  cinderdrake: 'Cinderdrake', stormdrake: 'Stormdrake', shared: 'Shared',
};

const TABS: { id: Tab; label: string; icon: string }[] = [
  { id: 'fight', label: 'Fight', icon: 'tab-fight' },
  { id: 'forge', label: 'Forge', icon: 'tab-forge' },
  { id: 'equip', label: 'Gear', icon: 'tab-gear' },
  { id: 'inventory', label: 'Parts', icon: 'tab-parts' },
];

const STATUS_COLOR: Record<AilmentType, string> = { poison: 'var(--ac-green)', paralysis: 'var(--ac-yellow)', stagger: 'var(--ac-orange)' };
const STATUS_LABEL: Record<AilmentType, string> = { poison: 'Poison', paralysis: 'Paralysis', stagger: 'Stagger' };

const hex6 = (n: number) => `#${n.toString(16).padStart(6, '0')}`;

/** Framed icon: a small brass-edged plate holding one glyph tinted in `color`. */
function frame(icon: string, color: string, cls = ''): string {
  return `<span class="hub-frame ${cls}" style="--c:${color}">${ico(icon)}</span>`;
}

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
      <header class="hub-head">
        <span class="hub-rule"></span>
        <div class="hub-title">${ico('emblem', 'hub-emblem')}<span>ARENA <b>COMBAT</b></span></div>
        <span class="hub-rule r"></span>
      </header>
      <nav class="hub-nav">
        ${TABS.map((t) => `<button data-tab="${t.id}">${ico(t.icon)}<span>${t.label}</span></button>`).join('')}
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
        case 'upgrade': this.profile.upgrade(t.dataset.id!); this.render(); break;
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
    html += this.creditsHtml();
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
        ${frame(`slot-${slot}`, 'var(--ac-tx2)', 'sm')}
        <span class="hub-opt-main"><span class="hub-opt-name hub-dim">Empty</span></span>${!cur ? '<i>✓</i>' : ''}
      </button>`;
    const opts = this.profile.ownedFor(slot).map((g) => `
      <button class="hub-opt ${g.id === cur ? 'on' : ''}" data-act="equip" data-slot="${slot}" data-id="${g.id}">
        ${this.gearFrame(g, 'sm')}
        <span class="hub-opt-main"><span class="hub-opt-name">${g.name}</span><span class="hub-tags">${this.gearTagsHtml(g, false, this.profile.gearLevel(g.id))}</span></span>
        ${g.id === cur ? '<i>✓</i>' : ''}
      </button>`).join('');
    const curGear = cur ? gearById(cur) : undefined;
    return `
      <div class="hub-card-sheet">
        <button class="hub-x" data-close data-act="closesheet" aria-label="Close">×</button>
        <div class="hub-sheet-title">${label}</div>
        ${curGear ? this.upgradePanelHtml(curGear) : ''}
        <div class="hub-group-title">${curGear ? 'Change' : 'Choose'}</div>
        <div class="hub-opts">${empty}${opts}</div>
      </div>`;
  }

  // ------------------------------------------------------------ small pieces

  /** Rarity color of a piece = the rarest material it costs (starter gear = plain). */
  private gearColor(g: GearDef): string {
    let best = -1;
    let color = RARITIES[0].color;
    for (const p of Object.keys(g.cost)) {
      const i = RARITIES.findIndex((r) => r.id === PARTS[p].rarity);
      if (i > best) {
        best = i;
        color = RARITIES[i].color;
      }
    }
    return color;
  }

  private gearFrame(g: GearDef, cls = ''): string {
    const icon = g.slot === 'weapon' ? `weapon-${g.wtype ?? 'sword'}` : `slot-${g.slot}`;
    return frame(icon, this.gearColor(g), cls);
  }

  private partChip(p: PartId, amount?: number): string {
    const d = PARTS[p];
    return `<span class="ac-chip" style="color:${d.color};border-color:${d.color}">${ico(`part-${p}`)}${d.name}${amount ? ` ×${amount}` : ''}</span>`;
  }

  private spoilsHtml(r: HubResult): string {
    const list = r.drops.length
      ? r.drops.map((d) => this.partChip(d.part, d.amount)).join('')
      : '<span class="hub-dim">no parts dropped</span>';
    return r.victory
      ? `<div class="hub-banner win"><div class="hub-banner-top"><b>VICTORY</b><span>${r.enemyName} defeated</span><button data-act="dismiss" aria-label="Dismiss">×</button></div><div class="hub-tags">${list}</div></div>`
      : `<div class="hub-banner lose"><div class="hub-banner-top"><b>DEFEATED</b><span>${r.enemyName} won this round</span><button data-act="dismiss" aria-label="Dismiss">×</button></div></div>`;
  }

  private elementChip(type: ElementType, value: number): string {
    const el = ELEMENTS[type];
    return `<span class="ac-chip" style="color:${el.color};border-color:${el.color}">${ico(`el-${type}`)}${el.name} <b style="color:inherit">${value}</b></span>`;
  }

  private statusChip(type: AilmentType, value: number): string {
    const c = STATUS_COLOR[type];
    return `<span class="ac-chip" style="color:${c};border-color:${c}">${ico(`st-${type}`)}${STATUS_LABEL[type]} <b style="color:inherit">${value}</b></span>`;
  }

  private skillChip(id: SkillId, pts: number): string {
    return `<button class="ac-chip hub-skillchip" data-act="skill" data-id="${id}">${SKILLS[id].name} <b>+${pts}</b></button>`;
  }

  /** Weapon: class + raw damage + (element OR status), at an upgrade level. Armor / trinket: skills (incl. upgrade bonuses). */
  private gearTagsHtml(g: GearDef, showClass = true, level = 0): string {
    const lv = level > 0 ? `<span class="ac-chip hub-lvchip">Lv <b>${level}</b></span>` : '';
    if (g.slot === 'weapon') {
      const w = weaponStatsAt(g, level);
      let h = showClass ? `<span class="ac-chip"><b>${WEAPON_CLASSES[g.wtype ?? 'sword'].name}</b></span>` : '';
      h += `<span class="ac-chip">Dmg <b>${w.damage}</b></span>`;
      if (w.element) h += this.elementChip(w.element.type, w.element.value);
      if (w.status) h += this.statusChip(w.status.type, w.status.value);
      return lv + h;
    }
    let h = '';
    const sk = skillsAt(g, level);
    for (const id of SKILL_ORDER) {
      const pts = sk[id] ?? 0;
      if (pts > 0) h += this.skillChip(id, pts);
    }
    return lv + h;
  }

  /** Upgrade panel for a piece of gear (top of the slot sheet). */
  private upgradePanelHtml(g: GearDef): string {
    const lv = this.profile.gearLevel(g.id);
    const maxed = lv >= MAX_LEVEL;
    const cost = this.profile.nextUpgradeCost(g);
    const can = this.profile.canUpgrade(g);
    const isWeapon = g.slot === 'weapon';
    const ms = isWeapon ? [] : armorMilestones(g);
    const msLevels = new Set(ms.map((m) => m.level));
    const segs = Array.from({ length: MAX_LEVEL }, (_, i) => `<i class="${i < lv ? 'on' : ''} ${msLevels.has(i + 1) ? 'ms' : ''}"></i>`).join('');
    const costHtml = cost
      ? Object.keys(cost).map((p) => {
          const need = cost[p] ?? 0;
          const have = this.profile.partCount(p);
          return `<span class="hub-cost ${have >= need ? 'ok' : 'no'}" style="--c:${PARTS[p].color}" title="${PARTS[p].name}">${ico(`part-${p}`)}<b>${have}</b>/${need}</span>`;
        }).join('')
      : '';
    const btn = maxed
      ? '<button class="ac-btn" disabled>Max level</button>'
      : can
        ? `<button class="ac-btn primary" data-act="upgrade" data-id="${g.id}">${ico('tab-forge')}Upgrade to Lv ${lv + 1}</button>`
        : `<button class="ac-btn" disabled>Need materials</button>`;
    const list = ms.length
      ? `<ul class="hub-ms">${ms.map((m) => `<li class="${lv >= m.level ? 'done' : ''}"><b>Lv ${m.level}</b>${SKILLS[m.skill].name} +${m.points}${m.isNew ? ' <em>new</em>' : ''}</li>`).join('')}</ul>`
      : '';
    return `
      <section class="hub-upg">
        <div class="hub-upg-head">${this.gearFrame(g, 'sm')}<div><div class="hub-opt-name">${g.name}</div><div class="hub-sub" style="margin:0">Level ${lv} / ${MAX_LEVEL} · ${SOURCE_NAMES[gearSource(g)]} materials</div></div></div>
        <div class="hub-lvbar">${segs}</div>
        <p class="hub-note">${maxed ? 'Fully upgraded.' : `Next: ${nextRewardText(g, lv)}`}</p>
        ${costHtml ? `<div class="hub-tags">${costHtml}</div>` : ''}
        ${btn}
        ${list}
      </section>`;
  }

  private costHtml(g: GearDef): string {
    const keys = Object.keys(g.cost);
    if (!keys.length) return '<span class="hub-dim">Starter gear</span>';
    return keys
      .sort((a, b) => RARITIES.findIndex((r) => r.id === PARTS[a].rarity) - RARITIES.findIndex((r) => r.id === PARTS[b].rarity))
      .map((p) => {
        const need = g.cost[p] ?? 0;
        const have = this.profile.partCount(p);
        return `<span class="hub-cost ${have >= need ? 'ok' : 'no'}" style="--c:${PARTS[p].color}" title="${PARTS[p].name}">${ico(`part-${p}`)}<b>${have}</b>/${need}</span>`;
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
    const extra = L.element ? ` · ${ELEMENTS[L.element.type].name}` : L.status ? ` · ${STATUS_LABEL[L.status.type]}` : '';
    const f = w ? this.gearFrame(w, 'xs') : frame('slot-weapon', 'var(--ac-tx2)', 'xs');
    return `<button class="hub-loadout" data-act="goto" data-id="equip">${f}<span class="hub-loadout-text"><span class="ac-label">Armed with</span><b>${w?.name ?? 'Unarmed'}</b></span><span class="hub-dim">${wc.name} · ${L.damage}${extra}</span><i>›</i></button>`;
  }

  private fightHtml(): string {
    const card = (e: (typeof ENEMIES)[number]) => {
      const th = e.thresholds;
      const atk = e.attacks.map((a) => (CONFIG.attacks as Record<string, AttackConfig>)[a.id].name).join(' · ');
      const weak = ELEMENT_ORDER.filter((t) => e.elemMult[t] > 1)
        .map((t) => `<span class="ac-chip" style="color:${ELEMENTS[t].color};border-color:${ELEMENTS[t].color}">${ico(`el-${t}`)}Weak: ${ELEMENTS[t].name}</span>`).join('');
      const resist = ELEMENT_ORDER.filter((t) => e.elemMult[t] < 1).map((t) => ELEMENTS[t].name).join(', ');
      const wins = this.profile.wins[e.id] ?? 0;
      const F = FAMILIES[e.family];
      return `
      <article class="hub-card hub-enemy">
        <div class="hub-enemy-top">
          <div class="hub-portrait" style="--g:${hex6(e.glow)}">${ico(`enemy-${e.id}`)}</div>
          <div class="hub-enemy-head">
            <div class="hub-name">${e.name}</div>
            <div class="hub-sub">${e.title}</div>
            <div class="hub-tags"><span class="ac-chip" title="${F.name} family: ${F.desc}">${ico(F.icon)}${F.name}</span><span class="ac-chip">${ico('stat-hp')}HP <b>${e.maxHp}</b></span>${wins ? `<span class="ac-chip">Wins <b>${wins}</b></span>` : ''}</div>
          </div>
        </div>
        <p class="hub-note">${e.desc}</p>
        ${weak ? `<div class="hub-tags">${weak}</div>` : ''}
        <details class="hub-details">
          <summary>Bestiary notes</summary>
          <div class="hub-kv"><span>Attacks</span><b>${atk}</b></div>
          <div class="hub-kv"><span>Poison / Paralysis / Stagger</span><b>${th.poison} / ${th.paralysis} / ${th.stagger}</b></div>
          ${resist ? `<div class="hub-kv"><span>Resists</span><b>${resist}</b></div>` : ''}
          <div class="ac-label" style="margin:10px 0 2px">Spoils · ${e.rolls} rolls per kill</div>
          ${this.dropTableHtml(e.id)}
          <div class="hub-dim">* shared material</div>
        </details>
        <button class="ac-btn primary hub-fight" data-act="fight" data-id="${e.id}">${ico('tab-fight')}Enter the arena</button>
      </article>`;
    };
    const groups = FAMILY_ORDER.map((id) => {
      const F = FAMILIES[id];
      const cards = ENEMIES.filter((e) => e.family === id).map(card).join('');
      return `
      <section class="hub-family">
        <div class="hub-family-head">${ico(F.icon)}<span>${F.name}</span><em>${F.tagline}</em></div>
        <div class="hub-grid">${cards}</div>
      </section>`;
    }).join('');
    return `${this.loadoutLine()}${groups}`;
  }

  private forgeHtml(): string {
    const chips = SLOTS.map((s) => `<button class="ac-chip ${s.id === this.forgeSlot ? 'on' : ''}" data-act="slot" data-id="${s.id}">${ico(`slot-${s.id}`)}${s.label}</button>`).join('');
    const row = (g: GearDef) => {
      const owned = this.profile.owned.has(g.id);
      const can = this.profile.canForge(g);
      const btn = owned
        ? '<button class="ac-btn" disabled>Owned</button>'
        : can
          ? `<button class="ac-btn primary" data-act="forge" data-id="${g.id}">${ico('tab-forge')}Forge</button>`
          : '<button class="ac-btn" disabled>Need parts</button>';
      return `
      <div class="hub-row ${can ? 'can' : ''}">
        ${this.gearFrame(g)}
        <div class="hub-row-main">
          <div class="hub-row-title">${g.name}</div>
          <div class="hub-tags">${this.gearTagsHtml(g, false, this.profile.gearLevel(g.id))}</div>
          <div class="hub-tags">${owned ? '<span class="hub-dim">Upgrade it from the Gear tab</span>' : this.costHtml(g)}</div>
        </div>
        ${btn}
      </div>`;
    };
    let list: string;
    if (this.forgeSlot === 'weapon') {
      const groups: WeaponType[] = ['sword', 'dagger', 'greatsword', 'spear', 'whip', 'bow'];
      list = groups.map((wt) => {
        const wc = WEAPON_CLASSES[wt];
        const rows = gearForSlot('weapon').filter((g) => (g.wtype ?? 'sword') === wt).map(row).join('');
        return `<div class="hub-group"><div class="hub-group-title">${ico(`weapon-${wt}`)}${wc.name}</div><p class="hub-note">${wc.desc}</p><p class="hub-note" style="margin-top:4px"><b style="color:var(--ac-brass-hi)">${wc.mechanic.name}.</b> ${wc.mechanic.desc}</p></div>${rows}`;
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
      <section class="hub-card hub-summary">
        <div class="hub-enemy-top">
          ${w ? this.gearFrame(w, 'lg') : frame('slot-weapon', 'var(--ac-tx2)', 'lg')}
          <div class="hub-enemy-head">
            <div class="hub-name">${w?.name ?? 'Unarmed'}</div>
            <div class="hub-sub">${wc.name}${w ? ` · Lv ${this.profile.gearLevel(w.id)}` : ''}</div>
            <div class="hub-tags">
              <span class="ac-chip">Dmg <b>${total.damage}</b></span>
              ${total.element ? this.elementChip(total.element.type, total.element.value) : ''}
              ${total.status ? this.statusChip(total.status.type, total.status.value) : ''}
            </div>
          </div>
        </div>
        <details class="hub-details"><summary>${wc.mechanic.name}: how this weapon works</summary><p class="hub-note" style="margin-top:6px">${wc.mechanic.desc}</p></details>
        <div class="hub-group-title" style="margin-top:14px">Active skills</div>
        <div class="hub-tags">${skills || '<span class="hub-dim">None. Equip armor or trinkets.</span>'}</div>
      </section>`;
    const tiles = SLOTS.map((s) => {
      const cur = this.profile.equipped[s.id];
      const g = cur ? gearById(cur) : undefined;
      let sub = '';
      const lvl = g ? this.profile.gearLevel(g.id) : 0;
      if (g?.slot === 'weapon') sub = `${WEAPON_CLASSES[g.wtype ?? 'sword'].name} · ${weaponStatsAt(g, lvl).damage}`;
      else if (g) { const sk = skillsAt(g, lvl); sub = SKILL_ORDER.filter((id) => (sk[id] ?? 0) > 0).map((id) => `${SKILLS[id].name} +${sk[id]}`).join(', '); }
      return `
      <button class="hub-tile ${g ? '' : 'empty'}" data-act="pick" data-id="${s.id}">
        ${g ? this.gearFrame(g, 'sm') : frame(`slot-${s.id}`, 'var(--ac-tx2)', 'sm')}
        <span class="hub-tile-text">
          <span class="ac-label">${s.label}</span>
          <span class="hub-tile-name">${g ? g.name : 'Empty'}${g ? ` <span class="hub-lv">Lv ${lvl}</span>` : ''}</span>
          <span class="hub-tile-sub">${sub}</span>
        </span>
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
          <span class="hub-frame" style="--c:${d.color}">${ico(`part-${p}`)}<i class="hub-count">${n}</i></span>
          <span class="hub-part-text"><span class="hub-part-name">${d.name}</span><span class="ac-label">${SOURCE_NAMES[d.source]}</span></span>
        </div>`;
      }).join('');
      return `<div class="hub-group-title" style="color:${r.color}">${r.name}</div><div class="hub-parts">${items}</div>`;
    }).join('');
    const empty = !anyOwned && !this.showAllParts ? '<p class="hub-note" style="margin-top:24px">The satchel is empty. Defeat monsters to collect materials.</p>' : '';
    return `<div class="hub-chips"><button class="ac-chip ${this.showAllParts ? 'on' : ''}" data-act="parts">Show all materials</button></div>${empty}${sections}`;
  }

  /** Attribution required by the icon license (CC BY 3.0). Shown at the bottom of every tab. */
  private creditsHtml(): string {
    return '<footer class="hub-credits">Icons by Lorc, Delapouite &amp; contributors, <a href="https://game-icons.net" target="_blank" rel="noopener">game-icons.net</a> (<a href="https://creativecommons.org/licenses/by/3.0/" target="_blank" rel="noopener">CC BY 3.0</a>). Fonts: Cinzel and Crimson Text (SIL OFL).</footer>';
  }

  dispose(): void {
    this.root.removeEventListener('click', this.onClick);
    this.style.remove();
    this.root.remove();
  }
}

const STONE = texUrl('stone');
const LEATHER = texUrl('parchment');
const STUDS = ['10px 10px', 'calc(100% - 10px) 10px', '10px calc(100% - 10px)', 'calc(100% - 10px) calc(100% - 10px)']
  .map((at) => `radial-gradient(circle at ${at},var(--ac-brass-hi) 0 1.5px,var(--ac-brass) 2px,transparent 3px)`)
  .join(',');

const CSS = `
.hub{position:absolute;inset:0;z-index:30;display:flex;flex-direction:column;color:var(--ac-tx0);font-family:var(--ac-serif);font-size:17px;user-select:none;-webkit-user-select:none;pointer-events:auto;
  background:radial-gradient(ellipse 90% 55% at 50% 115%,rgba(255,90,72,.16),transparent 70%),linear-gradient(rgba(8,6,5,.5),rgba(8,6,5,.78)),url(${STONE});background-size:auto,auto,256px}

.hub-head{display:flex;align-items:center;gap:var(--ac-s4);padding:calc(var(--ac-s4) + var(--ac-safe-t)) calc(76px + var(--ac-safe-r)) var(--ac-s2) calc(76px + var(--ac-safe-l))}
.hub-rule{flex:1;height:1px;background:linear-gradient(90deg,transparent,var(--ac-brass));position:relative}
.hub-rule.r{background:linear-gradient(270deg,transparent,var(--ac-brass))}
.hub-rule::after{content:"";position:absolute;right:-3px;top:-3px;width:7px;height:7px;background:var(--ac-brass);transform:rotate(45deg)}
.hub-rule.r::after{right:auto;left:-3px}
.hub-title{display:flex;align-items:center;gap:var(--ac-s3);font-family:var(--ac-display);font-weight:900;font-size:19px;letter-spacing:.3em;color:var(--ac-brass-hi);text-shadow:0 2px 0 #000,0 0 18px rgba(227,194,126,.25);white-space:nowrap}
.hub-title b{color:var(--ac-ember-hi);font-weight:900}
.hub-emblem{font-size:26px;color:var(--ac-brass-hi)}

.hub-nav{display:flex;justify-content:center;order:1;gap:var(--ac-s2);padding:0 var(--ac-s4)}
.hub-nav button{appearance:none;background:none;border:0;border-bottom:2px solid transparent;color:var(--ac-tx2);min-height:var(--ac-touch);padding:0 var(--ac-s4);display:flex;align-items:center;gap:var(--ac-s2);font:700 13px/1 var(--ac-display);letter-spacing:.18em;text-transform:uppercase;cursor:pointer;touch-action:manipulation}
.hub-nav button .ico{font-size:20px}
.hub-nav button:hover{color:var(--ac-tx0)}
.hub-nav button.on{color:var(--ac-brass-hi);border-bottom-color:var(--ac-brass);text-shadow:0 0 14px rgba(227,194,126,.4)}
.hub-body{order:2;flex:1;overflow-y:auto;-webkit-overflow-scrolling:touch;overscroll-behavior:contain;padding:var(--ac-s4) calc(var(--ac-s4) + var(--ac-safe-r)) var(--ac-s6) calc(var(--ac-s4) + var(--ac-safe-l));width:100%;max-width:1040px;margin:0 auto}

.hub-lv{font:700 11px/1 var(--ac-display);letter-spacing:.08em;color:var(--ac-brass-hi);margin-left:4px}
.hub .hub-lvchip{border-color:var(--ac-brass);color:var(--ac-brass-hi)}
.hub-upg{display:flex;flex-direction:column;gap:var(--ac-s3);padding:var(--ac-s3);margin-bottom:var(--ac-s3);border:1px solid var(--ac-brass-dim);border-radius:4px;background:rgba(0,0,0,.28)}
.hub-upg-head{display:flex;align-items:center;gap:var(--ac-s3)}
.hub-lvbar{display:grid;grid-template-columns:repeat(20,1fr);gap:2px;align-items:end;height:16px}
.hub-lvbar i{height:8px;border-radius:1px;background:rgba(255,255,255,.1)}
.hub-lvbar i.ms{height:14px}
.hub-lvbar i.on{background:var(--ac-brass-hi)}
.hub-ms{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:3px;font-size:15px;color:var(--ac-tx2)}
.hub-ms li.done{color:var(--ac-tx0)}
.hub-ms b{display:inline-block;width:46px;font:700 12px/1 var(--ac-display);color:var(--ac-brass)}
.hub-ms em{font-style:normal;font-size:12px;color:var(--ac-cyan);letter-spacing:.1em;text-transform:uppercase}
.hub-credits{margin:var(--ac-s6) 0 0;padding-top:var(--ac-s3);border-top:1px solid var(--ac-brass-dim);font-size:13px;line-height:1.5;color:var(--ac-tx2);text-align:center}
.hub-credits a{color:var(--ac-brass);text-decoration:underline;text-underline-offset:2px}
.hub-note{margin:0;font-size:16px;line-height:1.45;color:var(--ac-tx1)}
.hub-dim{color:var(--ac-tx2);font-size:15px}
.hub-name{font-family:var(--ac-display);font-size:22px;font-weight:700;letter-spacing:.06em;color:var(--ac-tx0);line-height:1.15}
.hub-sub{font-style:italic;color:var(--ac-brass);font-size:16px;margin:2px 0 8px}
.hub-tags{display:flex;flex-wrap:wrap;gap:6px}
.hub .ac-label{font-family:var(--ac-display);font-size:11px;color:var(--ac-brass)}
.hub .ac-chip{font-family:var(--ac-serif);font-size:14px;font-weight:600;letter-spacing:.02em;border-radius:3px;border-color:var(--ac-brass-dim);min-height:26px;padding:0 9px;background:rgba(0,0,0,.25)}
.hub .ac-chip .ico{font-size:15px}
.hub .ac-chip.on{background:var(--ac-brass);border-color:var(--ac-brass-hi);color:#1a1209}
.hub .ac-chip.on b{color:#1a1209}
.hub-group{margin:var(--ac-s5) 0 var(--ac-s2)}
.hub-group:first-child{margin-top:0}
.hub-group-title{display:flex;align-items:center;gap:var(--ac-s2);font-family:var(--ac-display);font-size:14px;font-weight:700;letter-spacing:.2em;text-transform:uppercase;color:var(--ac-brass-hi);margin:16px 0 8px}
.hub-group .hub-group-title{margin:0 0 4px}
.hub-group-title .ico{font-size:20px}

/* buttons: forged iron with a brass rim */
.hub .ac-btn{font-family:var(--ac-display);font-size:13px;letter-spacing:.16em;border-radius:3px;border:1px solid var(--ac-brass);color:var(--ac-brass-hi);background:linear-gradient(#3a2d22,#221810);box-shadow:inset 0 1px 0 rgba(255,235,190,.14),0 2px 6px rgba(0,0,0,.5);display:inline-flex;align-items:center;justify-content:center;gap:var(--ac-s2)}
.hub .ac-btn .ico{font-size:18px}
.hub .ac-btn.primary{background:linear-gradient(#c8432f,#86261a);border-color:var(--ac-brass-hi);color:#fff1d6;text-shadow:0 1px 0 rgba(0,0,0,.6);box-shadow:inset 0 1px 0 rgba(255,220,180,.35),0 0 14px rgba(255,90,72,.25),0 2px 6px rgba(0,0,0,.5)}
.hub .ac-btn.primary:hover:not(:disabled){background:linear-gradient(#df5640,#9a2e20)}
.hub .ac-btn:disabled{background:rgba(0,0,0,.3);border-color:var(--ac-line-strong);color:var(--ac-tx2);box-shadow:none}

/* panels: leather with a double brass frame and corner studs */
.hub-card,.hub-row,.hub-tile,.hub-part,.hub-loadout,.hub-opt{
  background:${STUDS},linear-gradient(180deg,rgba(40,30,22,.82),rgba(20,15,11,.9)),url(${LEATHER});background-size:auto,auto,auto,auto,auto,256px;
  border:1px solid var(--ac-brass-dim);border-radius:4px;
  box-shadow:inset 0 0 0 3px #110d0a,inset 0 0 0 4px rgba(184,146,74,.22),0 8px 22px rgba(0,0,0,.5)}
.hub-card{padding:var(--ac-s4)}

/* framed icon plates */
.hub-frame{position:relative;flex:none;display:grid;place-items:center;width:56px;height:56px;font-size:32px;color:var(--c);
  background:radial-gradient(circle at 50% 40%,rgba(255,255,255,.1),rgba(0,0,0,.45));border:1px solid var(--c);border-radius:3px;
  box-shadow:inset 0 0 0 2px #110d0a,inset 0 0 0 3px color-mix(in srgb,var(--c) 45%,transparent),0 2px 8px rgba(0,0,0,.6)}
.hub-frame.xs{width:36px;height:36px;font-size:22px}
.hub-frame.sm{width:46px;height:46px;font-size:27px}
.hub-frame.lg{width:72px;height:72px;font-size:42px}
.hub-count{position:absolute;right:2px;bottom:1px;font:900 12px/1 var(--ac-display);font-style:normal;color:var(--ac-tx0);text-shadow:0 1px 2px #000,0 0 4px #000}

.hub-loadout{appearance:none;display:flex;align-items:center;gap:var(--ac-s3);width:100%;min-height:var(--ac-touch);margin-bottom:var(--ac-s4);padding:6px var(--ac-s3);color:var(--ac-tx0);font:600 15px/1.2 var(--ac-serif);cursor:pointer;text-align:left;touch-action:manipulation}
.hub-loadout-text{display:flex;flex-direction:column;gap:2px;min-width:0}
.hub-loadout b{font-family:var(--ac-display);font-weight:700;font-size:15px;letter-spacing:.05em}
.hub-loadout .hub-dim{margin-left:auto;text-align:right}
.hub-loadout i{font-style:normal;font-size:22px;color:var(--ac-brass)}

.hub-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:var(--ac-s4)}
.hub-family{margin-bottom:var(--ac-s5)}
.hub-family-head{display:flex;align-items:center;gap:var(--ac-s2);margin:var(--ac-s5) 0 var(--ac-s3);font-family:var(--ac-display);font-weight:700;letter-spacing:.2em;text-transform:uppercase;color:var(--ac-brass-hi)}
.hub-family-head .ico{font-size:24px;color:var(--ac-brass)}
.hub-family-head em{font-style:italic;font-family:var(--ac-serif);font-weight:400;letter-spacing:0;text-transform:none;color:var(--ac-tx2);font-size:15px}
.hub-family-head::after{content:"";flex:1;height:1px;background:linear-gradient(90deg,var(--ac-brass-dim),transparent)}
.hub-enemy{display:flex;flex-direction:column;gap:var(--ac-s3)}
.hub-enemy-top{display:flex;align-items:center;gap:var(--ac-s4)}
.hub-enemy-head{min-width:0;flex:1}
.hub-portrait{position:relative;flex:none;width:92px;height:92px;display:grid;place-items:center;font-size:58px;color:var(--ac-tx0);border-radius:50%;
  background:radial-gradient(circle at 50% 45%,color-mix(in srgb,var(--g) 55%,transparent),rgba(0,0,0,.65) 72%);border:2px solid var(--ac-brass);
  box-shadow:inset 0 0 0 3px #110d0a,inset 0 0 18px rgba(0,0,0,.8),0 0 18px color-mix(in srgb,var(--g) 40%,transparent),0 3px 10px rgba(0,0,0,.6)}
.hub-details{font-size:15px;color:var(--ac-tx1);border-top:1px solid var(--ac-brass-dim);padding-top:var(--ac-s2)}
.hub-details summary{cursor:pointer;min-height:34px;display:flex;align-items:center;font:700 11px/1 var(--ac-display);letter-spacing:.2em;text-transform:uppercase;color:var(--ac-brass)}
.hub-kv{display:flex;justify-content:space-between;gap:var(--ac-s3);margin:4px 0}
.hub-kv b{color:var(--ac-tx0);font-weight:600;text-align:right}
.hub-drop{display:flex;flex-direction:column;gap:1px;margin:6px 0;font-size:14px}
.hub-fight{width:100%;margin-top:auto}

.hub-chips{display:flex;gap:var(--ac-s2);margin:0 calc(-1 * var(--ac-s4)) var(--ac-s4);padding:0 var(--ac-s4);overflow-x:auto;scrollbar-width:none}
.hub-chips::-webkit-scrollbar{display:none}
.hub .hub-chips .ac-chip{min-height:38px;padding:0 14px;flex:none;font-size:15px}
.hub .hub-chips .ac-chip .ico{font-size:19px}
.hub-list{display:flex;flex-direction:column;gap:var(--ac-s2)}
.hub-row{display:grid;grid-template-columns:auto 1fr auto;align-items:center;gap:var(--ac-s3) var(--ac-s4);padding:var(--ac-s3) var(--ac-s4)}
.hub-row.can{border-color:rgba(107,224,74,.55)}
.hub-row-main{display:flex;flex-direction:column;gap:var(--ac-s2);min-width:0}
.hub-row-title{font-family:var(--ac-display);font-size:16px;font-weight:700;letter-spacing:.05em}
.hub-row .ac-btn{min-width:116px}
.hub-cost{display:inline-flex;align-items:center;gap:4px;font-size:14px;padding:1px 8px 1px 5px;border-radius:3px;border:1px solid var(--c);color:var(--c);background:rgba(0,0,0,.3)}
.hub-cost .ico{font-size:17px}
.hub-cost.no{opacity:.45}
.hub .hub-skillchip{color:var(--ac-sky);border-color:rgba(127,208,255,.4)}
.hub-skillchip b{color:var(--ac-sky)}

.hub-summary{display:flex;flex-direction:column;gap:var(--ac-s2);margin-bottom:var(--ac-s4)}
.hub-tiles{display:grid;grid-template-columns:repeat(auto-fill,minmax(210px,1fr));gap:var(--ac-s3)}
.hub-tile{appearance:none;display:flex;align-items:center;gap:var(--ac-s3);min-height:70px;padding:var(--ac-s3);color:var(--ac-tx0);text-align:left;font-family:var(--ac-serif);cursor:pointer;touch-action:manipulation}
.hub-tile:hover{border-color:var(--ac-brass)}
.hub-tile.empty{border-style:dashed}
.hub-tile.empty .hub-tile-name{color:var(--ac-tx2)}
.hub-tile-text{display:flex;flex-direction:column;gap:1px;min-width:0}
.hub-tile-name{font-family:var(--ac-display);font-size:14px;font-weight:700;letter-spacing:.04em}
.hub-tile-sub{font-size:14px;line-height:1.25;color:var(--ac-tx2);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}

.hub-parts{display:grid;grid-template-columns:repeat(auto-fill,minmax(190px,1fr));gap:var(--ac-s2)}
.hub-part{display:flex;align-items:center;gap:var(--ac-s3);padding:var(--ac-s2) var(--ac-s3);border-color:color-mix(in srgb,var(--c) 55%,transparent)}
.hub-part.zero{opacity:.38}
.hub-part-text{display:flex;flex-direction:column;gap:1px;min-width:0}
.hub-part-name{font-family:var(--ac-display);font-size:13px;font-weight:700;letter-spacing:.04em}

.hub-banner{border-radius:4px;padding:var(--ac-s3) var(--ac-s4);margin-bottom:var(--ac-s4);display:flex;flex-direction:column;gap:var(--ac-s2);font-size:16px}
.hub-banner.win{background:linear-gradient(rgba(60,52,20,.55),rgba(30,25,10,.7));border:1px solid var(--ac-brass-hi);box-shadow:inset 0 0 0 3px #110d0a,inset 0 0 0 4px rgba(227,194,126,.35),0 0 24px rgba(227,194,126,.15)}
.hub-banner.lose{background:linear-gradient(rgba(70,20,16,.55),rgba(30,10,8,.7));border:1px solid rgba(255,90,72,.55);box-shadow:inset 0 0 0 3px #110d0a}
.hub-banner-top{display:flex;align-items:center;gap:var(--ac-s3)}
.hub-banner b{font-family:var(--ac-display);letter-spacing:.24em;color:var(--ac-brass-hi)}
.hub-banner.lose b{color:var(--ac-ember-hi)}
.hub-banner button{margin-left:auto;appearance:none;background:none;border:0;color:var(--ac-tx1);font-size:22px;width:var(--ac-touch);height:32px;cursor:pointer}

.hub-sheet{position:absolute;inset:0;display:none;align-items:center;justify-content:center;background:rgba(4,3,2,.78);z-index:5;padding:var(--ac-s4)}
.hub-sheet.on{display:flex}
.hub-card-sheet{position:relative;width:min(480px,100%);max-height:84%;overflow-y:auto;border-radius:4px;padding:var(--ac-s5);
  background:${STUDS},linear-gradient(180deg,rgba(34,26,19,.97),rgba(18,14,10,.98)),url(${LEATHER});background-size:auto,auto,auto,auto,auto,256px;
  border:1px solid var(--ac-brass);box-shadow:inset 0 0 0 3px #110d0a,inset 0 0 0 4px rgba(184,146,74,.3),0 20px 50px rgba(0,0,0,.7)}
.hub-sheet-title{font-family:var(--ac-display);font-size:20px;font-weight:900;letter-spacing:.14em;color:var(--ac-brass-hi);margin-bottom:var(--ac-s3);padding-right:var(--ac-s6)}
.hub-x{position:absolute;top:var(--ac-s2);right:var(--ac-s2);appearance:none;background:none;border:0;color:var(--ac-tx1);font-size:28px;width:var(--ac-touch);height:var(--ac-touch);cursor:pointer}
.hub-lvls{display:flex;flex-direction:column;gap:4px;margin:var(--ac-s3) 0}
.hub-lvl{display:flex;gap:var(--ac-s3);font-size:15px;padding:6px 10px;border-radius:3px;background:rgba(255,255,255,.04);color:var(--ac-tx2)}
.hub-lvl b{width:48px;font-family:var(--ac-display);font-size:12px;color:var(--ac-tx1);padding-top:2px}
.hub-lvl.done{color:var(--ac-tx1)}
.hub-lvl.cur{background:rgba(127,208,255,.14);color:var(--ac-tx0);outline:1px solid rgba(127,208,255,.55)}
.hub-foot{font-size:15px;color:var(--ac-tx1);display:flex;flex-direction:column;gap:6px}
.hub-foot b{color:var(--ac-tx0)}
.hub-src{margin:0;padding-left:18px}
.hub-opts{display:flex;flex-direction:column;gap:var(--ac-s2)}
.hub-opt{appearance:none;display:flex;align-items:center;gap:var(--ac-s3);min-height:var(--ac-touch);padding:var(--ac-s2) var(--ac-s3);color:var(--ac-tx0);text-align:left;font-family:var(--ac-serif);cursor:pointer;touch-action:manipulation}
.hub-opt.on{border-color:var(--ac-brass-hi)}
.hub-opt-main{display:flex;flex-direction:column;gap:6px;flex:1;min-width:0}
.hub-opt-name{font-family:var(--ac-display);font-size:15px;font-weight:700;letter-spacing:.04em}
.hub-opt i{font-style:normal;font-weight:900;color:var(--ac-brass-hi)}
.hub-opt .hub-skillchip{pointer-events:none}

@media (max-width:760px){
  .hub-head{padding-left:calc(var(--ac-s4) + var(--ac-safe-l));padding-right:calc(76px + var(--ac-safe-r))}
  .hub-head .hub-rule.r{display:none}
  .hub-title{font-size:15px;letter-spacing:.22em}
  .hub-emblem{font-size:22px}
  .hub-nav{position:fixed;left:0;right:0;bottom:0;order:3;justify-content:space-around;gap:0;padding:0 var(--ac-safe-r) var(--ac-safe-b) var(--ac-safe-l);z-index:6;border-top:1px solid var(--ac-brass);
    background:linear-gradient(rgba(14,10,8,.9),rgba(8,6,5,.97)),url(${STONE});background-size:auto,256px;box-shadow:0 -6px 18px rgba(0,0,0,.6)}
  .hub-nav button{flex:1;flex-direction:column;justify-content:center;gap:3px;padding:0;min-height:60px;border-bottom:0;border-top:2px solid transparent;font-size:10px;letter-spacing:.14em}
  .hub-nav button .ico{font-size:24px}
  .hub-nav button.on{border-top-color:var(--ac-brass-hi)}
  .hub-body{padding-bottom:calc(80px + var(--ac-safe-b))}
  .hub-sheet{align-items:flex-end;padding:0}
  .hub-card-sheet{width:100%;max-height:82%;border-radius:12px 12px 0 0;padding-bottom:calc(var(--ac-s5) + var(--ac-safe-b))}
  .hub-grid{grid-template-columns:1fr}
}
@media (max-width:520px){
  .hub-row{grid-template-columns:auto 1fr}
  .hub-row .ac-btn{grid-column:1 / -1;width:100%}
  .hub-tiles{grid-template-columns:1fr 1fr}
  .hub-tile{flex-direction:column;align-items:flex-start;gap:var(--ac-s2)}
  .hub-parts{grid-template-columns:1fr 1fr}
  .hub-part{flex-direction:column;align-items:flex-start}
}
`;
