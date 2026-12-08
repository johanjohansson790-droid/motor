# CHANGELOG.md

Alla väsentliga ändringar i **Engine Works** dokumenteras här.

## [0.5.0] — 2026-12-08 (Helhetslyft — Fysikprecision, AAA-3D & AudioWorklet, Power-User UX & Bundle-split)

### Del 1 — Fysikparitet, i18n/WCAG, Grafer, Bundle-split & Atomisk Lagring
* **Fysik- & ECU-paritet (`constants.ts`, `cycleModel.ts`, `turboModel.ts`, `compressorMap.ts`, `ecuMaps.ts`, `dynamometer.ts`)**:
  * Ersatte kamprofilens styckvisa brytpunkter med **$C^1$-slät asymmetrisk Gaussisk kamandning** (`0,16–0,34 %` max 15 rpm-steg vs. gamla `−8,8 %/+13,3 %`-klippor) och ventilöverlappskänslighet mot `backpressureRatio`.
  * Uppgraderade ECU-momentbegränsaren till en 4-stegs klamrad sekant-/bisektionslösare (`0,043 %` noggrannhet @ `1 800 Nm`, 1:a huvudsatsen `0`) och bakade in CI-railskalning samt $\text{H}_2$-`powerKneeRpm` i standardkartorna → **`< 0,6 %` stock-vs-ECU-paritet** (`0,54 %` moment / `0,59 %` boost) över alla 8 presets.
  * Kopplade $\text{H}_2$-kvalitetsreglering, verklig $\eta_v$ och förångningskylning direkt in i kompressorkartan (**`0,00 %`** $\text{H}_2$ delast-luftflödesavvikelse, åtgärdade `−32,4 %`), införde Stodola dynamiskt pre-turbinmottryck, massbevarande `secondaryTurboOmegaRadS` för `sequential_turbo` samt **fysikalisk nedströms kraftturbin** för `compound_turbo`.
  * Uppgraderade Dyno Lab-lägena med sluten PI-absorber på `constant_torque`/`constant_power`, valbar `engineBrakeType` (`veb_plus` vs. `exhaust_brake`), 0 rpm startmotorvevning på `cold_start`/`warm_start`, `240 s` uthållighets-derating och `torqueRiseTime10To90S`.
* **Route-Level Bundle-split, Dynamic `simClient` & Atomisk IndexedDB (`vite.config.ts`, `App.tsx`, `simClient.ts`, `database.ts`, `ErrorBoundary.tsx`)**:
  * `React.lazy`-delade 9 sekundära vyer (endast `HomeView` eager + idle prefetch för Konstruktören), delade ut `react-vendor` (`218 kB`) + `three-vendor` (`581 kB`) och tog bort alla statiska solver-importer ur `simClient.ts` → entry-chunken `index-*.js` minskade från **`666 kB` → `261 kB`** (`−60,8 %`), med **`35` unika precache-poster (`0` dubletter)** i `dist/sw.js`.
  * Lade till single-flight Worker-slots (`<= 1 aktiv + <= 1 väntande`, `SimAbortError`, `cancelSlot`, begränsad `<= 2` kraschomstart), singleton-cachad IndexedDB v2 med `compactDynoRun` (`1,34 MB → 580 kB`, `−56,7 %` förlustfri toppbevarande), **atomisk 1-transaktions `importFullBackup`**, `getStorageEstimate()` samt global OLED `ErrorBoundary`.
* **100 % SV/EN-Paritet, Enhetskonsistens, WCAG-Fokus & Grafer (`src/i18n/*`, `src/utils/units.ts`, `src/styles/*`, `src/components/charts/*`)**:
  * Enade samtliga grafer, toasts, 8 preset-beskrivningar och vyer på `dict` + `units.ts` (`hk/kW`, `bar/MPa`), åtgärdade Rules-of-Hooks i `WiebeCharts`, rensade all lila/neonfärg till industriell teal/rose, höjde `.range-input` till `44 px`, införde cyan `:focus-visible`, kompakta `86 px` nav-etiketter vid `<= 1120 px` samt pointer-capture + tangentbordsskrubbning i alla SVG-grafer.

