# TESTING.md — Teststrategi och Verifieringsresultat (`v0.5.0`)

## Automatiserade testkommandon

```bash
npm run typecheck   # Strikt TypeScript över både tsconfig.app.json och tsconfig.node.json (strict + noUncheckedIndexedAccess)
npm run test:unit   # Vitest: 20 sviter / 143 tester (fysik, fordon, hållbarhet, Wiebe+, 3D, audio, worker, i18n, enheter, lagring)
npm run build       # Produktionsbygge inkl. route-split, react-vendor, three-vendor, simWorker & Workbox SW (35 unika poster, 0 dubletter)
npm run test:e2e    # Playwright E2E-, 3D-, AudioWorklet-, fordon-, hållbarhets-, touch-, tangentbords- och offline-PWA-testning
npm test            # Kör hela verifieringskedjan ovan i följd
```

---

## 1. Enhets-, Fysik- och Systemtester (Vitest — 20 sviter, 143 tester)

| Testfil | Tester | Vad som verifieras |
| :--- | :---: | :--- |
| `tests/unit/geometry.test.ts` | 7 | Exakt slagvolym (Volvo D11/D13/D16, Scania DC16), TDC/BDC, kompressionsförhållande, kolvhastighet, toppacceleration, **9-layouts analytisk vevharmonisk balans** (`I6`/`V12`/`BOXER-6` vs. `I3`/`I4`/`V6` balansaxel), slät mass-/inertiskalning och `hasOwnKey`-sanering |
| `tests/unit/thermodynamics.test.ts` | 9 | $P_b = T\omega$, $\text{BMEP} = \text{IMEP}_n - \text{FMEP} + \text{MEP}_{\text{tc}}$, 1:a huvudsatsen ($< 10^{-6}$), **$C^1$-slät kamandning** (`0,16–0,34 %` max 15 rpm-steg), **fysikalisk `compound_turbo`-kraftturbin**, **HP railpump-/IC-$\Delta p$-/viskofläkt-/sidotrycks-FMEP**, kallväggsanrikning & 4-stegs sekant-/bisektions-torque-limit (`0,043 %`) |
| `tests/unit/stability.test.ts` | 3 | Fuzz- och gränsfall (`NaN`, `Infinity`, negativa tryck/temperaturer, 0 rpm) samt alla 9 motorkonfigurationer (`I3`–`V12`, `BOXER`) |
| `tests/unit/dyno.test.ts` | 6 | Bit-identisk determinism, FPS-oberoende, **sluten PI-absorber (`constant_torque` / `constant_power`)**, **`engineBrakeType` (`veb_plus` vs. `exhaust_brake`)**, **0 rpm kallstart (`crankTimeToFireS`)**, `240 s` uthållighets-derating, `torqueRiseTime10To90S`, `wearDelta` samt CSV/JSON v2 export |
| `tests/unit/referenceEngines.test.ts` | 2 | Samtliga **8 referensmotorer** (inkl. `ref-h13-h2` `71,8 g/kWh`) inom effekt-/momentmål med `0/0/0` surge/choke/övervarv & skalad 8-noders termik |
| `tests/unit/challenges.test.ts` | 4 | Rättvis fast väglast (`challenge-economy-11l` 130 kW @ 1 200 rpm), `evaluateGearAwareGrade` på `challenge-timber-74t`, deterministisk `evaluatedAt` samt lösbarhet/poäng för alla **10 utmaningar** |
| `tests/unit/storage.test.ts` | 13 | IndexedDB v2 CRUD (`6` stores), singleton `IDBDatabase`-återanvändning, **`compactDynoRun` (`1,34 MB → 580 kB`, toppbevarande `<= 200` punkter)**, **atomisk 1-transaktions `importFullBackup`** med rollback, `getStorageEstimate()`, `schemaVersion: 1 \| 2`, korruptions-fuzzing (ogiltiga enums/prototypnycklar/NaN/korrupt ECU) & `durability_test` round-trip |
| `tests/unit/turboMap.test.ts` | 8 | Syntetiska kompressorkartor för 6 laddtyper, surge/choke, **Stodola dynamiskt pre-turbinmottryck**, VGT PI-skovlar, massbevarande `secondaryTurboOmegaRadS`, skalad 8-noders termik (`1.4 L–24 L`), $-15^\circ\text{C}$ kallstart & 2D BSFC-konturkarta |
| `tests/unit/ecuMaps.test.ts` | 4 | **`< 0,6 %` stock-vs-ECU-paritet** över alla 8 presets (`< 1,0 %` på SI), `8 × 6` 2D ECU-generering (inkl. $\text{H}_2$ harmonisk $\lambda$), bilinjär interpolering, utjämning/skalning, `sanitizeEcuCalibration` & konserverande momentbegränsning |
| `tests/unit/multiFuel.test.ts` | 6 | 1:a huvudsatsen ($< 10^{-6}$) över alla **6 bränslen**, E85 förångningskylning, CNG 125 RON, **kallväggsanrikning (`E85 > Bensin > Diesel > CNG/H₂`)**, HPDI låglastpilot & SI-spjällvakuum-PMEP |
| `tests/unit/visualModel.test.ts` | 10 | Korrigerad `conRodAngleRad`-låsning ($< 10^{-6}$), **vevaxel-Z-frigång**, **live EGT-glöd**, **6-bränsles flammfärger**, **kollisionsfrihet över 9 layouter + Boxer-4 × 6 laddtyper @ `turboSizeFactor = 1.55`**, cachad layoutparitet, alla 9 `partId`-taggar, `compound_turbo` enbart kraftturbin samt **V12 4V Twin-Turbo `88 <= 110` draw calls** |
| `tests/unit/audioParams.test.ts` | 8 | Tändningsfrekvens $f_{\text{fire}}$, **exakta `firingEventsDeg`** (90° V8 `[90,180,180,270]`, 120° I6, ojämn Boxer-4/6, I5, V10), **3-bands `exhaustFormantsHz`**, `combustPulseSharpness`, **wastegate lift-off-flutter**, **startmotorvevning/catch-fire**, **AMT-växlingsavbrott/pys**, dieselknatter, SI-knack, $\text{H}_2$ & VEB-bark |
| `tests/unit/vehicleSim.test.ts` | 12 | Determinism & `sampleIntervalS`-invarians, 1:a huvudsatsen (`2.2e-16`), **`roadEnergyClosureError < 0.005`**, **frakt-KPI:er (`74 t < 40 t` i `g CO₂/(t·km)`)**, **nyttolastkoppling**, **motvind-monotonicitet**, **`0–50/0–80/40–80 km/h`**, Alppass VEB+ ON vs. OFF (`0 %` / `0 kW` aktiv VEB vs. `passiveEngineRetardingWorkJ`), `stalledOnGrade`, **shift-audio-brygga** & CSV/JSON v3 export |
| `tests/unit/durability.test.ts` | 15 | Bit-identisk B10, HD-13 `rated_continuous` (`15 878 h`) & `hd_long_haul` (`26 161 h`), **8/8 referensmotorer `> 10 800 h`**, **Coffin-Manson LCF (Al-topp `> 3×` CGI i `thermal_shock`)**, **8-reglages B10-Känslighetsrådgivare (`< 40 ms`, rankar CGI #1 på Al)**, 5 fellmodeller, `rodRatioLambda`-kjolslitage, V-bank `1.06×`, NA `turboRatePerS === 0` & CSV/JSON/DynoRun-export |
| `tests/unit/hydrogen.test.ts` | 9 | **`0,00 %` $\text{H}_2$ delast-kompressorparitet**, PFI (`< 20 bar`) molär undanträngning vs. DI (`>= 20 bar`), ultramager kvalitetsreglering, `wallHeatLossMultiplier = 1.12` (1:a huvudsatsen $< 10^{-6}$), `0,0 g CO₂/kWh`, `pistonTempK`-förtändningsindex & `ref-h13-h2` WOT |
| `tests/unit/wiebeLevel3.test.ts` | 7 | Icke-tautologisk 1:a huvudsatsen ($\sim 10^{-16}\text{–}10^{-15}$) med sammansättningsberoende $c_v(T,\phi,x_b)$ över 6 bränslen, Level-1-förankrad `trappedMassKg`, **parallell RK4 `motoredPressurePa`**, **Eng Ringing Intensity**, **Livengood-Wu knackintegral + `knockOnsetAngleDeg`**, **VEB+ dekompressionsögla (`8,54 bar` PMEP)** & motoring-stabilitet |
| `tests/unit/i18nParity.test.ts` *(ny v0.5.0)* | 3 | Rekursiv SV/EN-nyckelparitet över hela `src/i18n/{sv,en}.ts`, arraylängder, platshållarparitet, icke-tomma strängar, samtliga 8 `library.presets`-poster & alla 10 utmaningars `tKey`-uppslag |
| `tests/unit/units.test.ts` *(ny v0.5.0)* | 6 | Full täckning av `src/utils/units.ts` (`hk/kW`, `bar/MPa`, signerade delta-formaterare, `formatDurationMmSs`, `formatKm`, `isGaseousFuel`, icke-ändliga skydd) & `src/components/charts/chartUtils.ts` (`buildSvgPath`, `buildSvgStepPath`) |
| `tests/unit/simClient.test.ts` *(ny v0.5.0)* | 7 | Single-flight slot-koalescering (`<= 1 aktiv + <= 1 väntande`), `SimAbortError`, `cancelSlot()`, `AbortSignal`, domänfel utan synkron fallback, begränsad Worker-omstart (`<= 2` försök), Node dynamisk `import()`-fallback & burst-koalescering |
| `tests/unit/gradeCheck.test.ts` *(ny v0.5.0)* | 4 | Bakåtkompatibel `evaluateHeavyTruckGrade` + **`evaluateGearAwareGrade`** avstämd inom `±0,44 km/h` mot 20 Hz `vehicleSim.ts` över 74 t +4,5 % (HD-16 & HD-13) och Alppass 64 t +5,5 % @ 1 280 m ö.h., inkl. motvind & ISA-temperaturfall |

---

## 2. Integrations-, 3D-, AudioWorklet-, Touch-, Tangentbords- & Offline-tester (Playwright)

Körs mot det riktiga produktionsbygget (`vite preview` på `127.0.0.1:4173`) med portabel webbläsardetektering i `playwright.config.ts` över två enhetsprofiler:
1. **`ipad-pro-13-landscape`**: `1366 × 1024`, `hasTouch: true`, `deviceScaleFactor: 2`
2. **`desktop-windows`**: `1440 × 900`, `hasTouch: false`, `deviceScaleFactor: 1`

Verifierade scenarier i `tests/e2e/engine-works.spec.ts` (utökade i `v0.5.0`):
* **Layout, WCAG-fokus & Touch-invarianter (10 vyer)**: Samtliga 10 navigationsknappar (`>= 44 px`), `.nav-rail.scrollHeight <= clientHeight`, 0 horisontellt överspill, 0 `pageerror` och full lokaliserad SV/EN-paritet (inkl. lokaliserade graf-`aria-label` och mellanslagsgrupperade tal som `10 000 h`).
* **Home Command Center & Globala Kortkommandon**: Verifierar `home-health-card`, utmaningsprogressremsa, snabbhopp till sparade körningar samt `?`-tangenten som öppnar tillgänglig `KeyboardHelpModal` (`role="dialog"`, `Escape`-stängning).
* **Motorkonstruktör (`Undo/Redo`, `Delta`, `Limit Drill-Down`, `Instant B10` & `WiebeCharts`)**: Verifierar `#btn-designer-undo` / `#btn-designer-redo`, live före/efter-delta-piller, klickbar gränsvärdes-drill-down, `designer-instant-b10`, alla 6 bränslen samt stilade `segmented-btn`-knappar och ärlighetsbanner i `WiebeCharts`.
* **ECU Tuning (`Multi-cell`, `Δ vs Stock` & `B10 Δ`)**: Verifierar kolumnmarkering (`#btn-ecu-col-5`), växlare till `Δ vs Stock` (`#btn-ecu-mode-delta`), ärliga enhetssteg, 2-trycks återställning utan `window.confirm` samt `ecu-b10-card`.
* **3D Studio & Crank-Angle AudioWorklet**: Verifierar samtliga 5 3D-visningslägen, **Z-klippningsreglaget (`#slider-3d-clip`)** i genomskärning, **`#btn-3d-crank` (Starta / Veva)**, **`#btn-audio-perspective` (Utsida / Hytt)** och **`#btn-audio-scope` (FFT / Oscilloskop)** med 0 `pageerror`.
* **Dyno Lab (11 lägen) & B10-Känslighetsrådgivare**: Verifierar **`#btn-dyno-ebrake-veb_plus`** i `engine_brake`-läge, att `constant_torque` håller varvtal stabilt utan stall, att `durability_test` renderar **B10-känslighetstabellen**, 2-trycks renovering samt save/CSV/JSON/reload.
* **Fordonstest (Frakt-KPI:er & Motvind)**: Verifierar nyttolast- & klimat-KPI:er (`vehicle-kpi-payload`, `vehicle-kpi-freight-co2`), motvindsreglage (`#slider-vehicle-headwind`), 74 t Timmerbacke, Alppass VEB+ PÅ vs. AV (`0 %` / `0 kW` aktiv VEB) och IndexedDB v2-persistens.
* **Jämförelse (`ComparisonView`), Bibliotek & Inställningar**: Verifierar 6 överlagringsflikar + off-main-thread **`comparison-benchmark-card`** (`#btn-compare-run-bench`), bibliotekssök (`#input-library-search`), Inställningars **inline 2-trycks rensa allt** (`#btn-clear-data` → `#btn-clear-data-cancel`, 0 `window.confirm`), `settings-storage-meter` och `settings-worker-badge`.
* **Äkta Offline-PWA med `React.lazy`-vyer**: Laddar om helt offline (`context.setOffline(true)`) och verifierar att lazy-splittade vyer (`designer`, `vehicle`, `compare`, `studio3d`), `simWorker` (Level 3+ Wiebe & fordon) och `three-vendor` laddas och beräknas fullständigt ur lokal Workbox Service Worker-cache utan nätverk.

---

## 3. Återstående fysisk enhetsverifiering

Eftersom denna utvecklingsmiljö kör headless Chromium på Linux kvarstår manuell verifiering på fysisk Apple-hårdvara:
* Lyssna på den vevaxelvinkelkopplade `AudioWorklet`-syntesen (cross-plane V8, I6, Boxer, $\text{H}_2$-ICE, startmotorvevning, BOV-flutter, Alppass VEB+ & hytt-/utsidaperspektiv) genom fysiska högtalare/hörlurar på **iPad Pro 13" (M5) Safari** och **Windows 11**.
* Verifiera 60–120 Hz ProMotion touch-orbit, Z-klippning, Tap-to-Inspect, chart-scrubbing med finger/Apple Pencil och standalone PWA-installation (inkl. IndexedDB v2-komprimering och atomisk backup) på fysisk iPad Pro.
