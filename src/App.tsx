import React, { useEffect, useState } from 'react';
import { ActionPopover } from './features/combat/ActionPopover';
import { ActorSheet } from './features/sheet/ActorSheet';
import { MainModalShell } from './components/MainModalShell';
import { VirtualDiceOverlay } from './features/dice/VirtualDiceOverlay';
import { PretendRoomApp } from './pretend-room/PretendRoomApp';
import { useAppStore } from './store/useAppStore';
import { initLiveObrContextMenus, isInsideOwlbearRodeo } from './obr/liveAdapter';
import OBR from '@owlbear-rodeo/sdk';

const BASE = import.meta.env.BASE_URL.endsWith('/')
  ? import.meta.env.BASE_URL
  : `${import.meta.env.BASE_URL}/`;

function BackgroundController() {
  const bootstrap = useAppStore((s) => s.bootstrap);
  const toggleTokenTarget = useAppStore((s) => s.toggleTokenTarget);
  const setActiveSheetTokenId = useAppStore((s) => s.setActiveSheetTokenId);
  const setPolymorphTokenId = useAppStore((s) => s.setPolymorphTokenId);

  useEffect(() => {
    bootstrap();
    if (!OBR.isAvailable) return;
    OBR.onReady(() => {
      initLiveObrContextMenus({
        onOpenSheet: (id) => {
          setActiveSheetTokenId(id);
          OBR.popover.open({ id: 'com.plutonium.obr/sheet', url: `${BASE}#/sheet?tokenId=${id}`, width: 540, height: 680 });
        },
        onToggleTarget: (id) => toggleTokenTarget(id),
        onOpenCompendium: () => {
          OBR.modal.open({ id: 'com.plutonium.obr/modal', url: `${BASE}#/modal`, fullScreen: true });
        },
        onOpenPolymorph: (id) => {
          setPolymorphTokenId(id);
          OBR.popover.open({ id: 'com.plutonium.obr/sheet', url: `${BASE}#/sheet?tokenId=${id}`, width: 540, height: 680 });
        },
      });
    });
  }, [bootstrap, setActiveSheetTokenId, setPolymorphTokenId, toggleTokenTarget]);

  return null;
}

export const App: React.FC = () => {
  const [hash, setHash] = useState(() => window.location.hash || '');
  const bootstrap = useAppStore((s) => s.bootstrap);
  const setActiveSheetTokenId = useAppStore((s) => s.setActiveSheetTokenId);
  const tokens = useAppStore((s) => s.tokens);

  useEffect(() => {
    const onHash = () => setHash(window.location.hash || '');
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  useEffect(() => {
    bootstrap();
    if (hash.startsWith('#/sheet')) {
      const params = new URLSearchParams(hash.split('?')[1] || '');
      const tid = params.get('tokenId') || tokens[0]?.id || 'tok-aldric';
      setActiveSheetTokenId(tid);
    }
  }, [bootstrap, hash, setActiveSheetTokenId, tokens]);

  if (hash.startsWith('#/background')) {
    return <BackgroundController />;
  }

  if (hash.startsWith('#/popover')) {
    return (
      <div className="h-screen w-screen bg-slate-950 p-1">
        <ActionPopover />
        <ActorSheet />
        <MainModalShell />
        <VirtualDiceOverlay />
      </div>
    );
  }

  if (hash.startsWith('#/modal')) {
    return (
      <>
        <MainModalShell fullPage />
        <VirtualDiceOverlay />
      </>
    );
  }

  if (hash.startsWith('#/sheet')) {
    return (
      <div className="h-screen w-screen bg-slate-950">
        <ActorSheet />
        <VirtualDiceOverlay />
      </div>
    );
  }

  // Default route (or inside browser directly): launch Pretend Room!
  if (!isInsideOwlbearRodeo() || hash.startsWith('#/pretend-room')) {
    return <PretendRoomApp />;
  }

  return <PretendRoomApp />;
};

export default App;
