# Arena Combat Prototype

Third-person arena combat (Next.js + TypeScript + Three.js). Static export, deployable to GitHub Pages.

## Controls
| Input | Action |
|---|---|
| LMB / tap | Attack (also press-and-hold for great sword charge) |
| LMB hold (great sword) | Charge a big hit — release to unleash. Quick tap = normal swing |
| W A S D / swipe | Roll in that direction (relative to the camera; swipe works at any angle) |
| R | Restart the fight |
| ESC | Retreat to the hub |
| ` or F3 | Debug panel |

## Systems
- **Weapon movesets** (`CONFIG.player.movesets`): every weapon has one of three movesets that changes how it plays:
  - **Sword** — balanced single hits.
  - **Daggers** — very fast 3-hit combos; the third hit is a finisher (higher damage, extra posture). Chain attacks within the combo window to advance the stage.
  - **Great Sword** — slow heavy swings with long reach; hold LMB to charge up to +130% damage, extra reach and double stagger buildup. A gold ring and rising hum show the charge; a full charge pings.
- **Auto step-in**: when you attack an enemy that is out of hit range, the player automatically steps toward it into range (capped per swing, per moveset).
- **Enemy AI (targeted attacks)**: the moment an enemy's red glow fires (windup start), the player's position is CAPTURED. All attacks aim at that spot and never track a moving player:
  - sweep: arc locked toward the captured spot
  - lunge: travels exactly to the captured spot (telegraph shows the travel terminus)
  - slam: the enemy LEAPS onto the captured spot; the AoE lands there (telegraph + pulse dot sit on your old position — dodge sideways)
- **Telegraph readability**: hitboxes are shown with a color-ramping fill (orange -> deep red), a bright edge ring, a contracting warning ring that closes onto the zone as the hit approaches, a terminus crossbar for lunges, and a fast strobe in the final 20% of the windup.
- **Monsters**: three fully distinct procedural rigs — the **Sentinel** (armored halberd construct), the **Berserker** (hunched clawed beast) and the **Colossus** (stone golem with crystal growths). Each has its own silhouette, gait, attack animations and AI cadence (see `EnemyDef.ai`).
- **Perfect dodge**: slow motion (0.2x for ~0.85s, then ramps back) + 2s counter window (1.4x damage, 2.1x ailment buildup).
- **Ailments**: poison (DoT), paralysis (lock), stagger (vulnerable). Buildup values live on weapons, thresholds on enemies. Every weapon also deals posture damage per hit. Only active poison/paralysis are shown in the HUD.
- **Weapons**: plain raw damage plus ONE of: an element (Fire / Water / Thunder, scaled by each enemy's weakness) or a status (poison / paralysis / stagger buildup per hit). No other stats, no skills.
- **Armor and trinkets**: skills only, 1-3 per piece. Points add up across all equipped gear, capped at level 5 per skill:
  Attack Up, Elemental Attack, Poison Attack, Paralysis Attack, Stagger Attack (buildup %), Toxic Blow (poison damage), Evade Extender (dodge i-frames), Health Boost, Defense Up, Counter Boost (counter damage).
  Add new skills in `SKILLS` in `src/game/data.ts`; each is just a name, a max level and a numeric effect.
- **Tappable skills**: every skill chip in the hub (forge rows, equipment list, gear tags) is a button — tap it to open a details panel with the description and the effect at every level.
- **Material rarities & drops**: materials come in five rarities — **common, uncommon, rare, epic, legendary** (weights 50 / 27 / 14 / 7 / 2). On a monster kill:
  1. the monster rolls `dropRolls` drop slots,
  2. each slot rolls a rarity (tougher monsters have higher luck — the Colossus rolls better),
  3. then rolls an item of that rarity from the monster's own materials + the **shared pool** (Bone Fragment, Beast Blood, Monster Gem, Beast Talisman, Ancient Core).
  The last slot is always a monster-specific carve. Add more shared drops by appending to `SHARED_MATS` in `src/game/data.ts`.
- **Hub**: Choose Fight, Forge Gear (8 slots), Equipment, Inventory (grouped by rarity). Progress is saved in localStorage (`arena-combat-profile-v2`).

All data (enemies, materials, gear, skills) is in `src/game/data.ts`; combat tuning in `src/game/config.ts`; monster rigs in `src/game/monsters.ts`.

## Run locally
```bash
npm install
npm run dev          # http://localhost:3000
npm run typecheck
npm test             # needs bun
npm run build        # static site in ./out
```

## Deploy to GitHub Pages
1. Push this folder to a GitHub repo (branch `main`).
2. Repo **Settings → Pages → Source: GitHub Actions**.
3. Push. `.github/workflows/pages.yml` builds and publishes to `https://<user>.github.io/<repo>/`.

The workflow sets `NEXT_PUBLIC_BASE_PATH=/<repo>` automatically. For a user site (`<user>.github.io` repo) or a custom domain, remove that env line in the workflow.
To test a Pages-style build locally: `NEXT_PUBLIC_BASE_PATH=/arena-combat npm run build`, then serve `out/` from a folder named `arena-combat`.
