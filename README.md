# Plutonium OBR — Owlbear Rodeo 2.0 Extension & Pretend Room

Extension ของ **Owlbear Rodeo 2.0** ที่รวมความสามารถหลักของ **Plutonium (FoundryVTT)** (ยกเว้น Rivet Browser) และ **5e.tools** ไว้ในตัว พร้อมรองรับกฎทั้ง **D&D 5e (2014)** และ **D&D 5.5e (2024)**

## ฟีเจอร์ครบทุกส่วน
- **5e.tools Compendium & Import Wizard + Blocklist**: ข้อมูล SRD 2014+2024 พร้อมใช้ทันที, โหลด 5e.tools Mirror URL, นำเข้าไฟล์ Homebrew `.json`, และ World Content Blocklist (ใช้สเปก `content-blocklist.json` เดียวกับ Plutonium 100%)
- **Token Visuals & Smart 3-Tier Artwork**: HP Bar + Temp HP, โล่ AC, ป้าย Conditions, `CON`, วงแหวนเทิร์น, กรอบเป้าเล็งสีแดง (`Target`), AoE Spell Template และสลับมุมมอง Player ได้ 3 โหมด (`Bar Only` / `Missing Health -X` / `Bloodied Label` / `Full`)
- **Combat Automation (Midi-QoL style) + Auto Checks/Saves**:
  - Attack vs AC, Multiattack Auto-Roller, Critical Hit, Resistance/Immunity/Vulnerability, Temp HP Absorption, Concentration Check อัตโนมัติ
  - **ทอย Ability Checks & Saving Throws อัตโนมัติหลังโดน Feature/Spell** (เช่น Dire Wolf Bite -> DC 13 STR Save -> Prone, Giant Spider Bite -> DC 11 CON Save, Fireball AoE -> DEX Saves -> Half/Full) และ Repeat Save/Escape Check/Recharge เมื่อกด `Next Turn`
- **Spells แยกตามคลาสอย่างเคร่งครัด + DM Grant Override** (+ Mass Spell Preparer)
- **Feats ตรวจ Prerequisite อัตโนมัติ + DM Grant Override** (คำนวณ ASI, Tough HP/lvl, Spells ที่แถมให้ทันที)
- **Inventory, Magic Items, Attunement (max 3), Charges/Consumables, Weight/Encumbrance & Equipment Shop**
- **Built-in Animated Virtual Dice + Avrae Command Parser**: รองรับ `!r 4d6kh3`, `adv`/`dis`/`ea`, `ro<`, `rr<`, `mi`/`ma`, exploding `!`, `-b`, `-dc`, `-d`, `-t`, `crit`, `8d6[fire] + 2d6[necrotic]` ในตัวไม่พึ่ง Extension อื่น
- **Charactermancer (7 ขั้นตอน) & Character Vault**: สร้างและบันทึกตัวละครลง IndexedDB ใน Owlbear พร้อมเสกลงแมพใน 1 คลิก และ Import/Export `.json`
- **Polymorpher / Wild Shape**: แปลงร่าง Token บนแมพ + ปุ่ม `Restore Transformation`
- **Foundry VTT-style Pause / Freeze Game**: GM กด `Pause` (หรือ `Space`) เพื่อล็อก Token ผู้เล่นและระงับการทอย/แก้ไขฝั่งผู้เล่นทั้งหมด พร้อมแอนิเมชัน `GAME PAUSED`
- **DM Utilities**: Loot Generator, Rollable Tables, Journals พร้อมแท็กคลิกได้ (`@creature`, `@spell`, `@item`, `@dc`, `@damage`), Metric Converter (`ft/lb ↔ m/kg`), Streamer Mode, Deduplicator
- **Pretend Room ในตัว**: เปิดเว็บ `/` ก็จะเข้าห้องจำลอง Owlbear Rodeo 2.0 เพื่อทดสอบทุกฟีเจอร์และสลับมุมมอง `GM / Player` ได้ทันที!

## คำสั่งใช้งาน
```bash
npm install
npm run dev        # เปิด Pretend Room ที่ http://localhost:5173
npm run typecheck  # ตรวจสอบ TypeScript
npm run test       # รันชุดทดสอบอัตโนมัติ (Vitest)
npm run build      # Build สำหรับติดตั้งจริงใน Owlbear Rodeo (dist/manifest.json)
```

## การติดตั้งใน Owlbear Rodeo 2.0
1. Push โค้ดขึ้น GitHub Repository (เปิด **Settings → Pages → GitHub Actions**) — Workflow `.github/workflows/deploy.yml` จะ Build และ Deploy ให้อัตโนมัติ
2. นำ URL `https://<username>.github.io/<repo>/manifest.json` ไปเพิ่มใน Owlbear Rodeo → **Extensions → Add Extension**

> หมายเหตุ: Extension นี้ทำงานแบบ Pure Frontend 100% — เก็บแคชฐานข้อมูลและ Character Vault ใน `IndexedDB` และบีบอัด Actor Snapshot ด้วย LZ-String ให้ปลอดภัยต่ำกว่าลิมิต 16KB ต่อ Item ของ Owlbear Rodeo
