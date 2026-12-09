# Arena Combat Prototype

Third-person arena combat (Next.js + TypeScript + Three.js). Static export, deployable to GitHub Pages.

## Controls
| Input | Action |
|---|---|
| LMB / tap | Attack (tap) · hold to charge the great sword, draw the longbow, or raise the sword & shield's guard |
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
- **Sword**: coil right, sweep across, snap back. **Daggers**: low stance, alternating slashes, thrust, whirling finisher. **Great Sword**: rear up, drive into the ground, tremor; charging trembles and heats up; charged and max-charge releases get bigger poses, max charge whirls. **Sword & Shield**: the buckler lives on the off hand — planted square in front while guarding, cyan pulse through the perfect-block window, gold while the Riposte is ready. **Spear**: coil back, drive the point home; the Counter-Thrust adds a leap and a full extension. **Chain Whip**: the lash coils overhead then cracks forward; the Snaring Lash whirls a full turn around the body. **Longbow**: raised square and drawn with a growing tremble, the release snaps back with recoil.
- Also: dash-in lean, idle breathing, hurt flinch (away from the attacker), counter-ready crouch with cyan glow, death topple, victory hops, dust puffs.
- `tests/player-anim.test.ts` checks every clip against real capsule geometry (never below the floor, no hovering, no pops between phases, roll direction, whole-turn tumbles).

## Design system
"Iron & Ember", defined once in `src/game/theme.ts` and exposed as `--ac-*` CSS variables plus base classes (`.ac-btn`, `.ac-chip`, `.ac-card`, `.ac-label`, `.ac-bar`, `.ac-icon-btn`). HUD, hub and dev panel use only these.
- Dark forge surfaces (soot, leather), aged brass frames and titles, parchment text, one hot accent. Ember = primary action / danger, cyan = perfect dodge / counter, amber = warning / charge, green = success / poison. Element and rarity colors come from `data.ts`.
- Quiet by default: small uppercase muted labels, bright tabular numbers, details behind a tap.
- Thumb first: 44px touch targets, bottom tab bar and bottom sheets on phones, safe-area insets everywhere.
- 4px spacing grid, three radii, one label style.

## Art and assets
- **Icons**: real PNG glyphs from game-icons.net (CC BY 3.0, credited in the hub and `CREDITS.md`) in `public/img/icons`. They are painted through CSS masks (`ico()` in `src/game/icons.ts`), so one cream glyph takes any rarity / element color. To swap one for your own art, replace the PNG (cream glyph on transparent) with the same file name. `tools/build-assets.mjs` regenerates them: `npm i --no-save sharp @iconify-json/game-icons && node tools/build-assets.mjs`.
- **Textures**: generated by `python3 tools/build-textures.py` (stone wall, leather panel).
- **Fonts**: Cinzel (headings) and Crimson Text (hub body) are bundled through `@fontsource`, so nothing loads from a CDN.
- **GitHub Pages**: every asset URL goes through `BASE_PATH` (`NEXT_PUBLIC_BASE_PATH`), so the site works at `https://user.github.io/repo/`.

