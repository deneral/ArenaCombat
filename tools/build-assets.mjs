/**
 * Renders the hub's PNG icons from game-icons.net (CC BY 3.0, see CREDITS.md).
 *   npm i --no-save sharp @iconify-json/game-icons && node tools/build-assets.mjs
 * Output: public/img/icons/<name>.png (160px, parchment colored, transparent). The hub tints them with CSS masks,
 * so swapping any file for your own PNG (white/cream glyph on transparent) just works.
 */
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
const require = createRequire(import.meta.url);
const sharp = require('sharp');
const set = require('@iconify-json/game-icons/icons.json');

// output name -> game-icons name
export const ICONS = {
  // tabs / UI
  'tab-fight': 'crossed-swords', 'tab-forge': 'anvil', 'tab-gear': 'breastplate', 'tab-parts': 'backpack', 'emblem': 'swords-emblem',
  'dev': 'cog', 'stat-hp': 'heart-plus',
  // slots
  'slot-weapon': 'broadsword', 'slot-helm': 'visored-helm', 'slot-shoulders': 'shoulder-armor', 'slot-chest': 'breastplate',
  'slot-legs': 'leg-armor', 'slot-boots': 'boots', 'slot-arms': 'gauntlet', 'slot-trinket': 'tribal-pendant',
  // weapon classes
  'weapon-sword': 'shield-bash', 'weapon-dagger': 'daggers', 'weapon-greatsword': 'two-handed-sword',
  'weapon-spear': 'barbed-spear', 'weapon-whip': 'whip', 'weapon-bow': 'bow-arrow',
  // elements + ailments
  'el-fire': 'fire', 'el-water': 'water-drop', 'el-thunder': 'lightning-helix',
  'st-poison': 'poison-bottle', 'st-paralysis': 'spider-web', 'st-stagger': 'shield-impact',
  // enemies (one icon per species)
  'enemy-fangmaw': 'wolf-head', 'enemy-stonehide': 'bear-head', 'enemy-venomtail': 'scorpion',
  'enemy-sawclaw': 'saw-claw', 'enemy-cinderdrake': 'fire-breath', 'enemy-stormdrake': 'spiked-dragon-head',
  // families (shared bone structure groups in the hub)
  'family-beast': 'paw', 'family-insect': 'insect-jaws', 'family-drake': 'dragon-head',
  // parts
  'part-wolf_pelt': 'animal-hide', 'part-sharp_fang': 'fangs', 'part-alpha_claw': 'claw', 'part-packlord_mane': 'wolf-howl', 'part-moonfang_crystal': 'crystal-shine',
  'part-rubble_chunk': 'rock', 'part-granite_plate': 'stone-block', 'part-core_shard': 'planet-core', 'part-magma_heart': 'bleeding-heart', 'part-ancient_runestone': 'rune-stone',
  'part-chitin_scrap': 'beetle-shell', 'part-venom_sac': 'death-juice', 'part-stinger_tip': 'wasp-sting', 'part-obsidian_carapace': 'spiked-shell', 'part-deathstalker_stinger': 'scorpion-tail',
  'part-iron_scrap': 'iron-cross', 'part-beast_sinew': 'wool', 'part-arcane_dust': 'sparkles', 'part-wyrm_scale': 'dorsal-scales', 'part-elder_essence': 'hourglass',
  // Sawclaw (razor mantis)
  'part-serrated_chitin': 'hand-saw', 'part-razor_limb': 'razor', 'part-wing_case': 'bat-wing',
  'part-storm_antenna': 'electric-whip', 'part-tempest_scythe': 'scythe',
  // Cinderdrake (ember drake)
  'part-ash_scale': 'fish-scales', 'part-ember_fang': 'tooth', 'part-flame_gland': 'flame',
  'part-molten_crown': 'crown', 'part-eternal_ember': 'fire',
  // Stormdrake (thunder drake)
  'part-storm_scale': 'dorsal-scales', 'part-arc_fang': 'hook', 'part-fulgur_spine': 'crystal-shine',
  'part-thunder_gland': 'electric', 'part-tempest_crown': 'crowned-skull',
};

const SIZE = 160;
const FILL = '#f1e6c8';
mkdirSync('public/img/icons', { recursive: true });
for (const [out, name] of Object.entries(ICONS)) {
  const ic = set.icons[name];
  if (!ic) throw new Error(`missing game-icons name: ${name} (for ${out})`);
  const w = ic.width ?? set.width ?? 512;
  const h = ic.height ?? set.height ?? 512;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${SIZE}" height="${SIZE}"><g fill="${FILL}">${ic.body.replaceAll('currentColor', FILL)}</g></svg>`;
  const png = await sharp(Buffer.from(svg)).png({ compressionLevel: 9 }).toBuffer();
  writeFileSync(`public/img/icons/${out}.png`, png);
}
console.log(`wrote ${Object.keys(ICONS).length} icons`);
