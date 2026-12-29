export interface ParsedTagToken {
  type: 'text' | 'roll' | 'dc' | 'entity' | 'condition' | 'skill' | 'atk' | 'recharge';
  raw: string;
  label: string;
  value: string;
  entityKind?: 'spell' | 'creature' | 'item' | 'feat';
}

const TAG_REGEX = /\{@([a-zA-Z]+)(?:\s+([^{}]*))?\}/g;

const ABILITY_NAMES: Record<string, string> = {
  str: 'Strength',
  dex: 'Dexterity',
  con: 'Constitution',
  int: 'Intelligence',
  wis: 'Wisdom',
  cha: 'Charisma',
};

function attackTagLabel(payload: string, is2024: boolean): string {
  const codes = payload.toLowerCase().split(',').map((c) => c.trim());
  const melee = codes.some((c) => c.startsWith('m'));
  const ranged = codes.some((c) => c.startsWith('r'));
  const reach = melee && ranged ? 'Melee or Ranged ' : melee ? 'Melee ' : ranged ? 'Ranged ' : '';
  if (is2024) return `${reach}Attack Roll:`;
  const kind = codes.some((c) => c.endsWith('s') && c.length > 1)
    ? 'Spell '
    : codes.some((c) => c.endsWith('w'))
      ? 'Weapon '
      : '';
  return `${reach}${kind}Attack:`;
}

/** The words a reader should see for one tag, for tags that are not rolls or links. */
function tagToWords(tag: string, payload: string): string {
  const parts = payload.split('|').map((p) => p.trim());
  const main = parts[0] || '';
  switch (tag) {
    case 'atk':
      return attackTagLabel(main, false);
    case 'atkr':
      return attackTagLabel(main, true);
    case 'h':
      return 'Hit: ';
    case 'm':
      return 'Miss: ';
    case 'hom':
      return 'Hit or Miss: ';
    case 'actsave':
      return `${main
        .split(',')
        .map((a) => ABILITY_NAMES[a.trim().toLowerCase()] || a.trim())
        .join(' or ')} Saving Throw:`;
    case 'actsavefail':
      return main === '1' ? 'First Failure:' : main === '2' ? 'Second Failure:' : 'Failure:';
    case 'actsavesuccess':
      return 'Success:';
    case 'actsavesuccessorfail':
      return 'Failure or Success:';
    case 'acttrigger':
      return 'Trigger:';
    case 'actresponse':
      return 'Response:';
    case 'recharge':
      return !main || main === '6' ? '(Recharge 6)' : `(Recharge ${main}-6)`;
    case 'hit':
      return /^[+-]/.test(main) ? main : `+${main}`;
    case 'dc':
      return `DC ${main}`;
    case 'damage':
    case 'dice':
    case 'd20':
    case 'chance':
      return tag === 'chance' ? parts[1] || `${main} percent` : parts[1] || main;
    case 'scaledamage':
    case 'scaledice':
      return parts[4] || parts[2] || main;
    case 'filter':
    case 'book':
    case 'adventure':
    case 'link':
    case '5etools':
    case 'footnote':
    case 'quickref':
      return main;
    default:
      return parts[2] || main;
  }
}

/**
 * Turns 5e.tools markup (2014 and 2024 styles, nested tags included) into the
 * plain sentence printed in the book, so automation reads one format.
 */
export function plain5eText(input: string | undefined): string {
  let text = input || '';
  for (let pass = 0; pass < 6 && text.includes('{@'); pass++) {
    const next = text.replace(/\{@([a-zA-Z0-9]+)(?:\s+([^{}]*))?\}/g, (_, tag: string, payload?: string) =>
      tagToWords(tag.toLowerCase(), (payload || '').trim())
    );
    if (next === text) break;
    text = next;
  }
  return text.replace(/[\u2212]/g, '-').replace(/[ \t]{2,}/g, ' ');
}

