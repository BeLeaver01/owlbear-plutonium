import React, { useEffect, useState } from 'react';
import OBR from '@owlbear-rodeo/sdk';
import { Pause } from 'lucide-react';
import { ActionPopover } from './features/combat/ActionPopover';
import { ActorSheet } from './features/sheet/ActorSheet';
import { MainModalShell } from './components/MainModalShell';
import { PolymorphModal } from './features/polymorph/PolymorphModal';
import { VirtualDiceOverlay } from './features/dice/VirtualDiceOverlay';
import { PretendRoomApp } from './pretend-room/PretendRoomApp';
import { useAppStore, type ModalTab } from './store/useAppStore';
import { initLiveObrContextMenus, isInsideOwlbearRodeo, registerPlutoniumAoeTool } from './obr/liveAdapter';
import {
  liveActivateAoeTool,
  liveApplyPauseLocks,
  liveBroadcastEvent,
  liveRestoreToolAfterPlacement,
  notifyObrAlert,
  openDiceToastOverlay,
  startLiveObrBridge,
  syncActionBadgeFromState,
  syncPauseBannerModal,
} from './obr/liveBridge';
import { loadGmSecrets, saveGmSecrets } from './obr/gmSecrets';
import { buildSessionSnapshots, sessionForPlayers } from './obr/liveSync';
import { openPlutoniumModal, openPlutoniumSheet } from './obr/windowManager';
import {
  formatPromptTitleForRole,
  getVisiblePendingPrompts,
  getVisiblePendingReactions,
} from './rules/permissions';
import { playAlertChime } from './rules/turnChime';
import type { VirtualDiceRoll } from './types/dnd';

const STATE_REQUEST_DELAYS_MS = [0, 800, 2500];

/**
 * Connects this window to the live room. The background window lives as long as the room does,
 * so it alone keeps the badge, answers windows that open later and repairs shared scene state.
 */
