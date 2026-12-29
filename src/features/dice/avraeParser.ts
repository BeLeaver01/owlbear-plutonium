import type {
  AbilityKey,
  ActorSheet,
  DiceDieResult,
  DiceGroupResult,
  SkillKey,
  VirtualDiceRoll,
} from '../../types/dnd';
import {
  formatSigned,
  getAbilityCheckModifier,
  getD20Rules,
  getInitiativeModifier,
  getSaveModifier,
  getSkillModifier,
  SKILL_TO_ABILITY,
  type D20Rules,
} from '../../rules/actorMath';

export interface ParsedAvraeCommand {
  commandType: 'roll' | 'check' | 'save' | 'attack' | 'cast' | 'init';
  raw: string;
  targetQuery: string;
  expression: string;
  mode: 'normal' | 'adv' | 'dis' | 'ea';
  bonus?: string;
  dc?: number;
  extraDamage?: string;
  targetName?: string;
  isCrit: boolean;
  repeat: number;
}

function defaultRng(sides: number): number {
  return Math.floor(Math.random() * sides) + 1;
}

/**
 * Parses Avrae-style commands:
 *   !r 4d6kh3
 *   !r 2d6+4[fire] + 1d8[radiant]
 *   !r 1d20+5 adv -dc 15
 *   !c perception adv -b 1d4 -dc 14
 *   !s dex dis -b 2 -dc 17
 *   !a longsword adv -d 2d8[radiant] crit -t Goblin
 *   !i adv
 */
