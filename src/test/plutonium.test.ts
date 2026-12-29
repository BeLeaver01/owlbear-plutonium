import 'fake-indexeddb/auto';
import { describe, it, expect } from 'vitest';
import {
  BLOCK_2024_PRESET,
  BLOCK_2014_PRESET,
  filterEntitiesByRulesAndBlocklist,
  parseBlocklistJson,
  serializeBlocklistJson,
} from '../data/blocklist';
import { parse5eToolsTags, convertFeetToMeters, convertLbToKg } from '../data/tagParser';
import { ALL_SRD_ENTITIES, SRD_BACKGROUNDS, SRD_CLASSES, SRD_FEATS, SRD_ITEMS, SRD_MONSTERS, SRD_RACES, SRD_SPELLS } from '../data/srd';
import { evaluateSpellsForActor, grantSpellAsDm, getSpellSlotsForClassLevels } from '../rules/spellClassRules';
import { evaluateFeatPrerequisites, applyFeatToActor } from '../rules/featPrereqRules';
import { item5eToInventory, purchaseItem, toggleAttuneItem, toggleEquipItem, spendChargeOrConsume } from '../rules/inventoryEngine';
import { executeAvraeCommand, parseAvraeCommand, rollDiceExpression } from '../features/dice/avraeParser';
import {
  applyDamageToActor,
  applyHealToActor,
  buildTurnTransitionChecks,
  resolveAttackAction,
  resolveSpellCast,
  rollTargetInPrompt,
} from '../features/combat/combatEngine';
import { applyPolymorph, buildCharacterFromWizard, calculatePointBuySpent, monsterToActorSheet, restoreTransformation } from '../rules/characterBuilders';
import { togglePauseState, canUserAct } from '../obr/pauseManager';
import { encodeActorMetadata, decodeActorMetadata, SAFE_METADATA_BYTES } from '../obr/metadata';
import { DEFAULT_ROOM_SETTINGS } from '../obr/metadata';
import type { SceneTokenItem } from '../types/dnd';

function makeDeterministicRng(sequence: number[]) {
  let idx = 0;
  return (sides: number) => {
    const val = sequence[idx % sequence.length];
    idx++;
    return ((val - 1) % sides) + 1;
  };
}

function makeFighterLv1() {
  return buildCharacterFromWizard({
    name: 'Test Fighter',
    level: 1,
    classDef: SRD_CLASSES.find((c) => c.className === 'Fighter')!,
    raceDef: SRD_RACES.find((r) => r.name === 'Human')!,
    bgDef: SRD_BACKGROUNDS.find((b) => b.name === 'Soldier')!,
    abilities: { str: 16, dex: 12, con: 14, int: 10, wis: 10, cha: 10 },
    selectedSpellDefs: [],
    selectedFeatDefs: [],
    selectedItemDefs: [
      SRD_ITEMS.find((i) => i.name === 'Chain Mail')!,
      SRD_ITEMS.find((i) => i.name === 'Shield')!,
      SRD_ITEMS.find((i) => i.name === 'Longsword')!,
    ],
    startingGoldGp: 100,
    edition: '2024',
  });
}

function makeWizardLv5() {
  return buildCharacterFromWizard({
    name: 'Test Wizard',
    level: 5,
    classDef: SRD_CLASSES.find((c) => c.className === 'Wizard')!,
    raceDef: SRD_RACES.find((r) => r.name === 'Elf')!,
    bgDef: SRD_BACKGROUNDS.find((b) => b.name === 'Sage')!,
    abilities: { str: 8, dex: 14, con: 14, int: 18, wis: 12, cha: 10 },
    selectedSpellDefs: [SRD_SPELLS.find((s) => s.name === 'Fireball')!],
    selectedFeatDefs: [],
    selectedItemDefs: [],
    startingGoldGp: 200,
    edition: '2024',
  });
}

describe('5e.tools Blocklist & Tag Parser', () => {
  it('filters 2024 sources cleanly with exact Plutonium preset', () => {
    const json = serializeBlocklistJson(BLOCK_2024_PRESET);
    const parsed = parseBlocklistJson(json);
    const remaining = filterEntitiesByRulesAndBlocklist(ALL_SRD_ENTITIES, parsed, 'both');
    expect(remaining.some((e) => e.source === 'XPHB' || e.source === 'XMM' || e.source === 'XDMG')).toBe(false);
    expect(remaining.some((e) => e.source === 'PHB' || e.source === 'MM')).toBe(true);
  });

  it('filters 2014 sources cleanly', () => {
    const remaining = filterEntitiesByRulesAndBlocklist(ALL_SRD_ENTITIES, BLOCK_2014_PRESET, 'both');
    expect(remaining.some((e) => e.source === 'PHB' || e.source === 'MM' || e.source === 'DMG')).toBe(false);
    expect(remaining.some((e) => e.source === 'XPHB')).toBe(true);
  });

  it('parses 5e.tools inline tags and converts metric units', () => {
    const tokens = parse5eToolsTags('{@atk mw} {@hit 5} to hit, {@damage 2d6+3} slashing, {@dc 13} {@condition Prone}');
    expect(tokens.some((t) => t.type === 'roll' && t.value === '1d20+5')).toBe(true);
    expect(tokens.some((t) => t.type === 'roll' && t.value === '2d6+3')).toBe(true);
    expect(tokens.some((t) => t.type === 'dc' && t.value === '13')).toBe(true);
    expect(tokens.some((t) => t.type === 'condition' && t.value === 'Prone')).toBe(true);
    expect(convertFeetToMeters(30)).toBe('9 m');
    expect(convertLbToKg(10)).toBe('4.5 kg');
  });
});

describe('Strict Class Spells & DM Grant Override', () => {
  it('blocks Fighter from learning Wizard spells and Wizard from Cleric-only spells', () => {
    const fighter = makeFighterLv1();
    const wizard = makeWizardLv5();
    const fEval = evaluateSpellsForActor(fighter, SRD_SPELLS);
    expect(fEval.every((r) => !r.eligible)).toBe(true);

    const wEval = evaluateSpellsForActor(wizard, SRD_SPELLS);
    const fireball = wEval.find((r) => r.spell.name === 'Fireball')!;
    const sacredFlame = wEval.find((r) => r.spell.name === 'Sacred Flame')!;
    const wish = wEval.find((r) => r.spell.name === 'Wish')!;
    expect(fireball.eligible).toBe(true);
    expect(sacredFlame.eligible).toBe(false); // Cleric only
    expect(wish.eligible).toBe(false); // Level 9 exceeds Lv5 Wizard max slot Lv3
  });

  it('allows DM to grant ANY spell regardless of class or level', () => {
    const fighter = makeFighterLv1();
    const fireball = SRD_SPELLS.find((s) => s.name === 'Fireball')!;
    const granted = grantSpellAsDm(fighter, fireball, { alwaysPrepared: true, freeUsesMax: 1 });
    expect(granted.spells.some((s) => s.name === 'Fireball' && s.grantedByDm === true)).toBe(true);
  });

  it('computes accurate spell slot pools for casters', () => {
    expect(getSpellSlotsForClassLevels([{ className: 'Wizard', level: 5, hitDie: 6 }])).toEqual([
      { level: 1, max: 4, current: 4 },
      { level: 2, max: 3, current: 3 },
      { level: 3, max: 2, current: 2 },
    ]);
  });
});

describe('Strict Feat Prerequisites & DM Grant Override', () => {
  it('validates level, ability, spellcasting, and race prerequisites', () => {
    const fighterLv1 = makeFighterLv1();
    const wizardLv5 = makeWizardLv5();
    const warCaster2024 = SRD_FEATS.find((f) => f.id === 'feat-war-caster-2024')!;
    const elvenAcc = SRD_FEATS.find((f) => f.id === 'feat-elven-accuracy')!;
    const epicBoon = SRD_FEATS.find((f) => f.id === 'feat-boon-combat-prowess')!;

    expect(evaluateFeatPrerequisites(fighterLv1, warCaster2024).eligible).toBe(false);
    expect(evaluateFeatPrerequisites(wizardLv5, warCaster2024).eligible).toBe(true);
    expect(evaluateFeatPrerequisites(wizardLv5, elvenAcc).eligible).toBe(true);
    expect(evaluateFeatPrerequisites(fighterLv1, elvenAcc).eligible).toBe(false);
    expect(evaluateFeatPrerequisites(wizardLv5, epicBoon).eligible).toBe(false);
  });

  it('DM Grant bypasses prerequisites and applies mechanical bonuses (Tough +2 HP/lvl)', () => {
    const fighterLv1 = makeFighterLv1();
    const tough = SRD_FEATS.find((f) => f.id === 'feat-tough-2024')!;
    const withTough = applyFeatToActor(fighterLv1, tough, { grantedByDm: true });
    expect(withTough.maxHp).toBe(fighterLv1.maxHp + 2 * fighterLv1.level);

    const boon = SRD_FEATS.find((f) => f.id === 'feat-boon-combat-prowess')!;
    const granted = applyFeatToActor(fighterLv1, boon, { grantedByDm: true });
    expect(granted.feats.some((f) => f.name === boon.name && f.grantedByDm === true)).toBe(true);
    expect(granted.abilities.str).toBe(fighterLv1.abilities.str + 1);
  });
});

describe('Inventory, AC, Attunement & Shop', () => {
  it('computes AC from armor + shield + attuned Cloak of Protection and enforces 3 attunement slots', () => {
    let fighter = makeFighterLv1();
    expect(fighter.ac).toBe(18); // Chain Mail 16 + Shield 2

    const cloak = item5eToInventory(SRD_ITEMS.find((i) => i.name === 'Cloak of Protection')!);
    fighter = { ...fighter, inventory: [...fighter.inventory, cloak] };
    const attunedRes = toggleAttuneItem(fighter, cloak.instanceId);
    expect(attunedRes.error).toBeUndefined();
    expect(attunedRes.actor.ac).toBe(19);

    // Fill 3rd attunement slot and ensure 4th is rejected
    const ring = item5eToInventory(SRD_ITEMS.find((i) => i.name === 'Ring of Protection')!);
    const gauntlets = item5eToInventory(SRD_ITEMS.find((i) => i.name === 'Gauntlets of Ogre Power')!);
    const amulet = item5eToInventory(SRD_ITEMS.find((i) => i.name === 'Amulet of Health')!);
    let a = { ...attunedRes.actor, inventory: [...attunedRes.actor.inventory, ring, gauntlets, amulet] };
    a = toggleAttuneItem(a, ring.instanceId).actor;
    a = toggleAttuneItem(a, gauntlets.instanceId).actor;
    const fourth = toggleAttuneItem(a, amulet.instanceId);
    expect(fourth.error).toBeTruthy();

    // Unequipping shield drops AC by 2
    const shieldItem = a.inventory.find((i) => i.name === 'Shield')!;
    const noShield = toggleEquipItem(a, shieldItem.instanceId);
    expect(noShield.ac).toBe(a.ac - 2);
  });

  it('handles Equipment Shop purchase and consumable charge spending', () => {
    const fighter = makeFighterLv1();
    const potion = SRD_ITEMS.find((i) => i.name === 'Potion of Healing')!;
    const bought = purchaseItem(fighter, potion, 1);
    expect(bought.error).toBeUndefined();
    expect(bought.actor.currency.gp).toBe(50);

    const invPot = bought.actor.inventory.find((i) => i.name === 'Potion of Healing')!;
    const spent = spendChargeOrConsume(bought.actor, invPot.instanceId, 1);
    expect(spent.actor.inventory.some((i) => i.instanceId === invPot.instanceId)).toBe(false);
  });
});

describe('Avrae Virtual Dice Engine', () => {
  it('supports kh, adv, dis, damage types, flags -b/-dc/-d', () => {
    const parsed = parseAvraeCommand('!c perception adv -b 1d4 -dc 15 -t Goblin');
    expect(parsed.commandType).toBe('check');
    expect(parsed.mode).toBe('adv');
    expect(parsed.bonus).toBe('1d4');
    expect(parsed.dc).toBe(15);
    expect(parsed.targetName).toBe('Goblin');

    const roll = rollDiceExpression('4d6kh3', { rng: makeDeterministicRng([1, 5, 6, 4]) });
    expect(roll.total).toBe(15); // drops 1

    const dmgRoll = rollDiceExpression('2d6[fire]+1d4[cold]', { rng: makeDeterministicRng([4, 3, 2]) });
    expect(dmgRoll.damageByType.fire).toBe(7);
    expect(dmgRoll.damageByType.cold).toBe(2);
    expect(dmgRoll.total).toBe(9);

    const fighter = makeFighterLv1();
    const saveRoll = executeAvraeCommand('!s str -dc 15', fighter, makeDeterministicRng([12]));
    expect(saveRoll.total).toBe(17); // 12 + STR(3) + PB(2)
    expect(saveRoll.passed).toBe(true);
  });
});

describe('Combat Automation & Auto-Triggered Saves/Checks', () => {
  it('handles Resistance, Immunity, Temp HP absorption, and auto Concentration prompt', () => {
    const dragon = monsterToActorSheet(SRD_MONSTERS.find((m) => m.name === 'Young Red Dragon')!);
    const fireHit = applyDamageToActor(dragon, 40, 'fire');
    expect(fireHit.calc.final).toBe(0); // Immune to fire

    const wiz = {
      ...makeWizardLv5(),
      tempHp: 5,
      hp: 30,
      concentratingOn: { spellName: 'Hold Person' },
    };
    const res = applyDamageToActor(wiz, 27, 'slashing');
    expect(res.calc.tempHpAbsorbed).toBe(5);
    expect(res.calc.newHp).toBe(8);
    expect(res.concentrationPrompt).toBeDefined();
    expect(res.concentrationPrompt!.dc).toBe(13); // max(10, floor(27/2))
  });

  it('auto-triggers Saving Throw after Dire Wolf Bite lands', () => {
    const wolf = monsterToActorSheet(SRD_MONSTERS.find((m) => m.name === 'Dire Wolf')!);
    const fighter = makeFighterLv1();
    const bite = wolf.actions.find((a) => a.name === 'Bite')!;
    const res = resolveAttackAction(wolf, fighter, 'tok-f', bite, { rng: makeDeterministicRng([16, 4, 3]) });
    expect(res.log.attackSummary?.hit).toBe(true);
    expect(res.autoPrompts.length).toBe(1);
    expect(res.autoPrompts[0].ability).toBe('str');
    expect(res.autoPrompts[0].dc).toBe(13);
    expect(res.autoPrompts[0].conditionOnFail).toBe('Prone');

    const rolled = rollTargetInPrompt(res.autoPrompts[0], 'tok-f', fighter, makeDeterministicRng([3]));
    expect(rolled.targets[0].passed).toBe(false);
    expect(rolled.targets[0].conditionToApply).toBe('Prone');
  });

  it('auto-triggers AoE Spell Save with half damage on success', () => {
    const wizard = makeWizardLv5();
    const goblin = monsterToActorSheet(SRD_MONSTERS.find((m) => m.name === 'Goblin')!);
    const fireball = wizard.spells.find((s) => s.name === 'Fireball')!;
    const res = resolveSpellCast(wizard, fireball, [{ tokenId: 'tok-g', actor: goblin }], {
      rng: makeDeterministicRng([4, 4, 4, 4, 4, 4, 4, 4]), // 32 dmg
    });
    expect(res.pendingPrompt).toBeDefined();
    expect(res.pendingPrompt!.rolledDamage).toBe(32);

    const saved = rollTargetInPrompt(res.pendingPrompt!, 'tok-g', goblin, makeDeterministicRng([19]));
    expect(saved.targets[0].passed).toBe(true);
    expect(saved.targets[0].damageToApply).toBe(16); // half on save
  });

  it('generates recharge & death save prompts on turn transition', () => {
    const dragon = monsterToActorSheet(SRD_MONSTERS.find((m) => m.name === 'Young Red Dragon')!);
    const breath = dragon.actions.find((a) => a.name === 'Fire Breath')!;
    breath.uses = { current: 0, max: 1, reset: 'recharge' };
    const startRes = buildTurnTransitionChecks(dragon, 'tok-d', 'start_of_turn', () => 6);
    expect(startRes.rechargedActions.length).toBe(1);

    const downedPc = { ...makeFighterLv1(), hp: 0 };
    const deathRes = buildTurnTransitionChecks(downedPc, 'tok-f', 'start_of_turn');
    expect(deathRes.prompts.some((p) => p.checkType === 'death_save')).toBe(true);
  });

  it('heals cleanly and clears Unconscious at >0 HP', () => {
    const downed = { ...makeFighterLv1(), hp: 0, conditions: [{ name: 'Unconscious' }] };
    const healed = applyHealToActor(downed, 10);
    expect(healed.hp).toBe(10);
    expect(healed.conditions.some((c) => c.name === 'Unconscious')).toBe(false);
  });
});