### Del 2 — AAA Instanserad 3D-Motor & Offline Crank-Angle AudioWorklet
* **Kollisionsfri 9×6 Parametrisk 3D-Motor (`visualModel.ts`, `engineBuilder.ts`, `EngineScene3D.tsx`, `EngineCrossSectionCanvas.tsx`)**:
  * Korrigerade `conRodAngleRad`-låsning och garanterade kollisionsfri montering för samtliga $9 \times 6$ layout-/laddningskombinationer (plus Boxer-4) @ `turboSizeFactor = 1.55`, inklusive ren bakmonterad kraftturbin på `compound_turbo`.
  * Införde `InstancedMesh`-batching, `CatmullRomCurve3`-grenrör, finnad laddluftkylare, dynamiska ventilfjädrar, 2 procedurella `256×256` PBR-texturer → **V12 4V Twin-Turbo = `88` draw calls** (`−75 %` mot `~350`).
  * Lade till live EGT-svartkroppsglöd, bränslespecifika flammfärger, hårdvaruaccelerad **Z-klippning (`15–100 %`)**, **Tap-to-Inspect HUD** över 9 delsystem (`THREE.Raycaster`), ~380 ms kameralerp samt synkad 2D CAD med V-/Boxer-fix, ventilfjädrar och telemetriöverlagring.
* **Offline Crank-Angle `AudioWorkletProcessor` (`audioParams.ts`, `ProceduralEngineAudio.ts`, `AudioControlBar.tsx`)**:
  * Byggde 100 % offline inline-Blob `AudioWorkletProcessor` (`engine-crank-synth`) med `30 ms` crossfade från `PeriodicWave` + dual-bank AM-fallback och sanna vevaxelvinklar (`buildFiringEventsDeg`: ojämn 90° V8 `[90,180,180,270]`, 120° I6, Boxer, I5, V10).
  * Lade till 3-bands avgasformant-EQ, **`Exterior | Cab`-perspektiv**, **24 V startmotorvevning (`CRANKING` → `catch_fire`)**, **wastegate lift-off-flutter (`BOV FLUTTER`)**, **AMT-växlingsavbrott/pys (`AMT SHIFT`)**, peak-limiter, iPadOS Safari `'interrupted'`-återhämtning samt live **FFT/Oscilloskop**-panel.

### Del 3 — Skalad Termik, Noll "Free-Lunch", Level 3+ Wiebe+, Coffin-Manson LCF & Frakt-KPI:er
* **Skalad 8-Noders Termik & Noll "Free-Lunch Sliders" (`thermalModel.ts`, `cycleModel.ts`, `geometry.ts`, `fuelModel.ts`)**:
  * Skalade alla 6 interna konduktanser med $(V_d/0.0128)^{2/3} \cdot k_{\text{mat}} \cdot f_{\text{jet}}$ (`high_pressure_hd = 1.25×`), semi-implicit noduppdatering och fartvindskylning (`vehicleSpeedMs`) → kolvkrona `218 °C` (`1.4 L Al I3`), `~259 °C` (`12.8 L HD-13`) och `297 °C` (`24 L V12`).
  * Införde verkliga motvikter i FMEP/flöde: laddluftkylarens $\Delta p_{\text{ic}}$ (`6–14 kPa`), exakt hydrauliskt HP railpumps-FMEP, $\text{RPM}^2$-vattenpump + viskofläkt ($> 92^\circ\text{C}$), `variable_displacement`-avlastning, vevstaks-sidotrycks-FMEP, 9-layouts analytisk vevharmonisk balans (balansaxlar på `I3`/`I4`/`V6`), kallväggsanrikning ($< 323\text{ K}$) och termisk återkoppling (`chargeAirTempK` → densitet, `pistonTempK` → knack/förtändning).