export function parseAvraeCommand(input: string): ParsedAvraeCommand {
  const raw = input.trim();
  const lowered = raw.toLowerCase();

  let commandType: ParsedAvraeCommand['commandType'] = 'roll';
  let rest = raw;

  const cmdMatch = raw.match(/^!?(r|roll|c|check|s|save|a|attack|cast|i|init)\b\s*(.*)$/i);
  if (cmdMatch && raw.startsWith('!')) {
    const cmd = cmdMatch[1].toLowerCase();
    rest = cmdMatch[2] || '';
    if (cmd === 'r' || cmd === 'roll') commandType = 'roll';
    else if (cmd === 'c' || cmd === 'check') commandType = 'check';
    else if (cmd === 's' || cmd === 'save') commandType = 'save';
    else if (cmd === 'a' || cmd === 'attack') commandType = 'attack';
    else if (cmd === 'cast') commandType = 'cast';
    else if (cmd === 'i' || cmd === 'init') commandType = 'init';
  }

  let mode: ParsedAvraeCommand['mode'] = 'normal';
  let bonus: string | undefined;
  let dc: number | undefined;
  let extraDamage: string | undefined;
  let targetName: string | undefined;
  let isCrit = false;
  let repeat = 1;

  // Extract flags (-b, -dc, -d, -t, -rr)
  const extractFlag = (flag: string): string | undefined => {
    const re = new RegExp(`(?:^|\\s)-${flag}\\s+("[^"]+"|'[^']+'|\\S+)`, 'i');
    const m = rest.match(re);
    if (!m) return undefined;
    rest = rest.replace(m[0], ' ').trim();
    return m[1].replace(/^['"]|['"]$/g, '');
  };

  bonus = extractFlag('b');
  const dcStr = extractFlag('dc');
  if (dcStr && !Number.isNaN(Number(dcStr))) dc = Number(dcStr);
  extraDamage = extractFlag('d');
  targetName = extractFlag('t');
  const rrStr = extractFlag('rr');
  if (rrStr && !Number.isNaN(Number(rrStr))) repeat = Math.max(1, Math.min(10, Number(rrStr)));

  // Extract keywords (adv, dis, ea, crit)
  if (/(?:^|\s)ea(?:\s|$)/i.test(rest)) {
    mode = 'ea';
    rest = rest.replace(/(?:^|\s)ea(?:\s|$)/gi, ' ').trim();
  } else if (/(?:^|\s)adv(?:\s|$)/i.test(rest)) {
    mode = 'adv';
    rest = rest.replace(/(?:^|\s)adv(?:\s|$)/gi, ' ').trim();
  } else if (/(?:^|\s)dis(?:\s|$)/i.test(rest)) {
    mode = 'dis';
    rest = rest.replace(/(?:^|\s)dis(?:\s|$)/gi, ' ').trim();
  }

  if (/(?:^|\s)crit(?:\s|$)/i.test(rest)) {
    isCrit = true;
    rest = rest.replace(/(?:^|\s)crit(?:\s|$)/gi, ' ').trim();
  }

  return {
    commandType,
    raw: raw || (lowered ? lowered : '!r 1d20'),
    targetQuery: rest.trim(),
    expression: rest.trim() || '1d20',
    mode,
    bonus,
    dc,
    extraDamage,
    targetName,
    isCrit,
    repeat,
  };
}

function applyDiceGroup(
  count: number,
  sides: number,
  modStr: string,
  rng: (sides: number) => number,
  damageType: string | undefined,
  sign: 1 | -1,
  expression: string,
  isCritDouble: boolean
): DiceGroupResult {
  const actualCount = isCritDouble && sides !== 20 ? count * 2 : count;
  const dice: DiceDieResult[] = [];
  let maxExplosions = 10;

  for (let i = 0; i < actualCount; i++) {
    let val = rng(sides);
    dice.push({
      sides,
      value: val,
      kept: true,
      crit: sides === 20 && val === 20,
      fumble: sides === 20 && val === 1,
    });

    // ro<N (reroll once), rr<N (reroll continuously up to 10)
    const roMatch = modStr.match(/ro<(\d+)/i);
    if (roMatch && val <= Number(roMatch[1])) {
      dice[dice.length - 1].kept = false;
      val = rng(sides);
      dice.push({ sides, value: val, kept: true, crit: sides === 20 && val === 20, fumble: sides === 20 && val === 1 });
    }
    const rrMatch = modStr.match(/rr<(\d+)/i);
    if (rrMatch) {
      let guard = 0;
      while (val <= Number(rrMatch[1]) && guard < 10) {
        dice[dice.length - 1].kept = false;
        val = rng(sides);
        dice.push({ sides, value: val, kept: true, crit: sides === 20 && val === 20, fumble: sides === 20 && val === 1 });
        guard++;
      }
    }

    // eN or ! (exploding dice)
    const exMatch = modStr.match(/e(\d+)?/i) || modStr.match(/(!)/);
    if (exMatch && sides > 1) {
      const threshold = exMatch[1] && exMatch[1] !== '!' ? Number(exMatch[1]) : sides;
      while (val >= threshold && maxExplosions > 0) {
        maxExplosions--;
        val = rng(sides);
        dice.push({ sides, value: val, kept: true, exploded: true });
      }
    }
  }

  // miN / maN (min/max clamp)
  const miMatch = modStr.match(/mi(\d+)/i);
  const maMatch = modStr.match(/ma(\d+)/i);
  for (const d of dice) {
    if (!d.kept) continue;
    if (miMatch && d.value < Number(miMatch[1])) d.value = Number(miMatch[1]);
    if (maMatch && d.value > Number(maMatch[1])) d.value = Number(maMatch[1]);
  }

  // khN / klN / dhN / dlN
  const activeIndices = dice.map((d, idx) => (d.kept ? idx : -1)).filter((i) => i >= 0);
  const sortedAsc = [...activeIndices].sort((a, b) => dice[a].value - dice[b].value);

  const khMatch = modStr.match(/kh(\d+)/i);
  const klMatch = modStr.match(/kl(\d+)/i);
  const dhMatch = modStr.match(/dh(\d+)/i);
  const dlMatch = modStr.match(/dl(\d+)/i);

  if (khMatch) {
    const keep = Math.max(0, Number(khMatch[1]));
    const dropCount = Math.max(0, sortedAsc.length - keep);
    for (let i = 0; i < dropCount; i++) dice[sortedAsc[i]].kept = false;
  } else if (klMatch) {
    const keep = Math.max(0, Number(klMatch[1]));
    for (let i = keep; i < sortedAsc.length; i++) dice[sortedAsc[i]].kept = false;
  } else if (dhMatch) {
    const drop = Math.max(0, Number(dhMatch[1]));
    for (let i = 0; i < drop && i < sortedAsc.length; i++) {
      dice[sortedAsc[sortedAsc.length - 1 - i]].kept = false;
    }
  } else if (dlMatch) {
    const drop = Math.max(0, Number(dlMatch[1]));
    for (let i = 0; i < drop && i < sortedAsc.length; i++) {
      dice[sortedAsc[i]].kept = false;
    }
  }

  const subtotal = dice.filter((d) => d.kept).reduce((s, d) => s + d.value, 0);
  return {
    sides,
    count: actualCount,
    expression,
    dice,
    subtotal,
    damageType,
    sign,
  };
}

/**
 * Evaluates a dice expression such as:
 * "4d6kh3", "1d20+5", "8d6[fire] + 2d6[necrotic]", "2d8+4"
 */
export function rollDiceExpression(
  expr: string,
  options: {
    label?: string;
    actorName?: string;
    actorId?: string;
    mode?: 'normal' | 'adv' | 'dis' | 'ea';
    dc?: number;
    targetName?: string;
    isCrit?: boolean;
    rng?: (sides: number) => number;
  } = {}
): VirtualDiceRoll {
  const rng = options.rng || defaultRng;
  const mode = options.mode || 'normal';
  let normalized = expr.trim().replace(/\s+/g, '');

  if (!normalized) normalized = '1d20';

  // Apply adv/dis/ea to first 1d20 when rolling a check/save/attack
  if (mode !== 'normal') {
    if (/^1?d20(?!\d)/i.test(normalized)) {
      const replacement =
        mode === 'ea' ? '3d20kh1' : mode === 'adv' ? '2d20kh1' : '2d20kl1';
      normalized = normalized.replace(/^1?d20/i, replacement);
    } else if (/^([+-]\d+)$/.test(normalized)) {
      const replacement =
        mode === 'ea' ? '3d20kh1' : mode === 'adv' ? '2d20kh1' : '2d20kl1';
      normalized = `${replacement}${normalized}`;
    }
  } else if (/^[+-]\d+$/.test(normalized)) {
    normalized = `1d20${normalized}`;
  }

  const termRegex = /([+-]?)(\d*)d(\d+)((?:kh\d+|kl\d+|dh\d+|dl\d+|ro<\d+|rr<\d+|mi\d+|ma\d+|e\d*|!)*)(?:\[([^\]]+)\])?|([+-]?)(\d+)(?:\[([^\]]+)\])?/gi;
  const groups: DiceGroupResult[] = [];
  const damageByType: Record<string, number> = {};
  let flatModifier = 0;
  let total = 0;
  const breakdownParts: string[] = [];

  let match: RegExpExecArray | null;
  while ((match = termRegex.exec(normalized)) !== null) {
    if (match[3]) {
      const sign: 1 | -1 = match[1] === '-' ? -1 : 1;
      const count = match[2] ? Number(match[2]) : 1;
      const sides = Number(match[3]);
      const modStr = match[4] || '';
      const dmgType = match[5]?.toLowerCase();
      const grp = applyDiceGroup(
        count,
        sides,
        modStr,
        rng,
        dmgType,
        sign,
        `${count}d${sides}${modStr}`,
        Boolean(options.isCrit)
      );
      groups.push(grp);
      total += sign * grp.subtotal;
      if (dmgType) {
        damageByType[dmgType] = (damageByType[dmgType] || 0) + sign * grp.subtotal;
      }
      const diceStr = grp.dice
        .map((d) => (d.kept ? `${d.crit ? '**20**' : d.fumble ? '**1**' : d.value}${d.exploded ? '!' : ''}` : `~~${d.value}~~`))
        .join(', ');
      const signPrefix = breakdownParts.length === 0 ? (sign === -1 ? '-' : '') : sign === -1 ? ' - ' : ' + ';
      breakdownParts.push(`${signPrefix}${grp.expression} (${diceStr})${dmgType ? ` [${dmgType}]` : ''}`);
    } else if (match[7]) {
      const sign: 1 | -1 = match[6] === '-' ? -1 : 1;
      const num = Number(match[7]);
      const dmgType = match[8]?.toLowerCase();
      flatModifier += sign * num;
      total += sign * num;
      if (dmgType) {
        damageByType[dmgType] = (damageByType[dmgType] || 0) + sign * num;
      }
      const signPrefix = breakdownParts.length === 0 ? (sign === -1 ? '-' : '') : sign === -1 ? ' - ' : ' + ';
      breakdownParts.push(`${signPrefix}${num}${dmgType ? ` [${dmgType}]` : ''}`);
    }
  }

  const keptD20 = groups.flatMap((g) => (g.sides === 20 ? g.dice.filter((d) => d.kept) : []));
  const isCrit = keptD20.some((d) => d.value === 20);
  const isFumble = keptD20.length > 0 && keptD20.every((d) => d.value === 1);
  const passed = typeof options.dc === 'number' ? total >= options.dc : undefined;

  return {
    id: `roll-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    command: expr,
    label: options.label || expr,
    actorName: options.actorName || 'Dice Tray',
    actorId: options.actorId,
    groups,
    flatModifier,
    total,
    breakdownText: breakdownParts.join(''),
    damageByType,
    dc: options.dc,
    passed,
    isCrit,
    isFumble,
    mode,
    targetName: options.targetName,
    timestamp: Date.now(),
  };
}

/**
 * Executes a full Avrae-style command string with optional actor context.
 */
export function executeAvraeCommand(
  input: string,
  actor?: ActorSheet,
  rng?: (sides: number) => number
): VirtualDiceRoll {
  const parsed = parseAvraeCommand(input);
  let expr = parsed.expression;
  let label = parsed.raw;
  let rules: D20Rules = { mode: 'normal' };

  if (parsed.commandType === 'check' && actor) {
    const q = parsed.targetQuery.toLowerCase();
    const skillMatch = (Object.keys(SKILL_TO_ABILITY) as SkillKey[]).find(
      (sk) => sk === q || sk.startsWith(q)
    );
    if (skillMatch) {
      const mod = getSkillModifier(actor, skillMatch);
      expr = `1d20${formatSigned(mod)}`;
      label = `${skillMatch.toUpperCase()} Check (${formatSigned(mod)})`;
      rules = getD20Rules(actor, { kind: 'check', skill: skillMatch });
    } else {
      const ab = (['str', 'dex', 'con', 'int', 'wis', 'cha'] as AbilityKey[]).find((a) =>
        q.startsWith(a)
      );
      if (ab) {
        const mod = getAbilityCheckModifier(actor, ab);
        expr = `1d20${formatSigned(mod)}`;
        label = `${ab.toUpperCase()} Check (${formatSigned(mod)})`;
        rules = getD20Rules(actor, { kind: 'check', ability: ab });
      }
    }
  } else if (parsed.commandType === 'save' && actor) {
    const q = parsed.targetQuery.toLowerCase();
    const ab = (['str', 'dex', 'con', 'int', 'wis', 'cha'] as AbilityKey[]).find((a) =>
      q.startsWith(a)
    );
    if (ab) {
      const mod = getSaveModifier(actor, ab);
      expr = `1d20${formatSigned(mod)}`;
      label = `${ab.toUpperCase()} Saving Throw (${formatSigned(mod)})`;
      rules = getD20Rules(actor, { kind: 'save', ability: ab });
    }
  } else if (parsed.commandType === 'init' && actor) {
    const mod = getInitiativeModifier(actor);
    rules = getD20Rules(actor, { kind: 'initiative' });
    expr = `1d20${formatSigned(mod)}`;
    label = `Initiative (${formatSigned(mod)})`;
  }

  if (rules.d20Floor) expr = expr.replace(/^1d20/, `1d20mi${rules.d20Floor}`);
  // Advantage from a feature and Disadvantage asked for cancel each other, and the other way round.
  const asked = parsed.mode === 'ea' ? 'adv' : parsed.mode;
  const mode = asked === 'normal' ? rules.mode : rules.mode === 'normal' || rules.mode === asked ? parsed.mode : 'normal';

  if (parsed.bonus) {
    const bClean = parsed.bonus.startsWith('+') || parsed.bonus.startsWith('-') ? parsed.bonus : `+${parsed.bonus}`;
    expr = `${expr}${bClean}`;
  }
  if (parsed.extraDamage) {
    const dClean = parsed.extraDamage.startsWith('+') || parsed.extraDamage.startsWith('-') ? parsed.extraDamage : `+${parsed.extraDamage}`;
    expr = `${expr}${dClean}`;
  }

  const roll = rollDiceExpression(expr, {
    label,
    actorName: actor?.name || 'Roller',
    actorId: actor?.id,
    mode,
    dc: parsed.dc,
    targetName: parsed.targetName,
    isCrit: parsed.isCrit,
    rng,
  });
  if (!rules.totalFloor || roll.total >= rules.totalFloor) return roll;
  return {
    ...roll,
    total: rules.totalFloor,
    passed: roll.dc === undefined ? undefined : rules.totalFloor >= roll.dc,
    breakdownText: `${roll.breakdownText}, at least ${rules.totalFloor}`,
  };
}
