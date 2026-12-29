import React, { useEffect, useState } from 'react';
import { describeSpell } from '../../rules/spellClassRules';
import { knownSlotLevels, usableSlotLevels } from '../../rules/turnRules';
import {
  X,
  Swords,
  Sparkles,
  Award,
  BookOpen,
  Backpack,
  Shield,
  Wand2,
  Heart,
  Save,
  Plus,
  ShoppingCart,
  Check,
  AlertCircle,
  Lock,
  ExternalLink,
  Trash2,
  ArrowUpCircle,
  MapPin,
  Image as ImageIcon,
} from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';
import {
  ABILITY_LABELS,
  abilityMod,
  formatSigned,
  getEffectiveAbilities,
  getSaveModifier,
  getSkillModifier,
  getSkillTraining,
  getSpellSaveDc,
  SKILL_TO_ABILITY,
} from '../../rules/actorMath';
import { evaluateSpellsForActor, spellToActorEntry } from '../../rules/spellClassRules';
import { evaluateFeatPrerequisites, applyFeatToActor } from '../../rules/featPrereqRules';
import {
  buildWeaponActionsFromInventory,
  getAttunedCount,
  getCarryingCapacityLb,
  getTotalWeightLb,
  item5eToInventory,
  MAX_ATTUNEMENT_SLOTS,
  purchaseItem,
  recalculateActorAc,
  spendChargeOrConsume,
  toggleAttuneItem,
  toggleEquipItem,
} from '../../rules/inventoryEngine';
import { useCompendiumCategory } from '../../data/compendiumHooks';
import { hydrateActorDescriptions } from '../../data/hydration';
import { formatWeight } from '../../data/tagParser';
import { SUMMON_PRESETS } from '../../data/srd/summons';
import { getHostedTokenUrl } from '../../obr/svgTokenGenerator';
import { RichTagText } from '../../components/RichTagText';
import { canEditActor, getSheetAccessLevel } from '../../rules/permissions';
import { closePlutoniumSheet } from '../../obr/windowManager';
import { LevelUpModal } from './LevelUpModal';
import { compileFeatures, featureActions, isChosenOption, unarmedStrike } from '../../engine/compileFeatures';
import { effectButtons } from '../../engine/spellEffects';
import { needsSync } from '../../engine/syncFeatures';
import { openChoices } from '../../rules/classFeatures';
import { FeatureButton } from '../features/FeatureButton';
import { FeaturesTab } from '../features/FeaturesTab';
import type {
  ActorSpellEntry,
  AbilityKey,
  ActiveEffectModifier,
  Condition5e,
  DamageType,
  Feat5e,
  Item5e,
  OptionalFeature5e,
  ResourceResetType,
  SkillKey,
  Spell5e,
} from '../../types/dnd';

const TOKEN_ART_PRESETS = [
  'pc',
  'humanoid',
  'beast',
  'dragon',
  'fey',
  'fiend',
  'giant',
  'monstrosity',
  'ooze',
  'undead',
  'default',
] as const;

