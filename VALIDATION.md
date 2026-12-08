# VALIDATION.md — Vetenskaplig Verifiering & Kalibreringsresultat (`v0.5.0`)

Detta dokument redovisar uppmätta simuleringsresultat från **Engine Works (`v0.5.0`)** jämfört mot verifierade europeiska tunglastbilsspecifikationer, 1:a huvudsatsens energibalans (Level 1–3+), $C^1$-kamandning, ECU-paritet, dynamisk Stodola-turbo & kraftturbin, 6 bränslen (inkl. $\text{H}_2$-ICE), skalad 8-noders termik (`1.4 L–24 L`), 20 Hz fordonssimulering (frakt-KPI:er, Alppass VEB+ & `gradeCheck`), deterministisk B10-/LCF-hållbarhet samt 3D draw-call- och bundle-budget.

---

## 1. Referensmotorer (8 st) — Uppmätt vs. Mål i `v0.5.0` (WOT-svep ISO 1585 & Rated B10)

Samtliga verifierade tillverkarparametrar (borrning, slag, kompressionsförhållande) är helt orörda; endast märkta `calibrated`-parametrar har finjusterats efter införande av HP railpumps-FMEP, laddluftkylarens $\Delta p_{\text{ic}}$, $C^1$-kamandning och skalade termiska konduktanser:

| Referensmotor | Konf. | Slagvolym (Sim / Mål) | Toppeffekt (Sim / Mål) | Avvikelse P | Max Vridmoment (Sim / Mål) | Avvikelse T | Bästa BSFC | Topp-PCP | Max EGT | Surge/Choke/Överv. | Rated B10 |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **NordicPower HD-9 I6** | I6 | 9,36 L / 9,36 L | 288,9 kW (393 hk) / 279 kW | +3,5 % | 1 729 Nm / 1 750 Nm | −1,2 % | 195,3 g/kWh | 175 bar | 684 °C | 0 / 0 / 0 | **16 041 h** |
| **NordicPower HD-11 I6** | I6 | 10,84 L / 10,84 L | 343,0 kW (466 hk) / 338 kW | +1,5 % | 2 201 Nm / 2 200 Nm | +0,05 % | 194,9 g/kWh | 191 bar | 685 °C | 0 / 0 / 0 | **11 798 h** |
| **NordicPower HD-13 I6** | I6 | 12,78 L / 12,78 L | 376,9 kW (512 hk) / 368 kW | +2,4 % | 2 533 Nm / 2 500 Nm | +1,3 % | 192,8 g/kWh | 198 bar | 678 °C | 0 / 0 / 0 | **15 878 h** |
| **NordicPower HD-16 I6** | I6 | 16,12 L / 16,12 L | 546,7 kW (743 hk) / 551 kW | −0,8 % | 3 591 Nm / 3 550 Nm | +1,2 % | 195,8 g/kWh | 199 bar | 712 °C | 0 / 0 / 0 | **10 852 h** |
| **ScandiaForge V8-16** | V8 | 16,35 L / 16,35 L | 577,2 kW (785 hk) / 566 kW | +2,0 % | 3 726 Nm / 3 700 Nm | +0,7 % | 195,6 g/kWh | 215 bar | 686 °C | 0 / 0 / 0 | **11 895 h** |
| **ScandiaForge V8-17 HD** *(koncept)* | V8 | 17,12 L / 17,12 L | 584,9 kW (795 hk) / 574 kW | +1,9 % | 3 806 Nm / 3 800 Nm | +0,2 % | 195,3 g/kWh | 207 bar | 690 °C | 0 / 0 / 0 | **11 548 h** |
| **NordicPower G13 LNG** *(HPDI)* | I6 | 12,78 L / 12,78 L | 375,5 kW (511 hk) / 368 kW | +2,0 % | 2 525 Nm / 2 500 Nm | +1,0 % | 168,5 g/kWh* | 188 bar | 681 °C | 0 / 0 / 0 | **13 838 h** |
| **NordicPower H13 H2-ICE** *(koncept, LP-DI)* | I6 | 12,78 L / 12,78 L | 317,9 kW (432 hk) / 330 kW | −3,7 % | 2 126 Nm / 2 150 Nm | −1,1 % | 71,8 g/kWh** | 207 bar | 525 °C | 0 / 0 / 0 | **22 519 h** |