* **Level 3+ Wiebe+ (`wiebeLevel3.ts`), Hållbarhet+ (`durabilityTest.ts`, `wearModel.ts`) & Fordon+ (`vehicleSim.ts`, `gradeCheck.ts`, `challenges.ts`)**:
  * Wiebe+: Level-1-förankrad `trappedMassKg`, sammansättningsberoende $c_v(T,\phi,x_b)$ (1:a huvudsatsen $\sim 10^{-16}\text{–}10^{-15}$), parallell RK4 `motoredPressurePa`, **Eng Ringing Intensity**, **Livengood-Wu knackintegral**, cam-kopplad `ivcDeg`/`evoDeg` och **VEB+ dekompressionsögla (`8,54 bar` PMEP)**.
  * Hållbarhet+: **Coffin-Manson termisk LCF** (Al-topp `> 3×` CGI i `thermal_shock`), 9-punkts `peak_torque`-sökning, `rodRatioLambda`-kjolslitage, V-bank `1.06×`, samt **8-reglages deterministisk B10-Känslighetsrådgivare** i Web Worker (`< 40 ms`). Alla 8 referensmotorer håller rated `B10 > 10 800 h` (`10 852–22 519 h`).
  * Fordon+: Nyttolastkoppling mot motorvikt, **frakt-KPI:er (`g CO₂/(t·km)`, `L/(100 t·km)`)**, motvind (`headwindMs`), farthållargräns, växlings-offset, `0–50/0–80/40–80 km/h`, `roadEnergyClosureError < 0.005`, ISA-höjdtemperatur samt växelmedveten **`evaluateGearAwareGrade`** (`±0,44 km/h` mot 20 Hz `vehicleSim.ts`).

### Del 4 — Power-User UX, Kortkommandon, Tester & Dokumentation
* **Power-User Arbetsflöden (`src/views/*`, `useGlobalShortcuts.ts`, `KeyboardHelpModal.tsx`)**:
  * **Home Command Center** (hälso-/B10-kort, utmaningsprogress, snabbhopp), **Designer** (50-stegs Undo/Redo, Pin Baseline, live Δ-piller, Limit Drill-Down, Instant B10), **ECU Tuning** (multi-cell rad/kolumn/alla, `Absolute | Δ vs Stock`, ärliga enhetssteg, Undo, `Projected B10 Δ`), **3D Studio** (Z-klippning, Tap-to-Inspect HUD, Starta/Veva, FFT/OSC), **Dyno Lab** (`VEB+ | Avgasbroms`, diagnostikpiller, B10-känslighetstabell), **Fordonstest** (motvind, farthållartak, växlings-offset, 12 KPI-kort), **Jämförelse** (6 grafer, Best-in-Row & Fas 2–4-benchmarkkort), **Bibliotek** (sök/filter/sortering), **Inställningar** (2-trycks rensa allt utan `window.confirm`, lagringsmätare, Worker-status) samt globala kortkommandon (`Alt+1..9,0`, `Ctrl/Cmd+S`, `?`).
* **Tester & Dokumentation**: Utökad till **20 Vitest-sviter (`143` tester)** inkl. `i18nParity.test.ts`, `units.test.ts`, `simClient.test.ts` och `gradeCheck.test.ts`; utökad Playwright E2E-svit (inkl. offline lazy-views & v0.5.0-arbetsflöden); samt **`ADR-008`** och uppdaterad dokumentationssvit.

---

## [0.4.1] — 2026-12-08 (Härdning & Dataintegritet inför Fas 5)

### Åtgärdat (6 revisionsfynd från v0.4.0)
* **Unika körnings-ID:n & full historik i Fordonstest och Dyno Lab (`vehicleSim.ts`, `VehicleTestView.tsx`, `DynoLabView.tsx`)**:
  * Standard-ID för fordonskörningar inkluderar nu `config.id` och `createdAt` (med UI-sekvensräknare `runSeqRef` och bibehållen `options?.runId`-determinism) så att körningar med olika motorer på samma vägprofil aldrig skriver över varandra i IndexedDB.
  * Tog bort `.slice(0, 6)`-trunkering i listorna över sparade körningar och ersatte med scrollbara listor (`maxHeight: 280 px`) så att hela körhistoriken är åtkomlig.
* **Backup-import synkroniserar aktiv motor i hela UI:t (`database.ts`, `App.tsx`)**:
  * `importFullBackup` returnerar nu `importedEngineIds`, och `handleImportBackup` laddar om alla lagringsutrymmen parallellt, synkroniserar `activeEngine` direkt i Konstruktör, Topbar och ECU Tuning samt nollställer `hasUnsavedChanges` (även vid `handleClearAll`).
