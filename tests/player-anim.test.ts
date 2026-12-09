/**
 * Player animation tests. They check the authored poses against REAL capsule geometry:
 * nothing may sink into the floor, nothing may pop between phases, rolls must tumble the right way.
 */
import * as THREE from 'three';
import { describe, expect, test } from 'vitest';
import { CONFIG } from '../src/game/config';
import {
  ANIM_CLIPS, IDLE_INPUT, PlayerAnimator, computeTarget, dodgeStyleFor, resolvePose, type AnimClip, type Pose, type Resolved,
} from '../src/game/player-anim';
import { applyResolved } from '../src/game/player';
import { WEAPON_TIP, bladeTip, buildWeaponRig, placeWeapon } from '../src/game/weapons';
import { WEAPON_CLASSES, type WeaponType } from '../src/game/data';

const H = CONFIG.player.capsuleHeight;
const R = CONFIG.player.radius;
const geo = new THREE.CapsuleGeometry(R, H - 2 * R, 8, 16);

/** Lowest world-space y of the animated capsule (group sits at half height). */
function lowestPoint(r: Resolved): number {
  const body = new THREE.Group();
  applyResolved(body, r);
  body.position.y += H / 2;
  body.updateMatrix();
  const v = new THREE.Vector3();
  const pos = geo.getAttribute('position');
  let min = Infinity;
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i).applyMatrix4(body.matrix);
    min = Math.min(min, v.y);
  }
  return min;
}

function topDirection(r: Resolved): THREE.Vector3 {
  const body = new THREE.Group();
  applyResolved(body, r);
  return new THREE.Vector3(0, 1, 0).applyQuaternion(body.quaternion);
}

const STEPS = 240;
const sample = (c: AnimClip, n = STEPS): { pose: Pose; res: Resolved; t: number }[] => {
  const out = [];
  for (let i = 0; i <= n; i++) {
    const t = (i / n) * c.duration;
    const pose = computeTarget(c.at(t), t);
    out.push({ pose, res: resolvePose(pose, t), t });
  }
  return out;
};

describe('every clip', () => {
  for (const clip of ANIM_CLIPS) {
    test(`${clip.id}: finite, never below the floor`, () => {
      for (const { res } of sample(clip)) {
        for (const k of ['oy', 'leanF', 'leanR', 'tumble', 'sx', 'sy', 'sz'] as const) expect(Number.isFinite(res[k])).toBe(true);
        expect(lowestPoint(res)).toBeGreaterThan(-0.035);
      }
    });

    test(`${clip.id}: grounded poses touch the floor, they do not hover`, () => {
      for (const { pose, res } of sample(clip)) {
        if (pose.air > 0.001 || pose.ball > 0) continue;
        expect(lowestPoint(res)).toBeLessThan(0.06);
      }
    });

    test(`${clip.id}: no pops between frames`, () => {
      // sampled at ~240 Hz: continuous motion moves little per sample, a discontinuity shows as a spike
      const pts = sample(clip, Math.max(40, Math.round(clip.duration * 240)));
      for (let i = 1; i < pts.length; i++) {
        const a = pts[i - 1].pose;
        const b = pts[i].pose;
        expect(Math.abs(a.leanF - b.leanF)).toBeLessThan(0.16);
        expect(Math.abs(a.leanR - b.leanR)).toBeLessThan(0.16);
        expect(Math.abs(a.sy - b.sy)).toBeLessThan(0.1);
        expect(Math.abs(a.air - b.air)).toBeLessThan(0.1);
        expect(Math.abs(a.whirlAmp - b.whirlAmp)).toBeLessThan(0.16);
      }
    });
  }
});

