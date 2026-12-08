# HANDOFF.md — Överlämningsdokument för fortsatt utveckling (Fas 3+)

Detta dokument är utformat så att en ny utvecklare eller AI-agent omedelbart kan ta över **Engine Works** utan att behöva läsa igenom hela historiken.

---

## 1. Aktuellt läge (Fas 2 komplett — `v0.2.0`)

* **Version**: `0.2.0` — Fas 2 (Avancerad Fysik / Level 2 Dynamisk Modell) är **färdig, byggd och fullständigt verifierad**.
* **Repository**: `johanjohansson790-droid/motor` (branch `main`).
* **Verifieringsstatus**:
  * `npm run typecheck`: 0 fel (strict TS + `noUncheckedIndexedAccess`).
  * `npm run test:unit`: **10/10 testsviter, 38/38 tester godkända** (inkl. alla 7 referensmotorer inom ±0,03–4,1 % med aktiva kompressorkartor och 0 surge/choke, 1:a huvudsatsen $< 10^{-6}$ över alla 5 bränslen, turbolag, 2D ECU, 8-noders kallstart och alla 8 utmaningar).
  * `npm run build`: Ren produktionsbundle (`dist/`, ~137 kB gzip), Workbox Service Worker med precachade resurser.
  * `npm run test:e2e`: **4/4 Playwright-tester godkända** på `ipad-pro-13-landscape` (`1366×1024`, touch, 2× DPR) och `desktop-windows` (`1440×900`), inklusive ECU 2D/3D-persistens, kompressorkarta, 2D BSFC-karta, 10 dyno-lägen och äkta offline-PWA-omstart.
  * Visuell granskning av samtliga Fas 2 iPad- och desktopskärmdumpar utförd och polerad.

---

## 2. Viktiga tekniska beslut (Se `docs/adr/001`–`005`)

1. **Total UI-frikoppling i `src/sim/`**: All fysik körs i SI-enheter, saknar React/DOM-beroenden och är 100 % deterministisk.
2. **Syntetiska kompressorkartor & Level 2 Turboinerti (ADR-005)**: Kompressorkartor är tydligt märkta `isSyntheticMap: true` i kod och UI. I Dyno Lab integreras $J_{\text{tc}}\dot{\omega}_{\text{tc}} = \eta_m M_t - M_c - B\omega_{\text{tc}}$ och insugsplenumfyllning vid fast `dt = 10 ms`.
3. **Interaktiv 2D/3D ECU-kalibrering**: `EcuTuningView` erbjuder redigerbara `8×6`-tabeller och en touch-roterbar HiDPI Canvas 3D-yta (`EcuSurface3DCanvas.tsx`). Momentbegränsaren skalar ned bränslemassan och löser om termodynamiken så 1:a huvudsatsens energibalans alltid håller (`< 1e-6`).
4. **Bakåtkompatibel lagring**: `turboSizeFactor` och `ecuCalibration` är valfria fält på `EngineConfig`, så befintliga IndexedDB-motorer från `v0.1.0` fortsätter fungera utan datamigrering.
5. **5 Fysikaliskt åtskilda bränslen**: Diesel EN 590, HPDI LNG Dual-Fuel, Bensin 98 RON, Etanol E85 och CNG har skilda termokemiska och cykelfysikaliska parametrar (spjällvakuum-PMEP för SI, förångningskylning för E85, gasundanträngning för CNG, Douaud–Eyzat-inspirerad `knockIndex`).

---

## 3. Kända begränsningar (Avsiktliga t.o.m. Fas 2)

* Fysisk testning på iPad Pro 13" (M5) Safari/PWA återstår (verifierad i headless Chromium med iPad Pro 13" viewport + touch + Service Worker offline).
* Indikator-diagrammet (`DualCyclePVChart`) visar 6-punkts Dual-cykeltillstånd, inte vevaxelvinkelupplöst Wiebe-förbränning (planerad valfri Level 3).
* Kumulativt långtidsslitage/utmattningsskador och komplett lastbilsdrivlina (växellådor, körtest) kommer i Fas 4.

---

## 4. Rekommenderade nästa steg (Fas 3 — Visuell 3D & Procedurbaserat Motorljud)

1. **Interaktiv 3D-motor (`src/renderer/three/` med Three.js WebGL 2)**:
   * Använd redan förberett datakontrakt `EngineVisualSnapshot` i `src/sim/boundaries/futureSystems.ts`.
   * Generera procedurell 3D-geometri (block, cylindrar, kolvar, vevstakar, vevaxel, topplock, ventiler, kamaxel, grenrör och turbo/twin-turbo) direkt ur `EngineConfig` och `sampleCrankKinematics()` så ändrad borrning/slag/V-vinkel uppdaterar 3D-motorn i realtid.
   * Implementera **Cutaway / Genomskärning**, **Exploded View**, **Termisk vy** (kopplad direkt till 8-noders `ThermalNodesState`!) samt mjuk 1-finger/2-finger touch-orbit + pinch-zoom för iPad Pro 13" (60–120 FPS).
2. **Procedurbaserat motorljud (`src/audio/` med Web Audio API)**:
   * Använd `EngineAudioSnapshot` i `src/sim/boundaries/futureSystems.ts` och driv ljudsyntesen ur verklig tändföljd (`geometry.firingOrder`), tändningsfrekvens ($f_{\text{fire}} = \frac{N}{60}\cdot\frac{N_{\text{cyl}}}{2}$), gaspådrag, laddtryck (turbovissling proportionell mot `turboSpeedRpm`!), avgastryck och motorbromspulsning — helt utan statiska loop-samplingar.
   * Respektera iOS Safari Web Audio unlock (starta/återuppta `AudioContext` vid första användartryck med tydlig Mute/Volym-knapp ≥ 44×44 px).
3. **Prestanda- & minnesbudget på iPad Pro**:
   * Lazy-ladda Three.js-chunken via `React.lazy` så uppstartstiden och offline-cachen förblir blixtsnabb, och säkerställ korrekt `dispose()` av geometrier/material vid motorbyte (noll WebGL-minnesläcka).
