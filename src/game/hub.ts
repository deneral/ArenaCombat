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
import { MAX_RANK, RANK_DROPS, RANK_HP, isUnlocked, objective, topRank } from './story';
import {
  ELEMENTS, ELEMENT_ORDER, ENEMIES, FAMILIES, FAMILY_ORDER, GEAR, PARTS, PART_ORDER, RARITIES, SKILLS, SKILL_ORDER, SLOTS, WEAPON_CLASSES,
  dropPool, gearById, gearForSlot,
  type AilmentType, type ElementType, type GearDef, type PartId, type SkillId, type SlotId, type WeaponType,
} from './data';
import { CONFIG, type AttackConfig } from './config';
import type { Drop, Profile } from './profile';
import { ico } from './icons';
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

  constructor(mount: HTMLElement, private profile: Profile, private onFight: (enemyId: string, rank: number) => void) {
    installTheme();
    this.style = document.createElement('style');
    this.style.textContent = CSS;
    document.head.appendChild(this.style);

    this.root = document.createElement('div');
    this.root.className = 'hub';
    this.root.dataset.ui = '';
    this.root.style.display = 'none';
    this.root.innerHTML = `
      <header class="hub-head"><div class="hub-title">Arena Combat</div></header>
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
        case 'fight': this.onFight(t.dataset.id!, this.rankFor(t.dataset.id!)); break;
        case 'rank': this.picked[t.dataset.id!] = Number(t.dataset.rank); this.render(); break;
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
        <div class="hub-sheet-title" >${sk.name}</div>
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

  private gearFrame(g: GearDef, cls = ''): string {
    const icon = g.slot === 'weapon' ? `weapon-${g.wtype ?? 'sword'}` : `slot-${g.slot}`;
    return frame(icon, 'var(--ac-tx0)', cls);
  }

  /** Only a defeat gets a banner; victories are announced in the arena. */
  private spoilsHtml(r: HubResult): string {
    return r.victory ? '' : `<div class="hub-banner"><b>Defeated</b><span>${r.enemyName} won this round</span><button data-act="dismiss" aria-label="Dismiss">×</button></div>`;
  }

  private elementChip(type: ElementType, value: number): string {
    const el = ELEMENTS[type];
    return `<span class="ac-chip" style="--c:${el.color}">${ico(`el-${type}`)}${el.name} <b>${value}</b></span>`;
  }

  private statusChip(type: AilmentType, value: number): string {
    const c = STATUS_COLOR[type];
    return `<span class="ac-chip" style="--c:${c}">${ico(`st-${type}`)}${STATUS_LABEL[type]} <b>${value}</b></span>`;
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

  private picked: Record<string, number> = {};

  /** Chosen rank, defaulting to the highest open one. */
  private rankFor(id: string): number {
    const top = topRank(this.profile.progress, id);
    return Math.min(this.picked[id] ?? top, top);
  }

  private dropTableHtml(enemyId: string): string {
    const w = RANK_DROPS[Math.max(1, this.rankFor(enemyId)) - 1];
    return RARITIES.map((r, i) => {
      if (!w[i]) return '';
      const pool = dropPool(enemyId, r.id);
      const names = pool.map((p) => `<span >${PARTS[p.part].name}${PARTS[p.part].source === 'shared' ? '*' : ''}</span>`).join(', ');
      return `<div class="hub-drop"><b>${r.name} ${w[i]}%</b><span>${names}</span></div>`;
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
        .map((t) => `<span class="ac-chip" style="--c:${ELEMENTS[t].color}">${ico(`el-${t}`)}Weak: ${ELEMENTS[t].name}</span>`).join('');
      const resist = ELEMENT_ORDER.filter((t) => e.elemMult[t] < 1).map((t) => ELEMENTS[t].name).join(', ');
      const wins = this.profile.wins[e.id] ?? 0;
      const F = FAMILIES[e.family];
      const rank = this.rankFor(e.id);
      if (!rank) return `<article class="hub-card hub-enemy locked"><div class="hub-enemy-top"><div class="hub-portrait" style="--g:#888">?</div><div class="hub-name">Locked</div></div></article>`;
      const ranks = Array.from({ length: MAX_RANK }, (_, i) => `<button class="ac-chip${i + 1 === rank ? ' on' : ''}" data-act="rank" data-id="${e.id}" data-rank="${i + 1}"${isUnlocked(this.profile.progress, e.id, i + 1) ? '' : ' disabled'}>R${i + 1}</button>`).join('');
      return `
      <article class="hub-card hub-enemy">
        <div class="hub-enemy-top">
          <div class="hub-portrait" style="--g:${hex6(e.glow)}">${ico(`enemy-${e.id}`)}</div>
          <div class="hub-enemy-head">
            <div class="hub-name">${e.name}</div>
            <div class="hub-sub">${e.title}</div>
            <div class="hub-tags"><span class="ac-chip" title="${F.name} family: ${F.desc}">${ico(F.icon)}${F.name}</span><span class="ac-chip">${ico('stat-hp')}HP <b>${Math.round(e.maxHp * RANK_HP[rank - 1])}</b></span>${wins ? `<span class="ac-chip">Wins <b>${wins}</b></span>` : ''}</div>
          </div>
        </div>
        <div class="hub-ranks">${ranks}</div>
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
    const o = objective(this.profile.progress);
    const goal = o.target ? `<b>Next: ${ENEMIES.find((e) => e.id === o.target!.id)!.name}, rank ${o.target.rank}</b>` : '';
    const story = `<div class="hub-card hub-story"><div class="hub-name">${o.chapter}</div><p class="hub-note">${o.text}</p>${goal}</div>`;
    return `${story}${this.loadoutLine()}${groups}`;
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
        return `<div class="hub-group"><div class="hub-group-title">${ico(`weapon-${wt}`)}${wc.name}</div><p class="hub-note">${wc.desc}</p><p class="hub-note" style="margin-top:4px"><b >${wc.mechanic.name}.</b> ${wc.mechanic.desc}</p></div>${rows}`;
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
      <section class="hub-card hub-summary"><div class="hub-name">Defense ${total.mods.defense} · HP ${1000 + total.mods.hp}</div>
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
      return `<div class="hub-group-title">${r.name}</div><div class="hub-parts">${items}</div>`;
    }).join('');
    const empty = !anyOwned && !this.showAllParts ? '<p class="hub-note" style="margin-top:24px">The satchel is empty. Defeat monsters to collect materials.</p>' : '';
    return `<div class="hub-chips"><button class="ac-chip ${this.showAllParts ? 'on' : ''}" data-act="parts">Show all materials</button></div>${empty}${sections}`;
  }

  /** Attribution required by the icon license (CC BY 3.0). Shown at the bottom of every tab. */
  private creditsHtml(): string {
    return '<footer class="hub-credits">Icons by Lorc, Delapouite &amp; contributors, <a href="https://game-icons.net" target="_blank" rel="noopener">game-icons.net</a> (<a href="https://creativecommons.org/licenses/by/3.0/" target="_blank" rel="noopener">CC BY 3.0</a>).</footer>';
  }

  dispose(): void {
    this.root.removeEventListener('click', this.onClick);
    this.style.remove();
    this.root.remove();
  }
}

