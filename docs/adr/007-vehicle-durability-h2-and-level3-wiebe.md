# ADR-007: Longitudinell Fordonssimulering, Deterministisk Hållbarhet (B10), Vätgas (H₂-ICE), Valfri Level 3 0D Wiebe & IndexedDB v2

* **Datum**: 2026-12-08
* **Status**: Godkänd & Implementerad (Fas 4, `v0.4.0`)

## Kontext

Fas 4 utökar **Engine Works** från en ren provbänks- och 3D-simulator till ett komplett ingenjörslabb för tungtransport med fyra nya pelare: (1) full longitudinell tungfordonssimulering med växellådor, vägprofiler och bromstermik, (2) kumulativt komponentslitage och accelererade hållbarhetsprov (10 h–10 000 h), (3) vätgasdrift (`hydrogen`, PFI/DI) plus en valfri vevaxelvinkelupplöst Level 3 0D Wiebe-cykel, samt (4) bakåtkompatibel lagring för slitagehistorik och körningar. Samtliga beslut måste strikt följa `AGENTS.md`: ingen UI/DOM-koppling i `src/sim/`, strikta SI-enheter, noll magiska effektmultiplikatorer, noll dubbelräkning, bibehållen 1:a huvudsatsens energibalans ($< 10^{-6}$), bit-exakt determinism och vetenskaplig ärlighet (ej 1D CFD, ej 3D FEA).

## Beslut

### 1. 20 Hz Longitudinell Tungfordonssimulering & Termisk Färdbromsning (`src/sim/vehicle/`)
* **Fast tidssteg & Worker-exekvering**: `runVehicleSimulation()` integreras deterministiskt med fast $\Delta t = 0.05\text{ s}$ (`20 Hz`), medan turbodynamiken (`stepTurboDynamicState`) körs i två fasta delsteg à `0.025 s` för ovillkorlig stabilitet på små aggregat och det 8-noders termiska nätverket stegas i `0.05 s`. Hela 12–20 km körningar exekveras off-main-thread i `simWorker.ts` (~25–55 ms).
* **Exakt reflekterad rotationsinerti (inga magiska massfaktorer)**:
  $$m_{\text{eff}}(g) = m + \frac{J_{\text{wheels}}}{r_w^2} + \frac{J_{\text{driveline}} i_a^2}{r_w^2} + \phi_{\text{lock}} \frac{J_{\text{eng}} (i_g i_a)^2}{r_w^2}$$
  där $\phi_{\text{lock}} = 1$ vid låst koppling och $0$ vid slirande/öppen koppling (växling och igångkörning utan singularitet vid $v = 0$).
* **Riktningsberoende drivlineverkningsgrad & noll dubbelräkning mot `cycleModel.ts`**:
  * Vid drivning multipliceras hjulkraften med $\eta_{\text{dl}}(g) = \eta_{\text{trans}}(g)\cdot\eta_{\text{axle}}$; vid retardering (hjulen driver motorn) divideras retardationskraften med $\eta_{\text{dl}}(g)$ så att drivlinans kuggfriktion fysikaliskt hjälper till att bromsa.
  * `vehicleSim.ts` drar **endast** av chassihjälplast (`auxiliaryPowerW`, t.ex. generator/kompressor/HVAC), kopplingsslir, växel-/axelförluster, färdmotstånd och färdbromsvärme. Motorns egna vatten-/oljepumpar och ventiltågsfriktion ligger uteslutande i `cycleModel.ts` (`FMEP`), vilket eliminerar dubbelräkning.
* **Prioriterad VEB+ mot klumpad termisk färdbroms-ODE**:
  * Backwards-kompatibla overrides (`engineBrakeCommand ∈ [0, 1]`, `engineBrakeType: 'exhaust_brake' | 'veb_plus'`) i `cycleModel.ts` låter 4-ventils CI-motorer leverera fysikalisk kompressionsbromsning (`12.8 bar` PMEP vid rödmarkering, ~313–330 kW svänghjul på HD-13 och ~406 kW på HD-16) samtidigt som befintliga Fas 2-dynoresultat (`exhaust_brake`) förblir oförändrade.
  * Färdbromsen aktiveras strikt som Prioritet 2 för restbehovet och integreras som en klumpad gjutjärnstermisk kapacitans ($C_{\text{brk}} = 36\,480 \cdot N_{\text{axles}}\text{ J/K}$) med konvektion + strålning samt deterministisk bromsfading ovanför `450 °C` (linjärt ned till `0.35` vid `670 °C`).

### 2. Ren Nedströms Deterministisk Palmgren-Miner / Arrhenius-Hållbarhet & Tvåstegs B10-Lösare (`src/sim/durability/`)
* **Strikt nedströms observatör**: `src/sim/durability/wearModel.ts` tar emot `OperatingPointResult + ThermalNodesState + EngineConfig + GeometrySummary` och återkopplar aldrig magiska moment- eller effektmultiplikatorer till `cycleModel.ts`. Samtliga 1:a huvudsatsens invarianter ($< 10^{-6}$) förblir helt intakta.
* **Deterministiska skadehastigheter utan slump (`Math.random()` / `Date.now()` förbjudna)**: Palmgren-Miner S–N och Arrhenius termisk krypning beräknas i SI $[s^{-1}]$ för 5 delsystem (`bearings`, `pistons`, `headGasket`, `turbo` med strikt `0` för sugmotorer, samt `valvetrain`), kompletterat med deterministisk grundorsaksanalys (`FailureRootCauseId`, 16 fysikaliska orsaker).
* **Tvåstegs 10 h–10 000 h B10-lösare (`durabilityTest.ts`, 11:e dynoläget `durability_test`)**:
  1. *Steg 1*: Kör verklig `evaluateOperatingPoint` + `stepThermalState` + `stepTurboDynamicState` i fasta delsteg (`dtS = 0.05 s`) över profilens lastsegment (`rated_continuous`, `hd_long_haul`, `thermal_shock`, `peak_torque_lug`) tills temperaturer, oljetryck, turbo och knackning konvergerat.
  2. *Steg 2*: Integrerar cykelsnittade Palmgren-Miner-skadehastigheter över vald horisont (`10 h | 100 h | 1 000 h | 10 000 h`) med exakt analytisk skärningspunkt $t_{\text{fail}}$ (`~9 ms` för 10 000 h i Web Worker).
