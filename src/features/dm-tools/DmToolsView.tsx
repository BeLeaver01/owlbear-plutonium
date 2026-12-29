import React, { useRef, useState } from 'react';
import {
  Dices,
  Coins,
  BookOpen,
  Eye,
  EyeOff,
  Trash2,
  Ruler,
  Plus,
  Swords,
  Download,
  Upload,
  Volume2,
  Settings,
  ShieldCheck,
  Crosshair,
} from 'lucide-react';
import { useCompendiumCategory } from '../../data/compendiumHooks';
import {
  deduplicateEntities,
  exportCampaignBackup,
  importCampaignBackup,
} from '../../data/db';
import { useAppStore } from '../../store/useAppStore';
import { RichTagText } from '../../components/RichTagText';
import { EncounterBuilderView } from './EncounterBuilderView';
import { findTableRow } from '../../rules/tableRules';
import { plain5eText } from '../../data/tagParser';
import { playAlertChime, playTurnChime } from '../../rules/turnChime';
import type { CampaignBackupFile, Table5e } from '../../types/dnd';

type DmSubTab = 'encounters' | 'loot_journals' | 'backup_settings';

export const DmToolsView: React.FC = () => {
  const settings = useAppStore((s) => s.settings);
  const updateSettings = useAppStore((s) => s.updateSettings);
  const journals = useAppStore((s) => s.journals);
  const saveJournalEntry = useAppStore((s) => s.saveJournalEntry);
  const refreshPersistedData = useAppStore((s) => s.refreshPersistedData);
  const rollAvrae = useAppStore((s) => s.rollAvrae);
  const { items: tables } = useCompendiumCategory<Table5e>('table');

  const [subTab, setSubTab] = useState<DmSubTab>('encounters');
  const [lootResult, setLootResult] = useState<string | null>(null);
  const [dedupResult, setDedupResult] = useState<string | null>(null);
  const [backupStatus, setBackupStatus] = useState<string | null>(null);
  const [newTitle, setNewTitle] = useState('');
  const [newBody, setNewBody] = useState('Found a {@creature Mimic} guarding a {@item Bag of Holding} — beware the {@dc 15} DEX Save!');
  const fileRef = useRef<HTMLInputElement>(null);

  const rollTable = (tableId: string) => {
    const tbl = tables.find((t) => t.id === tableId);
    if (!tbl) return;
    const r = rollAvrae(`!r ${tbl.dice}`);
    const val = r?.total ?? 1;
    const row = findTableRow(tbl, val);
    setLootResult(`[${tbl.name}] rolled ${val} → ${row ? plain5eText(row.result) : 'no entry for this number'}`);
  };

  const handleExportBackup = async () => {
    const data = await exportCampaignBackup(settings);
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `plutonium-obr-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setBackupStatus(
      `Export complete: Vault ${data.vault.length} • Encounters ${data.encounters.length} • Journals ${data.journals.length}`
    );
  };

  const handleImportBackup = async (file: File) => {
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as CampaignBackupFile;
      const res = await importCampaignBackup(parsed);
      if (res.settings) updateSettings(res.settings);
      await refreshPersistedData();
      setBackupStatus(
        `Restore complete: Vault ${res.vaultCount} • Encounters ${res.encounterCount} • Journals ${res.journalCount}`
      );
    } catch (err) {
      setBackupStatus(`Import failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  return (
    <div className="flex flex-col h-full text-xs">
      <div className="flex gap-1.5 mb-3 border-b border-slate-800 pb-2 shrink-0">
        <button
          onClick={() => setSubTab('encounters')}
          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-bold cursor-pointer ${
            subTab === 'encounters'
              ? 'bg-amber-500 text-slate-950'
              : 'bg-slate-800/70 text-slate-300 hover:bg-slate-700'
          }`}
        >
          <Swords className="h-3.5 w-3.5" /> Encounter Builder
        </button>
        <button
          onClick={() => setSubTab('loot_journals')}
          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-bold cursor-pointer ${
            subTab === 'loot_journals'
              ? 'bg-indigo-600 text-white'
              : 'bg-slate-800/70 text-slate-300 hover:bg-slate-700'
          }`}
        >
          <Coins className="h-3.5 w-3.5" /> Loot &amp; Journals
        </button>
        <button
          onClick={() => setSubTab('backup_settings')}
          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-bold cursor-pointer ${
            subTab === 'backup_settings'
              ? 'bg-sky-600 text-white'
              : 'bg-slate-800/70 text-slate-300 hover:bg-slate-700'
          }`}
        >
          <Settings className="h-3.5 w-3.5" /> Backup &amp; Settings
        </button>
      </div>

      <div className="flex-1 overflow-y-auto pr-1 space-y-4">
        {subTab === 'encounters' && <EncounterBuilderView />}

        {subTab === 'loot_journals' && (
          <>
            {/* Loot Generator & Rollable Tables */}
            <div className="rounded-xl border border-slate-800 bg-slate-950 p-3.5 space-y-2.5">
              <div className="flex items-center gap-1.5 font-bold text-sm text-amber-300">
                <Coins className="h-4 w-4" /> Loot Generator &amp; Rollable Tables ({tables.length})
              </div>
              <div className="flex flex-wrap gap-1.5">
                {tables.slice(0, 40).map((t) => (
                  <button
                    key={t.id}
                    onClick={() => rollTable(t.id)}
                    className="inline-flex items-center gap-1 rounded-lg bg-slate-800 px-2.5 py-1.5 font-semibold hover:bg-slate-700 cursor-pointer"
                  >
                    <Dices className="h-3.5 w-3.5 text-amber-300" /> {t.name}
                  </button>
                ))}
              </div>
              {lootResult && (
                <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-2.5 text-amber-100">
                  <RichTagText text={lootResult} />
                </div>
              )}
            </div>

            {/* Journals with Clickable 5e.tools Tags */}
            <div className="rounded-xl border border-slate-800 bg-slate-950 p-3.5 space-y-3">
              <div className="flex items-center gap-1.5 font-bold text-sm text-indigo-300">
                <BookOpen className="h-4 w-4" /> Journal / Handouts (supports @creature, @spell, @item, @dc, @damage tags)
              </div>
              <div className="space-y-1.5">
                <input
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  placeholder="New journal / handout title..."
                  className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5"
                />
                <textarea
                  value={newBody}
                  onChange={(e) => setNewBody(e.target.value)}
                  rows={2}
                  className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5"
                />
                <button
                  onClick={async () => {
                    if (!newTitle.trim()) return;
                    await saveJournalEntry({
                      id: `jrn-${Date.now()}`,
                      title: newTitle.trim(),
                      category: 'handout',
                      content: newBody,
                      sharedWithPlayers: true,
                      updatedAt: Date.now(),
                    });
                    setNewTitle('');
                  }}
                  className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-3 py-1.5 font-bold text-white cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5" /> Save Journal
                </button>
              </div>

              <div className="space-y-2">
                {journals.map((j) => (
                  <div key={j.id} className="rounded-lg border border-slate-800 bg-slate-900/70 p-2.5 space-y-1">
                    <div className="font-bold text-white">{j.title}</div>
                    <div className="text-[11px] text-slate-300 whitespace-pre-line leading-relaxed">
                      <RichTagText text={j.content} />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </>
        )}

        {subTab === 'backup_settings' && (
          <div className="space-y-4">
            {/* Quick Toggles */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <label className="flex items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-950 p-3 cursor-pointer">
                <div>
                  <div className="flex items-center gap-2 font-bold">
                    <Swords className="h-4 w-4 text-rose-400" /> Apply damage automatically
                  </div>
                  <div className="text-[10px] text-slate-400">On: damage and failed saves apply at once, with Undo in the log. Off: the GM confirms each one.</div>
                </div>
                <input
                  type="checkbox"
                  checked={settings.damageMode !== 'confirm'}
                  onChange={(e) => updateSettings({ damageMode: e.target.checked ? 'auto' : 'confirm' })}
                />
              </label>
              <label className="flex items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-950 p-3 cursor-pointer">
                <div>
                  <div className="flex items-center gap-2 font-bold">
                    <ShieldCheck className="h-4 w-4 text-emerald-400" /> Players must stay within the limits
                  </div>
                  <div className="text-[10px] text-slate-400">On: range, spell slots, actions and multiclass rules stop players until the GM allows it. Off: they only get a warning.</div>
                </div>
                <input
                  type="checkbox"
                  checked={settings.enforceLimits !== false}
                  onChange={(e) => updateSettings({ enforceLimits: e.target.checked })}
                />
              </label>
              <label className="flex items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-950 p-3 cursor-pointer">
                <div>
                  <div className="flex items-center gap-2 font-bold">
                    <Crosshair className="h-4 w-4 text-sky-400" /> Target by clicking tokens
                  </div>
                  <div className="text-[10px] text-slate-400">Selecting an opposing token on the map also marks it as the target.</div>
                </div>
                <input
                  type="checkbox"
                  checked={settings.autoTargetOnSelect}
                  onChange={(e) => updateSettings({ autoTargetOnSelect: e.target.checked })}
                />
              </label>
              <label className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950 p-3 cursor-pointer">
                <div className="flex items-center gap-2 font-bold">
                  <Ruler className="h-4 w-4 text-sky-400" /> Metric Converter (m/kg)
                </div>
                <input
                  type="checkbox"
                  checked={settings.metricMode}
                  onChange={(e) => updateSettings({ metricMode: e.target.checked })}
                />
              </label>
              <label className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950 p-3 cursor-pointer">
                <div className="flex items-center gap-2 font-bold">
                  {settings.streamerMode ? (
                    <EyeOff className="h-4 w-4 text-amber-400" />
                  ) : (
                    <Eye className="h-4 w-4 text-slate-400" />
                  )}{' '}
                  Streamer Mode
                </div>
                <input
                  type="checkbox"
                  checked={settings.streamerMode}
                  onChange={(e) => updateSettings({ streamerMode: e.target.checked })}
                />
              </label>
              <label className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950 p-3 cursor-pointer">
                <div className="flex items-center gap-2 font-bold">
                  <Volume2 className="h-4 w-4 text-emerald-400" /> Turn Chime Sound (WebAudio)
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.preventDefault();
                      playTurnChime();
                    }}
                    className="px-2 py-0.5 rounded bg-slate-800 text-[10px] hover:bg-slate-700"
                  >
                    Test sound
                  </button>
                  <input
                    type="checkbox"
                    checked={Boolean(settings.turnChimeEnabled)}
                    onChange={(e) => updateSettings({ turnChimeEnabled: e.target.checked })}
                  />
                </div>
              </label>
              <label className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950 p-3 cursor-pointer">
                <div className="flex items-center gap-2 font-bold">
                  <Dices className="h-4 w-4 text-amber-400" /> Auto-Roll NPC/Monster Saves
                </div>
                <input
                  type="checkbox"
                  checked={settings.autoRollNpcSaves !== false}
                  onChange={(e) => updateSettings({ autoRollNpcSaves: e.target.checked })}
                />
              </label>
              <label className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950 p-3 cursor-pointer">
                <div className="flex items-center gap-2 font-bold">
                  <Volume2 className="h-4 w-4 text-purple-400" /> Reaction &amp; Prompt Alert Sound
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.preventDefault();
                      playAlertChime('reaction');
                    }}
                    className="px-2 py-0.5 rounded bg-slate-800 text-[10px] hover:bg-slate-700"
                  >
                    Test sound
                  </button>
                  <input
                    type="checkbox"
                    checked={settings.alertChimeEnabled !== false}
                    onChange={(e) => updateSettings({ alertChimeEnabled: e.target.checked })}
                  />
                </div>
              </label>
              <button
                onClick={async () => {
                  const removed = await deduplicateEntities();
                  setDedupResult(`Duplicates removed (${removed} entries)`);
                }}
                className="flex items-center justify-center gap-2 rounded-xl border border-slate-800 bg-slate-950 p-3 font-bold hover:bg-slate-800 cursor-pointer"
              >
                <Trash2 className="h-4 w-4 text-rose-400" /> Collection Deduplicator
              </button>
            </div>

            {dedupResult && (
              <div className="rounded-lg bg-emerald-500/15 px-3 py-1.5 text-emerald-200 font-semibold">
                {dedupResult}
              </div>
            )}

            {/* Campaign Backup / Restore */}
            <div className="rounded-xl border border-sky-500/40 bg-slate-950 p-4 space-y-3">
              <div>
                <div className="text-sm font-bold text-sky-300">
                  Full Campaign Backup &amp; Restore (JSON)
                </div>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  Back up and restore all data: Character Vault + Saved Encounters + Journals + Room Settings (installed books not included)
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  onClick={handleExportBackup}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 text-white font-bold cursor-pointer"
                >
                  <Download className="h-4 w-4" /> Export Backup JSON
                </button>
                <button
                  onClick={() => fileRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-600 text-slate-100 font-bold cursor-pointer"
                >
                  <Upload className="h-4 w-4" /> Restore Backup JSON
                </button>
                <input
                  ref={fileRef}
                  type="file"
                  accept="application/json,.json"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) handleImportBackup(f);
                    e.target.value = '';
                  }}
                />
              </div>
              {backupStatus && (
                <div className="rounded-lg bg-emerald-500/15 border border-emerald-500/30 px-3 py-2 text-emerald-200 font-semibold">
                  {backupStatus}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