describe('rolls', () => {
  test('tumble ends on whole turns so the body lands upright', () => {
    for (const id of ['roll_fwd', 'roll_back', 'roll_left', 'roll_right', 'roll_diag']) {
      const clip = ANIM_CLIPS.find((c) => c.id === id)!;
      const end = computeTarget(clip.at(clip.duration), clip.duration);
      expect(end.tumble % (Math.PI * 2)).toBeCloseTo(0, 5);
      expect(end.tumble).toBeGreaterThan(Math.PI * 1.99);
    }
  });

  test('tumble only ever increases (no jitter back and forth)', () => {
    const clip = ANIM_CLIPS.find((c) => c.id === 'roll_fwd')!;
    let prev = -1;
    for (const { pose } of sample(clip)) {
      expect(pose.tumble).toBeGreaterThanOrEqual(prev - 1e-9);
      prev = pose.tumble;
    }
  });

  test('the top of the capsule leads into the travel direction', () => {
    // quarter way through the tumble the top must point where we are going (local: +Z forward, right = -X)
    const dirs: [string, number, number][] = [['roll_fwd', 0, 1], ['roll_back', 0, -1], ['roll_right', -1, 0], ['roll_left', 1, 0]];
    for (const [id, x, z] of dirs) {
      const clip = ANIM_CLIPS.find((c) => c.id === id)!;
      const D = CONFIG.player.dodge;
      const t = D.startup + D.active * 0.5; // easeInOut: half the active window = half the spins
      const pose = computeTarget(clip.at(t), t);
      const quarter = { ...pose, tumble: Math.PI / 2, leanF: 0, leanR: 0 };
      const top = topDirection(resolvePose(quarter, 0));
      expect(top.x).toBeCloseTo(x, 3);
      expect(top.z).toBeCloseTo(z, 3);
    }
  });

  test('auto style: back = slide, forward and sideways = roll; overrides win', () => {
    expect(dodgeStyleFor(-1)).toBe('slide');
    expect(dodgeStyleFor(1)).toBe('roll');
    expect(dodgeStyleFor(0)).toBe('roll');
    CONFIG.anim.dodgeStyle = 'roll';
    expect(dodgeStyleFor(-1)).toBe('roll');
    CONFIG.anim.dodgeStyle = 'slide';
    expect(dodgeStyleFor(1)).toBe('slide');
    CONFIG.anim.dodgeStyle = 'auto';
  });
});

describe('slides', () => {
  test('the torso lags behind the travel direction', () => {
    // sliding backward: feet lead away from the enemy, torso stays toward it
    const clip = ANIM_CLIPS.find((c) => c.id === 'slide_back')!;
    const D = CONFIG.player.dodge;
    const t = D.startup + D.active * 0.9;
    const pose = computeTarget(clip.at(t), t);
    expect(pose.leanF).toBeGreaterThan(0.5);
    expect(pose.sy).toBeLessThan(0.85);
    expect(pose.tumble).toBe(0);
  });
});

describe('weapons read differently', () => {
  const peak = (id: string, key: 'leanF' | 'leanR' | 'sy' | 'whirlAmp') => {
    const clip = ANIM_CLIPS.find((c) => c.id === id)!;
    const vals = sample(clip).map((s) => s.pose[key]);
    return { max: Math.max(...vals), min: Math.min(...vals) };
  };

  test('great sword rears up high and slams low; sword stays level', () => {
    expect(peak('gs_swing', 'sy').max).toBeGreaterThan(1.12);
    expect(peak('gs_swing', 'sy').min).toBeLessThan(0.86);
    expect(peak('sword_slash', 'sy').min).toBeGreaterThan(0.9);
  });

  test('great sword leans back further than any dagger hit', () => {
    expect(peak('gs_swing', 'leanF').min).toBeLessThan(peak('dagger_1', 'leanF').min - 0.2);
  });

  test('dagger slashes alternate side, finisher whirls', () => {
    const a = peak('dagger_1', 'leanR');
    const b = peak('dagger_2', 'leanR');
    expect(a.max).toBeGreaterThan(0.2);
    expect(a.min).toBeLessThan(-0.2);
    expect(b.max).toBeGreaterThan(0.2);
    // first hit starts on the right, second on the left
    const first = ANIM_CLIPS.find((c) => c.id === 'dagger_1')!;
    const second = ANIM_CLIPS.find((c) => c.id === 'dagger_2')!;
    const startA = computeTarget(first.at(0.04), 0.04).leanR;
    const startB = computeTarget(second.at(0.04), 0.04).leanR;
    expect(Math.sign(startA)).toBe(-Math.sign(startB));
    expect(peak('dagger_4', 'whirlAmp').max).toBeGreaterThan(0.3);
    expect(peak('dagger_1', 'whirlAmp').max).toBe(0);
  });

  test('charge levels escalate: more charge = more tremble and a bigger release', () => {
    const lvl0 = computeTarget(ANIM_CLIPS.find((c) => c.id === 'gs_release_0')!.at(0.2), 0.2);
    const lvl2 = computeTarget(ANIM_CLIPS.find((c) => c.id === 'gs_release_2')!.at(0.2), 0.2);
    expect(peak('gs_release_2', 'whirlAmp').max).toBeGreaterThan(0.3);
    expect(peak('gs_release_0', 'whirlAmp').max).toBe(0);
    expect(lvl2.leanF).not.toBeCloseTo(lvl0.leanF, 2);
    const charge = ANIM_CLIPS.find((c) => c.id === 'gs_charge')!;
    expect(computeTarget(charge.at(1.3), 1.3).shake).toBeGreaterThan(computeTarget(charge.at(0.05), 0.05).shake * 2);
  });
});

describe('death', () => {
  test('the body ends lying flat on the ground', () => {
    const t = 1.4;
    const res = resolvePose(computeTarget({ ...IDLE_INPUT, dead: true, deadT: t }, t), t);
    const top = topDirection(res);
    expect(Math.abs(top.y)).toBeLessThan(0.05); // horizontal
    expect(lowestPoint(res)).toBeGreaterThan(-0.03);
    expect(lowestPoint(res)).toBeLessThan(0.05);
  });
});

