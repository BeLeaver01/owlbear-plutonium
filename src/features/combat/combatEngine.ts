import type {
  AbilityKey,
  ActorSheet,
  ActorSpellEntry,
  AutoTriggerEffect,
  CombatLogEntry,
  DamageType,
  MonsterAction,
  PendingCheckPrompt,
  PendingCheckTarget,
  SkillKey,
} from '../../types/dnd';
import {
  formatSigned,
  getAbilityCheckModifier,
  getDiceModifierFormulas,
  getFlatModifierBonus,
  getSaveModifier,
  getSkillModifier,
  getSpellAttackBonus,
  getSpellSaveDc,
  hasConcentrationAdvantage,
  hasCondition,
} from '../../rules/actorMath';
import { rollDiceExpression } from '../dice/avraeParser';

export interface DamageCalcResult {
  raw: number;
  final: number;
  multiplier: number;
  reason?: 'immune' | 'resist' | 'vulnerable' | 'dr';
  tempHpAbsorbed: number;
  hpLost: number;
  newHp: number;
  newTempHp: number;
  droppedToZero: boolean;
  concentrationDc?: number;
}

export function calculateDamageWithDefenses(
  target: ActorSheet,
  amount: number,
  damageType: DamageType
): DamageCalcResult {
  let multiplier = 1;
  let reason: DamageCalcResult['reason'];

  if (target.immune.includes(damageType)) {
    multiplier = 0;
    reason = 'immune';
  } else if (target.vulnerable.includes(damageType)) {
    multiplier = 2;
    reason = 'vulnerable';
  } else if (
    target.resist.includes(damageType) ||
    hasCondition(target, 'Petrified')
  ) {
    multiplier = 0.5;
    reason = 'resist';
  }

  let final = Math.floor(amount * multiplier);
  const dr = getFlatModifierBonus(target, 'damage_reduction');
  if (
    dr > 0 &&
    final > 0 &&
    (damageType === 'bludgeoning' || damageType === 'piercing' || damageType === 'slashing')
  ) {
    final = Math.max(0, final - dr);
    reason = 'dr';
  }

  const tempHpAbsorbed = Math.min(target.tempHp, final);
  const newTempHp = target.tempHp - tempHpAbsorbed;
  const remaining = final - tempHpAbsorbed;
  const newHp = Math.max(0, target.hp - remaining);
  const hpLost = target.hp - newHp;

  const concentrationDc =
    target.concentratingOn && final > 0 ? Math.max(10, Math.floor(final / 2)) : undefined;

  return {
    raw: amount,
    final,
    multiplier,
    reason,
    tempHpAbsorbed,
    hpLost,
    newHp,
    newTempHp,
    droppedToZero: target.hp > 0 && newHp === 0,
    concentrationDc,
  };
}

