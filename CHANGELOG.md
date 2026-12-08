# CHANGELOG.md

Alla väsentliga ändringar i **Engine Works** dokumenteras här.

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
