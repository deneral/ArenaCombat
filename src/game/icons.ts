/**
 * Icon helper. Icons are PNG glyphs in public/img/icons (see tools/build-assets.mjs and CREDITS.md).
 * They are painted through a CSS mask, so the glyph takes the current text color (rarity, element, brass...).
 * The base path matters on GitHub Pages (https://user.github.io/repo/), so every URL goes through here.
 */
export const BASE_PATH = process.env.NEXT_PUBLIC_BASE_PATH ?? '';

export const iconUrl = (name: string): string => `${BASE_PATH}/img/icons/${name}.png`;
export const texUrl = (name: string): string => `${BASE_PATH}/img/tex/${name}.png`;

/** Inline icon markup: <span class="ico" style="--i:url(...)"></span>; size it with font-size, color it with color. */
export function ico(name: string, cls = ''): string {
  return `<span class="ico ${cls}" style="--i:url('${iconUrl(name)}')" aria-hidden="true"></span>`;
}