function useLiveObrBootstrap(isBackground = false) {
  const bootstrap = useAppStore((s) => s.bootstrap);
  const attachLiveState = useAppStore((s) => s.attachLiveState);
  const applyLiveBroadcast = useAppStore((s) => s.applyLiveBroadcast);
  const setLiveOverlayStats = useAppStore((s) => s.setLiveOverlayStats);
  const noticeTokenMoves = useAppStore((s) => s.noticeTokenMoves);
  const targetFromSelection = useAppStore((s) => s.targetFromSelection);
  const logs = useAppStore((s) => s.logs);

  const liveObrMode = useAppStore((s) => s.liveObrMode);
  const obrRole = useAppStore((s) => s.obrRole);
  const obrPlayerId = useAppStore((s) => s.obrPlayerId);
  const paused = useAppStore((s) => s.settings.paused);
  const pendingPrompts = useAppStore((s) => s.pendingPrompts);
  const pendingReactions = useAppStore((s) => s.pendingReactions);
  const overrideCount = useAppStore((s) => (s.obrRole === 'GM' ? s.overrideRequests.length : 0));
  const tokens = useAppStore((s) => s.tokens);
  const actors = useAppStore((s) => s.actors);

  useEffect(() => {
    bootstrap();
    if (!OBR.isAvailable) return;
    let cleanup: (() => void) | undefined;
    let sceneWasReady = false;
    let gotSnapshot = false;
    const requestId = crypto.randomUUID();
    const requestTimers: number[] = [];
    OBR.onReady(async () => {
      // Read before connecting, because the copy is replaced as soon as this window is live.
      const gmSecrets = loadGmSecrets();
      cleanup = await startLiveObrBridge({
        onIdentity: (role, playerId) =>
          attachLiveState({ liveObrMode: true, isBackgroundWindow: isBackground, obrRole: role, obrPlayerId: playerId, perspective: role === 'GM' ? 'GM' : 'player-aldric' }),
        onPartyChange: (partyPlayers) => attachLiveState({ partyPlayers }),
        onGridDpiChange: (sceneGridDpi) => attachLiveState({ sceneGridDpi }),
        onRoomSettings: (settings) => {
          const st = useAppStore.getState();
          attachLiveState({ settings });
          if (isBackground) syncPauseBannerModal(settings.paused, st.obrRole);
          const visPrompts = getVisiblePendingPrompts(st.pendingPrompts, st.tokens, st.actors, st.obrRole, st.obrPlayerId);
          const visRxns = getVisiblePendingReactions(st.pendingReactions, st.actors, st.obrRole, st.obrPlayerId);
          if (isBackground) syncActionBadgeFromState(settings.paused, visPrompts.length + visRxns.length);
        },
        onSceneReady: (sceneReady) => {
          attachLiveState({ sceneReady });
          const st = useAppStore.getState();
          if (isBackground && sceneReady && !sceneWasReady && st.obrRole === 'GM') {
            // The game may have been paused or resumed while another scene was open.
            liveApplyPauseLocks(st.settings.paused).catch(() => {});
          }
          sceneWasReady = sceneReady;
        },
        onSceneData: (tokens, actors, combat, mapAuras) => {
          // Targets are announced by broadcast, so the copy saved with the scene may be older.
          const tokenIds = new Set(tokens.map((t) => t.id));
          const targetsByPlayer = Object.fromEntries(
            Object.entries({
              ...combat.targetsByPlayer,
              ...useAppStore.getState().combat.targetsByPlayer,
            }).map(([playerId, ids]) => [playerId, ids.filter((id) => tokenIds.has(id))])
          );
          const before = useAppStore.getState().tokens;
          attachLiveState({ tokens, actors, combat: { ...combat, targetsByPlayer }, mapAuras: mapAuras || [] });
          noticeTokenMoves(before, tokens);
        },
        onBroadcast: (ev) => {
          if (ev.type === 'state_request') {
            const st = useAppStore.getState();
            const canAnswer = ev.scope === 'LOCAL' || st.obrRole === 'GM' || ev.requesterRole === 'GM';
            if (!isBackground || !canAnswer) return;
            const session = {
              prompts: st.pendingPrompts,
              reactions: st.pendingReactions,
              logs: st.logs,
              targetsByPlayer: st.combat.targetsByPlayer,
              overrides: st.overrideRequests,
            };
            // An answer to another person reaches every player, so it never holds the GM's secrets.
            const isPlayerToken = (id: string) =>
              st.tokens.some((t) => t.id === id && t.metadata.kind === 'pc');
            buildSessionSnapshots(
              ev.scope === 'LOCAL' ? session : sessionForPlayers(session, isPlayerToken, (id) => st.actors[id]?.kind === 'pc'),
              { includeHiddenLogs: ev.scope === 'LOCAL' }
            ).forEach((state) =>
              liveBroadcastEvent({ type: 'state_snapshot', requestId: ev.requestId, state }, ev.scope)
            );
            return;
          }
          if (ev.type === 'state_snapshot') {
            if (ev.requestId !== requestId) return;
            gotSnapshot = true;
          }
          applyLiveBroadcast(ev);
          const st = useAppStore.getState();
          if (ev.type === 'placement_start' && isBackground) {
            liveActivateAoeTool().catch(() => {});
            notifyObrAlert(`📍 Click the map to place ${ev.request.label} (${ev.request.sizeFt} ft)`, 'INFO');
          } else if (ev.type === 'roll') {
            if (isBackground) openDiceToastOverlay(ev.roll);
          } else if (ev.type === 'override_add' && isBackground && st.obrRole === 'GM') {
            notifyObrAlert(`✋ ${ev.request.actorName} asks to use ${ev.request.label}: ${ev.request.reasons.join(', ')}`, 'WARNING');
          } else if (ev.type === 'override_resolve' && isBackground && ev.playerId === st.obrPlayerId) {
            notifyObrAlert(`${ev.allowed ? '✅ The GM allowed' : '🚫 The GM refused'} ${ev.label}`, ev.allowed ? 'SUCCESS' : 'WARNING');
          } else if (ev.type === 'reaction_add' && isBackground) {
            const vis = getVisiblePendingReactions([ev.reaction], st.actors, st.obrRole, st.obrPlayerId);
            if (vis.length > 0) {
              notifyObrAlert(`⚡ Reaction: ${ev.reaction.title}`, 'WARNING');
              if (st.settings.alertChimeEnabled !== false) playAlertChime('reaction');
            }
          } else if (ev.type === 'prompt_add' && isBackground) {
            const vis = getVisiblePendingPrompts([ev.prompt], st.tokens, st.actors, st.obrRole, st.obrPlayerId);
            if (vis.length > 0) {
              notifyObrAlert(`🎲 Roll request: ${formatPromptTitleForRole(vis[0], st.obrRole)}`, 'INFO');
              if (st.settings.alertChimeEnabled !== false) playAlertChime('prompt');
            }
          }
        },
        onSelection: isBackground ? targetFromSelection : undefined,
        onOverlayStats: (shapeCount, changed) => setLiveOverlayStats(shapeCount, changed),
      }, { isBackground });

      if (isBackground && useAppStore.getState().obrRole === 'GM') {
        applyLiveBroadcast({ type: 'state_snapshot', requestId, state: gmSecrets });
      }

      // Prompts, reactions, logs and targets are only broadcast. Ask for the ones sent before this window opened:
      // other windows ask this user's background, and the background asks the other people in the room.
      const scope = isBackground ? 'REMOTE' : 'LOCAL';
      for (const delay of STATE_REQUEST_DELAYS_MS) {
        requestTimers.push(
          window.setTimeout(() => {
            if (gotSnapshot) return;
            const requesterRole = useAppStore.getState().obrRole;
            liveBroadcastEvent({ type: 'state_request', requestId, requesterRole, scope }, scope).catch(() => {});
          }, delay)
        );
      }
    });
    return () => {
      requestTimers.forEach((id) => window.clearTimeout(id));
      cleanup?.();
    };
  }, [applyLiveBroadcast, attachLiveState, bootstrap, isBackground, noticeTokenMoves, setLiveOverlayStats, targetFromSelection]);

  // Players never receive hidden rolls, so after a reload the GM can only get them back from this browser.
  useEffect(() => {
    if (isBackground && liveObrMode && obrRole === 'GM') saveGmSecrets(pendingPrompts, logs);
  }, [isBackground, liveObrMode, logs, obrRole, pendingPrompts]);

  useEffect(() => {
    if (!isBackground || !liveObrMode || !OBR.isAvailable) return;
    const visPrompts = getVisiblePendingPrompts(pendingPrompts, tokens, actors, obrRole, obrPlayerId);
    const visRxns = getVisiblePendingReactions(pendingReactions, actors, obrRole, obrPlayerId);
    syncActionBadgeFromState(paused, visPrompts.length + visRxns.length + overrideCount);
  }, [actors, isBackground, liveObrMode, obrPlayerId, obrRole, overrideCount, paused, pendingPrompts, pendingReactions, tokens]);
}