describe('Charactermancer, Polymorph, Pause & Metadata Budget', () => {
  it('calculates Point Buy costs and transforms/restores via Polymorpher', () => {
    expect(calculatePointBuySpent({ str: 15, dex: 14, con: 13, int: 12, wis: 10, cha: 8 })).toBe(27);
    const wiz = makeWizardLv5();
    const bear = SRD_MONSTERS.find((m) => m.name === 'Brown Bear')!;
    const poly = applyPolymorph(wiz, bear, 'wild_shape');
    expect(poly.abilities.str).toBe(bear.abilities.str);
    expect(poly.abilities.int).toBe(wiz.abilities.int); // Wild Shape keeps mental stats
    const restored = restoreTransformation(poly);
    expect(restored.name).toBe(wiz.name);
    expect(restored.abilities.str).toBe(wiz.abilities.str);
  });

  it('Foundry-style Pause locks player tokens, blocks player actions, and restores prior lock states', () => {
    const tokens: SceneTokenItem[] = [
      { id: 'pc1', name: 'Aldric', imageUrl: '', position: { x: 0, y: 0 }, scale: { x: 1, y: 1 }, width: 50, height: 50, layer: 'CHARACTER', visible: true, locked: false, metadata: { kind: 'pc', ownerPlayerId: 'p1' } },
      { id: 'pc2', name: 'AlreadyLocked', imageUrl: '', position: { x: 0, y: 0 }, scale: { x: 1, y: 1 }, width: 50, height: 50, layer: 'CHARACTER', visible: true, locked: true, metadata: { kind: 'pc', ownerPlayerId: 'p2' } },
      { id: 'npc1', name: 'Goblin', imageUrl: '', position: { x: 0, y: 0 }, scale: { x: 1, y: 1 }, width: 50, height: 50, layer: 'CHARACTER', visible: true, locked: false, metadata: { kind: 'npc' } },
    ];
    const paused = togglePauseState(DEFAULT_ROOM_SETTINGS, tokens, 'GM');
    expect(paused.settings.paused).toBe(true);
    expect(paused.tokens.find((t) => t.id === 'pc1')?.locked).toBe(true);
    expect(paused.tokens.find((t) => t.id === 'npc1')?.locked).toBe(false);
    expect(canUserAct(paused.settings, 'PLAYER')).toBe(false);
    expect(canUserAct(paused.settings, 'GM')).toBe(true);

    const resumed = togglePauseState(paused.settings, paused.tokens, 'GM');
    expect(resumed.settings.paused).toBe(false);
    expect(resumed.tokens.find((t) => t.id === 'pc1')?.locked).toBe(false);
    expect(resumed.tokens.find((t) => t.id === 'pc2')?.locked).toBe(true);
  });

  it('compresses ActorSheet with LZ-String safely under 14KB OBR metadata budget', () => {
    const wiz = makeWizardLv5();
    const { payload, byteSize } = encodeActorMetadata(wiz);
    expect(byteSize).toBeLessThan(SAFE_METADATA_BYTES);
    const decoded = decodeActorMetadata(payload);
    expect(decoded?.name).toBe(wiz.name);
    expect(decoded?.spells[0].name).toBe('Fireball');
  });
});

import {
  validateRoomMetadataBudget,
  measureJsonBytes,
  ROOM_META_HARD_LIMIT_BYTES,
} from '../obr/metadata';
import { canEditActor, canUseGmMenu, getSheetAccessLevel } from '../rules/permissions';
import { computeTokenOverlayPlan, diffOverlayPlans } from '../obr/localOverlayRenderer';
import { getHostedTokenUrl, resolveTokenTypeKey } from '../obr/svgTokenGenerator';
import { createInitialScenes } from '../store/useAppStore';

describe('v1.1.0 Owlbear Rodeo Live Architecture & Compliance', () => {
  it('enforces shared 16 KB Room Metadata quota guard (warn > 8 KB, block > 12 KB)', () => {
    const ok = validateRoomMetadataBudget(DEFAULT_ROOM_SETTINGS);
    expect(ok.status).toBe('ok');
    expect(ok.bytes).toBeLessThan(2048);

    const warn = validateRoomMetadataBudget(DEFAULT_ROOM_SETTINGS, 9 * 1024);
    expect(warn.status).toBe('warn');

    const exceeded = validateRoomMetadataBudget(DEFAULT_ROOM_SETTINGS, ROOM_META_HARD_LIMIT_BYTES);
    expect(exceeded.status).toBe('exceeded');
    expect(exceeded.error).toBeTruthy();
    expect(measureJsonBytes({ hello: 'world' })).toBeGreaterThan(10);
  });

  it('enforces strict GM/Player permissions and protected enemy sheets', () => {
    const pcAldric = { kind: 'pc' as const, ownerPlayerId: 'player-aldric' };
    const pcLyra = { kind: 'pc' as const, ownerPlayerId: 'player-lyra' };
    const enemy = { kind: 'npc' as const, ownerPlayerId: undefined };

    expect(canUseGmMenu('GM')).toBe(true);
    expect(canUseGmMenu('PLAYER')).toBe(false);

    expect(canEditActor(enemy, 'GM', 'GM', true)).toBe(true);
    expect(canEditActor(pcAldric, 'PLAYER', 'player-aldric', false)).toBe(true);
    expect(canEditActor(pcAldric, 'PLAYER', 'player-aldric', true)).toBe(false);
    expect(canEditActor(pcLyra, 'PLAYER', 'player-aldric', false)).toBe(false);
    expect(canEditActor(enemy, 'PLAYER', 'player-aldric', false)).toBe(false);

    expect(getSheetAccessLevel(enemy, 'GM', 'GM')).toBe('full');
    expect(getSheetAccessLevel(enemy, 'PLAYER', 'player-aldric')).toBe('protected');
    expect(getSheetAccessLevel(pcLyra, 'PLAYER', 'player-aldric')).toBe('readonly');
    expect(getSheetAccessLevel(pcAldric, 'PLAYER', 'player-aldric')).toBe('full');
  });

  it('computes per-client local overlays (GM exact vs Player Mode A/B/C) and diffs unchanged tokens to 0 writes', () => {
    const scenes = createInitialScenes();
    const s1 = scenes['scene-dragon-lair'];
    const gmPlan = computeTokenOverlayPlan(s1.tokens, s1.actors, {
      role: 'GM',
      visibilityMode: 'missing_health',
      activeTurnTokenId: 'tok-aldric',
      myTargets: ['tok-goblin'],
    });
    expect(gmPlan['tok-goblin'].showAc).toBe(true);
    expect(gmPlan['tok-goblin'].hpLabel).toContain('/21');
    expect(gmPlan['tok-goblin'].isTargeted).toBe(true);

    const playerPlan = computeTokenOverlayPlan(s1.tokens, s1.actors, {
      role: 'PLAYER',
      visibilityMode: 'missing_health',
      activeTurnTokenId: 'tok-aldric',
      myTargets: [],
    });
    expect(playerPlan['tok-goblin'].showAc).toBe(false);
    expect(playerPlan['tok-goblin'].hpLabel).toBe('-7');
    expect(playerPlan['tok-goblin'].isTargeted).toBe(false);

    const noDiff = diffOverlayPlans(gmPlan, gmPlan);
    expect(noDiff.changedCount).toBe(0);
    const oneDiff = diffOverlayPlans(gmPlan, {
      ...gmPlan,
      'tok-goblin': { ...gmPlan['tok-goblin'], signature: 'changed' },
    });
    expect(oneDiff.toUpdateIds).toEqual(['tok-goblin']);
  });

  it('isolates Scene 1, Scene 2, and Empty Scene cleanly', () => {
    const scenes = createInitialScenes();
    expect(scenes['scene-dragon-lair'].ready).toBe(true);
    expect(scenes['scene-tavern-ambush'].ready).toBe(true);
    expect(scenes['scene-empty'].ready).toBe(false);
    expect(scenes['scene-dragon-lair'].combat.round).not.toBe(scenes['scene-tavern-ambush'].combat.round);
    expect(scenes['scene-empty'].tokens.length).toBe(0);
  });

  it('resolves static hosted PNG token URLs, infers raster MIME types, and awaits spawnMonsterToken', async () => {
    const { inferImageMime } = await import('../obr/svgTokenGenerator');
    const { useAppStore } = await import('../store/useAppStore');
    expect(resolveTokenTypeKey('Dragon')).toBe('dragon');
    expect(resolveTokenTypeKey('Humanoid', true)).toBe('pc');
    expect(resolveTokenTypeKey('Unknown Alien')).toBe('default');
    const url = getHostedTokenUrl('Young Red Dragon', false, '/owlbear-plutonium/');
    expect(url).toContain('/owlbear-plutonium/tokens/dragon.png');
    expect(inferImageMime('https://example.com/a.webp?v=1')).toBe('image/webp');
    expect(inferImageMime('https://example.com/a.png')).toBe('image/png');
    expect(inferImageMime('https://example.com/a.jpg')).toBe('image/jpeg');
    expect(inferImageMime('https://example.com/a.jpeg')).toBe('image/jpeg');
    expect(inferImageMime('https://example.com/a.gif')).toBe('image/gif');
    expect(inferImageMime('https://example.com/a.svg')).toBe('image/png');

    useAppStore.getState().switchScene('scene-dragon-lair');
    const prevCount = useAppStore.getState().tokens.length;
    const res = await useAppStore.getState().spawnMonsterToken(SRD_MONSTERS[0], { count: 2 });
    expect(res.ok).toBe(true);
    expect(res.ids).toHaveLength(2);
    expect(useAppStore.getState().tokens.length).toBe(prevCount + 2);
  });
});

import { zipSync, strToU8 } from 'fflate';
import {
  detectEdition,
  extractActionAutomation,
  resolve5eCopies,
  parseFull5eToolsDataset,
} from '../data/deepParser5e';
import {
  OPEN5E_CATALOG,
  normalizeOpen5eMonster,
  normalizeOpen5eSpell,
  normalizeOpen5eMagicItem,
} from '../data/open5eLoader';
import {
  importLocal5eToolsFiles,
  exportCampaignBookPack,
  importCampaignBookPack,
} from '../data/multiBookLoader';
import { db, listInstalledBooks, uninstallBookBySource } from '../data/db';

