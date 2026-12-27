import React, { useEffect, useState } from 'react';
import {
  X,
  Swords,
  Sparkles,
  Award,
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
} from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';
import {
  ABILITY_LABELS,
  abilityMod,
  formatSigned,
  getEffectiveAbilities,
  getSaveModifier,
  getSkillModifier,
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
  spendChargeOrConsume,
  toggleAttuneItem,
  toggleEquipItem,
} from '../../rules/inventoryEngine';
import { useCompendiumCategory } from '../../data/compendiumHooks';
import { hydrateActorDescriptions } from '../../data/hydration';
import { formatWeight } from '../../data/tagParser';
import { RichTagText } from '../../components/RichTagText';
import { canEditActor, getSheetAccessLevel } from '../../rules/permissions';
import { closePlutoniumSheet } from '../../obr/windowManager';
import type { AbilityKey, Condition5e, Feat5e, Item5e, SkillKey, Spell5e } from '../../types/dnd';

export const ActorSheet: React.FC<{ fullPage?: boolean }> = ({ fullPage = false }) => {
  const tokenId = useAppStore((s) => s.activeSheetTokenId);
  const tokens = useAppStore((s) => s.tokens);
  const actors = useAppStore((s) => s.actors);
  const settings = useAppStore((s) => s.settings);
  const perspective = useAppStore((s) => s.perspective);
  const liveObrMode = useAppStore((s) => s.liveObrMode);
  const obrRole = useAppStore((s) => s.obrRole);
  const obrPlayerId = useAppStore((s) => s.obrPlayerId);

  const setActiveSheetTokenId = useAppStore((s) => s.setActiveSheetTokenId);
  const setPolymorphTokenId = useAppStore((s) => s.setPolymorphTokenId);
  const updateActor = useAppStore((s) => s.updateActor);
  const adjustTokenHp = useAppStore((s) => s.adjustTokenHp);
  const toggleTokenCondition = useAppStore((s) => s.toggleTokenCondition);
  const rollAvrae = useAppStore((s) => s.rollAvrae);
  const rollTokenAttack = useAppStore((s) => s.rollTokenAttack);
  const castTokenSpell = useAppStore((s) => s.castTokenSpell);
  const grantSpellToActor = useAppStore((s) => s.grantSpellToActor);
  const grantFeatToActor = useAppStore((s) => s.grantFeatToActor);
  const saveActorToVault = useAppStore((s) => s.saveActorToVault);
  const adjustActorResource = useAppStore((s) => s.adjustActorResource);
  const useActorResourceAction = useAppStore((s) => s.useActorResourceAction);
  const toggleCombatOption = useAppStore((s) => s.toggleCombatOption);

  const { items: compendiumSpells } = useCompendiumCategory<Spell5e>('spell');
  const { items: compendiumFeats } = useCompendiumCategory<Feat5e>('feat');
  const { items: compendiumItems } = useCompendiumCategory<Item5e>('item');
  const { items: compendiumConditions } = useCompendiumCategory<Condition5e>('condition');

  const [tab, setTab] = useState<'main' | 'actions' | 'spells' | 'feats' | 'inventory' | 'effects'>('actions');
  const [hpInput, setHpInput] = useState('');
  const [showSpellBrowser, setShowSpellBrowser] = useState(false);
  const [showOnlyEligibleSpells, setShowOnlyEligibleSpells] = useState(true);
  const [spellSearch, setSpellSearch] = useState('');
  const [showMassPrepare, setShowMassPrepare] = useState(false);
  const [showFeatBrowser, setShowFeatBrowser] = useState(false);
  const [featSearch, setFeatSearch] = useState('');
  const [showShop, setShowShop] = useState(false);
  const [shopSearch, setShopSearch] = useState('');
  const [feedback, setFeedback] = useState<string | null>(null);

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
  const allActions = [
    ...actor.actions,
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
    updateActor(actor.id, () => res.actor);
    const it = res.item;
    if (it?.consumableEffect?.healDice) {
      const r = rollAvrae(`!r ${it.consumableEffect.healDice}`, tok.id);
      if (r) adjustTokenHp(tok.id, r.total);
      notify(`ดื่ม ${it.name} แล้วฟื้น ${r?.total ?? 0} HP`);
    } else if (it?.linkedSpell) {
      const spDef = compendiumSpells.find((s) => s.name.toLowerCase() === it.linkedSpell?.toLowerCase());
      if (spDef) castTokenSpell(tok.id, spellToActorEntry(spDef, { freeUsesMax: 1 }), spDef.level);
      notify(`ใช้ ${it.name} ร่าย ${it.linkedSpell}!`);
    } else {
      notify(`ใช้ ${it?.name} แล้ว`);
    }
  };

  if (accessLevel === 'protected') {
    return (
      <div className={`${fullPage ? 'h-screen w-screen' : 'fixed right-3 top-14 z-50 w-[92vw] max-w-md rounded-2xl'} flex flex-col border border-rose-500/40 bg-slate-900/98 shadow-2xl overflow-hidden`}>
        <div className="flex items-center justify-between border-b border-slate-800 bg-slate-950 px-4 py-3">
          <div className="flex items-center gap-2 font-bold text-sm text-white">
            <Lock className="h-4 w-4 text-rose-400" />
            <span>{actor.name} — ข้อมูลถูกจำกัดสิทธิ์</span>
          </div>
          <button
            onClick={() => closePlutoniumSheet(setActiveSheetTokenId)}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white cursor-pointer"
            aria-label="ปิด Sheet"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="p-5 text-center space-y-2 text-xs text-slate-300">
          <img src={tok.imageUrl} alt={actor.name} className="mx-auto h-16 w-16 rounded-full border-2 border-rose-500/60" />
          <div className="text-sm font-bold text-rose-300">สิทธิ์เฉพาะ GM เท่านั้น (Protected Statblock)</div>
          <p className="text-slate-400">
            ผู้เล่นไม่สามารถเปิดดูหรือแก้ไข Statblock, AC, HP ลับ หรือ Actions ของมอนสเตอร์ได้
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className={`${fullPage ? 'h-screen w-screen' : 'fixed right-3 top-14 bottom-12 z-50 w-[94vw] max-w-[540px] rounded-2xl'} flex flex-col border border-slate-700 bg-slate-900/98 shadow-2xl backdrop-blur-md overflow-hidden`}>
      {/* Header */}
      <div className="flex items-start justify-between gap-2 border-b border-slate-800 bg-slate-950 px-4 py-3">
        <div className="flex items-center gap-3 min-w-0">
          <img
            src={tok.imageUrl}
            alt={actor.name}
            className="h-11 w-11 rounded-full border-2 border-sky-400/70 bg-slate-800 shrink-0"
          />
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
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
              notify(`บันทึก ${actor.name} ลง Character Vault แล้ว`);
            }}
            className="rounded-lg bg-slate-800 p-1.5 text-emerald-300 hover:bg-slate-700 cursor-pointer"
            title="บันทึกตัวละครลงคลังใน Owlbear (Character Vault)"
          >
            <Save className="h-4 w-4" />
          </button>
          <button
            onClick={() => window.open(`#/sheet?tokenId=${encodeURIComponent(tok.id)}`, '_blank', 'width=560,height=740')}
            className="rounded-lg bg-slate-800 p-1.5 text-slate-300 hover:bg-slate-700 cursor-pointer"
            title="Popout หน้าต่างใหม่"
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
          { id: 'spells', label: `Spells (${actor.spells.length})`, icon: Sparkles },
          { id: 'feats', label: `Feats (${actor.feats.length})`, icon: Award },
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
                      onClick={() => rollAvrae(`!r 1d20${formatSigned(mod)}`, tok.id)}
                      className="block w-full rounded bg-slate-900 py-0.5 text-base font-black text-sky-300 hover:bg-slate-800 cursor-pointer"
                      title={`ทอย ${ABILITY_LABELS[ab]} Check`}
                    >
                      {formatSigned(mod)}
                    </button>
                    <div className="text-[11px] font-mono text-slate-300">{score}</div>
                    <button
                      disabled={isFrozenForUser}
                      onClick={() => rollAvrae(`!r 1d20${formatSigned(saveMod)}`, tok.id)}
                      className="w-full rounded border border-slate-700 py-0.5 text-[10px] text-amber-300 hover:bg-slate-800 cursor-pointer"
                    >
                      Save {formatSigned(saveMod)}
                    </button>
                  </div>
                );
              })}
            </div>

            <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3">
              <div className="mb-2 font-bold text-slate-200">Skills (คลิกเพื่อทอย Avrae Virtual Dice)</div>
              <div className="grid grid-cols-2 gap-1.5">
                {(Object.keys(SKILL_TO_ABILITY) as SkillKey[]).map((sk) => {
                  const mod = getSkillModifier(actor, sk);
                  const isProf = actor.skillProficiencies.includes(sk);
                  const isExp = actor.skillExpertise.includes(sk);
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
                <span>🎯 กำลัง Concentration: <strong>{actor.concentratingOn.spellName}</strong></span>
                <button
                  onClick={() => updateActor(actor.id, (a) => ({ ...a, concentratingOn: undefined }))}
                  className="text-indigo-200 hover:text-white underline cursor-pointer"
                >
                  เลิกใช้
                </button>
              </div>
            )}

            {/* Resource Pools Bar */}
            {actor.resources && actor.resources.length > 0 && (
              <div className="rounded-xl border border-slate-800 bg-slate-950/90 p-2.5 space-y-1.5">
                <div className="text-[10px] font-bold uppercase tracking-wide text-cyan-300">
                  Resource Pools ({actor.race || 'Character'})
                </div>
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
                        aria-label={`ลด ${res.name}`}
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
                        aria-label={`เพิ่ม ${res.name}`}
                      >
                        +
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Pre-Roll Combat Toggles Bar */}
            {actor.combatToggles && actor.combatToggles.length > 0 && (
              <div className="rounded-xl border border-slate-800 bg-slate-950/90 p-2.5 space-y-1.5">
                <div className="text-[10px] font-bold uppercase tracking-wide text-amber-300">
                  Pre-Roll Combat Toggles
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {actor.combatToggles.map((tog) => (
                    <button
                      key={tog.id}
                      disabled={isFrozenForUser}
                      onClick={() => toggleCombatOption(actor.id, tog.id)}
                      className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-bold transition cursor-pointer ${
                        tog.enabled
                          ? 'border-amber-400 bg-amber-500/25 text-amber-200 shadow'
                          : 'border-slate-700 bg-slate-900 text-slate-400 hover:text-white'
                      }`}
                    >
                      <span>{tog.enabled ? '✓' : '○'}</span>
                      <span>{tog.label}</span>
                    </button>
                  ))}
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
                  </div>
                  {isResourceAct ? (
                    <button
                      disabled={isFrozenForUser || outOfUses}
                      onClick={() => useActorResourceAction(tok.id, act)}
                      className="rounded-lg bg-amber-500 px-2.5 py-1 text-[11px] font-bold text-slate-950 hover:bg-amber-400 cursor-pointer disabled:opacity-40 shrink-0"
                    >
                      {act.saveAbility
                        ? `ใช้ (DC ${act.saveDc})${linkedRes ? ` [${linkedRes.current}/${linkedRes.max}]` : ''}`
                        : `ใช้สกิล${linkedRes ? ` [${linkedRes.current}/${linkedRes.max}]` : ''}`}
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
                    ⚡ Auto-Trigger หลังโดน: {act.autoTriggers.map((t) => `${t.name} (DC ${t.dc} ${t.ability.toUpperCase()} ${t.checkType === 'save' ? 'Save' : 'Check'})`).join(', ')}
                  </div>
                )}
              </div>
              );
            })}
          </div>
        )}

        {/* === SPELLS (Strict Class Filter + DM Grant + Mass Prepare) === */}
        {tab === 'spells' && (
          <div className="space-y-3">
            {/* Spell Slots */}
            {actor.spellSlots.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-800 bg-slate-950 p-2.5">
                <span className="text-[11px] font-bold text-indigo-300">Spell Save DC {getSpellSaveDc(actor)}</span>
                {actor.spellSlots.map((pool) => (
                  <div key={pool.level} className="flex items-center gap-1 rounded bg-slate-900 px-2 py-1 border border-slate-800">
                    <span className="text-[10px] text-slate-400">Lv{pool.level}</span>
                    <button
                      onClick={() => updateActor(actor.id, (a) => ({ ...a, spellSlots: a.spellSlots.map((p) => p.level === pool.level ? { ...p, current: Math.max(0, p.current - 1) } : p) }))}
                      className="text-rose-300 font-bold cursor-pointer"
                    >-</button>
                    <span className="font-mono font-bold text-white">{pool.current}/{pool.max}</span>
                    <button
                      onClick={() => updateActor(actor.id, (a) => ({ ...a, spellSlots: a.spellSlots.map((p) => p.level === pool.level ? { ...p, current: Math.min(p.max, p.current + 1) } : p) }))}
                      className="text-emerald-300 font-bold cursor-pointer"
                    >+</button>
                  </div>
                ))}
              </div>
            )}

            <div className="flex flex-wrap gap-1.5">
              <button
                onClick={() => setShowSpellBrowser((v) => !v)}
                className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-2.5 py-1.5 text-[11px] font-bold text-white hover:bg-indigo-500 cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" /> เพิ่มคาถา (แยกตามคลาส)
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
                <div className="font-bold text-indigo-200 text-[11px]">เลือกเตรียมเวทแบบกลุ่ม (Mass Spell Toggler)</div>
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
                  <span className="font-bold text-sky-300">คลังเวทมนตร์ ({actor.classes.map((c) => c.className).join('/') || 'No Class'}) • {compendiumSpells.length}</span>
                  <label className="flex items-center gap-1 text-[10px] text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={showOnlyEligibleSpells}
                      onChange={(e) => setShowOnlyEligibleSpells(e.target.checked)}
                    />
                    แสดงเฉพาะคลาสที่มีสิทธิ์
                  </label>
                </div>
                <input
                  value={spellSearch}
                  onChange={(e) => setSpellSearch(e.target.value)}
                  placeholder="ค้นหาชื่อคาถา..."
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
                              คลาส: {spell.classes.join(', ')}
                              {!eligible && <span className="ml-1 text-amber-300">• {reason}</span>}
                            </div>
                          </div>
                          {owned ? (
                            <span className="text-[10px] font-bold text-emerald-400 shrink-0"><Check className="inline h-3 w-3" /> มีแล้ว</span>
                          ) : eligible ? (
                            <button
                              disabled={isFrozenForUser}
                              onClick={() => {
                                updateActor(actor.id, (a) => ({ ...a, spells: [...a.spells, spellToActorEntry(spell)] }));
                                notify(`เพิ่มคาถา ${spell.name} เรียบร้อย`);
                              }}
                              className="rounded bg-sky-600 px-2 py-1 text-[10px] font-bold text-white hover:bg-sky-500 shrink-0 cursor-pointer"
                            >
                              + เรียนรู้
                            </button>
                          ) : isGm ? (
                            <button
                              onClick={() => {
                                grantSpellToActor(actor.id, spell);
                                notify(`DM มอบคาถา ${spell.name} (ไม่สนคลาส) แล้ว!`);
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
                  ยังไม่มีคาถา (กด &ldquo;+ เพิ่มคาถา&rdquo; ด้านบน)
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
                      {!sp.prepared && <span className="text-[10px] text-slate-500">(ยังไม่เตรียม)</span>}
                    </div>
                    <button
                      disabled={isFrozenForUser}
                      onClick={() => castTokenSpell(tok.id, sp, sp.level)}
                      className="rounded-lg bg-indigo-600 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-indigo-500 cursor-pointer disabled:opacity-40"
                    >
                      Cast{sp.aoe ? ` (${sp.aoe.sizeFt}ft)` : ''}
                    </button>
                  </div>
                  <div className="text-[11px] text-slate-300"><RichTagText text={sp.description} /></div>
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
              <Plus className="h-3.5 w-3.5" /> เพิ่ม Feat (เช็ค Prerequisite อัตโนมัติ)
            </button>

            {showFeatBrowser && (
              <div className="max-h-60 overflow-y-auto space-y-1.5 rounded-xl border border-slate-700 bg-slate-950 p-3">
                <input
                  value={featSearch}
                  onChange={(e) => setFeatSearch(e.target.value)}
                  placeholder={`ค้นหา Feat (${compendiumFeats.length})...`}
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
                        <div className="text-[10px] text-slate-400">{feat.prerequisite?.text || 'ไม่มี Prerequisite'}</div>
                        {!res.eligible && (
                          <div className="mt-0.5 flex items-center gap-1 text-[10px] text-rose-300">
                            <AlertCircle className="h-3 w-3 shrink-0" />
                            <span>{res.unmetReasons.join(' • ')}</span>
                          </div>
                        )}
                      </div>
                      {owned ? (
                        <span className="text-[10px] font-bold text-emerald-400 shrink-0">มีแล้ว</span>
                      ) : res.eligible ? (
                        <button
                          disabled={isFrozenForUser}
                          onClick={() => {
                            updateActor(actor.id, (a) => applyFeatToActor(a, feat));
                            notify(`เพิ่ม Feat ${feat.name} แล้ว`);
                          }}
                          className="rounded bg-emerald-600 px-2 py-1 text-[10px] font-bold text-white hover:bg-emerald-500 shrink-0 cursor-pointer"
                        >
                          เลือก
                        </button>
                      ) : isGm ? (
                        <button
                          onClick={() => {
                            grantFeatToActor(actor.id, feat);
                            notify(`DM มอบ Feat ${feat.name} (ข้าม Prerequisite) แล้ว!`);
                          }}
                          className="rounded bg-amber-500 px-2 py-1 text-[10px] font-bold text-slate-950 hover:bg-amber-400 shrink-0 cursor-pointer"
                        >
                          DM Grant
                        </button>
                      ) : (
                        <span className="rounded bg-slate-800 px-2 py-0.5 text-[10px] text-slate-500 shrink-0">ไม่ผ่านเงื่อนไข</span>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            <div className="space-y-1.5">
              {actor.feats.length === 0 && (
                <div className="rounded-lg border border-dashed border-slate-700 p-4 text-center text-slate-400">
                  ยังไม่มี Feat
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
                <div className="font-bold text-emerald-300 text-[11px]">ร้านค้าไอเท็ม &amp; Magic Items ({compendiumItems.length} • หักเงินอัตโนมัติ)</div>
                <input
                  value={shopSearch}
                  onChange={(e) => setShopSearch(e.target.value)}
                  placeholder="ค้นหาชื่อไอเท็ม / Magic Item..."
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
                            notify(`ซื้อ ${item.name} สำเร็จ!`);
                          }
                        }}
                        className="rounded bg-emerald-600 px-2 py-1 text-[10px] font-bold text-white hover:bg-emerald-500 cursor-pointer"
                      >
                        ซื้อ
                      </button>
                      {isGm && (
                        <button
                          onClick={() => {
                            updateActor(actor.id, (a) => ({
                              ...a,
                              inventory: [...a.inventory, item5eToInventory(item, 1, { grantedByDm: true })],
                            }));
                            notify(`DM มอบ ${item.name} ฟรี!`);
                          }}
                          className="rounded bg-amber-500 px-2 py-1 text-[10px] font-bold text-slate-950 cursor-pointer"
                        >
                          DM มอบ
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
                        {item.equipped ? 'สวมใส่อยู่' : 'Equip'}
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
                            notify(item.attuned ? `Unattune ${item.name}` : `Attune ${item.name} แล้ว (อัปเดต AC/Stats)`);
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
                        ใช้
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

        {/* === CONDITIONS === */}
        {tab === 'effects' && (
          <div className="space-y-3">
            <div className="font-bold text-slate-200">Conditions (คลิกเพื่อเปิด/ปิดบน Token แมพ)</div>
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
            {actor.activeEffects.length > 0 && (
              <div className="space-y-1.5 pt-2 border-t border-slate-800">
                <div className="font-bold text-slate-200">Active Effects</div>
                {actor.activeEffects.map((eff) => (
                  <label key={eff.id} className="flex items-center justify-between rounded-lg border border-slate-800 bg-slate-950 px-3 py-2 cursor-pointer">
                    <span>
                      <strong>{eff.name}</strong> <span className="text-slate-400">({eff.source})</span>
                    </span>
                    <input
                      type="checkbox"
                      checked={eff.enabled}
                      onChange={() =>
                        updateActor(actor.id, (a) => ({
                          ...a,
                          activeEffects: a.activeEffects.map((e) => (e.id === eff.id ? { ...e, enabled: !e.enabled } : e)),
                        }))
                      }
                    />
                  </label>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