* **Hållbarhetslabbets B10-resultat sparas, exporteras och laddas om korrekt (`types.ts`, `durabilityTest.ts`, `DynoLabView.tsx`)**:
  * Lade till `durabilityResult` på `DynoTestRun` samt hjälpfunktionerna `durabilityTestResultToDynoRun`, `exportDurabilityTestToCsv` och `exportDurabilityTestToJson` (`schemaVersion: 2`, `mode: 'durability_test'`).
  * `#btn-dyno-save`, `#btn-dyno-csv` och `#btn-dyno-json` riktar sig nu mot det faktiskt visade B10-resultatet i hållbarhetskontext, och sparade `durability_test`-körningar återställer fullt B10- och horisonttillstånd vid omladdning.
* **Förhandsvisning i Fordonstest ackumulerar inte slitage (`App.tsx`, `VehicleTestView.tsx`)**:
  * `handleRunVehicleSim` separerar passiv förhandsvisning vid vybyte (`recordWear = false`) från explicit användarkörning via `#btn-vehicle-run` (`recordWear = true`), så att navigering till Fordonstest aldrig muterar motorns slitagehistorik.
* **Strikt separation mellan aktiv VEB-motorbroms och passiv drivlinjebromsning (`vehicleTypes.ts`, `vehicleSim.ts`, `VehicleCharts.tsx`)**:
  * Separerade aktiv VEB/avgasbroms (`isActiveEngineBraking`, `activeVebPowerW`) från passiv motordragning (`passiveEngineRetardingWorkJ`) och inkluderade `passiveEngineRetardingWorkJ` i `vebBrakingShare`-nämnaren och `VehicleEnergyChart` (*Passiv motorbroms*).
  * När VEB är **Av** rapporterar telemetri, grafer och summering exakt `0 %` VEB-andel och `0 kW` aktiv VEB-effekt utan att tappa energibalansens passiva retarding-term.
* **Asynkron Web Worker + cachelagrad utvärdering för fordonsutmaningar (`simWorker.ts`, `simClient.ts`, `ChallengesView.tsx`)**:
  * Lade till `evaluate_challenge` / `evaluate_challenge_result` i Web Worker (`simClient.evaluateChallengeAsync` med synkron Node/Vitest-fallback) och resultatcache (`evalCacheRef`) per `(challengeId, activeEngine)` så att utmaningskort aldrig blockerar huvudtråden och inlämning återanvänder cachat resultat utan dubbelkörning.

### Verktyg & Testinfrastruktur
* **`npm run typecheck` (`package.json`)**: Kontrollerar nu både `tsconfig.app.json` och `tsconfig.node.json` (`tsc -p tsconfig.app.json --noEmit && tsc -p tsconfig.node.json --noEmit`).
* **Portabel Playwright-konfiguration (`playwright.config.ts`, `tests/e2e/`)**: Ersatte hårdkodad `/usr/bin/google-chrome` med portabel detektering (`PLAYWRIGHT_CHROME_PATH` → system-Chrome/Chromium → Playwrights medföljande Chromium) och portabel skärmdumpssökväg.

---

## [0.4.0] — 2026-12-08 (Fas 4 — Fordonssimulering, Hållbarhetslabb, Vätgas & Level 3 0D Wiebe)

### Tillagt
* **Longitudinell Tungfordonssimulering (`src/sim/vehicle/`, `VehicleTestView.tsx`, `VehicleCharts.tsx`, ny 10:e huvudvy `Fordonstest`)**:
  * Deterministisk 20 Hz-simulering (`dtS = 0.05 s`) i Web Worker med exakt reflekterad rotationsinerti $m_{\text{eff}}(g)$, riktningsberoende drivlineverkningsgrad och noll dubbelräkning mot `cycleModel.ts`.
  * 4 fordonsklasser (`40 t EU`, `64 t Nordic`, `74 t HCT`, `Anpassad` 12–90 t), 3 växellådor (`12-vxl Direct`, `12-vxl Overdrive`, `16-vxl Split-Range`), slutväxlar (`2.31–3.73`), 3 växlingsstrategier (`Eco`, `Balanced`, `Power`) och 4 vägprofiler (`eu_highway_ecoloop`, `nordic_timber_hct`, `alpine_pass_veb`, `regional_distribution`).
  * Prioriterad VEB+ kompressionsbroms (`12.8 bar` 4V CI PMEP) mot klumpad termisk färdbroms-ODE ($C_{\text{brk}} = 36\,480 \cdot N_{\text{axles}}\text{ J/K}$) med bromsfading $> 450^\circ\text{C}$, 4 touch-skrubbade SVG-grafer, 1× procedurljuduppspelning samt 28-kolumners CSV & JSON (`schemaVersion: 3`) export.