describe('v1.2.0 Book Shelf, Deep 5e.tools Parser, Open5e & Multi-Book Loader', () => {
  it('detects 2014 / 2024 / homebrew editions accurately', () => {
    expect(detectEdition('XPHB')).toBe('2024');
    expect(detectEdition('XMM')).toBe('2024');
    expect(detectEdition('XDMG')).toBe('2024');
    expect(detectEdition('PHB')).toBe('2014');
    expect(detectEdition('XGE')).toBe('2014');
    expect(detectEdition('MM')).toBe('2014');
    expect(detectEdition('HB-TEST', true)).toBe('homebrew');
  });

  it('extracts deep combat automation from 5e.tools tags (attack, secondary dmg, save, AoE, recharge, auto-trigger, multiattack)', () => {
    const bite = extractActionAutomation(
      'Venomous Bite',
      '{@atk mw} {@hit 7} to hit, reach 5 ft., one target. Hit: 11 ({@damage 2d6+4}) slashing damage plus 3 ({@damage 1d6}) fire damage. The target must succeed on a {@dc 14} Constitution saving throw or be {@condition poisoned} for 1 minute. A creature can repeat the saving throw at the end of each of its turns.',
      ['Multiattack', 'Venomous Bite', 'Claw']
    );
    expect(bite.attackType).toBe('melee');
    expect(bite.attackBonus).toBe(7);
    expect(bite.damageDice).toBe('2d6+4');
    expect(bite.damageType).toBe('slashing');
    expect(bite.secondaryDamageDice).toBe('1d6');
    expect(bite.secondaryDamageType).toBe('fire');
    expect(bite.autoTriggers?.[0]).toMatchObject({
      timing: 'on_hit',
      ability: 'con',
      dc: 14,
      conditionOnFail: 'Poisoned',
      repeatSaveEndOfTurn: true,
    });

    const breath = extractActionAutomation(
      'Shadow Breath (Recharge 5-6)',
      'The dragon exhales shadow flame in a 30-foot cone. Each creature in that area must make a {@dc 17} Dexterity saving throw, taking 56 ({@damage 16d6}) fire damage on a failed save, or half as much damage on a successful one.'
    );
    expect(breath.recharge).toBe('5-6');
    expect(breath.uses?.reset).toBe('recharge');
    expect(breath.saveAbility).toBe('dex');
    expect(breath.saveDc).toBe(17);
    expect(breath.halfOnSave).toBe(true);
    expect(breath.damageDice).toBe('16d6');
    expect(breath.aoe).toEqual({ shape: 'cone', sizeFt: 30 });

    const multi = extractActionAutomation(
      'Multiattack',
      'The drake makes one Bite attack and two Claw attacks.',
      ['Multiattack', 'Bite', 'Claw']
    );
    expect(multi.multiattackRefs).toEqual(['Bite', 'Claw', 'Claw']);
  });

  it('resolves 5e.tools _copy inheritance and _mod.action appendArr/replaceArr', () => {
    const resolved = resolve5eCopies([
      {
        name: 'Base Drake',
        source: 'TST',
        ac: [15],
        hp: { average: 60, formula: '8d8+24' },
        action: [
          { name: 'Bite', entries: ['{@atk mw} {@hit 5} to hit. Hit: 7 ({@damage 1d8+3}) piercing damage.'] },
        ],
      },
      {
        name: 'Shadow Drake',
        source: 'TST',
        _copy: {
          name: 'Base Drake',
          source: 'TST',
          _mod: {
            action: [
              { mode: 'replaceArr', replace: 'Bite', items: { name: 'Shadow Bite', entries: ['{@atk mw} {@hit 7} to hit. Hit: 10 ({@damage 2d6+3}) necrotic damage.'] } },
              { mode: 'appendArr', items: { name: 'Tail Whip', entries: ['{@atk mw} {@hit 6} to hit. Hit: 8 ({@damage 1d10+3}) bludgeoning damage.'] } },
            ],
          },
        },
      },
    ]);
    const variant = resolved.find((r) => r.name === 'Shadow Drake')!;
    expect(variant.ac).toEqual([15]);
    expect((variant.action as { name: string }[]).map((a) => a.name)).toEqual(['Shadow Bite', 'Tail Whip']);
    expect(variant._copy).toBeUndefined();
  });

  it('parses full 5e.tools bundle across monsters, spells w/ sources.json, items, feats, optionalfeatures, tables & conditions', () => {
    const res = parseFull5eToolsDataset(
      {
        monster: [
          {
            name: 'Ash Goblin',
            source: 'HBK',
            size: ['S'],
            type: 'humanoid',
            ac: [{ ac: 14 }],
            hp: { average: 12, formula: '3d6+2' },
            str: 8, dex: 14, con: 12, int: 10, wis: 8, cha: 8,
            cr: '1/2',
            action: [{ name: 'Scimitar', entries: ['{@atk mw} {@hit 4} to hit. Hit: 5 ({@damage 1d6+2}) slashing damage.'] }],
          },
        ],
        spell: [
          {
            name: 'Arcane Nova',
            source: 'HBK',
            level: 3,
            school: 'V',
            time: [{ number: 1, unit: 'action' }],
            range: { type: 'point', distance: { type: 'feet', amount: 120 } },
            components: { v: true, s: true },
            duration: [{ type: 'instant' }],
            savingThrow: ['dexterity'],
            entries: ['A 20-foot-radius sphere erupts. Each creature takes {@damage 6d6} force damage on a failed save, or half as much damage on a successful one.'],
          },
        ],
        item: [
          { name: 'Ring of Sparks', source: 'HBK', type: 'RG', rarity: 'uncommon', reqAttune: true, value: 50000, weight: 0.1, entries: ['Adds +1 to AC while attuned.'] },
        ],
        feat: [
          { name: 'War Mage Training', source: 'HBK', prerequisite: [{ level: 4, spellcasting: true }], entries: ['You gain advantage on concentration saves.'] },
        ],
        optionalfeature: [
          { name: 'Agonizing Blast', source: 'HBK', featureType: ['EI'], prerequisite: [{ spell: ['eldritch blast'] }], entries: ['Add CHA modifier to Eldritch Blast damage.'] },
        ],
        table: [
          { name: 'Random Trinkets', source: 'HBK', colLabels: ['d4', 'Trinket'], rows: [['1', 'Brass key'], ['2', 'Glass eye']] },
        ],
        condition: [
          { name: 'Scorched', source: 'HBK', entries: ['Take 1d4 fire damage at the start of your turn.'] },
        ],
      },
      {
        spellSourcesMap: {
          HBK: { 'Arcane Nova': { class: [{ name: 'Wizard' }, { name: 'Sorcerer' }] } },
        },
      }
    );

    expect(res.entities.some((e) => e.category === 'monster' && e.name === 'Ash Goblin')).toBe(true);
    const sp = res.entities.find((e) => e.category === 'spell' && e.name === 'Arcane Nova');
    expect(sp && sp.category === 'spell' ? sp.classes : []).toEqual(expect.arrayContaining(['Wizard', 'Sorcerer']));
    expect(res.entities.some((e) => e.category === 'item' && e.name === 'Ring of Sparks' && e.reqAttune)).toBe(true);
    const ft = res.entities.find((e) => e.category === 'feat' && e.name === 'War Mage Training');
    expect(ft && ft.category === 'feat' ? ft.prerequisite?.spellcasting : false).toBe(true);
    expect(res.entities.some((e) => e.category === 'optionalfeature' && e.name === 'Agonizing Blast')).toBe(true);
    expect(res.entities.some((e) => e.category === 'table' && e.name === 'Random Trinkets')).toBe(true);
    expect(res.entities.some((e) => e.category === 'condition' && e.name === 'Scorched')).toBe(true);
  });

  it('normalizes Open5e monsters, spells, and magic items with catalog of 17 open-license books', () => {
    expect(OPEN5E_CATALOG.length).toBe(17);

    const m = normalizeOpen5eMonster(
      {
        name: 'Test Aboleth',
        size: 'Large',
        type: 'aberration',
        armor_class: 17,
        hit_points: 135,
        hit_dice: '18d10+36',
        strength: 21, dexterity: 9, constitution: 15, intelligence: 18, wisdom: 15, charisma: 18,
        challenge_rating: '10',
        actions: [
          { name: 'Multiattack', desc: 'The aboleth makes three tentacle attacks.' },
          { name: 'Tentacle', desc: 'Melee Weapon Attack: +9 to hit, reach 10 ft., one target. Hit: 12 (2d6 + 5) bludgeoning damage.' },
        ],
      },
      'WOTC-SRD'
    );
    expect(m.actions[0].multiattackRefs).toEqual(['Tentacle', 'Tentacle', 'Tentacle']);
    expect(m.actions[1].attackBonus).toBe(9);
    expect(m.actions[1].damageDice).toBe('2d6+5');

    const sp = normalizeOpen5eSpell(
      {
        name: 'Test Fireball',
        level_int: 3,
        school: 'Evocation',
        casting_time: '1 action',
        range: '150 feet',
        components: 'V, S, M',
        duration: 'Instantaneous',
        dnd_class: 'Sorcerer, Wizard',
        desc: 'Each creature in a 20-foot-radius sphere must make a Dexterity saving throw. A target takes 8d6 fire damage on a failed save, or half as much damage on a successful one.',
      },
      'WOTC-SRD'
    );
    expect(sp.classes).toEqual(expect.arrayContaining(['Sorcerer', 'Wizard']));
    expect(sp.saveAbility).toBe('dex');
    expect(sp.halfOnSave).toBe(true);
    expect(sp.aoe).toEqual({ shape: 'sphere', sizeFt: 20 });

    const mi = normalizeOpen5eMagicItem(
      {
        name: 'Cloak of Testing',
        type: 'Wondrous item',
        rarity: 'uncommon',
        requires_attunement: 'requires attunement',
        desc: 'You gain a +1 bonus to AC and saving throws.',
      },
      'WOTC-SRD'
    );
    expect(mi.reqAttune).toBe(true);
    expect(mi.rarity).toBe('uncommon');
  });

  it('imports in-memory 5e.tools .zip via fflate and round-trips Campaign Book Pack in IndexedDB', async () => {
    const zipBytes = zipSync({
      'data/bestiary/bestiary-ztest.json': strToU8(
        JSON.stringify({
          monster: [
            {
              name: 'Zip Slime',
              source: 'ZTEST',
              size: ['M'],
              type: 'ooze',
              ac: [8],
              hp: { average: 22, formula: '3d8+9' },
              str: 12, dex: 6, con: 16, int: 1, wis: 6, cha: 2,
              cr: '1',
              action: [{ name: 'Pseudopod', entries: ['{@atk mw} {@hit 3} to hit. Hit: 4 ({@damage 1d6+1}) bludgeoning damage.'] }],
            },
          ],
        })
      ),
      'data/spells/sources.json': strToU8(
        JSON.stringify({ ZTEST: { 'Zip Bolt': { class: [{ name: 'Wizard' }] } } })
      ),
      'data/spells/spells-ztest.json': strToU8(
        JSON.stringify({
          spell: [
            {
              name: 'Zip Bolt',
              source: 'ZTEST',
              level: 1,
              school: 'V',
              time: [{ number: 1, unit: 'action' }],
              range: { type: 'point', distance: { type: 'feet', amount: 60 } },
              components: { v: true },
              duration: [{ type: 'instant' }],
              entries: ['Deals {@damage 2d6} lightning damage.'],
            },
          ],
        })
      ),
      'data/optionalfeatures.json': strToU8(
        JSON.stringify({
          optionalfeature: [
            { name: 'Zip Invocation', source: 'ZTEST', featureType: ['EI'], entries: ['Test invocation entry.'] },
          ],
        })
      ),
    });

    const imported = await importLocal5eToolsFiles([{ name: 'test_5etools.zip', bytes: zipBytes }]);
    expect(imported.error).toBeUndefined();
    expect(imported.totalCount).toBe(3);
    expect(imported.books.some((b) => b.sourceCode === 'ZTEST')).toBe(true);

    const exportedJson = await exportCampaignBookPack(['ZTEST']);
    await uninstallBookBySource('ZTEST');
    expect((await db.entities.where('source').equals('ZTEST').count())).toBe(0);

    const reimported = await importCampaignBookPack(exportedJson);
    expect(reimported.totalCount).toBe(3);
    expect((await listInstalledBooks()).some((b) => b.sourceCode === 'ZTEST')).toBe(true);
    expect((await db.entities.where('source').equals('ZTEST').count())).toBe(3);
  });
});

import {
  enrichFeatAutomation,
  enrichMagicItemAutomation,
  enrichSpeciesAutomation,
} from '../data/automationParsers';
import { reparseInstalledBooks, toStoredEntity } from '../data/db';
import {
  getInitiativeModifier,
  hasAdvantageOn,
  resetActorResources,
  tickActiveEffectsRound,
} from '../rules/actorMath';
import { COMPACT_METADATA_TARGET_BYTES } from '../obr/metadata';

