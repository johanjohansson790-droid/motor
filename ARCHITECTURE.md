# ARCHITECTURE.md — Engine Works Systemarkitektur

## 1. Övergripande systemindelning (15 system)

Engine Works är strukturerat i 15 tydligt åtskilda ansvarsområden där Fas 1–4 (`v0.4.0`) levererar komplett Level 1 + Level 2 fysik, valfri Level 3 0D Wiebe-förbränning, parametrisk Three.js WebGL 2 3D-visualisering, procedurljud, 20 Hz tungfordonssimulering och deterministisk Palmgren-Miner / Arrhenius-hållbarhet:

| System | Plats i kodbasen | Status i Fas 4 (`v0.4.0`) |
| :--- | :--- | :--- |
| **1. Simulation Core** | `src/sim/types.ts`, `src/sim/constants.ts`, `src/sim/index.ts` | Implementerad (strict SI, deterministisk, Level 1–3, noll UI-beroenden) |
| **2. Engine Design System** | `src/sim/design/geometry.ts`, `src/sim/presets/referenceEngines.ts` | Implementerad (alla 9 motortyper, **8 HD-referensmotorer** inkl. `NordicPower H13 H2-ICE`, `turboSizeFactor`) |
| **3. Thermodynamic Model** | `src/sim/thermodynamics/cycleModel.ts`, `wiebeTypes.ts`, `wiebeLevel3.ts` | Implementerad (CI + SI Dual-cykel, Chen-Flynn + oljeviskositet, VEB+ override + **valfri Level 3 1° CA 0D Wiebe + Woschni RK4**) |
| **4. Combustion Model** | `src/sim/combustion/fuelModel.ts` | Implementerad (**6 bränslen**: Diesel, HPDI LNG, Bensin 98, E85, CNG + **Vätgas $\text{H}_2$-ICE PFI/DI** med förtändnings-/baktändningsindex) |
| **5. Turbocharger Model** | `src/sim/turbo/turboModel.ts`, `src/sim/turbo/compressorMap.ts` | Implementerad Level 2 (syntetisk karta, 6 topologier, surge/choke/overspeed, $J_{\text{tc}}\dot{\omega}_{\text{tc}}$ & plenum) |
| **6. Thermal Management** | `src/sim/thermal/thermalModel.ts` | Implementerad Level 2 (8-noders termiskt nätverk + kalloljeviskositet + motorbroms-kompressionsvärme) |
| **7. ECU System** | `src/sim/ecu/ecuModel.ts`, `src/sim/ecu/ecuMaps.ts` | Implementerad Level 2 (bilinjära 8×6 2D-kartor, 1D-kurvor, $\text{H}_2$-kvalitetsreglering, termisk derating) |
| **8. Dynamometer & Durability** | `src/sim/dyno/dynamometer.ts`, `bsfcMap.ts`, `src/sim/durability/{durabilityTypes,wearModel,durabilityTest}.ts`, `src/sim/worker/*` | Implementerad Fas 4 (`dt = 10 ms`, **11 testlägen** inkl. `durability_test`, tvåstegs 10 h–10 000 h Palmgren-Miner/Arrhenius B10, 2D BSFC, 1× ljud, CSV/JSON v2) |
| **9. Vehicle Simulation** | `src/sim/vehicle/{vehicleTypes,drivetrain,routes,vehicleSim,vehicleExport,gradeCheck}.ts` | Implementerad Fas 4 (20 Hz longitudinell tunglastbil 40 t / 64 t / 74 t / Custom, 3 växellådor 12–16 vxl, 4 vägprofiler, VEB+ vs. färdbromstermik & fading, CSV/JSON v3) |
| **10. Audio Engine** | `src/sim/audio/audioParams.ts`, `src/audio/ProceduralEngineAudio.ts` | Implementerad Fas 3–4 (Web Audio realtidssyntes: I6 vs. V8, diesel, SI-knack, $\text{H}_2$-ultramager karaktär, turbo, surge, VEB-bark; kopplad i 3D Studio, Dyno 1× & Fordonstest 1×) |
| **11. 2D/3D Renderer & Charts** | `src/sim/visual/visualModel.ts`, `src/renderer/three/*`, `EngineCrossSectionCanvas.tsx`, `EcuSurface3DCanvas.tsx`, `WiebeCharts.tsx`, `VehicleCharts.tsx`, `DurabilityPanel.tsx` | Implementerad Fas 3–4 (Parametrisk Three.js WebGL 2 3D-motor med **5 lägen**: Monterad, Genomskärning, Sprängskiss, Termisk vy, **Slitagevy (`wear`)** + 2D CAD-fallback + touch-grafer) |
| **12. Career System** | `src/sim/challenges/challenges.ts`, `futureSystems.ts` | **10 Engineering Challenges** (inkl. EU 40 t Eco-Loop & 64 t Alppass VEB+); Career Mode 1980–2050 i Fas 5 |
| **13. Economy System** | `src/sim/design/geometry.ts` (`estimatedCostEur`), `futureSystems.ts` | Byggkostnadsmodell (inkl. $\text{H}_2$-DI-hårdvara) i Fas 1–4; kontrakt/marknad/fabriker i Fas 5 |
| **14. Save Management** | `src/storage/database.ts` | Implementerad **IndexedDB v2** (`engines`, `dynoRuns`, `challengeResults`, `settings`, **`engineWear`**, **`vehicleRuns`**) + `schemaVersion: 1 \| 2` JSON backup/restore |
| **15. UI Layer & i18n** | `src/views/*` (inkl. `VehicleTestView.tsx`), `src/components/*`, `src/styles/*`, `src/i18n/*` | Implementerad (**10 vyer**, OLED Touch-first $\ge 44\text{ px}$, SV/EN, PWA offline) |

