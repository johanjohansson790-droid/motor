# CHANGELOG.md

Alla väsentliga ändringar i **Engine Works** dokumenteras här.

## [0.3.0] — 2026-12-08 (Fas 3 — Visuell 3D-Motor & Procedurbaserat Motorljud)

### Tillagt
* **Parametrisk Three.js WebGL 2 3D-Motor (`src/sim/visual/visualModel.ts`, `src/renderer/three/engineBuilder.ts`, `EngineScene3D.tsx`)**:
  * Procedurell PBR 3D-geometri direkt ur SI-mått (`boreM`, `strokeM`, `conRodLengthM`, `compressionRatio`, material, 2/4 ventiler/cyl, samtliga 9 konfigurationer `I3`–`V12`/`BOXER` och alla 6 turbotopologier + `turboSizeFactor`).
  * Exakt låst vevstakskinematik, roterande kamaxlar (`0.5×`), $C^1$-ventillyft, förbränningsblixt på arbetstakten och roterande biljett-kompressorhjul.
  * 4 inspektionslägen: **Monterad**, **Genomskärning**, **Sprängskiss (`0–100 %`)** och **8-noders Termisk vy**, plus 5 kameraförval, 1-finger orbit, 2-finger pinch-zoom, lazy-laddad `three-vendor`-chunk, `disposeBuiltEngine3D()` och 2D CAD-fallback.
* **Procedurbaserat Motorljud (`src/sim/audio/audioParams.ts`, `src/audio/ProceduralEngineAudio.ts`, `AudioControlBar.tsx`)**:
  * Realtidssyntes via Web Audio API helt utan statiska ljudsamplingar: tändningsfrekvens $f_{\text{fire}}$, layoutspecifika övertoner (I6-baryton vs 90° cross-plane V8-muller), CI-dieselknatter, SI-knackningsping, turbovissling, LFO-kompressorsurge-flutter och VEB-motorbromsbark.
  * iPadOS Safari-kompatibel aktivering via explicit användargest + automatisk tystning vid `visibilitychange`.
* **Ny vy `3D Studio` & integrering**:
  * Dedikerad **`3D Studio`** med live provbänk (varvtal, gas, tomgång, **Fullgas-Blip**, **VEB Motorbroms**) och realtidsljud.
  * **2D CAD / 3D Live**-växlare i Motorkonstruktören och **1× Realtidsuppspelning med ljud** i Dyno Lab.
  * WebGL 2 / WebGPU-detektering (`src/renderer/graphicsCapabilities.ts`) i 3D Studio och Inställningar.
* **Tester & Dokumentation**: Utökad till 12 Vitest-sviter (44 tester), utökad Playwright E2E-svit (inkl. 3D-lägen, ljudkontroll & offline-laddning av Three.js-chunken) samt `ADR-006`.

---

## [0.2.0] — 2026-12-07 (Fas 2 — Avancerad Fysik / Level 2 Dynamisk Modell)

### Tillagt
* **Level 2 Turbosystem & Syntetiska Kompressorkartor (`src/sim/turbo/compressorMap.ts`, `CompressorMapChart.tsx`)**:
  * Alla 6 turbotopologier (`naturally_aspirated`, `single_turbo`, `twin_turbo`, `sequential_turbo`, `vgt_turbo`, `compound_turbo`) + justerbar `turboSizeFactor` (`0.65×–1.55×`).
  * Tydligt märkta syntetiska fysikbaserade kompressorkartor (`isSyntheticMap: true`) med SAE J1826 korrigerat luftflöde, elliptiska verkningsgradsöar, surge-linje, choke-linje och rotorövervarvning.
  * Dynamisk turboaxel-inerti ($J_{\text{tc}}\dot{\omega}_{\text{tc}} = \eta_m M_t - M_c - B\omega_{\text{tc}}$), Stodola-munstycksexpansion och insugsplenumfyllning vid fast `dt = 10 ms` för autentiskt turbolag.
