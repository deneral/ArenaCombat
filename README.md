# Arena Combat Prototype

Third-person arena combat (Next.js + TypeScript + Three.js). Static export, deployable to GitHub Pages.

## Controls
| Input | Action |
|---|---|
| LMB / tap | Attack |
| W A S D / swipe | Roll in that direction (relative to the camera; swipe works at any angle) |
| R | Restart the fight |
| ESC | Retreat to the hub |
| ` or F3 | Debug panel |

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