export const ActorSheet: React.FC<{ fullPage?: boolean }> = ({ fullPage = false }) => {
  const tokenId = useAppStore((s) => s.activeSheetTokenId);
  const tokens = useAppStore((s) => s.tokens);
  const actors = useAppStore((s) => s.actors);
  const settings = useAppStore((s) => s.settings);
  const perspective = useAppStore((s) => s.perspective);
  const liveObrMode = useAppStore((s) => s.liveObrMode);
  const obrRole = useAppStore((s) => s.obrRole);
  const obrPlayerId = useAppStore((s) => s.obrPlayerId);
  const partyPlayers = useAppStore((s) => s.partyPlayers);

  const setActiveSheetTokenId = useAppStore((s) => s.setActiveSheetTokenId);
  const setPolymorphTokenId = useAppStore((s) => s.setPolymorphTokenId);
  const updateActor = useAppStore((s) => s.updateActor);
  const assignActorOwner = useAppStore((s) => s.assignActorOwner);
  const setActorCover = useAppStore((s) => s.setActorCover);
  const updateTokenArtwork = useAppStore((s) => s.updateTokenArtwork);
  const levelUpActor = useAppStore((s) => s.levelUpActor);
  const spawnSummonForToken = useAppStore((s) => s.spawnSummonForToken);
  const startMapPlacement = useAppStore((s) => s.startMapPlacement);
  const adjustTokenHp = useAppStore((s) => s.adjustTokenHp);
  const toggleTokenCondition = useAppStore((s) => s.toggleTokenCondition);
  const rollAvrae = useAppStore((s) => s.rollAvrae);
  const rollTokenAttack = useAppStore((s) => s.rollTokenAttack);
  const castTokenSpell = useAppStore((s) => s.castTokenSpell);
  const grantSpellToActor = useAppStore((s) => s.grantSpellToActor);
  const grantFeatToActor = useAppStore((s) => s.grantFeatToActor);
  const saveActorToVault = useAppStore((s) => s.saveActorToVault);
  const adjustActorResource = useAppStore((s) => s.adjustActorResource);
  const addActorResource = useAppStore((s) => s.addActorResource);
  const removeActorResource = useAppStore((s) => s.removeActorResource);
  const useActorResourceAction = useAppStore((s) => s.useActorResourceAction);
  const toggleCombatOption = useAppStore((s) => s.toggleCombatOption);
  const addCombatToggle = useAppStore((s) => s.addCombatToggle);
  const removeCombatToggle = useAppStore((s) => s.removeCombatToggle);
  const addActorBuff = useAppStore((s) => s.addActorBuff);
  const removeActorBuff = useAppStore((s) => s.removeActorBuff);
  const clearActorConcentration = useAppStore((s) => s.clearActorConcentration);
  const spendLegendaryAction = useAppStore((s) => s.spendLegendaryAction);
  const equipOptionalFeature = useAppStore((s) => s.equipOptionalFeature);
  const unequipOptionalFeature = useAppStore((s) => s.unequipOptionalFeature);
  const toggleWeaponMastery = useAppStore((s) => s.toggleWeaponMastery);

  const { items: compendiumSpells } = useCompendiumCategory<Spell5e>('spell');
  const { items: compendiumFeats } = useCompendiumCategory<Feat5e>('feat');
  const { items: compendiumOptFeatures } = useCompendiumCategory<OptionalFeature5e>('optionalfeature');
  const { items: compendiumItems } = useCompendiumCategory<Item5e>('item');
  const { items: compendiumConditions } = useCompendiumCategory<Condition5e>('condition');

  const [tab, setTab] = useState<'main' | 'actions' | 'features' | 'spells' | 'feats' | 'inventory' | 'effects'>('actions');
  const [hpInput, setHpInput] = useState('');
  const [castLevels, setCastLevels] = useState<Record<string, number>>({});
  const [showSpellBrowser, setShowSpellBrowser] = useState(false);
  const [showOnlyEligibleSpells, setShowOnlyEligibleSpells] = useState(true);
  const [spellSearch, setSpellSearch] = useState('');
  const [showMassPrepare, setShowMassPrepare] = useState(false);
  const [showFeatBrowser, setShowFeatBrowser] = useState(false);
  const [featSearch, setFeatSearch] = useState('');
  const [optFilter, setOptFilter] = useState<string>('ALL');
  const [optSearch, setOptSearch] = useState('');
  const [showShop, setShowShop] = useState(false);
  const [shopSearch, setShopSearch] = useState('');
  const [feedback, setFeedback] = useState<string | null>(null);
  const [showLevelUp, setShowLevelUp] = useState(false);
  const [showSummonMenu, setShowSummonMenu] = useState(false);
  const [showArtworkPopover, setShowArtworkPopover] = useState(false);
  const [artUrlDraft, setArtUrlDraft] = useState('');
  const [artCorsStatus, setArtCorsStatus] = useState<string | null>(null);

  // Master Engine inline builders
  const [showAddCounter, setShowAddCounter] = useState(false);
  const [ctrName, setCtrName] = useState('');
  const [ctrMax, setCtrMax] = useState('3');
  const [ctrReset, setCtrReset] = useState<ResourceResetType>('short_rest');
  const [ctrScalePb, setCtrScalePb] = useState(false);

  const [showAddToggle, setShowAddToggle] = useState(false);
  const [togLabel, setTogLabel] = useState('');
  const [togAtk, setTogAtk] = useState('0');
  const [togDmg, setTogDmg] = useState('0');
  const [togDice, setTogDice] = useState('');
  const [togDmgType, setTogDmgType] = useState<DamageType>('radiant');
  const [togAdv, setTogAdv] = useState(false);
  const [togAutoReset, setTogAutoReset] = useState(true);

  const [showAddBuff, setShowAddBuff] = useState(false);
  const [buffName, setBuffName] = useState('');
  const [buffTarget, setBuffTarget] = useState<ActiveEffectModifier['target']>('ac');
  const [buffValue, setBuffValue] = useState('2');
  const [buffRounds, setBuffRounds] = useState('10');

  const activeTok = tokenId ? tokens.find((t) => t.id === tokenId) : undefined;
  const activeActorId = activeTok?.metadata.actorId as string | undefined;
  const activeActor = activeActorId ? actors[activeActorId] : undefined;

  useEffect(() => {
    if (!activeActor || !activeActorId) return;
    let alive = true;
    hydrateActorDescriptions(activeActor).then((hydrated) => {
      if (!alive || hydrated === activeActor) return;
      updateActor(activeActorId, () => hydrated);
    });
    return () => {
      alive = false;
    };
  }, [activeActorId]);

  if (!tokenId) return null;
  const tok = activeTok;
  const actor = activeActor;
  if (!tok || !actor) return null;

  const role = liveObrMode ? obrRole : perspective === 'GM' ? 'GM' : 'PLAYER';
  const playerId = liveObrMode ? obrPlayerId : perspective;
  const isGm = role === 'GM';
  const accessLevel = getSheetAccessLevel(actor, role, playerId);
  const isFrozenForUser = !canEditActor(actor, role, playerId, settings.paused);
  const effAbilities = getEffectiveAbilities(actor);
  const weaponActions = buildWeaponActionsFromInventory(actor);
  const choicesLeft = openChoices(actor).length;
  const classFeatures = compileFeatures(actor).features;
  const ruleButtons = [...featureActions(actor), ...effectButtons(actor)];
  const featurePools = new Set(compileFeatures(actor).pools.map((p) => p.it.id));
  const training = getSkillTraining(actor);
  const allActions = [
    ...actor.actions,
    ...(actor.classes.length > 0 && !actor.polymorph && !actor.actions.some((a) => /unarmed strike/i.test(a.name)) ? [unarmedStrike(actor, effAbilities)] : []),
    ...weaponActions.filter((wa) => !actor.actions.some((a) => a.name.toLowerCase() === wa.name.toLowerCase())),
  ];
  const spellEvalList = evaluateSpellsForActor(actor, compendiumSpells, {
    ruleset: settings.ruleset,
    blocklist: settings.blocklist,
    enforceLevel: true,
  });
  const attunedCount = getAttunedCount(actor);
  const totalWeight = getTotalWeightLb(actor);
  const carryCap = getCarryingCapacityLb(actor);

  /** The slot level picked for a spell, or else the lowest one that still has a slot. */
  const castLevelFor = (sp: ActorSpellEntry) => castLevels[sp.spellId] ?? usableSlotLevels(actor, sp)[0] ?? knownSlotLevels(actor, sp)[0] ?? sp.level;

  const notify = (msg: string) => {
    setFeedback(msg);
    setTimeout(() => setFeedback(null), 2600);
  };

  const handleHpDelta = (sign: 1 | -1) => {
    const val = Math.abs(Number(hpInput) || 5);
    adjustTokenHp(tok.id, sign * val);
    setHpInput('');
  };

  const handleUseItem = (instanceId: string) => {
    const res = spendChargeOrConsume(actor, instanceId, 1);
    if (res.error) {
      notify(res.error);
      return;
    }
    const it = res.item;
    const linked = !it?.consumableEffect?.healDice && it?.linkedSpell;
    const spDef = linked ? compendiumSpells.find((s) => s.name.toLowerCase() === linked.toLowerCase()) : undefined;
    if (spDef) {
      // The charge is spent by the cast itself, so nothing is lost when a target is missing.
      castTokenSpell(tok.id, { ...spellToActorEntry(spDef), paidByItemId: instanceId }, spDef.level);
      return;
    }
    updateActor(actor.id, () => res.actor);
    if (it?.consumableEffect?.healDice) {
      const r = rollAvrae(`!r ${it.consumableEffect.healDice}`, tok.id);
      if (r) adjustTokenHp(tok.id, r.total);
      notify(`Drank ${it.name} and regained ${r?.total ?? 0} HP`);
    } else if (it?.linkedSpell) {
      notify(`${it.linkedSpell} is not in your books, so ${it.name} only used a charge`);
    } else {
      notify(`Used ${it?.name}`);
    }
  };

  if (accessLevel === 'protected') {
    return (
      <div className={`${fullPage ? 'h-screen w-screen' : 'fixed right-3 top-14 z-50 w-[92vw] max-w-md rounded-2xl'} flex flex-col border border-rose-500/40 bg-slate-900/98 shadow-2xl overflow-hidden`}>
        <div className="flex items-center justify-between border-b border-slate-800 bg-slate-950 px-4 py-3">
          <div className="flex items-center gap-2 font-bold text-sm text-white">
            <Lock className="h-4 w-4 text-rose-400" />
            <span>{actor.name} — restricted information</span>
          </div>
          <button
            onClick={() => closePlutoniumSheet(setActiveSheetTokenId)}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white cursor-pointer"
            aria-label="Close Sheet"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="p-5 text-center space-y-2 text-xs text-slate-300">
          <img src={tok.imageUrl} alt={actor.name} className="mx-auto h-16 w-16 rounded-full border-2 border-rose-500/60" />
          <div className="text-sm font-bold text-rose-300">GM only (Protected Statblock)</div>
          <p className="text-slate-400">
            Players cannot view or edit a monster's Statblock, AC, hidden HP or Actions
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className={`${fullPage ? 'h-screen w-screen' : 'fixed right-3 top-14 bottom-12 z-50 w-[94vw] max-w-[540px] rounded-2xl'} flex flex-col border border-slate-700 bg-slate-900/98 shadow-2xl backdrop-blur-md overflow-hidden`}>
      {/* Header */}
      <div className="relative border-b border-slate-800 bg-slate-950 px-4 py-3 space-y-2">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              disabled={isFrozenForUser}
              onClick={() => {
                setArtUrlDraft(actor.tokenUrl || '');
                setArtCorsStatus(null);
                setShowArtworkPopover((v) => !v);
                setShowSummonMenu(false);
              }}
              className="relative group shrink-0 cursor-pointer disabled:cursor-default"
              title="Click to change the Token Artwork (HTTPS URL / 11 PNG Presets)"
            >
              <img
                src={tok.imageUrl}
                alt={actor.name}
                className="h-11 w-11 rounded-full border-2 border-sky-400/70 bg-slate-800 object-cover group-hover:border-amber-400 transition"
              />
              <span className="absolute -bottom-0.5 -right-0.5 rounded-full bg-slate-900 border border-slate-600 p-0.5 text-sky-300 opacity-85 group-hover:opacity-100">
                <ImageIcon className="h-2.5 w-2.5" />
              </span>
            </button>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 flex-wrap">
                <h2 className="truncate text-sm font-black text-white">{actor.name}</h2>
                {actor.polymorph && (
                  <span className="rounded bg-purple-500/30 px-1.5 py-0.5 text-[10px] font-bold text-purple-200">
                    Polymorphed
                  </span>
                )}
                {accessLevel === 'readonly' && (
                  <span className="inline-flex items-center gap-0.5 rounded bg-sky-500/20 px-1.5 py-0.5 text-[10px] font-bold text-sky-300">
                    <Lock className="h-3 w-3" /> Read-Only
                  </span>
                )}
                {settings.paused && !isGm && (
                  <span className="inline-flex items-center gap-0.5 rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-bold text-amber-300">
                    <Lock className="h-3 w-3" /> PAUSED
                  </span>
                )}
              </div>
              <div className="truncate text-[11px] text-slate-400">
                {actor.kind === 'pc'
                  ? `${actor.race || ''} • ${actor.classes.map((c) => `${c.className} ${c.level}`).join('/')} • Lv ${actor.level}`
                  : `CR ${actor.cr || '?'} • ${actor.size} ${actor.type} • ${actor.sourceRef || ''}`}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {actor.kind === 'pc' && actor.level < 20 && !isFrozenForUser && (
              <button
                onClick={() => setShowLevelUp(true)}
                className="inline-flex items-center gap-1 rounded-lg bg-amber-500 px-2 py-1 text-[10px] font-black text-slate-950 hover:bg-amber-400 cursor-pointer"
                title="Level Up / Multiclass Wizard"
              >
                <ArrowUpCircle className="h-3.5 w-3.5" /> Level Up
              </button>
            )}
            {isGm && (
              <button
                onClick={() => setPolymorphTokenId(tok.id)}
                className="rounded-lg bg-slate-800 p-1.5 text-purple-300 hover:bg-slate-700 cursor-pointer"
                title="Polymorph / Wild Shape"
              >
                <Wand2 className="h-4 w-4" />
              </button>
            )}
            <button
              onClick={async () => {
                await saveActorToVault(actor);
                notify(`Saved ${actor.name} to the Character Vault`);
              }}
              className="rounded-lg bg-slate-800 p-1.5 text-emerald-300 hover:bg-slate-700 cursor-pointer"
              title="Save this character to the Owlbear Character Vault"
            >
              <Save className="h-4 w-4" />
            </button>
            <button
              onClick={() => window.open(`#/sheet?tokenId=${encodeURIComponent(tok.id)}`, '_blank', 'width=560,height=740')}
              className="rounded-lg bg-slate-800 p-1.5 text-slate-300 hover:bg-slate-700 cursor-pointer"
              title="Pop out to a new window"
            >
              <ExternalLink className="h-4 w-4" />
            </button>
            <button
              onClick={() => closePlutoniumSheet(setActiveSheetTokenId)}
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* v2.0.0 Quick Controls Row: Owner (GM) • Cover Toggle • + Summon */}
        <div className="flex flex-wrap items-center justify-between gap-1.5 text-[10px]">
          <div className="flex flex-wrap items-center gap-1.5">
            {isGm && (
              <label className="inline-flex items-center gap-1 text-slate-400">
                Owner:
                <select
                  value={actor.ownerPlayerId || ''}
                  onChange={(e) => assignActorOwner(actor.id, e.target.value)}
                  className="rounded bg-slate-900 border border-slate-700 px-1.5 py-0.5 text-[10px] text-slate-200 cursor-pointer"
                >
                  <option value="">Unassigned</option>
                  {partyPlayers.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <div className="inline-flex items-center rounded-md border border-slate-700 bg-slate-900 overflow-hidden">
              {(
                [
                  { id: 'none', label: 'No Cover' },
                  { id: 'half', label: 'Half +2' },
                  { id: 'three_quarters', label: '3/4 +5' },
                ] as const
              ).map((opt) => {
                const active = (actor.cover || 'none') === opt.id;
                return (
                  <button
                    key={opt.id}
                    disabled={isFrozenForUser}
                    onClick={() => {
                      setActorCover(actor.id, opt.id);
                      notify(`Set Cover: ${opt.label}`);
                    }}
                    className={`px-2 py-0.5 font-semibold cursor-pointer disabled:opacity-40 ${
                      active ? 'bg-sky-600 text-white' : 'text-slate-400 hover:bg-slate-800 hover:text-slate-200'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>

          {!isFrozenForUser && (
            <button
              onClick={() => {
                setShowSummonMenu((v) => !v);
                setShowArtworkPopover(false);
              }}
              className="inline-flex items-center gap-1 rounded-md border border-cyan-500/40 bg-cyan-500/15 px-2 py-0.5 font-bold text-cyan-200 hover:bg-cyan-500/30 cursor-pointer"
            >
              + Summon
            </button>
          )}
        </div>

        {/* Token Artwork Popover */}
        {showArtworkPopover && (
          <div className="rounded-xl border border-sky-500/50 bg-slate-900 p-3 shadow-2xl space-y-2.5 text-[11px]">
            <div className="flex items-center justify-between">
              <span className="font-bold text-sky-300">Token Artwork (HTTPS URL / 11 PNG Presets)</span>
              <button onClick={() => setShowArtworkPopover(false)} className="text-slate-400 hover:text-white cursor-pointer">
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
            <div className="flex gap-1.5">
              <input
                value={artUrlDraft}
                onChange={(e) => setArtUrlDraft(e.target.value)}
                placeholder="https://example.com/token.png"
                className="flex-1 rounded-lg bg-slate-950 border border-slate-700 px-2.5 py-1 text-[11px]"
              />
              <button
                onClick={() => {
                  const u = artUrlDraft.trim();
                  if (!u) return;
                  setArtCorsStatus('Testing...');
                  const probe = new Image();
                  probe.crossOrigin = 'anonymous';
                  probe.onload = () => setArtCorsStatus(`✅ Loaded (${probe.naturalWidth}×${probe.naturalHeight})`);
                  probe.onerror = () => setArtCorsStatus('❌ Could not load / blocked by CORS');
                  probe.src = u;
                }}
                className="rounded-lg bg-slate-800 border border-slate-600 px-2 py-1 text-[10px] font-semibold hover:bg-slate-700 cursor-pointer shrink-0"
              >
                Test CORS
              </button>
            </div>
            {artCorsStatus && <div className="text-[10px] text-amber-200">{artCorsStatus}</div>}
            <div className="flex gap-1.5">
              <button
                onClick={async () => {
                  await updateTokenArtwork(tok.id, artUrlDraft.trim() || undefined);
                  setShowArtworkPopover(false);
                }}
                className="rounded-lg bg-sky-600 px-3 py-1 text-[10px] font-bold text-white hover:bg-sky-500 cursor-pointer"
              >
                Save image
              </button>
              <button
                onClick={async () => {
                  setArtUrlDraft('');
                  await updateTokenArtwork(tok.id, undefined);
                  setShowArtworkPopover(false);
                }}
                className="rounded-lg bg-slate-800 px-3 py-1 text-[10px] text-slate-300 hover:bg-slate-700 cursor-pointer"
              >
                Reset to default
              </button>
            </div>
            <div>
              <div className="text-[10px] text-slate-400 mb-1">Preset Tokens (11 PNG):</div>
              <div className="grid grid-cols-6 gap-1.5">
                {TOKEN_ART_PRESETS.map((key) => {
                  const presetUrl = getHostedTokenUrl(key, key === 'pc');
                  return (
                    <button
                      key={key}
                      onClick={async () => {
                        setArtUrlDraft(presetUrl);
                        await updateTokenArtwork(tok.id, presetUrl);
                        notify(`Changed the image to ${key}.png`);
                      }}
                      className="flex flex-col items-center gap-0.5 rounded-lg border border-slate-700 bg-slate-950 p-1 hover:border-sky-400 cursor-pointer"
                    >
                      <img src={presetUrl} alt={key} className="h-8 w-8 rounded-full object-cover" />
                      <span className="text-[8px] text-slate-300 truncate w-full text-center">{key}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {/* Summon Picker Popover */}
        {showSummonMenu && (
          <div className="rounded-xl border border-cyan-500/50 bg-slate-900 p-3 shadow-2xl space-y-2 text-[11px]">
            <div className="flex items-center justify-between">
              <span className="font-bold text-cyan-300">✨ Summon / Companion Quick-Spawner</span>
              <button onClick={() => setShowSummonMenu(false)} className="text-slate-400 hover:text-white cursor-pointer">
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              {SUMMON_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  onClick={async () => {
                    const res = await spawnSummonForToken(tok.id, preset.id);
                    if (res.ok) notify(`Summoned ${preset.name}!`);
                    else notify(`⚠️ ${res.error}`);
                    setShowSummonMenu(false);
                  }}
                  className="text-left rounded-lg border border-slate-700 bg-slate-950 p-2 hover:border-cyan-400 hover:bg-slate-800 cursor-pointer"
                >
                  <div className="font-bold text-white">{preset.name}</div>
                  <div className="text-[9px] text-slate-400 leading-tight">{preset.subtitle}</div>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Quick Vitals Strip */}
      <div className="grid grid-cols-4 gap-2 border-b border-slate-800 bg-slate-950/60 px-4 py-2 text-center text-xs">
        <div className="rounded-lg border border-slate-800 bg-slate-900 p-1.5">
          <div className="text-[10px] text-slate-400">HP / Temp</div>
          <div className="font-mono font-black text-emerald-400">
            {actor.hp}{actor.tempHp > 0 ? `+${actor.tempHp}` : ''}/{actor.maxHp}
          </div>
        </div>
        <div className="rounded-lg border border-slate-800 bg-slate-900 p-1.5">
          <div className="text-[10px] text-slate-400">AC</div>
          <div className="font-mono font-black text-sky-300">{actor.ac}</div>
        </div>
        <div className="rounded-lg border border-slate-800 bg-slate-900 p-1.5">
          <div className="text-[10px] text-slate-400">Speed</div>
          <div className="font-mono font-bold text-slate-200">{actor.speed}</div>
        </div>
        <div className="rounded-lg border border-slate-800 bg-slate-900 p-1.5 flex items-center gap-1 justify-center">
          <input
            type="number"
            value={hpInput}
            onChange={(e) => setHpInput(e.target.value)}
            placeholder="5"
            disabled={isFrozenForUser}
            className="w-10 rounded bg-slate-950 px-1 py-0.5 text-center font-mono text-xs border border-slate-700"
          />
          <button disabled={isFrozenForUser} onClick={() => handleHpDelta(-1)} className="rounded bg-rose-600 px-1.5 py-0.5 font-bold text-white cursor-pointer disabled:opacity-40">-</button>
          <button disabled={isFrozenForUser} onClick={() => handleHpDelta(1)} className="rounded bg-emerald-600 px-1.5 py-0.5 font-bold text-white cursor-pointer disabled:opacity-40">+</button>
        </div>
      </div>

      {feedback && (
        <div className="bg-emerald-500/20 border-b border-emerald-500/40 px-4 py-1.5 text-xs font-semibold text-emerald-200">
          {feedback}
        </div>
      )}

      {/* Tabs */}
      <div className="flex overflow-x-auto whitespace-nowrap border-b border-slate-800 bg-slate-900 text-[11px] font-bold">
        {[
          { id: 'main', label: 'Stats & Skills', icon: Shield },
          { id: 'actions', label: 'Actions', icon: Swords },
          ...(actor.classes.length > 0 ? [{ id: 'features', label: `Features${choicesLeft > 0 ? ` (${choicesLeft} to choose)` : ''}`, icon: BookOpen }] : []),
          { id: 'spells', label: `Spells (${actor.spells.length})`, icon: Sparkles },
          { id: 'feats', label: `Feats & Opts (${actor.feats.length + (actor.optionalFeatures?.length || 0)})`, icon: Award },
          { id: 'inventory', label: `Inventory (${actor.inventory.length})`, icon: Backpack },
          { id: 'effects', label: 'Conditions', icon: Heart },
        ].map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            onClick={() => setTab(id as typeof tab)}
            className={`inline-flex items-center gap-1 px-3 py-2 border-b-2 transition cursor-pointer ${
              tab === id ? 'border-sky-400 text-sky-300' : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            <Icon className="h-3.5 w-3.5" />
            {label}
          </button>
        ))}
      </div>

      {/* Body */}
      <div className="flex-1 overflow-y-auto p-3.5 space-y-3 text-xs">
        {/* === STATS & SKILLS === */}
        {tab === 'main' && (
          <div className="space-y-3">
            <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
              {(['str', 'dex', 'con', 'int', 'wis', 'cha'] as AbilityKey[]).map((ab) => {
                const score = effAbilities[ab];
                const mod = abilityMod(score);
                const saveMod = getSaveModifier(actor, ab);
                return (
                  <div key={ab} className="rounded-xl border border-slate-800 bg-slate-950 p-2 text-center space-y-1">
                    <div className="text-[10px] font-bold text-slate-400">{ABILITY_LABELS[ab]}</div>
                    <button
                      disabled={isFrozenForUser}
                      onClick={() => rollAvrae(`!c ${ab}`, tok.id)}
                      className="block w-full rounded bg-slate-900 py-0.5 text-base font-black text-sky-300 hover:bg-slate-800 cursor-pointer"
                      title={`Roll ${ABILITY_LABELS[ab]} Check`}
                    >
                      {formatSigned(mod)}
                    </button>
                    <div className="text-[11px] font-mono text-slate-300">{score}</div>
                    <button
                      disabled={isFrozenForUser}
                      onClick={() => rollAvrae(`!s ${ab}`, tok.id)}
                      className="w-full rounded border border-slate-700 py-0.5 text-[10px] text-amber-300 hover:bg-slate-800 cursor-pointer"
                    >
                      Save {formatSigned(saveMod)}
                    </button>
                  </div>
                );
              })}
            </div>

            <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3">
              <div className="mb-2 font-bold text-slate-200">Skills (click to roll Avrae Virtual Dice)</div>
              <div className="grid grid-cols-2 gap-1.5">
                {(Object.keys(SKILL_TO_ABILITY) as SkillKey[]).map((sk) => {
                  const mod = getSkillModifier(actor, sk);
                  const isProf = training.proficient.has(sk);
                  const isExp = training.expert.has(sk);
                  return (
                    <button
                      key={sk}
                      disabled={isFrozenForUser}
                      onClick={() => rollAvrae(`!c ${sk}`, tok.id)}
                      className="flex items-center justify-between rounded-md border border-slate-800 bg-slate-900/70 px-2 py-1 text-left hover:border-sky-500/50 cursor-pointer"
                    >
                      <span className="capitalize truncate">
                        {isExp ? '★★ ' : isProf ? '● ' : ''}
                        {sk}
                      </span>
                      <span className="font-mono font-bold text-sky-300">{formatSigned(mod)}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {/* === ACTIONS === */}
        {tab === 'actions' && (
          <div className="space-y-2.5">
            {actor.concentratingOn && (
              <div className="flex items-center justify-between rounded-lg border border-indigo-500/50 bg-indigo-500/15 px-3 py-2 text-xs">
                <span>🎯 Concentrating on: <strong>{actor.concentratingOn.spellName}</strong></span>
                <button
                  onClick={() => clearActorConcentration(actor.id)}
                  className="text-indigo-200 hover:text-white underline cursor-pointer"
                >
                  Stop
                </button>
              </div>
            )}

            {/* Boss Legendary Actions Bar */}
            {actor.legendaryMax && actor.legendaryMax > 0 && (
              <div className="flex items-center justify-between rounded-xl border border-purple-500/45 bg-purple-950/35 px-3 py-2 text-xs">
                <div className="flex items-center gap-2">
                  <span className="font-black text-purple-200">👑 Legendary Actions</span>
                  <span className="font-mono font-bold text-purple-100">
                    {actor.legendaryCurrent ?? actor.legendaryMax}/{actor.legendaryMax}
                  </span>
                </div>
                <div className="flex items-center gap-1">
                  <button
                    disabled={isFrozenForUser || (actor.legendaryCurrent ?? actor.legendaryMax) <= 0}
                    onClick={() => spendLegendaryAction(actor.id, 1)}
                    className="rounded bg-purple-600 px-2 py-0.5 text-[10px] font-bold text-white hover:bg-purple-500 cursor-pointer disabled:opacity-35"
                  >
                    Use LA (-1)
                  </button>
                  <button
                    disabled={isFrozenForUser}
                    onClick={() =>
                      updateActor(actor.id, (a) => ({
                        ...a,
                        legendaryCurrent: a.legendaryMax,
                        updatedAt: Date.now(),
                      }))
                    }
                    className="rounded border border-purple-500/40 bg-slate-900 px-2 py-0.5 text-[10px] font-semibold text-purple-200 hover:bg-slate-800 cursor-pointer"
                  >
                    Reset
                  </button>
                </div>
              </div>
            )}

            {/* Resource Pools Bar (Always visible so custom Counters can be added for ANY book/class!) */}
            <div className="rounded-xl border border-slate-800 bg-slate-950/90 p-2.5 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <div className="text-[10px] font-bold uppercase tracking-wide text-cyan-300">
                  Resource Counters ({actor.race || 'Character'})
                </div>
                <button
                  disabled={isFrozenForUser}
                  onClick={() => setShowAddCounter((v) => !v)}
                  className="inline-flex items-center gap-0.5 rounded bg-cyan-600/25 border border-cyan-500/40 px-1.5 py-0.5 text-[10px] font-bold text-cyan-200 hover:bg-cyan-600/40 cursor-pointer disabled:opacity-40"
                >
                  <Plus className="h-3 w-3" /> Counter
                </button>
              </div>

              {showAddCounter && (
                <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-cyan-500/30 bg-slate-900 p-2 text-[10px]">
                  <input
                    value={ctrName}
                    onChange={(e) => setCtrName(e.target.value)}
                    placeholder="Name, e.g. Ki Points"
                    className="min-w-[110px] flex-1 rounded border border-slate-700 bg-slate-950 px-2 py-1 text-slate-100"
                  />
                  <input
                    type="number"
                    min={1}
                    value={ctrMax}
                    onChange={(e) => setCtrMax(e.target.value)}
                    disabled={ctrScalePb}
                    className="w-12 rounded border border-slate-700 bg-slate-950 px-1.5 py-1 text-center font-mono"
                    title="Max Uses"
                  />
                  <select
                    value={ctrReset}
                    onChange={(e) => setCtrReset(e.target.value as ResourceResetType)}
                    className="rounded border border-slate-700 bg-slate-950 px-1.5 py-1 text-slate-100"
                  >
                    <option value="short_rest">SR</option>
                    <option value="long_rest">LR</option>
                    <option value="dawn">Dawn</option>
                    <option value="turn">Turn</option>
                  </select>
                  <label className="inline-flex items-center gap-1 text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={ctrScalePb}
                      onChange={(e) => setCtrScalePb(e.target.checked)}
                    />
                    Scale PB
                  </label>
                  <button
                    onClick={() => {
                      const clean = ctrName.trim();
                      if (!clean) return;
                      const maxVal = ctrScalePb ? Math.max(1, actor.proficiencyBonus) : Math.max(1, Number(ctrMax) || 1);
                      addActorResource(actor.id, {
                        name: clean,
                        source: 'Custom',
                        current: maxVal,
                        max: maxVal,
                        reset: ctrReset,
                        scaleWithPb: ctrScalePb,
                      });
                      setCtrName('');
                      setShowAddCounter(false);
                      notify(`Added Counter "${clean}"`);
                    }}
                    className="rounded bg-emerald-600 px-2 py-1 font-bold text-white hover:bg-emerald-500 cursor-pointer"
                  >
                    Save
                  </button>
                </div>
              )}

              {actor.resources && actor.resources.length > 0 ? (
                <div className="flex flex-wrap gap-1.5">
                  {actor.resources.map((res) => (
                    <div
                      key={res.id}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-[11px]"
                    >
                      <span className="font-semibold text-slate-100">{res.name}</span>
                      <span className="rounded bg-slate-800 px-1 py-0.5 text-[9px] font-mono text-amber-300">
                        {res.reset === 'short_rest' ? 'SR' : res.reset === 'long_rest' ? 'LR' : res.reset === 'dawn' ? 'Dawn' : 'Turn'}
                      </span>
                      <button
                        disabled={isFrozenForUser || res.current <= 0}
                        onClick={() => adjustActorResource(actor.id, res.id, -1)}
                        className="h-4 w-4 rounded bg-slate-800 text-center font-bold text-slate-200 hover:bg-slate-700 cursor-pointer disabled:opacity-30"
                        aria-label={`Decrease ${res.name}`}
                      >
                        -
                      </button>
                      <span className="font-mono font-bold text-emerald-300">
                        {res.current}/{res.max}
                      </span>
                      <button
                        disabled={isFrozenForUser || res.current >= res.max}
                        onClick={() => adjustActorResource(actor.id, res.id, 1)}
                        className="h-4 w-4 rounded bg-slate-800 text-center font-bold text-slate-200 hover:bg-slate-700 cursor-pointer disabled:opacity-30"
                        aria-label={`Increase ${res.name}`}
                      >
                        +
                      </button>
                      {!featurePools.has(res.id) && <button
                        disabled={isFrozenForUser}
                        onClick={() => removeActorResource(actor.id, res.id)}
                        className="ml-0.5 text-slate-500 hover:text-rose-400 cursor-pointer disabled:opacity-30"
                        title={`Remove ${res.name}`}
                        aria-label={`Remove ${res.name}`}
                      >
                        ×
                      </button>}
                    </div>
                  ))}
                </div>
              ) : (
                <div className="text-[10px] text-slate-500">No Counters yet — press + Counter to add resource points from supplement books</div>
              )}
            </div>

            {/* Pre-Roll Combat Toggles Bar (Always visible so custom Bonus Dice Toggles can be added!) */}
            <div className="rounded-xl border border-slate-800 bg-slate-950/90 p-2.5 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <div className="text-[10px] font-bold uppercase tracking-wide text-amber-300">
                  Pre-Roll Combat Toggles &amp; Bonus Dice
                </div>
                <button
                  disabled={isFrozenForUser}
                  onClick={() => setShowAddToggle((v) => !v)}
                  className="inline-flex items-center gap-0.5 rounded bg-amber-500/20 border border-amber-500/40 px-1.5 py-0.5 text-[10px] font-bold text-amber-200 hover:bg-amber-500/35 cursor-pointer disabled:opacity-40"
                >
                  <Plus className="h-3 w-3" /> Dice Toggle
                </button>
              </div>

              {showAddToggle && (
                <div className="space-y-1.5 rounded-lg border border-amber-500/30 bg-slate-900 p-2 text-[10px]">
                  <div className="flex flex-wrap gap-1.5">
                    <input
                      value={togLabel}
                      onChange={(e) => setTogLabel(e.target.value)}
                      placeholder="Name, e.g. Smite +2d8"
                      className="min-w-[120px] flex-1 rounded border border-slate-700 bg-slate-950 px-2 py-1 text-slate-100"
                    />
                    <input
                      value={togDice}
                      onChange={(e) => setTogDice(e.target.value)}
                      placeholder="Dice, e.g. 2d8"
                      className="w-20 rounded border border-slate-700 bg-slate-950 px-2 py-1 font-mono text-amber-200"
                    />
                    <select
                      value={togDmgType}
                      onChange={(e) => setTogDmgType(e.target.value as DamageType)}
                      className="rounded border border-slate-700 bg-slate-950 px-1.5 py-1 text-slate-100"
                    >
                      {(['radiant', 'fire', 'cold', 'lightning', 'necrotic', 'force', 'psychic', 'poison', 'acid', 'thunder', 'slashing', 'piercing', 'bludgeoning'] as DamageType[]).map((dt) => (
                        <option key={dt} value={dt}>{dt}</option>
                      ))}
                    </select>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <label className="inline-flex items-center gap-1 text-slate-300">
                      Atk Δ
                      <input type="number" value={togAtk} onChange={(e) => setTogAtk(e.target.value)} className="w-11 rounded border border-slate-700 bg-slate-950 px-1 py-0.5 text-center font-mono" />
                    </label>
                    <label className="inline-flex items-center gap-1 text-slate-300">
                      Flat Dmg Δ
                      <input type="number" value={togDmg} onChange={(e) => setTogDmg(e.target.value)} className="w-11 rounded border border-slate-700 bg-slate-950 px-1 py-0.5 text-center font-mono" />
                    </label>
                    <label className="inline-flex items-center gap-1 text-slate-300 cursor-pointer">
                      <input type="checkbox" checked={togAdv} onChange={(e) => setTogAdv(e.target.checked)} />
                      Adv
                    </label>
                    <label className="inline-flex items-center gap-1 text-slate-300 cursor-pointer">
                      <input type="checkbox" checked={togAutoReset} onChange={(e) => setTogAutoReset(e.target.checked)} />
                      Auto-reset
                    </label>
                    <button
                      onClick={() => {
                        const clean = togLabel.trim();
                        if (!clean) return;
                        addCombatToggle(actor.id, {
                          label: clean,
                          source: 'Custom',
                          kind: togDice.trim() ? 'bonus_dice' : 'custom',
                          attackDelta: Number(togAtk) || undefined,
                          damageDelta: Number(togDmg) || undefined,
                          damageDice: togDice.trim() || undefined,
                          damageType: togDice.trim() ? togDmgType : undefined,
                          critDoubles: true,
                          appliesTo: 'all',
                          grantsAdvantage: togAdv || undefined,
                          autoResetAfterRoll: togAutoReset,
                          enabled: false,
                        });
                        setTogLabel('');
                        setTogDice('');
                        setTogAtk('0');
                        setTogDmg('0');
                        setShowAddToggle(false);
                        notify(`Added Toggle "${clean}"`);
                      }}
                      className="ml-auto rounded bg-emerald-600 px-2.5 py-1 font-bold text-white hover:bg-emerald-500 cursor-pointer"
                    >
                      Save
                    </button>
                  </div>
                </div>
              )}

              {actor.combatToggles && actor.combatToggles.length > 0 ? (
                <div className="flex flex-wrap gap-1.5">
                  {actor.combatToggles.map((tog) => (
                    <div
                      key={tog.id}
                      className={`inline-flex items-center gap-1 rounded-lg border pl-2 pr-1 py-1 text-[11px] font-bold transition ${
                        tog.enabled
                          ? 'border-amber-400 bg-amber-500/25 text-amber-200 shadow'
                          : 'border-slate-700 bg-slate-900 text-slate-400 hover:text-white'
                      }`}
                    >
                      <button
                        disabled={isFrozenForUser}
                        onClick={() => toggleCombatOption(actor.id, tog.id)}
                        className="inline-flex items-center gap-1 cursor-pointer disabled:opacity-40"
                      >
                        <span>{tog.enabled ? '✓' : '○'}</span>
                        <span>{tog.label}</span>
                        {tog.damageDice && (
                          <span className="rounded bg-amber-500/20 px-1 py-0.5 font-mono text-[9px] text-amber-300">
                            +{tog.damageDice}
                          </span>
                        )}
                      </button>
                      {tog.kind !== 'feature' && <button
                        disabled={isFrozenForUser}
                        onClick={() => removeCombatToggle(actor.id, tog.id)}
                        className="px-1 text-slate-500 hover:text-rose-400 cursor-pointer disabled:opacity-30"
                        title={`Remove ${tog.label}`}
                        aria-label={`Remove ${tog.label}`}
                      >
                        ×
                      </button>}
                    </div>
                  ))}
                </div>
              ) : (
                <div className="text-[10px] text-slate-500">No Toggles yet — press + Dice Toggle to add bonus damage dice (e.g. Sneak Attack, Divine Smite)</div>
              )}
            </div>

            {needsSync(actor) && (
              <button
                onClick={() => setTab('features')}
                className="block w-full rounded-lg border border-sky-500/40 bg-sky-500/10 p-2 text-left text-[11px] text-sky-200 cursor-pointer"
              >
                This character was made with an older version. Open the Features tab and press Refresh features.
              </button>
            )}
            {ruleButtons.length > 0 && (
              <div className="rounded-xl border border-amber-500/30 bg-slate-950/75 p-3 space-y-2">
                <div className="font-bold text-slate-200">Feature &amp; spell buttons</div>
                <div className="flex flex-wrap gap-1.5">
                  {ruleButtons.map((a, i) => <FeatureButton key={`${a.id}-${i}`} tokenId={tok.id} actor={actor} action={a} disabled={isFrozenForUser} />)}
                </div>
              </div>
            )}

            {allActions.map((act) => {
              const linkedRes = act.resourceId
                ? (actor.resources || []).find((r) => r.id === act.resourceId)
                : undefined;
              const isResourceAct = Boolean(act.resourceId || act.healDice || act.tempHpDice);
              const outOfUses = Boolean(linkedRes && linkedRes.current <= 0);
              return (
              <div key={act.id} className="rounded-xl border border-slate-800 bg-slate-950/75 p-3 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="font-bold text-slate-100">
                    {act.name}{' '}
                    <span className="ml-1 rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-normal uppercase text-slate-400">
                      {act.category}
                    </span>
                    {act.recharge && (
                      <span className="ml-1 rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] text-amber-300">
                        Recharge {act.recharge}
                      </span>
                    )}
                    {act.isHeavyWeapon && (
                      <span className="ml-1 rounded bg-rose-500/15 px-1.5 py-0.5 text-[10px] text-rose-300">
                        Heavy
                      </span>
                    )}
                    {act.mastery && (
                      <span
                        className={`ml-1 rounded px-1.5 py-0.5 text-[10px] font-bold uppercase ${
                          act.mastered
                            ? 'bg-emerald-500/25 border border-emerald-400/50 text-emerald-200'
                            : 'bg-slate-800 text-slate-400'
                        }`}
                      >
                        {act.mastered ? '★ ' : ''}{act.mastery}
                      </span>
                    )}
                  </div>
                  {isResourceAct ? (
                    <button
                      disabled={isFrozenForUser || outOfUses}
                      onClick={() => useActorResourceAction(tok.id, act)}
                      className="rounded-lg bg-amber-500 px-2.5 py-1 text-[11px] font-bold text-slate-950 hover:bg-amber-400 cursor-pointer disabled:opacity-40 shrink-0"
                    >
                      {act.saveAbility
                        ? `Use (DC ${act.saveDc})${linkedRes ? ` [${linkedRes.current}/${linkedRes.max}]` : ''}`
                        : `Use Ability${linkedRes ? ` [${linkedRes.current}/${linkedRes.max}]` : ''}`}
                    </button>
                  ) : (act.attackBonus !== undefined || act.multiattackRefs || act.saveAbility) && (
                    <div className="flex gap-1 shrink-0">
                      <button
                        disabled={isFrozenForUser}
                        onClick={() => rollTokenAttack(tok.id, act, 'normal')}
                        className="rounded-lg bg-sky-600 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-sky-500 cursor-pointer disabled:opacity-40"
                      >
                        {act.multiattackRefs ? 'Auto-Multiattack' : act.saveAbility && !act.attackBonus ? `Cast (DC ${act.saveDc})` : 'Attack'}
                      </button>
                      {act.attackBonus !== undefined && (
                        <>
                          <button disabled={isFrozenForUser} onClick={() => rollTokenAttack(tok.id, act, 'adv')} className="rounded bg-emerald-700 px-1.5 py-1 text-[10px] font-bold text-white cursor-pointer">ADV</button>
                          <button disabled={isFrozenForUser} onClick={() => rollTokenAttack(tok.id, act, 'dis')} className="rounded bg-rose-700 px-1.5 py-1 text-[10px] font-bold text-white cursor-pointer">DIS</button>
                        </>
                      )}
                    </div>
                  )}
                </div>
                <div className="text-[11px] text-slate-300 leading-relaxed">
                  <RichTagText text={act.description} />
                </div>
                {act.autoTriggers && act.autoTriggers.length > 0 && (
                  <div className="text-[10px] font-semibold text-amber-300">
                    ⚡ Auto-Trigger on hit: {act.autoTriggers.map((t) => `${t.name} (DC ${t.dc} ${t.ability.toUpperCase()} ${t.checkType === 'save' ? 'Save' : 'Check'})`).join(', ')}
                  </div>
                )}
              </div>
              );
            })}
          </div>
        )}

        {/* === CLASS FEATURES === */}
        {tab === 'features' && <FeaturesTab tokenId={tok.id} actor={actor} disabled={isFrozenForUser} notify={notify} />}

        {/* === SPELLS (Strict Class Filter + DM Grant + Mass Prepare) === */}
        {tab === 'spells' && (
          <div className="space-y-3">
            {/* Spell Slots */}
            {actor.spellSlots.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-800 bg-slate-950 p-2.5">
                <span className="text-[11px] font-bold text-indigo-300">Spell Save DC {getSpellSaveDc(actor)}</span>
                {actor.spellSlots.map((pool) => {
                  const isPact = Boolean(pool.isPact);
                  return (
                    <div
                      key={`${isPact ? 'pact' : 'std'}-${pool.level}`}
                      className={`flex items-center gap-1 rounded px-2 py-1 border ${
                        isPact
                          ? 'bg-purple-950/60 border-purple-500/60'
                          : 'bg-slate-900 border-slate-800'
                      }`}
                    >
                      <span className={`text-[10px] font-semibold ${isPact ? 'text-purple-200' : 'text-slate-400'}`}>
                        {isPact ? `Pact Lv${pool.level} (SR)` : `Lv${pool.level}`}
                      </span>
                      <button
                        onClick={() =>
                          updateActor(actor.id, (a) => ({
                            ...a,
                            spellSlots: a.spellSlots.map((p) =>
                              p.level === pool.level && Boolean(p.isPact) === isPact
                                ? { ...p, current: Math.max(0, p.current - 1) }
                                : p
                            ),
                          }))
                        }
                        className="text-rose-300 font-bold cursor-pointer"
                      >-</button>
                      <span className="font-mono font-bold text-white">{pool.current}/{pool.max}</span>
                      <button
                        onClick={() =>
                          updateActor(actor.id, (a) => ({
                            ...a,
                            spellSlots: a.spellSlots.map((p) =>
                              p.level === pool.level && Boolean(p.isPact) === isPact
                                ? { ...p, current: Math.min(p.max, p.current + 1) }
                                : p
                            ),
                          }))
                        }
                        className="text-emerald-300 font-bold cursor-pointer"
                      >+</button>
                    </div>
                  );
                })}
              </div>
            )}

            <div className="flex flex-wrap gap-1.5">
              <button
                onClick={() => setShowSpellBrowser((v) => !v)}
                className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-2.5 py-1.5 text-[11px] font-bold text-white hover:bg-indigo-500 cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" /> Add Spell (by class)
              </button>
              <button
                onClick={() => setShowMassPrepare((v) => !v)}
                className="rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-[11px] font-semibold cursor-pointer"
              >
                Mass Spell Prepare
              </button>
            </div>

            {showMassPrepare && (
              <div className="rounded-xl border border-indigo-500/40 bg-indigo-950/30 p-3 space-y-1.5">
                <div className="font-bold text-indigo-200 text-[11px]">Prepare spells in bulk (Mass Spell Toggler)</div>
                <div className="grid grid-cols-2 gap-1.5">
                  {actor.spells.map((sp) => (
                    <label key={sp.spellId} className="flex items-center gap-1.5 rounded bg-slate-950/80 px-2 py-1 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={sp.prepared}
                        onChange={() =>
                          updateActor(actor.id, (a) => ({
                            ...a,
                            spells: a.spells.map((s) => (s.spellId === sp.spellId ? { ...s, prepared: !s.prepared } : s)),
                          }))
                        }
                      />
                      <span className="truncate">{sp.name} (Lv{sp.level})</span>
                    </label>
                  ))}
                </div>
              </div>
            )}

            {showSpellBrowser && (
              <div className="rounded-xl border border-slate-700 bg-slate-950 p-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-sky-300">Spell library ({actor.classes.map((c) => c.className).join('/') || 'No Class'}) • {compendiumSpells.length}</span>
                  <label className="flex items-center gap-1 text-[10px] text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={showOnlyEligibleSpells}
                      onChange={(e) => setShowOnlyEligibleSpells(e.target.checked)}
                    />
                    Only show classes with access
                  </label>
                </div>
                <input
                  value={spellSearch}
                  onChange={(e) => setSpellSearch(e.target.value)}
                  placeholder="Search spells..."
                  className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11px] focus:border-sky-500 focus:outline-none"
                />
                <div className="max-h-56 overflow-y-auto space-y-1.5">
                  {spellEvalList
                    .filter((r) => (showOnlyEligibleSpells ? r.eligible : true))
                    .filter((r) => !spellSearch.trim() || r.spell.name.toLowerCase().includes(spellSearch.toLowerCase()))
                    .slice(0, 60)
                    .map(({ spell, eligible, reason }) => {
                      const owned = actor.spells.some((s) => s.spellId === spell.id || s.name === spell.name);
                      return (
                        <div key={spell.id} className="flex items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-900 p-2">
                          <div className="min-w-0">
                            <div className="font-bold truncate">
                              {spell.name} <span className="text-[10px] font-normal text-slate-400">Lv{spell.level} • {spell.school}</span>
                            </div>
                            <div className="text-[10px] text-slate-400 truncate">
                              Classes: {spell.classes.join(', ')}
                              {!eligible && <span className="ml-1 text-amber-300">• {reason}</span>}
                            </div>
                          </div>
                          {owned ? (
                            <span className="text-[10px] font-bold text-emerald-400 shrink-0"><Check className="inline h-3 w-3" /> Known</span>
                          ) : eligible ? (
                            <button
                              disabled={isFrozenForUser}
                              onClick={() => {
                                updateActor(actor.id, (a) => ({ ...a, spells: [...a.spells, spellToActorEntry(spell)] }));
                                notify(`Added the spell ${spell.name}`);
                              }}
                              className="rounded bg-sky-600 px-2 py-1 text-[10px] font-bold text-white hover:bg-sky-500 shrink-0 cursor-pointer"
                            >
                              + Learn
                            </button>
                          ) : isGm ? (
                            <button
                              onClick={() => {
                                grantSpellToActor(actor.id, spell);
                                notify(`DM granted the spell ${spell.name} (any class)!`);
                              }}
                              className="rounded bg-amber-500 px-2 py-1 text-[10px] font-bold text-slate-950 hover:bg-amber-400 shrink-0 cursor-pointer"
                            >
                              DM Grant
                            </button>
                          ) : (
                            <span className="rounded bg-slate-800 px-2 py-0.5 text-[10px] text-slate-500 shrink-0">Locked</span>
                          )}
                        </div>
                      );
                    })}
                </div>
              </div>
            )}

            <div className="space-y-1.5">
              {actor.spells.length === 0 && (
                <div className="rounded-lg border border-dashed border-slate-700 p-4 text-center text-slate-400">
                  No spells yet (press &ldquo;+ Add Spell&rdquo; above)
                </div>
              )}
              {actor.spells.map((sp) => (
                <div key={sp.spellId} className="rounded-xl border border-slate-800 bg-slate-950/75 p-2.5 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <div className="font-bold flex items-center gap-1.5 flex-wrap">
                      <span>{sp.name}</span>
                      <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-normal text-slate-300">
                        {sp.level === 0 ? 'Cantrip' : `Lv ${sp.level}`}
                      </span>
                      {sp.concentration && <span className="rounded bg-indigo-500/30 px-1 text-[10px] text-indigo-200">C</span>}
                      {sp.grantedByDm && <span className="rounded bg-amber-500/25 px-1.5 py-0.5 text-[10px] text-amber-300">DM Grant</span>}
                      {!sp.prepared && <span className="text-[10px] text-slate-500">(not prepared)</span>}
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      {knownSlotLevels(actor, sp).length > 1 && (
                        <select
                          aria-label={`Slot level for ${sp.name}`}
                          value={castLevelFor(sp)}
                          onChange={(e) => setCastLevels((prev) => ({ ...prev, [sp.spellId]: Number(e.target.value) }))}
                          className="rounded border border-slate-700 bg-slate-900 px-1 py-0.5 text-[10px] text-slate-200"
                        >
                          {knownSlotLevels(actor, sp).map((lv) => (
                            <option key={lv} value={lv}>
                              Lv {lv}
                            </option>
                          ))}
                        </select>
                      )}
                      {(sp.aoe || sp.grantsAuraOrZone) && (
                        <button
                          disabled={isFrozenForUser}
                          onClick={() => {
                            startMapPlacement({
                              kind: sp.grantsAuraOrZone?.kind === 'zone' ? 'zone' : 'aoe',
                              shape: sp.aoe?.shape || 'sphere',
                              sizeFt: sp.aoe?.sizeFt || sp.grantsAuraOrZone?.radiusFt || 15,
                              label: sp.name,
                              color: sp.grantsAuraOrZone?.color || '#ef4444',
                              casterTokenId: tok.id,
                              spell: sp,
                              slotLevel: castLevelFor(sp),
                            });
                            closePlutoniumSheet(setActiveSheetTokenId);
                          }}
                          className="inline-flex items-center gap-0.5 rounded-lg border border-amber-500/50 bg-amber-500/15 px-2 py-1 text-[10px] font-bold text-amber-200 hover:bg-amber-500/30 cursor-pointer disabled:opacity-40"
                          title="Click a point on the map to place the AoE / Zone"
                        >
                          <MapPin className="h-3 w-3" /> Place
                        </button>
                      )}
                      <button
                        disabled={isFrozenForUser}
                        onClick={() => castTokenSpell(tok.id, sp, castLevelFor(sp))}
                        className="rounded-lg bg-indigo-600 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-indigo-500 cursor-pointer disabled:opacity-40"
                      >
                        Cast{sp.aoe ? ` (${sp.aoe.sizeFt}ft)` : ''}
                      </button>
                    </div>
                  </div>
                  <div className="text-[11px] text-slate-300"><RichTagText text={describeSpell(sp, actor.level)} /></div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* === FEATS (Strict Prerequisites + DM Grant) === */}
        {tab === 'feats' && (
          <div className="space-y-3">
            <button
              onClick={() => setShowFeatBrowser((v) => !v)}
              className="inline-flex items-center gap-1 rounded-lg bg-amber-600 px-2.5 py-1.5 text-[11px] font-bold text-white hover:bg-amber-500 cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" /> Add Feat (Prerequisites checked automatically)
            </button>

            {showFeatBrowser && (
              <div className="max-h-60 overflow-y-auto space-y-1.5 rounded-xl border border-slate-700 bg-slate-950 p-3">
                <input
                  value={featSearch}
                  onChange={(e) => setFeatSearch(e.target.value)}
                  placeholder={`Search Feats (${compendiumFeats.length})...`}
                  className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11px] focus:border-sky-500 focus:outline-none"
                />
                {compendiumFeats
                  .filter((feat) => !featSearch.trim() || feat.name.toLowerCase().includes(featSearch.toLowerCase()))
                  .slice(0, 60)
                  .map((feat) => {
                  const res = evaluateFeatPrerequisites(actor, feat);
                  const owned = actor.feats.some((f) => f.featId === feat.id);
                  return (
                    <div key={feat.id} className="flex items-start justify-between gap-2 rounded-lg border border-slate-800 bg-slate-900 p-2">
                      <div className="min-w-0">
                        <div className="font-bold">
                          {feat.name} <span className="text-[10px] font-normal text-slate-400">({feat.featCategory} • {feat.source})</span>
                        </div>
                        <div className="text-[10px] text-slate-400">{feat.prerequisite?.text || 'No Prerequisite'}</div>
                        {!res.eligible && (
                          <div className="mt-0.5 flex items-center gap-1 text-[10px] text-rose-300">
                            <AlertCircle className="h-3 w-3 shrink-0" />
                            <span>{res.unmetReasons.join(' • ')}</span>
                          </div>
                        )}
                      </div>
                      {owned ? (
                        <span className="text-[10px] font-bold text-emerald-400 shrink-0">Known</span>
                      ) : res.eligible ? (
                        <button
                          disabled={isFrozenForUser}
                          onClick={() => {
                            updateActor(actor.id, (a) => applyFeatToActor(a, feat));
                            notify(`Added the Feat ${feat.name}`);
                          }}
                          className="rounded bg-emerald-600 px-2 py-1 text-[10px] font-bold text-white hover:bg-emerald-500 shrink-0 cursor-pointer"
                        >
                          Choose
                        </button>
                      ) : isGm ? (
                        <button
                          onClick={() => {
                            grantFeatToActor(actor.id, feat);
                            notify(`DM granted the Feat ${feat.name} (Prerequisite skipped)!`);
                          }}
                          className="rounded bg-amber-500 px-2 py-1 text-[10px] font-bold text-slate-950 hover:bg-amber-400 shrink-0 cursor-pointer"
                        >
                          DM Grant
                        </button>
                      ) : (
                        <span className="rounded bg-slate-800 px-2 py-0.5 text-[10px] text-slate-500 shrink-0">Requirements not met</span>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            <div className="space-y-1.5">
              {actor.feats.length === 0 && (
                <div className="rounded-lg border border-dashed border-slate-700 p-4 text-center text-slate-400">
                  No Feats yet
                </div>
              )}
              {actor.feats.map((f) => (
                <div key={f.featId} className="rounded-xl border border-slate-800 bg-slate-950/75 p-2.5">
                  <div className="font-bold flex items-center gap-1.5">
                    <span>{f.name}</span>
                    <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-normal text-slate-400">{f.featCategory}</span>
                    {f.grantedByDm && <span className="rounded bg-amber-500/25 px-1.5 py-0.5 text-[10px] text-amber-300">DM Grant</span>}
                  </div>
                  <div className="mt-1 text-[11px] text-slate-300">{f.description}</div>
                </div>
              ))}
            </div>

            {/* Optional Features Picker (EI / MM / FS / MV:B) */}
            <div className="space-y-2 pt-3 border-t border-slate-800">
              <div className="flex items-center justify-between gap-2">
                <div className="font-bold text-purple-200">
                  Optional Features ({actor.optionalFeatures?.length || 0}) — Invocations / Metamagic / Styles / Maneuvers
                </div>
              </div>

              {(actor.optionalFeatures || []).length > 0 && (
                <div className="space-y-1.5">
                  {(actor.optionalFeatures || []).map((opt) => (
                    <div key={opt.featureId} className="flex items-start justify-between gap-2 rounded-xl border border-purple-500/35 bg-purple-950/20 p-2.5">
                      <div className="min-w-0">
                        <div className="font-bold flex items-center gap-1.5 flex-wrap text-purple-100">
                          <span>{opt.name}</span>
                          <span className="rounded bg-purple-500/25 px-1.5 py-0.5 text-[9px] text-purple-200">
                            {opt.featureType.join('/')}
                          </span>
                          <span className="text-[9px] text-slate-400 font-normal">{opt.source}</span>
                        </div>
                        <div className="mt-0.5 text-[10px] text-slate-300">{opt.description}</div>
                        {isChosenOption(classFeatures, opt.name) && (
                          <div className="mt-0.5 text-[10px] text-sky-300">Chosen on the Features tab, so it counts there and not twice.</div>
                        )}
                      </div>
                      <button
                        disabled={isFrozenForUser}
                        onClick={() => {
                          unequipOptionalFeature(actor.id, opt.featureId);
                          notify(`Removed ${opt.name}`);
                        }}
                        className="rounded p-1 text-slate-400 hover:text-rose-400 cursor-pointer shrink-0 disabled:opacity-30"
                        title={`Remove ${opt.name}`}
                      >
                        ×
                      </button>
                    </div>
                  ))}
                </div>
              )}

              <div className="rounded-xl border border-slate-700 bg-slate-950 p-2.5 space-y-2">
                <div className="flex flex-wrap items-center gap-1">
                  {(['ALL', 'EI', 'MM', 'FS', 'MV:B'] as const).map((code) => (
                    <button
                      key={code}
                      onClick={() => setOptFilter(code)}
                      className={`rounded px-2 py-0.5 text-[10px] font-bold cursor-pointer ${
                        optFilter === code
                          ? 'bg-purple-600 text-white'
                          : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                      }`}
                    >
                      {code === 'ALL' ? 'All' : code}
                    </button>
                  ))}
                  <input
                    value={optSearch}
                    onChange={(e) => setOptSearch(e.target.value)}
                    placeholder={`Search (${compendiumOptFeatures.length})...`}
                    className="ml-auto w-36 rounded border border-slate-700 bg-slate-900 px-2 py-0.5 text-[10px] focus:border-purple-400 focus:outline-none"
                  />
                </div>
                <div className="max-h-48 overflow-y-auto space-y-1.5">
                  {compendiumOptFeatures
                    .filter((o) => optFilter === 'ALL' || o.featureType.some((t) => t.toUpperCase().includes(optFilter)))
                    .filter((o) => !optSearch.trim() || o.name.toLowerCase().includes(optSearch.toLowerCase()))
                    .slice(0, 60)
                    .map((opt) => {
                      const owned = (actor.optionalFeatures || []).some((x) => x.featureId === opt.id);
                      return (
                        <div key={opt.id} className="flex items-start justify-between gap-2 rounded-lg border border-slate-800 bg-slate-900 p-2">
                          <div className="min-w-0">
                            <div className="font-bold text-[11px] flex items-center gap-1 flex-wrap">
                              <span>{opt.name}</span>
                              <span className="rounded bg-slate-800 px-1 py-0.5 text-[9px] text-purple-300 font-normal">
                                {opt.featureType.join('/')}
                              </span>
                            </div>
                            <div className="text-[10px] text-slate-400 truncate">{opt.description}</div>
                          </div>
                          {!owned && classFeatures.some((f) => f.rule.choice?.options?.some((o) => o.name.toLowerCase() === opt.name.toLowerCase())) ? (
                            <button onClick={() => setTab('features')} className="shrink-0 cursor-pointer text-[10px] font-bold text-sky-300 hover:underline">
                              On Features tab
                            </button>
                          ) : owned ? (
                            <span className="text-[10px] font-bold text-emerald-400 shrink-0">Known</span>
                          ) : (
                            <button
                              disabled={isFrozenForUser}
                              onClick={() => {
                                equipOptionalFeature(actor.id, opt);
                                notify(`Added ${opt.name}`);
                              }}
                              className="rounded bg-purple-600 px-2 py-1 text-[10px] font-bold text-white hover:bg-purple-500 shrink-0 cursor-pointer disabled:opacity-40"
                            >
                              + Choose
                            </button>
                          )}
                        </div>
                      );
                    })}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* === INVENTORY / MAGIC ITEMS / ATTUNEMENT / SHOP === */}
        {tab === 'inventory' && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-950 p-2.5 text-[11px]">
              <div className="flex items-center gap-3">
                <span className="font-bold text-amber-300">💰 {actor.currency.gp} gp / {actor.currency.sp} sp</span>
                <span className={attunedCount >= MAX_ATTUNEMENT_SLOTS ? 'text-rose-300 font-bold' : 'text-purple-300'}>
                  ✨ Attune {attunedCount}/{MAX_ATTUNEMENT_SLOTS}
                </span>
                <span className={totalWeight > carryCap ? 'text-rose-400 font-bold' : 'text-slate-300'}>
                  ⚖️ {formatWeight(totalWeight, settings.metricMode)} / {formatWeight(carryCap, settings.metricMode)}
                </span>
              </div>
              <button
                onClick={() => setShowShop((v) => !v)}
                className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1 font-bold text-white hover:bg-emerald-500 cursor-pointer"
              >
                <ShoppingCart className="h-3.5 w-3.5" /> Equipment Shop
              </button>
            </div>

            {showShop && (
              <div className="max-h-56 overflow-y-auto rounded-xl border border-emerald-500/40 bg-slate-950 p-2.5 space-y-1.5">
                <div className="font-bold text-emerald-300 text-[11px]">Item &amp; Magic Item Shop ({compendiumItems.length} • cost deducted automatically)</div>
                <input
                  value={shopSearch}
                  onChange={(e) => setShopSearch(e.target.value)}
                  placeholder="Search items / Magic Items..."
                  className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11px] focus:border-emerald-500 focus:outline-none"
                />
                {compendiumItems
                  .filter((item) => !shopSearch.trim() || item.name.toLowerCase().includes(shopSearch.toLowerCase()))
                  .slice(0, 60)
                  .map((item) => (
                  <div key={item.id} className="flex items-center justify-between gap-2 rounded border border-slate-800 bg-slate-900 px-2.5 py-1.5">
                    <div className="min-w-0">
                      <div className="font-bold truncate">
                        {item.name} {item.rarity !== 'none' && <span className="text-[10px] text-purple-300">[{item.rarity}]</span>}
                      </div>
                      <div className="text-[10px] text-slate-400">{item.costGp} gp • {formatWeight(item.weightLb, settings.metricMode)}</div>
                    </div>
                    <div className="flex gap-1 shrink-0">
                      <button
                        disabled={isFrozenForUser}
                        onClick={() => {
                          const res = purchaseItem(actor, item, 1);
                          if (res.error) notify(res.error);
                          else {
                            updateActor(actor.id, () => res.actor);
                            notify(`Bought ${item.name}!`);
                          }
                        }}
                        className="rounded bg-emerald-600 px-2 py-1 text-[10px] font-bold text-white hover:bg-emerald-500 cursor-pointer"
                      >
                        Buy
                      </button>
                      {isGm && (
                        <button
                          onClick={() => {
                            updateActor(actor.id, (a) => ({
                              ...a,
                              inventory: [...a.inventory, item5eToInventory(item, 1, { grantedByDm: true })],
                            }));
                            notify(`DM granted ${item.name} for free!`);
                          }}
                          className="rounded bg-amber-500 px-2 py-1 text-[10px] font-bold text-slate-950 cursor-pointer"
                        >
                          DM Grant
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div className="space-y-1.5">
              {actor.inventory.map((item) => (
                <div key={item.instanceId} className="rounded-xl border border-slate-800 bg-slate-950/75 p-2.5 flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-bold flex items-center gap-1.5 flex-wrap">
                      <span>{item.name}</span>
                      {item.quantity > 1 && <span className="text-slate-400">×{item.quantity}</span>}
                      {item.rarity !== 'none' && (
                        <span className="rounded bg-purple-500/20 px-1.5 py-0.5 text-[10px] text-purple-300">{item.rarity}</span>
                      )}
                      {typeof item.chargesMax === 'number' && (
                        <span className="rounded bg-sky-500/20 px-1.5 py-0.5 text-[10px] font-mono text-sky-300">
                          Charges {item.chargesCurrent}/{item.chargesMax}
                        </span>
                      )}
                    </div>
                    <div className="text-[10px] text-slate-400 mt-0.5">
                      {formatWeight(item.weightLb * item.quantity, settings.metricMode)} •{' '}
                      {item.description ? <RichTagText text={item.description} /> : null}
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    {(item.weapon || item.armor || item.modifiers) && (
                      <button
                        disabled={isFrozenForUser}
                        onClick={() => updateActor(actor.id, (a) => toggleEquipItem(a, item.instanceId))}
                        className={`rounded px-2 py-1 text-[10px] font-bold cursor-pointer ${
                          item.equipped ? 'bg-sky-600 text-white' : 'bg-slate-800 text-slate-300'
                        }`}
                      >
                        {item.equipped ? 'Equipped' : 'Equip'}
                      </button>
                    )}
                    {item.weapon?.mastery && (
                      <button
                        disabled={isFrozenForUser}
                        onClick={() => {
                          toggleWeaponMastery(actor.id, item.instanceId);
                          notify(
                            item.mastered
                              ? `Turned off Mastery (${item.weapon!.mastery}) on ${item.name}`
                              : `Turned on Mastery (${item.weapon!.mastery}) on ${item.name}`
                          );
                        }}
                        className={`rounded px-2 py-1 text-[10px] font-bold uppercase cursor-pointer ${
                          item.mastered
                            ? 'bg-emerald-600 text-white'
                            : 'bg-slate-800 text-emerald-300 border border-emerald-500/35'
                        }`}
                        title="Toggle Weapon Mastery (2024)"
                      >
                        {item.mastered ? '★ ' : ''}{item.weapon.mastery}
                      </button>
                    )}
                    {item.reqAttune && (
                      <button
                        disabled={isFrozenForUser}
                        onClick={() => {
                          const res = toggleAttuneItem(actor, item.instanceId);
                          if (res.error) notify(res.error);
                          else {
                            updateActor(actor.id, () => res.actor);
                            notify(item.attuned ? `Unattune ${item.name}` : `Attuned ${item.name} (AC/Stats updated)`);
                          }
                        }}
                        className={`rounded px-2 py-1 text-[10px] font-bold cursor-pointer ${
                          item.attuned ? 'bg-purple-600 text-white' : 'bg-slate-800 text-purple-300'
                        }`}
                      >
                        {item.attuned ? 'Attuned' : 'Attune'}
                      </button>
                    )}
                    {(item.consumableEffect || item.chargesMax) && (
                      <button
                        disabled={isFrozenForUser}
                        onClick={() => handleUseItem(item.instanceId)}
                        className="rounded bg-emerald-600 px-2 py-1 text-[10px] font-bold text-white cursor-pointer"
                      >
                        Use
                      </button>
                    )}
                    <button
                      disabled={isFrozenForUser}
                      onClick={() =>
                        updateActor(actor.id, (a) => ({
                          ...a,
                          inventory: a.inventory.filter((i) => i.instanceId !== item.instanceId),
                        }))
                      }
                      className="rounded p-1 text-slate-500 hover:text-rose-400 cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* === CONDITIONS & BUFFS === */}
        {tab === 'effects' && (
          <div className="space-y-3">
            <div className="font-bold text-slate-200">Conditions (click to turn on/off on the map Token)</div>
            <div className="grid grid-cols-3 gap-1.5">
              {compendiumConditions.map((cond) => {
                const active = actor.conditions.some((c) => c.name === cond.name);
                return (
                  <button
                    key={cond.id}
                    disabled={isFrozenForUser}
                    onClick={() => toggleTokenCondition(tok.id, cond.name)}
                    className={`rounded-lg border px-2 py-1.5 text-[11px] font-semibold transition cursor-pointer ${
                      active
                        ? 'border-amber-400 bg-amber-500/25 text-amber-200'
                        : 'border-slate-800 bg-slate-950 text-slate-400 hover:text-white'
                    }`}
                  >
                    {cond.name}
                  </button>
                );
              })}
            </div>

            {/* Quick Buff Presets + Custom Buff Builder */}
            <div className="space-y-2 pt-2 border-t border-slate-800">
              <div className="flex items-center justify-between gap-2">
                <div className="font-bold text-slate-200">Active Effects &amp; Buffs</div>
                <button
                  disabled={isFrozenForUser}
                  onClick={() => setShowAddBuff((v) => !v)}
                  className="inline-flex items-center gap-0.5 rounded bg-emerald-600/25 border border-emerald-500/40 px-2 py-0.5 text-[10px] font-bold text-emerald-200 hover:bg-emerald-600/40 cursor-pointer disabled:opacity-40"
                >
                  <Plus className="h-3 w-3" /> Custom Buff
                </button>
              </div>

              <div className="flex flex-wrap gap-1.5">
                {[
                  {
                    label: 'Bless (+1d4)',
                    name: 'Bless',
                    source: 'Buff Preset',
                    durationRounds: 10,
                    modifiers: [
                      { target: 'attack_bonus' as const, value: '+1d4' },
                      { target: 'save_bonus' as const, value: '+1d4' },
                    ],
                  },
                  {
                    label: 'Shield of Faith (+2 AC)',
                    name: 'Shield of Faith (+2 AC)',
                    source: 'Buff Preset',
                    durationRounds: 100,
                    modifiers: [{ target: 'ac' as const, value: 2 }],
                  },
                  {
                    label: 'Haste (+2 AC/+30ft)',
                    name: 'Haste (+2 AC, +30 ft)',
                    source: 'Buff Preset',
                    durationRounds: 10,
                    modifiers: [
                      { target: 'ac' as const, value: 2 },
                      { target: 'speed' as const, value: 30 },
                    ],
                  },
                  {
                    label: 'Rage (+2 DMG/Resist)',
                    name: 'Rage (+2 DMG, Resist B/P/S)',
                    source: 'Buff Preset',
                    durationRounds: 10,
                    modifiers: [
                      { target: 'damage_bonus' as const, value: 2 },
                      { target: 'resist_add' as const, value: 'bludgeoning' },
                      { target: 'resist_add' as const, value: 'piercing' },
                      { target: 'resist_add' as const, value: 'slashing' },
                    ],
                  },
                  {
                    label: "Hex/Hunter's Mark (+1d6)",
                    name: "Hex / Hunter's Mark (+1d6)",
                    source: 'Buff Preset',
                    durationRounds: 600,
                    modifiers: [{ target: 'damage_bonus' as const, value: '+1d6' }],
                  },
                ].filter((preset) => !preset.label.startsWith('Rage') || !ruleButtons.some((b) => b.id === 'f-rage')).map((preset) => (
                  <button
                    key={preset.label}
                    disabled={isFrozenForUser}
                    onClick={() => {
                      addActorBuff(actor.id, {
                        name: preset.name,
                        source: preset.source,
                        durationRounds: preset.durationRounds,
                        enabled: true,
                        modifiers: preset.modifiers,
                      });
                      notify(`Applied the buff "${preset.name}"!`);
                    }}
                    className="rounded-lg border border-sky-500/35 bg-sky-500/15 px-2 py-1 text-[10px] font-bold text-sky-200 hover:bg-sky-500/30 cursor-pointer disabled:opacity-40"
                  >
                    + {preset.label}
                  </button>
                ))}
              </div>

              {showAddBuff && (
                <div className="space-y-1.5 rounded-lg border border-emerald-500/30 bg-slate-900 p-2 text-[10px]">
                  <div className="flex flex-wrap gap-1.5">
                    <input
                      value={buffName}
                      onChange={(e) => setBuffName(e.target.value)}
                      placeholder="Buff name, e.g. Bardic Aura"
                      className="min-w-[120px] flex-1 rounded border border-slate-700 bg-slate-950 px-2 py-1 text-slate-100"
                    />
                    <select
                      value={buffTarget}
                      onChange={(e) => setBuffTarget(e.target.value as ActiveEffectModifier['target'])}
                      className="rounded border border-slate-700 bg-slate-950 px-1.5 py-1 text-slate-100"
                    >
                      <option value="ac">AC</option>
                      <option value="ac_set">AC Set (13+dex / 16)</option>
                      <option value="attack_bonus">Attack Bonus</option>
                      <option value="damage_bonus">Damage Bonus (number or +1d6)</option>
                      <option value="save_bonus">Save Bonus</option>
                      <option value="check_bonus">Check Bonus</option>
                      <option value="spell_dc_bonus">Spell DC Bonus</option>
                      <option value="spell_attack_bonus">Spell Attack Bonus</option>
                      <option value="resist_add">Resist Damage</option>
                      <option value="immune_add">Immune Damage</option>
                      <option value="crit_threshold">Crit Threshold (19)</option>
                    </select>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      value={buffValue}
                      onChange={(e) => setBuffValue(e.target.value)}
                      placeholder="Value, e.g. 2 or +1d4 or fire"
                      className="w-36 rounded border border-slate-700 bg-slate-950 px-2 py-1 font-mono text-emerald-200"
                    />
                    <label className="inline-flex items-center gap-1 text-slate-300">
                      Rounds
                      <input
                        type="number"
                        value={buffRounds}
                        onChange={(e) => setBuffRounds(e.target.value)}
                        className="w-14 rounded border border-slate-700 bg-slate-950 px-1 py-0.5 text-center font-mono"
                      />
                    </label>
                    <button
                      onClick={() => {
                        const clean = buffName.trim();
                        if (!clean) return;
                        const trimmedVal = buffValue.trim();
                        const parsedVal =
                          /^-?\d+$/.test(trimmedVal) ? Number(trimmedVal) : trimmedVal;
                        addActorBuff(actor.id, {
                          name: clean,
                          source: 'Custom Buff',
                          enabled: true,
                          durationRounds: Number(buffRounds) > 0 ? Number(buffRounds) : undefined,
                          modifiers: [{ target: buffTarget, value: parsedVal }],
                        });
                        setBuffName('');
                        setShowAddBuff(false);
                        notify(`Added the buff "${clean}"!`);
                      }}
                      className="ml-auto rounded bg-emerald-600 px-2.5 py-1 font-bold text-white hover:bg-emerald-500 cursor-pointer"
                    >
                      Save
                    </button>
                  </div>
                </div>
              )}

              {actor.activeEffects.length > 0 ? (
                <div className="space-y-1.5">
                  {actor.activeEffects.map((eff) => (
                    <div
                      key={eff.id}
                      className="flex items-start justify-between gap-2 rounded-lg border border-slate-800 bg-slate-950 px-3 py-2"
                    >
                      <label className="flex-1 min-w-0 cursor-pointer space-y-1">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <input
                            type="checkbox"
                            checked={eff.enabled}
                            onChange={() =>
                              updateActor(actor.id, (a) => {
                                const nextActor = {
                                  ...a,
                                  activeEffects: a.activeEffects.map((e) =>
                                    e.id === eff.id ? { ...e, enabled: !e.enabled } : e
                                  ),
                                  updatedAt: Date.now(),
                                };
                                return { ...nextActor, ac: recalculateActorAc(nextActor) };
                              })
                            }
                          />
                          <strong className={eff.enabled ? 'text-slate-100' : 'text-slate-500 line-through'}>
                            {eff.name}
                          </strong>
                          <span className="text-[10px] text-slate-400">({eff.source})</span>
                          {typeof eff.durationRounds === 'number' && (
                            <span className="rounded bg-indigo-500/20 px-1.5 py-0.5 font-mono text-[9px] text-indigo-300">
                              {eff.durationRounds} rd
                            </span>
                          )}
                          {eff.linkedConcentration && (
                            <span className="rounded bg-purple-500/20 px-1.5 py-0.5 text-[9px] text-purple-300">
                              Conc.
                            </span>
                          )}
                        </div>
                        <div className="flex flex-wrap gap-1 pl-5">
                          {eff.modifiers.map((m, idx) => (
                            <span
                              key={`${eff.id}-m-${idx}`}
                              className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[9px] text-cyan-300"
                            >
                              {m.target}: {String(m.value)}
                            </span>
                          ))}
                        </div>
                      </label>
                      <button
                        disabled={isFrozenForUser}
                        onClick={() => removeActorBuff(actor.id, eff.id)}
                        className="rounded p-1 text-slate-500 hover:text-rose-400 cursor-pointer disabled:opacity-30 shrink-0"
                        title={`Remove ${eff.name}`}
                        aria-label={`Remove ${eff.name}`}
                      >
                        ×
                      </button>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="text-[10px] text-slate-500">No Active Effects yet — click a Quick Preset or + Custom Buff above</div>
              )}
            </div>
          </div>
        )}
      </div>
      {showLevelUp && (
        <LevelUpModal
          actor={actor}
          onClose={() => setShowLevelUp(false)}
          onConfirm={(input) => {
            const res = levelUpActor(actor.id, input);
            if (res.ok && res.summary) notify(res.summary);
          }}
        />
      )}
    </div>
  );
};
