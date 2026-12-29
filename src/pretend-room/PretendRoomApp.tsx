import React, { useEffect, useRef, useState } from 'react';
import {
  Pause,
  Play,
  Crosshair,
  ScrollText,
  Wand2,
  Eye,
  Flame,
  PanelLeftOpen,
  PanelLeftClose,
  X,
  Lock,
  Layers,
  Activity,
  MapPinOff,
} from 'lucide-react';
import { useAppStore, type ActivePerspective, type SceneId } from '../store/useAppStore';
import { getHealthStatusLabel } from '../obr/metadata';
import { canUseGmMenu, getVisiblePendingPrompts, getVisiblePendingReactions } from '../rules/permissions';
import { getAuraCenter } from '../rules/spatialEngine';
import { ActionPopover } from '../features/combat/ActionPopover';
import { ActorSheet } from '../features/sheet/ActorSheet';
import { MainModalShell } from '../components/MainModalShell';
import { PolymorphModal } from '../features/polymorph/PolymorphModal';
import { VirtualDiceOverlay } from '../features/dice/VirtualDiceOverlay';
import type { PlayerVisibilityMode } from '../types/dnd';

export const PretendRoomApp: React.FC = () => {
  const bootstrap = useAppStore((s) => s.bootstrap);
  const perspective = useAppStore((s) => s.perspective);
  const setPerspective = useAppStore((s) => s.setPerspective);
  const activeSceneId = useAppStore((s) => s.activeSceneId);
  const scenes = useAppStore((s) => s.scenes);
  const sceneReady = useAppStore((s) => s.sceneReady);
  const sceneGridDpi = useAppStore((s) => s.sceneGridDpi);
  const pendingMapPlacement = useAppStore((s) => s.pendingMapPlacement);
  const alertBanner = useAppStore((s) => s.alertBanner);
  const dismissAlertBanner = useAppStore((s) => s.dismissAlertBanner);
  const obrStats = useAppStore((s) => s.obrStats);
  const switchScene = useAppStore((s) => s.switchScene);
  const settings = useAppStore((s) => s.settings);
  const updateSettings = useAppStore((s) => s.updateSettings);
  const targetFromSelection = useAppStore((s) => s.targetFromSelection);
  const togglePause = useAppStore((s) => s.togglePause);
  const tokens = useAppStore((s) => s.tokens);
  const actors = useAppStore((s) => s.actors);
  const combat = useAppStore((s) => s.combat);
  const pendingPrompts = useAppStore((s) => s.pendingPrompts);
  const pendingReactions = useAppStore((s) => s.pendingReactions);
  const aoeTemplates = useAppStore((s) => s.aoeTemplates);
  const mapAuras = useAppStore((s) => s.mapAuras);
  const toasts = useAppStore((s) => s.toasts);
  const activeSheetTokenId = useAppStore((s) => s.activeSheetTokenId);

  const moveToken = useAppStore((s) => s.moveToken);
  const toggleTokenTarget = useAppStore((s) => s.toggleTokenTarget);
  const setActiveSheetTokenId = useAppStore((s) => s.setActiveSheetTokenId);
  const setActiveModalTab = useAppStore((s) => s.setActiveModalTab);
  const setPendingBindTokenId = useAppStore((s) => s.setPendingBindTokenId);
  const setPolymorphTokenId = useAppStore((s) => s.setPolymorphTokenId);
  const confirmMapPlacement = useAppStore((s) => s.confirmMapPlacement);
  const cancelMapPlacement = useAppStore((s) => s.cancelMapPlacement);
  const clearAoeTemplates = useAppStore((s) => s.clearAoeTemplates);
  const removeMapAura = useAppStore((s) => s.removeMapAura);
  const adjustTokenHp = useAppStore((s) => s.adjustTokenHp);

  const [selectedTokenId, setSelectedTokenId] = useState<string | null>('tok-aldric');
  const [popoverOpen, setPopoverOpen] = useState(true);
  const [cursorPos, setCursorPos] = useState<{ x: number; y: number } | null>(null);
  const dragRef = useRef<{ tokenId: string; startX: number; startY: number; origX: number; origY: number } | null>(null);
  const boardRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    bootstrap();
  }, [bootstrap]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code === 'Escape' && pendingMapPlacement) {
        e.preventDefault();
        cancelMapPlacement();
        return;
      }
      if (e.code === 'Space' && perspective === 'GM') {
        const tag = (e.target as HTMLElement)?.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
        e.preventDefault();
        togglePause();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [cancelMapPlacement, pendingMapPlacement, perspective, togglePause]);

  const role = perspective === 'GM' ? 'GM' : 'PLAYER';
  const isGm = canUseGmMenu(role);
  const myTargets = combat.targetsByPlayer[perspective] || [];
  const activeTurnTokenId = combat.order[combat.turnIndex]?.tokenId;
  const visiblePrompts = getVisiblePendingPrompts(pendingPrompts, tokens, actors, role, perspective);
  const visibleReactions = getVisiblePendingReactions(pendingReactions, actors, role, perspective);
  const unresolvedPrompts = visiblePrompts.length + visibleReactions.length;
  const actionBadgeText = settings.paused ? '⏸' : unresolvedPrompts > 0 ? String(unresolvedPrompts) : '';
  const showAlertBanner =
    alertBanner && (isGm || alertBanner.targetPlayerIds.includes(perspective));

  const handlePointerDown = (e: React.PointerEvent, tokenId: string) => {
    if (pendingMapPlacement) return;
    e.stopPropagation();
    setSelectedTokenId(tokenId);
    targetFromSelection([tokenId]);
    const tok = tokens.find((t) => t.id === tokenId);
    if (!tok) return;
    if (!isGm && (settings.paused || tok.locked)) return;
    const actor = actors[tok.metadata?.actorId as string];
    if (!isGm && actor && actor.ownerPlayerId !== perspective) return;

    dragRef.current = {
      tokenId,
      startX: e.clientX,
      startY: e.clientY,
      origX: tok.position.x,
      origY: tok.position.y,
    };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    if (pendingMapPlacement && boardRef.current) {
      const rect = boardRef.current.getBoundingClientRect();
      setCursorPos({ x: e.clientX - rect.left, y: e.clientY - rect.top });
    }
    if (!dragRef.current) return;
    const dx = e.clientX - dragRef.current.startX;
    const dy = e.clientY - dragRef.current.startY;
    moveToken(dragRef.current.tokenId, {
      x: Math.max(40, Math.min(1100, dragRef.current.origX + dx)),
      y: Math.max(50, Math.min(540, dragRef.current.origY + dy)),
    });
  };

  const handlePointerUp = () => {
    dragRef.current = null;
  };

  const roomKb = (obrStats.roomMetaBytes / 1024).toFixed(2);
  const sceneKb = (obrStats.sceneMetaBytes / 1024).toFixed(2);

  return (
    <div className="flex h-screen w-screen flex-col bg-slate-950 text-slate-100 overflow-hidden select-none">
      {/* Simulated Owlbear Rodeo 2.0 Top Chrome Bar */}
      <header className="z-40 flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 bg-slate-900/95 px-3 py-1.5 text-xs backdrop-blur-md">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-gradient-to-br from-sky-500 to-indigo-600 font-black text-white">
            🦉
          </div>
          <div>
            <div className="font-bold leading-tight text-white">
              Owlbear Rodeo <span className="text-sky-400">Pretend Room</span>{' '}
              <span className="rounded bg-emerald-500/20 px-1 py-0.5 font-mono text-[10px] text-emerald-300">v2.1.0</span>
            </div>
            <div className="text-[10px] text-slate-400">
              {settings.streamerMode ? 'SRD Companion' : 'Plutonium OBR'} • Simulates Multi-Scene &amp; Multi-Iframe
            </div>
          </div>

          {/* OBR Action Dock Toggle with Live Badge */}
          <button
            onClick={() => setPopoverOpen((v) => !v)}
            className="relative ml-1 inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 font-semibold hover:bg-slate-700 cursor-pointer"
            title="OBR Action Dock (440×600)"
          >
            {popoverOpen ? <PanelLeftClose className="h-3.5 w-3.5" /> : <PanelLeftOpen className="h-3.5 w-3.5" />}
            <span>{popoverOpen ? 'Hide Dock' : 'Show Dock'}</span>
            {actionBadgeText && (
              <span
                className={`absolute -top-1.5 -right-1.5 flex h-4 min-w-[16px] items-center justify-center rounded-full px-1 text-[9px] font-black shadow ${
                  settings.paused ? 'bg-amber-400 text-slate-950' : 'bg-rose-500 text-white'
                }`}
              >
                {actionBadgeText}
              </span>
            )}
          </button>

          {/* Multi-Scene Switcher */}
          <div className="flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-950 px-2 py-1">
            <Layers className="h-3.5 w-3.5 text-sky-400" />
            <select
              value={activeSceneId}
              onChange={(e) => switchScene(e.target.value as SceneId)}
              aria-label="Choose Scene"
              className="bg-transparent text-xs font-semibold text-slate-200 focus:outline-none cursor-pointer"
            >
              {(Object.keys(scenes) as SceneId[]).map((sid) => (
                <option key={sid} value={sid} className="bg-slate-900">
                  {scenes[sid].name}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Perspective & Visibility Controls */}
        <div className="flex flex-wrap items-center gap-1.5">
          <div className="flex items-center rounded-lg border border-slate-700 bg-slate-950 p-0.5">
            {(
              [
                { id: 'GM', label: 'GM View' },
                { id: 'player-aldric', label: 'Player: Aldric' },
                { id: 'player-lyra', label: 'Player: Lyra' },
              ] as { id: ActivePerspective; label: string }[]
            ).map((p) => (
              <button
                key={p.id}
                onClick={() => setPerspective(p.id)}
                className={`rounded-md px-2 py-1 font-bold transition cursor-pointer ${
                  perspective === p.id ? 'bg-sky-600 text-white' : 'text-slate-400 hover:text-white'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-950 px-2 py-1">
            <Eye className="h-3.5 w-3.5 text-amber-300" />
            <select
              value={settings.playerVisibilityMode}
              onChange={(e) => updateSettings({ playerVisibilityMode: e.target.value as PlayerVisibilityMode })}
              className="bg-transparent text-xs font-semibold text-slate-200 focus:outline-none cursor-pointer"
              title="Enemy HP as seen by Players"
            >
              <option value="bar_only" className="bg-slate-900">Mode A: Bar Only</option>
              <option value="missing_health" className="bg-slate-900">Mode B: Missing Health (-X)</option>
              <option value="status_label" className="bg-slate-900">Mode C: Bloodied Label</option>
              <option value="full" className="bg-slate-900">Full HP Numbers</option>
            </select>
          </div>

          {isGm && (
            <button
              onClick={togglePause}
              className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 font-bold transition cursor-pointer ${
                settings.paused
                  ? 'bg-amber-500 text-slate-950 hover:bg-amber-400 animate-pulse'
                  : 'bg-slate-800 border border-slate-700 text-slate-200 hover:bg-slate-700'
              }`}
              title="Shortcut: Spacebar"
            >
              {settings.paused ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
              {settings.paused ? 'Resume' : 'Pause'}
            </button>
          )}
        </div>
      </header>

      {/* Main Canvas Area */}
      <main
        ref={boardRef}
        onClick={(e) => {
          if (pendingMapPlacement && boardRef.current) {
            const rect = boardRef.current.getBoundingClientRect();
            confirmMapPlacement({ x: e.clientX - rect.left, y: e.clientY - rect.top });
            return;
          }
          setSelectedTokenId(null);
        }}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        className={`relative flex-1 battlemap-grid overflow-hidden ${pendingMapPlacement ? 'cursor-crosshair' : ''}`}
      >
        {!sceneReady ? (
          <div className="flex h-full w-full items-center justify-center">
            <div className="rounded-2xl border border-amber-500/40 bg-slate-900/95 p-6 text-center shadow-2xl max-w-sm">
              <MapPinOff className="mx-auto h-10 w-10 text-amber-400" />
              <h2 className="mt-2 text-base font-black text-white">No Scene Loaded</h2>
              <p className="mt-1 text-xs text-slate-400">
                Simulates <code className="text-amber-300">OBR.scene.isReady() === false</code> — the extension sends nothing to Items until the GM opens a map
              </p>
              <button
                onClick={() => switchScene('scene-dragon-lair')}
                className="mt-3 rounded-lg bg-sky-600 px-4 py-1.5 text-xs font-bold text-white hover:bg-sky-500 cursor-pointer"
              >
                Open Scene 1: Red Dragon Lair
              </button>
            </div>
          </div>
        ) : (
          <>
            {/* Subtle Dungeon Props */}
            <div className="pointer-events-none absolute inset-0 opacity-20">
              <div className="absolute left-[420px] top-[80px] h-14 w-14 rounded-full border-4 border-slate-500 bg-slate-800" />
              <div className="absolute left-[660px] top-[420px] h-14 w-14 rounded-full border-4 border-slate-500 bg-slate-800" />
              <div className="absolute left-[880px] top-[90px] h-14 w-14 rounded-full border-4 border-slate-500 bg-slate-800" />
            </div>

            {/* Interactive Ghost Circle for Hybrid AoE / Zone Placement */}
            {pendingMapPlacement && (
              <>
                <div className="pointer-events-none fixed top-14 left-1/2 -translate-x-1/2 z-[65] rounded-full border border-amber-400/70 bg-slate-950/95 px-4 py-1.5 text-xs font-bold text-amber-200 shadow-2xl">
                  📍 Click the map to place <span className="text-white">{pendingMapPlacement.label}</span> ({pendingMapPlacement.sizeFt} ft) • press <kbd className="rounded bg-slate-800 px-1 py-0.5 text-[10px]">Esc</kbd> Cancel
                </div>
                {cursorPos && (() => {
                  const ghostRadius = Math.max(40, (pendingMapPlacement.sizeFt / 5) * sceneGridDpi);
                  return (
                    <div
                      className="pointer-events-none absolute z-40 rounded-full border-2 border-dashed flex items-center justify-center"
                      style={{
                        left: cursorPos.x - ghostRadius,
                        top: cursorPos.y - ghostRadius,
                        width: ghostRadius * 2,
                        height: ghostRadius * 2,
                        backgroundColor: `${pendingMapPlacement.color}30`,
                        borderColor: pendingMapPlacement.color,
                      }}
                    >
                      <span className="rounded bg-slate-950/85 px-2 py-0.5 text-[10px] font-bold text-white shadow">
                        {pendingMapPlacement.label} ({pendingMapPlacement.sizeFt} ft)
                      </span>
                    </div>
                  );
                })()}
              </>
            )}

            {/* Shared AoE Spell Templates (OBR.scene.items) */}
            {aoeTemplates.map((tpl) => {
              const radiusPx = Math.max(40, (tpl.sizeFt / 5) * sceneGridDpi);
              return (
                <div
                  key={tpl.id}
                  className="pointer-events-none absolute rounded-full border-2 border-dashed animate-aoe-pulse flex items-start justify-center pt-2"
                  style={{
                    left: tpl.origin.x - radiusPx,
                    top: tpl.origin.y - radiusPx,
                    width: radiusPx * 2,
                    height: radiusPx * 2,
                    backgroundColor: `${tpl.color}28`,
                    borderColor: tpl.color,
                  }}
                >
                  <span className="rounded bg-slate-950/90 px-2 py-0.5 text-[10px] font-bold text-white shadow">
                    <Flame className="inline h-3 w-3 mr-0.5 text-orange-400" /> {tpl.label}
                  </span>
                </div>
              );
            })}

            {aoeTemplates.length > 0 && (
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  clearAoeTemplates();
                }}
                className="absolute bottom-3 left-[372px] z-30 inline-flex items-center gap-1 rounded-full border border-orange-500/60 bg-slate-950/95 px-3 py-1 text-xs font-bold text-orange-300 shadow-lg hover:bg-slate-800 cursor-pointer"
              >
                <X className="h-3.5 w-3.5" /> Remove AoE Templates
              </button>
            )}

            {/* Map-Aware Persistent Auras & Zones (v1.5.0) */}
            {mapAuras.map((aura) => {
              const center = getAuraCenter(aura, tokens);
              if (!center) return null;
              const radiusPx = Math.max(44, (aura.radiusFt / 5) * sceneGridDpi);
              const isZone = aura.kind === 'zone';
              return (
                <div
                  key={aura.id}
                  className={`pointer-events-none absolute z-10 rounded-full flex items-start justify-center pt-1.5 transition-all duration-150 ${
                    isZone ? 'border-2 border-dashed' : 'border-2 shadow-[0_0_24px_rgba(56,189,248,0.22)]'
                  }`}
                  style={{
                    left: center.x - radiusPx,
                    top: center.y - radiusPx,
                    width: radiusPx * 2,
                    height: radiusPx * 2,
                    backgroundColor: `${aura.color}${isZone ? '22' : '14'}`,
                    borderColor: `${aura.color}cc`,
                  }}
                >
                  <div className="pointer-events-auto inline-flex items-center gap-1 rounded-full bg-slate-950/90 border border-slate-700/80 px-2 py-0.5 text-[10px] font-bold shadow whitespace-nowrap">
                    <span style={{ color: aura.color }}>
                      {isZone ? '✦' : '◉'} {aura.name} ({aura.radiusFt} ft)
                    </span>
                    {isGm && (
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          removeMapAura(aura.id);
                        }}
                        className="ml-0.5 text-slate-400 hover:text-rose-400 cursor-pointer"
                        title={`Remove ${aura.name}`}
                      >
                        ×
                      </button>
                    )}
                  </div>
                </div>
              );
            })}

            {/* Map Tokens + Local Overlays (OBR.scene.local simulation) */}
            {tokens.map((tok) => {
              const actor = actors[tok.metadata.actorId as string];
              if (!actor) return null;
              const isTurn = tok.id === activeTurnTokenId;
              const isTargeted = myTargets.includes(tok.id);
              const isSelected = tok.id === selectedTokenId;
              const hpInfo = getHealthStatusLabel(actor.hp, actor.maxHp);
              const showFullHp = isGm || actor.kind === 'pc' || settings.playerVisibilityMode === 'full';
              const visMode = actor.kind === 'pc' || isGm ? 'full' : settings.playerVisibilityMode;
              const tempPct = actor.maxHp > 0 ? Math.min(100, Math.round((actor.tempHp / actor.maxHp) * 100)) : 0;
              const tokenToasts = toasts.filter((t) => t.tokenId === tok.id);
              const canDrag = isGm || (!settings.paused && !tok.locked && actor.ownerPlayerId === perspective);

              return (
                <div
                  key={tok.id}
                  onPointerDown={(e) => handlePointerDown(e, tok.id)}
                  onClick={(e) => {
                    if (pendingMapPlacement) return;
                    e.stopPropagation();
                    setSelectedTokenId(tok.id);
                  }}
                  style={{
                    left: tok.position.x,
                    top: tok.position.y,
                    width: tok.width,
                    height: tok.height,
                    transform: 'translate(-50%, -50%)',
                  }}
                  className={`absolute z-20 ${canDrag ? 'cursor-grab active:cursor-grabbing' : 'cursor-pointer'}`}
                >
                  {/* Role-Filtered Floating Context Menu Pill */}
                  {isSelected && (
                    <div
                      onPointerDown={(e) => e.stopPropagation()}
                      className="absolute -top-11 left-1/2 -translate-x-1/2 z-40 flex items-center gap-1 rounded-full border border-slate-600 bg-slate-950/95 px-2 py-1 text-[11px] font-bold shadow-xl whitespace-nowrap"
                    >
                      <button
                        onClick={() => setActiveSheetTokenId(tok.id)}
                        className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 hover:bg-sky-600 text-sky-300 hover:text-white cursor-pointer"
                      >
                        <ScrollText className="h-3 w-3" /> {actor.kind === 'npc' && !isGm ? 'Locked Sheet' : 'Sheet'}
                      </button>
                      <span className="text-slate-600">|</span>
                      <button
                        onClick={() => toggleTokenTarget(tok.id)}
                        className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 cursor-pointer ${
                          isTargeted ? 'bg-rose-600 text-white' : 'text-rose-300 hover:bg-rose-500/20'
                        }`}
                      >
                        <Crosshair className="h-3 w-3" /> {isTargeted ? 'Targeted' : 'Target'}
                      </button>
                      {isGm && (
                        <>
                          <span className="text-slate-600">|</span>
                          <button
                            onClick={() => {
                              setPendingBindTokenId(tok.id);
                              setActiveModalTab('compendium');
                            }}
                            className="rounded-full px-1.5 py-0.5 text-cyan-300 hover:bg-cyan-500/20 cursor-pointer"
                            title="GM: Bind a Statblock to this Token (keeps image)"
                          >
                            Bind
                          </button>
                          <button
                            onClick={() => adjustTokenHp(tok.id, -5)}
                            className="rounded-full px-1.5 py-0.5 text-rose-300 hover:bg-rose-500/20 cursor-pointer"
                            title="GM: Quick damage -5"
                          >
                            -5
                          </button>
                          <button
                            onClick={() => setPolymorphTokenId(tok.id)}
                            className="rounded-full p-1 text-purple-300 hover:bg-purple-500/20 cursor-pointer"
                            title="GM: Polymorph / Wild Shape"
                          >
                            <Wand2 className="h-3 w-3" />
                          </button>
                        </>
                      )}
                    </div>
                  )}

                  {isTurn && (
                    <div className="pointer-events-none absolute -inset-2 rounded-full border-2 border-sky-400 animate-turn-pulse shadow-[0_0_20px_rgba(56,189,248,0.6)]" />
                  )}

                  {isTargeted && (
                    <div className="pointer-events-none absolute -inset-1.5 rounded-lg border-2 border-dashed border-rose-500 shadow-[0_0_16px_rgba(244,63,94,0.6)]" />
                  )}

                  <img
                    src={tok.imageUrl}
                    alt={actor.name}
                    draggable={false}
                    className={`h-full w-full rounded-full object-cover shadow-lg ${actor.hp <= 0 ? 'grayscale opacity-55' : ''}`}
                  />

                  {(isGm || actor.kind === 'pc') && (
                    <div className="pointer-events-none absolute -top-1 -right-2 rounded-full border border-slate-600 bg-slate-950 px-1.5 py-0.5 font-mono text-[10px] font-black text-sky-300 shadow">
                      {actor.ac}
                    </div>
                  )}

                  {tok.locked && (
                    <div className="pointer-events-none absolute -top-1 -left-2 rounded-full bg-amber-500 p-0.5 text-slate-950 shadow">
                      <Lock className="h-3 w-3" />
                    </div>
                  )}

                  {actor.concentratingOn && (
                    <div className="pointer-events-none absolute -bottom-1 -right-3 rounded bg-indigo-600 px-1 text-[9px] font-bold text-white shadow">
                      CON
                    </div>
                  )}

                  <div className="pointer-events-none absolute left-1/2 -bottom-6 w-24 -translate-x-1/2 space-y-0.5 text-center">
                    {visMode === 'bar_only' && (
                      <div className="h-2 w-full overflow-hidden rounded-full border border-slate-700 bg-slate-950">
                        <div className="h-full transition-all duration-300" style={{ width: `${hpInfo.pct}%`, backgroundColor: hpInfo.color }} />
                      </div>
                    )}
                    {visMode === 'missing_health' && (
                      <div className="inline-block rounded bg-rose-700/95 px-1.5 py-0.5 font-mono text-[10px] font-bold text-white shadow">
                        {actor.hp < actor.maxHp ? `-${actor.maxHp - actor.hp}` : 'Unhurt'}
                      </div>
                    )}
                    {visMode === 'status_label' && (
                      <div className="inline-block rounded px-1.5 py-0.5 text-[10px] font-bold text-white shadow" style={{ backgroundColor: hpInfo.color }}>
                        {hpInfo.label}
                      </div>
                    )}
                    {visMode === 'full' && (
                      <>
                        <div className="flex h-2 w-full overflow-hidden rounded-full border border-slate-700 bg-slate-950">
                          <div className="h-full transition-all duration-300" style={{ width: `${hpInfo.pct}%`, backgroundColor: hpInfo.color }} />
                          {tempPct > 0 && <div className="h-full bg-sky-400" style={{ width: `${tempPct}%` }} />}
                        </div>
                        <div className="font-mono text-[10px] font-bold text-slate-100 drop-shadow leading-none">
                          {showFullHp ? `${actor.hp}${actor.tempHp ? `+${actor.tempHp}` : ''}/${actor.maxHp}` : ''}
                        </div>
                      </>
                    )}
                  </div>

                  {actor.conditions.length > 0 && (
                    <div className="pointer-events-none absolute left-1/2 -bottom-11 -translate-x-1/2 flex gap-0.5">
                      {actor.conditions.slice(0, 2).map((c) => (
                        <span key={c.name} className="rounded bg-amber-500/95 px-1 text-[9px] font-black text-slate-950 shadow whitespace-nowrap">
                          {c.name}
                        </span>
                      ))}
                    </div>
                  )}

                  {tokenToasts.map((t) => (
                    <div
                      key={t.id}
                      className={`pointer-events-none absolute left-1/2 -top-4 z-50 whitespace-nowrap font-black text-xs drop-shadow-lg animate-float-damage ${
                        t.color === 'red' ? 'text-rose-400' : t.color === 'green' ? 'text-emerald-400' : t.color === 'amber' ? 'text-amber-300' : t.color === 'purple' ? 'text-purple-300' : 'text-sky-300'
                      }`}
                    >
                      {t.text}
                    </div>
                  ))}
                </div>
              );
            })}
          </>
        )}

        {/* Action Popover constrained to Owlbear real dimensions (max 440×600) */}
        {popoverOpen && (
          <div
            onClick={(e) => e.stopPropagation()}
            className="absolute left-3 top-3 z-30 w-[340px] sm:w-[355px] max-w-[440px] h-[min(590px,calc(100%-24px))]"
          >
            <ActionPopover />
          </div>
        )}

        {/* Foundry VTT-style Animated GAME PAUSED Overlay */}
        {settings.paused && (
          <div
            className={`pointer-events-none fixed inset-x-0 top-1/2 z-[55] -translate-y-1/2 flex flex-col items-center justify-center py-5 bg-gradient-to-r from-transparent via-slate-950/90 to-transparent border-y border-amber-500/30 ${
              isGm ? 'opacity-80' : 'opacity-100'
            }`}
          >
            <div className="relative flex h-16 w-16 items-center justify-center">
              <div className="absolute inset-0 rounded-full border-4 border-dashed border-amber-400/70 animate-pause-spin" />
              <Pause className="h-7 w-7 text-amber-300" />
            </div>
            <div className="mt-2 text-2xl font-black tracking-[0.28em] text-amber-300 drop-shadow">
              GAME PAUSED
            </div>
            <div className="mt-0.5 text-xs text-slate-300">
              {isGm
                ? 'You are in GM mode — you can still move/roll/edit stats (players are frozen)'
                : 'The GM has paused the game — player tokens are locked and dice rolls are disabled'}
            </div>
          </div>
        )}

        {/* Simulated OBR Live Notification Toast (strictly filtered per perspective) */}
        {showAlertBanner && alertBanner && (
          <div
            onClick={(e) => e.stopPropagation()}
            role="status"
            className={`fixed top-14 right-4 z-[70] flex max-w-sm items-center gap-2 rounded-xl border px-3.5 py-2.5 text-xs font-bold shadow-2xl backdrop-blur-md ${
              alertBanner.kind === 'reaction'
                ? 'border-amber-400/80 bg-gradient-to-r from-amber-950/95 to-purple-950/95 text-amber-100'
                : 'border-sky-400/80 bg-slate-900/95 text-sky-100'
            }`}
          >
            <span className="leading-snug">{alertBanner.text}</span>
            <button
              type="button"
              onClick={dismissAlertBanner}
              aria-label="Dismiss notification"
              className="ml-1 shrink-0 rounded p-0.5 text-slate-300 hover:bg-white/10 hover:text-white cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {/* Detached Simulated Iframe Windows */}
        {activeSheetTokenId && <ActorSheet />}
        <PolymorphModal />
        <MainModalShell />
        <VirtualDiceOverlay />
      </main>

      {/* Live Owlbear Rodeo Diagnostics Inspector Bar */}
      <footer className="z-40 flex flex-wrap items-center justify-between gap-2 border-t border-slate-800 bg-slate-950 px-3 py-1 font-mono text-[11px] text-slate-300">
        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-1 font-bold text-sky-400">
            <Activity className="h-3.5 w-3.5" /> OBR Inspector
          </span>
          <span
            className={
              obrStats.roomMetaStatus === 'exceeded'
                ? 'text-rose-400 font-bold'
                : obrStats.roomMetaStatus === 'warn'
                  ? 'text-amber-300 font-bold'
                  : 'text-emerald-300'
            }
          >
            Room Meta: {roomKb} / 16 KB
          </span>
          <span className="text-indigo-300">Scene Meta: {sceneKb} KB</span>
          <span className="text-cyan-300">Local Overlays: {obrStats.localOverlayCount} shapes</span>
          <span className="text-slate-300">Batched Writes: {obrStats.batchWriteCount}</span>
        </div>
        <div className="flex items-center gap-3">
          <span className={sceneReady ? 'text-emerald-400' : 'text-amber-400 font-bold'}>
            Scene Ready: {sceneReady ? 'YES' : 'NO'}
          </span>
          <span className={isGm ? 'text-amber-300 font-bold' : 'text-sky-300 font-bold'}>
            Role: {role}
          </span>
        </div>
      </footer>
    </div>
  );
};