/** Entry names without markup, e.g. "Fire Breath {@recharge 5}" becomes "Fire Breath". */
export function clean5eName(input: string | undefined): string {
  return plain5eText((input || '').replace(/\{@recharge[^}]*\}/gi, '')).replace(/\s+/g, ' ').trim();
}

/**
 * Parses 5e.tools inline tags such as:
 * {@hit 5}, {@damage 2d6+3}, {@dice 1d4}, {@dc 15}, {@spell Fireball},
 * {@creature Goblin Boss}, {@item Cloak of Protection}, {@condition Prone}, {@atk mw}
 */
export function parse5eToolsTags(input: string): ParsedTagToken[] {
  const result: ParsedTagToken[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  TAG_REGEX.lastIndex = 0;

  while ((match = TAG_REGEX.exec(input)) !== null) {
    if (match.index > lastIndex) {
      result.push({
        type: 'text',
        raw: input.slice(lastIndex, match.index),
        label: input.slice(lastIndex, match.index),
        value: input.slice(lastIndex, match.index),
      });
    }

    const tag = match[1].toLowerCase();
    const payload = (match[2] || '').trim();
    const parts = payload.split('|').map((p) => p.trim());
    const main = parts[0];
    const display = parts[2] || main;

    switch (tag) {
      case 'hit': {
        const mod = main.startsWith('+') || main.startsWith('-') ? main : `+${main}`;
        result.push({
          type: 'roll',
          raw: match[0],
          label: `${mod} to hit`,
          value: `1d20${mod}`,
        });
        break;
      }
      case 'damage':
      case 'dice':
      case 'scaledamage':
        result.push({
          type: 'roll',
          raw: match[0],
          label: display,
          value: main,
        });
        break;
      case 'dc':
        result.push({
          type: 'dc',
          raw: match[0],
          label: `DC ${main}`,
          value: main,
        });
        break;
      case 'atk':
      case 'atkr':
        result.push({ type: 'atk', raw: match[0], label: tagToWords(tag, payload), value: main });
        break;
      case 'recharge':
        result.push({
          type: 'recharge',
          raw: match[0],
          label: tagToWords(tag, payload).slice(1, -1),
          value: main,
        });
        break;
      case 'condition':
        result.push({
          type: 'condition',
          raw: match[0],
          label: display,
          value: main,
        });
        break;
      case 'skill':
        result.push({
          type: 'skill',
          raw: match[0],
          label: display,
          value: main,
        });
        break;
      case 'spell':
      case 'creature':
      case 'item':
      case 'feat':
        result.push({
          type: 'entity',
          raw: match[0],
          label: display,
          value: main,
          entityKind: tag,
        });
        break;
      default:
        result.push({
          type: 'text',
          raw: match[0],
          label: tagToWords(tag, payload),
          value: main,
        });
    }

    lastIndex = match.index + match[0].length;
  }

  if (lastIndex < input.length) {
    result.push({
      type: 'text',
      raw: input.slice(lastIndex),
      label: input.slice(lastIndex),
      value: input.slice(lastIndex),
    });
  }

  return result;
}

export function strip5eToolsTags(input: string): string {
  return parse5eToolsTags(input)
    .map((t) => t.label)
    .join('');
}

export function convertFeetToMeters(ft: number): string {
  const m = Math.round(ft * 0.3 * 2) / 2;
  return `${m} m`;
}

export function convertLbToKg(lb: number): string {
  const kg = Math.round(lb * 0.453592 * 10) / 10;
  return `${kg} kg`;
}

export function formatDistance(text: string, metric: boolean): string {
  if (!metric) return text;
  return text.replace(/(\d+)\s*ft\b/gi, (_, num) => convertFeetToMeters(Number(num)));
}

export function formatWeight(lb: number, metric: boolean): string {
  return metric ? convertLbToKg(lb) : `${Math.round(lb * 10) / 10} lb`;
}
