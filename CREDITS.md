# Credits

## Icons
The PNG icons in `public/img/icons/` are rendered from **game-icons.net** artwork by Lorc, Delapouite and contributors,
licensed **CC BY 3.0** (<https://creativecommons.org/licenses/by/3.0/>). The credit is also shown at the bottom of every hub tab.
Regenerate or change them with `tools/build-assets.mjs` (maps each in-game id to an icon name).

## Fonts
- **Cinzel**, Natanael Gama, SIL Open Font License 1.1 (bundled via `@fontsource/cinzel`)
- **Crimson Text**, Sebastian Kosch, SIL Open Font License 1.1 (bundled via `@fontsource/crimson-text`)

## Textures
`public/img/tex/*.png` are generated procedurally by `tools/build-textures.py` (no third-party art).

## 3D models
Player weapons are built from three.js primitives in `src/game/weapons.ts`; creatures in `src/game/creatures.ts`.