export function applyDamageToActor(
  actor: ActorSheet,
  amount: number,
  damageType: DamageType
): { actor: ActorSheet; calc: DamageCalcResult; concentrationPrompt?: PendingCheckPrompt } {
  const calc = calculateDamageWithDefenses(actor, amount, damageType);
  const conditions = [...actor.conditions];
  let concentratingOn = actor.concentratingOn;

  if (calc.droppedToZero) {
    if (!conditions.some((c) => c.name === 'Unconscious')) {
      conditions.push({ name: 'Unconscious' });
    }
    if (!conditions.some((c) => c.name === 'Prone')) {
      conditions.push({ name: 'Prone' });
    }
    concentratingOn = undefined;
  }

  const updated: ActorSheet = {
    ...actor,
    hp: calc.newHp,
    tempHp: calc.newTempHp,
    conditions,
    concentratingOn,
    updatedAt: Date.now(),
  };

  let concentrationPrompt: PendingCheckPrompt | undefined;
  if (calc.concentrationDc && !calc.droppedToZero && actor.concentratingOn) {
    concentrationPrompt = {
      id: `conc-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      title: `Concentration Check (${actor.concentratingOn.spellName})`,
      sourceName: actor.concentratingOn.spellName,
      checkType: 'concentration',
      dc: calc.concentrationDc,
      ability: 'con',
      targets: [
        {
          tokenId: actor.id,
          tokenName: actor.name,
          ability: 'con',
          dc: calc.concentrationDc,
          isConcentration: true,
        },
      ],
      createdAt: Date.now(),
    };
  }

  return { actor: updated, calc, concentrationPrompt };
}

export function applyHealToActor(actor: ActorSheet, amount: number): ActorSheet {
  const heal = Math.max(0, Math.floor(amount));
  const nextHp = Math.min(actor.maxHp, actor.hp + heal);
  const conditions =
    actor.hp === 0 && nextHp > 0
      ? actor.conditions.filter((c) => c.name !== 'Unconscious')
      : actor.conditions;

  return {
    ...actor,
    hp: nextHp,
    conditions,
    deathSaves: actor.hp === 0 && nextHp > 0 ? { successes: 0, failures: 0 } : actor.deathSaves,
    updatedAt: Date.now(),
  };
}

export function applyConditionToActor(
  actor: ActorSheet,
  name: string,
  options: {
    durationRounds?: number;
    sourceName?: string;
    repeatSave?: { ability: AbilityKey; dc: number; timing: 'start_of_turn' | 'end_of_turn' };
    escapeCheck?: { ability: AbilityKey; skill?: SkillKey; dc: number };
  } = {}
): ActorSheet {
  if (actor.conditionImmune.some((ci) => ci.toLowerCase() === name.toLowerCase())) {
    return actor;
  }
  const filtered = actor.conditions.filter((c) => c.name.toLowerCase() !== name.toLowerCase());
  const breakConc =
    name === 'Incapacitated' || name === 'Paralyzed' || name === 'Stunned' || name === 'Unconscious' || name === 'Petrified';

  return {
    ...actor,
    conditions: [
      ...filtered,
      {
        name,
        roundsRemaining: options.durationRounds,
        sourceName: options.sourceName,
        repeatSave: options.repeatSave,
        escapeCheck: options.escapeCheck,
      },
    ],
    concentratingOn: breakConc ? undefined : actor.concentratingOn,
    updatedAt: Date.now(),
  };
}

export function removeConditionFromActor(actor: ActorSheet, name: string): ActorSheet {
  return {
    ...actor,
    conditions: actor.conditions.filter((c) => c.name.toLowerCase() !== name.toLowerCase()),
    updatedAt: Date.now(),
  };
}

export function getAttackRollMode(
  attacker: ActorSheet,
  target: ActorSheet,
  attackType: MonsterAction['attackType'] = 'melee',
  requested: 'normal' | 'adv' | 'dis' = 'normal'
): 'normal' | 'adv' | 'dis' {
  let advCount = requested === 'adv' ? 1 : 0;
  let disCount = requested === 'dis' ? 1 : 0;

  if (hasCondition(attacker, 'Invisible')) advCount++;
  if (hasCondition(attacker, 'Blinded') || hasCondition(attacker, 'Poisoned') || hasCondition(attacker, 'Frightened') || hasCondition(attacker, 'Prone') || hasCondition(attacker, 'Restrained')) {
    disCount++;
  }
  if (hasCondition(target, 'Blinded') || hasCondition(target, 'Restrained') || hasCondition(target, 'Paralyzed') || hasCondition(target, 'Stunned') || hasCondition(target, 'Unconscious')) {
    advCount++;
  }
  if (hasCondition(target, 'Invisible')) disCount++;
  if (hasCondition(target, 'Prone')) {
    if (attackType === 'melee') advCount++;
    else disCount++;
  }

  if (advCount > 0 && disCount > 0) return 'normal';
  if (advCount > 0) return 'adv';
  if (disCount > 0) return 'dis';
  return 'normal';
}

export function resolveAttackAction(
  attacker: ActorSheet,
  target: ActorSheet,
  targetTokenId: string,
  action: MonsterAction,
  options: {
    attackerTokenId?: string;
    mode?: 'normal' | 'adv' | 'dis';
    rng?: (sides: number) => number;
  } = {}
): { log: CombatLogEntry; autoPrompts: PendingCheckPrompt[] } {
  const mode = getAttackRollMode(attacker, target, action.attackType, options.mode);
  const atkBonus = action.attackBonus ?? 0;
  const bonusDice = getDiceModifierFormulas(attacker, 'attack_bonus');
  const atkExpr = `1d20${formatSigned(atkBonus)}${bonusDice.map((d) => (d.startsWith('+') ? d : `+${d}`)).join('')}`;

  const atkRoll = rollDiceExpression(atkExpr, {
    label: `${action.name} Attack`,
    actorName: attacker.name,
    actorId: attacker.id,
    mode,
    targetName: target.name,
    rng: options.rng,
  });

  const meleeAutoCrit =
    action.attackType === 'melee' &&
    (hasCondition(target, 'Paralyzed') || hasCondition(target, 'Unconscious'));

  const isCrit = Boolean(atkRoll.isCrit || (atkRoll.total >= target.ac && meleeAutoCrit));
  const isFumble = Boolean(atkRoll.isFumble);
  const hit = !isFumble && (isCrit || atkRoll.total >= target.ac);

  const dmgType = action.damageType || 'slashing';
  let dmgTotal = 0;
  let dmgExpr = action.damageDice || '1d4';
  if (hit && action.damageDice) {
    const dmgRoll = rollDiceExpression(action.damageDice, {
      label: `${action.name} Damage`,
      actorName: attacker.name,
      isCrit,
      rng: options.rng,
    });
    dmgTotal = dmgRoll.total;
    if (action.secondaryDamageDice) {
      const sec = rollDiceExpression(action.secondaryDamageDice, { isCrit, rng: options.rng });
      dmgTotal += sec.total;
    }
  }

  const autoPrompts: PendingCheckPrompt[] = [];
  if (hit && action.autoTriggers && action.autoTriggers.length > 0) {
    for (const trig of action.autoTriggers) {
      autoPrompts.push(createPendingPromptFromTrigger(trig, targetTokenId, target.name, options.attackerTokenId, options.rng));
    }
  }

  const statusText = isCrit
    ? 'CRITICAL HIT!'
    : isFumble
      ? 'FUMBLE (Miss)'
      : hit
        ? `HIT (${atkRoll.total} vs AC ${target.ac})`
        : `MISS (${atkRoll.total} vs AC ${target.ac})`;

  return {
    log: {
      id: `log-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      timestamp: Date.now(),
      actorName: attacker.name,
      actorTokenId: options.attackerTokenId,
      kind: 'attack',
      title: `${attacker.name} → ${action.name} ใส่ ${target.name}`,
      body: `${statusText}${hit ? ` • ความเสียหาย ${dmgTotal} ${dmgType}` : ''}${autoPrompts.length ? ` • ⚠️ Trigger: ${autoPrompts.map((p) => p.title).join(', ')}` : ''}`,
      roll: atkRoll,
      attackSummary: {
        targetTokenId,
        targetName: target.name,
        targetAc: target.ac,
        attackTotal: atkRoll.total,
        attackD20: atkRoll.groups[0]?.dice.find((d) => d.kept)?.value ?? atkRoll.total,
        isCrit,
        isFumble,
        hit,
        damageTotal: dmgTotal,
        damageType: dmgType,
        damageDice: dmgExpr,
      },
      pendingPromptId: autoPrompts[0]?.id,
    },
    autoPrompts,
  };
}

