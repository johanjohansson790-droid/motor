# Engine Works — Heavy Duty Edition (Fas 2 · Level 2 Dynamisk Fysik)

**Engine Works** (`v0.2.0`) är en deterministisk, fysikbaserad motorsimulator och ingenjörsspel byggd som en installerbar **Progressive Web App (PWA)** med 100 % offlinestöd — primärt optimerad för **Apple iPad Pro 13" (M5, OLED, landskapsläge, touch & Apple Pencil)** samt sekundärt för **Windows 11 desktop**.

## Vad som ingår t.o.m. Fas 2 (`v0.2.0`)

* **Motorkonstruktör (Engine Designer)**: Konstruera förbränningsmotorer från grunden med fritt valbar borrning, slaglängd, vevstakslängd, kompressionsförhållande, motorblock-/topplocks-/kolvmaterial, 2/4 ventiler per cylinder, kamaxelprofil, **5 fysikaliskt separata bränslen** (**Diesel EN 590**, **HPDI LNG Dual-Fuel**, **Bensin 98 RON**, **Etanol E85**, **CNG 125 RON**), railtryck, SOI/tändtidpunkt, **6 laddningssystem** (`NA`, `Single Turbo`, `Twin Turbo`, `Sequential Turbo`, `VGT`, `Turbo-Compound`) + justerbar **turbostorlek/trim**, laddluftkylning, avgasmotstånd, kyl- och smörjsystem samt ECU-varvtalsregulator.
* **Motorkonfigurationer**: Prioriterad och kalibrerad för europeiska tunga lastbilsmotorer (**Rak sexa / I6** och **V8**), med arkitektur- och simuleringsstöd för samtliga 9 konfigurationer (`I3`, `I4`, `I5`, `I6`, `V6`, `V8`, `V10`, `V12`, `BOXER`).
* **Fysik- och termodynamikkärna (Level 1 + Level 2, SI-enheter)**:
  * Exakt slagvolym och vevslängskinematik ($s(\theta), v_p(\theta), a_p(\theta), \bar{S}_p$).
  * CI & SI Limited-Pressure (Seiliger / Dual) cykelmodell med reell polytropexponent, Woschni-skalad väggvärmeförlust, E85-förångningskylning, CNG-gasundanträngning och Douaud–Eyzat-inspirerad **SI-knackningsmodell (`knockIndex`)**.
  * **Syntetiska fysikbaserade kompressorkartor (`isSyntheticMap: true`)** med SAE J1826 korrigerat luftflöde, elliptiska verkningsgradsöar, **surge**, **choke** och rotorövervarvning.
  * **Level 2 Dynamisk Turboinerti & Plenumfyllning** ($J_{\text{tc}}\dot{\omega}_{\text{tc}} = \eta_m M_t - M_c - B\omega_{\text{tc}}$) samt **8-noders dynamiskt termiskt nätverk** (kolvkrona, topplock, block, olja, kylvätska, turbohus, avgassystem, laddluft) med kalloljeviskositets-FMEP.
  * Separat pumpförlust ($\text{PMEP}$ inkl. SI-spjällvakuum & motorbroms) och modifierad Chen-Flynn-friktion ($\text{FMEP}$) utan dubbelräkning, med verifierad **1:a huvudsatsens energibalans** ($\text{fel} < 10^{-6}$).
* **Interaktiv ECU-kalibrering (`ECU Tuning`)**: Redigerbara `8 × 6` 2D-tabeller och touch-roterbara 3D-ytor (HiDPI Canvas) för bränslemängd, laddtrycksmål, SOI/tändning, railtryck och mållambda, samt 1D-kurvor (momentbegränsare, gasrespons, motorbroms), termisk derating och omedelbar konsekvensanalys (Kalibrerad vs. Standard).
* **Dynamometer & Motorlaboratorium (`Dyno Lab`, Web Worker)**: Deterministisk fast-tidsstegssimulering ($\Delta t = 10\text{ ms}$) med **10 testlägen** (WOT-svep, stationärt, steglast, konstant moment, konstant effekt, transient tip-in turbolag, $-15^\circ\text{C}$ kallstart, varmstart, fullastuthållighet, motorbroms), 2D BSFC-konturkarta, 8-noders termikmatris, kompressorkarta samt **CSV (30 kolumner) och JSON v2-export**.
* **7 Heavy Duty-referensmotorer, Jämförelse & 8 Utmaningar**: Full källtransparens (`SOURCES.md`), jämförelse för 2–4 motorer och 8 flerkriterie-utmaningar inkl. 74-tons backtagning, transient turbolag och knackfri E85/CNG-motor.
* **Offline-PWA & Sparfiler**: Fullständig Workbox Service Worker-precaching, bakåtkompatibel IndexedDB-lagring, JSON backup/restore samt språkstöd för **svenska och engelska**.

## Snabbstart (Utveckling & Bygge)

```bash
npm install
npm run dev          # Lokal utvecklingsserver
npm run typecheck    # Strikt TypeScript-kontroll
npm run test:unit    # Vitest fysik-, energi-, stabilitets- och lagringstester (10 sviter, 38 tester)
npm run build        # Produktionsbygge inkl. Service Worker & PWA-manifest
npm run test:e2e     # Playwright E2E-, touch- och offline-PWA-tester
npm test             # Kör hela verifieringskedjan i följd
```

## Dokumentation

* [ARCHITECTURE.md](./ARCHITECTURE.md) — Systemarkitektur, 15-modulers gränser och dataflöden
* [PHYSICS.md](./PHYSICS.md) — Fysik- och termodynamikekvationer (Level 1 + Level 2), enheter och begränsningar
* [SOURCES.md](./SOURCES.md) — Verifierade tekniska källor och dataproviniens för referensmotorerna
* [VALIDATION.md](./VALIDATION.md) — Kalibreringsutfall, energibalansverifiering och gränsfallstester
* [TESTING.md](./TESTING.md) — Automatiserad teststrategi och resultat (Vitest + Playwright + Offline)
* [ROADMAP.md](./ROADMAP.md) — Utvecklingsplan Fas 1–5
* [CHANGELOG.md](./CHANGELOG.md) — Versionshistorik
* [AGENTS.md](./AGENTS.md) — Riktlinjer för utvecklare och AI-agenter
* [HANDOFF.md](./HANDOFF.md) — Komplett överlämningsdokument för fortsatt utveckling (Fas 3+)
* [docs/adr/](./docs/adr/) — Architecture Decision Records (ADR 001–005)