const CSS = `
.hub{--ac-tx0:#141a26;--ac-tx1:#475066;--ac-tx2:#6b748a;--bg:#f2f4f8;--card:#fff;--line:#e1e5ee;--go:#2f55f0;
  position:absolute;inset:0;z-index:30;display:flex;flex-direction:column;background:var(--bg);color:var(--ac-tx0);font:400 15px/1.4 var(--ac-font);pointer-events:auto}
.hub button{font-family:inherit;color:inherit;cursor:pointer;touch-action:manipulation}
.hub button:disabled{cursor:default}
.hub button:focus-visible,.hub summary:focus-visible{outline:2px solid var(--go);outline-offset:2px}
.hub-head,.hub-nav,.hub-body{width:100%;max-width:1040px;margin:0 auto}
.hub-head{padding:calc(16px + var(--ac-safe-t)) calc(76px + var(--ac-safe-r)) 10px calc(16px + var(--ac-safe-l))}
.hub-title{font-size:24px;font-weight:800;letter-spacing:-.03em}
.hub-nav{display:flex;gap:4px;padding:0 16px}
.hub-nav button{display:flex;align-items:center;gap:8px;min-height:44px;padding:0 16px;border:0;border-radius:12px;background:none;font-weight:600;color:var(--ac-tx2)}
.hub-nav button.on{background:var(--ac-tx0);color:#fff}
.hub-nav .ico{font-size:20px}
.hub-body{flex:1;overflow-y:auto;overscroll-behavior:contain;padding:14px calc(16px + var(--ac-safe-r)) 32px calc(16px + var(--ac-safe-l))}

.hub-card,.hub-row,.hub-tile,.hub-part,.hub-loadout,.hub-opt{background:var(--card);border:1px solid var(--line);border-radius:16px}
.hub-card{padding:16px}
.hub-note{margin:0;color:var(--ac-tx1)}
.hub-dim{color:var(--ac-tx2);font-size:13px}
.hub-name{font-size:19px;font-weight:700;letter-spacing:-.01em}
.hub-sub{color:var(--ac-tx2);margin:0 0 8px}
.hub-tags{display:flex;flex-wrap:wrap;gap:6px}
.hub .ac-label{font-size:12px;font-weight:500;letter-spacing:0;text-transform:none;color:var(--ac-tx2)}
.hub .ac-chip{border:0;border-radius:8px;background:var(--bg);color:var(--ac-tx1);font:500 12px/1 var(--ac-font);letter-spacing:0;min-height:26px}
.hub .ac-chip b{color:var(--ac-tx0)}
.hub .ac-chip .ico,.hub-cost .ico{font-size:15px;color:color-mix(in srgb,var(--c,#475066) 70%,#000)}
.hub .ac-chip.on{background:var(--ac-tx0);color:#fff}
.hub .ac-chip.on .ico{color:#fff}
.hub .hub-skillchip,.hub .hub-skillchip b{color:var(--go)}
.hub .hub-skillchip{background:#eaeefe}
.hub-lv{font-size:12px;font-weight:600;color:var(--go);margin-left:4px}
.hub .ac-btn{display:inline-flex;align-items:center;justify-content:center;gap:8px;border:0;border-radius:12px;background:var(--bg);font:600 14px/1 var(--ac-font);letter-spacing:0;text-transform:none}
.hub .ac-btn .ico{font-size:18px}
.hub .ac-btn.primary,.hub .ac-btn.primary:hover:not(:disabled){background:var(--go);color:#fff}
.hub .ac-btn:disabled{color:#959db0}

.hub-frame{position:relative;flex:none;display:grid;place-items:center;width:52px;height:52px;font-size:28px;color:var(--c);background:var(--bg);border-radius:12px}
.hub-frame.xs{width:36px;height:36px;font-size:20px}
.hub-frame.sm{width:44px;height:44px;font-size:24px}
.hub-frame.lg{width:68px;height:68px;font-size:38px}
.hub-part .hub-frame{color:color-mix(in srgb,var(--c) 70%,#000)}
.hub-count{position:absolute;right:-4px;bottom:-4px;min-width:20px;padding:2px 5px;border-radius:10px;background:var(--ac-tx0);color:#fff;font:700 11px/1.3 var(--ac-font);text-align:center}

.hub-loadout{display:flex;align-items:center;gap:12px;width:100%;padding:8px 14px;text-align:left}
.hub-loadout-text{display:flex;flex-direction:column;min-width:0}
.hub-loadout .hub-dim{margin-left:auto;text-align:right}
.hub-loadout i{font-style:normal;font-size:22px}
.hub-family-head{display:flex;align-items:baseline;gap:8px;margin:24px 0 10px;font-size:17px;font-weight:700}
.hub-family-head .ico{align-self:center;font-size:20px}
.hub-family-head em{font-style:normal;font-weight:400;font-size:13px;color:var(--ac-tx2)}
.hub-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:12px}
.hub-enemy{display:flex;flex-direction:column;gap:12px}
.hub-enemy-top{display:flex;align-items:center;gap:14px}
.hub-enemy-head{min-width:0;flex:1}
.hub-portrait{flex:none;display:grid;place-items:center;width:80px;height:80px;border-radius:20px;font-size:52px;background:color-mix(in srgb,var(--g) 22%,#fff)}
.hub-details{font-size:13px;color:var(--ac-tx1);border-top:1px solid var(--line)}
.hub-details summary{display:flex;align-items:center;min-height:40px;font-weight:600;cursor:pointer}
.hub-kv{display:flex;justify-content:space-between;gap:12px;margin:4px 0}
.hub-kv b{text-align:right;color:var(--ac-tx0)}
.hub-drop{display:flex;flex-direction:column;margin:6px 0}
.hub-fight{width:100%;margin-top:auto}
.hub-story{margin-bottom:12px}
.hub-story b{display:block;margin-top:8px;color:var(--go)}
.hub-ranks{display:grid;grid-template-columns:repeat(5,1fr);gap:6px}
.hub .hub-ranks .ac-chip{justify-content:center;min-height:40px}
.hub .hub-ranks .ac-chip:disabled{opacity:.35}
.hub-enemy.locked{opacity:.55}

.hub-chips{display:flex;gap:8px;margin-bottom:14px;overflow-x:auto;scrollbar-width:none}
.hub .hub-chips .ac-chip{flex:none;min-height:40px;padding:0 14px;font-size:13px;background:var(--card)}
.hub .hub-chips .ac-chip.on{background:var(--ac-tx0)}
.hub-list,.hub-opts{display:flex;flex-direction:column;gap:8px}
.hub-group{margin:18px 0 4px}
.hub-group-title{display:flex;align-items:center;gap:8px;margin:18px 0 8px;font-size:16px;font-weight:700}
.hub-group .hub-group-title{margin-top:0}
.hub-row{display:grid;grid-template-columns:auto 1fr auto;align-items:center;gap:12px;padding:14px}
.hub-row.can{border-color:var(--go)}
.hub-row-main{display:flex;flex-direction:column;gap:8px;min-width:0}
.hub-row-title,.hub-opt-name,.hub-tile-name,.hub-part-name{font-weight:600}
.hub-row .ac-btn{min-width:116px}
.hub-cost{display:inline-flex;align-items:center;gap:4px;padding:2px 8px;border-radius:8px;background:var(--bg);font-size:13px}
.hub-cost.no{opacity:.5}

.hub-summary{display:flex;flex-direction:column;gap:8px;margin-bottom:12px}
.hub-tiles{display:grid;grid-template-columns:repeat(auto-fill,minmax(210px,1fr));gap:8px}
.hub-tile{display:flex;align-items:center;gap:12px;padding:12px;text-align:left}
.hub-tile.empty{border-style:dashed;background:none}
.hub-tile-text,.hub-part-text{display:flex;flex-direction:column;min-width:0}
.hub-tile-sub{font-size:12px;color:var(--ac-tx2)}
.hub-parts{display:grid;grid-template-columns:repeat(auto-fill,minmax(190px,1fr));gap:8px}
.hub-part{display:flex;align-items:center;gap:12px;padding:10px 12px}
.hub-part.zero{opacity:.45}
.hub-banner{display:flex;align-items:center;gap:12px;padding:6px 8px 6px 16px;margin-bottom:12px;border-radius:12px;background:#ffe9e6;color:#8f1f12}
.hub-banner button{margin-left:auto;width:44px;height:36px;border:0;background:none;font-size:22px}

.hub-sheet{position:absolute;inset:0;z-index:7;display:none;align-items:center;justify-content:center;background:rgba(20,26,38,.35)}
.hub-sheet.on{display:flex}
.hub-card-sheet{position:relative;width:min(480px,100%);max-height:84%;overflow-y:auto;padding:24px;border-radius:24px;background:var(--card)}
.hub-sheet-title{margin-bottom:12px;padding-right:40px;font-size:20px;font-weight:800}
.hub-x{position:absolute;top:10px;right:10px;width:44px;height:44px;border:0;background:none;font-size:28px}
.hub-upg{display:flex;flex-direction:column;gap:12px;padding-bottom:14px;border-bottom:1px solid var(--line)}
.hub-upg-head{display:flex;align-items:center;gap:12px}
.hub-lvbar{display:grid;grid-template-columns:repeat(20,1fr);gap:2px;align-items:end}
.hub-lvbar i{height:6px;border-radius:3px;background:var(--line)}
.hub-lvbar i.ms{height:12px}
.hub-lvbar i.on{background:var(--go)}
.hub-ms{list-style:none;margin:0;padding:0;font-size:13px;color:var(--ac-tx2)}
.hub-ms li.done{color:var(--ac-tx0)}
.hub-ms b{display:inline-block;width:46px}
.hub-ms em{font-style:normal;color:var(--go)}
.hub-lvls{display:flex;flex-direction:column;gap:4px;margin:12px 0}
.hub-lvl{display:flex;gap:12px;padding:6px 10px;border-radius:8px;background:var(--bg)}
.hub-lvl b{width:40px;flex:none}
.hub-lvl.cur{background:#eaeefe;outline:1px solid var(--go)}
.hub-src{margin:4px 0 0;padding-left:18px}
.hub-opt{display:flex;align-items:center;gap:12px;padding:10px 12px;text-align:left}
.hub-opt.on{border:2px solid var(--go)}
.hub-opt-main{display:flex;flex-direction:column;gap:6px;flex:1;min-width:0}
.hub-opt i{font-style:normal;font-weight:800;color:var(--go)}
.hub-opt .hub-skillchip{pointer-events:none}
.hub-credits{margin-top:32px;font-size:11px;text-align:center;color:var(--ac-tx2)}
.hub-credits a{color:inherit}

@media (max-width:760px){
  .hub-nav{position:absolute;left:0;right:0;bottom:0;z-index:6;gap:0;background:var(--card);border-top:1px solid var(--line);padding:6px var(--ac-safe-r) calc(6px + var(--ac-safe-b)) var(--ac-safe-l)}
  .hub-nav button{flex:1;flex-direction:column;justify-content:center;gap:2px;padding:4px 0;font-size:11px}
  .hub-nav button.on{background:#eaeefe;color:var(--go)}
  .hub-body{padding-bottom:calc(88px + var(--ac-safe-b))}
  .hub-sheet{align-items:flex-end}
  .hub-card-sheet{width:100%;border-radius:24px 24px 0 0;padding-bottom:calc(24px + var(--ac-safe-b))}
  .hub-grid{grid-template-columns:1fr}
}
@media (max-width:520px){
  .hub-row{grid-template-columns:auto 1fr}
  .hub-row .ac-btn{grid-column:1 / -1;width:100%}
  .hub-tiles,.hub-parts{grid-template-columns:1fr 1fr}
  .hub-tile,.hub-part{flex-direction:column;align-items:flex-start;gap:8px}
}
`;
