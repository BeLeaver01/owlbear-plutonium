# Plutonium OBR — Owlbear Rodeo 2.0 Extension & Pretend Room

An **Owlbear Rodeo 2.0** extension that brings together the main features of **Plutonium (FoundryVTT)** (except Rivet Browser) and **5e.tools**, with support for both the **D&D 5e (2014)** and **D&D 5.5e (2024)** rules.

## Features
- **5e.tools Compendium & Import Wizard + Blocklist**: 2014+2024 SRD data ready to use, loading from a 5e.tools mirror URL, Homebrew `.json` file import, and a World Content Blocklist (uses the same `content-blocklist.json` format as Plutonium)
- **Token Visuals & Smart 3-Tier Artwork**: HP Bar + Temp HP, AC shield, Conditions labels, `CON`, turn ring, red targeting frame (`Target`), AoE Spell Templates, and switchable Player views (`Bar Only` / `Missing Health -X` / `Bloodied Label` / `Full`)
- **Combat Automation (Midi-QoL style) + Auto Checks/Saves**:
  - Automatic Attack vs AC, Multiattack Auto-Roller, Critical Hit, Resistance/Immunity/Vulnerability, Temp HP Absorption and Concentration Checks
  - **Automatic Ability Checks & Saving Throws after being hit by a Feature/Spell** (such as Dire Wolf Bite -> DC 13 STR Save -> Prone, Giant Spider Bite -> DC 11 CON Save, Fireball AoE -> DEX Saves -> Half/Full), and Repeat Save/Escape Check/Recharge when you press `Next Turn`
- **Spells strictly separated by class + DM Grant Override** (+ Mass Spell Preparer)
- **Automatic Feat Prerequisite checks + DM Grant Override** (applies ASI, Tough HP/lvl and bonus Spells immediately)
- **Inventory, Magic Items, Attunement (max 3), Charges/Consumables, Weight/Encumbrance & Equipment Shop**
- **Built-in Animated Virtual Dice + Avrae Command Parser**: supports `!r 4d6kh3`, `adv`/`dis`/`ea`, `ro<`, `rr<`, `mi`/`ma`, exploding `!`, `-b`, `-dc`, `-d`, `-t`, `crit` and `8d6[fire] + 2d6[necrotic]` without any other extension
- **Charactermancer (7 steps) & Character Vault**: create characters and save them to IndexedDB inside Owlbear, place them on the map in 1 click, and Import/Export `.json`
- **Polymorpher / Wild Shape**: transform a Token on the map + a `Restore Transformation` button
- **Foundry VTT-style Pause / Freeze Game**: the GM presses `Pause` (or `Space` in the Pretend Room) to lock player Tokens and stop all player rolls/edits, with a `GAME PAUSED` animation
- **DM Utilities**: Loot Generator, Rollable Tables, Journals with clickable tags (`@creature`, `@spell`, `@item`, `@dc`, `@damage`), Metric Converter (`ft/lb ↔ m/kg`), Streamer Mode, Deduplicator
- **Built-in Pretend Room**: open the site at `/` for a simulated Owlbear Rodeo 2.0 room where you can test features and switch between `GM / Player` views

## Commands
```bash
npm install
npm run dev        # Open the Pretend Room at http://localhost:5173
npm run typecheck  # Check TypeScript
npm run test       # Run the automated tests (Vitest)
npm run build      # Build for real use in Owlbear Rodeo (dist/manifest.json)
```

## Installing in Owlbear Rodeo 2.0
1. Push the code to a GitHub repository (enable **Settings → Pages → GitHub Actions**) — the `.github/workflows/deploy.yml` workflow builds and deploys it automatically
2. Add the URL `https://<username>.github.io/<repo>/manifest.json` in Owlbear Rodeo → **Extensions → Add Extension**

> Note: This extension is 100% frontend only — it keeps the database cache and Character Vault in `IndexedDB`, and compresses each Actor Snapshot with LZ-String to stay safely under Owlbear Rodeo's 16KB limit per item

## Rules content credit

Class and subclass features include material from the System Reference Document 5.1 ("SRD 5.1") and the System Reference Document 5.2.1 ("SRD 5.2.1") by Wizards of the Coast LLC, available at https://www.dndbeyond.com/srd. Both are licensed under the Creative Commons Attribution 4.0 International License, available at https://creativecommons.org/licenses/by/4.0/legalcode. The features were rewritten as short descriptions and as data for the feature engine.
