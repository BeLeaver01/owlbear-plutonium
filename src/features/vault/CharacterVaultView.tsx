import React, { useState } from 'react';
import { Download, Upload, Trash2, Plus, UserPlus, Link2, Image as ImageIcon } from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';
import type { CharacterVaultEntry } from '../../types/dnd';

export const CharacterVaultView: React.FC<{ onSpawned?: () => void }> = ({ onSpawned }) => {
  const vaultEntries = useAppStore((s) => s.vaultEntries);
  const spawnVaultCharacter = useAppStore((s) => s.spawnVaultCharacter);
  const bindVaultCharacterToToken = useAppStore((s) => s.bindVaultCharacterToToken);
  const deleteVaultEntry = useAppStore((s) => s.deleteVaultEntry);
  const saveActorToVault = useAppStore((s) => s.saveActorToVault);
  const setActiveModalTab = useAppStore((s) => s.setActiveModalTab);
  const pendingBindTokenId = useAppStore((s) => s.pendingBindTokenId);
  const setPendingBindTokenId = useAppStore((s) => s.setPendingBindTokenId);
  const tokens = useAppStore((s) => s.tokens);
  const [msg, setMsg] = useState<string | null>(null);
  const [editingUrlId, setEditingUrlId] = useState<string | null>(null);
  const [urlDraft, setUrlDraft] = useState('');

  const bindToken = pendingBindTokenId ? tokens.find((t) => t.id === pendingBindTokenId) : undefined;

  const exportEntry = (entry: CharacterVaultEntry) => {
    const blob = new Blob([JSON.stringify(entry, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${entry.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const importJson = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      const sheet = parsed.sheet || parsed;
      if (!sheet?.name || !sheet?.abilities) throw new Error('ไฟล์ตัวละครไม่ถูกต้อง');
      await saveActorToVault({ ...sheet, id: `pc-imp-${Date.now()}` });
      setMsg(`✅ นำเข้าตัวละคร ${sheet.name} สำเร็จ!`);
    } catch (err) {
      setMsg(`❌ ${err instanceof Error ? err.message : 'นำเข้าไม่สำเร็จ'}`);
    }
  };

  return (
    <div className="flex flex-col h-full gap-3 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-2">
        <div>
          <h3 className="font-bold text-sm text-white">คลังตัวละครใน Owlbear (Character Vault)</h3>
          <p className="text-[11px] text-slate-400">บันทึกใน IndexedDB ข้าม Session พร้อมเสกลงแมพหรือ Bind เข้า Token เดิมได้ใน 1 คลิก</p>
        </div>
        <div className="flex gap-1.5">
          <button
            onClick={() => setActiveModalTab('charactermancer')}
            className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 font-bold text-white cursor-pointer"
          >
            <UserPlus className="h-3.5 w-3.5" /> สร้างตัวละครใหม่
          </button>
          <label className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 font-semibold cursor-pointer">
            <Upload className="h-3.5 w-3.5" /> Import JSON
            <input type="file" accept=".json" onChange={importJson} className="hidden" />
          </label>
        </div>
      </div>

      {pendingBindTokenId && (
        <div className="flex items-center justify-between gap-2 rounded-lg border border-cyan-500/50 bg-cyan-950/50 px-3 py-2 text-cyan-200">
          <div className="flex items-center gap-1.5 font-semibold">
            <Link2 className="h-3.5 w-3.5 text-cyan-400" />
            โหมด Bind-to-Token: กำลังผูกเข้ากับ Token <strong>{bindToken?.name || pendingBindTokenId}</strong> (คงรูป Token เดิมไว้)
          </div>
          <button onClick={() => setPendingBindTokenId(null)} className="text-[10px] text-slate-300 hover:text-white underline cursor-pointer">
            ยกเลิก
          </button>
        </div>
      )}

      {msg && <div className="rounded-lg bg-emerald-500/15 border border-emerald-500/40 px-3 py-1.5 text-emerald-200 font-semibold">{msg}</div>}

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 overflow-y-auto">
        {vaultEntries.map((entry) => (
          <div key={entry.id} className="rounded-xl border border-slate-800 bg-slate-950 p-3 flex flex-col justify-between gap-2.5">
            <div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-black text-white truncate">{entry.name}</span>
                <span className="rounded bg-sky-500/20 px-1.5 py-0.5 text-[10px] font-mono text-sky-300 shrink-0">Lv {entry.level}</span>
              </div>
              <div className="text-[11px] text-slate-400 mt-0.5">{entry.subtitle}</div>
              <div className="mt-2 flex gap-2 text-[10px] font-mono">
                <span className="rounded bg-slate-900 px-1.5 py-0.5 text-emerald-300">HP {entry.sheet.hp}/{entry.sheet.maxHp}</span>
                <span className="rounded bg-slate-900 px-1.5 py-0.5 text-sky-300">AC {entry.sheet.ac}</span>
                <span className="rounded bg-slate-900 px-1.5 py-0.5 text-amber-300">{entry.sheet.currency.gp} gp</span>
              </div>
              {editingUrlId === entry.id ? (
                <div className="mt-2 flex gap-1">
                  <input
                    value={urlDraft}
                    onChange={(e) => setUrlDraft(e.target.value)}
                    placeholder="https://...png/webp"
                    className="flex-1 min-w-0 rounded bg-slate-900 border border-slate-700 px-2 py-1 text-[10px]"
                  />
                  <button
                    onClick={async () => {
                      await saveActorToVault({ ...entry.sheet, tokenUrl: urlDraft.trim() || undefined });
                      setEditingUrlId(null);
                      setMsg(`อัปเดตรูป Token URL ของ ${entry.name} แล้ว`);
                    }}
                    className="rounded bg-sky-600 px-2 py-1 text-[10px] font-bold text-white cursor-pointer"
                  >
                    บันทึก
                  </button>
                </div>
              ) : (
                <button
                  onClick={() => {
                    setEditingUrlId(entry.id);
                    setUrlDraft(entry.sheet.tokenUrl || '');
                  }}
                  className="mt-1.5 inline-flex items-center gap-1 text-[10px] text-slate-400 hover:text-cyan-300 cursor-pointer"
                >
                  <ImageIcon className="h-3 w-3" /> {entry.sheet.tokenUrl ? 'แก้ Token URL' : 'ตั้งค่า Token URL'}
                </button>
              )}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {pendingBindTokenId && (
                <button
                  onClick={() => {
                    bindVaultCharacterToToken(pendingBindTokenId, entry);
                    setMsg(`ผูก ${entry.name} เข้ากับ Token เรียบร้อย!`);
                    onSpawned?.();
                  }}
                  className="w-full inline-flex items-center justify-center gap-1 rounded-lg bg-cyan-600 py-1.5 font-bold text-white hover:bg-cyan-500 cursor-pointer"
                >
                  <Link2 className="h-3.5 w-3.5" /> Bind เข้ากับ Token ที่เลือก
                </button>
              )}
              <button
                onClick={async () => {
                  const res = await spawnVaultCharacter(entry);
                  if (res.ok) {
                    setMsg(`เสก ${entry.name} ลงแมพแล้ว!`);
                    onSpawned?.();
                  } else {
                    setMsg(`⚠️ ${res.error || 'เสกตัวละครไม่สำเร็จ'}`);
                  }
                }}
                className="flex-1 inline-flex items-center justify-center gap-1 rounded-lg bg-sky-600 py-1.5 font-bold text-white hover:bg-sky-500 cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" /> เสกลงแมพ
              </button>
              <button onClick={() => exportEntry(entry)} className="rounded-lg bg-slate-800 px-2 py-1.5 text-slate-300 hover:text-white cursor-pointer" title="Export JSON">
                <Download className="h-3.5 w-3.5" />
              </button>
              <button onClick={() => deleteVaultEntry(entry.id)} className="rounded-lg bg-slate-800 px-2 py-1.5 text-rose-400 hover:bg-rose-500/20 cursor-pointer" title="ลบ">
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};