export function createPendingPromptFromTrigger(
  trig: AutoTriggerEffect,
  targetTokenId: string,
  targetName: string,
  sourceTokenId?: string,
  rng?: (sides: number) => number
): PendingCheckPrompt {
  const rolledDamage = trig.damageDice
    ? rollDiceExpression(trig.damageDice, { label: trig.name, rng }).total
    : undefined;

  return {
    id: `prompt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    title: `${trig.name} (DC ${trig.dc} ${trig.ability.toUpperCase()} ${trig.checkType === 'save' ? 'Save' : 'Check'})`,
    sourceName: trig.name,
    sourceTokenId,
    checkType: trig.checkType,
    dc: trig.dc,
    ability: trig.ability,
    skill: trig.skill,
    damageDice: trig.damageDice,
    rolledDamage,
    damageType: trig.damageType,
    halfOnSuccess: trig.halfOnSuccess,
    conditionOnFail: trig.conditionOnFail,
    conditionDuration: trig.conditionDuration,
    targets: [
      {
        tokenId: targetTokenId,
        tokenName: targetName,
        ability: trig.ability,
        skill: trig.skill,
        dc: trig.dc,
        damageType: trig.damageType,
        conditionToApply: trig.conditionOnFail,
        conditionDuration: trig.conditionDuration,
      },
    ],
    createdAt: Date.now(),
  };
}

export function resolveSpellCast(
  caster: ActorSheet,
  spell: ActorSpellEntry,
  targets: { tokenId: string; actor: ActorSheet }[],
  options: {
    casterTokenId?: string;
    slotLevel?: number;
    rng?: (sides: number) => number;
  } = {}
): { logs: CombatLogEntry[]; pendingPrompt?: PendingCheckPrompt } {
  const dc = getSpellSaveDc(caster);
  const atkBonus = getSpellAttackBonus(caster);
  const logs: CombatLogEntry[] = [];

  // Scale damage/heal dice with upcast
  const castLevel = options.slotLevel ?? spell.level;
  const upcastSteps = Math.max(0, castLevel - spell.level);
  const scaledDmgDice =
    spell.damageDice && spell.upcastDice && upcastSteps > 0
      ? `${spell.damageDice}+${upcastSteps}x(${spell.upcastDice})`.replace(
          /(\d+)x\((\d+)d(\d+)(?:\+(\d+))?\)/g,
          (_, steps, cnt, s, flat) =>
            `${Number(steps) * Number(cnt)}d${s}${flat ? `+${Number(steps) * Number(flat)}` : ''}`
        )
      : spell.damageDice;

  // Healing spell
  if (spell.healDice) {
    const healRoll = rollDiceExpression(spell.healDice, {
      label: `${spell.name} Heal`,
      actorName: caster.name,
      rng: options.rng,
    });
    logs.push({
      id: `log-sp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      timestamp: Date.now(),
      actorName: caster.name,
      actorTokenId: options.casterTokenId,
      kind: 'heal',
      title: `${caster.name} ร่าย ${spell.name} (Heal)`,
      body: `ฟื้นฟู ${healRoll.total} HP${targets.length ? ` ให้ ${targets.map((t) => t.actor.name).join(', ')}` : ''}`,
      roll: healRoll,
    });
    return { logs };
  }

  // Spell Attack
  if (spell.attackType) {
    for (const t of targets) {
      const actionLike: MonsterAction = {
        id: spell.spellId,
        name: spell.name,
        category: 'action',
        attackBonus: atkBonus,
        attackType: 'spell',
        damageDice: scaledDmgDice,
        damageType: spell.damageType || 'force',
        description: spell.description,
      };
      const res = resolveAttackAction(caster, t.actor, t.tokenId, actionLike, {
        attackerTokenId: options.casterTokenId,
        rng: options.rng,
      });
      logs.push(res.log);
    }
    return { logs };
  }

  // Save-based Spell (Single or AoE!)
  if (spell.saveAbility) {
    const rolledDamage = scaledDmgDice
      ? rollDiceExpression(scaledDmgDice, {
          label: `${spell.name} Damage`,
          actorName: caster.name,
          rng: options.rng,
        }).total
      : undefined;

    const promptTargets: PendingCheckTarget[] = targets.map((t) => ({
      tokenId: t.tokenId,
      tokenName: t.actor.name,
      ability: spell.saveAbility!,
      dc,
      damageType: spell.damageType,
      conditionToApply: spell.conditionOnFail,
      conditionDuration: spell.conditionDuration,
    }));

    const pendingPrompt: PendingCheckPrompt = {
      id: `sp-prompt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      title: `${spell.name} (DC ${dc} ${spell.saveAbility.toUpperCase()} Save)`,
      sourceName: spell.name,
      sourceTokenId: options.casterTokenId,
      checkType: 'save',
      dc,
      ability: spell.saveAbility,
      damageDice: scaledDmgDice,
      rolledDamage,
      damageType: spell.damageType,
      halfOnSuccess: spell.halfOnSave,
      conditionOnFail: spell.conditionOnFail,
      conditionDuration: spell.conditionDuration,
      targets: promptTargets,
      createdAt: Date.now(),
    };

    logs.push({
      id: `log-sp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      timestamp: Date.now(),
      actorName: caster.name,
      actorTokenId: options.casterTokenId,
      kind: 'spell',
      title: `${caster.name} ร่าย ${spell.name}${spell.aoe ? ` (${spell.aoe.shape.toUpperCase()} ${spell.aoe.sizeFt} ft)` : ''}`,
      body: `DC ${dc} ${spell.saveAbility.toUpperCase()} Save${rolledDamage ? ` • ${rolledDamage} ${spell.damageType} (${spell.halfOnSave ? 'ผ่านโดนครึ่งเดียว' : 'ผ่านไม่โดน'})` : ''}${spell.conditionOnFail ? ` • Fail: ${spell.conditionOnFail}` : ''} • เป้าหมาย ${targets.length} ตัว`,
      pendingPromptId: pendingPrompt.id,
    });

    return { logs, pendingPrompt };
  }

  // Auto-hit spell like Magic Missile or Utility
  if (scaledDmgDice) {
    const roll = rollDiceExpression(scaledDmgDice, {
      label: `${spell.name}`,
      actorName: caster.name,
      rng: options.rng,
    });
    logs.push({
      id: `log-sp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      timestamp: Date.now(),
      actorName: caster.name,
      kind: 'spell',
      title: `${caster.name} ร่าย ${spell.name}`,
      body: `โดนอัตโนมัติ: ${roll.total} ${spell.damageType || 'force'}`,
      roll,
    });
    return { logs };
  }

  logs.push({
    id: `log-sp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    timestamp: Date.now(),
    actorName: caster.name,
    kind: 'spell',
    title: `${caster.name} ร่าย ${spell.name}`,
    body: spell.concentration ? `เริ่ม Concentration บน ${spell.name}` : spell.description.slice(0, 120),
  });
  return { logs };
}

