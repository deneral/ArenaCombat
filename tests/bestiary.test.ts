/**
 * Bestiary tests: three families (Beasts / Insects / Drakes), two species each. A family is one
 * bone structure + one animation set; a species is its own stats, weaknesses, drops, shapes over
 * the bones, colors and skin. The element and ailment matrices are perfectly distributed and every
 * species' threat stays in band (see also tests/balance.test.ts for the windup rhythm).
 */
import * as THREE from 'three';
import { describe, expect, test } from 'vitest';
import type { RigPose } from '../src/game/creatures';
import {
  ENEMIES, FAMILIES, FAMILY_ORDER, PARTS, PART_ORDER, RARITIES, dropPool,
  type AilmentType, type ElementType, type MonsterFamily,
} from '../src/game/data';
import { CONFIG, type AttackConfig } from '../src/game/config';
import { BEAST_SHAPES, DRAKE_SHAPES, INSECT_SHAPES, buildRig } from '../src/game/creatures';

const AILS: AilmentType[] = ['poison', 'paralysis', 'stagger'];
const ELS: ElementType[] = ['fire', 'water', 'thunder'];
const attack = (id: string) => (CONFIG.attacks as Record<string, AttackConfig>)[id];

describe('families and species', () => {
  test('six species in three families, exactly two species per family', () => {
    expect(ENEMIES).toHaveLength(6);
    expect(FAMILY_ORDER).toEqual(['beast', 'insect', 'drake']);
    for (const f of FAMILY_ORDER) {
      expect(ENEMIES.filter((e) => e.family === f), f).toHaveLength(2);
      expect(FAMILIES[f].bones.length, f).toBeGreaterThanOrEqual(4);
      expect(FAMILIES[f].anims.length, f).toBeGreaterThanOrEqual(6);
      expect(FAMILIES[f].desc.length, f).toBeGreaterThan(40);
    }
  });

  test('every species has a name, title, description, icon and a rig that builds', () => {
    for (const e of ENEMIES) {
      expect(e.name.length).toBeGreaterThan(3);
      expect(e.title.length).toBeGreaterThan(3);
      expect(e.desc.length).toBeGreaterThan(30);
      const rig = buildRig(e);
      expect(rig.root.children.length).toBeGreaterThan(0);
      rig.dispose();
    }
  });

  /**
   * Count the limb bones that actually swing while walking (rotation.x amplitude between opposite gait
   * phases). A family is one bone structure: siblings animate the same limb set (4 legs x 2 joints for
   * beasts, 8 legs x 2 for insects, 2 legs x 2 for drakes) — and the three families differ.
   */
  const swingCount = (e: (typeof ENEMIES)[number]) => {
    const rig = buildRig(e);
    const pose = (gait: number): RigPose => ({
      t: 1, dt: 0.05, state: 'idle', attackId: null, windupP: 0, activeP: 0, recoverP: 0,
      moving: 1, gait, burrowP: 0, glow: 0, glowColor: 0xff2418,
    });
    const settle = (gait: number) => {
      for (let i = 0; i < 12; i++) rig.update(pose(gait));
    };
    settle(Math.PI / 2);
    const before = new Map<THREE.Object3D, number>();
    rig.root.traverse((o) => before.set(o, o.rotation.x));
    settle((3 * Math.PI) / 2);
    let moved = 0;
    rig.root.traverse((o) => {
      if (Math.abs(o.rotation.x - (before.get(o) ?? 0)) > 0.15) moved++;
    });
    rig.dispose();
    return moved;
  };

  test('a family is one bone structure: siblings animate the same limb set, families differ', () => {
    for (const f of FAMILY_ORDER) {
      const [a, b] = ENEMIES.filter((e) => e.family === f);
      expect(swingCount(a), f).toBe(swingCount(b));
    }
    expect(swingCount(ENEMIES.find((e) => e.id === 'fangmaw')!), 'beast: 4 legs x 2 joints').toBe(8);
    expect(swingCount(ENEMIES.find((e) => e.id === 'venomtail')!), 'insect: 8 legs x 2 joints').toBe(16);
    expect(swingCount(ENEMIES.find((e) => e.id === 'cinderdrake')!), 'drake: 2 legs x 2 joints').toBe(4);
  });

  test('species overlay different shapes over the family bones', () => {
    const meshes = (e: (typeof ENEMIES)[number]) => {
      const rig = buildRig(e);
      let n = 0;
      rig.root.traverse((o) => {
        if ((o as THREE.Mesh).isMesh) n++;
      });
      rig.dispose();
      return n;
    };
    for (const f of FAMILY_ORDER) {
      const [a, b] = ENEMIES.filter((e) => e.family === f);
      expect(meshes(a), f).not.toBe(meshes(b));
    }
  });

  test('every species has its own skin texture, body color and glow color', () => {
    const shapeOf = (e: (typeof ENEMIES)[number]) =>
      ({ ...BEAST_SHAPES[e.id], ...INSECT_SHAPES[e.id], ...DRAKE_SHAPES[e.id] } as { skin: string });
    expect(new Set(ENEMIES.map((e) => shapeOf(e).skin)).size).toBe(6);
    expect(new Set(ENEMIES.map((e) => e.color)).size).toBe(6);
    expect(new Set(ENEMIES.map((e) => e.glow)).size).toBe(6);
  });

  test('siblings differ in stats, weaknesses, moves and thresholds — and each has a signature move', () => {
    for (const f of FAMILY_ORDER) {
      const [a, b] = ENEMIES.filter((e) => e.family === f);
      expect(a.color).not.toBe(b.color);
      expect(a.maxHp).not.toBe(b.maxHp);
      expect(a.elemMult).not.toEqual(b.elemMult);
      expect(a.thresholds).not.toEqual(b.thresholds);
      const setA = new Set(a.attacks.map((x) => x.id));
      const setB = new Set(b.attacks.map((x) => x.id));
      expect([...setA].some((id) => !setB.has(id)), f).toBe(true);
      expect([...setB].some((id) => !setA.has(id)), f).toBe(true);
    }
  });
});