## Combat systems
- **Collision**: each monster has a body made of circles (`EnemyDef.body`) that matches its model (a wolf's head, a drake's tail, a mantis's outstretched scythes). Melee reach, the player's dash-in and lunge, and push-out all use the nearest SURFACE (`Enemy.bodyGap`), so the capsule can never end up inside a monster. The dev hitbox view draws the circles in cyan.
- **Walking**: the gait phase advances with distance travelled (`stride` / `fullSpeed` per monster), so feet never skate. Circling monsters turn into their direction of travel (up to ~45 degrees off the player); attacks re-aim from there.
- **Windups** follow a colossus rhythm (wolf ~0.85-1.3s, mantis ~0.62-1.9s, scorpion ~1.05-2.1s, drakes ~1.3-1.8s, bear ~1.9-2.7s). The glow, ground telegraph, creature pose and the HUD windup bar all run on the same timer.
- **Dodge cancel** (`WeaponClass.dodgeCancel`): daggers and the longbow cancel their recovery freely, the whip after 70%, the spear after 65%, the sword & shield the last 60% of its recovery, the great sword only the last 40%. Never during active frames. A cancelled finished swing still counts for the combo; a cancelled wind-up does not. The combo timer freezes while you dodge.

## Weapon mechanics and HUD
| Weapon | Mechanic | HUD widget |
| --- | --- | --- |
| Sword & Shield | **Riposte**: hold to guard (incoming hits cost 25% chip damage). Raise the shield within 0.3s of a blow landing for a PERFECT BLOCK — no damage, the monster stumbles, and the next slash is a Riposte (+50% damage and buildup, 2s window). Dodging drops the guard. | shield that fills cyan through the perfect-block window, gold while the Riposte is ready |
| Daggers | **Evasion Chain**: 4 very fast hits. Dodging mid-chain never resets it and adds a stack (+15% damage and buildup per stack, max 3) until the chain ends. | 4 hit pips, 3 dodge stacks, window bar |
| Great Sword | **Tempering**: hold to charge (two levels). Release within 0.3s of MAX CHARGE for +25%. Hold longer and it is wasted. | charge bar with level ticks and a shrinking sweet spot |
| Spear | **Counter-Thrust**: while the counter window is open (after a perfect dodge), the next thrust leaps in and doubles the counter damage (instead of the usual +40%). | spear point that lights cyan while the window is open |
| Chain Whip | **Snare**: every third lash in a row that lands trips the monster — heavy stagger buildup and tangled legs (it cannot circle or reposition for 0.9s). A miss or a hit taken resets the count. | 2 lashes count up to a pulsing gold snare tip |
| Longbow | **Deadeye**: no ammo; tap for a quick shot, hold to draw (DRAWN / FULL DRAW). Arrows fly straight at where the monster stood — lead your shots. Drawn hits from 7m+ are LONGSHOTS (+20%); arrows shoved home under 2.2m lose 30%. | draw bar with level ticks + the cyan Longshot range pip |

**Balance**: every class main rotation deals the same damage per second (`TARGET_DPS_MULT`, checked in `tests/balance.test.ts`: the sword slash loop, the full dagger chain, the great sword's charged swing, the spear thrust loop, the whip crack loop and the longbow's drawn shot), and ailment buildup uses the same multipliers. Weapon stats are tiered, not per class: plain 10 damage; status weapons 9 damage + poison 30 / paralysis 28 / stagger 40; element weapons 10 + 14 (18 for epic materials); legendaries 12 + 22 or poison 60. Classes differ by mechanics and rhythm only.

## Upgrades (Lv 0 to 20)
Every weapon, armor piece and trinket is upgraded in the Gear tab (tap a slot). Each level is paid only with materials from that piece's own monster pool (`gearSource`): commons for Lv 1-5, uncommons to 10, rares to 16, epics from 15, one legendary at Lv 20. Starter and mixed gear use the shared pool.
- **Weapons**: +5% base damage and +5% element / ailment buildup per level (x2 at Lv 20), identical for every class.
- **Armor and trinkets**: Lv 5 +1 to the main skill, Lv 10 a NEW skill, Lv 15 +1 to the second skill, Lv 20 another NEW skill and +1 main. Skills still cap at 5 across all gear.
The dev panel has "Max gear Lv 20".

## Weapons
`src/game/weapons.ts` builds every weapon from three.js primitives: blade weapons (sword, twin daggers, great sword) from one `BladeSpec`, plus a round buckler on the sword's off hand, a long spear, a chain whip and a longbow. The capsule stays bare; the weapons float at its hands and follow lean, tumble and squash without being distorted (`placeWeapon`). Blades, spear heads, whip barbs and bow limbs take the tint of the weapon's element or ailment. Hand poses live next to the body poses in `player-anim.ts` (a spit through the ball while rolling, whirling daggers, great sword rear-up and slam, the shield planted while guarding, the spear's lunge, the whip crack), and the dev panel's clip viewer previews them with whichever weapon you have equipped. Longbow arrows (`buildArrow`) fly as projectiles from where you stand — aim locks at release, exactly like the monsters' own attacks.

## Monsters
`src/game/creatures.ts` builds the three monster **families**, each a bone structure + animation set shared by exactly two **species** (`tests/bestiary.test.ts` locks the structure):

| Family | Bone structure | Shared clips | Species | Drops line |
| --- | --- | --- | --- |
| **Beasts** | low quadruped: spine, 4 two-jointed legs, neck, head + jaw, tail | gallop, circle-strafe, lunge bite, pouncing leap, claw rend, rear-up slam, charge rush | **Fangmaw** (Dire Wolf — fast skirmisher, snap / pounce / rend) · **Stonehide** (Granite Bear — heavy tank, maul / slam / charge) | pelt/fang/claw/mane/moonfang · rubble/granite/core/magma/runestone |
| **Insects** | segmented arthropod: head + thorax + abdomen, 8 legs, fore-limb pair, rear tail chain, jaw | skitter, circle-strafe, fore-limb strike, leaping pounce, tail lunge, burrow ambush, whirling spin | **Venomtail** (Giant Scorpion — kiter, pinch / stinger / burrow) · **Sawclaw** (Razor Mantis — fastest, shear / pounce / whirl) | chitin/venom/stinger/obsidian/deathstalker · serrated/razor/wing-case/antenna/scythe |
| **Drakes** | bipedal wyvern: pelvis, 2 digitigrade legs, 3-part neck, horned head, wing pair (arm + fingers + membrane), tail chain | stalk, circle-strafe, leaping bite, tail sweep, rearing spit, wing flare | **Cinderdrake** (Ember Drake — furnace chest, pounce / sweep / ember spit) · **Stormdrake** (Thunder Drake — spiny sprinter, pounce / sweep / arc bolt) | ash/ember/flame/molten/eternal · storm/arc/fulgur/thunder/tempest |

A species is the same family rig plus a **shape overlay** (bear head + granite plates, mantis scythes + wing cases + antennae, drake crest fins or lightning spines), its own **colors**, and its own procedural **skin texture** (64x64 DataTexture: fur, cracked stone, chitin bands, mantid sheen, scale scallops, storm streaks).

**Balance**: every element is the weakness of exactly two species and the resistance of exactly two (water breaks the heavyweights — bear + ember drake; thunder hunts chitin — scorpion + mantis; fire is mixed — wolf + thunder drake). Each ailment is the *designed counter* of exactly two species (their clearly lowest threshold): poison — Stonehide + Cinderdrake, paralysis — Venomtail + Sawclaw, stagger — Fangmaw + Stormdrake. Every species pressures a stationary player within 25% of the same rate (`pressure` in `tests/bestiary.test.ts`), each family pairs a sprinter with an anchor, and windups follow a colossus rhythm (bear 1.9–2.7s, scorpion 1.05–2.1s, drakes 1.3–1.8s, mantis 0.62–1.9s, wolf 0.85–1.3s).

Drops feed the forge: every species owns a five-material line (one per rarity), plus a shared pool; three new armor sets (Sawclaw, Cinderdrake, Stormdrake) and six new weapons were added to spend them. The golem was retired; the Stonehide bear inherited its material line.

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
