# TESTING.md — Teststrategi och Verifieringsresultat (Fas 1–4)

## Automatiserade testkommandon

```bash
npm run typecheck   # Strikt TypeScript över både tsconfig.app.json och tsconfig.node.json (strict + noUncheckedIndexedAccess)
npm run test:unit   # Vitest enhets-, fysik-, fordons-, hållbarhets-, Wiebe- och lagringstester
npm run build       # Produktionsbygge inkl. Service Worker, PWA-manifest & lazy Three.js-chunk
npm run test:e2e    # Playwright E2E-, 3D-, ljud-, fordon-, hållbarhet-, touch- och offline-PWA-testning
npm test            # Kör hela kedjan ovan i följd
```

---

## 1. Enhets- och Fysiktester (Vitest — 16 sviter)

| Testfil | Vad som verifieras |
| :--- | :--- |
| `tests/unit/geometry.test.ts` | Exakt slagvolym mot officiella mått (Volvo D11/D13/D16, Scania DC16), TDC/BDC-villkor, kompressionsförhållande, kolvhastighet och analytisk toppacceleration |
| `tests/unit/thermodynamics.test.ts` | $P_b = T\omega$, $\text{BMEP} = \text{IMEP}_n - \text{FMEP} + \text{MEP}_{\text{tc}}$, 1:a huvudsatsens energibalans ($< 10^{-6}$), Diesel vs. HPDI LNG, motorbroms, turbo-compound |
| `tests/unit/stability.test.ts` | Fuzz- och gränsfall (`NaN`, `Infinity`, negativa tryck/temperaturer, 0 rpm) samt alla 9 motorkonfigurationer (`I3`–`V12`, `BOXER`) |
| `tests/unit/dyno.test.ts` | Bit-identisk determinism, FPS-oberoende, dynamometerlägen, `wearDelta` samt 30-kolumners CSV och JSON (`schemaVersion: 2`) export utan `NaN` |
| `tests/unit/referenceEngines.test.ts` | Samtliga **8 referensmotorer** (inkl. `ref-h13-h2` med BSFC `60–95 g/kWh`) med aktiva Level 2 kompressorkartor och 0 surge/choke |
| `tests/unit/challenges.test.ts` | 74-tons backtagningsfysik samt lösbarhet och poängsättning för samtliga **10 utmaningar** (inkl. #9 EU 40 t Eco-Loop & #10 Alppass VEB+) |
| `tests/unit/storage.test.ts` *(uppdaterad v0.4.1)* | IndexedDB v2 CRUD (`engines`, `dynoRuns`, `challengeResults`, `settings`, `engineWear`, `vehicleRuns`), kaskadradering, full JSON backup/restore (`schemaVersion: 2`, `importedEngineIds`), bakåtkompatibel import av fryst Fas 1–3 backup (`schemaVersion: 1`), korruptionsskydd samt **v0.4.1-regressioner**: unika fordonskörnings-ID:n på samma rutt, backup-återställning över aktiv motor och `durability_test` round-trip med `durabilityResult` |
| `tests/unit/turboMap.test.ts` | Syntetiska kompressorkartor för 6 laddtyper, surge/choke, dynamiskt turbolag, $-15^\circ\text{C}$ kallstart, motorbroms och 2D BSFC-konturkarta |
| `tests/unit/ecuMaps.test.ts` | `8 × 6` 2D ECU-generering (inkl. $\text{H}_2$ ultramager $\lambda$), bilinjär interpolering, utjämning/skalning och energikonserverande momentbegränsning |
| `tests/unit/multiFuel.test.ts` | 1:a huvudsatsen ($< 10^{-6}$) över alla **6 bränslen** (inkl. `hydrogen`), E85 förångningskylning, CNG gasundanträngning & 125 RON, samt SI-spjällvakuum-PMEP |
| `tests/unit/visualModel.test.ts` *(Fas 3–4)* | Icke-överlappande 3D-cylinderplacering för alla 9 arkitekturer, exakt $C^1$-ventillyft per takt, exakt låst vevstakslängd $L$ (fel $< 10^{-6}$), 8-noders termisk RGB samt slitagefärgskala (`wearRatioToRgb`) |
| `tests/unit/audioParams.test.ts` *(Fas 3–4)* | Exakt tändningsfrekvens $f_{\text{fire}}$ (`60 Hz` I6 vs `80 Hz` V8 @ 1 200 rpm), cross-plane V8 sub-harmonik, dieselknatter, SI-knackping, $\text{H}_2$ ultramager klang, turbovissling, surge-flutter och VEB-bark |
| `tests/unit/vehicleSim.test.ts` *(Fas 4 + v0.4.1)* | Bit-identisk determinism & `sampleIntervalS`-invarians, 1:a huvudsatsen (`2.2e-16 < 1e-6`), 40 t / 64 t / 74 t förbrukning (`eu_highway_ecoloop`), direktväxel vs. overdrive & 16-vxl, Alppass VEB+ ON (`154/256 °C`, `fade=false`) vs. OFF (`640/717 °C`, `fade=true`), rent `stalledOnGrade`-stopp utan `NaN`, 28-kolumners CSV & JSON v3 export samt **v0.4.1-regressioner**: unika standard-ID:n med `config.id`/`createdAt` och separation av aktiv VEB (`0 %` / `0 kW` vid VEB AV) mot `passiveEngineRetardingWorkJ` |
| `tests/unit/durability.test.ts` *(Fas 4 + v0.4.1)* | Bit-identisk B10-determinism, HD-13 `rated_continuous` (`20 928 h`) & `hd_long_haul` (`40 586 h`), alla 8 referensmotorer $> 10\,000\text{ h}$, alla 5 deterministiska fellmodeller (`head_gasket_pcp_blowout`, `coolant_overheat_warp`, `si_detonation`, `compressor_surge`/`turbo_overspeed`, `cold_oil_high_load` $> 5\times$, `valvetrain_rpm_overspeed`), NA `turboRatePerS === 0`, `overhaulWearState` samt **v0.4.1-regressioner**: `durabilityTestResultToDynoRun`, `exportDurabilityTestToCsv` och `exportDurabilityTestToJson` |
| `tests/unit/hydrogen.test.ts` *(Fas 4, 9 tester)* | PFI (`< 20 bar`) molär luftundanträngning vs. DI (`>= 20 bar`) BMEP-fördel, ultramager kvalitetsreglering, `wallHeatLossMultiplier = 1.12` med 1:a huvudsatsen $< 10^{-6}$, exakt `0,0 g CO₂/kWh`, förtändnings-/PFI-baktändningsindex och `ref-h13-h2` WOT-kalibrering |
| `tests/unit/wiebeLevel3.test.ts` *(Fas 4, 5 tester)* | Icke-tautologisk 1:a huvudsatsen ($\sim 10^{-15} < 10^{-6}$) över alla 6 bränslen, dubbel-Wiebe (CI) vs. enkel-Wiebe (SI), `CA10 < CA50 < CA90`, realistisk $\theta_{\text{PCP}}$, monoton tändförställningsrespons, Woschni väggvärmeförlust, SI-delast PMEP-pumpögla och motoring-stabilitet utan `NaN` |

---

## 2. Integrations-, 3D-, Ljud-, Fordons-, Hållbarhets-, Touch- och Offline-tester (Playwright)

Körs mot det verkliga produktionsbygget (`vite preview` på `127.0.0.1:4173`) med portabel webbläsardetektering i `playwright.config.ts` (`PLAYWRIGHT_CHROME_PATH` → `/usr/bin/google-chrome` → `/usr/bin/chromium` → `/usr/bin/chromium-browser` → Playwrights medföljande Chromium) och portabla skärmdumpssökvägar i två projekt:
1. **`ipad-pro-13-landscape`**: `1366 × 1024`, `hasTouch: true`, `deviceScaleFactor: 2`
2. **`desktop-windows`**: `1440 × 900`, `hasTouch: false`, `deviceScaleFactor: 1`

Verifierade scenarier i `tests/e2e/engine-works.spec.ts`:
* **Layout & Touch-invarianter (10 vyer)**: Samtliga **10 navigationsknappar** (`>= 44 px`), `.nav-rail.scrollHeight <= clientHeight` (noll vertikal klippning), 0 horisontellt överspill och noll `pageerror` på både `1366×1024` och `1440×900`.
* **Motorkonstruktör, 6 Bränslen & Level 3 0D Wiebe**: Verifierar alla **6 bränslen** (`#select-fuel`, inkl. vätgas $\text{H}_2$-ICE med ultramager $\lambda$ och `0 g CO₂/kWh`), växlar till **Level 3 0D Wiebe (1° CA)** i `p–V & Kinematik`-fliken och verifierar `p(θ)/HRR`, `p–V`-diagram och ärlighetsbannern (`ej 1D gasdynamik/CFD`).
* **Dyno Lab (11 lägen) & Hållbarhetslabb**: Verifierar **11 dynolägen** (`#select-dyno-mode`, inkl. `durability_test`), kör 10 000 h B10-test, inspekterar 5 delsystem, testar 2-trycks renovering (`#btn-durability-overhaul`), verifierar 3D Studio **Slitagevy (`wear`)** samt ihållande slitageindikator i Motorbiblioteket.
* **Fordonstest (`#nav-vehicle`)**: Kör **74 t HCT Nordisk Timmerbacke** och **Alppass VEB+**, växlar mellan **VEB+ PÅ** och **VEB AV** (verifierar bromstemperatur- och `FADE`-övergång), skrubbar SVG-graferna, exporterar CSV samt sparar och verifierar IndexedDB v2-persistens efter omladdning.
* **10 Utmaningar & 3D Studio / Procedurljud**: Verifierar **10 utmaningskort** (`[id^="challenge-card-"]`), alla 5 3D-visningslägen (`Monterad`, `Genomskärning`, `Sprängskiss`, `Termisk vy`, `Slitagevy`), procedurljud och SV/EN-språkväxling.
* **v0.4.1 Regressionskontroller (6 st)**:
  1. Två sparade fordonskörningar med olika motorer på samma vägprofil behåller unika ID:n och visas båda i full, scrollbar historik efter omladdning.
  2. Backup-import uppdaterar aktiv motor direkt i Konstruktör, Topbar och ECU Tuning och nollställer `hasUnsavedChanges`.
  3. B10-hållbarhetstest (`durability_test`) kan sparas, exporteras (CSV/JSON) och laddas tillbaka med bibehållen B10-projektion och horisont.
  4. Navigering till Fordonstest (`#nav-vehicle`) ackumulerar inte slitage förrän användaren explicit klickar Kör (`#btn-vehicle-run`).
  5. Alppass med **VEB AV** visar exakt `0 %` VEB-andel och `0 kW` aktiv VEB-effekt medan passiv motorbroms redovisas separat i energidiagrammet.
  6. Fordonsutmaningar utvärderas asynkront via Web Worker med cachat resultat och visar icke-blockerande utvärderingsindikator utan dubbelkörning vid inlämning.
* **Äkta Offline-PWA-test**: Laddar om sidan helt offline (`context.setOffline(true)`) och verifierar att **Fordonstest**, **Level 3 0D Wiebe** (Web Worker) och **3D Studio** (`three-vendor`) körs helt från lokal Workbox Service Worker-cache utan nätverk.

---

## 3. Återstående fysisk enhetsverifiering

Eftersom denna utvecklingsmiljö kör headless Chromium på Linux kvarstår manuell verifiering på fysisk Apple-hårdvara:
* Lyssna på det procedurbaserade motorljudet (I6, 90° V8, $\text{H}_2$-ICE, turbovissling, Alppass VEB+-motorbroms i 1× fordonstest) genom fysiska högtalare/hörlurar på **iPad Pro 13" (M5) Safari** och **Windows 11**.
* Verifiera 60–120 Hz ProMotion touch-orbit, pinch-zoom, chart-scrubbing med finger/Apple Pencil och standalone PWA-installation (inkl. IndexedDB v2-uppgradering) på fysisk iPad Pro.
