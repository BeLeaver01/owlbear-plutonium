import OBR from '@owlbear-rodeo/sdk';
import type { ModalTab } from '../store/useAppStore';

const BASE = import.meta.env.BASE_URL.endsWith('/')
  ? import.meta.env.BASE_URL
  : `${import.meta.env.BASE_URL}/`;

export const MODAL_WINDOW_ID = 'com.plutonium.obr/modal';
export const SHEET_WINDOW_ID = 'com.plutonium.obr/sheet';

/**
 * Opens the full-screen 5e.tools / Charactermancer / Vault / Blocklist / DM Tools window.
 * - Inside live Owlbear Rodeo: opens a detached full-screen OBR.modal iframe.
 * - Inside Pretend Room: invokes the fallback store setter.
 */
export async function openPlutoniumModal(
  tab: ModalTab,
  fallbackSet: (tab: ModalTab | null) => void,
  options?: { bindTokenId?: string }
): Promise<void> {
  if (OBR.isAvailable) {
    const bindQuery = options?.bindTokenId
      ? `&bindTokenId=${encodeURIComponent(options.bindTokenId)}`
      : '';
    await OBR.modal.open({
      id: MODAL_WINDOW_ID,
      url: `${BASE}#/modal?tab=${encodeURIComponent(tab)}${bindQuery}`,
      fullScreen: true,
    });
    return;
  }
  fallbackSet(tab);
}

export async function closePlutoniumModal(
  fallbackSet: (tab: ModalTab | null) => void
): Promise<void> {
  if (OBR.isAvailable) {
    await OBR.modal.close(MODAL_WINDOW_ID);
    return;
  }
  fallbackSet(null);
}

/**
 * Opens the floating Actor Sheet window.
 * - Inside live Owlbear Rodeo: opens a detached 540×640 OBR.popover iframe.
 * - Inside Pretend Room: invokes the fallback store setter.
 */
export async function openPlutoniumSheet(
  tokenId: string,
  fallbackSet: (id: string | null) => void,
  options?: { polymorph?: boolean }
): Promise<void> {
  if (OBR.isAvailable) {
    await OBR.popover.open({
      id: SHEET_WINDOW_ID,
      url: `${BASE}#/sheet?tokenId=${encodeURIComponent(tokenId)}${options?.polymorph ? '&polymorph=1' : ''}`,
      width: 540,
      height: 640,
    });
    return;
  }
  fallbackSet(tokenId);
}

export async function closePlutoniumSheet(
  fallbackSet: (id: string | null) => void
): Promise<void> {
  if (OBR.isAvailable) {
    await OBR.popover.close(SHEET_WINDOW_ID);
    return;
  }
  fallbackSet(null);
}
