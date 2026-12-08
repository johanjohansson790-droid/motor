# ARCHITECTURE.md — Engine Works Systemarkitektur (`v0.5.0`)

## 1. Övergripande systemindelning (15 system)

Engine Works är strukturerat i 15 tydligt åtskilda ansvarsområden där **`v0.5.0` (Helhetslyft ovanpå Fas 1–4)** levererar komplett Level 1 + Level 2 fysik med noll "free-lunch sliders", valfri Level 3+ 0D Wiebe+-förbränning, kollisionsfri instanserad Three.js WebGL 2 3D-visualisering, offline crank-angle `AudioWorklet`-syntes, 20 Hz tungfordonssimulering med frakt-KPI:er, deterministisk Palmgren-Miner / Arrhenius / Coffin-Manson-hållbarhet, route-level koddelning och komprimerad atomisk IndexedDB v2:

| System | Plats i kodbasen | Status i `v0.5.0` |
| :--- | :--- | :--- |
| **1. Simulation Core** | `src/sim/types.ts`, `src/sim/constants.ts`, `src/sim/index.ts` | Implementerad (strict SI, deterministisk, Level 1–3+, noll UI-beroenden, direkt subpath-import i UI) |
| **2. Engine Design System** | `src/sim/design/geometry.ts`, `src/sim/presets/referenceEngines.ts` | Implementerad (alla 9 motortyper inkl. **analytisk 9-layouts vevharmonisk balans** & balansaxlar, **8 HD-referensmotorer**, slät mass-/inertiskalning, `hasOwnKey`-sanering) |
| **3. Thermodynamic Model** | `src/sim/thermodynamics/cycleModel.ts`, `wiebeTypes.ts`, `wiebeLevel3.ts` | Implementerad ($C^1$-kamandning, kraftturbin `compound_turbo`, HP railpump-/IC-$\Delta p$-/fläkt-/sidotrycks-FMEP, 4-stegs sekant-/bisektions-torque-limit + **Level 3+ 0D Wiebe+** med RK4 `motoredPressurePa`, Eng RI, Livengood-Wu knackintegral & VEB+ dekompression) |
| **4. Combustion Model** | `src/sim/combustion/fuelModel.ts` | Implementerad (**6 bränslen** inkl. $\text{H}_2$-ICE PFI/DI, kallväggsförångning $< 323\text{ K}$, HPDI låglastpilot & `pistonTempK`-kopplad knack/förtändning) |
| **5. Turbocharger Model** | `src/sim/turbo/turboModel.ts`, `src/sim/turbo/compressorMap.ts` | Implementerad Level 2 (syntetisk karta, 6 topologier, `0,00 %` $\text{H}_2$-paritet, Stodola dynamiskt pre-turbinmottryck, VGT PI-skovlar & massbevarande `secondaryTurboOmegaRadS`) |
| **6. Thermal Management** | `src/sim/thermal/thermalModel.ts` | Implementerad Level 2 (skalat 8-noders nätverk $(V_d/0.0128)^{2/3} \cdot k_{\text{mat}} \cdot f_{\text{jet}}$, semi-implicit integration, `vehicleSpeedMs` ram-air & heat-soak-återkoppling) |
| **7. ECU System** | `src/sim/ecu/ecuModel.ts`, `src/sim/ecu/ecuMaps.ts` | Implementerad Level 2 (`< 0,6 %` stock-paritet, bilinjära 8×6 2D-kartor, 1D-kurvor, `sanitizeEcuCalibration`, termisk derating) |
| **8. Dynamometer & Durability** | `src/sim/dyno/dynamometer.ts`, `bsfcMap.ts`, `src/sim/durability/{durabilityTypes,wearModel,durabilityTest}.ts`, `src/sim/worker/*` | Implementerad (`dt = 10 ms`, sluten PI-absorber, `engineBrakeType`, 0 rpm startvevning, 11 testlägen inkl. `durability_test` + **Coffin-Manson LCF** + **8-reglages B10-känslighetsrådgivare**, dynamic `simClient` single-flight slots) |
| **9. Vehicle Simulation** | `src/sim/vehicle/{vehicleTypes,drivetrain,routes,vehicleSim,vehicleExport,gradeCheck}.ts` | Implementerad (20 Hz tunglastbil 40 t / 64 t / 74 t / Custom, payload-koppling, **frakt-KPI:er `g CO₂/(t·km)`**, motvind, farthållargräns, `0–50/0–80/40–80 km/h`, ISA-höjdtemperatur & växelmedveten `evaluateGearAwareGrade`) |
| **10. Audio Engine** | `src/sim/audio/audioParams.ts`, `src/audio/ProceduralEngineAudio.ts`, `src/components/AudioControlBar.tsx` | Implementerad (**100 % offline inline-Blob crank-angle `AudioWorkletProcessor`** + `PeriodicWave`-fallback, 3-bands formant-EQ, `Exterior/Cab`, startvevning, BOV-flutter, AMT-växling, peak-limiter, iPadOS `'interrupted'`-återhämtning & live FFT/Oscilloskop) |
| **11. 2D/3D Renderer & Charts** | `src/sim/visual/visualModel.ts`, `src/renderer/three/*`, `src/components/charts/{chartUtils,PerformanceCharts,CompressorMapChart,BsfcContourChart,WiebeCharts,VehicleCharts}.tsx`, `EngineCrossSectionCanvas.tsx`, `DurabilityPanel.tsx` | Implementerad (kollisionsfri 9×6 parametrisk Three.js 3D med `InstancedMesh` `<= 88` draw calls på V12, 2 PBR `CanvasTexture`, live EGT-glöd, Z-klippning, **Tap-to-Inspect** 9 delsystem, 380 ms kameralerp, 5 lägen + WCAG-fokuserade touch-/tangentbordsskrubbade SVG-grafer) |
| **12. Career System** | `src/sim/challenges/challenges.ts`, `futureSystems.ts` | **10 Engineering Challenges** (rättvis fast väglast & `evaluateGearAwareGrade`, filter/medaljsummering); Career Mode 1980–2050 i Fas 5 |
| **13. Economy System** | `src/sim/design/geometry.ts` (`estimatedCostEur`), `futureSystems.ts` | Byggkostnadsmodell (inkl. IC, balansaxel, efterbehandling & $\text{H}_2$-DI); kontrakt/marknad/fabriker i Fas 5 |
| **14. Save Management** | `src/storage/database.ts`, `src/utils/download.ts` | Implementerad **komprimerad & atomisk IndexedDB v2** (singleton-anslutning, `compactDynoRun` `<= 200` toppbevarande punkter `−56,7 %`, atomisk 1-transaktions `importFullBackup`, `getStorageEstimate()`) |
| **15. UI Layer, Shortcuts & i18n** | `src/App.tsx`, `src/views/*` (9 `React.lazy` + 1 eager), `src/components/{ErrorBoundary,KeyboardHelpModal,...}`, `src/hooks/useGlobalShortcuts.ts`, `src/utils/units.ts`, `src/i18n/*` | Implementerad (**10 vyer**, global `ErrorBoundary`, `Alt+1..9,0` / `Ctrl+S` / `?` kortkommandon, 100 % rekursiv SV/EN-paritet, `hk/kW` + `bar/MPa` överallt, OLED Touch-first `≥ 44×44 px`, WCAG `:focus-visible`) |