## 2. Tråd- och dataflödesarkitektur

```text
[React UI Layer (60–120 Hz, 10 vyer)]
     │
     ├── Instant WOT Sweep & ECU Delta ────► [src/sim/thermodynamics/cycleModel.ts] (< 1 ms)
     ├── Async Worker Compute ─────────────► [Web Worker: simWorker.ts]
     │     ├── Dyno Test (10 ms) + Wear ───► [dynamometer.ts + wearModel.ts]
     │     ├── 2D BSFC Contour Grid ───────► [bsfcMap.ts]
     │     ├── Durability B10 (10h–10kh) ──► [durabilityTest.ts] (< 15 ms)
     │     ├── Vehicle Run (20 Hz, 12–20km)► [vehicleSim.ts + wearModel.ts] (~25–55 ms)
     │     └── Opt-in Level 3 0D Wiebe ────► [wiebeLevel3.ts] (~1 ms, 1° CA / 720°)
     ├── 3D Engine (Lazy three-vendor) ────► [Three.js WebGL 2] ◄── visualModel.ts (inkl. wear-färg)
     ├── Procedural Sound Engine ──────────► [Web Audio API] ◄── audioParams.ts (3D / Dyno / Vehicle)
     ├── Persistence (IndexedDB v2) ───────► [engine-works-db: 6 stores]
     └── Offline Assets ───────────────────► [Workbox Service Worker (sw.js)]
```

## 3. Navigationskarta (10 vyer, OLED sidopanel `636 px` höjd)

| # | Vy-ID (`AppView`) | Komponent | Huvudfunktion |
| :-: | :--- | :--- | :--- |
| 1 | `home` | `HomeView.tsx` | Översikt, snabbstart, status & aktiv motor |
| 2 | `designer` | `EngineDesignerView.tsx` | Parametrisk motorkonstruktör, 6 bränslen, 2D CAD / 3D Live & **Level 1 / Level 3 0D Wiebe** (`WiebeCharts.tsx`) |
| 3 | `studio3d` | `Engine3DStudioView.tsx` | Interaktiv 3D-motor (5 lägen inkl. `wear`), live-bänk & procedurljud |
| 4 | `ecu` | `EcuTuningView.tsx` | `8 × 6` 2D/3D ECU-kartor, 1D-kurvor, $\text{H}_2$-lambda & termisk derating |
| 5 | `library` | `EngineLibraryView.tsx` | 8 HD-referensmotorer, sparade motorer & ihållande **slitage-/renoveringsstatus** |
| 6 | `dyno` | `DynoLabView.tsx` | 11 dynolägen (inkl. `durability_test`), 2D BSFC, **Hållbarhetslabb (`DurabilityPanel.tsx`)**, 0D Wiebe-snapshot & 1× ljud |
| 7 | `vehicle` | `VehicleTestView.tsx` | **Fordonstest (Fas 4)**: 40 t / 64 t / 74 t / Custom, 3 växellådor, 4 vägprofiler, VEB+ vs. färdbroms, 4 grafer (`VehicleCharts.tsx`) & 1× ljud |
| 8 | `compare` | `ComparisonView.tsx` | Sid-vid-sid-jämförelse av 2–4 motorer |
| 9 | `challenges` | `ChallengesView.tsx` | 10 flerkriterie-utmaningar (inkl. EU 40 t Eco-Loop & 64 t Alppass VEB+) |
| 10 | `settings` | `SettingsView.tsx` | Enheter, SV/EN, IndexedDB v2 JSON backup/restore (`schemaVersion: 1 \| 2`), GPU-status & modelltransparens |

## 4. Simuleringsnivåer (Level 1 / 2 / 3)

* **Level 1 — Fast Engineering Model (Aktiv)**: Kvasi-stationär medelvärdesmodell med 2-stegs kompressorkartkoppling (`< 1 ms`).
* **Level 2 — Advanced Dynamic Model (Aktiv)**: Fast tidsstegsintegrering av vevaxelinerti, dynamisk turboinerti ($J_{\text{tc}}\dot{\omega}_{\text{tc}}$), plenumfyllning, 8-noders termik, 2D ECU-kartor, 2D BSFC-konturkarta, 20 Hz tungfordonsdynamik och Palmgren-Miner / Arrhenius-hållbarhet.
* **Level 3 — Opt-in 0D Crank Angle Simulation (Aktiv i Fas 4)**: 0D enkelzons dubbel-/enkel-Wiebe + Woschni (`SAE 670931`) RK4-integrering vid `1° CA` över `720°` i Web Worker (0 ms FPS-påverkan på Level 1/2; ej 1D gasdynamik/CFD).

## 5. IndexedDB v2 & PWA-offlinestrategi

* **IndexedDB `engine-works-db` (`DB_VERSION = 2`)**: 6 object stores — `engines`, `dynoRuns`, `challengeResults`, `settings`, **`engineWear`** (`keyPath: 'engineId'`) och **`vehicleRuns`** (`keyPath: 'id'`, max 320–400 komprimerade telemetripunkter). `importFullBackup()` stöder både Fas 1–3 (`schemaVersion: 1`) och Fas 4 (`schemaVersion: 2`).
* **Offline-PWA**: Genereras vid bygge via `vite-plugin-pwa` (Workbox `generateSW`, `clientsClaim: true`, `skipWaiting: true`). `three` laddas som en separat lazy `three-vendor`-chunk som precachas lokalt av Service Worker tillsammans med Web Workern. Inga externa `.glb`-modeller, ljudfiler eller typsnitt krävs.