*\*HPDI LNG Dual-Fuel: Lägre massbaserad BSFC (`168,5 g/kWh`) beror på metans högre $Q_{\text{LHV}} = 50,0\text{ MJ/kg}$ (> 18 % lägre tank-to-wheel $\text{CO}_2$ per kWh).*
*\*\*NordicPower H13 H2-ICE (`ref-h13-h2`, 40 bar LP-DI, $\lambda_{\min} = 2,25$): Massbaserad BSFC `71,8 g/kWh` motsvarar ~41,8 % BTE vid $Q_{\text{LHV}} = 120,0\text{ MJ/kg}$ och exakt `0,0 g CO₂/kWh` tank-to-wheel.*

---

## 2. Level 3+ — Valfri 0D Wiebe+ & Woschni RK4 (1° CA, 721 punkter, 6 Bränslen + VEB+)

Samtliga termer ($W_{\text{gross}}$, $Q_{\text{wall}}$, $\Delta U_{\text{closed}}$, $Q_{\text{unburned}}$) integreras oberoende med sammansättningsberoende $c_v(T, \phi, x_b)$ förankrad vid `298.15 K`, vilket ger icke-tautologiska 1:a huvudsatsen-residualer i storleksordningen $\sim 1.5\times 10^{-16}\text{–}2.4\times 10^{-15}$ (krav $< 10^{-6}$):

| Bränsle & Driftpunkt | Wiebe-typ | Topp-PCP @ $\theta_{\text{PCP}}$ | CA10 / CA50 / CA90 | $\Delta\theta_{10\text{–}90}$ | Max $dp/d\theta$ | Eng RI | $Q_{\text{wall}}$ | 1:a huvudsatsen fel |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **Diesel** (HD-13 @ 1 300 rpm) | Double | 224,6 bar @ +10° | 2,5° / 13,0° / 28,4° | 25,9° | 9,2 bar/° | 1,94 MW/m² | 13,6 % | $7,50\times 10^{-16}$ |
| **HPDI LNG** (G13 @ 1 300 rpm) | Double | 215,1 bar @ +10° | 2,7° / 13,7° / 29,7° | 27,0° | 8,6 bar/° | 1,75 MW/m² | 13,1 % | $1,19\times 10^{-15}$ |
| **Vätgas H₂-ICE** (H13 @ 1 400 rpm) | Single | 173,6 bar @ +15° | 3,8° / 10,4° / 17,2° | 13,4° | 7,5 bar/° | 1,96 MW/m² | 12,6 % | $1,67\times 10^{-15}$ |
| **Bensin 98** (SI @ 3 000 rpm) | Single | 79,9 bar @ +20° | 4,3° / 16,2° / 28,5° | 24,2° | 2,5 bar/° | 2,43 MW/m² | 9,0 % | $1,43\times 10^{-15}$ |
| **Etanol E85** (SI @ 3 000 rpm) | Single | 89,8 bar @ +19° | 3,3° / 14,6° / 26,3° | 23,0° | 3,1 bar/° | 3,29 MW/m² | 9,0 % | $2,36\times 10^{-15}$ |
| **CNG** (SI @ 3 000 rpm) | Single | 68,2 bar @ +19° | 5,6° / 20,5° / 36,0° | 30,4° | 1,3 bar/° | 0,76 MW/m² | 9,2 % | $1,45\times 10^{-15}$ |
| **VEB+ Motorbroms** (HD-13 @ 2 100 rpm) | Decomp | 86,4 bar | — (obränslad) | — | — | 0 | — | **PMEP = 8,54 bar** |

*Notering: På HD-13 med standard 4V-geometri ligger Eng Ringing Intensity vid `~1,88–1,94 MW/m²` (under den klassiska 5 MW/m²-gränsen för grov förbränningsknackning), och den parallella RK4 motored-referenskurvan stämmer termodynamiskt över hela kompressionen/expansionen.*

---

## 3. Fordonssimulering (20 Hz, `dtS = 0.05 s`) — Förbrukning, Frakt-KPI:er, Alppass VEB+ & `gradeCheck`

Samtliga körningar verifierar motorns 1:a huvudsatsen (`2.2e-16 < 1e-6`), hjul-till-väg mekanisk energibalans (`roadEnergyClosureError = 0.0008–0.0024 < 0.005`) och `0` kompressorsurge:

