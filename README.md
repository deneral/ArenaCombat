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
- **Elements**: Fire / Water / Thunder weapons add element damage, scaled by each enemy's weakness (see the fight cards in the hub).
- **Skills**: Attack Up (1–5 points, +4% physical damage per point). Points add up across weapon, armor and trinket; Berserker armor, elemental weapons and the Power Charm grant it.
- **Hub**: Choose Fight, Forge Gear (8 slots), Equipment, Inventory. Progress is saved in localStorage.

All data (enemies, parts, gear, skills) is in `src/game/data.ts`; combat tuning in `src/game/config.ts`.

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