* **Vetenskaplig ärlighet**: Modellen märks uttryckligen i UI och dokumentation som deterministisk Palmgren-Miner/Arrhenius B10-ekvivalent — inte 3D FEA eller stokastisk Weibull-analys.

### 3. Vätgas H₂-ICE (PFI/DI) & Strikt Valfri Level 3 1° CA 720° 0D Wiebe + Woschni RK4
* **Vätgas (`FuelType = 'hydrogen'`)**:
  * Främjas till 6:e fullvärdiga bränslet (`LHV = 120.0 MJ/kg`, `AFR_s = 34.3`, `CO2 = 0.0 kg/kg`, `RON = 130`, `wallHeatLossMultiplier = 1.12` för kort ~0.64 mm flamsläckningsavstånd).
  * PFI vs. DI härleds rent ur befintlig `injectionPressurePa` utan schemabrott: $\ge 20\text{ bar}$ = DI efter IVC (`0 %` luftundanträngning, baktändningsskyddad); $< 20\text{ bar}$ = PFI med exakt molär undanträngning $y_{\text{H}_2}(\lambda) = 1/(1 + 2.387\lambda)$ och baktändningsfaktor $f_{\text{inj}} = 1.35$.
  * Kvalitetsreglerad ultramager drift ($\lambda \in [1.3, 5.0]$, minimal spjällstrypning endast $< 25\text{ \%}$ last) och ny 8:e referensmotor `NordicPower H13 H2-ICE` (`ref-h13-h2`) tillagd sist i `REFERENCE_ENGINES[7]` för att bevara befintliga array-index.
* **Strikt valfri Level 3 0D Wiebe + Woschni RK4 (`src/sim/thermodynamics/wiebeLevel3.ts`)**:
  * Integrerar en 0D enkelzons-ODE för tillståndsvektorn $[U, W_{\text{ind}}, Q_{\text{chem}}, Q_{\text{wall}}]$ med RK4 över `-180°..+180°` (och full 720°-gasväxling med `721` punkter vid 1° CA) via dubbel-Wiebe (CI) eller enkel-Wiebe (SI) och Woschni SAE 670931.
  * Exekveras **uteslutande på begäran** i Web Worker (`type: 'wiebe_cycle'`, ~1 ms) — anropas aldrig under Level 1/2-svep, Dyno-stegning eller 3D/Ljud-ramar (**0 ms FPS-påverkan**).
  * Märks explicit i UI och dokumentation som **0D enkelzons vevaxelvinkelupplöst modell — inte 1D gasdynamik eller 3D CFD**.

### 4. IndexedDB v2 (`engineWear` + `vehicleRuns`) & Bakåtkompatibel `schemaVersion: 1 | 2`
* **Icke-destruktiv uppgradering (`DB_VERSION: 1 -> 2` i `src/storage/database.ts`)**:
  * Behåller de 4 befintliga lagren (`engines`, `dynoRuns`, `challengeResults`, `settings`) orörda.
  * Lägger till `STORE_ENGINE_WEAR = 'engineWear'` (`keyPath: 'engineId'`): separerad från `EngineConfig` så att både oföränderliga referensmotorer och egna byggen kan lagra slitage och återställas via renovering (`overhaulEngineWear`) utan att smutsa ned motorkonfigurationer eller jämförelsehashar. Kaskadraderas automatiskt i `deleteSavedEngine(id)`.
  * Lägger till `STORE_VEHICLE_RUNS = 'vehicleRuns'` (`keyPath: 'id'`): komprimerar sparad telemetri deterministiskt till $\le 320\text{–}400$ datapunkter (med bevarade ändpunkter och toppbromstemperatur) så att iPad Safari IndexedDB och JSON-exporter förblir snabba och kompakta.
* **100 % bakåtkompatibel backup/restore**: `exportFullBackup()` producerar `schemaVersion: 2`, medan `importFullBackup()` accepterar både `schemaVersion: 1` (Fas 1–3-exporter) och `schemaVersion: 2`, klampningsvaliderar importerat slitage mot `NaN` och förkastar fortsatt okända/korrupta format.

## Konsekvenser

* **Positivt**: Komplett kopplad ingenjörskedja från 0D Wiebe-förbränning → 8-noders termik/turbo → 74-tons lastbilsdrivlina & alppassbromsning → kumulativ B10-utmattning i både Dyno Lab, 3D Studio (`wear`-vy) och Motorbiblioteket — med 0 ms FPS-tapp i realtidsvyer och full 100 % offline-PWA-kompatibilitet.
* **Avvägning**: Fordonsmodellen är 1D longitudinell (ingen sidodynamik/däckslir i kurvor), hållbarheten är en deterministisk Palmgren-Miner/Arrhenius B10-modell (ingen 3D FEA/stokastisk Weibull) och Level 3 är 0D enkelzon (ingen 1D pulsturbo/gasdynamik). Samtliga avgränsningar redovisas öppet i `PHYSICS.md`, `SOURCES.md`, `SettingsView` och direkt i respektive analyspanel.
