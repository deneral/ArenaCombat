/** Story ladder: six hunts per rank, five ranks, unlocked strictly in order. */
export const HUNT_ORDER = ['fangmaw', 'venomtail', 'stonehide', 'sawclaw', 'cinderdrake', 'stormdrake'];
export const MAX_RANK = 5;
export const STORY_END = HUNT_ORDER.length * MAX_RANK;
export const RANK_HP = [1, 1.5, 2.2, 3, 4];
export const RANK_DMG = [1, 1.3, 1.65, 2, 2.4];
/** Drop weights per rank: common, uncommon, rare, epic, legendary. */
export const RANK_DROPS = [[70, 30, 0, 0, 0], [55, 32, 13, 0, 0], [45, 30, 18, 7, 0], [35, 30, 22, 13, 0], [28, 28, 24, 15, 5]];

const CHAPTERS = [
  ['The Gates Open', 'The old arena is taking challengers again. Earn your place.'],
  ['Blood in the Sand', 'The crowd is back, and the keepers release stronger beasts. Rare materials appear.'],
  ['The Deep Cages', 'Cages sealed for years are opened. Their tenants yield epic materials.'],
  ['The Keepers’ Secret', 'Something has been feeding these monsters. They are not what they were.'],
  ['Apex', 'The oldest of each kind. Only they carry legendary materials.'],
];
const HUNTS = [
  'A starving wolf is your first test.',
  'Something stirs under the sand.',
  'The ground shakes. The bear is awake.',
  'Blades click in the dark.',
  'Smoke pours from the eastern cage.',
  'A storm gathers over the arena.',
];

export const stepOf = (id: string, rank: number) => (rank - 1) * HUNT_ORDER.length + HUNT_ORDER.indexOf(id);
export const isUnlocked = (progress: number, id: string, rank: number) => stepOf(id, rank) <= progress;
/** Highest rank open for a monster, 0 = still locked. */
export const topRank = (progress: number, id: string) => {
  for (let r = MAX_RANK; r > 0; r--) if (isUnlocked(progress, id, r)) return r;
  return 0;
};

export function objective(progress: number) {
  if (progress >= STORY_END) return { chapter: 'Champion', text: 'Every cage is empty. Hunt whatever you like.', target: null };
  const rank = Math.floor(progress / HUNT_ORDER.length) + 1;
  const i = progress % HUNT_ORDER.length;
  const [chapter, intro] = CHAPTERS[rank - 1];
  return { chapter: `Chapter ${rank}: ${chapter}`, text: `${i === 0 ? intro + ' ' : ''}${HUNTS[i]}`, target: { id: HUNT_ORDER[i], rank } };
}
