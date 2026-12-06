# Arena Combat Prototype

Third-person arena combat (Next.js + TypeScript + Three.js). Static export, deployable to GitHub Pages.

## Controls
| Input | Action |
|---|---|
| LMB / tap | Attack |
| W A S D / swipe | Roll in that direction (relative to the camera; swipe works at any angle) |
| R | Restart the fight |
| ESC | Retreat to the hub |
| ` or F3 / DEV button | Dev panel |
| ☰ button | Retreat to the hub (touch has no Esc) |

## Systems
- **Perfect dodge**: slow motion (0.2x for ~0.85s, then ramps back) + 2s counter window (1.4x damage, 2.1x ailment buildup).
- **Ailments**: poison (DoT), paralysis (lock), stagger (vulnerable). Buildup values live on weapons, thresholds on enemies. Only active poison/paralysis are shown in the HUD.
- **Weapons**: plain raw damage plus ONE of: an element (Fire / Water / Thunder, scaled by each enemy's weakness) or a status (poison / paralysis / stagger buildup per hit). No other stats, no skills.
- **Armor and trinkets**: skills only, 1-3 per piece. Points add up across all equipped gear, capped at level 5 per skill:
  Attack Up, Elemental Attack, Poison Attack, Paralysis Attack, Stagger Attack (buildup %), Toxic Blow (poison damage), Evade Extender (dodge i-frames), Health Boost, Defense Up, Counter Boost (counter damage).
  Add new skills in `SKILLS` in `src/game/data.ts`; each is just a name, a max level and a numeric effect.
- **Ailments**: poison (DoT), paralysis (lock), stagger (vulnerable). Thresholds live on enemies. Only active poison/paralysis are shown in the HUD.
- **Hub**: Choose Fight, Forge Gear (8 slots), Equipment, Inventory. Progress is saved in localStorage.

All data (enemies, parts, gear, skills) is in `src/game/data.ts`; combat tuning in `src/game/config.ts`.

## Dev panel
Open with the floating **DEV** button (touch friendly) or `` ` `` / F3. Works in the hub and in fights. Tapping the active tab collapses it.
- **Cheats**: god mode, one-hit kills, counter always ready, heal / hurt / die, perfect dodge, freeze enemy AI, kill / heal enemy, force poison / paralysis / stagger, force any enemy attack, switch enemy, weapon class override, time scale, unlock all gear, +10 / +99 materials, reset save.
- **Anim**: trigger real dodges (4 directions) and swings, dodge style (auto / roll / slide), flinch / impact / pulse, a **clip viewer** (every authored animation with play, loop, speed and a scrubber) and live animation tuning.
- **Tune**: combat and camera sliders (mutate `CONFIG` live).
- **Info**: live enemy / player state and the hitbox wireframe toggle.

## Player animation
Procedural and capsule-only (`src/game/player-anim.ts`, tuned in `CONFIG.anim`). A capsule is symmetric around its axis, so yaw is invisible; motion is told with lean, squash and stretch, tumble, whirl, hop height, tremble, emissive flash and a spring layer for flinch / recoil.
- **Dodge**: forward and sideways = tumbling **roll** (crouch, fold into a ball, whole-turn tumble, pop up with overshoot); backward = **slide** (feet lead, torso lags, low skid). `CONFIG.anim.dodgeStyle` forces either.
- **Sword**: coil right, sweep across, snap back. **Daggers**: low stance, alternating slashes, thrust, whirling finisher. **Great Sword**: rear up, drive into the ground, tremor; charging trembles and heats up; charged and max-charge releases get bigger poses, max charge whirls.
- Also: dash-in lean, idle breathing, hurt flinch (away from the attacker), counter-ready crouch with cyan glow, death topple, victory hops, dust puffs.
- `tests/player-anim.test.ts` checks every clip against real capsule geometry (never below the floor, no hovering, no pops between phases, roll direction, whole-turn tumbles).

## Design system
"Ember & Slate", defined once in `src/game/theme.ts` and exposed as `--ac-*` CSS variables plus base classes (`.ac-btn`, `.ac-chip`, `.ac-card`, `.ac-label`, `.ac-bar`, `.ac-icon-btn`). HUD, hub and dev panel use only these.
- Dark slate surfaces and one hot accent. Ember = primary action / danger, cyan = perfect dodge / counter, amber = warning / charge, green = success / poison. Element and rarity colors come from `data.ts`.
- Quiet by default: small uppercase muted labels, bright tabular numbers, details behind a tap.
- Thumb first: 44px touch targets, bottom tab bar and bottom sheets on phones, safe-area insets everywhere.
- 4px spacing grid, three radii, one label style.

## Run locally
Requires **Node.js >= 22.13** (Node 24 recommended). `npm test` runs jsdom + vitest, which need a modern Node — older versions (Node 20, or 22.x below 22.13) crash when starting the test workers.

```bash
npm install
npm run dev          # http://localhost:3000
npm run typecheck
npm test             # vitest: rules, headless full-game runs, input/touch, fuzz
npm run build        # static site in ./out
npm start            # serve ./out locally
```

## Deploy to GitHub Pages
1. Push this folder to a GitHub repo (branch `main`).
2. Repo **Settings → Pages → Source: GitHub Actions**.
3. Push. `.github/workflows/pages.yml` builds and publishes to `https://<user>.github.io/<repo>/`.

The workflow sets `NEXT_PUBLIC_BASE_PATH=/<repo>` automatically. For a user site (`<user>.github.io` repo) or a custom domain, remove that env line in the workflow.
To test a Pages-style build locally: `NEXT_PUBLIC_BASE_PATH=/arena-combat npm run build`, then serve `out/` from a folder named `arena-combat`.
