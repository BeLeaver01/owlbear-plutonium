import type { Table5e, TableRow5e } from '../types/dnd';

export interface TableRollResult {
  total: number;
  row?: TableRow5e;
}

export function findTableRow(table: Table5e, total: number): TableRow5e | undefined {
  return table.rows.find((r) => total >= r.min && total <= r.max);
}

/** Rolls a table's own dice ("1d100", "2d6") and returns the row whose range holds the result. */
export function rollTableRow(
  table: Table5e,
  rng: (sides: number) => number = (s) => Math.floor(Math.random() * s) + 1
): TableRollResult {
  const dice = table.dice.match(/(\d*)\s*d\s*(\d+|%)/i);
  const highest = Math.max(1, ...table.rows.map((r) => r.max));
  const count = dice ? Number(dice[1]) || 1 : 1;
  const sides = dice ? (dice[2] === '%' ? 100 : Number(dice[2])) : highest;
  let total = 0;
  for (let i = 0; i < count; i++) total += rng(sides);
  return { total, row: findTableRow(table, total) };
}
