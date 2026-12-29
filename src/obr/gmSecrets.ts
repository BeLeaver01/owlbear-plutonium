import OBR from '@owlbear-rodeo/sdk';
import type { CombatLogEntry, PendingCheckPrompt } from '../types/dnd';
import { isSecretPrompt, type LiveSessionState } from './liveSync';

const storageKey = () => `plutonium-gm-secrets:${OBR.room.id}`;

/** Keeps open hidden rolls and hidden log entries in the GM's own browser, separately for each room. */
export function saveGmSecrets(prompts: PendingCheckPrompt[], logs: CombatLogEntry[]): void {
  try {
    const secrets: Partial<LiveSessionState> = {
      prompts: prompts.filter((p) => !p.resolved && !p.redacted && isSecretPrompt(p)),
      logs: logs.filter((l) => l.isHidden).slice(0, 30),
    };
    localStorage.setItem(storageKey(), JSON.stringify(secrets));
  } catch {
    // The room still works without this copy
  }
}

export function loadGmSecrets(): Partial<LiveSessionState> {
  try {
    return JSON.parse(localStorage.getItem(storageKey()) || '{}');
  } catch {
    return {};
  }
}