function BackgroundController() {
  const toggleTokenTarget = useAppStore((s) => s.toggleTokenTarget);
  const setActiveSheetTokenId = useAppStore((s) => s.setActiveSheetTokenId);
  const setActiveModalTab = useAppStore((s) => s.setActiveModalTab);
  const setPendingBindTokenId = useAppStore((s) => s.setPendingBindTokenId);
  const addTokenToInitiative = useAppStore((s) => s.addTokenToInitiative);
  const confirmMapPlacement = useAppStore((s) => s.confirmMapPlacement);

  useLiveObrBootstrap(true);

  useEffect(() => {
    if (!OBR.isAvailable) return;
    OBR.onReady(() => {
      initLiveObrContextMenus({
        onOpenSheet: (id) => {
          openPlutoniumSheet(id, setActiveSheetTokenId);
        },
        onToggleTarget: (id) => toggleTokenTarget(id),
        onBindMonster: (id) => {
          setPendingBindTokenId(id);
          openPlutoniumModal('compendium', setActiveModalTab, { bindTokenId: id });
        },
        onBindVault: (id) => {
          setPendingBindTokenId(id);
          openPlutoniumModal('vault', setActiveModalTab, { bindTokenId: id });
        },
        onAddToInitiative: (id) => addTokenToInitiative(id),
        onOpenPolymorph: (id) => {
          openPlutoniumSheet(id, setActiveSheetTokenId, { polymorph: true });
        },
      });
      registerPlutoniumAoeTool((pos) => {
        if (!useAppStore.getState().pendingMapPlacement) return;
        confirmMapPlacement(pos);
        liveRestoreToolAfterPlacement().catch(() => {});
      });
    });
  }, [
    addTokenToInitiative,
    confirmMapPlacement,
    setActiveModalTab,
    setActiveSheetTokenId,
    setPendingBindTokenId,
    toggleTokenTarget,
  ]);

  return null;
}

function PauseBannerRoute() {
  const role = useAppStore((s) => s.obrRole);
  useLiveObrBootstrap();
  return (
    <div className="flex h-screen w-screen flex-col items-center justify-center bg-transparent">
      <div className="flex w-full flex-col items-center justify-center border-y border-amber-500/40 bg-slate-950/90 py-5 backdrop-blur-sm">
        <div className="relative flex h-16 w-16 items-center justify-center">
          <div className="absolute inset-0 rounded-full border-4 border-dashed border-amber-400/75 animate-pause-spin" />
          <Pause className="h-7 w-7 text-amber-300" />
        </div>
        <div className="mt-2 text-2xl font-black tracking-[0.28em] text-amber-300 drop-shadow">
          GAME PAUSED
        </div>
        <div className="mt-1 text-xs text-slate-300">
          {role === 'GM'
            ? 'You are in GM mode — you can still control the map and tokens (players are frozen)'
            : 'The GM has paused the game — please wait a moment'}
        </div>
      </div>
    </div>
  );
}