describe('animator (smoothing + springs)', () => {
  test('settles back to the idle pose after a flinch', () => {
    const a = new PlayerAnimator();
    for (let i = 0; i < 30; i++) a.update(1 / 60, IDLE_INPUT);
    a.hurt(0.3, -1);
    let peakLean = 0;
    let glowSeen = 0;
    for (let i = 0; i < 20; i++) {
      const r = a.update(1 / 60, IDLE_INPUT);
      peakLean = Math.max(peakLean, Math.abs(r.leanF));
      glowSeen = Math.max(glowSeen, r.glow);
    }
    expect(peakLean).toBeGreaterThan(0.12);
    expect(glowSeen).toBeGreaterThan(0.5);
    for (let i = 0; i < 180; i++) a.update(1 / 60, IDLE_INPUT);
    const calm = a.update(1 / 60, IDLE_INPUT);
    expect(Math.abs(calm.leanF)).toBeLessThan(0.08);
    expect(calm.glow).toBeLessThan(0.05);
  });

  test('smoothing lands on the authored pose (no steady-state error)', () => {
    const a = new PlayerAnimator();
    const clip = ANIM_CLIPS.find((c) => c.id === 'gs_charge')!;
    const input = clip.at(0.3);
    let r!: Resolved;
    for (let i = 0; i < 120; i++) r = a.update(1 / 60, input);
    const target = resolvePose(computeTarget(input, 0), 0);
    expect(r.sy).toBeCloseTo(target.sy, 1);
  });

  test('stays finite with extreme timesteps and intensity', () => {
    const a = new PlayerAnimator();
    CONFIG.anim.intensity = 2;
    for (const dt of [0, 0.0001, 1 / 240, 1 / 60, 0.05]) {
      for (const clip of ANIM_CLIPS) {
        const r = a.update(dt, clip.at(clip.duration * 0.5));
        expect(Number.isFinite(r.oy)).toBe(true);
        expect(Number.isFinite(r.leanF)).toBe(true);
      }
    }
    CONFIG.anim.intensity = 1;
  });
});