/**
 * Rolls a target's Save or Ability Check inside a PendingCheckPrompt and calculates resulting damage/condition.
 */
export function rollTargetInPrompt(
  prompt: PendingCheckPrompt,
  targetTokenId: string,
  targetActor: ActorSheet,
  rng?: (sides: number) => number
): PendingCheckPrompt {
  const targets = prompt.targets.map((t) => {
    if (t.tokenId !== targetTokenId) return t;

    const autoFail =
      prompt.checkType === 'save' &&
      (t.ability === 'str' || t.ability === 'dex') &&
      (hasCondition(targetActor, 'Paralyzed') ||
        hasCondition(targetActor, 'Stunned') ||
        hasCondition(targetActor, 'Unconscious') ||
        hasCondition(targetActor, 'Petrified'));

    let mode: 'normal' | 'adv' | 'dis' = 'normal';
    if (t.isConcentration && hasConcentrationAdvantage(targetActor)) mode = 'adv';
    else if (prompt.checkType === 'save' && t.ability === 'dex' && hasCondition(targetActor, 'Restrained')) mode = 'dis';
    else if (prompt.checkType === 'ability_check' && (hasCondition(targetActor, 'Poisoned') || hasCondition(targetActor, 'Frightened'))) {
      mode = 'dis';
    }

    const mod =
      prompt.checkType === 'ability_check' || prompt.checkType === 'contested_check'
        ? t.skill
          ? getSkillModifier(targetActor, t.skill)
          : getAbilityCheckModifier(targetActor, t.ability)
        : getSaveModifier(targetActor, t.ability);

    const saveBonusDice = prompt.checkType === 'save' ? getDiceModifierFormulas(targetActor, 'save_bonus') : [];
    const expr = `1d20${formatSigned(mod)}${saveBonusDice.map((d) => (d.startsWith('+') ? d : `+${d}`)).join('')}`;
    const roll = rollDiceExpression(expr, { mode, dc: t.dc, rng });
    const d20 = roll.groups[0]?.dice.find((d) => d.kept)?.value ?? roll.total;
    const passed = autoFail ? false : roll.total >= t.dc;

    let damageToApply = 0;
    if (prompt.rolledDamage) {
      damageToApply = passed
        ? prompt.halfOnSuccess
          ? Math.floor(prompt.rolledDamage / 2)
          : 0
        : prompt.rolledDamage;
    }

    return {
      ...t,
      rolled: true,
      d20,
      modifier: mod,
      total: autoFail ? 0 : roll.total,
      passed,
      damageToApply,
      damageType: prompt.damageType,
      conditionToApply: !passed ? prompt.conditionOnFail : undefined,
      conditionDuration: !passed ? prompt.conditionDuration : undefined,
    };
  });

  return { ...prompt, targets };
}

