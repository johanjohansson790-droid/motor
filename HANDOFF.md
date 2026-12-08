# HANDOFF.md — Överlämningsdokument för fortsatt utveckling (Fas 5+)

Detta dokument är utformat så att en ny utvecklare eller AI-agent omedelbart kan ta över **Engine Works** utan att behöva läsa igenom hela historiken.

---

## 1. Aktuellt läge (Fas 4 komplett & härdad — `v0.4.1`)

* **Version**: `0.4.1` — Fas 4 (Fordonssimulering, Hållbarhetslabb, Vätgas $\text{H}_2$-ICE & Valfri Level 3 0D Wiebe) är **färdig, härdad, byggd och verifierad**.
* **Repository**: `johanjohansson790-droid/motor` (branch `main`).
* **v0.4.1 Härdning & Dataintegritet inför Fas 5**: Samtliga 6 revisionsfynd från `motor-handoff.md` (commit `4708aa6`) samt 2 verktygsförbättringar är åtgärdade och låsta bakom enhets- och Playwright E2E-regressionstester:
  1. Unika fordonskörnings-ID:n (`config.id` + `createdAt` + UI-sekvensräknare) och full, scrollbar körhistorik i Fordonstest och Dyno Lab.
  2. Fullständig backup-import (`importedEngineIds`) som synkroniserar `activeEngine` direkt i Konstruktör, Topbar och ECU Tuning samt nollställer `hasUnsavedChanges`.
  3. B10-hållbarhetstester (`durability_test`) sparas, exporteras (CSV/JSON `schemaVersion: 2`) och återställs fullständigt från IndexedDB.
  4. Passiv förhandsvisning vid navigering till Fordonstest ackumulerar inte slitage — slitage skrivs endast vid explicit körning (`#btn-vehicle-run`).
  5. Strikt separation mellan aktiv VEB-motorbroms (`0 %` / `0 kW` när VEB är Av) och passiv drivlinjebromsning (`passiveEngineRetardingWorkJ`) i telemetri, grafer och energibalans.
  6. Asynkron Web Worker + cachelagrad utvärdering (`simClient.evaluateChallengeAsync`) för fordonsutmaningar utan huvudtrådsblockering eller dubbelkörning.
  7. Verktyg: `npm run typecheck` validerar både `tsconfig.app.json` och `tsconfig.node.json`; `playwright.config.ts` använder portabel webbläsardetektering och portabla skärmdumpssökvägar.
  * **Betydelse för Fas 5**: Karriär- och ekonomimodulerna (1980–2050) kan nu säkert bygga kundkontrakt, bränsle-/VEB-bevis och garantiekonomi direkt ovanpå sparade fordonskörningar, B10-hållbarhetsresultat och oförvanskad slitagehistorik.