| Vägprofil & Scenario | Fordon & Motor (Nyttolast) | Förbrukning / Energi | $\text{CO}_2$ (g/km & **g/(t·km)**) | Hastighet / Backtagning | Toppbromstemp / Fading | VEB-andel |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: |
| **`eu_highway_ecoloop`** (20 km) | 40 t Semi + HD-13 (`25,5 t`) | **34,1 L/100 km** (`340 kWh/100 km`) | 905 g/km · **35,5 g/(t·km)** | Snitt **78,3 km/h** (`0–80`: 49,0 s) | 25 °C (OK) | 99 % |
| **`eu_highway_ecoloop`** (20 km) | 64 t Nordic + HD-16 (`42,2 t`) | **51,1 L/100 km** (`509 kWh/100 km`) | 1 357 g/km · **32,1 g/(t·km)** | Snitt **78,0 km/h** (`0–80`: 55,5 s) | 25 °C (OK) | 99 % |
| **`eu_highway_ecoloop`** (20 km) | 74 t HCT + HD-16 (`49,7 t`) | **59,4 L/100 km** (`591 kWh/100 km`) | 1 575 g/km · **31,7 g/(t·km)** | Snitt **77,7 km/h** (`0–80`: 66,4 s) | 25 °C (OK) | 100 % |
| **`nordic_timber_hct`** (+4,5 %) | 74 t HCT + HD-16 vs. HD-13 | 89,1 vs. 85,6 L/100 km | 47,6 vs. 45,5 g/(t·km) | Min **45,2 km/h** (HD-16) vs **32,2 km/h** (HD-13) | 72 °C / 60 °C (OK) | 74–80 % |
| **`alpine_pass_veb`** (−6,5/−7,5 %) | 40 t Semi + HD-13 (**VEB+ PÅ**) | 58,9 L/100 km | 61,3 g/(t·km) | Min klättring 46,4 km/h | **146 °C** (`fade = false`) | **82 %** |
| **`alpine_pass_veb`** (−6,5/−7,5 %) | 40 t Semi + HD-13 (**VEB AV**) | 58,6 L/100 km | 61,0 g/(t·km) | Min klättring 46,4 km/h | **636 °C** (`fade = true`, KRITISK) | **0 %** |
| **`alpine_pass_veb`** (+5,5 / −7,5 %) | 64 t Nordic + HD-16 (**VEB+ PÅ**) | 98,0 L/100 km | 61,6 g/(t·km) | Min klättring **41,9 km/h** | **248 °C** (`fade = false`) | **69 %** |
| **`alpine_pass_veb`** (−6,5/−7,5 %) | 64 t Nordic + HD-16 (**VEB AV**) | 97,0 L/100 km | 61,0 g/(t·km) | Min klättring 41,9 km/h | **713 °C** (`fade = true`, KRITISK) | **0 %** |

* **`gradeCheck.ts` vs. `vehicleSim.ts` Avstämning (`v0.5.0`)**: Den växelmedvetna statiska lösaren `evaluateGearAwareGrade()` matchar 20 Hz-fordonssimulatorns stationära klätterhastighet inom **`±0,44 km/h`** över 74 t +4,5 % (HD-16 & HD-13) samt Alppass 64 t +5,5 % på 1 280 m ö.h. (ISA-temperaturfall `-0.0065 K/m`).
* **Frakteffektivitet**: 74 t HCT (`31,7 g CO₂/(t·km)`) slår 40 t Semi (`35,5 g CO₂/(t·km)`) i nyttolastjusterad klimatprestanda med `−10,7 %`, och lättare motor ökar laglig nyttolast direkt mot `1 195 kg`-referensen.

---

## 4. Hållbarhetslabb — Deterministisk B10, Coffin-Manson LCF & Känslighetsrådgivare (`v0.5.0`)

### 4.1 Referensmotorernas B10-kalibrering (Tvåstegs deterministisk lösare, 10 000 h horisont)

| Motor / Körcykel | Projicerad B10-livslängd | 10 000 h-test | Kommentar |
| :--- | :---: | :---: | :--- |
| **`ref-hd13-i6` — `rated_continuous` (100 % märkeffekt)** | **15 878 h** | Godkänd | Kalibrerad med 8-noders kolvjämvikt `~259 °C`, HP railpump & `tPistonMax = 345 °C` |
| **`ref-hd13-i6` — `hd_long_haul` (blandad fjärrtransport)** | **26 161 h** (`~1,96M km`) | Godkänd | Delast + Coffin-Manson termisk cykel (`1,2 cykler/h`) |
| **Samtliga 8 referensmotorer @ `rated_continuous`** | **10 852 h – 22 519 h** (`> 10 800 h`) | **8 / 8 Godkända** | 0 kritiska gränser; balanserad dimensionering över alla 5 delsystem |
| **Coffin-Manson LCF (`thermal_shock`, −15 °C → fullast)** | Al-topp **$> 3\times$** snabbare LCF vs. CGI | Verifierad | Fångar bimetallisk packningsskjuvning (`k_bi = 1.35×`) mellan aluminiumtopp och block |
| **B10-Känslighetsrådgivare (`computeDurabilitySensitivity`)** | 8 åtgärder på **`3,7–32,2 ms`** | Verifierad (`< 40 ms`) | Rankar `upgrade_cgi_block_head` #1 på överladdat aluminiumbygge |

