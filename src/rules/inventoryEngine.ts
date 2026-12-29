import type {
  AbilityKey,
  ActorSheet,
  Currency,
  InventoryItem,
  Item5e,
  MonsterAction,
} from '../types/dnd';
import { evalFormula } from '../engine/formula';
import { abilityMod, collectActiveModifiers, getEffectiveAbilities, getFlatModifierBonus } from './actorMath';

export const MAX_ATTUNEMENT_SLOTS = 3;

export const attunementSlots = (actor: ActorSheet): number =>
  Math.max(MAX_ATTUNEMENT_SLOTS, ...collectActiveModifiers(actor).flatMap((m) => (m.target === 'attunement_slots' ? [Number(m.value)] : [])));

export function item5eToInventory(
  item: Item5e,
  quantity = 1,
  options: { equipped?: boolean; attuned?: boolean; grantedByDm?: boolean } = {}
): InventoryItem {
  return {
    instanceId: `inv-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    itemId: item.id,
    name: item.name,
    itemType: item.itemType,
    rarity: item.rarity,
    quantity,
    weightLb: item.weightLb,
    costGp: item.costGp,
    equipped: options.equipped ?? false,
    attuned: options.attuned ?? false,
    reqAttune: item.reqAttune,
    chargesCurrent: item.charges?.max,
    chargesMax: item.charges?.max,
    recharge: item.charges?.recharge,
    linkedSpell: item.charges?.linkedSpell || item.consumableEffect?.linkedSpell,
    weapon: item.weapon,
    armor: item.armor,
    consumableEffect: item.consumableEffect,
    modifiers: item.modifiers,
    description: item.description,
    grantedByDm: options.grantedByDm,
  };
}

export function getAttunedCount(actor: ActorSheet): number {
  return actor.inventory.filter((i) => i.attuned).length;
}

export function getTotalWeightLb(actor: ActorSheet): number {
  return actor.inventory.reduce((sum, item) => sum + item.weightLb * item.quantity, 0);
}

export function getCarryingCapacityLb(actor: ActorSheet): number {
  const eff = getEffectiveAbilities(actor);
  return eff.str * 15;
}

/**
 * Recomputes AC from equipped Armor, Shield, Unarmored Defense, and Active/Attuned modifiers.
 */
export function recalculateActorAc(actor: ActorSheet): number {
  if (actor.kind === 'npc' && actor.acBaseOverride) {
    return actor.acBaseOverride + getFlatModifierBonus(actor, 'ac');
  }

  const eff = getEffectiveAbilities(actor);
  const dexMod = abilityMod(eff.dex);
  const equippedArmor = actor.inventory.find(
    (i) => i.equipped && i.armor && i.armor.kind !== 'shield'
  );
  const equippedShield = actor.inventory.find(
    (i) => i.equipped && i.armor && i.armor.kind === 'shield'
  );

  let ac = 10 + dexMod;
  const activeMods = collectActiveModifiers(actor);

  if (equippedArmor?.armor) {
    const a = equippedArmor.armor;
    const cappedDex =
      typeof a.dexCap === 'number' ? (a.dexCap === 0 ? 0 : Math.min(dexMod, a.dexCap)) : dexMod;
    ac = a.baseAc + cappedDex + (a.magicBonus ?? 0);
  } else {
    // Unarmored Defense, Mage Armor ("13+dex") and Natural Armor (a number)
    const mods = Object.fromEntries(Object.entries(eff).map(([k, score]) => [k, abilityMod(score)]));
    for (const m of activeMods) {
      if (m.target !== 'ac_set') continue;
      if (typeof m.value === 'string') {
        try {
          ac = Math.max(ac, evalFormula(m.value.toLowerCase(), mods));
        } catch {
          // Text the app cannot work out changes nothing.
        }
      } else if (typeof m.value === 'number' && Number.isFinite(m.value)) {
        ac = Math.max(ac, m.value);
      }
    }
  }

  if (equippedShield?.armor) {
    ac += equippedShield.armor.baseAc + (equippedShield.armor.magicBonus ?? 0);
  }

  ac += getFlatModifierBonus(actor, 'ac');

  // Apply floor ac_set like Barkskin (numeric) after bonuses so AC cannot drop below floor
  if (equippedArmor?.armor) {
    for (const m of activeMods) {
      if (m.target === 'ac_set' && typeof m.value === 'number' && Number.isFinite(m.value)) {
        ac = Math.max(ac, m.value);
      }
    }
  }

  return ac;
}

export function toggleEquipItem(actor: ActorSheet, instanceId: string): ActorSheet {
  const target = actor.inventory.find((i) => i.instanceId === instanceId);
  if (!target) return actor;
  const nextEquipped = !target.equipped;

  const inventory = actor.inventory.map((item) => {
    if (item.instanceId === instanceId) {
      return { ...item, equipped: nextEquipped };
    }
    // Equipping body armor unequips other body armor
    if (
      nextEquipped &&
      target.armor &&
      target.armor.kind !== 'shield' &&
      item.armor &&
      item.armor.kind !== 'shield'
    ) {
      return { ...item, equipped: false };
    }
    // Equipping shield unequips other shield
    if (
      nextEquipped &&
      target.armor?.kind === 'shield' &&
      item.armor?.kind === 'shield'
    ) {
      return { ...item, equipped: false };
    }
    return item;
  });

  const nextActor: ActorSheet = { ...actor, inventory, updatedAt: Date.now() };
  return { ...nextActor, ac: recalculateActorAc(nextActor) };
}

export function toggleAttuneItem(
  actor: ActorSheet,
  instanceId: string
): { actor: ActorSheet; error?: string } {
  const target = actor.inventory.find((i) => i.instanceId === instanceId);
  if (!target) return { actor };
  const slots = attunementSlots(actor);
  if (!target.attuned && getAttunedCount(actor) >= slots) {
    return {
      actor,
      error: `Attunement is full (${slots}/${slots}) — please Unattune another item first`,
    };
  }
  const inventory = actor.inventory.map((item) =>
    item.instanceId === instanceId
      ? { ...item, attuned: !item.attuned, equipped: !item.attuned ? true : item.equipped }
      : item
  );
  const nextActor: ActorSheet = { ...actor, inventory, updatedAt: Date.now() };
  return { actor: { ...nextActor, ac: recalculateActorAc(nextActor) } };
}

export function spendChargeOrConsume(
  actor: ActorSheet,
  instanceId: string,
  amount = 1
): { actor: ActorSheet; item?: InventoryItem; error?: string } {
  const target = actor.inventory.find((i) => i.instanceId === instanceId);
  if (!target) return { actor, error: 'Item not found' };

  if (typeof target.chargesMax === 'number') {
    const cur = target.chargesCurrent ?? 0;
    if (cur < amount) {
      return { actor, error: `${target.name} does not have enough Charges (${cur}/${target.chargesMax})` };
    }
    const inventory = actor.inventory.map((i) =>
      i.instanceId === instanceId ? { ...i, chargesCurrent: cur - amount } : i
    );
    return { actor: { ...actor, inventory, updatedAt: Date.now() }, item: target };
  }

  // Consumable quantity
  if (target.quantity <= 0) {
    return { actor, error: `${target.name} is used up` };
  }
  const inventory = actor.inventory
    .map((i) => (i.instanceId === instanceId ? { ...i, quantity: i.quantity - amount } : i))
    .filter((i) => i.quantity > 0);

  return { actor: { ...actor, inventory, updatedAt: Date.now() }, item: target };
}

export function currencyToGoldValue(c: Currency): number {
  return c.pp * 10 + c.gp + c.ep * 0.5 + c.sp * 0.1 + c.cp * 0.01;
}

export function purchaseItem(
  actor: ActorSheet,
  item: Item5e,
  quantity = 1
): { actor: ActorSheet; error?: string } {
  const cost = item.costGp * quantity;
  const totalGp = currencyToGoldValue(actor.currency);
  if (totalGp < cost) {
    return {
      actor,
      error: `Not enough money for ${item.name} ×${quantity} (requires ${cost} gp, has ${totalGp.toFixed(1)} gp)`,
    };
  }

  // Deduct cleanly using gold-first simplification
  const remainingGp = Math.max(0, totalGp - cost);
  const newGp = Math.floor(remainingGp);
  const newSp = Math.round((remainingGp - newGp) * 10);

  const existing = actor.inventory.find((i) => i.itemId === item.id && !i.reqAttune && !i.chargesMax);
  const inventory = existing
    ? actor.inventory.map((i) =>
        i.instanceId === existing.instanceId ? { ...i, quantity: i.quantity + quantity } : i
      )
    : [...actor.inventory, item5eToInventory(item, quantity)];

  return {
    actor: {
      ...actor,
      inventory,
      currency: { pp: 0, gp: newGp, ep: 0, sp: newSp, cp: 0 },
      updatedAt: Date.now(),
    },
  };
}

export function toggleWeaponMastered(actor: ActorSheet, instanceId: string): ActorSheet {
  return {
    ...actor,
    inventory: actor.inventory.map((i) =>
      i.instanceId === instanceId ? { ...i, mastered: !i.mastered } : i
    ),
    updatedAt: Date.now(),
  };
}

/** "150/600 ft" for bows, "5 ft or 20/60 ft" for thrown weapons, "10 ft" for Reach weapons. */
export function weaponReach(w: NonNullable<Item5e['weapon']>): string {
  const printed = w.rangeFt || w.properties.join(' ').match(/(\d+\/\d+)/)?.[1];
  if (w.range === 'ranged') return `${printed || '80/320'} ft`;
  const melee = w.properties.some((p) => /^reach/i.test(p)) ? 10 : 5;
  const thrown = w.properties.some((p) => /^thrown/i.test(p));
  return thrown ? `${melee} ft or ${printed || '20/60'} ft` : `${melee} ft`;
}

const isMonkWeaponFor = (
  edition: ActorSheet['edition'],
  name: string,
  w: NonNullable<Item5e['weapon']>,
  has: { isHeavy: boolean; isLight: boolean; isTwoHanded: boolean }
): boolean => {
  if (w.range !== 'melee') return false;
  const isSimple = w.kind === 'simple';
  if (edition === '2014') return /short ?sword/i.test(name) || (isSimple && !has.isHeavy && !has.isTwoHanded);
  return isSimple || has.isLight;
};

const averageOf = (dice: string) => {
  const [, count, sides] = dice.match(/^(\d+)d(\d+)/) || [];
  return count ? (Number(count) * (Number(sides) + 1)) / 2 : Number(dice) || 0;
};
const betterDie = (weapon: string, monk: string) => (averageOf(monk) > averageOf(weapon) ? monk : weapon);

export function buildWeaponActionsFromInventory(actor: ActorSheet): MonsterAction[] {
  const eff = getEffectiveAbilities(actor);
  const strMod = abilityMod(eff.str);
  const dexMod = abilityMod(eff.dex);
  const atkExtra = getFlatModifierBonus(actor, 'attack_bonus');
  const dmgExtra = getFlatModifierBonus(actor, 'damage_bonus');
  const monkDie = collectActiveModifiers(actor).find((m) => m.target === 'monk_die')?.value as string | undefined;
  // A warlock's pact weapon may use another ability.
  const otherAbility = collectActiveModifiers(actor).find((m) => m.target === 'weapon_ability')?.value as AbilityKey | undefined;
  const weaponsHeld = actor.inventory.filter((i) => i.equipped && i.weapon).length;

  return actor.inventory
    .filter((i) => i.equipped && i.weapon)
    .map((item) => {
      const w = item.weapon!;
      const isFinesse = w.properties.some((p) => p.toLowerCase().includes('finesse'));
      const isHeavy = w.properties.some((p) => p.toLowerCase().includes('heavy'));
      const has = (property: RegExp) => w.properties.some((p) => property.test(p));
      const isLight = has(/^light\b/i);
      const isTwoHanded = has(/two-handed/i);
      const isMonkWeapon = Boolean(monkDie) && isMonkWeaponFor(actor.edition, item.name, w, { isHeavy, isLight, isTwoHanded });
      const anyAbility = isFinesse || isMonkWeapon;
      const usual = w.range === 'ranged' ? dexMod : anyAbility ? Math.max(strMod, dexMod) : strMod;
      const mod = otherAbility && w.range === 'melee' ? Math.max(usual, abilityMod(eff[otherAbility])) : usual;
      const usesDex = w.range === 'ranged' || (anyAbility && dexMod >= strMod);
      const weaponDice = isMonkWeapon ? betterDie(w.damageDice, monkDie!) : w.damageDice;
      const mBonus = w.magicBonus ?? 0;
      const totalAtk = actor.proficiencyBonus + mod + mBonus + atkExtra;
      const totalDmgBonus = mod + mBonus + dmgExtra;
      const dmgExpr = `${weaponDice}${totalDmgBonus >= 0 ? `+${totalDmgBonus}` : totalDmgBonus}`;

      return {
        id: `wpn-${item.instanceId}`,
        name: item.name,
        category: 'action' as const,
        attackBonus: totalAtk,
        attackType: w.range,
        reachOrRange: weaponReach(w),
        damageDice: dmgExpr,
        damageType: w.damageType,
        secondaryDamageDice: w.extraDamageDice,
        secondaryDamageType: w.extraDamageType,
        isHeavyWeapon: isHeavy,
        isLightWeapon: isLight,
        usesFinesseOrMental: usesDex,
        mastery: w.mastery,
        mastered: item.mastered,
        abilityModForGraze: mod,
        tags: [
          'weapon', w.kind, w.range, usesDex ? 'dex' : 'str', isTwoHanded ? 'two-handed' : 'one-handed',
          ...(isFinesse ? ['finesse'] : []), ...(isLight ? ['light'] : []), ...(isHeavy ? ['heavy'] : []),
          ...(has(/^thrown/i) ? ['thrown'] : []), ...(isMonkWeapon ? ['monk'] : []), ...(weaponsHeld === 1 ? ['only-weapon'] : []),
        ],
        conditionalTargetBonus: w.conditionalTargetBonus,
        description: `${w.properties.join(', ') || 'Weapon'}${w.mastery && item.mastered ? ` [Mastery: ${w.mastery.toUpperCase()}]` : ''} — +${totalAtk} to hit, ${dmgExpr} ${w.damageType}`,
      };
    });
}
