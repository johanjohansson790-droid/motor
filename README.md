# Engine Works — Heavy Duty Edition (Fas 3 · 3D-Motor & Procedurljud)

**Engine Works** (`v0.3.0`) är en deterministisk, fysikbaserad motorsimulator och ingenjörsspel byggd som en installerbar **Progressive Web App (PWA)** med 100 % offlinestöd — primärt optimerad för **Apple iPad Pro 13" (M5, OLED, landskapsläge, touch & Apple Pencil)** samt sekundärt för **Windows 11 desktop**.

## Vad som ingår t.o.m. Fas 3 (`v0.3.0`)

* **Interaktiv 3D-Motor (`3D Studio` + `3D Live` i Konstruktören)**: Procedurell, parametrisk **Three.js (WebGL 2)** 3D-motor skalad i realtid ur dina exakta SI-mått för alla **9 motortyper** (`I3`–`V12`, `BOXER`), 2/4 ventiler per cylinder och samtliga **6 turbotopologier** (`NA`, `Single`, `Twin`, `Sequential`, `VGT`, `Turbo-Compound`). Innehåller **Monterad**, **Genomskärning** (med förbränningsblixt), **Sprängskiss (0–100 %)** och **8-noders Termisk vy**, med touch-orbit/pinch-zoom och automatisk 2D CAD-fallback.
* **Procedurbaserat Motorljud (Web Audio API)**: Fysikdriven realtidssyntes helt utan statiska ljudloopar — skilda övertoner för bl.a. balanserad **I6** vs **90° cross-plane V8**, CI-dieselknatter, SI-knackningsping, turbovissling, kompressorsurge-flutter och **VEB-motorbromsbark** i både `3D Studio` och **1× Realtidsuppspelning** i Dyno Lab.
* **Motorkonstruktör & Level 1+2 Fysikkärna (SI-enheter)**:
  * Exakt vevslängskinematik, CI & SI Dual-cykel, **5 bränslen** (Diesel EN 590, HPDI LNG Dual-Fuel, Bensin 98, Etanol E85, CNG), separat PMEP & Chen-Flynn FMEP utan dubbelräkning och verifierad **1:a huvudsatsens energibalans** (`< 1e-6`).
  * Syntetiska fysikbaserade **kompressorkartor** (`isSyntheticMap: true`) med surge/choke/övervarvning, dynamisk turboinerti ($J_{\text{tc}}\dot{\omega}_{\text{tc}}$) & plenumfyllning samt **8-noders termiskt nätverk**.
* **Interaktiv ECU-kalibrering (`ECU Tuning`)**: Redigerbara `8 × 6` 2D-tabeller, touch-roterbara 3D-ytor (HiDPI Canvas), 1D-kurvor (energikonserverande momentbegränsare, gasrespons, motorbroms), termisk derating och live konsekvensanalys.
* **Dyno Lab (Web Worker)**: Deterministisk fast-tidsstegssimulering ($\Delta t = 10\text{ ms}$) med **10 testlägen**, 2D BSFC-konturkarta, 8-noders termikmatris, 1× uppspelning med ljud samt 30-kolumners CSV & JSON v2-export.
* **7 Heavy Duty-referensmotorer, Jämförelse & 8 Utmaningar**: Full källtransparens (`SOURCES.md`), jämförelse för 2–4 motorer och 8 flerkriterie-utmaningar.
* **100 % Offline-PWA**: Workbox Service Worker-precaching inkl. lazy-laddad `three-vendor`-chunk, IndexedDB-lagring, JSON backup/restore och full SV/EN-lokalisering.

## Snabbstart (Utveckling & Bygge)

```bash
npm install
npm run dev          # Lokal utvecklingsserver
npm run typecheck    # Strikt TypeScript-kontroll
npm run test:unit    # Vitest (12 sviter, 44 tester)
npm run build        # Produktionsbygge inkl. Service Worker & lazy Three.js-chunk
npm run test:e2e     # Playwright E2E-, 3D-, ljud-, touch- och offline-PWA-tester
npm test             # Kör hela verifieringskedjan i följd
```

## Dokumentation

* [ARCHITECTURE.md](./ARCHITECTURE.md) — Systemarkitektur, 15-modulers gränser och dataflöden
* [PHYSICS.md](./PHYSICS.md) — Fysik- och termodynamikekvationer (Level 1 + Level 2), enheter och begränsningar
* [SOURCES.md](./SOURCES.md) — Verifierade tekniska källor och dataproviniens för referensmotorerna
* [VALIDATION.md](./VALIDATION.md) — Kalibreringsutfall, energibalansverifiering och gränsfallstester
* [TESTING.md](./TESTING.md) — Automatiserad teststrategi och resultat (Vitest + Playwright + 3D + Offline)
* [ROADMAP.md](./ROADMAP.md) — Utvecklingsplan Fas 1–5
* [CHANGELOG.md](./CHANGELOG.md) — Versionshistorik
* [AGENTS.md](./AGENTS.md) — Riktlinjer för utvecklare och AI-agenter
* [HANDOFF.md](./HANDOFF.md) — Komplett överlämningsdokument för fortsatt utveckling (Fas 4+)
* [docs/adr/](./docs/adr/) — Architecture Decision Records (ADR 001–006)