---

## 2. Tråd-, Koddelnings- & Dataflödesarkitektur (`v0.5.0`)

```text
[ErrorBoundary (OLED: Reload | Export Backup JSON | 2-tap Safe Reset)]
  └── [React UI Shell (index-*.js: 261 kB + react-vendor: 218 kB)]
        ├── Eager: HomeView (Command Center) + Topbar + Nav + useGlobalShortcuts + KeyboardHelpModal
        ├── Lazy (React.lazy + <Suspense>, 9 route-split chunks; idle prefetch för Designer):
        │     Designer (36 kB) | 3D Studio (30 kB) | ECU (31 kB) | Library (15 kB)
        │     Dyno Lab (44 kB) | Vehicle (48 kB) | Compare (20 kB) | Challenges (9.6 kB) | Settings (7.7 kB)
        ├── Dynamic simClient.ts (0 statiska src/sim-importer; single-flight slots <= 1 active + <= 1 pending)
        │     └── [Web Worker: simWorker-*.js (148 kB, bounded <= 2 auto-restart)]
        │           ├── dyno_test (10 ms) + wearDelta
        │           ├── bsfc_map (19×14 grid)
        │           ├── durability_test (10 h–10 000 h + Coffin-Manson LCF)
        │           ├── durability_sensitivity (8-lever B10 advisor, < 40 ms)
        │           ├── vehicle_test (20 Hz + freight KPIs + wearDelta)
        │           ├── evaluate_challenge (cache + async worker)
        │           └── wiebe_cycle (opt-in 1° CA 720° RK4 + motored + RI + knock)
        │     (Node/no-Worker fallback: dynamisk `await import(...)` till enskilda solver-chunkar)
        ├── 3D Engine (Lazy three-vendor: 581 kB + EngineScene3D: 40 kB)
        │     └── Three.js WebGL 2 (InstancedMesh <= 88 draw calls, Z-clip, Raycaster Tap-to-Inspect)
        ├── Crank-Angle Procedural Audio (100% offline inline-Blob AudioWorklet + PeriodicWave fallback)
        │     └── 3-band formant EQ -> Exterior/Cab -> Peak Limiter -> AnalyserNode (FFT/OSC)
        ├── Persistence (Singleton IndexedDB v2: 6 stores, compactDynoRun, atomic 1-tx import)
        └── Offline Assets (Workbox sw.js: 35 unika precache-poster, 0 dubletter)
```