### 4.2 Verifierade deterministiska haverilägen (5 delsystem + smörjning + sugmotor)

| Provscenario | Havererat delsystem | Deterministisk grundorsak (`FailureRootCauseId`) | Verifierat utfall |
| :--- | :---: | :--- | :--- |
| Överladdat aluminiumbygge (`3.3 bar`, `420 mg`, CR 19,5) | `headGasket` | `head_gasket_pcp_blowout` | Haveri $< 10\text{ h}$ |
| Kylvätskeöverhettning `122 °C` + olja `145 °C` (`2.1 bar`) | `headGasket` | `coolant_overheat_warp` | Aluminium 1,8× känsligare än gjutjärn |
| Kraftig SI-knackning (Bensin CR 12, `1.8 bar`, 30° förtändning) | `pistons` | `si_detonation` | Haveri $< 5\text{ h}$ (`knockIndex > 1.3`) |
| Kontinuerlig kompressorsurge (PR 3,6 @ 950 rpm) | `turbo` | `compressor_surge` | Instant B10 $< 5\text{ h}$ |
| Turboövervarvning (`112 %` av $N_{\text{tc,max}}$) | `turbo` | `turbo_overspeed` | Instant B10 $< 50\text{ h}$ |
| Kallstartsövergrepp (`-15 °C`, 100 % WOT vs. kall tomgång) | `bearings` | `cold_oil_high_load` | $> 5\times$ högre lagerslitage |
| Övervarvning (`2 450 rpm` på `2 100` rödmarkering, +16,7 %) | `valvetrain` | `valvetrain_rpm_overspeed` | Haveri inom 60 s |
| Sugmotor (`naturally_aspirated`) | `turbo` (exkl.) | — | Exakt `turboRatePerS === 0` |

---

## 5. Verifierade Helhetslyft i `v0.5.0` — Fysik, 3D, Audio & Bundle/Lagring

| Verifieringsområde | Uppmätt `v0.5.0`-resultat | Jämförelse / Krav |
| :--- | :--- | :--- |
| **$C^1$-slät kamandning (`turboModel.ts`)** | Max 15 rpm-steg **`0,16–0,34 %`** i $\eta_v$ | Eliminerade gamla `−8,8 % / +13,3 %` brytpunkter |
| **$\text{H}_2$ delast-kompressorparitet (`turboModel.ts`)** | **`0,00 %`** flödesavvikelse över `{0.26, 0.40, 0.60, 1.0}` last | Fixade `−32,4 %` fel i `v0.4.1` |
| **Stock vs. standard-ECU-paritet (`ecuMaps.ts`)** | Max **`0,54 %`** moment / **`0,59 %`** boost över alla 8 presets (`< 1,0 %` på SI) | Krav `< 0,6 %` på HD-presets |
| **ECU-momentbegränsare (`cycleModel.ts`)** | **`0,043 %`** noggrannhet @ `1 800 Nm` (4-stegs sekant/bisektion), 1:a huvudsatsen `0` | Krav `< 0,2 %` & `< 1e-6` |
| **Fysikalisk `compound_turbo`-kraftturbin** | `exhaustRestrictionFactor` `0.75 → 1.45` sänker $P_{\text{pt}}$ **`19,20 → 18,03 kW`** | Fysisk mottryckskänslighet, 1:a huvudsatsen `< 1e-6` |
| **Stodola VGT-mottryck & dyno-absorber** | VGT tip-in spikar `1.37 → 2.73 bar`; `constant_torque` håller exakt `1 400,0 rpm / 1 800,0 Nm`; VEB+ `325,9 kW` vs. avgasbroms `138,1 kW` (`2,36×`) | Noll stall; `crankTimeToFireS = 1,80 s` vid $-15^\circ\text{C}$ |
| **Skalad 8-noders termik (`1.4 L–24 L`)** | WOT kolvkrona: **`218 °C`** (1,4 L Al I3) · **`~259 °C`** (12,8 L HD-13) · **`297 °C`** (24 L V12) | Stabilt fysiskt temperaturband över 17× slagvolymspann |
| **3D Draw-Call-budget & 9×6 Kollisionsfrihet** | **V12 4V Twin-Turbo: `88` draw calls** (`76 568` tris); V8 TT: `76`; Boxer-6 TT: `70`; I6 VGT: `52`; `0` kollisioner över alla 9 layouter + Boxer-4 × 6 laddtyper @ `turboSizeFactor = 1.55` | **`−75 %`** draw calls vs. `~350` i `v0.4` (krav `<= 110`) |
| **Crank-Angle AudioWorklet (`ProceduralEngineAudio.ts`)** | `0` NaN i Node-verifiering över V8/VEB/knack/vevning; `30 ms` crossfade från `PeriodicWave`-fallback; 100 % offline inline-Blob | Exakt V8 `[90,180,180,270]`-bankintervall |
| **Bundle-split & SW Precache (`vite.config.ts`)** | Entry `index-*.js`: **`666 kB → 261 kB`** (`−60,8 %`), `react-vendor`: `218 kB`, `three-vendor`: `581 kB`, `simWorker`: `148 kB`; `dist/sw.js`: **`35`** unika poster, **`0` dubletter** | 9 lazy-laddade vyer, 100 % offline |
| **IndexedDB-komprimering & Atomicitet (`database.ts`)** | 30 s dynokörning: **`1,34 MB → 580 kB`** (`−56,7 %`, förlustfri toppbevarande `<= 200` punkter); 1 atomisk multi-store-transaktion | Full rollback vid korrupt/avbruten import |