describe('v1.3.0 Unified Automation Core, Species, Feats & Magic Items', () => {
  it('applies dual 2014 vs 2024 Dragonborn, Dwarf, Elf, Gnome, Halfling, Orc, Goliath & Aasimar automation', () => {
    const fighter = SRD_CLASSES.find((c) => c.className === 'Fighter')!;
    const bg = SRD_BACKGROUNDS[0];
    const baseAbilities = { str: 14, dex: 14, con: 14, int: 10, wis: 10, cha: 10 };

    // Dragonborn 2024 (PB/LR, 2d10 at Lv5) vs 2014 (1/SR, 2d6 at Lv5)
    const db24 = buildCharacterFromWizard({
      name: 'Pyra24', level: 5, classDef: fighter, raceDef: SRD_RACES.find((r) => r.id === 'race-dragonborn-2024')!,
      speciesAncestry: 'red', bgDef: bg, abilities: baseAbilities, selectedSpellDefs: [], selectedFeatDefs: [], selectedItemDefs: [],
      startingGoldGp: 50, edition: '2024',
    });
    expect(db24.resist).toContain('fire');
    expect(db24.resources?.find((r) => r.id === 'res-breath_weapon')?.max).toBe(3);
    expect(db24.resources?.find((r) => r.id === 'res-breath_weapon')?.reset).toBe('long_rest');
    expect(db24.actions.find((a) => a.id === 'sp-breath-weapon')?.damageDice).toBe('2d10');

    const db14 = buildCharacterFromWizard({
      name: 'Pyra14', level: 5, classDef: fighter, raceDef: SRD_RACES.find((r) => r.id === 'race-dragonborn-2014')!,
      speciesAncestry: 'red', bgDef: bg, abilities: baseAbilities, selectedSpellDefs: [], selectedFeatDefs: [], selectedItemDefs: [],
      startingGoldGp: 50, edition: '2014',
    });
    expect(db14.resources?.find((r) => r.id === 'res-breath_weapon')?.max).toBe(1);
    expect(db14.resources?.find((r) => r.id === 'res-breath_weapon')?.reset).toBe('short_rest');
    expect(db14.actions.find((a) => a.id === 'sp-breath-weapon')?.damageDice).toBe('2d6');

    // Dwarf (+1 HP/Lv + Poison Resist + save_poison Adv)
    const dwarf = buildCharacterFromWizard({
      name: 'Bruenor', level: 5, classDef: fighter, raceDef: SRD_RACES.find((r) => r.id === 'race-dwarf-2024')!,
      bgDef: bg, abilities: baseAbilities, selectedSpellDefs: [], selectedFeatDefs: [], selectedItemDefs: [],
      startingGoldGp: 50, edition: '2024',
    });
    const human = buildCharacterFromWizard({
      name: 'John', level: 5, classDef: fighter, raceDef: SRD_RACES.find((r) => r.id === 'race-human-2024')!,
      bgDef: bg, abilities: baseAbilities, selectedSpellDefs: [], selectedFeatDefs: [], selectedItemDefs: [],
      startingGoldGp: 50, edition: '2024',
    });
    expect(dwarf.maxHp - human.maxHp).toBe(5);
    expect(dwarf.resist).toContain('poison');
    expect(hasAdvantageOn(dwarf, 'save_poison')).toBe(true);

    // Elf Fey Ancestry & Gnome Cunning
    const elf = buildCharacterFromWizard({
      name: 'Aria', level: 5, classDef: fighter, raceDef: SRD_RACES.find((r) => r.id === 'race-elf-2024')!,
      speciesAncestry: 'high-elf', bgDef: bg, abilities: baseAbilities, selectedSpellDefs: [], selectedFeatDefs: [], selectedItemDefs: [],
      startingGoldGp: 50, edition: '2024',
    });
    expect(hasAdvantageOn(elf, 'save_charmed')).toBe(true);
    expect(elf.spells.some((s) => s.name === 'Misty Step')).toBe(true);

    const gnome = buildCharacterFromWizard({
      name: 'Fizz', level: 5, classDef: fighter, raceDef: SRD_RACES.find((r) => r.id === 'race-gnome-2024')!,
      bgDef: bg, abilities: baseAbilities, selectedSpellDefs: [], selectedFeatDefs: [], selectedItemDefs: [],
      startingGoldGp: 50, edition: '2024',
    });
    expect(hasAdvantageOn(gnome, 'save_magic_mental')).toBe(true);

    // Orc Relentless Endurance ReactionPrompt on lethal damage
    const orc = buildCharacterFromWizard({
      name: 'Korak', level: 5, classDef: fighter, raceDef: SRD_RACES.find((r) => r.id === 'race-orc-2024')!,
      bgDef: bg, abilities: baseAbilities, selectedSpellDefs: [], selectedFeatDefs: [], selectedItemDefs: [],
      startingGoldGp: 50, edition: '2024',
    });
    const lethalRes = applyDamageToActor(orc, 999, 'slashing', { tokenId: 'tok-korak' });
    expect(lethalRes.calc.droppedToZero).toBe(true);
    expect(lethalRes.reactionPrompts.some((r) => r.kind === 'relentless_endurance')).toBe(true);

    // Goliath Stone's Endurance ReactionPrompt on damage
    const goliath = buildCharacterFromWizard({
      name: 'Thrain', level: 5, classDef: fighter, raceDef: SRD_RACES.find((r) => r.id === 'race-goliath-2024')!,
      speciesAncestry: 'stone', bgDef: bg, abilities: baseAbilities, selectedSpellDefs: [], selectedFeatDefs: [], selectedItemDefs: [],
      startingGoldGp: 50, edition: '2024',
    });
    const hitRes = applyDamageToActor(goliath, 12, 'bludgeoning', { tokenId: 'tok-thrain' });
    expect(hitRes.reactionPrompts.some((r) => r.kind === 'stones_endurance')).toBe(true);

    // Aasimar Necrotic/Radiant resist + Healing Hands PBd4
    const aasimar = buildCharacterFromWizard({
      name: 'Sol', level: 5, classDef: fighter, raceDef: SRD_RACES.find((r) => r.id === 'race-aasimar-2024')!,
      bgDef: bg, abilities: baseAbilities, selectedSpellDefs: [], selectedFeatDefs: [], selectedItemDefs: [],
      startingGoldGp: 50, edition: '2024',
    });
    expect(aasimar.resist).toEqual(expect.arrayContaining(['necrotic', 'radiant']));
    expect(aasimar.actions.find((a) => a.id === 'sp-healing-hands')?.healDice).toBe('3d4');
  });

  it('supports Pre-Roll Toggles (GWM 2014 vs 2024, Alert 2014 vs 2024, Lucky Adv, Elven Accuracy 3d20, Halfling Lucky nat 1)', () => {
    const fighter = SRD_CLASSES.find((c) => c.className === 'Fighter')!;
    const bg = SRD_BACKGROUNDS[0];
    const target = monsterToActorSheet(SRD_MONSTERS.find((m) => m.name === 'Goblin Boss')!);
    target.ac = 10;

    // Alert 2024 (+PB) vs Alert 2014 (+5)
    const alert24Pc = buildCharacterFromWizard({
      name: 'A24', level: 5, classDef: fighter, raceDef: SRD_RACES[0], bgDef: bg,
      abilities: { str: 10, dex: 14, con: 12, int: 10, wis: 10, cha: 10 },
      selectedSpellDefs: [], selectedFeatDefs: [SRD_FEATS.find((f) => f.id === 'feat-alert-2024')!],
      selectedItemDefs: [], startingGoldGp: 10, edition: '2024',
    });
    expect(getInitiativeModifier(alert24Pc)).toBe(2 + 3); // DEX +2, PB +3

    const alert14Pc = buildCharacterFromWizard({
      name: 'A14', level: 5, classDef: fighter, raceDef: SRD_RACES[0], bgDef: bg,
      abilities: { str: 10, dex: 14, con: 12, int: 10, wis: 10, cha: 10 },
      selectedSpellDefs: [], selectedFeatDefs: [SRD_FEATS.find((f) => f.id === 'feat-alert-2014')!],
      selectedItemDefs: [], startingGoldGp: 10, edition: '2014',
    });
    expect(getInitiativeModifier(alert14Pc)).toBe(2 + 5); // DEX +2, +5

    // GWM 2014 (-5/+10 toggle)
    const gwm14Pc = buildCharacterFromWizard({
      name: 'G14', level: 5, classDef: fighter, raceDef: SRD_RACES[0], bgDef: bg,
      abilities: { str: 16, dex: 10, con: 14, int: 10, wis: 10, cha: 10 },
      selectedSpellDefs: [], selectedFeatDefs: [SRD_FEATS.find((f) => f.id === 'feat-gwm-2014')!],
      selectedItemDefs: [], startingGoldGp: 10, edition: '2014',
    });
    gwm14Pc.combatToggles = (gwm14Pc.combatToggles || []).map((t) => ({ ...t, enabled: true }));
    const gwmRes = resolveAttackAction(
      gwm14Pc,
      target,
      'tok-t',
      { id: 'gs', name: 'Greatsword', category: 'action', attackType: 'melee', attackBonus: 6, damageDice: '2d6+3', damageType: 'slashing', isHeavyWeapon: true, description: '' },
      { rng: makeDeterministicRng([15, 3, 4]) }
    );
    expect(gwmRes.log.attackSummary?.attackTotal).toBe(15 + 6 - 5);
    expect(gwmRes.log.attackSummary?.damageTotal).toBe(3 + 4 + 3 + 10);

    // GWM 2024 (+PB on Heavy weapon)
    const gwm24Pc = buildCharacterFromWizard({
      name: 'G24', level: 5, classDef: fighter, raceDef: SRD_RACES[0], bgDef: bg,
      abilities: { str: 16, dex: 10, con: 14, int: 10, wis: 10, cha: 10 },
      selectedSpellDefs: [], selectedFeatDefs: [SRD_FEATS.find((f) => f.id === 'feat-great-weapon-master')!],
      selectedItemDefs: [], startingGoldGp: 10, edition: '2024',
    });
    const gwm24Res = resolveAttackAction(
      gwm24Pc,
      target,
      'tok-t',
      { id: 'gs', name: 'Greatsword', category: 'action', attackType: 'melee', attackBonus: 6, damageDice: '2d6+3', damageType: 'slashing', isHeavyWeapon: true, description: '' },
      { rng: makeDeterministicRng([15, 3, 4]) }
    );
    expect(gwm24Res.log.attackSummary?.damageTotal).toBe(3 + 4 + 3 + 3); // +3 PB

    // Lucky (2024) Adv toggle consumes resource & resets toggle; Elven Accuracy upgrades to 3d20
    const elfLucky = buildCharacterFromWizard({
      name: 'EL', level: 5, classDef: fighter, raceDef: SRD_RACES.find((r) => r.id === 'race-elf-2024')!,
      bgDef: bg, abilities: { str: 10, dex: 16, con: 14, int: 10, wis: 10, cha: 10 },
      selectedSpellDefs: [],
      selectedFeatDefs: [
        SRD_FEATS.find((f) => f.id === 'feat-lucky-2024')!,
        SRD_FEATS.find((f) => f.id === 'feat-elven-accuracy')!,
      ],
      selectedItemDefs: [], startingGoldGp: 10, edition: '2024',
    });
    elfLucky.combatToggles = (elfLucky.combatToggles || []).map((t) => ({ ...t, enabled: true }));
    const eaRes = resolveAttackAction(
      elfLucky,
      target,
      'tok-t',
      { id: 'bow', name: 'Shortbow', category: 'action', attackType: 'ranged', attackBonus: 6, damageDice: '1d6+3', damageType: 'piercing', usesFinesseOrMental: true, description: '' },
      { rng: makeDeterministicRng([4, 17, 9, 5]) }
    );
    expect(eaRes.log.roll?.groups[0].dice.length).toBe(3); // 3d20kh1!
    expect(eaRes.consumedResourceIds).toContain('res-lucky');
    expect(eaRes.resetToggleIds).toContain('tog-lucky-adv');

    // Halfling Lucky emits ReactionPrompt on natural 1
    const halfling = buildCharacterFromWizard({
      name: 'Pip', level: 5, classDef: fighter, raceDef: SRD_RACES.find((r) => r.id === 'race-halfling-2024')!,
      bgDef: bg, abilities: { str: 10, dex: 16, con: 14, int: 10, wis: 10, cha: 10 },
      selectedSpellDefs: [], selectedFeatDefs: [], selectedItemDefs: [], startingGoldGp: 10, edition: '2024',
    });
    const nat1Res = resolveAttackAction(
      halfling,
      target,
      'tok-t',
      { id: 'dag', name: 'Dagger', category: 'action', attackType: 'melee', attackBonus: 6, damageDice: '1d4+3', damageType: 'piercing', description: '' },
      { rng: makeDeterministicRng([1]) }
    );
    expect(nat1Res.reactionPrompts.some((r) => r.kind === 'halfling_lucky')).toBe(true);
  });

  it('auto-parses Open5e Magic Items, Feats, and Species and upgrades existing IndexedDB rows via reparseInstalledBooks()', async () => {
    const cloak = enrichMagicItemAutomation({
      id: 'it-cloak-raw', name: 'Cloak of Protection', category: 'item', source: 'WOTC-SRD', edition: '2014',
      itemType: 'magic_item', rarity: 'uncommon', costGp: 350, weightLb: 1, reqAttune: true,
      description: 'You gain a +1 bonus to AC and saving throws while you wear this cloak.',
    });
    expect(cloak.modifiers).toEqual(expect.arrayContaining([{ target: 'ac', value: 1 }, { target: 'save_bonus', value: 1 }]));

    const belt = enrichMagicItemAutomation({
      id: 'it-belt-raw', name: 'Belt of Hill Giant Strength', category: 'item', source: 'WOTC-SRD', edition: '2014',
      itemType: 'magic_item', rarity: 'rare', costGp: 2000, weightLb: 1,
      description: 'While wearing this belt, your Strength score changes to 21.',
    });
    expect(belt.modifiers?.some((m) => m.target === 'str_set' && m.value === 21)).toBe(true);

    const wand = enrichMagicItemAutomation({
      id: 'it-wand-raw', name: 'Wand of Fireballs', category: 'item', source: 'WOTC-SRD', edition: '2014',
      itemType: 'wand', rarity: 'rare', costGp: 2000, weightLb: 1, reqAttune: true,
      description: 'This wand has 7 charges. You can expend 1 or more charges to cast the fireball spell from it. The wand regains 1d6 + 1 expended charges daily at dawn.',
    });
    expect(wand.charges).toMatchObject({ max: 7, recharge: '1d6+1 dawn', linkedSpell: 'Fireball' });

    const potion = enrichMagicItemAutomation({
      id: 'it-pot-raw', name: 'Potion of Greater Healing', category: 'item', source: 'WOTC-SRD', edition: '2014',
      itemType: 'potion', rarity: 'uncommon', costGp: 150, weightLb: 0.5,
      description: 'You regain 4d4 + 4 hit points when you drink this potion.',
    });
    expect(potion.consumableEffect?.healDice).toBe('4d4+4');

    const rawSpecies = enrichSpeciesAutomation({
      id: 'rc-raw-dw', name: 'Deep Dwarf', category: 'race', source: 'O5E-TEST', edition: '2014',
      size: 'M', speed: 25, traits: [], languages: ['Common'],
      description: 'Dwarven Resilience: You have advantage on saving throws against poison, and resistance to poison damage. Darkvision 60 feet.',
    });
    expect(rawSpecies.resist).toContain('poison');
    expect(rawSpecies.darkvision).toBe(60);

    const rawFeat = enrichFeatAutomation({
      id: 'ft-raw-gwm', name: 'Great Weapon Master', category: 'feat', source: 'O5E-TEST', edition: '2014',
      featCategory: 'General', prerequisite: { text: 'Strength 13 or higher' }, description: 'Take -5/+10 on heavy melee attacks.',
    });
    expect(rawFeat.prerequisite?.abilities?.str).toBe(13);
    expect(rawFeat.toggles?.some((t) => t.kind === 'gwm_2014')).toBe(true);

    // Put raw un-enriched item into IndexedDB and verify reparseInstalledBooks() upgrades it
    await db.entities.put(
      toStoredEntity({
        id: 'it-reparse-test', name: 'Ring of Protection', category: 'item', source: 'O5E-REPARSE', edition: '2014',
        itemType: 'ring', rarity: 'rare', costGp: 2000, weightLb: 0,
        description: 'You gain a +1 bonus to AC and saving throws while wearing this ring.',
      })
    );
    const rep = await reparseInstalledBooks();
    expect(rep.upgraded).toBeGreaterThanOrEqual(1);
    const upgraded = await db.entities.get('it-reparse-test');
    expect(upgraded && upgraded.category === 'item' && upgraded.modifiers?.some((m) => m.target === 'ac' && m.value === 1)).toBe(true);
  });

  it('resets SR/LR resources & dawn charges and ticks round-based ActiveEffect durations', () => {
    const actor = {
      ...makeFighterLv1(),
      proficiencyBonus: 3,
      resources: [
        { id: 'r1', name: 'SR Res', source: 'test', current: 0, max: 1, reset: 'short_rest' as const },
        { id: 'r2', name: 'LR Res', source: 'test', current: 0, max: 2, scaleWithPb: true, reset: 'long_rest' as const },
      ],
      inventory: [
        { instanceId: 'w1', itemId: 'wand', name: 'Wand', itemType: 'wand' as const, rarity: 'rare' as const, quantity: 1, weightLb: 1, costGp: 100, equipped: true, attuned: true, chargesCurrent: 1, chargesMax: 7, recharge: '1d6+1 dawn' },
      ],
      activeEffects: [
        { id: 'e1', name: 'Shield', source: 'spell', durationRounds: 1, enabled: true, modifiers: [{ target: 'ac' as const, value: 5 }] },
        { id: 'e2', name: 'Bless', source: 'spell', durationRounds: 3, enabled: true, modifiers: [{ target: 'attack_bonus' as const, value: '+1d4' }] },
      ],
    };

    const ticked = tickActiveEffectsRound(actor);
    expect(ticked.activeEffects.map((e) => e.name)).toEqual(['Bless']);
    expect(ticked.activeEffects[0].durationRounds).toBe(2);

    const afterSr = resetActorResources(actor, 'short_rest');
    expect(afterSr.resources?.find((r) => r.id === 'r1')?.current).toBe(1);
    expect(afterSr.resources?.find((r) => r.id === 'r2')?.current).toBe(0);

    const afterLr = resetActorResources(afterSr, 'long_rest');
    expect(afterLr.resources?.find((r) => r.id === 'r2')?.current).toBe(3); // scaled with PB=3!
    expect(afterLr.inventory[0].chargesCurrent).toBe(7); // dawn recharged!
  });

  it('keeps heavily loaded v1.3.0 PC ActorSheet strictly under 10 KB via compact encoding while preserving all mechanics', () => {
    // High-entropy deterministic LCG text so LZ-String genuinely exceeds 10 KB (~17 KB) before compact trimming
    const mkNoise = (seed: number, len = 1800) => {
      let x = (seed * 2654435761) >>> 0;
      let s = '';
      for (let i = 0; i < len; i++) {
        x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
        s += String.fromCharCode(65 + (x % 26));
      }
      return s;
    };
    const loaded = {
      ...makeWizardLv5(),
      notes: mkNoise(1, 2000),
      actions: Array.from({ length: 12 }, (_, i) => ({
        id: `a-${i}`,
        name: `Action ${i}`,
        category: 'action' as const,
        attackBonus: 7,
        damageDice: '2d6+4',
        damageType: 'fire' as const,
        description: mkNoise(i + 10, 1800),
      })),
      resources: [
        { id: 'res-breath_weapon', name: 'Breath Weapon', source: 'Species', current: 3, max: 3, reset: 'long_rest' as const, scaleWithPb: true },
      ],
      combatToggles: [
        { id: 'tog-gwm-2014', label: 'GWM (-5/+10)', source: 'Feat', kind: 'gwm_2014' as const, attackDelta: -5, damageDelta: 10, enabled: true },
      ],
    };
    const encoded = encodeActorMetadata(loaded);
    expect(encoded.trimmed).toBe(true);
    expect(encoded.byteSize).toBeLessThan(COMPACT_METADATA_TARGET_BYTES);
    const decoded = decodeActorMetadata(encoded.payload)!;
    expect(decoded.resources?.[0].current).toBe(3);
    expect(decoded.combatToggles?.[0].enabled).toBe(true);
    expect(decoded.actions[0].attackBonus).toBe(7);
  });
});