function DiceToastRoute({ search }: { search: string }) {
  const [roll, setRoll] = useState<VirtualDiceRoll | null>(null);
  useEffect(() => {
    const params = new URLSearchParams(search);
    const raw = params.get('data');
    if (raw) {
      try {
        setRoll(JSON.parse(decodeURIComponent(raw)) as VirtualDiceRoll);
      } catch {
        // ignore malformed payload
      }
    }
    const timer = setTimeout(() => {
      if (OBR.isAvailable) OBR.popover.close('com.plutonium.obr/dice-toast');
    }, 4500);
    return () => clearTimeout(timer);
  }, [search]);

  if (!roll) return null;
  return (
    <div className="flex h-screen w-screen items-end justify-center bg-transparent p-2">
      <div className="w-full max-w-md rounded-2xl border border-sky-500/50 bg-slate-900/95 p-3 shadow-2xl">
        <div className="text-xs font-bold text-sky-300">{roll.actorName} — {roll.label}</div>
        <div className="mt-1 flex items-center justify-between">
          <span className="font-mono text-xs text-slate-300 truncate max-w-[75%]">{roll.breakdownText}</span>
          <span className="rounded bg-sky-500/20 px-2 py-0.5 font-mono text-lg font-black text-sky-200">{roll.total}</span>
        </div>
      </div>
    </div>
  );
}

export const App: React.FC = () => {
  const [hash, setHash] = useState(() => window.location.hash || '');
  const bootstrap = useAppStore((s) => s.bootstrap);
  const setActiveSheetTokenId = useAppStore((s) => s.setActiveSheetTokenId);
  const setActiveModalTab = useAppStore((s) => s.setActiveModalTab);
  const setPendingBindTokenId = useAppStore((s) => s.setPendingBindTokenId);
  const setPolymorphTokenId = useAppStore((s) => s.setPolymorphTokenId);
  const tokens = useAppStore((s) => s.tokens);

  useEffect(() => {
    const onHash = () => setHash(window.location.hash || '');
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  const search = hash.includes('?') ? hash.split('?')[1] : '';

  useEffect(() => {
    bootstrap();
    if (hash.startsWith('#/sheet')) {
      const params = new URLSearchParams(search);
      const tid = params.get('tokenId') || tokens[0]?.id || 'tok-aldric';
      setActiveSheetTokenId(tid);
    } else if (hash.startsWith('#/modal')) {
      const params = new URLSearchParams(search);
      const tab = (params.get('tab') as ModalTab | null) || 'compendium';
      const bindId = params.get('bindTokenId');
      setPendingBindTokenId(bindId || null);
      setActiveModalTab(tab);
    }
  }, [bootstrap, hash, search, setActiveModalTab, setActiveSheetTokenId, setPendingBindTokenId, tokens]);

  // Separate from the effect above, which re-runs on token changes and would reopen a closed window.
  useEffect(() => {
    const params = new URLSearchParams(search);
    if (hash.startsWith('#/sheet') && params.get('polymorph') === '1') {
      setPolymorphTokenId(params.get('tokenId'));
    }
  }, [hash, search, setPolymorphTokenId]);

  if (hash.startsWith('#/background')) {
    return <BackgroundController />;
  }

  if (hash.startsWith('#/pause-banner')) {
    return <PauseBannerRoute />;
  }

  if (hash.startsWith('#/dice-toast')) {
    return <DiceToastRoute search={search} />;
  }

  if (hash.startsWith('#/popover')) {
    return <LivePopoverRoute />;
  }

  if (hash.startsWith('#/modal')) {
    return <LiveModalRoute />;
  }

  if (hash.startsWith('#/sheet')) {
    return <LiveSheetRoute />;
  }

  if (!isInsideOwlbearRodeo() || hash.startsWith('#/pretend-room')) {
    return <PretendRoomApp />;
  }

  return <PretendRoomApp />;
};

function LivePopoverRoute() {
  useLiveObrBootstrap();
  return (
    <div className="h-screen w-screen bg-slate-950 p-1">
      <ActionPopover />
      {!OBR.isAvailable && (
        <>
          <ActorSheet />
          <MainModalShell />
          <VirtualDiceOverlay />
        </>
      )}
    </div>
  );
}

function LiveModalRoute() {
  useLiveObrBootstrap();
  return (
    <>
      <MainModalShell fullPage />
      <VirtualDiceOverlay />
    </>
  );
}

function LiveSheetRoute() {
  useLiveObrBootstrap();
  return (
    <div className="h-screen w-screen bg-slate-950">
      <ActorSheet fullPage />
      <PolymorphModal />
      <VirtualDiceOverlay />
    </div>
  );
}

export default App;