---

## 3. Navigationskarta (10 vyer, `Alt+1..9,0`, OLED sidopanel utan hover-krav)

På skärmbredder `<= 1120 px` kollapsar sidopanelen till en kompakt `86 px` ikon- + `10 px` mikroetikett-list (`min-height: 46 px`) så att samtliga 10 vyer förblir identifierbara utan hover.

| Kortkommando | Vy-ID (`AppView`) | Laddning | Huvudfunktion i `v0.5.0` |
| :-: | :--- | :---: | :--- |
| `Alt+1` | `home` (`HomeView.tsx`) | Eager | **Command Center**: Aktiv motor, hälso-/B10-kort med 1-tryckshopp, utmaningsprogress (`X/10`), senaste dyno-/fordonskörningar & live 2D-CAD |
| `Alt+2` | `designer` (`EngineDesignerView.tsx`) | `React.lazy` *(idle prefetch)* | Parametrisk konstruktör, **Undo/Redo (50 steg)**, **Pin Baseline & Live Δ-piller**, klickbar **Limit Drill-Down**, **Instant B10**, 2D/3D Live & **Level 3+ Wiebe+** |
| `Alt+3` | `studio3d` (`Engine3DStudioView.tsx`) | `React.lazy` | Instanserad 3D-motor (`<= 88` draw calls), 5 lägen, **Z-klippning (`15–100 %`)**, **Tap-to-Inspect HUD (9 delsystem)**, **Starta/Veva**, `Exterior/Cab` & **FFT/OSC-skåp** |
| `Alt+4` | `ecu` (`EcuTuningView.tsx`) | `React.lazy` | `8 × 6` 2D/3D ECU-kartor, **Multi-cell (rad/kolumn/alla)**, **`Absolute \| Δ vs Stock`**, ärliga enhetssteg, Undo, 2-trycks Reset & **Projected B10 Δ-kort** |
| `Alt+5` | `library` (`EngineLibraryView.tsx`) | `React.lazy` | 8 HD-presets (cachat svep), **sökfält + källa/layout/bränsle-filter + sortering**, 2-trycks radering, snabbhopp 3D/Fordon & slitage-/renoveringsstatus |
| `Alt+6` | `dyno` (`DynoLabView.tsx`) | `React.lazy` | 11 dynolägen, **`VEB+ \| Avgasbroms`-växlare**, `240 s` uthållighet, diagnostikpiller (`crank`/`derate`/`torque lag`), **B10-Känslighetsrådgivare**, single-flight slots & 1× crank/BOV-ljud |
| `Alt+7` | `vehicle` (`VehicleTestView.tsx`) | `React.lazy` | 20 Hz fordonstest (100 % via `simClient` slot), **Motvind (`−20..+20 m/s`)**, **Farthållartak**, **Växlings-RPM-offset**, **12 KPI-kort** inkl. nyttolast, `g CO₂/(t·km)` & `0–50/0–80 km/h`, 1× AMT-växlingsljud |
| `Alt+8` | `compare` (`ComparisonView.tsx`) | `React.lazy` | 2–4 motorer, **6 överlagringsmått**, **Best-in-Row**-markeringar, specifik $\text{CO}_2$ & off-main-thread **Fas 2–4-benchmarkkort** (B10, turbolag, 40 t / 74 t / 64 t Alppass) |
| `Alt+9` | `challenges` (`ChallengesView.tsx`) | `React.lazy` | 10 utmaningar med **medalj- & progressremsa (`X/10`)**, filter (`Alla \| Ofärdiga \| Klarade`) & single-flight Web Worker-utvärdering |
| `Alt+0` | `settings` (`SettingsView.tsx`) | `React.lazy` | Enheter (`hk/kW`, `bar/MPa`), SV/EN, **IndexedDB-lagringsmätare**, **Web Worker-status**, **2-trycks rensa allt** (noll `window.confirm`), backup/restore & modelltransparens |