describe('v1.4.0 Official 5e.tools Source Registry & Master Automation Engine', () => {
  it('classifies 2014 vs 2024–2026 official 5e.tools sources accurately and resolves full titles', async () => {
    const { is2024SourceCode, getOfficialBookTitle } = await import('../data/sourceRegistry');
    const { detectEdition } = await import('../data/deepParser5e');

    for (const code of ['FRHoF', 'FRAiF', 'EFA', 'AU', 'WoW', 'RHW', 'XPHB', 'XDMG', 'XMM', 'DrDe-DaS']) {
      expect(is2024SourceCode(code), `${code} should be 2024`).toBe(true);
      expect(detectEdition(code)).toBe('2024');
    }
    for (const code of ['XGE', 'TCE', 'PHB', 'CoS', 'FTD', 'MPMM', 'XMtS']) {
      expect(is2024SourceCode(code), `${code} should be 2014`).toBe(false);
      expect(detectEdition(code)).toBe('2014');
    }
    expect(getOfficialBookTitle('FRHoF')).toBe('Forgotten Realms: Heroes of Faerûn (FRHoF)');
    expect(getOfficialBookTitle('EFA')).toBe('Eberron: Forge of the Artificer (EFA)');
    expect(getOfficialBookTitle('AU')).toBe('Arcana Unleashed (AU)');
    expect(getOfficialBookTitle('CoS')).toBe('Curse of Strahd (CoS)');
  });

  it('rolls bonus damage dice from toggles, ActiveEffects, and weapon extra damage with crit doubling', async () => {
    const { recalculateActorAc } = await import('../rules/inventoryEngine');
    const attacker = {
      ...makeFighterLv1(),
      ac: 16,
      combatToggles: [
        {
          id: 'tog-sa',
          label: 'Sneak Attack (+3d6)',
          source: 'Rogue',
          kind: 'sneak_attack' as const,
          damageDice: '3d6',
          appliesTo: 'all' as const,
          critDoubles: true,
          enabled: true,
        },
      ],
      activeEffects: [
        {
          id: 'eff-hex',
          name: 'Hex (+1d6)',
          source: 'Hex',
          enabled: true,
          modifiers: [{ target: 'damage_bonus' as const, value: '+1d6' }],
        },
      ],
    };
    const defender = monsterToActorSheet(SRD_MONSTERS[0]);
    const action = {
      id: 'wpn-flametongue',
      name: 'Flame Tongue Longsword',
      category: 'action' as const,
      attackBonus: 7,
      attackType: 'melee' as const,
      damageDice: '1d8+4',
      damageType: 'slashing' as const,
      secondaryDamageDice: '2d6',
      secondaryDamageType: 'fire' as const,
      description: 'Flaming sword',
    };

    // Roll sequence: d20=20 (crit!), then every damage die = 1
    // Crit doubles: 1d8->2d8(2)+4=6, 2d6->4d6(4), 3d6->6d6(6), 1d6->2d6(2) => total 18
    const critRes = resolveAttackAction(attacker, defender, 'tok-def', action, {
      rng: makeDeterministicRng([20, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1]),
    });
    expect(critRes.log.attackSummary?.isCrit).toBe(true);
    expect(critRes.log.attackSummary?.damageTotal).toBe(18);
    expect(critRes.log.body).toContain('Sneak Attack (+3d6)');
    expect(critRes.log.body).toContain('Buff +1d6');

    // Verify Mage Armor ac_set ('13+dex') works without equipped armor
    const mage = {
      ...makeWizardLv5(),
      abilities: { str: 8, dex: 16, con: 12, int: 18, wis: 10, cha: 10 },
      inventory: [],
      activeEffects: [
        {
          id: 'eff-ma',
          name: 'Mage Armor',
          source: 'Mage Armor',
          enabled: true,
          modifiers: [{ target: 'ac_set' as const, value: '13+dex' }],
        },
      ],
    };
    expect(recalculateActorAc(mage)).toBe(16);
  });

  it('applies buff spell ActiveEffects (Bless, Shield of Faith) and cleans linked concentration buffs', async () => {
    const { enrichSpellAutomation } = await import('../data/automationParsers');
    const { useAppStore } = await import('../store/useAppStore');
    const { spellToActorEntry } = await import('../rules/spellClassRules');

    const blessDef = enrichSpellAutomation({
      id: 'sp-test-bless',
      name: 'Bless',
      category: 'spell',
      source: 'PHB',
      edition: '2014',
      level: 1,
      school: 'Enchantment',
      castingTime: '1 Action',
      range: '30 ft',
      components: 'V, S, M',
      duration: 'Concentration, 1 minute',
      concentration: true,
      ritual: false,
      classes: ['Cleric', 'Paladin'],
      description: 'Add a d4 to attack rolls and saving throws.',
    });
    const sofDef = enrichSpellAutomation({
      id: 'sp-test-sof',
      name: 'Shield of Faith',
      category: 'spell',
      source: 'PHB',
      edition: '2014',
      level: 1,
      school: 'Abjuration',
      castingTime: '1 Bonus Action',
      range: '60 ft',
      components: 'V, S, M',
      duration: 'Concentration, 10 minutes',
      concentration: true,
      ritual: false,
      classes: ['Cleric', 'Paladin'],
      description: 'A shimmering field grants +2 bonus to AC.',
    });

    const caster = makeFighterLv1();
    const resBless = resolveSpellCast(caster, spellToActorEntry(blessDef), [{ tokenId: 'tok-ally', actor: caster }], {
      casterTokenId: 'tok-caster',
    });
    expect(resBless.appliedEffects?.[0].effect.linkedConcentration).toBe('Bless');
    expect(resBless.appliedEffects?.[0].effect.modifiers).toEqual([
      { target: 'attack_bonus', value: '+1d4' },
      { target: 'save_bonus', value: '+1d4' },
    ]);

    // Store test: apply Shield of Faith (+2 AC) and verify AC increases & clears on clearActorConcentration
    const st = useAppStore.getState();
    const firstTok = st.tokens[0];
    const firstActorId = firstTok.metadata.actorId as string;
    const baseAc = st.actors[firstActorId].ac;
    st.updateActor(firstActorId, (a) => ({
      ...a,
      concentratingOn: { spellName: 'Shield of Faith' },
    }));
    st.addActorBuff(firstActorId, {
      name: sofDef.grantsEffect!.name,
      source: 'Shield of Faith',
      durationRounds: 100,
      linkedConcentration: 'Shield of Faith',
      enabled: true,
      modifiers: sofDef.grantsEffect!.modifiers,
    });
    expect(useAppStore.getState().actors[firstActorId].ac).toBe(baseAc + 2);

    st.clearActorConcentration(firstActorId);
    const afterClear = useAppStore.getState().actors[firstActorId];
    expect(afterClear.concentratingOn).toBeUndefined();
    expect(afterClear.ac).toBe(baseAc);
    expect(afterClear.activeEffects.some((e) => e.name === sofDef.grantsEffect!.name)).toBe(false);
  });

  it('auto-parses 5e.tools class/subclass features, Flame Tongue, Arcane Grimoire, Harengon, and reparses DB', async () => {
    const { parseFull5eToolsDataset } = await import('../data/deepParser5e');
    const { getSpellSaveDc, getInitiativeModifier } = await import('../rules/actorMath');
    const { applyClassFeatures } = await import('../rules/classFeatures');
    const { compileFeatures } = await import('../engine/compileFeatures');
    const { getCritThreshold } = await import('../rules/actorMath');
    const { db, reparseInstalledBooks } = await import('../data/db');

    const bundle = {
      class: [{ name: 'Fighter', source: 'XPHB', hd: { faces: 10 }, proficiency: ['str', 'con'] }],
      classFeature: [
        {
          name: 'Tactical Mind',
          className: 'Fighter',
          classSource: 'XPHB',
          level: 2,
          entries: ['You can use this feature a number of times equal to your proficiency bonus before a long rest.'],
        },
      ],
      subclass: [{ name: 'Champion', shortName: 'Champion', className: 'Fighter', source: 'XPHB', entries: ['Master of combat'] }],
      subclassFeature: [
        {
          name: 'Improved Critical',
          className: 'Fighter',
          subclassShortName: 'Champion',
          level: 3,
          entries: ['Your attacks score a critical hit on a roll of 19 or 20.'],
        },
      ],
      item: [
        {
          name: 'Flame Tongue Longsword',
          source: 'DMG',
          type: 'M',
          rarity: 'rare',
          reqAttune: true,
          dmg1: '1d8',
          dmgType: 'S',
          entries: ['While the sword is ablaze, it deals an extra 2d6 fire damage to any target it hits.'],
        },
        {
          name: 'Arcane Grimoire +2',
          source: 'TCE',
          type: 'G',
          rarity: 'rare',
          reqAttune: true,
          entries: ['You gain a +2 bonus to spell attack rolls and to the saving throw DCs of your wizard spells.'],
        },
      ],
      race: [
        {
          name: 'Harengon',
          source: 'MPMM',
          size: ['M'],
          speed: 30,
          entries: ['Hare-Trigger: You can add your proficiency bonus to your initiative rolls.'],
        },
      ],
    };

    const parsed = parseFull5eToolsDataset(bundle);
    const cls = parsed.entities.find((e) => e.category === 'class')!;
    const flame = parsed.entities.find((e) => e.name === 'Flame Tongue Longsword')!;
    const grim = parsed.entities.find((e) => e.name === 'Arcane Grimoire +2')!;
    const hare = parsed.entities.find((e) => e.name === 'Harengon')!;

    if (cls.category === 'class') {
      expect(cls.edition).toBe('2024');
      const at = (level: number, className = 'Fighter', subclass = 'Champion') =>
        applyClassFeatures(
          { ...makeFighterLv1(), level, classes: [{ className: className as 'Fighter', level, hitDie: 10, subclass }] },
          { classes: [{ ...cls, className: className as 'Fighter', subclasses: [{ ...cls.subclasses[0], name: subclass }] }], spells: [] }
        );
      expect(at(1).resources?.some((r) => r.name === 'Second Wind')).toBe(true);
      expect(getCritThreshold(at(3), new Set(['weapon-or-unarmed']))).toBe(19);
      expect(getCritThreshold(at(2), new Set(['weapon-or-unarmed'])), 'nothing arrives early').toBe(20);
      // The same text for a class and a subclass the rulebook does not have is read from the book.
      const imported = at(5, 'Warden', 'Crow');
      expect(getCritThreshold(imported)).toBe(19);
      expect(getCritThreshold(at(2, 'Warden', 'Crow'))).toBe(20);
      expect(imported.resources?.find((r) => r.name === 'Tactical Mind')).toMatchObject({ max: imported.proficiencyBonus, reset: 'long_rest' });
      expect(compileFeatures(at(1, 'Warden', 'Crow')).pools).toHaveLength(0);
    }
    if (flame.category === 'item') {
      expect(flame.weapon?.extraDamageDice).toBe('2d6');
      expect(flame.weapon?.extraDamageType).toBe('fire');
    }
    if (grim.category === 'item') {
      expect(grim.modifiers?.some((m) => m.target === 'spell_dc_bonus' && m.value === 2)).toBe(true);
      expect(grim.modifiers?.some((m) => m.target === 'spell_attack_bonus' && m.value === 2)).toBe(true);
      const wiz = makeWizardLv5();
      const baseDc = getSpellSaveDc(wiz);
      const withGrim = {
        ...wiz,
        inventory: [...wiz.inventory, item5eToInventory(grim, 1, { equipped: true, attuned: true })],
      };
      expect(getSpellSaveDc(withGrim)).toBe(baseDc + 2);
    }
    if (hare.category === 'race') {
      expect(hare.modifiers?.some((m) => m.target === 'pb_to_initiative')).toBe(true);
      const hero = {
        ...makeFighterLv1(),
        activeEffects: [{ id: 'sp-hare', name: 'Harengon', source: 'MPMM', enabled: true, modifiers: hare.modifiers! }],
      };
      expect(getInitiativeModifier(hero)).toBe(1 + hero.proficiencyBonus); // DEX 12 (+1) + PB
    }

    // Verify reparseInstalledBooks upgrades stored un-enriched book title & spell
    await db.books.put({
      id: 'book-test-frhof',
      sourceCode: 'FRHOF',
      title: '5e.tools Local (FRHOF)',
      origin: '5etools_local',
      edition: '2014',
      counts: {},
      totalCount: 0,
      enabled: true,
      installedAt: Date.now(),
    });
    const rep = await reparseInstalledBooks();
    expect(rep.scanned).toBeGreaterThan(0);
    const updatedBook = await db.books.get('book-test-frhof');
    expect(updatedBook?.title).toBe('Forgotten Realms: Heroes of Faerûn (FRHoF)');
    expect(updatedBook?.edition).toBe('2024');
  });
});