describe('weakness matrix', () => {
  test('each element is the weakness of exactly two species and the resistance of exactly two', () => {
    for (const el of ELS) {
      const weak = ENEMIES.filter((e) => e.elemMult[el] > 1);
      const resist = ENEMIES.filter((e) => e.elemMult[el] < 1);
      expect(weak, el).toHaveLength(2);
      expect(resist, el).toHaveLength(2);
      for (const e of weak) expect(e.elemMult[el], `${e.id} ${el}`).toBeGreaterThan(1.3);
      for (const e of resist) expect(e.elemMult[el], `${e.id} ${el}`).toBeLessThan(0.8);
      expect(weak.filter((e) => resist.includes(e)), el).toEqual([]);
    }
  });

  test('elements have a designed role: water breaks the heavyweights, thunder hunts chitin, fire is mixed', () => {
    const isHeavy = (id: string) => (ENEMIES.find((e) => e.id === id)!.maxHp >= 1700);
    const weakIds = (el: ElementType) => ENEMIES.filter((e) => e.elemMult[el] > 1).map((e) => e.id);
    expect(weakIds('water').every(isHeavy)).toBe(true); // stonehide + cinderdrake
    expect(weakIds('thunder').every((id) => !isHeavy(id))).toBe(true); // venomtail + sawclaw
    expect(weakIds('fire').some(isHeavy)).toBe(true); // stormdrake ...
    expect(weakIds('fire').some((id) => !isHeavy(id))).toBe(true); // ... and fangmaw
  });

  test('each ailment is the designed counter of exactly two species, and it is their clearly lowest threshold', () => {
    for (const a of AILS) {
      const designed = ENEMIES.filter((e) => {
        const lowest = AILS.reduce((m, x) => (e.thresholds[x] < e.thresholds[m] ? x : m), AILS[0]);
        return lowest === a;
      });
      expect(designed, a).toHaveLength(2);
    }
    // a designed counter is strictly the lowest threshold of its species
    for (const e of ENEMIES) {
      const vals = AILS.map((x) => e.thresholds[x]).sort((x, y) => x - y);
      expect(vals[0], e.id).toBeLessThan(vals[1]);
    }
  });
});