* **Kumulativt Slitage & Hållbarhetslabb (`src/sim/durability/`, `DurabilityPanel.tsx`)**:
  * Ren nedströms deterministisk Palmgren-Miner / Arrhenius-modell (utan slump och utan magiska momentmultiplikatorer) över 5 delsystem (`bearings`, `pistons`, `headGasket`, `turbo`, `valvetrain`) och 16 fysikaliska grundorsaker (`FailureRootCauseId`).
  * Nytt 11:e dynoläge **`durability_test`** (tvåstegs 10 h / 100 h / 1 000 h / 10 000 h B10-lösare i Web Worker på ~9 ms), ny 6:e dynoflik (`Hållbarhet`), kopplad slitageackumulering från Dyno Lab och Fordonstest, 5:e 3D-visningsläge **`wear` (Slitagevy)** i `3D Studio`, samt ihållande slitage- och 2-trycks renoveringsstatus (`overhaulEngineWear`) i Motorbiblioteket.
* **Vätgas ($\text{H}_2$-ICE, PFI/DI) & 8:e Referensmotor (`fuelModel.ts`, `referenceEngines.ts`)**:
  * 6:e bränslet `hydrogen` ($Q_{\text{LHV}} = 120,0\text{ MJ/kg}$, $\text{AFR}_s = 34,3$, $\text{RON} = 130$, `0,0 g CO₂/kWh`, PFI molär luftundanträngning vs. DI $\ge 20\text{ bar}$, ultramager kvalitetsreglering $\lambda \in [1.3, 5.0]$, väggvärmemultiplikator `1.12×`, förtändnings-/baktändningsindex och skräddarsydd $\text{H}_2$-ljudformning).
  * Ny 8:e referensmotor **`NordicPower H13 H2-ICE`** (`ref-h13-h2`, 12,78 L I6, CR 11,5, 40 bar LP-DI, `322 kW / 2 131 Nm`, `71,9 g/kWh`, `0,0 g CO₂/kWh`) med transparent proviniens (`verified` / `estimated` / `calibrated`).
* **Valfri Level 3 0D Wiebe + Woschni RK4 (`src/sim/thermodynamics/wiebeLevel3.ts`, `WiebeCharts.tsx`)**:
  * Strikt valfri 1° CA 720°-lösare (`721` punkter) i Web Worker (0 ms FPS-påverkan på Level 1/2) med dubbel-Wiebe (CI) vs. enkel-Wiebe (SI), Woschni `SAE 670931`, gasväxlings-PMEP och icke-tautologiska 1:a huvudsatsen-residualer $\sim 10^{-15}$ över alla 6 bränslen.
  * Integrerad i Motorkonstruktörens `p–V & Kinematik`-flik (`p(θ) & HRR` + `p–V` Linear/Log-Log med Level 1-överlagring och ärlighetsbanner) samt som on-demand snapshot i Dyno Lab.
* **IndexedDB v2, 10 Utmaningar, Tester & Dokumentation**:
  * Non-destruktiv IndexedDB `DB_VERSION = 2` med `engineWear` + `vehicleRuns` och bakåtkompatibel `schemaVersion: 1 | 2` JSON backup/restore.
  * 2 nya ingenjörsutmaningar (#9 *EU 40 t Eco-Loop* och #10 *64 t Alppass VEB+*, totalt 10), utökad till **16 Vitest-sviter**, utökad Playwright E2E-svit (10 vyer, 6 bränslen, Level 3 Wiebe, 11 dynolägen, Fordonstest & offline-reload) samt `ADR-007`.

---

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
