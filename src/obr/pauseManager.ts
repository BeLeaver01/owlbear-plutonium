import type { RoomSettings, SceneTokenItem } from '../types/dnd';

export interface PauseTransitionResult {
  settings: RoomSettings;
  tokens: SceneTokenItem[];
}

/**
 * Foundry VTT-style Pause/Freeze manager.
 * When pausing: snapshots each PC/player-owned token's current `locked` flag and locks them.
 * When unpausing: restores original `locked` flags cleanly.
 */
export function togglePauseState(
  settings: RoomSettings,
  tokens: SceneTokenItem[],
  pausedBy = 'GM'
): PauseTransitionResult {
  if (!settings.paused) {
    const lockedBeforePause: Record<string, boolean> = {};
    const nextTokens = tokens.map((tok) => {
      const isPlayerOwned = Boolean(tok.metadata?.ownerPlayerId || tok.metadata?.kind === 'pc');
      if (isPlayerOwned) {
        lockedBeforePause[tok.id] = tok.locked;
        return { ...tok, locked: true };
      }
      return tok;
    });
    return {
      settings: {
        ...settings,
        paused: true,
        pausedBy,
        pausedAt: Date.now(),
        lockedBeforePause,
      },
      tokens: nextTokens,
    };
  }

  const prevLocks = settings.lockedBeforePause || {};
  const nextTokens = tokens.map((tok) => {
    if (tok.id in prevLocks) {
      return { ...tok, locked: prevLocks[tok.id] };
    }
    return tok;
  });

  return {
    settings: {
      ...settings,
      paused: false,
      pausedBy: undefined,
      pausedAt: undefined,
      lockedBeforePause: undefined,
    },
    tokens: nextTokens,
  };
}

export function canUserAct(settings: RoomSettings, role: 'GM' | 'PLAYER'): boolean {
  if (role === 'GM') return true;
  return !settings.paused;
}