describe('drops', () => {
  test('every species owns a full five-material line, one per rarity, owned by no other species', () => {
    const ids = ENEMIES.map((e) => e.id);
    const own = new Map<string, Set<string>>();
    for (const id of ids) {
      const line = PART_ORDER.filter((p) => PARTS[p].source === id);
      expect(line, id).toHaveLength(5);
      expect(line.map((p) => PARTS[p].rarity).sort()).toEqual(RARITIES.map((r) => r.id).sort());
      own.set(id, new Set(line));
    }
    for (let i = 0; i < ids.length; i++) {
      for (let j = i + 1; j < ids.length; j++) {
        expect([...own.get(ids[i])!].filter((p) => own.get(ids[j])!.has(p))).toEqual([]);
      }
    }
  });

  test('drop pools: own materials weigh 3, shared weigh 1, nothing else appears', () => {
    for (const e of ENEMIES) {
      for (const r of RARITIES) {
        const pool = dropPool(e.id, r.id);
        expect(pool.length, `${e.id} ${r.id}`).toBeGreaterThan(0);
        for (const { part, weight } of pool) {
          expect([1, 3], `${e.id} ${part}`).toContain(weight);
          expect([e.id, 'shared'], `${e.id} ${part}`).toContain(PARTS[part].source);
        }
        // every rarity is reachable: the pool covers own line + shared for that rarity
        expect(pool.some((x) => PARTS[x.part].source === e.id)).toBe(true);
      }
    }
  });
});

describe('attack kits and threat bands', () => {
  test('every species attacks from close range AND has an answer to keep-away', () => {
    for (const e of ENEMIES) {
      expect(e.attacks.length, e.id).toBeGreaterThanOrEqual(3);
      const selectable = e.attacks.filter((a) => attack(a.id).selectable !== false);
      expect(selectable.length, e.id).toBeGreaterThanOrEqual(2);
      expect(e.attacks.some((a) => attack(a.id).maxRange * e.rangeMult > 5), `${e.id} no long-range answer`).toBe(true);
      expect(e.attacks.some((a) => attack(a.id).selectable !== false && attack(a.id).minRange <= 1), `${e.id} no point-blank move`).toBe(true);
      for (const a of e.attacks) {
        const d = attack(a.id);
        expect(d, `${e.id} ${a.id}`).toBeDefined();
        expect(a.weight, `${e.id} ${a.id}`).toBeGreaterThan(0);
        if (d.chain) expect(attack(d.chain.to), `${e.id} chain ${d.chain.to}`).toBeDefined();
      }
    }
  });

  const pressure = (id: string) => {
    const e = ENEMIES.find((x) => x.id === id)!;
    const sel = e.attacks.map((a) => ({ a, d: attack(a.id) })).filter((x) => x.d.selectable !== false);
    const W = sel.reduce((t, x) => t + x.a.weight, 0);
    const cycle = (d: AttackConfig) => d.windup + d.active + d.recovery + (e.ai.observeMin + e.ai.observeMax) / 2 + e.ai.pause;
    return sel.reduce((t, x) => t + (x.a.weight / W) * (x.d.damage * e.damageMult) / cycle(x.d), 0);
  };

  test('every species pressures a stationary player at a comparable rate (within 25%)', () => {
    const vals = ENEMIES.map((e) => pressure(e.id));
    for (const v of vals) expect(v).toBeGreaterThan(30);
    for (const v of vals) expect(v).toBeLessThan(45);
    expect(Math.max(...vals) / Math.min(...vals)).toBeLessThan(1.25);
  });

  test('each family pairs a sprinter with an anchor; the roster splits three light / three heavy', () => {
    for (const f of FAMILY_ORDER) {
      const [a, b] = ENEMIES.filter((e) => e.family === f);
      const fast = Math.max(a.ai.moveSpeed, b.ai.moveSpeed);
      const slow = Math.min(a.ai.moveSpeed, b.ai.moveSpeed);
      expect(fast / slow, f).toBeGreaterThan(1.2);
      expect(a.maxHp, f).not.toBe(b.maxHp);
    }
    expect(ENEMIES.filter((e) => e.maxHp <= 1500)).toHaveLength(3);
    expect(ENEMIES.filter((e) => e.maxHp >= 1700)).toHaveLength(3);
  });

  test('burst scales with readability: no species hits harder than 270, and the heaviest hits belong to the slowest windups', () => {
    const byBurst: { id: string; burst: number; windup: number }[] = [];
    for (const e of ENEMIES) {
      for (const a of e.attacks) {
        const d = attack(a.id);
        expect(d.damage * e.damageMult, `${e.id} ${a.id}`).toBeLessThanOrEqual(270);
        byBurst.push({ id: a.id, burst: d.damage * e.damageMult, windup: d.windup });
      }
    }
    const top = [...byBurst].sort((a, b) => b.burst - a.burst)[0];
    expect(top.windup).toBeGreaterThanOrEqual(2.0);
    const topHeavy = byBurst.filter((x) => x.burst >= 24).map((x) => x.id).sort();
    expect(topHeavy).toContain('maul');
    expect(topHeavy).toContain('slam');
  });
});
