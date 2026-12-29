/** Numbers a rule may use: class level, character level, proficiency bonus, ability modifiers and slot level. */
export type FormulaVars = Record<string, number>;

const FUNCTIONS: Record<string, (...args: number[]) => number> = {
  max: Math.max,
  min: Math.min,
  ceil: Math.ceil,
  floor: Math.floor,
};

/** Works out "max(1, cha)", "lv*5" or "ceil(lv/2)". Only numbers, known names and these four functions are allowed. */
export function evalFormula(source: string, vars: FormulaVars): number {
  const tokens = source.match(/\d+(?:\.\d+)?|[a-z]+|[-+*/(),]/gi) || [];
  if (tokens.join('') !== source.replace(/\s+/g, '')) throw new Error(`Unreadable formula: ${source}`);
  let at = 0;
  const expect = (symbol: string) => {
    if (tokens[at++] !== symbol) throw new Error(`Expected "${symbol}" in formula: ${source}`);
  };
  const factor = (): number => {
    const token = tokens[at++];
    if (token === '-') return -factor();
    if (token === '(') {
      const value = sum();
      expect(')');
      return value;
    }
    if (/^\d/.test(token || '')) return Number(token);
    if (FUNCTIONS[token]) {
      expect('(');
      const args = [sum()];
      while (tokens[at] === ',') {
        at++;
        args.push(sum());
      }
      expect(')');
      return FUNCTIONS[token](...args);
    }
    if (token === undefined || !(token in vars)) throw new Error(`Unknown name "${token}" in formula: ${source}`);
    return vars[token];
  };
  const product = (): number => {
    let value = factor();
    while (tokens[at] === '*' || tokens[at] === '/') value = tokens[at++] === '*' ? value * factor() : value / factor();
    return value;
  };
  const sum = (): number => {
    let value = product();
    while (tokens[at] === '+' || tokens[at] === '-') value = tokens[at++] === '+' ? value + product() : value - product();
    return value;
  };
  const result = sum();
  if (at !== tokens.length) throw new Error(`Unreadable formula: ${source}`);
  return result;
}

/** A number, a formula, or steps by class level: [[1, 2], [3, 3]] is 2 from level 1 and 3 from level 3. */
export type Amount = number | string | [number, number | string][];

const stepAt = <T>(steps: [number, T][], level: number): T | undefined =>
  steps.reduce<T | undefined>((found, [from, value]) => (level >= from ? value : found), undefined);

export function amountOf(amount: Amount, vars: FormulaVars): number {
  if (typeof amount === 'number') return amount;
  if (typeof amount === 'string') return Math.floor(evalFormula(amount, vars));
  const step = stepAt(amount, vars.lv);
  return step === undefined ? 0 : amountOf(step, vars);
}

/** Dice with formulas in braces, such as "{ceil(lv/2)}d6" or "1d10+{lv}", or steps by class level. */
export type DiceText = string | [number, string][];

export function diceOf(dice: DiceText, vars: FormulaVars): string {
  const text = typeof dice === 'string' ? dice : stepAt(dice, vars.lv) || '';
  return text
    .replace(/\{([^}]+)\}/g, (_, formula: string) => String(Math.floor(evalFormula(formula, vars))))
    .replace(/\+-/g, '-')
    .replace(/[+-]0(?!\d)/g, '');
}