---

## 6. Verifierade Fysik- & Systeminvarianter (20 Vitest-sviter, 143 tester)

| Invariant | Verifieringsmetod | Resultat |
| :--- | :--- | :---: |
| **Exakt slagvolym, kinematik & 9-layouts balans** | Volvo D11/D13/D16, Scania DC16, TDC/BDC, $a_{\max}$, balansaxlar (`I3`/`I4`/`V6`) & potenslagsmassa | Pass ($< 10^{-6}$) |
| **Effekt-vridmoment & noll dubbelräkning** | $P_b = T\omega$, $\text{BMEP} = \text{IMEP}_g - \text{PMEP} - \text{FMEP} + \text{MEP}_{\text{tc}}$ inkl. HP railpump, IC-$\Delta p$, viskofläkt & sidotryck | Pass (exakt) |
| **1:a huvudsatsens energibalans (Level 1–3+ & fordon)** | $|\dot{Q}_{\text{fuel}} - \Sigma(\text{outputs})| / \dot{Q}_{\text{fuel}} < 10^{-6}$ över alla 6 bränslen, 6 laddtyper, kallväggsanrikning, ECU-limit & Wiebe+ RK4 ($\sim 10^{-16}\text{–}10^{-15}$) | Pass ($< 10^{-6}$) |
| **Kompressorkarta, Stodola VGT & $\text{H}_2$-paritet** | `0,00 %` $\text{H}_2$-flödesparitet, `0/0/0` surge/choke/övervarv på 8/8 presets, fysisk kraftturbin | Pass |
| **ECU-paritet, Dyno-absorber & 8-Noders skalning** | `< 0,6 %` stock-vs-ECU, `0,043 %` torque-limit, `218–297 °C` termiskt band (`1.4 L–24 L`), 0 rpm kallstart | Pass |
| **Level 3+ Wiebe+ RK4** | Parallell RK4 `motoredPressurePa`, Eng RI, Livengood-Wu knackintegral, VEB+ `8,54 bar` PMEP | Pass ($\sim 10^{-16}\text{–}10^{-15}$) |
| **Fordon, Frakt-KPI:er & `gradeCheck`** | Bit-identisk determinism, `roadEnergyClosureError < 0.005`, 74 t `<` 40 t i `g CO₂/(t·km)`, `±0,44 km/h` `gradeCheck`-avstämning, aktiv VEB vs. passiv broms | Pass |
| **Hållbarhet, Coffin-Manson LCF & B10-Rådgivare** | 8/8 presets `> 10 800 h` rated, Al-topp `> 3×` CGI LCF, 5 fellmodeller, B10 sensitivity `< 40 ms` | Pass |
| **3D-Kollisioner, Draw Calls & Crank-Angle Audio** | `conRodAngleRad`-låsning, 9×6 kollisionsfrihet @ `1.55×`, V12 `88 <= 110` draw calls, V8/Boxer/I5/V10 tändningsintervall & transienter | Pass |
| **i18n-paritet, SI-enheter, Worker Slots & IndexedDB** | 100 % rekursiv SV/EN-paritet, `units.ts` + `chartUtils.ts`, `SimAbortError` single-flight slots & kraschåterstart, komprimerad atomisk IndexedDB | Pass |

---

## 7. Återstående kalibrering för kommande fas

* **Fas 5**: Marknads-, kontrakts-, garanti- och produktionsekonomi i karriärläge (1980–2050).