* **Levererade kärnsystem t.o.m. Fas 4 (`v0.4.1`)**:
  * **10 huvudvyer** (OLED touch-first $\ge 44\text{ px}$, `636 px` sidopanelhöjd utan klippning på iPad Pro 13" `1366×1024` och Desktop `1440×900`, SV/EN): `Hem`, `Konstruktör`, `3D Studio`, `ECU Tuning`, `Bibliotek`, `Dyno Lab`, **`Fordonstest`**, `Jämför`, `Utmaningar` och `Inställningar`.
  * **8 Heavy Duty-referensmotorer** (inkl. `NordicPower H13 H2-ICE` på index `7`) och **6 bränslen** (Diesel, HPDI LNG, Bensin 98, E85, CNG, Vätgas $\text{H}_2$-ICE PFI/DI).
  * **Fordonstest (`src/sim/vehicle/`)**: 20 Hz longitudinell tunglastbil (`40 t` / `64 t` / `74 t` / Custom), 3 växellådor (`12–16` vxl), 4 vägprofiler, aktiv VEB+ vs. passiv motorbroms & färdbromstermik/fading, 1× ljuduppspelning, CSV/JSON v3.
  * **Hållbarhetslabb (`src/sim/durability/`)**: 11:e dynoläget `durability_test` (tvåstegs 10 h–10 000 h Palmgren-Miner / Arrhenius B10), 5 delsystem, 16 deterministiska grundorsaker, 3D Studio `wear`-läge, renoveringsflöde, full B10 save/CSV/JSON/reload och IndexedDB v2 (`engineWear` + `vehicleRuns`, bakåtkompatibel `schemaVersion: 1 | 2`).
  * **Valfri Level 3 0D Wiebe (`src/sim/thermodynamics/wiebeLevel3.ts`)**: 1° CA 720° RK4 + Woschni `SAE 670931` i Web Worker (1:a huvudsatsen-fel $\sim 10^{-15}$, 0 ms FPS-tapp på Level 1/2).
  * **Verifieringskedja**: `npm run typecheck` (`app` + `node`), `npm run test:unit` (**16 Vitest-sviter**), `npm run build` (Workbox offline-PWA + lazy `three-vendor`) och `npm run test:e2e` (Playwright `ipad-pro-13-landscape` + `desktop-windows` + v0.4.1-regressioner + äkta offline-reload).

---

## 2. Viktiga tekniska beslut (Se `docs/adr/001`–`007`)

1. **Total UI-frikoppling i `src/sim/` (`ADR-002`)**: Samtliga fysik-, fordons-, hållbarhets-, 3D-projektions-, ljud- och Wiebe-moduler har noll beroende till React, DOM, Three.js eller Web Audio och enhetstestas deterministiskt i Node.
2. **Noll dubbelräkning & strikt 1:a huvudsatsen (`ADR-003`, `ADR-007`)**: Motorns interna förluster (`PMEP`, `FMEP`) hålls strikt åtskilda från fordonets chassihjälplast, kopplingsslir, växel-/axelförluster och färdbromsvärme; hållbarheten är en ren nedströms observatör utan magiska effektmultiplikatorer.
3. **Off-main-thread Web Worker + lazy Three.js (`ADR-004`, `ADR-006`, `ADR-007`)**: Dyno-körningar, 2D BSFC, 10 000 h B10-tester, 20 km fordonskörningar och opt-in 1° CA 0D Wiebe körs i `simWorker.ts` med synkron Node/Vitest-fallback.
4. **IndexedDB v2 med `schemaVersion: 1 | 2` (`ADR-007`)**: `engineWear` lagras frikopplat per `engineId` (fungerar för både presets och custombyggen) och `vehicleRuns` komprimerar telemetri till $\le 320\text{–}400$ punkter; Fas 1–3-backuper importeras sömlöst.

---

## 3. Kända luckor & fysisk enhetsverifiering

* **Fysisk Apple-hårdvara**: Headless Chromium på Linux verifierar layout, WebGL 2, touch-ytor och Workbox offline-cache, men fysisk provning återstår på **iPad Pro 13" (M5) Safari** (lyssning på procedurljud inkl. $\text{H}_2$-ICE & Alppass VEB+, 120 Hz ProMotion touch-orbit/chart-scrubbing med Apple Pencil samt standalone PWA-uppgradering av befintlig IndexedDB v1 → v2).
* **Medvetna fysikavgränsningar**: Level 3 är 0D enkelzons Wiebe + Woschni (inte 1D gasdynamik/CFD), hållbarheten är deterministisk Palmgren-Miner/Arrhenius B10 (inte 3D FEA eller stokastisk Weibull), och fordonssimulatorn är 1D longitudinell (ingen kurv-/sidodynamik).

---

## 4. Konkreta nästa steg (Fas 5 — Karriärspel & Ekonomi 1980–2050)

1. **Karriär- och Ekonomikärna (`src/sim/career/` & `src/sim/economy/`, strikt UI-oberoende SI/EUR)**:
   * Aktivera och utöka kontraktsgränssnitten i `src/sim/boundaries/futureSystems.ts`: tidslinje **1980–2050** (kvartals-/årssteg), startkapital, R&D-budget, teknologi- och materialupplåsning (t.ex. mekanisk radpump → common rail → VGT → HPDI LNG → $\text{H}_2$-ICE DI) samt fiktiva stegvisa utsläpps- och $\text{CO}_2$-kravgenerationer.
   * **Kundkontrakt kopplade till verklig fysik**: Utvärdera levererade motorer direkt mot **Dyno Lab** (effekt/BSFC/EGT), **Fordonstest** (`L/100 km`, backtagning, Alppass VEB+) och **Hållbarhetslabbet** (B10-krav $\ge 15\,000\text{ h}$ → lägre garantikostnader och högre tillförlitlighetsrykte; underdimensionerade motorer skapar garantikrav och återkallelser).
2. **Produktion, Fabriksutbyggnad & Konkurrenter**:
   * Produktionskostnad per enhet kopplad direkt till `geometry.estimatedCostEur`, volymrabatter, produktionslinjekapacitet och AI-konkurrenter i Europa/Norden/Nordamerika.
3. **Lagring & UI (`CareerView.tsx`, IndexedDB v3)**:
   * Ny `STORE_CAREER_SAVES` med `schemaVersion: 1 | 2 | 3` bakåtkompatibilitet, touch-optimerad karriäröversikt, teknologiträd och kvartalsrapporter utan att bryta befintliga 10 sandlådevyer.