---

## 4. Simuleringsnivåer (Level 1 / 2 / 3+)

* **Level 1 — Fast Engineering Model (Aktiv)**: Kvasi-stationär medelvärdesmodell med $C^1$-kamandning, kraftturbins-compound, noll-free-lunch FMEP och kompressorkartkoppling (`< 1 ms`).
* **Level 2 — Advanced Dynamic Model (Aktiv)**: Fast tidsstegsintegrering av vevaxelinerti, Stodola-mottryck, dynamisk turboinerti ($J_{\text{tc}}\dot{\omega}_{\text{tc}}$), plenumfyllning, skalad 8-noders termik, 2D ECU-kartor, 2D BSFC, 20 Hz tungfordon och Palmgren-Miner / Arrhenius / Coffin-Manson B10-hållbarhet.
* **Level 3+ — Opt-in 0D Crank Angle Simulation (Aktiv)**: 0D enkelzons dubbel-/enkel-Wiebe + Woschni (`SAE 670931`) RK4-integrering vid `1° CA / 720°` i Web Worker med parallell RK4 motored-referens, Eng Ringing Intensity, Livengood-Wu knackintegral och VEB+ dekompressionsögla (0 ms FPS-tapp på Level 1/2; ej 1D gasdynamik/CFD).

---

## 5. `simClient` Single-Flight, Komprimerad Atomisk IndexedDB v2 & Offline-PWA

* **`simClient.ts` & `simWorker.ts`**: Zero static solver imports i `simClient.ts`; single-flight-slotkö (`<= 1 aktiv + <= 1 väntande` per slot som `designer-bsfc`, `designer-wiebe`, `dyno-run`, `dyno-sensitivity`, `vehicle-sim`, `compare-bench`, `challenge-eval`) med `SimAbortError`, `cancelSlot(slot)` och `AbortSignal`; begränsad automatisk Worker-omstart (`<= 2` försök) utan synkron huvudtråds-fallback på domänfel.
* **IndexedDB `engine-works-db` (`DB_VERSION = 2`)**: Singleton-cachad `IDBDatabase`-anslutning över 6 stores (`engines`, `dynoRuns`, `challengeResults`, `settings`, `engineWear`, `vehicleRuns`). `compactDynoRun()` strippar redundanta per-sampel `pvDiagram`/`limits` och toppbevarande nedsamplar till `<= 200` punkter (`1,34 MB → 580 kB`, `−56,7 %`). `importFullBackup()` för-sanerar samtliga 6 stores strikt och committar i **en enda atomisk multi-store `readwrite`-transaktion** (`schemaVersion: 1 | 2`).
* **Offline-PWA & Bundle-split (`vite.config.ts`)**: Workbox `generateSW` precachar samtliga **35 unika byggartefakter (`0` dubletter)** — inklusive alla 9 `React.lazy`-vyer, `react-vendor`, `three-vendor`, `simWorker` och dynamiska solver-chunkar — medan `AudioWorkletProcessor` laddas via inline `Blob` utan nätverksberoende.
