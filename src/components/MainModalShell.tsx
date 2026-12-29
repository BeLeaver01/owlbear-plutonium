import React, { Suspense } from 'react';
import { X, Library, BookOpen, UserPlus, Users, ShieldAlert, Wrench, Loader2 } from 'lucide-react';
import { useAppStore, type ModalTab } from '../store/useAppStore';
import { closePlutoniumModal } from '../obr/windowManager';

const BookShelfView = React.lazy(() =>
  import('../features/bookshelf/BookShelfView').then((m) => ({ default: m.BookShelfView }))
);
const CompendiumView = React.lazy(() =>
  import('../features/compendium/CompendiumModal').then((m) => ({ default: m.CompendiumView }))
);
const BlocklistAndMirrorView = React.lazy(() =>
  import('../features/compendium/CompendiumModal').then((m) => ({ default: m.BlocklistAndMirrorView }))
);
const CharactermancerModal = React.lazy(() =>
  import('../features/charactermancer/CharactermancerModal').then((m) => ({ default: m.CharactermancerModal }))
);
const CharacterVaultView = React.lazy(() =>
  import('../features/vault/CharacterVaultView').then((m) => ({ default: m.CharacterVaultView }))
);
const DmToolsView = React.lazy(() =>
  import('../features/dm-tools/DmToolsView').then((m) => ({ default: m.DmToolsView }))
);

const TABS: { id: ModalTab; label: string; icon: React.ComponentType<{ className?: string }>; gmOnly?: boolean }[] = [
  { id: 'bookshelf', label: 'Book Shelf', icon: Library },
  { id: 'compendium', label: '5e.tools Compendium', icon: BookOpen },
  { id: 'charactermancer', label: 'Charactermancer', icon: UserPlus },
  { id: 'vault', label: 'Character Vault', icon: Users },
  { id: 'blocklist', label: 'Blocklist & Mirror', icon: ShieldAlert, gmOnly: true },
  { id: 'dm_tools', label: 'DM Tools', icon: Wrench, gmOnly: true },
];

export const MainModalShell: React.FC<{ fullPage?: boolean }> = ({ fullPage = false }) => {
  const activeTab = useAppStore((s) => s.activeModalTab);
  const setActiveModalTab = useAppStore((s) => s.setActiveModalTab);
  const streamerMode = useAppStore((s) => s.settings.streamerMode);

  const isGm = useAppStore((s) => (s.liveObrMode ? s.obrRole : s.perspective) === 'GM');

  const tabs = TABS.filter((t) => isGm || !t.gmOnly);
  const wanted = fullPage ? activeTab || 'compendium' : activeTab;
  if (!wanted) return null;
  const tab = tabs.some((t) => t.id === wanted) ? wanted : 'compendium';

  const handleClose = () => closePlutoniumModal(setActiveModalTab);

  const content = (
    <div className={`flex flex-col bg-slate-900 border border-slate-700 shadow-2xl overflow-hidden ${fullPage ? 'h-screen w-screen' : 'h-[86vh] w-[96vw] max-w-5xl rounded-2xl'}`}>
      {/* Header */}
      <div className="flex items-center justify-between gap-2 border-b border-slate-800 bg-slate-950 px-4 py-2.5">
        <div className="flex items-center gap-1.5 overflow-x-auto whitespace-nowrap">
          {tabs.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              onClick={() => setActiveModalTab(id)}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold transition cursor-pointer ${
                tab === id
                  ? 'bg-sky-600 text-white'
                  : 'text-slate-400 hover:bg-slate-800 hover:text-white'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {id === 'compendium' && streamerMode ? 'SRD Compendium' : label}
            </button>
          ))}
        </div>
        <button
          onClick={handleClose}
          className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white cursor-pointer"
          aria-label="Close window"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Body */}
      <div className="flex-1 min-h-0 p-4">
        <Suspense
          fallback={
            <div className="flex h-full items-center justify-center gap-2 text-xs text-slate-400">
              <Loader2 className="h-4 w-4 animate-spin text-sky-400" />
              Loading module...
            </div>
          }
        >
          {tab === 'bookshelf' && <BookShelfView />}
          {tab === 'compendium' && <CompendiumView onSpawned={handleClose} />}
          {tab === 'charactermancer' && <CharactermancerModal onDone={handleClose} />}
          {tab === 'vault' && <CharacterVaultView onSpawned={handleClose} />}
          {tab === 'blocklist' && <BlocklistAndMirrorView />}
          {tab === 'dm_tools' && <DmToolsView />}
        </Suspense>
      </div>
    </div>
  );

  if (fullPage) return content;

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/75 p-3 backdrop-blur-sm">
      {content}
    </div>
  );
};
