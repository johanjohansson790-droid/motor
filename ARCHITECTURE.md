# ARCHITECTURE.md — Engine Works Systemarkitektur

## 1. Övergripande systemindelning (15 system)

Engine Works är strukturerat i 15 tydligt åtskilda ansvarsområden där Fas 1 levererar komplett vertikal funktionalitet för kärnsystemen och låser rena TypeScript-kontrakt för Fas 2–5:

| System | Plats i kodbasen | Status i Fas 1 |
| :--- | :--- | :--- |
| **1. Simulation Core** | `src/sim/types.ts`, `src/sim/constants.ts`, `src/sim/index.ts` | Implementerad (strict SI, deterministisk) |
| **2. Engine Design System** | `src/sim/design/geometry.ts`, `src/sim/presets/referenceEngines.ts` | Implementerad (alla 9 motortyper, 7 HD-referensmotorer) |
| **3. Thermodynamic Model** | `src/sim/thermodynamics/cycleModel.ts` | Implementerad (Level 1 Dual-cykel, Chen-Flynn, energibalans) |
| **4. Combustion Model** | `src/sim/combustion/fuelModel.ts` | Implementerad (Diesel EN 590 + HPDI LNG Dual-Fuel) |
| **5. Turbocharger Model** | `src/sim/turbo/turboModel.ts` | Implementerad Level 1 (NA, Single, VGT, Turbo-Compound); L2 i Fas 2 |
| **6. Thermal Management** | `src/sim/thermal/thermalModel.ts` | Implementerad (lumped capacitance kylvätska/olja/avgas) |
| **7. ECU System** | `src/sim/ecu/ecuModel.ts` | Implementerad Level 1 (rökgräns, konstant-effektplatå, varvtalsregulator); 2D/3D-kartor i Fas 2 |
| **8. Dynamometer** | `src/sim/dyno/dynamometer.ts`, `src/sim/worker/*` | Implementerad (fast `dt = 10 ms`, 5 testlägen, Web Worker, CSV/JSON) |
| **9. Vehicle Simulation** | `src/sim/vehicle/gradeCheck.ts` | Grundläggande färdmotstånds-/74t-backmodell i Fas 1; växellådor & körtest i Fas 4 |
| **10. Audio Engine** | `src/sim/boundaries/futureSystems.ts` (`EngineAudioSnapshot`) | Datakontrakt redo; Web Audio-syntes i Fas 3 |
| **11. 2D/3D Renderer** | `src/components/EngineCrossSectionCanvas.tsx`, `src/sim/boundaries/futureSystems.ts` | Skalenlig 2D CAD-kinematik i Fas 1; Three.js WebGL 2 i Fas 3 |
| **12. Career System** | `src/sim/challenges/challenges.ts`, `futureSystems.ts` | 6 Engineering Challenges i Fas 1; Career Mode 1980–2050 i Fas 5 |
| **13. Economy System** | `src/sim/design/geometry.ts` (`estimatedCostEur`), `futureSystems.ts` | Byggkostnadsmodell i Fas 1; kontrakt/marknad/fabriker i Fas 5 |
| **14. Save Management** | `src/storage/database.ts` | Implementerad (IndexedDB v1, JSON backup/restore) |
| **15. UI Layer & i18n** | `src/views/*`, `src/components/*`, `src/styles/*`, `src/i18n/*` | Implementerad (OLED Touch-first, SV/EN, PWA offline) |

## 2. Tråd- och dataflödesarkitektur

```text
[React UI Layer (60–120 Hz)]
     │
     ├── Instant Level 1 WOT Sweep (< 1 ms, memoisering vid reglageändring)
     ├── Async Dyno Test Execution ──► [Web Worker: simWorker.ts] ──► [src/sim/dyno/dynamometer.ts]
     ├── 2D CAD Cutaway Renderer ───► [Canvas HiDPI] ◄── sampleCrankKinematics()
     ├── Persistence ───────────────► [IndexedDB: engine-works-db]
     └── Offline Assets ────────────► [Workbox Service Worker (sw.js)]
```

## 3. Simuleringsnivåer (Level 1 / 2 / 3)

* **Level 1 — Fast Engineering Model (Aktiv i Fas 1)**: Kvasi-stationär medelvärdesmodell + deterministisk dynamometertidsstegning. Låter spelaren få direkt fysikalisk återkoppling i realtid på iPad Pro utan fördröjning.
* **Level 2 — Advanced Dynamic Model (Planerad Fas 2)**: Lägger till fullständiga kompressorkartor, turbininerti ($J_t \dot{\omega}_t = T_t - T_c$), dynamisk laddluftsfyllning (manifold filling-and-emptying) och redigerbara 2D/3D ECU-kartor.
* **Level 3 — Crank Angle Simulation (Valfri, senare fas)**: 0D enkelzon Wiebe-värmeutveckling integrerad per vevaxelgrad ($d\theta = 1^\circ$) i separat Web Worker för detaljerade tryckkurvor $p(\theta)$ utan att påverka grundspelets bildfrekvens.

## 4. PWA & Offlinestrategi

* Genereras vid bygge via `vite-plugin-pwa` (Workbox `generateSW`, `clientsClaim: true`, `skipWaiting: true`).
* Samtliga JS-, CSS-, HTML-, Web Worker-, SVG- och PNG-filer precachas lokalt.
* Inga externa typsnitt (Google Fonts) eller externa API-anrop krävs; typografin använder systemets inbyggda precisionssnitt (`SF Pro Display`/`SF Mono` på iPadOS, `Segoe UI`/`Cascadia Mono` på Windows 11).