describe('weapons', () => {
  const types: WeaponType[] = ['sword', 'dagger', 'greatsword', 'spear', 'whip', 'bow'];

  const peak = (id: string, key: 'leanF' | 'leanR' | 'sy' | 'whirlAmp') => {
    const clip = ANIM_CLIPS.find((c) => c.id === id)!;
    const vals = sample(clip).map((s) => s.pose[key]);
    return { max: Math.max(...vals), min: Math.min(...vals) };
  };

  /** Place the weapon for a clip sample and return the blade tips (world, relative to the ground). */
  function tips(clip: AnimClip, t: number, w: WeaponType): THREE.Vector3[] {
    const input = clip.at(t, w);
    const res = resolvePose(computeTarget(input, t), t);
    const body = new THREE.Group();
    applyResolved(body, res);
    const rig = buildWeaponRig(input.weapon, 0xff7a3c);
    placeWeapon(rig, res, body.quaternion, res.wa, res.wb);
    const out = [bladeTip(rig.main, w)];
    if (rig.off && rig.off.visible) out.push(bladeTip(rig.off, w));
    rig.dispose();
    return out.map((v) => v.clone().setY(v.y + H / 2));
  }

  test('every clip, every weapon: blade tips stay out of the floor and within reach', () => {
    for (const w of types) {
      for (const clip of ANIM_CLIPS) {
        // attack clips only make sense with their own weapon
        const own = clip.at(0, w).attack?.weapon;
        if (own && own !== w) continue;
        for (let i = 0; i <= 60; i++) {
          const t = (i / 60) * clip.duration;
          for (const tip of tips(clip, t, w)) {
            expect(Number.isFinite(tip.x + tip.y + tip.z)).toBe(true);
            
            expect(tip.y).toBeGreaterThan(-0.25); // the great sword may bite the ground when it slams
            expect(Math.hypot(tip.x, tip.z)).toBeLessThan(WEAPON_TIP[w] + 1.4);
          }
        }
      }
    }
  });

  test('weapon channels never pop between frames', () => {
    const keys = ['ax', 'ay', 'az', 'arx', 'arz', 'bx', 'by', 'bz', 'brx', 'brz'] as const;
    for (const w of types) {
      for (const clip of ANIM_CLIPS) {
        const own = clip.at(0, w).attack?.weapon;
        if (own && own !== w) continue;
        const n = Math.max(40, Math.round(clip.duration * 240));
        let prev = computeTarget(clip.at(0, w), 0);
        for (let i = 1; i <= n; i++) {
          const t = (i / n) * clip.duration;
          const cur = computeTarget(clip.at(t, w), t);
          for (const k of keys) {
            const lim = k.endsWith('rx') || k.endsWith('rz') ? 0.6 : 0.3;
            expect(Math.abs(cur[k] - prev[k]), `${clip.id}/${w}/${k}@${t.toFixed(3)}`).toBeLessThan(lim);
          }
          prev = cur;
        }
      }
    }
  });

  test('whirls end on whole turns so nothing snaps back', () => {
    for (const id of ['dagger_4', 'gs_release_2']) {
      const clip = ANIM_CLIPS.find((c) => c.id === id)!;
      const end = computeTarget(clip.at(clip.duration), clip.duration);
      expect(end.aSpin % (Math.PI * 2)).toBeCloseTo(0, 5);
      expect(end.bSpin % (Math.PI * 2)).toBeCloseTo(0, 5);
    }
  });

  test('daggers and the sword & shield show an off hand; the rest are one-handed', () => {
    for (const w of types) {
      const res = resolvePose(computeTarget(ANIM_CLIPS.find((c) => c.id === 'idle')!.at(0, w), 0), 0);
      expect(res.wb.vis > 0.5).toBe(w === 'dagger' || w === 'sword');
    }
  });

  test('great sword reaches over the head when winding up and forward-down on the slam', () => {
    const clip = ANIM_CLIPS.find((c) => c.id === 'gs_swing')!;
    const wind = tips(clip, 0.42, 'greatsword')[0];
    const slam = tips(clip, 0.58, 'greatsword')[0];
    expect(wind.y).toBeGreaterThan(1.8); // raised high
    expect(slam.z).toBeGreaterThan(1.2); // planted out in front
    expect(slam.y).toBeLessThan(0.5);
  });

  test('sword swing sweeps from the right of the body to the left', () => {
    const clip = ANIM_CLIPS.find((c) => c.id === 'sword_slash')!;
    const s = WEAPON_CLASSES.sword.steps[0];
    const start = tips(clip, s.windup, 'sword')[0];
    const finish = tips(clip, s.windup + s.active, 'sword')[0];
    // right = -X in the body frame
    expect(start.x).toBeLessThan(-0.5);
    expect(finish.x).toBeGreaterThan(0.5);
  });

  test('spear thrust drives the point forward, and the Counter-Thrust lunges deeper', () => {
    const clip = ANIM_CLIPS.find((c) => c.id === 'spear_poke')!;
    const s = WEAPON_CLASSES.spear.steps[0];
    const coil = tips(clip, s.windup, 'spear')[0];
    const hit = tips(clip, s.windup + s.active, 'spear')[0];
    expect(hit.z).toBeGreaterThan(coil.z + 1.4); // the point travels forward
    const skewer = ANIM_CLIPS.find((c) => c.id === 'spear_skewer')!;
    const deep = tips(skewer, s.windup + s.active, 'spear')[0];
    expect(deep.z).toBeGreaterThan(hit.z + 0.3); // the leap reaches further
  });

  test('whip snare whirls; the plain crack does not', () => {
    expect(peak('whip_snare', 'whirlAmp').max).toBeGreaterThan(0.25);
    expect(peak('whip_crack', 'whirlAmp').max).toBe(0);
  });

  test('bow draw shakes more as the draw deepens, and the release snaps forward', () => {
    const charge = ANIM_CLIPS.find((c) => c.id === 'bow_draw')!;
    expect(computeTarget(charge.at(1.1), 1.1).shake).toBeGreaterThan(computeTarget(charge.at(0.05), 0.05).shake * 2);
    const rel = ANIM_CLIPS.find((c) => c.id === 'bow_release_1')!;
    const aim = tips(rel, 0.05, 'bow')[0];
    const snap = tips(rel, rel.duration, 'bow')[0];
    expect(snap.z).toBeLessThan(aim.z + 0.1); // recoil: the bow settles back
  });

  test('guard stance crouches behind the shield and glows during the perfect-block window', () => {
    const clip = ANIM_CLIPS.find((c) => c.id === 'sword_guard')!;
    const early = computeTarget(clip.at(0.05), 0.05);
    const late = computeTarget(clip.at(1.2), 1.2);
    expect(early.sy).toBeLessThan(0.92); // crouched
    expect(early.glow).toBeGreaterThan(0); // cyan perfect-block pulse
    expect(early.glowHex).toBe(0x36e0d8);
    expect(late.glowHex).toBe(0xffd27a); // gold while the Riposte window is open
    const res = resolvePose(computeTarget(clip.at(0.05), 0.05), 0.05);
    expect(res.wb.vis > 0.5).toBe(true); // the shield stays up
  });

  test('building and disposing rigs does not throw', () => {
    for (const w of types) for (const tint of [null, 0x6be04a]) buildWeaponRig(w, tint).dispose();
  });
});

