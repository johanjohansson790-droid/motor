# ARCHITECTURE.md — Engine Works Systemarkitektur

## 1. Övergripande systemindelning (15 system)

Engine Works är strukturerat i 15 tydligt åtskilda ansvarsområden där Fas 1–3 (`v0.3.0`) levererar komplett Level 1 + Level 2 fysik, parametrisk Three.js WebGL 2 3D-visualisering och fysikdrivet procedurbaserat motorljud:

| System | Plats i kodbasen | Status i Fas 3 (`v0.3.0`) |
| :--- | :--- | :--- |
| **1. Simulation Core** | `src/sim/types.ts`, `src/sim/constants.ts`, `src/sim/index.ts` | Implementerad (strict SI, deterministisk, Level 1 + Level 2) |
| **2. Engine Design System** | `src/sim/design/geometry.ts`, `src/sim/presets/referenceEngines.ts` | Implementerad (alla 9 motortyper, 7 HD-referensmotorer, turboSizeFactor) |
| **3. Thermodynamic Model** | `src/sim/thermodynamics/cycleModel.ts` | Implementerad (CI + SI Dual-cykel, Chen-Flynn + oljeviskositet, energibalans) |
| **4. Combustion Model** | `src/sim/combustion/fuelModel.ts` | Implementerad (5 bränslen: Diesel, HPDI LNG, Bensin 98, E85, CNG + SI-knackning) |
| **5. Turbocharger Model** | `src/sim/turbo/turboModel.ts`, `src/sim/turbo/compressorMap.ts` | Implementerad Level 2 (syntetisk karta, 6 topologier, surge/choke/overspeed, $J_{\text{tc}}\dot{\omega}_{\text{tc}}$ & plenum) |
| **6. Thermal Management** | `src/sim/thermal/thermalModel.ts` | Implementerad Level 2 (8-noders termiskt nätverk + kalloljeviskositet) |
| **7. ECU System** | `src/sim/ecu/ecuModel.ts`, `src/sim/ecu/ecuMaps.ts` | Implementerad Level 2 (bilinjära 8×6 2D-kartor, 1D-kurvor, termisk derating) |
| **8. Dynamometer** | `src/sim/dyno/dynamometer.ts`, `src/sim/dyno/bsfcMap.ts`, `src/sim/worker/*` | Implementerad Level 2 (fast `dt = 10 ms`, 10 testlägen, 2D BSFC-karta i Web Worker, 1× ljuduppspelning, CSV/JSON v2) |
| **9. Vehicle Simulation** | `src/sim/vehicle/gradeCheck.ts` | 74-tons backtagningsfysik aktiv; växellådor & körtest i Fas 4 |
| **10. Audio Engine** | `src/sim/audio/audioParams.ts`, `src/audio/ProceduralEngineAudio.ts` | Implementerad Fas 3 (Web Audio realtidssyntes: layout-harmoniker, dieselknatter, SI-knackning, turbovissling, surge-flutter, VEB-motorbroms) |
| **11. 2D/3D Renderer** | `src/sim/visual/visualModel.ts`, `src/renderer/three/*`, `EngineCrossSectionCanvas.tsx`, `EcuSurface3DCanvas.tsx` | Implementerad Fas 3 (Parametrisk Three.js WebGL 2 3D-motor: Monterad, Genomskärning, Sprängskiss, 8-noders Termisk vy + 2D CAD-fallback) |
| **12. Career System** | `src/sim/challenges/challenges.ts`, `futureSystems.ts` | 8 Engineering Challenges; Career Mode 1980–2050 i Fas 5 |
| **13. Economy System** | `src/sim/design/geometry.ts` (`estimatedCostEur`), `futureSystems.ts` | Byggkostnadsmodell i Fas 1–3; kontrakt/marknad/fabriker i Fas 5 |
| **14. Save Management** | `src/storage/database.ts` | Implementerad (IndexedDB, bakåtkompatibel, JSON backup/restore) |
| **15. UI Layer & i18n** | `src/views/*`, `src/components/*`, `src/styles/*`, `src/i18n/*` | Implementerad (9 vyer inkl. `3D Studio` & `ECU Tuning`, OLED Touch-first, SV/EN, PWA offline) |

## 2. Tråd- och dataflödesarkitektur

```text
[React UI Layer (60–120 Hz)]
     │
     ├── Instant WOT Sweep & ECU Delta ────► [src/sim/thermodynamics/cycleModel.ts] (< 1 ms)
     ├── Async Dyno Test & 2D BSFC Grid ───► [Web Worker: simWorker.ts] ──► [dynamometer.ts / bsfcMap.ts]
     ├── 3D Engine (Lazy three-vendor) ────► [Three.js WebGL 2] ◄── evaluateEngineVisualFrame()
     ├── Procedural Sound Engine ──────────► [Web Audio API] ◄── computeProceduralAudioParams()
     ├── Persistence ──────────────────────► [IndexedDB: engine-works-db]
     └── Offline Assets (17 entries) ──────► [Workbox Service Worker (sw.js)]
```

## 3. Simuleringsnivåer (Level 1 / 2 / 3)

* **Level 1 — Fast Engineering Model (Aktiv)**: Kvasi-stationär medelvärdesmodell med 2-stegs kompressorkartkoppling (`< 1 ms`).
* **Level 2 — Advanced Dynamic Model (Aktiv)**: Fast 10 ms dynamometerintegrering av vevaxelinerti, dynamisk turboinerti ($J_{\text{tc}}\dot{\omega}_{\text{tc}}$), insugsplenumfyllning, 8-noders termiskt nätverk, bilinjära 2D ECU-kartor och 2D BSFC-konturkarta i Web Worker.
* **Level 3 — Crank Angle Simulation (Valfri, Fas 4+)**: 0D enkelzon Wiebe-värmeutveckling integrerad per vevaxelgrad ($d\theta = 1^\circ$) i bakgrundsworker.

## 4. PWA & Offlinestrategi

* Genereras vid bygge via `vite-plugin-pwa` (Workbox `generateSW`, `clientsClaim: true`, `skipWaiting: true`).
* `three` delas automatiskt till en separat lazy-laddad `three-vendor`-chunk som precachas lokalt av Service Worker (100 % offline-stöd även för 3D Studio).
* Inga externa `.glb`-modeller, ljudfiler eller typsnitt krävs.