describe('v1.5.0 Full Tabletop Automation Parity', () => {
  it('executes all 8 2024 Weapon Masteries (Vex, Topple, Sap, Push, Slow, Graze, Cleave, Nick)', async () => {
    const { pushTokenPositionAway } = await import('../rules/spatialEngine');
    const attacker = { ...makeFighterLv1(), proficiencyBonus: 3 };
    const target = { ...monsterToActorSheet(SRD_MONSTERS[0]), ac: 12 };
    const baseAction = {
      id: 'wpn-test',
      name: 'Test Weapon',
      category: 'action' as const,
      attackBonus: 7,
      attackType: 'melee' as const,
      damageDice: '1d8+4',
      damageType: 'slashing' as const,
      mastered: true,
      abilityModForGraze: 4,
      description: '',
    };

    const vex = resolveAttackAction(attacker, target, 'tok-t', { ...baseAction, mastery: 'vex' }, { rng: makeDeterministicRng([15, 5]) });
    expect(vex.masteryEffects?.vexOnAttacker).toBe(true);

    const topple = resolveAttackAction(attacker, target, 'tok-t', { ...baseAction, mastery: 'topple' }, { rng: makeDeterministicRng([15, 5]) });
    expect(topple.autoPrompts.some((p) => p.title.includes('Topple') && p.conditionOnFail === 'Prone')).toBe(true);

    const sap = resolveAttackAction(attacker, target, 'tok-t', { ...baseAction, mastery: 'sap' }, { rng: makeDeterministicRng([15, 5]) });
    expect(sap.masteryEffects?.sapOnTarget).toBe(true);

    const push = resolveAttackAction(attacker, target, 'tok-t', { ...baseAction, mastery: 'push' }, { rng: makeDeterministicRng([15, 5]) });
    expect(push.masteryEffects?.pushTargetFt).toBe(10);
    const pushedPos = pushTokenPositionAway({ x: 100, y: 100 }, { x: 148, y: 100 }, 10, 48);
    expect(pushedPos.x).toBe(244);

    const slow = resolveAttackAction(attacker, target, 'tok-t', { ...baseAction, mastery: 'slow' }, { rng: makeDeterministicRng([15, 5]) });
    expect(slow.masteryEffects?.slowOnTarget).toBe(true);

    const cleave = resolveAttackAction(attacker, target, 'tok-t', { ...baseAction, mastery: 'cleave' }, { rng: makeDeterministicRng([15, 5]) });
    expect(cleave.masteryEffects?.cleaveNotice).toBe(true);

    const nick = resolveAttackAction(attacker, target, 'tok-t', { ...baseAction, mastery: 'nick' }, { rng: makeDeterministicRng([15, 5]) });
    expect(nick.masteryEffects?.nickNotice).toBe(true);

    const graze = resolveAttackAction(attacker, target, 'tok-t', { ...baseAction, mastery: 'graze' }, { rng: makeDeterministicRng([2]) });
    expect(graze.log.attackSummary?.hit).toBe(false);
    expect(graze.log.attackSummary?.grazeApplied).toBe(true);
    expect(graze.log.attackSummary?.damageTotal).toBe(4);
  });

  it('adds Target-Type Auto-Bonus for Divine Smite vs Undead/Fiend and Dragon Slayer vs Dragon', async () => {
    const { enrichMagicItemAutomation } = await import('../data/automationParsers');
    const undead = { ...monsterToActorSheet(SRD_MONSTERS[0]), type: 'Undead', ac: 10 };
    const dragon = { ...monsterToActorSheet(SRD_MONSTERS[0]), type: 'Dragon', ac: 10 };
    const humanoid = { ...monsterToActorSheet(SRD_MONSTERS[0]), type: 'Humanoid', ac: 10 };

    const dragonSlayer = enrichMagicItemAutomation({
      id: 'it-ds',
      name: 'Dragon Slayer Longsword',
      category: 'item',
      source: 'DMG',
      edition: '2014',
      itemType: 'weapon',
      rarity: 'rare',
      costGp: 5000,
      weightLb: 3,
      description: 'When you hit a dragon with this weapon, the dragon takes an extra 3d6 slashing damage.',
      weapon: { kind: 'martial', range: 'melee', damageDice: '1d8', damageType: 'slashing', properties: [], magicBonus: 1 },
    });
    expect(dragonSlayer.weapon?.conditionalTargetBonus?.extraDice).toBe('3d6');

    const paladin = {
      ...makeFighterLv1(),
      combatToggles: [
        {
          id: 'tog-smite',
          label: 'Divine Smite (+2d8)',
          source: 'Paladin',
          kind: 'divine_smite' as const,
          damageDice: '2d8',
          damageType: 'radiant' as const,
          conditionalTargetBonus: {
            creatureTypes: ['undead', 'fiend'],
            extraDice: '1d8',
            damageType: 'radiant' as const,
            label: 'vs Undead/Fiend (+1d8 radiant)',
          },
          enabled: true,
        },
      ],
    };

    const vsUndead = resolveAttackAction(
      paladin,
      undead,
      'tok-u',
      { id: 'act-sw', name: 'Longsword', category: 'action', attackBonus: 7, attackType: 'melee', damageDice: '1d8+4', damageType: 'slashing', description: '' },
      { rng: makeDeterministicRng([15, 1, 1, 1, 1]) }
    );
    expect(vsUndead.log.body).toContain('vs Undead/Fiend');
    expect(vsUndead.log.attackSummary?.damageTotal).toBe(8);

    const vsHuman = resolveAttackAction(
      paladin,
      humanoid,
      'tok-h',
      { id: 'act-sw', name: 'Longsword', category: 'action', attackBonus: 7, attackType: 'melee', damageDice: '1d8+4', damageType: 'slashing', description: '' },
      { rng: makeDeterministicRng([15, 1, 1, 1]) }
    );
    expect(vsHuman.log.body).not.toContain('vs Undead/Fiend');
    expect(vsHuman.log.attackSummary?.damageTotal).toBe(7);

    const dsVsDragon = resolveAttackAction(
      makeFighterLv1(),
      dragon,
      'tok-d',
      {
        id: 'act-ds',
        name: 'Dragon Slayer',
        category: 'action',
        attackBonus: 7,
        attackType: 'melee',
        damageDice: '1d8+4',
        damageType: 'slashing',
        conditionalTargetBonus: dragonSlayer.weapon?.conditionalTargetBonus,
        description: '',
      },
      { rng: makeDeterministicRng([15, 1, 1, 1, 1]) }
    );
    expect(dsVsDragon.log.attackSummary?.damageTotal).toBe(8);
  });

  it('supports Retroactive Reactions (Shield, Absorb Elements, Counterspell, Uncanny Dodge, Deflect Attacks, Legendary Resistance)', async () => {
    const { useAppStore } = await import('../store/useAppStore');
    const st = useAppStore.getState();
    st.switchScene('scene-v13-arena');
    const arena = useAppStore.getState();

    const lyraTok = arena.tokens.find((t) => t.id === 'tok-lyra-arena')!;
    const lichTok = arena.tokens.find((t) => t.id === 'tok-dread-lich')!;
    const lyraActor = arena.actors[lyraTok.metadata.actorId as string];
    const lichActor = arena.actors[lichTok.metadata.actorId as string];

    const atkRes = resolveAttackAction(
      lichActor,
      lyraActor,
      lyraTok.id,
      { id: 'atk-sh', name: 'Touch', category: 'action', attackBonus: 0, attackType: 'melee', damageDice: '1d6', damageType: 'cold', description: '' },
      { rng: makeDeterministicRng([lyraActor.ac + 1, 4]) }
    );
    const shieldRxn = atkRes.reactionPrompts.find((r) => r.kind === 'shield_spell');
    expect(shieldRxn).toBeDefined();
    useAppStore.setState((s) => ({
      logs: [atkRes.log, ...s.logs],
      pendingReactions: [shieldRxn!, ...s.pendingReactions],
    }));
    const prevAc = useAppStore.getState().actors[lyraActor.id].ac;
    useAppStore.getState().resolveReactionPrompt(shieldRxn!.id, true);
    expect(useAppStore.getState().actors[lyraActor.id].ac).toBe(prevAc + 5);
    const updatedLog = useAppStore.getState().logs.find((l) => l.id === atkRes.log.id);
    expect(updatedLog?.attackSummary?.blockedByShield).toBe(true);
    expect(updatedLog?.attackSummary?.hit).toBe(false);

    const dmgRes = applyDamageToActor(lyraActor, 10, 'fire', { tokenId: lyraTok.id, isAttackDamage: true });
    expect(dmgRes.reactionPrompts.some((r) => r.kind === 'absorb_elements')).toBe(true);

    const pipTok = useAppStore.getState().tokens.find((t) => t.id === 'tok-pip')!;
    const pipActor = useAppStore.getState().actors[pipTok.metadata.actorId as string];
    const udRes = applyDamageToActor(pipActor, 12, 'slashing', { tokenId: pipTok.id, isAttackDamage: true });
    expect(udRes.reactionPrompts.some((r) => r.kind === 'uncanny_dodge')).toBe(true);

    const monk = { ...makeFighterLv1(), classes: [{ className: 'Monk' as const, level: 4, hitDie: 8 }] };
    const daRes = applyDamageToActor(monk, 10, 'bludgeoning', { tokenId: 'tok-monk', isAttackDamage: true });
    expect(daRes.reactionPrompts.some((r) => r.kind === 'deflect_attacks')).toBe(true);

    const testPromptId = 'prompt-lr-test';
    useAppStore.setState((s) => ({
      pendingPrompts: [
        {
          id: testPromptId,
          title: 'Fireball (DC 20 DEX Save)',
          sourceName: 'Fireball',
          checkType: 'save',
          dc: 20,
          ability: 'dex',
          rolledDamage: 20,
          halfOnSuccess: true,
          conditionOnFail: 'Prone',
          targets: [
            {
              tokenId: lichTok.id,
              tokenName: 'Dread Lich',
              ability: 'dex',
              dc: 20,
              rolled: true,
              passed: false,
              total: 8,
              damageToApply: 20,
              conditionToApply: 'Prone',
            },
          ],
          createdAt: Date.now(),
        },
        ...s.pendingPrompts,
      ],
      pendingReactions: [
        {
          id: 'rxn-lr-test',
          kind: 'legendary_resistance',
          tokenId: lichTok.id,
          actorId: lichActor.id,
          actorName: 'Dread Lich',
          title: 'LR',
          description: '',
          resourceId: 'res-legendary_resistance',
          promptId: testPromptId,
          promptTargetTokenId: lichTok.id,
          createdAt: Date.now(),
        },
        ...s.pendingReactions,
      ],
    }));
    useAppStore.getState().resolveReactionPrompt('rxn-lr-test', true);
    const flipped = useAppStore.getState().pendingPrompts.find((p) => p.id === testPromptId)!.targets[0];
    expect(flipped.passed).toBe(true);
    expect(flipped.legendaryResistanceUsed).toBe(true);
    expect(flipped.damageToApply).toBe(10);
    expect(flipped.conditionToApply).toBeUndefined();
    const lichLr = useAppStore.getState().actors[lichActor.id].resources?.find((r) => r.id === 'res-legendary_resistance');
    expect(lichLr?.current).toBe(2);
  });

  it('handles Map-Aware Auras, Concentration Cleanup, Lair Action Init 20, Boss LA reset, and Optional Features', async () => {
    const { getAuraSaveBonusForToken, evaluateAurasForTurn } = await import('../rules/spatialEngine');
    const { computeAuraOverlayDescriptors } = await import('../obr/localOverlayRenderer');
    const { SRD_OPTIONAL_FEATURES } = await import('../data/srd');
    const { applyOptionalFeatureToActor, removeOptionalFeatureFromActor } = await import('../rules/optionalFeatureRules');
    const { useAppStore } = await import('../store/useAppStore');

    useAppStore.getState().switchScene('scene-v13-arena');
    const s = useAppStore.getState();

    const auraBonus = getAuraSaveBonusForToken('tok-lyra-arena', s.tokens, s.actors, s.mapAuras, 48);
    expect(auraBonus.bonus).toBe(3);

    const descriptors = computeAuraOverlayDescriptors(s.mapAuras, s.tokens, 150);
    expect(descriptors.length).toBe(1);
    expect(descriptors[0].radiusPx).toBe(300);
    expect(descriptors[0].kind).toBe('aura');

    s.addMapAura({
      kind: 'aura',
      name: 'Spirit Guardians',
      source: 'Spell',
      ownerTokenId: 'tok-lyra-arena',
      ownerActorId: 'actor-lyra-arena',
      ownerFaction: 'pc',
      radiusFt: 25,
      color: '#facc15',
      affects: 'enemies',
      linkedConcentration: 'Spirit Guardians',
      turnTrigger: { timing: 'start_of_turn', saveAbility: 'wis', saveDc: 15, damageDice: '3d8', damageType: 'radiant', halfOnSave: true },
    });
    const sgEval = evaluateAurasForTurn('tok-dread-lich', 'start_of_turn', useAppStore.getState().tokens, useAppStore.getState().actors, useAppStore.getState().mapAuras, 48, makeDeterministicRng([4, 4, 4]));
    expect(sgEval.prompts.length).toBe(1);
    expect(sgEval.prompts[0].rolledDamage).toBe(12);

    useAppStore.getState().updateActor('actor-lyra-arena', (a) => ({ ...a, concentratingOn: { spellName: 'Spirit Guardians' } }));
    useAppStore.getState().clearActorConcentration('actor-lyra-arena');
    expect(useAppStore.getState().mapAuras.some((a) => a.name === 'Spirit Guardians')).toBe(false);

    expect(useAppStore.getState().combat.order.some((o) => o.isLairAction && o.initiative === 20)).toBe(true);
    useAppStore.getState().toggleLairAction();
    expect(useAppStore.getState().combat.order.some((o) => o.isLairAction)).toBe(false);
    useAppStore.getState().toggleLairAction();
    expect(useAppStore.getState().combat.order.some((o) => o.isLairAction && o.initiative === 20)).toBe(true);

    useAppStore.getState().spendLegendaryAction('actor-dread-lich', 2);
    expect(useAppStore.getState().actors['actor-dread-lich'].legendaryCurrent).toBe(1);

    const lichIdx = useAppStore.getState().combat.order.findIndex((o) => o.tokenId === 'tok-dread-lich');
    useAppStore.setState((st) => ({ combat: { ...st.combat, turnIndex: Math.max(0, lichIdx - 1) } }));
    useAppStore.getState().nextTurn();
    expect(useAppStore.getState().actors['actor-dread-lich'].legendaryCurrent).toBe(3);

    expect(SRD_OPTIONAL_FEATURES.length).toBeGreaterThanOrEqual(16);
    const defense = SRD_OPTIONAL_FEATURES.find((o) => o.name.toLowerCase().includes('defense'))!;
    const baseHero = makeFighterLv1();
    const withOpt = applyOptionalFeatureToActor(baseHero, defense);
    expect(withOpt.optionalFeatures?.some((o) => o.featureId === defense.id)).toBe(true);
    expect(withOpt.ac).toBe(baseHero.ac + 1);
    const withoutOpt = removeOptionalFeatureFromActor(withOpt, defense.id);
    expect(withoutOpt.optionalFeatures?.length).toBe(0);
    expect(withoutOpt.ac).toBe(baseHero.ac);
  });

  it('triggers Counterspell within 60 ft (spends Lv3 slot & dismisses prompt) and deduped Opportunity Attack on moveToken', async () => {
    const { useAppStore } = await import('../store/useAppStore');
    useAppStore.getState().switchScene('scene-v13-arena');
    // It is the Lich's turn, and nobody has used their reaction yet this round.
    useAppStore.setState((st) => ({
      pendingPrompts: [],
      pendingReactions: [],
      combat: { ...st.combat, turnIndex: st.combat.order.findIndex((o) => o.tokenId === 'tok-dread-lich') },
      actors: Object.fromEntries(Object.entries(st.actors).map(([id, a]) => [id, { ...a, turnUsage: undefined }])),
    }));

    const s = useAppStore.getState();
    const lichTok = s.tokens.find((t) => t.id === 'tok-dread-lich')!;
    const lichActor = s.actors[lichTok.metadata.actorId as string];
    const fireball = lichActor.spells.find((sp) => sp.name === 'Fireball')!;
    const lyraTok = s.tokens.find((t) => t.id === 'tok-lyra-arena')!;
    const lyraId = lyraTok.metadata.actorId as string;
    const prevLv3 = s.actors[lyraId].spellSlots.find((p) => p.level === 3)!.current;

    useAppStore.getState().castTokenSpell(lichTok.id, fireball, 3);
    const csRxn = useAppStore.getState().pendingReactions.find((r) => r.kind === 'counterspell' && !r.resolved);
    expect(csRxn).toBeDefined();
    expect(csRxn?.spellPromptId).toBeTruthy();

    useAppStore.getState().resolveReactionPrompt(csRxn!.id, true);
    const afterLv3 = useAppStore.getState().actors[lyraId].spellSlots.find((p) => p.level === 3)!.current;
    expect(afterLv3).toBe(prevLv3 - 1);
    expect(useAppStore.getState().pendingPrompts.some((p) => p.id === csRxn!.spellPromptId)).toBe(false);

    // Move Dread Lich right next to Ser Aldric (5 ft away), then move 20 ft away -> emits deduped OA
    const aldricPos = useAppStore.getState().tokens.find((t) => t.id === 'tok-ser-aldric')!.position;
    useAppStore.getState().moveToken('tok-dread-lich', { x: aldricPos.x + 48, y: aldricPos.y });
    useAppStore.getState().moveToken('tok-dread-lich', { x: aldricPos.x + 240, y: aldricPos.y });
    useAppStore.getState().moveToken('tok-dread-lich', { x: aldricPos.x + 300, y: aldricPos.y });
    const oaList = useAppStore.getState().pendingReactions.filter(
      (r) => r.kind === 'opportunity_attack' && r.tokenId === 'tok-ser-aldric' && !r.resolved
    );
    expect(oaList.length).toBe(1);
  });

  it('enriches optionalfeatures in parseFull5eToolsDataset and upgrades raw rows via reparseInstalledBooks()', async () => {
    const { parseFull5eToolsDataset } = await import('../data/deepParser5e');
    const { db, reparseInstalledBooks, toStoredEntity } = await import('../data/db');

    const parsed = parseFull5eToolsDataset({
      optionalfeature: [
        {
          name: 'Defense',
          source: 'PHB',
          featureType: ['FS:F'],
          entries: ['While you are wearing armor, you gain a +1 bonus to AC.'],
        },
        {
          name: 'Agonizing Blast',
          source: 'PHB',
          featureType: ['EI'],
          entries: ['Add your Charisma modifier to the damage of eldritch blast.'],
        },
      ],
    });
    const parsedDef = parsed.entities.find((e) => e.category === 'optionalfeature' && e.name === 'Defense');
    expect(parsedDef && parsedDef.category === 'optionalfeature' && parsedDef.modifiers?.some((m) => m.target === 'ac' && m.value === 1)).toBe(true);

    await db.entities.put(
      toStoredEntity({
        id: 'opt-reparse-defense',
        name: 'Defense',
        category: 'optionalfeature',
        source: 'O5E-TEST',
        edition: '2014',
        featureType: ['FS'],
        description: 'While wearing armor, you gain a +1 bonus to AC.',
      })
    );
    const rep = await reparseInstalledBooks();
    expect(rep.upgraded).toBeGreaterThanOrEqual(1);
    const upgraded = await db.entities.get('opt-reparse-defense');
    expect(upgraded && upgraded.category === 'optionalfeature' && upgraded.modifiers?.some((m) => m.target === 'ac' && m.value === 1)).toBe(true);
  });
});