* **Interaktiv ECU-kalibrering (`src/sim/ecu/ecuMaps.ts`, `EcuTuningView.tsx`, `EcuSurface3DCanvas.tsx`)**:
  * Ny huvudvy **ECU Tuning** med redigerbara `8 × 6` (RPM × Last) 2D-tabeller och touch-roterbar HiDPI Canvas 3D-yta för bränslemängd, målladdtryck, SOI/tändningstidpunkt, railtryck och mållambda.
  * Redigerbara 1D-kurvor för vridmomentbegränsning (energikonserverande bränsleskalning), gasrespons och motorbroms samt termisk effektbegränsning (`thermalDerating`) och direkt konsekvensanalys (Kalibrerad vs. Standard).
* **2D BSFC-konturkarta & 10 Dyno Lab-lägen (`src/sim/dyno/bsfcMap.ts`, `BsfcContourChart.tsx`, `DynoLabView.tsx`)**:
  * Web Worker-beräknad `19 × 14` RPM × BMEP-konturkarta med WOT-tak och min-BSFC-sweetspot.
  * 5 nya dynamometerlägen: `transient_tip_in` (mäter 10→90 % laddtrycksstigtid), `cold_start` ($-15^\circ\text{C}$), `warm_start`, `endurance_full_load` och `engine_brake`, samt 30-kolumners CSV och `schemaVersion: 2` JSON-export.
* **8-Noders Dynamisk Termisk Modell (`src/sim/thermal/thermalModel.ts`, `DynoThermalNodesChart`)**:
  * Kopplat termiskt nätverk för kolvkrona, topplock, motorblock, motorolja, kylvätska, turbohus, avgassystem och laddluft, inklusive temperaturberoende kalloljeviskositet i Chen-Flynn FMEP.
* **5 Bränslemodeller & 2 Nya Utmaningar**:
  * Nya fysikaliskt separata SI-modeller för **Bensin 98 RON**, **Etanol E85 (105 RON)** och **CNG (125 RON)** med spjällvakuum-PMEP, latent förångningskylning, gasundanträngning och fysikalisk SI-knackningsmodell (`knockIndex`).
  * Utmaning 7 (*Blixtsnabb Turborespons*, ≤ 1,35 s turbolag) och Utmaning 8 (*Högkomprimerad E85 / CNG-motor*, knackfri).
* **Tester & Dokumentation**: Utökad till 10 Vitest-sviter (38 tester), utökad Playwright E2E-svit (iPad Pro 13" + Desktop + Offline PWA) samt `ADR-005`.

---

## [0.1.0] — 2026-12-07 (Fas 1 — Fundament och Spelbar MVP)

### Tillagt
* **Simuleringskärna (`src/sim/`)**: UI-oberoende, deterministisk Level 1 fysikmotor i SI-enheter med exakt vevslängskinematik, Seiliger/Dual-cykel, separat PMEP, Chen-Flynn FMEP, härledd BMEP, strikt 1:a huvudsatsens energibalans, Diesel EN 590 + HPDI LNG Dual-Fuel, turbo-compound-återvinning, och lumped thermal capacitance-modell.
* **Heavy Duty Edition**: 7 kalibrerade referensmotorer (9L, 11L, 13L, 16L I6, 16L V8, 17L V8 koncept, 13L LNG Dual-Fuel) med fullständig källproviniens.
* **Motorkonstruktör & 2D CAD**: Touchoptimerad konstruktör för alla 9 motorkonfigurationer, skalenlig HiDPI Canvas 2D-tvärsnittsanimation och 5 interaktiva grafer med touch-crosshair.
* **Dyno Lab (Web Worker)**: Deterministisk tidsstegsintegrering (`dt = 10 ms`) med 5 testlägen, 16 liveinstrument, interaktiv tidslinje samt CSV- och JSON-export.
* **Motorjämförelse & Utmaningar**: Jämförelsevy för 2–4 motorer och 6 flerkriterie-utmaningar (inklusive 74-tons backtagningsprov och LNG $\text{CO}_2$-optimering).
* **Lagring, Lokalisering & PWA**: IndexedDB-persistens med JSON backup/restore, komplett svensk och engelsk lokalisering (`SV`/`EN`), samt installerbar Workbox offline-PWA med genererade PNG/SVG-ikoner.
* **Tester & Dokumentation**: 25 Vitest fysik-/stabilitets-/lagringstester, Playwright E2E + offline-PWA-svit för iPad Pro 13" landskap och desktop, samt full dokumentationssvit inkl. ADRs.
