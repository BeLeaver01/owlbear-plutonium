import React, { useState } from 'react';
import {
  Play,
  Pause,
  SkipForward,
  Dices,
  Library,
  BookOpen,
  UserPlus,
  Users,
  Wrench,
  ShieldAlert,
  Crosshair,
  Heart,
  Flame,
  Coffee,
  Moon,
  Trash2,
  CheckCircle2,
  XCircle,
  Send,
  Sparkles,
  Megaphone,
} from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';
import { useInstalledBooks } from '../../data/compendiumHooks';
import { getHealthStatusLabel } from '../../obr/metadata';
import { openPlutoniumModal, openPlutoniumSheet } from '../../obr/windowManager';
import {
  canEditActor,
  canUseGmMenu,
  formatPromptTitleForRole,
  getVisiblePendingPrompts,
  getVisiblePendingReactions,
} from '../../rules/permissions';
import { DmRequestRollModal } from './DmRequestRollModal';

export const ActionPopover: React.FC = () => {
  const perspective = useAppStore((s) => s.perspective);
  const sceneReady = useAppStore((s) => s.sceneReady);
  const settings = useAppStore((s) => s.settings);
  const tokens = useAppStore((s) => s.tokens);
  const actors = useAppStore((s) => s.actors);
  const combat = useAppStore((s) => s.combat);
  const logs = useAppStore((s) => s.logs);
  const pendingPrompts = useAppStore((s) => s.pendingPrompts);
  const pendingReactions = useAppStore((s) => s.pendingReactions);
  const resolveReactionPrompt = useAppStore((s) => s.resolveReactionPrompt);
  const overrideRequests = useAppStore((s) => s.overrideRequests);
  const resolveOverrideRequest = useAppStore((s) => s.resolveOverrideRequest);
  const liveObrMode = useAppStore((s) => s.liveObrMode);
  const obrRole = useAppStore((s) => s.obrRole);
  const obrPlayerId = useAppStore((s) => s.obrPlayerId);
  const { books } = useInstalledBooks();

  const togglePause = useAppStore((s) => s.togglePause);
  const rollInitiativeAll = useAppStore((s) => s.rollInitiativeAll);
  const addTokenToInitiative = useAppStore((s) => s.addTokenToInitiative);
  const setInitiativeValue = useAppStore((s) => s.setInitiativeValue);
  const removeFromInitiative = useAppStore((s) => s.removeFromInitiative);
  const nextTurn = useAppStore((s) => s.nextTurn);
  const toggleLairAction = useAppStore((s) => s.toggleLairAction);
  const spendLegendaryAction = useAppStore((s) => s.spendLegendaryAction);
  const shortRestAll = useAppStore((s) => s.shortRestAll);
  const longRestAll = useAppStore((s) => s.longRestAll);
  const toggleTokenTarget = useAppStore((s) => s.toggleTokenTarget);
  const setActiveSheetTokenId = useAppStore((s) => s.setActiveSheetTokenId);
  const setActiveModalTab = useAppStore((s) => s.setActiveModalTab);
  const rollAvrae = useAppStore((s) => s.rollAvrae);
  const applyAttackDamageFromLog = useAppStore((s) => s.applyAttackDamageFromLog);
  const undoCombatLog = useAppStore((s) => s.undoCombatLog);
  const rollPromptTarget = useAppStore((s) => s.rollPromptTarget);
  const rollAllPromptTargets = useAppStore((s) => s.rollAllPromptTargets);
  const applyPromptResults = useAppStore((s) => s.applyPromptResults);
  const dismissPrompt = useAppStore((s) => s.dismissPrompt);
  const clearLogs = useAppStore((s) => s.clearLogs);

  const [tab, setTab] = useState<'combat' | 'log' | 'dice'>('combat');
  const [diceCmd, setDiceCmd] = useState('!r 4d6kh3');
  const [editingInitTokenId, setEditingInitTokenId] = useState<string | null>(null);
  const [initDraft, setInitDraft] = useState('');
  const [showRequestRoll, setShowRequestRoll] = useState(false);

  const activePlayerId = liveObrMode ? obrPlayerId : perspective;
  const role = liveObrMode ? obrRole : perspective === 'GM' ? 'GM' : 'PLAYER';
  const isGm = canUseGmMenu(role);
  const myTargets = combat.targetsByPlayer[activePlayerId] || [];
  const unresolvedReactions = getVisiblePendingReactions(pendingReactions, actors, role, activePlayerId);
  const visiblePrompts = getVisiblePendingPrompts(pendingPrompts, tokens, actors, role, activePlayerId);
  const visibleLogs = logs.filter((l) => isGm || !l.isHidden);
  const activePromptCount = visiblePrompts.length + unresolvedReactions.length + (isGm ? overrideRequests.length : 0);
  const brandLabel = settings.streamerMode ? 'SRD Companion' : 'Plutonium OBR';
  const canEdit = (actorId: string | undefined) => {
    const actor = actorId ? actors[actorId] : undefined;
    return Boolean(actor && canEditActor(actor, role, activePlayerId, settings.paused));
  };
  const currentTok = tokens.find((t) => t.id === combat.order[combat.turnIndex]?.tokenId);
  const isMyTurn = combat.active && canEdit(currentTok?.metadata.actorId as string | undefined);
  const openOverrides = isGm ? overrideRequests : [];
  const missingFromInit = tokens.filter((t) => !combat.order.some((o) => o.tokenId === t.id));

  const installedSlugs = new Set(books.map((b) => b.slug).filter(Boolean));
  const missingSyncedSlugs = (settings.syncedBooks?.open5eSlugs || []).filter((slug) => !installedSlugs.has(slug));

  const handleDiceSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!diceCmd.trim()) return;
    const myTok = tokens.find((t) => t.metadata.ownerPlayerId === activePlayerId) || tokens[0];
    rollAvrae(diceCmd, myTok?.id);
  };

  return (
    <div className="flex h-full flex-col bg-slate-900 text-slate-100 border border-slate-700/80 rounded-xl overflow-hidden shadow-2xl">
      {/* Header */}
      <div className="flex items-center justify-between gap-2 border-b border-slate-800 bg-slate-950/90 px-3 py-2">
        <div className="flex items-center gap-2 min-w-0">
          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-sky-500 to-indigo-600 text-xs font-black">
            5e
          </div>
          <div className="min-w-0">
            <div className="truncate text-xs font-bold leading-tight">{brandLabel}</div>
            <div className="text-[10px] text-slate-400">
              Round {combat.round} • Rules {settings.ruleset === 'both' ? '2014+2024' : settings.ruleset}
            </div>
          </div>
        </div>
        <div className="flex items-center gap-1">
          {isGm && (
            <button
              onClick={() => setShowRequestRoll(true)}
              className="inline-flex items-center gap-1 rounded-lg bg-amber-500/20 border border-amber-500/50 px-2 py-1 text-[11px] font-bold text-amber-200 hover:bg-amber-500/30 cursor-pointer"
              title="Ask for any Skill / Ability / Save roll as the DM"
            >
              <Megaphone className="h-3 w-3" />
              Request Roll
            </button>
          )}
          {isGm && (
            <button
              onClick={togglePause}
              className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-bold transition cursor-pointer ${
                settings.paused
                  ? 'bg-amber-500 text-slate-950 hover:bg-amber-400'
                  : 'bg-slate-800 text-slate-200 hover:bg-slate-700'
              }`}
              title="Pause / Freeze the game, Foundry VTT style"
            >
              {settings.paused ? <Play className="h-3 w-3" /> : <Pause className="h-3 w-3" />}
              {settings.paused ? 'Resume' : 'Pause'}
            </button>
          )}
        </div>
      </div>

      {/* Quick Feature Launchers */}
      <div className={`grid ${isGm ? 'grid-cols-6' : 'grid-cols-4'} gap-1 border-b border-slate-800 bg-slate-950/50 p-1.5 text-[10px]`}>
        <button
          onClick={() => openPlutoniumModal('bookshelf', setActiveModalTab)}
          className="flex flex-col items-center gap-0.5 rounded-md py-1 hover:bg-slate-800 text-cyan-300 cursor-pointer"
        >
          <Library className="h-3.5 w-3.5" />
          <span>Books</span>
        </button>
        <button
          onClick={() => openPlutoniumModal('compendium', setActiveModalTab)}
          className="flex flex-col items-center gap-0.5 rounded-md py-1 hover:bg-slate-800 text-sky-300 cursor-pointer"
        >
          <BookOpen className="h-3.5 w-3.5" />
          <span>{settings.streamerMode ? 'SRD' : '5e.tools'}</span>
        </button>
        <button
          onClick={() => openPlutoniumModal('charactermancer', setActiveModalTab)}
          className="flex flex-col items-center gap-0.5 rounded-md py-1 hover:bg-slate-800 text-emerald-300 cursor-pointer"
        >
          <UserPlus className="h-3.5 w-3.5" />
          <span>Create PC</span>
        </button>
        <button
          onClick={() => openPlutoniumModal('vault', setActiveModalTab)}
          className="flex flex-col items-center gap-0.5 rounded-md py-1 hover:bg-slate-800 text-purple-300 cursor-pointer"
        >
          <Users className="h-3.5 w-3.5" />
          <span>PC Vault</span>
        </button>
        {isGm && (
          <>
            <button
              onClick={() => openPlutoniumModal('blocklist', setActiveModalTab)}
              className="flex flex-col items-center gap-0.5 rounded-md py-1 hover:bg-slate-800 text-amber-300 cursor-pointer"
            >
              <ShieldAlert className="h-3.5 w-3.5" />
              <span>Blocklist</span>
            </button>
            <button
              onClick={() => openPlutoniumModal('dm_tools', setActiveModalTab)}
              className="flex flex-col items-center gap-0.5 rounded-md py-1 hover:bg-slate-800 text-rose-300 cursor-pointer"
            >
              <Wrench className="h-3.5 w-3.5" />
              <span>DM Tools</span>
            </button>
          </>
        )}
      </div>

      {missingSyncedSlugs.length > 0 && (
        <div className="mx-2.5 mt-2 flex items-center justify-between gap-2 rounded-lg border border-cyan-500/40 bg-cyan-500/10 px-2.5 py-1.5 text-[11px] text-cyan-200">
          <span className="truncate">
            The GM synced <strong>{missingSyncedSlugs.length}</strong> books you have not installed
          </span>
          <button
            onClick={() => openPlutoniumModal('bookshelf', setActiveModalTab)}
            className="shrink-0 rounded bg-cyan-600 px-2 py-0.5 text-[10px] font-bold text-white hover:bg-cyan-500 cursor-pointer"
          >
            Install now
          </button>
        </div>
      )}

      {!sceneReady && (
        <div className="mx-2.5 mt-2.5 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-center text-xs text-amber-200">
          <div className="font-bold">No Scene (map) is open in the Owlbear room</div>
          <div className="mt-1 text-[11px] text-slate-300">
            Please open a map before starting combat or placing Tokens (status <code className="text-amber-300">OBR.scene.isReady() === false</code>)
          </div>
        </div>
      )}

      {/* Tabs */}
      <div className="flex border-b border-slate-800 bg-slate-900 text-xs font-semibold">
        <button
          onClick={() => setTab('combat')}
          className={`flex-1 py-2 border-b-2 transition cursor-pointer ${
            tab === 'combat' ? 'border-sky-400 text-sky-300' : 'border-transparent text-slate-400 hover:text-slate-200'
          }`}
        >
          ⚔️ Combat ({tokens.length})
          {activePromptCount > 0 && (
            <span className="ml-1 rounded-full bg-amber-500 px-1.5 py-0.5 text-[10px] font-bold text-slate-950">
              {activePromptCount}
            </span>
          )}
        </button>
        <button
          onClick={() => setTab('log')}
          className={`flex-1 py-2 border-b-2 transition cursor-pointer ${
            tab === 'log' ? 'border-sky-400 text-sky-300' : 'border-transparent text-slate-400 hover:text-slate-200'
          }`}
        >
          📜 Log ({visibleLogs.length})
        </button>
        <button
          onClick={() => setTab('dice')}
          className={`flex-1 py-2 border-b-2 transition cursor-pointer ${
            tab === 'dice' ? 'border-sky-400 text-sky-300' : 'border-transparent text-slate-400 hover:text-slate-200'
          }`}
        >
          🎲 Avrae
        </button>
      </div>

      {/* Main Content */}
      <div className="flex-1 overflow-y-auto p-2.5 space-y-2.5">
        {/* Things players tried that a limit blocks */}
        {openOverrides.map((o) => (
          <div key={o.id} className="rounded-lg border border-rose-500/60 bg-rose-500/10 p-2.5 space-y-1.5">
            <div className="text-[11px] font-bold text-rose-200">
              ✋ {o.actorName} wants to use {o.label}
            </div>
            <div className="text-[11px] text-slate-300 leading-snug">{o.reasons.join(' • ')}</div>
            <div className="flex gap-1.5 pt-0.5">
              <button
                onClick={() => resolveOverrideRequest(o.id, true)}
                className="flex-1 rounded-md bg-emerald-600 py-1.5 text-[11px] font-bold text-white hover:bg-emerald-500 cursor-pointer"
              >
                Allow
              </button>
              <button
                onClick={() => resolveOverrideRequest(o.id, false)}
                className="rounded-md border border-slate-700 bg-slate-900 px-3 py-1.5 text-[11px] font-semibold text-slate-300 hover:bg-slate-800 cursor-pointer"
              >
                Deny
              </button>
            </div>
          </div>
        ))}

        {/* Pending Reaction Prompts (Relentless Endurance / Stone's Endurance / Halfling Lucky) */}
        {unresolvedReactions.map((rxn) => (
          <div
            key={rxn.id}
            className="rounded-lg border-2 border-amber-400/80 bg-gradient-to-br from-amber-500/20 to-orange-500/10 p-2.5 space-y-1.5 shadow-lg"
          >
            <div className="flex items-start justify-between gap-1">
              <div className="text-[11px] font-black text-amber-200 flex items-center gap-1">
                <Sparkles className="h-3.5 w-3.5 text-amber-300 shrink-0" />
                <span>⚡ Reaction: {rxn.title}</span>
              </div>
            </div>
            <div className="text-[11px] text-amber-100/90 leading-snug">{rxn.description}</div>
            <div className="flex gap-1.5 pt-0.5">
              <button
                onClick={() => resolveReactionPrompt(rxn.id, true)}
                className="flex-1 rounded-md bg-amber-400 py-1.5 text-[11px] font-black text-slate-950 hover:bg-amber-300 cursor-pointer"
              >
                Use
              </button>
              <button
                onClick={() => resolveReactionPrompt(rxn.id, false)}
                className="rounded-md border border-slate-700 bg-slate-900 px-3 py-1.5 text-[11px] font-semibold text-slate-300 hover:bg-slate-800 cursor-pointer"
              >
                Skip
              </button>
            </div>
          </div>
        ))}

        {/* Pending Auto-Triggered / DM-Requested Saves & Ability Checks (Strictly Private per Player) */}
        {visiblePrompts.map((prompt) => (
          <div
            key={prompt.id}
            className={`rounded-lg border p-2.5 space-y-1.5 ${
              prompt.blindRoll
                ? 'border-purple-500/60 bg-purple-500/10'
                : 'border-amber-500/50 bg-amber-500/10'
            }`}
          >
            <div className="flex items-start justify-between gap-1">
              <div className="text-[11px] font-bold text-amber-200 flex flex-wrap items-center gap-1">
                <Sparkles className="h-3.5 w-3.5 text-amber-400 shrink-0" />
                <span>{formatPromptTitleForRole(prompt, role)}</span>
                {prompt.blindRoll && (
                  <span className="rounded bg-purple-500/30 border border-purple-400/40 px-1 py-0.5 text-[9px] font-black text-purple-100">
                    🔒 Blind
                  </span>
                )}
                {isGm && prompt.hideDc && !prompt.blindRoll && (
                  <span className="rounded bg-sky-500/25 border border-sky-400/40 px-1 py-0.5 text-[9px] font-black text-sky-200">
                    👁️‍🗨️ Hidden DC
                  </span>
                )}
              </div>
              {isGm && (
                <button
                  onClick={() => dismissPrompt(prompt.id)}
                  className="text-[10px] text-slate-400 hover:text-white cursor-pointer"
                  title="GM: Close this Prompt"
                >
                  ✕
                </button>
              )}
            </div>
            <div className="space-y-1">
              {prompt.targets.map((t) => {
                const targetTok = tokens.find((tk) => tk.id === t.tokenId);
                const targetActor = targetTok ? actors[targetTok.metadata.actorId as string] : undefined;
                const canRollTarget =
                  isGm || (targetActor ? canEditActor(targetActor, role, activePlayerId, settings.paused) : false);

                return (
                  <div
                    key={t.tokenId}
                    className="flex items-center justify-between gap-1 rounded bg-slate-950/70 px-2 py-1 text-[11px]"
                  >
                    <span className="font-medium truncate">{t.tokenName}</span>
                    {t.rolled ? (
                      !isGm && prompt.blindRoll ? (
                        <span className="inline-flex items-center gap-1 font-mono font-bold text-purple-200">
                          🔒 Result sent to the GM
                        </span>
                      ) : !isGm && prompt.hideDc ? (
                        <span className="inline-flex items-center gap-1 font-mono font-bold text-sky-200">
                          Rolled {t.total}
                        </span>
                      ) : (
                        <span className={`inline-flex items-center gap-1 font-mono font-bold ${t.passed ? 'text-emerald-300' : 'text-rose-300'}`}>
                          {t.passed ? <CheckCircle2 className="h-3 w-3" /> : <XCircle className="h-3 w-3" />}
                          {t.total} {t.passed ? 'PASS' : 'FAIL'}
                          {t.legendaryResistanceUsed && (
                            <span className="rounded bg-purple-500/30 px-1 py-0.5 text-[9px] font-black text-purple-200">
                              LR
                            </span>
                          )}
                          {t.damageToApply ? ` (-${t.damageToApply})` : ''}
                          {t.conditionToApply && !t.passed ? ` +${t.conditionToApply}` : ''}
                        </span>
                      )
                    ) : canRollTarget ? (
                      <button
                        onClick={() => rollPromptTarget(prompt.id, t.tokenId)}
                        className="rounded bg-sky-600 px-1.5 py-0.5 text-[10px] font-bold text-white hover:bg-sky-500 cursor-pointer"
                      >
                        Roll {t.skill ? t.skill : t.ability.toUpperCase()}
                      </button>
                    ) : (
                      <span className="text-[10px] text-slate-400">Waiting for player/GM to roll...</span>
                    )}
                  </div>
                );
              })}
            </div>
            {isGm && (
              <div className="flex gap-1.5 pt-1">
                <button
                  onClick={() => rollAllPromptTargets(prompt.id)}
                  className="flex-1 rounded bg-amber-500 py-1 text-[10px] font-bold text-slate-950 hover:bg-amber-400 cursor-pointer"
                >
                  Auto-Roll All
                </button>
                <button
                  onClick={() => applyPromptResults(prompt.id)}
                  className="flex-1 rounded bg-emerald-600 py-1 text-[10px] font-bold text-white hover:bg-emerald-500 cursor-pointer"
                >
                  Apply All Results
                </button>
              </div>
            )}
          </div>
        ))}

        {tab === 'combat' && (
          <>
            {/* Combat controls */}
            <div className="flex items-center gap-1.5">
              {isGm && (
                <button
                  onClick={rollInitiativeAll}
                  className="flex-1 inline-flex items-center justify-center gap-1 rounded-lg bg-slate-800 py-1.5 text-[11px] font-semibold hover:bg-slate-700 cursor-pointer"
                >
                  <Dices className="h-3.5 w-3.5 text-sky-400" />
                  Roll All Init
                </button>
              )}
              {(isGm || isMyTurn) && (
                <button
                  onClick={nextTurn}
                  className="flex-1 inline-flex items-center justify-center gap-1 rounded-lg bg-sky-600 py-1.5 text-[11px] font-bold text-white hover:bg-sky-500 cursor-pointer"
                >
                  <SkipForward className="h-3.5 w-3.5" />
                  {isGm ? 'Next Turn' : 'End My Turn'}
                </button>
              )}
              {isGm && (
                <button
                  onClick={toggleLairAction}
                  className={`rounded-lg px-2 py-1.5 text-[10px] font-bold cursor-pointer border transition ${
                    combat.order.some((o) => o.isLairAction || o.tokenId === 'lair-action')
                      ? 'border-purple-400/60 bg-purple-600/25 text-purple-200 hover:bg-purple-600/40'
                      : 'border-slate-700 bg-slate-800 text-slate-300 hover:bg-slate-700'
                  }`}
                  title="Turn the Lair Action at Initiative 20 on/off"
                >
                  {combat.order.some((o) => o.isLairAction || o.tokenId === 'lair-action') ? '- Lair (20)' : '+ Lair (20)'}
                </button>
              )}
            </div>

            {/* Initiative List */}
            <div className="space-y-1.5">
              {combat.order.map((entry, idx) => {
                const isTurn = idx === combat.turnIndex;
                if (entry.isLairAction || entry.tokenId === 'lair-action') {
                  return (
                    <div
                      key="lair-action"
                      className={`rounded-lg border p-2 transition flex items-center justify-between ${
                        isTurn
                          ? 'border-purple-400 bg-purple-500/20 shadow'
                          : 'border-purple-500/35 bg-purple-950/30'
                      }`}
                    >
                      <div className="flex items-center gap-2">
                        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded bg-purple-900/70 font-mono text-[11px] font-bold text-purple-200">
                          {entry.initiative}
                        </span>
                        <div>
                          <div className="text-xs font-black text-purple-200 flex items-center gap-1">
                            {isTurn && <span className="text-purple-300">▶</span>}
                            <span>{entry.label || '🏰 Lair Action'}</span>
                          </div>
                          <div className="text-[10px] text-purple-300/80">Dungeon Environmental Hazard</div>
                        </div>
                      </div>
                      <span className="rounded bg-purple-500/20 px-1.5 py-0.5 text-[9px] font-bold text-purple-200">
                        Init 20
                      </span>
                    </div>
                  );
                }

                const tok = tokens.find((t) => t.id === entry.tokenId);
                const actor = tok ? actors[tok.metadata.actorId as string] : undefined;
                if (!tok || !actor) return null;
                const isTargeted = myTargets.includes(tok.id);
                const hpStatus = getHealthStatusLabel(actor.hp, actor.maxHp);
                const canSeeFull = isGm || actor.kind === 'pc' || settings.playerVisibilityMode === 'full';
                const hasLa = Boolean(actor.legendaryMax && actor.legendaryMax > 0);
                const laCur = actor.legendaryCurrent ?? actor.legendaryMax ?? 0;

                return (
                  <div
                    key={tok.id}
                    className={`rounded-lg border p-2 transition ${
                      isTurn
                        ? 'border-sky-400 bg-sky-500/10'
                        : 'border-slate-800 bg-slate-950/60 hover:border-slate-700'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <div className="flex items-center gap-2 min-w-0 text-left flex-1">
                        {isGm && editingInitTokenId === tok.id ? (
                          <input
                            type="number"
                            autoFocus
                            value={initDraft}
                            onChange={(e) => setInitDraft(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                setInitiativeValue(tok.id, Number(initDraft) || 0);
                                setEditingInitTokenId(null);
                              } else if (e.key === 'Escape') {
                                setEditingInitTokenId(null);
                              }
                            }}
                            onBlur={() => {
                              setInitiativeValue(tok.id, Number(initDraft) || 0);
                              setEditingInitTokenId(null);
                            }}
                            className="h-6 w-11 shrink-0 rounded bg-slate-900 border border-sky-400 px-1 text-center font-mono text-[11px] font-bold text-sky-200 focus:outline-none"
                          />
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              if (!isGm) {
                                openPlutoniumSheet(tok.id, setActiveSheetTokenId);
                                return;
                              }
                              setEditingInitTokenId(tok.id);
                              setInitDraft(String(entry.initiative));
                            }}
                            title={isGm ? 'Click to edit Initiative' : undefined}
                            className={`flex h-6 w-6 shrink-0 items-center justify-center rounded bg-slate-800 font-mono text-[11px] font-bold text-sky-300 ${isGm ? 'hover:ring-1 hover:ring-sky-400 cursor-pointer' : ''}`}
                          >
                            {entry.initiative}
                          </button>
                        )}
                        <button
                          onClick={() => openPlutoniumSheet(tok.id, setActiveSheetTokenId)}
                          className="min-w-0 text-left cursor-pointer"
                        >
                          <div className="truncate text-xs font-bold flex items-center gap-1">
                            {isTurn && <span className="text-sky-400">▶</span>}
                            <span>{actor.name}</span>
                            {actor.concentratingOn && (
                              <span className="rounded bg-indigo-500/30 px-1 text-[9px] text-indigo-200">
                                CON
                              </span>
                            )}
                            {hasLa && (
                              <span className="rounded bg-purple-500/30 px-1 text-[9px] font-mono text-purple-200">
                                LA {laCur}/{actor.legendaryMax}
                              </span>
                            )}
                          </div>
                          <div className="text-[10px] text-slate-400 flex items-center gap-1.5">
                            <span>AC {actor.ac}{actor.cover === 'half' ? '+2' : actor.cover === 'three_quarters' ? '+5' : ''}</span>
                            {actor.conditions.length > 0 && (
                              <span className="text-amber-300 truncate">
                                {actor.conditions.map((c) => c.name).join(', ')}
                              </span>
                            )}
                          </div>
                        </button>
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        {isGm && hasLa && (
                          <button
                            disabled={laCur <= 0}
                            onClick={() => spendLegendaryAction(actor.id, 1)}
                            className="rounded bg-purple-600/30 border border-purple-500/40 px-1.5 py-0.5 text-[9px] font-bold text-purple-200 hover:bg-purple-600/50 cursor-pointer disabled:opacity-35"
                            title="Use Legendary Action -1"
                          >
                            -1
                          </button>
                        )}
                        <span className="font-mono text-[11px] font-bold" style={{ color: hpStatus.color }}>
                          {canSeeFull
                            ? `${actor.hp}${actor.tempHp ? `+${actor.tempHp}` : ''}/${actor.maxHp}`
                            : settings.playerVisibilityMode === 'missing_health'
                              ? `-${actor.maxHp - actor.hp}`
                              : hpStatus.label}
                        </span>
                        <button
                          onClick={() => toggleTokenTarget(tok.id)}
                          className={`rounded p-1 transition cursor-pointer ${
                            isTargeted
                              ? 'bg-rose-500 text-white'
                              : 'bg-slate-800 text-slate-400 hover:text-white'
                          }`}
                          title="Target"
                        >
                          <Crosshair className="h-3.5 w-3.5" />
                        </button>
                        {isGm && (
                          <button
                            onClick={() => removeFromInitiative(tok.id)}
                            className="rounded px-1 py-0.5 text-[11px] text-slate-500 hover:bg-rose-500/20 hover:text-rose-300 cursor-pointer"
                            title="Remove from Initiative"
                          >
                            ×
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Mini HP bar */}
                    <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-800 flex">
                      <div
                        className="h-full transition-all duration-300"
                        style={{ width: `${hpStatus.pct}%`, backgroundColor: hpStatus.color }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>

            {isGm && missingFromInit.length > 0 && (
              <div className="rounded-lg border border-dashed border-slate-700 bg-slate-950/50 p-2 space-y-1">
                <div className="text-[10px] font-semibold text-slate-400">+ Add to Init:</div>
                <div className="flex flex-wrap gap-1">
                  {missingFromInit.map((tok) => (
                    <button
                      key={tok.id}
                      onClick={() => addTokenToInitiative(tok.id)}
                      className="rounded bg-slate-800 border border-slate-700 px-2 py-0.5 text-[10px] font-semibold text-sky-300 hover:bg-sky-600 hover:text-white cursor-pointer"
                    >
                      + {tok.name}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Rest buttons */}
            {isGm && (
              <div className="flex gap-1.5 pt-1 border-t border-slate-800">
                <button
                  onClick={shortRestAll}
                  className="flex-1 inline-flex items-center justify-center gap-1 rounded-lg bg-slate-800 py-1.5 text-[11px] hover:bg-slate-700 cursor-pointer"
                >
                  <Coffee className="h-3.5 w-3.5 text-amber-300" />
                  Short Rest
                </button>
                <button
                  onClick={longRestAll}
                  className="flex-1 inline-flex items-center justify-center gap-1 rounded-lg bg-slate-800 py-1.5 text-[11px] hover:bg-slate-700 cursor-pointer"
                >
                  <Moon className="h-3.5 w-3.5 text-indigo-300" />
                  Long Rest
                </button>
              </div>
            )}
          </>
        )}

        {tab === 'log' && (
          <div className="space-y-2">
            {isGm && (
              <div className="flex justify-end">
                <button
                  onClick={clearLogs}
                  className="inline-flex items-center gap-1 text-[10px] text-slate-400 hover:text-rose-300 cursor-pointer"
                >
                  <Trash2 className="h-3 w-3" /> Clear Log
                </button>
              </div>
            )}
            {visibleLogs.map((log) => (
              <div
                key={log.id}
                className={`rounded-lg border p-2 text-xs space-y-1 ${
                  log.isHidden ? 'border-purple-500/50 bg-purple-950/25' : 'border-slate-800 bg-slate-950/75'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-slate-100 truncate">
                    {log.isHidden && (
                      <span className="mr-1 rounded bg-purple-500/30 border border-purple-400/40 px-1 py-0.5 text-[9px] font-black text-purple-100">
                        🔒 GM
                      </span>
                    )}
                    {log.title}
                  </span>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {log.undoSnapshot && !log.undoSnapshot.undone && canEdit(log.undoSnapshot.actorId) && (
                      <button
                        onClick={() => undoCombatLog(log.id)}
                        className="rounded border border-cyan-500/40 bg-cyan-500/15 px-1.5 py-0.5 text-[9px] font-bold text-cyan-200 hover:bg-cyan-500/30 cursor-pointer"
                        title="Undo to the previous HP / Temp HP / Conditions"
                      >
                        ↩ Undo
                      </button>
                    )}
                    <span className="text-[9px] uppercase text-slate-500">{log.kind}</span>
                  </div>
                </div>
                <div className="text-[11px] text-slate-300 leading-relaxed">{log.body}</div>
                {log.attackSummary?.blockedByShield && (
                  <div className="pt-0.5">
                    <span className="inline-flex items-center gap-1 rounded bg-cyan-500/20 border border-cyan-500/40 px-2 py-0.5 text-[10px] font-black text-cyan-200">
                      🛡️ BLOCKED BY SHIELD (MISS)
                    </span>
                  </div>
                )}
                {log.attackSummary?.grazeApplied && !log.attackSummary.blockedByShield && (
                  <div className="pt-0.5">
                    <span className="inline-flex items-center gap-1 rounded bg-amber-500/20 border border-amber-500/40 px-2 py-0.5 text-[10px] font-bold text-amber-200">
                      GRAZE ({log.attackSummary.damageTotal} {log.attackSummary.damageType})
                    </span>
                  </div>
                )}
                {isGm && log.attackSummary && (log.attackSummary.hit || log.attackSummary.grazeApplied) && !log.attackSummary.applied && !log.attackSummary.blockedByShield && (
                  <div className="flex gap-1 pt-1">
                    <button
                      onClick={() => applyAttackDamageFromLog(log.id, 1)}
                      className="flex-1 rounded bg-rose-600 py-1 text-[10px] font-bold text-white hover:bg-rose-500 cursor-pointer"
                    >
                      Apply -{log.attackSummary.damageTotal}
                    </button>
                    <button
                      onClick={() => applyAttackDamageFromLog(log.id, 0.5)}
                      className="rounded border border-slate-700 bg-slate-800 px-2 py-1 text-[10px] hover:bg-slate-700 cursor-pointer"
                    >
                      Half
                    </button>
                    <button
                      onClick={() => applyAttackDamageFromLog(log.id, 2)}
                      className="rounded border border-slate-700 bg-slate-800 px-2 py-1 text-[10px] hover:bg-slate-700 cursor-pointer"
                    >
                      ×2
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}

        {tab === 'dice' && (
          <div className="space-y-3">
            <div className="text-[11px] text-slate-400">
              Supports <strong className="text-sky-300">Avrae Discord Bot</strong> style commands built in (no external extension needed)
            </div>
            {/* Dice Tray Buttons */}
            <div className="grid grid-cols-4 gap-1.5">
              {['1d4', '1d6', '1d8', '1d10', '1d12', '1d20', '1d100', '2d20kh1'].map((die) => (
                <button
                  key={die}
                  onClick={() => rollAvrae(`!r ${die}`)}
                  className="rounded-lg border border-slate-700 bg-slate-950 py-2 font-mono text-xs font-bold text-sky-300 hover:border-sky-500 hover:bg-slate-800 cursor-pointer"
                >
                  {die === '2d20kh1' ? 'ADV' : die}
                </button>
              ))}
            </div>
            {/* Example Commands */}
            <div className="space-y-1">
              <div className="text-[10px] font-bold uppercase tracking-wide text-slate-400">Avrae command examples</div>
              {[
                { cmd: '!r 4d6kh3', desc: 'Roll stats: 4d6 keep highest 3' },
                { cmd: '!c perception adv -b 1d4 -dc 14', desc: 'Perception Check + Bless' },
                { cmd: '!s dex -dc 15', desc: 'DEX Save against DC 15' },
                { cmd: '!r 8d6[fire] + 2d6[necrotic]', desc: 'Damage of several types' },
                { cmd: '!r 2d8+4 crit', desc: 'Critical Hit (double dice)' },
              ].map((ex) => (
                <button
                  key={ex.cmd}
                  onClick={() => {
                    setDiceCmd(ex.cmd);
                    const myTok = tokens.find((t) => t.metadata.ownerPlayerId === activePlayerId) || tokens[0];
                    rollAvrae(ex.cmd, myTok?.id);
                  }}
                  className="flex w-full items-center justify-between rounded-md border border-slate-800 bg-slate-950/70 px-2 py-1.5 text-left hover:border-sky-500/50 cursor-pointer"
                >
                  <code className="text-[11px] text-sky-300">{ex.cmd}</code>
                  <span className="text-[10px] text-slate-400">{ex.desc}</span>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Persistent Bottom Avrae Quick Roll Bar */}
      <form onSubmit={handleDiceSubmit} className="flex items-center gap-1.5 border-t border-slate-800 bg-slate-950 p-2">
        <div className="relative flex-1">
          <input
            value={diceCmd}
            onChange={(e) => setDiceCmd(e.target.value)}
            placeholder="!r 1d20+5 adv -dc 15"
            className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-mono text-xs text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none"
          />
        </div>
        <button
          type="submit"
          className="inline-flex items-center gap-1 rounded-lg bg-sky-600 px-2.5 py-1.5 text-xs font-bold text-white hover:bg-sky-500 cursor-pointer"
          title="Roll dice with the Avrae Parser"
        >
          <Send className="h-3.5 w-3.5" />
        </button>
      </form>
      {showRequestRoll && <DmRequestRollModal onClose={() => setShowRequestRoll(false)} />}
    </div>
  );
};