describe('v2.0.0 Complete Edition', () => {
  it('syncs reaction_add / reaction_resolve broadcasts and respects dynamic sceneGridDpi in aura checks', async () => {
    const { useAppStore } = await import('../store/useAppStore');
    const { getAuraSaveBonusForToken } = await import('../rules/spatialEngine');

    const store = useAppStore.getState();
    store.switchScene('scene-v13-arena');
    useAppStore.getState().applyLiveBroadcast({
      type: 'reaction_add',
      reaction: {
        id: 'rxn-sync-1',
        kind: 'shield_spell',
        tokenId: 'tok-lyra-arena',
        actorId: 'actor-lyra-arena',
        actorName: 'Lyra',
        title: 'Shield Sync Test',
        description: 'Synced over broadcast',
        createdAt: Date.now(),
      },
    });
    expect(useAppStore.getState().pendingReactions.some((r) => r.id === 'rxn-sync-1' && !r.resolved)).toBe(true);

    useAppStore.getState().applyLiveBroadcast({
      type: 'reaction_resolve',
      promptId: 'rxn-sync-1',
      accept: false,
    });
    expect(useAppStore.getState().pendingReactions.find((r) => r.id === 'rxn-sync-1')?.resolved).toBe(true);

    // Distance between Ser Aldric (520,240) and Lyra (520,310) is 70 px.
    // At dpi=150 px/5ft => 2.3 ft (inside 10 ft aura). At dpi=20 px/5ft => 17.5 ft (outside 10 ft aura).
    const s = useAppStore.getState();
    const inside = getAuraSaveBonusForToken('tok-lyra-arena', s.tokens, s.actors, s.mapAuras, 150);
    const outside = getAuraSaveBonusForToken('tok-lyra-arena', s.tokens, s.actors, s.mapAuras, 20);
    expect(inside.bonus).toBe(3);
    expect(outside.bonus).toBe(0);
  });

  it('supports assignActorOwner, bindMonsterToToken preserving artwork, bindVaultCharacterToToken, and Initiative add/edit/remove', async () => {
    const { useAppStore } = await import('../store/useAppStore');
    const store = useAppStore.getState();
    store.switchScene('scene-dragon-lair');
    store.setPerspective('GM');

    // assignActorOwner
    store.assignActorOwner('actor-aldric', 'player-lyra');
    expect(useAppStore.getState().actors['actor-aldric'].ownerPlayerId).toBe('player-lyra');
    expect(useAppStore.getState().tokens.find((t) => t.id === 'tok-aldric')?.metadata.ownerPlayerId).toBe('player-lyra');
    store.assignActorOwner('actor-aldric', 'player-aldric');

    // bindMonsterToToken preserves existing http artwork URL
    const customUrl = 'https://example.com/custom-goblin.png';
    await useAppStore.getState().updateTokenArtwork('tok-goblin', customUrl);
    const owlbear = SRD_MONSTERS.find((m) => m.name === 'Owlbear')!;
    useAppStore.getState().bindMonsterToToken('tok-goblin', owlbear);
    const boundTok = useAppStore.getState().tokens.find((t) => t.id === 'tok-goblin')!;
    const boundActor = useAppStore.getState().actors[boundTok.metadata.actorId as string];
    expect(boundActor.name).toBe('Owlbear');
    expect(boundActor.tokenUrl).toBe(customUrl);
    expect(boundTok.imageUrl).toBe(customUrl);

    // bindVaultCharacterToToken
    const vexSheet = useAppStore.getState().actors['actor-vex'];
    useAppStore.getState().bindVaultCharacterToToken('tok-goblin', {
      id: 'vault-test-vex',
      name: vexSheet.name,
      subtitle: 'Rogue 5',
      level: 5,
      classSummary: 'Rogue 5',
      edition: '2024',
      sheet: vexSheet,
      updatedAt: Date.now(),
    });
    const boundVaultTok = useAppStore.getState().tokens.find((t) => t.id === 'tok-goblin')!;
    expect(boundVaultTok.name).toBe('Vex');

    // Initiative add / edit / remove
    useAppStore.getState().removeFromInitiative('tok-goblin');
    expect(useAppStore.getState().combat.order.some((o) => o.tokenId === 'tok-goblin')).toBe(false);
    useAppStore.getState().addTokenToInitiative('tok-goblin', 25);
    expect(useAppStore.getState().combat.order[0]?.tokenId).toBe('tok-goblin');
    expect(useAppStore.getState().combat.order[0]?.initiative).toBe(25);
    useAppStore.getState().setInitiativeValue('tok-goblin', 3);
    expect(useAppStore.getState().combat.order.at(-1)?.tokenId).toBe('tok-goblin');
  });

  it('levels up Paladin 6 → Multiclass Warlock 1 → Warlock 2 with separate Pact Magic resetting on Short Rest, ASI/Feat, and cantrip scaling', async () => {
    const { applyLevelUpToActor, scaleCantripDiceForLevel } = await import('../rules/levelUpEngine');
    const { useAppStore } = await import('../store/useAppStore');

    expect(scaleCantripDiceForLevel('1d10', 1)).toBe('1d10');
    expect(scaleCantripDiceForLevel('1d10', 5)).toBe('2d10');
    expect(scaleCantripDiceForLevel('1d10', 11)).toBe('3d10');
    expect(scaleCantripDiceForLevel('1d10', 17)).toBe('4d10');

    const paladinDef = SRD_CLASSES.find((c) => c.className === 'Paladin')!;
    const warlockDef = SRD_CLASSES.find((c) => c.className === 'Warlock')!;
    const humanDef = SRD_RACES.find((r) => r.name === 'Human')!;
    const soldierDef = SRD_BACKGROUNDS.find((b) => b.name === 'Soldier')!;

    const basePal = buildCharacterFromWizard({
      name: 'PaladinMC',
      level: 6,
      classDef: paladinDef,
      raceDef: humanDef,
      bgDef: soldierDef,
      abilities: { str: 16, dex: 10, con: 14, int: 10, wis: 12, cha: 16 },
      selectedSpellDefs: SRD_SPELLS.filter((sp) => sp.name === 'Fire Bolt'),
      selectedFeatDefs: [],
      selectedItemDefs: [],
      startingGoldGp: 50,
      edition: '2024',
    });

    const mc1 = applyLevelUpToActor(basePal, { classDef: warlockDef, hpMode: 'average' }).actor;
    expect(mc1.level).toBe(7);
    expect(mc1.spellSlots.some((p) => p.isPact && p.level === 1 && p.max === 1)).toBe(true);
    expect(mc1.spellSlots.some((p) => !p.isPact && p.level === 1 && p.max === 4)).toBe(true);
    expect(mc1.spells.find((sp) => sp.name === 'Fire Bolt')?.damageDice).toBe('2d10');

    const mc2 = applyLevelUpToActor(mc1, {
      classDef: warlockDef,
      hpMode: 'roll',
      rolledHitDie: 6,
      asiChoice: { type: 'asi', increases: { cha: 2 } },
    }).actor;
    expect(mc2.level).toBe(8);
    expect(mc2.abilities.cha).toBe(18);
    expect(mc2.spellSlots.find((p) => p.isPact)?.max).toBe(2);

    // Spend 1 Standard Lv1 and 1 Pact Lv1, then Short Rest -> only Pact resets!
    const spent = {
      ...mc2,
      id: 'actor-mc-sr-test',
      spellSlots: mc2.spellSlots.map((p) => (p.level === 1 ? { ...p, current: p.current - 1 } : p)),
    };
    useAppStore.setState((s) => ({ actors: { ...s.actors, [spent.id]: spent } }));
    useAppStore.getState().shortRestAll();
    const afterSr = useAppStore.getState().actors[spent.id];
    const stdLv1 = afterSr.spellSlots.find((p) => !p.isPact && p.level === 1)!;
    const pactLv1 = afterSr.spellSlots.find((p) => p.isPact && p.level === 1)!;
    expect(pactLv1.current).toBe(pactLv1.max);
    expect(stdLv1.current).toBe(stdLv1.max - 1);
  });

  it('evaluates 2014 & 2024 Encounter difficulty, persists Encounters in Dexie v4, and merges books.json in scan5eToolsMirror', async () => {
    const { evaluateEncounterDifficulty2014, evaluateEncounterDifficulty2024 } = await import('../rules/encounterMath');
    const { saveEncounter, listEncounters, deleteEncounter } = await import('../data/db');
    const { scan5eToolsMirror } = await import('../data/multiBookLoader');

    const d2014 = evaluateEncounterDifficulty2014([5, 5, 5, 5], ['1', '1', '1', '1']);
    expect(d2014.rawXp).toBe(800);
    expect(d2014.multiplier).toBe(2);
    expect(d2014.adjustedXp).toBe(1600);
    expect(d2014.difficulty).toBe('Easy');

    const d2024 = evaluateEncounterDifficulty2024([5, 5, 5, 5], ['10']);
    expect(d2024.totalXp).toBe(5900);
    expect(d2024.difficulty).toBe('High');

    const encId = `enc-test-${Date.now()}`;
    await saveEncounter({
      id: encId,
      name: 'Goblin Ambush Test',
      partySize: 4,
      partyLevel: 5,
      ruleset: '2024',
      entries: [{ monsterId: 'mon-goblin-boss', name: 'Goblin Boss', cr: '1', count: 3, rollHp: true }],
      updatedAt: Date.now(),
    });
    const list = await listEncounters();
    expect(list.some((e) => e.id === encId)).toBe(true);
    await deleteEncounter(encId);

    // Mock fetch for scan5eToolsMirror to verify books.json merging
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (url: string) => {
      if (url.includes('books.json')) {
        return new Response(
          JSON.stringify({ book: [{ id: 'XPHB', name: "Player's Handbook (2024)" }, { id: 'FRHoF', name: 'Heroes of Faerun' }] }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({}), { status: 200 });
    }) as typeof fetch;
    try {
      const scan = await scan5eToolsMirror('https://mock.mirror/data');
      expect(scan.sources).toContain('XPHB');
      expect(scan.sources).toContain('FRHoF');
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('builds scaled Summon presets and spawns them into Initiative right after owner', async () => {
    const { buildSummonActor, SUMMON_PRESETS } = await import('../data/srd/summons');
    const { useAppStore } = await import('../store/useAppStore');

    expect(SUMMON_PRESETS.length).toBe(6);
    const owner = useAppStore.getState().actors['actor-ser-aldric'] || makeFighterLv1();
    const sd = buildSummonActor({ ...owner, level: 7, proficiencyBonus: 3, abilities: { ...owner.abilities, int: 18 } }, 'steel-defender');
    expect(sd.maxHp).toBe(2 + 4 + 35); // 2 + INT(+4) + 5*7
    expect(sd.actions.find((a) => a.name === 'Force-Empowered Rend')?.damageDice).toBe('1d8+3');

    useAppStore.getState().switchScene('scene-v13-arena');
    useAppStore.getState().setPerspective('GM');
    const spawnRes = await useAppStore.getState().spawnSummonForToken('tok-ser-aldric', 'steel-defender');
    expect(spawnRes.ok).toBe(true);
    const order = useAppStore.getState().combat.order;
    const ownerIdx = order.findIndex((o) => o.tokenId === 'tok-ser-aldric');
    expect(order[ownerIdx + 1]?.tokenId).toBe(spawnRes.tokenId);
  });

  it('applies Half (+2) and Three-Quarters (+5) Cover to both attack AC and DEX saving throws', async () => {
    const { getCoverBonus, resolveAttackAction, rollTargetInPrompt } = await import('../features/combat/combatEngine');

    const attacker = makeFighterLv1();
    const baseTarget = monsterToActorSheet(SRD_MONSTERS[0]);
    baseTarget.ac = 14;
    baseTarget.abilities.dex = 10; // mod +0
    baseTarget.saveProficiencies = [];

    const halfTarget = { ...baseTarget, cover: 'half' as const };
    const tqTarget = { ...baseTarget, cover: 'three_quarters' as const };
    expect(getCoverBonus(halfTarget)).toBe(2);
    expect(getCoverBonus(tqTarget)).toBe(5);

    const action = {
      id: 'test-atk',
      name: 'Longbow',
      category: 'action' as const,
      attackType: 'ranged' as const,
      attackBonus: 5,
      damageDice: '1d8+3',
      damageType: 'piercing' as const,
      description: '',
    };
    // d20 = 10 => total 15: hits AC 14, misses Half Cover AC 16
    const hitBase = resolveAttackAction(attacker, baseTarget, 'tok-t', action, { rng: makeDeterministicRng([10, 4]) });
    const missHalf = resolveAttackAction(attacker, halfTarget, 'tok-t', action, { rng: makeDeterministicRng([10, 4]) });
    expect(hitBase.log.attackSummary?.hit).toBe(true);
    expect(missHalf.log.attackSummary?.hit).toBe(false);
    expect(missHalf.log.attackSummary?.targetAc).toBe(16);

    // DEX Save prompt: d20 = 10, base DEX mod 0, 3/4 Cover +5 => total 15 PASS vs DC 15
    const prompt = {
      id: 'p-cover',
      title: 'Fireball',
      sourceName: 'Fireball',
      checkType: 'save' as const,
      dc: 15,
      ability: 'dex' as const,
      targets: [{ tokenId: 'tok-t', tokenName: tqTarget.name, ability: 'dex' as const, dc: 15 }],
      createdAt: Date.now(),
    };
    const res = rollTargetInPrompt(prompt, 'tok-t', tqTarget, makeDeterministicRng([10]));
    expect(res.targets[0].total).toBe(15);
    expect(res.targets[0].passed).toBe(true);
  });

  it('supports 1-click undoCombatLog restoring HP, Temp HP, Conditions, and Concentration', async () => {
    const { useAppStore } = await import('../store/useAppStore');
    const store = useAppStore.getState();
    store.switchScene('scene-dragon-lair');
    store.setPerspective('GM');

    const before = useAppStore.getState().actors['actor-lyra'];
    const prevHp = before.hp;
    const prevTemp = before.tempHp;
    const prevConc = before.concentratingOn?.spellName;

    useAppStore.getState().adjustTokenHp('tok-lyra', -999, 'fire');
    const damaged = useAppStore.getState().actors['actor-lyra'];
    expect(damaged.hp).toBe(0);
    expect(damaged.conditions.some((c) => c.name === 'Unconscious')).toBe(true);
    expect(damaged.concentratingOn).toBeUndefined();

    const dmgLog = useAppStore.getState().logs.find((l) => l.kind === 'damage' && l.actorTokenId === 'tok-lyra' && l.undoSnapshot && !l.undoSnapshot.undone)!;
    expect(dmgLog).toBeDefined();

    useAppStore.getState().undoCombatLog(dmgLog.id);
    const restored = useAppStore.getState().actors['actor-lyra'];
    expect(restored.hp).toBe(prevHp);
    expect(restored.tempHp).toBe(prevTemp);
    expect(restored.conditions.some((c) => c.name === 'Unconscious')).toBe(false);
    expect(restored.concentratingOn?.spellName).toBe(prevConc);
    expect(useAppStore.getState().logs.find((l) => l.id === dmgLog.id)?.undoSnapshot?.undone).toBe(true);
  });

  it('round-trips Campaign Backup JSON export/import and confirms interactive map placement', async () => {
    const { exportCampaignBackup, importCampaignBackup, saveEncounter, deleteEncounter, listEncounters } = await import('../data/db');
    const { useAppStore } = await import('../store/useAppStore');

    const encId = `enc-bak-${Date.now()}`;
    await saveEncounter({
      id: encId,
      name: 'Backup Enc',
      partySize: 4,
      partyLevel: 3,
      ruleset: '2024',
      entries: [{ monsterId: 'mon-dire-wolf', name: 'Dire Wolf', cr: '1', count: 2 }],
      updatedAt: Date.now(),
    });
    const exported = await exportCampaignBackup({ turnChimeEnabled: true });
    expect(exported.encounters.some((e) => e.id === encId)).toBe(true);
    await deleteEncounter(encId);
    expect((await listEncounters()).some((e) => e.id === encId)).toBe(false);

    const impRes = await importCampaignBackup(exported);
    expect(impRes.encounterCount).toBeGreaterThanOrEqual(1);
    expect(impRes.settings?.turnChimeEnabled).toBe(true);
    expect((await listEncounters()).some((e) => e.id === encId)).toBe(true);
    await deleteEncounter(encId);

    // Interactive AoE placement state flow
    useAppStore.getState().switchScene('scene-v13-arena');
    useAppStore.getState().clearAoeTemplates();
    useAppStore.getState().startMapPlacement({
      kind: 'aoe',
      shape: 'sphere',
      sizeFt: 20,
      label: 'Fireball Test',
      color: '#ef4444',
    });
    expect(useAppStore.getState().pendingMapPlacement?.label).toBe('Fireball Test');
    useAppStore.getState().confirmMapPlacement({ x: 640, y: 260 });
    expect(useAppStore.getState().pendingMapPlacement).toBeNull();
    expect(useAppStore.getState().aoeTemplates.some((t) => t.label.includes('Fireball Test') && t.origin.x === 640)).toBe(true);
  });
});

describe('v2.1.0 DM Request Roll, Strict Private Prompts & Live Alerts', () => {
  it('strictly isolates pending prompts per player owner (hiding teammate rows and monsters)', async () => {
    const { getVisiblePendingPrompts } = await import('../rules/permissions');
    const { useAppStore } = await import('../store/useAppStore');

    useAppStore.getState().switchScene('scene-dragon-lair');
    const s = useAppStore.getState();
    const prompt = {
      id: 'p-priv-test',
      title: 'Trap (DC 15 DEX Save)',
      sourceName: 'Trap',
      checkType: 'save' as const,
      dc: 15,
      ability: 'dex' as const,
      targets: [
        { tokenId: 'tok-aldric', tokenName: 'Aldric', ability: 'dex' as const, dc: 15 },
        { tokenId: 'tok-lyra', tokenName: 'Lyra', ability: 'dex' as const, dc: 15 },
        { tokenId: 'tok-dragon', tokenName: 'Red Dragon', ability: 'dex' as const, dc: 15 },
      ],
      createdAt: Date.now(),
    };

    const gmView = getVisiblePendingPrompts([prompt], s.tokens, s.actors, 'GM', 'GM');
    expect(gmView).toHaveLength(1);
    expect(gmView[0].targets).toHaveLength(3);

    const aldricView = getVisiblePendingPrompts([prompt], s.tokens, s.actors, 'PLAYER', 'player-aldric');
    expect(aldricView).toHaveLength(1);
    expect(aldricView[0].targets.map((t) => t.tokenId)).toEqual(['tok-aldric']);

    const lyraView = getVisiblePendingPrompts([prompt], s.tokens, s.actors, 'PLAYER', 'player-lyra');
    expect(lyraView).toHaveLength(1);
    expect(lyraView[0].targets.map((t) => t.tokenId)).toEqual(['tok-lyra']);

    const bystanderView = getVisiblePendingPrompts([prompt], s.tokens, s.actors, 'PLAYER', 'player-stranger');
    expect(bystanderView).toHaveLength(0);
  });

  it('strictly isolates pending reactions per player owner', async () => {
    const { getVisiblePendingReactions } = await import('../rules/permissions');
    const { useAppStore } = await import('../store/useAppStore');

    useAppStore.getState().switchScene('scene-dragon-lair');
    const s = useAppStore.getState();
    const rxns = [
      {
        id: 'rxn-a',
        kind: 'shield_spell' as const,
        tokenId: 'tok-lyra',
        actorId: 'actor-lyra',
        actorName: 'Lyra',
        title: 'Shield',
        description: 'Block attack',
        createdAt: Date.now(),
      },
      {
        id: 'rxn-b',
        kind: 'legendary_resistance' as const,
        tokenId: 'tok-dragon',
        actorId: 'actor-dragon',
        actorName: 'Red Dragon',
        title: 'LR',
        description: 'Boss LR',
        createdAt: Date.now(),
      },
    ];

    expect(getVisiblePendingReactions(rxns, s.actors, 'GM', 'GM')).toHaveLength(2);
    expect(getVisiblePendingReactions(rxns, s.actors, 'PLAYER', 'player-lyra').map((r) => r.id)).toEqual(['rxn-a']);
    expect(getVisiblePendingReactions(rxns, s.actors, 'PLAYER', 'player-aldric')).toHaveLength(0);
  });

  it('masks DC in prompt titles for players when hideDc or blindRoll is true', async () => {
    const { formatPromptTitleForRole } = await import('../rules/permissions');
    const base = {
      id: 'p-mask',
      title: 'Trap (DC 17 DEX Save)',
      sourceName: 'Poison Dart Trap',
      checkType: 'save' as const,
      dc: 17,
      ability: 'dex' as const,
      targets: [],
      createdAt: Date.now(),
    };

    expect(formatPromptTitleForRole(base, 'PLAYER')).toBe('Trap (DC 17 DEX Save)');
    expect(formatPromptTitleForRole({ ...base, hideDc: true }, 'GM')).toBe('Trap (DC 17 DEX Save)');
    expect(formatPromptTitleForRole({ ...base, hideDc: true }, 'PLAYER')).toBe('Poison Dart Trap (DEX Save)');
    expect(formatPromptTitleForRole({ ...base, blindRoll: true }, 'PLAYER')).toBe('Poison Dart Trap (DEX Save)');
  });

  it('enforces player roll permissions: blocks rolling teammates, monsters, rollAll, applyAll, and dismiss', async () => {
    const { useAppStore } = await import('../store/useAppStore');
    const store = useAppStore.getState();
    store.switchScene('scene-dragon-lair');
    store.setPerspective('GM');
    useAppStore.setState({ pendingPrompts: [] });

    store.createDmRollPrompt({
      title: 'Permission Check',
      checkType: 'ability_check',
      ability: 'wis',
      skill: 'perception',
      dc: 14,
      targetTokenIds: ['tok-aldric', 'tok-lyra'],
    });
    const promptId = useAppStore.getState().pendingPrompts[0].id;

    // Switch to Aldric
    useAppStore.getState().setPerspective('player-aldric');
    // Cannot roll Lyra
    useAppStore.getState().rollPromptTarget(promptId, 'tok-lyra');
    expect(useAppStore.getState().pendingPrompts[0].targets.find((t) => t.tokenId === 'tok-lyra')?.rolled).toBeFalsy();
    // Cannot rollAll / applyAll / dismiss
    useAppStore.getState().rollAllPromptTargets(promptId);
    expect(useAppStore.getState().pendingPrompts[0].targets.find((t) => t.tokenId === 'tok-lyra')?.rolled).toBeFalsy();
    useAppStore.getState().dismissPrompt(promptId);
    expect(useAppStore.getState().pendingPrompts[0].resolved).toBeFalsy();
    useAppStore.getState().applyPromptResults(promptId);
    expect(useAppStore.getState().pendingPrompts[0].resolved).toBeFalsy();

    // Can roll own token
    useAppStore.getState().rollPromptTarget(promptId, 'tok-aldric');
    expect(useAppStore.getState().pendingPrompts[0].targets.find((t) => t.tokenId === 'tok-aldric')?.rolled).toBe(true);
  });

  it('auto-rolls NPC/monster saves when autoRollNpcSaves is enabled while PCs wait for player click', async () => {
    const { useAppStore } = await import('../store/useAppStore');
    const store = useAppStore.getState();
    store.switchScene('scene-v13-arena');
    store.setPerspective('GM');
    store.updateSettings({ autoRollNpcSaves: true });
    useAppStore.setState({ pendingPrompts: [], pendingReactions: [] });

    store.createDmRollPrompt({
      title: 'Fireball Hazard',
      checkType: 'save',
      ability: 'dex',
      dc: 25,
      damageDice: '2d6',
      damageType: 'fire',
      halfOnSuccess: true,
      targetTokenIds: ['tok-dread-lich', 'tok-ser-aldric'],
    });

    const p = useAppStore.getState().pendingPrompts[0];
    const lichTarget = p.targets.find((t) => t.tokenId === 'tok-dread-lich')!;
    const aldricTarget = p.targets.find((t) => t.tokenId === 'tok-ser-aldric')!;
    expect(lichTarget.rolled).toBe(true);
    expect(aldricTarget.rolled).toBeFalsy();
    // Alert banner should target PC owner, not all players
    const banner = useAppStore.getState().alertBanner;
    expect(banner?.targetPlayerIds).toContain('player-aldric');
    expect(banner?.targetPlayerIds).not.toContain('player-lyra');
  });

  it('does NOT auto-roll NPC saves when autoRollNpcSaves is false', async () => {
    const { useAppStore } = await import('../store/useAppStore');
    const store = useAppStore.getState();
    store.switchScene('scene-dragon-lair');
    store.setPerspective('GM');
    store.updateSettings({ autoRollNpcSaves: false });
    useAppStore.setState({ pendingPrompts: [] });

    store.createDmRollPrompt({
      title: 'Manual NPC Save',
      checkType: 'save',
      ability: 'wis',
      dc: 15,
      targetTokenIds: ['tok-dragon', 'tok-aldric'],
    });

    const p = useAppStore.getState().pendingPrompts[0];
    expect(p.targets.find((t) => t.tokenId === 'tok-dragon')?.rolled).toBeFalsy();
    expect(p.targets.find((t) => t.tokenId === 'tok-aldric')?.rolled).toBeFalsy();

    // Restore default
    store.updateSettings({ autoRollNpcSaves: true });
  });

  it('supports DM Request Roll with hideDc, blindRoll (isHidden GM-only log), and trap hazard damage/condition', async () => {
    const { useAppStore } = await import('../store/useAppStore');
    const store = useAppStore.getState();
    store.switchScene('scene-dragon-lair');
    store.setPerspective('GM');
    useAppStore.setState({ pendingPrompts: [], logs: [] });

    // Create blind roll with trap hazard
    store.createDmRollPrompt({
      title: 'Secret Trap',
      checkType: 'ability_check',
      ability: 'dex',
      skill: 'stealth',
      dc: 16,
      blindRoll: true,
      hideDc: true,
      damageDice: '2d6',
      damageType: 'poison',
      halfOnSuccess: true,
      conditionOnFail: 'Poisoned',
      targetTokenIds: ['tok-lyra'],
    });

    const prompt = useAppStore.getState().pendingPrompts[0];
    expect(prompt.requestedByDm).toBe(true);
    expect(prompt.blindRoll).toBe(true);
    expect(prompt.hideDc).toBe(true);
    expect(prompt.rolledDamage).toBeGreaterThanOrEqual(2);
    expect(prompt.conditionOnFail).toBe('Poisoned');

    // Player Lyra rolls it -> log MUST be marked isHidden: true
    useAppStore.getState().setPerspective('player-lyra');
    useAppStore.getState().rollPromptTarget(prompt.id, 'tok-lyra');
    const blindLog = useAppStore.getState().logs.find((l) => l.title.includes('[GM Only]'));
    expect(blindLog).toBeDefined();
    expect(blindLog?.isHidden).toBe(true);

    // Confirm alertBanner was emitted for Lyra only
    expect(useAppStore.getState().alertBanner?.targetPlayerIds).toEqual(['player-lyra']);
  });
});





