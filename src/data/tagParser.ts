export interface ParsedTagToken {
  type: 'text' | 'roll' | 'dc' | 'entity' | 'condition' | 'skill' | 'atk' | 'recharge';
  raw: string;
  label: string;
  value: string;
  entityKind?: 'spell' | 'creature' | 'item' | 'feat';
}

const TAG_REGEX = /\{@([a-zA-Z]+)\s+([^}]+)\}/g;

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
    const payload = match[2].trim();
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
        result.push({
          type: 'atk',
          raw: match[0],
          label:
            main === 'mw'
              ? 'Melee Weapon Attack:'
              : main === 'rw'
                ? 'Ranged Weapon Attack:'
                : main === 'ms'
                  ? 'Melee Spell Attack:'
                  : main === 'rs'
                    ? 'Ranged Spell Attack:'
                    : 'Attack:',
          value: main,
        });
        break;
      case 'recharge':
        result.push({
          type: 'recharge',
          raw: match[0],
          label: `Recharge ${main}-6`,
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
          label: display,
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
