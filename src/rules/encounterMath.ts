export const CR_XP_TABLE: Record<string, number> = {
  '0': 10,
  '1/8': 25,
  '1/4': 50,
  '1/2': 100,
  '1': 200,
  '2': 450,
  '3': 700,
  '4': 1100,
  '5': 1800,
  '6': 2300,
  '7': 2900,
  '8': 3900,
  '9': 5000,
  '10': 5900,
  '11': 7200,
  '12': 8400,
  '13': 10000,
  '14': 11500,
  '15': 13000,
  '16': 15000,
  '17': 18000,
  '18': 20000,
  '19': 22000,
  '20': 25000,
  '21': 33000,
  '22': 41000,
  '23': 50000,
  '24': 62000,
  '25': 75000,
  '26': 90000,
  '27': 105000,
  '28': 120000,
  '29': 135000,
  '30': 155000,
};

export function crToXp(cr: string): number {
  const key = String(cr || '0').trim();
  return CR_XP_TABLE[key] ?? 0;
}

// Per-character XP thresholds (2014 DMG)
const THRESHOLDS_2014: Record<number, [number, number, number, number]> = {
  1: [25, 50, 75, 100],
  2: [50, 100, 150, 200],
  3: [75, 150, 225, 400],
  4: [125, 250, 375, 500],
  5: [250, 500, 750, 1100],
  6: [300, 600, 900, 1400],
  7: [350, 750, 1100, 1700],
  8: [450, 900, 1400, 2100],
  9: [550, 1100, 1600, 2400],
  10: [600, 1200, 1900, 2800],
  11: [800, 1600, 2400, 3600],
  12: [1000, 2000, 3000, 4500],
  13: [1100, 2200, 3400, 5100],
  14: [1250, 2500, 3800, 5700],
  15: [1400, 2800, 4300, 6400],
  16: [1600, 3200, 4800, 7200],
  17: [2000, 3900, 5900, 8800],
  18: [2100, 4200, 6300, 9500],
  19: [2400, 4900, 7300, 10900],
  20: [2800, 5700, 8500, 12700],
};

// Per-character XP budget (2024 DMG: Low / Moderate / High)
const BUDGETS_2024: Record<number, [number, number, number]> = {
  1: [50, 75, 100],
  2: [100, 150, 200],
  3: [150, 225, 400],
  4: [250, 375, 500],
  5: [500, 750, 1100],
  6: [600, 1000, 1400],
  7: [750, 1300, 1700],
  8: [1000, 1700, 2100],
  9: [1300, 2000, 2600],
  10: [1600, 2300, 3100],
  11: [1900, 2900, 4100],
  12: [2200, 3700, 4700],
  13: [2600, 4200, 5400],
  14: [2900, 4900, 6200],
  15: [3300, 5400, 7800],
  16: [3800, 6100, 9800],
  17: [4500, 7200, 11700],
  18: [5000, 8700, 14200],
  19: [5500, 10700, 17200],
  20: [6400, 13200, 22000],
};

const MULTIPLIER_STEPS = [1, 1.5, 2, 2.5, 3, 4];

function getMonsterCountMultiplierIndex(count: number): number {
  if (count <= 1) return 0;
  if (count === 2) return 1;
  if (count <= 6) return 2;
  if (count <= 10) return 3;
  if (count <= 14) return 4;
  return 5;
}

export function evaluateEncounterDifficulty2014(
  partyLevels: number[],
  monsterCrs: string[]
): {
  rawXp: number;
  adjustedXp: number;
  multiplier: number;
  difficulty: 'Trivial' | 'Easy' | 'Medium' | 'Hard' | 'Deadly';
  thresholds: { easy: number; medium: number; hard: number; deadly: number };
} {
  let easy = 0;
  let medium = 0;
  let hard = 0;
  let deadly = 0;
  for (const lv of partyLevels) {
    const clamped = Math.max(1, Math.min(20, Math.round(lv)));
    const [e, m, h, d] = THRESHOLDS_2014[clamped];
    easy += e;
    medium += m;
    hard += h;
    deadly += d;
  }

  const rawXp = monsterCrs.reduce((sum, cr) => sum + crToXp(cr), 0);
  let multIdx = getMonsterCountMultiplierIndex(monsterCrs.length);
  if (partyLevels.length < 3) multIdx = Math.min(MULTIPLIER_STEPS.length - 1, multIdx + 1);
  else if (partyLevels.length >= 6) multIdx = Math.max(0, multIdx - 1);
  const multiplier = monsterCrs.length === 0 ? 1 : MULTIPLIER_STEPS[multIdx];
  const adjustedXp = Math.round(rawXp * multiplier);

  let difficulty: 'Trivial' | 'Easy' | 'Medium' | 'Hard' | 'Deadly' = 'Trivial';
  if (adjustedXp >= deadly && deadly > 0) difficulty = 'Deadly';
  else if (adjustedXp >= hard && hard > 0) difficulty = 'Hard';
  else if (adjustedXp >= medium && medium > 0) difficulty = 'Medium';
  else if (adjustedXp >= easy && easy > 0) difficulty = 'Easy';

  return {
    rawXp,
    adjustedXp,
    multiplier,
    difficulty,
    thresholds: { easy, medium, hard, deadly },
  };
}

export function evaluateEncounterDifficulty2024(
  partyLevels: number[],
  monsterCrs: string[]
): {
  totalXp: number;
  difficulty: 'Trivial' | 'Low' | 'Moderate' | 'High';
  budgets: { low: number; moderate: number; high: number };
} {
  let low = 0;
  let moderate = 0;
  let high = 0;
  for (const lv of partyLevels) {
    const clamped = Math.max(1, Math.min(20, Math.round(lv)));
    const [l, m, h] = BUDGETS_2024[clamped];
    low += l;
    moderate += m;
    high += h;
  }

  const totalXp = monsterCrs.reduce((sum, cr) => sum + crToXp(cr), 0);
  let difficulty: 'Trivial' | 'Low' | 'Moderate' | 'High' = 'Trivial';
  if (totalXp >= high && high > 0) difficulty = 'High';
  else if (totalXp >= moderate && moderate > 0) difficulty = 'Moderate';
  else if (totalXp >= low && low > 0) difficulty = 'Low';

  return {
    totalXp,
    difficulty,
    budgets: { low, moderate, high },
  };
}