/**
 * Generates turn-start / turn-end repeat save, escape check, recharge, and death save prompts.
 */
export function buildTurnTransitionChecks(
  actor: ActorSheet,
  tokenId: string,
  timing: 'start_of_turn' | 'end_of_turn',
  rng: (sides: number) => number = (s) => Math.floor(Math.random() * s) + 1
): { prompts: PendingCheckPrompt[]; rechargedActions: string[]; updatedActor: ActorSheet } {
  const prompts: PendingCheckPrompt[] = [];
  const rechargedActions: string[] = [];
  let updatedActor = { ...actor };

  if (timing === 'start_of_turn') {
    // Recharge 5-6 / 4-6 rolls
    updatedActor.actions = updatedActor.actions.map((act) => {
      if (act.recharge && act.uses && act.uses.current === 0) {
        const minRoll = Number(act.recharge.split('-')[0]) || 5;
        const r = rng(6);
        if (r >= minRoll) {
          rechargedActions.push(`${act.name} (ทอยได้ ${r})`);
          return { ...act, uses: { ...act.uses, current: act.uses.max } };
        }
      }
      return act;
    });

    // Death Saving Throw at 0 HP
    if (actor.hp === 0 && actor.kind === 'pc') {
      prompts.push({
        id: `death-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        title: `Death Saving Throw (${actor.name})`,
        sourceName: '0 HP Death Save',
        checkType: 'death_save',
        dc: 10,
        ability: 'con',
        targets: [{ tokenId, tokenName: actor.name, ability: 'con', dc: 10, isDeathSave: true }],
        createdAt: Date.now(),
      });
    }
  }

  // Condition repeat saves / escape checks
  for (const cond of actor.conditions) {
    if (cond.repeatSave && cond.repeatSave.timing === timing) {
      prompts.push({
        id: `rep-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        title: `Repeat Save vs ${cond.name} (DC ${cond.repeatSave.dc} ${cond.repeatSave.ability.toUpperCase()})`,
        sourceName: cond.name,
        checkType: 'save',
        dc: cond.repeatSave.dc,
        ability: cond.repeatSave.ability,
        targets: [{ tokenId, tokenName: actor.name, ability: cond.repeatSave.ability, dc: cond.repeatSave.dc }],
        createdAt: Date.now(),
      });
    }
    if (timing === 'start_of_turn' && cond.escapeCheck) {
      prompts.push({
        id: `esc-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        title: `Escape Check vs ${cond.name} (DC ${cond.escapeCheck.dc} ${(cond.escapeCheck.skill || cond.escapeCheck.ability).toUpperCase()})`,
        sourceName: cond.name,
        checkType: 'ability_check',
        dc: cond.escapeCheck.dc,
        ability: cond.escapeCheck.ability,
        skill: cond.escapeCheck.skill,
        targets: [
          {
            tokenId,
            tokenName: actor.name,
            ability: cond.escapeCheck.ability,
            skill: cond.escapeCheck.skill,
            dc: cond.escapeCheck.dc,
          },
        ],
        createdAt: Date.now(),
      });
    }
  }

  // Tick condition durations at end of turn
  if (timing === 'end_of_turn') {
    updatedActor.conditions = updatedActor.conditions
      .map((c) =>
        typeof c.roundsRemaining === 'number'
          ? { ...c, roundsRemaining: c.roundsRemaining - 1 }
          : c
      )
      .filter((c) => typeof c.roundsRemaining !== 'number' || c.roundsRemaining > 0);
  }

  return { prompts, rechargedActions, updatedActor };
}
