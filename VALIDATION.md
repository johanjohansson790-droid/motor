# VALIDATION.md — Vetenskaplig Verifiering & Kalibreringsresultat (Fas 1–4)

Detta dokument redovisar uppmätta simuleringsresultat från **Engine Works (`v0.4.1`)** jämfört mot verifierade europeiska tunglastbilsspecifikationer, 1:a huvudsatsens energibalans (Level 1–3), dynamisk turborespons, 6 bränslen (inkl. $\text{H}_2$-ICE), 8-noders termik, 20 Hz fordonssimulering (40 t / 64 t / 74 t & Alppass VEB+) och deterministisk B10-hållbarhet.

---

## 1. Referensmotorer (8 st) — Uppmätt vs. Mål med Level 2 Kompressorkartor (WOT-svep, ISO 1585)

| Referensmotor | Konf. | Slagvolym (Sim / Mål) | Toppeffekt (Sim / Mål) | Avvikelse P | Max Vridmoment (Sim / Mål) | Avvikelse T | Bästa BSFC | Topp-PCP | Max EGT | Surge/Choke |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **NordicPower HD-9 I6** | I6 | 9,36 L / 9,36 L | 290,5 kW (395 hk) / 279 kW | +4,1 % | 1 730 Nm / 1 750 Nm | −1,1 % | 191,3 g/kWh | 181 bar | 683 °C | 0 / 0 |
| **NordicPower HD-11 I6** | I6 | 10,84 L / 10,84 L | 346,0 kW (470 hk) / 338 kW | +2,4 % | 2 208 Nm / 2 200 Nm | +0,4 % | 190,2 g/kWh | 198 bar | 685 °C | 0 / 0 |
| **NordicPower HD-13 I6** | I6 | 12,78 L / 12,78 L | 379,6 kW (516 hk) / 368 kW | +3,2 % | 2 537 Nm / 2 500 Nm | +1,5 % | 188,2 g/kWh | 204 bar | 677 °C | 0 / 0 |
| **NordicPower HD-16 I6** | I6 | 16,12 L / 16,12 L | 555,1 kW (755 hk) / 551 kW | +0,7 % | 3 612 Nm / 3 550 Nm | +1,7 % | 192,7 g/kWh | 202 bar | 718 °C | 0 / 0 |
| **ScandiaForge V8-16** | V8 | 16,35 L / 16,35 L | 581,3 kW (790 hk) / 566 kW | +2,7 % | 3 701 Nm / 3 700 Nm | +0,03 % | 191,7 g/kWh | 212 bar | 700 °C | 0 / 0 |
| **ScandiaForge V8-17 HD** *(koncept)* | V8 | 17,12 L / 17,12 L | 591,8 kW (805 hk) / 574 kW | +3,1 % | 3 801 Nm / 3 800 Nm | +0,03 % | 190,4 g/kWh | 209 bar | 690 °C | 0 / 0 |
| **NordicPower G13 LNG** *(HPDI)* | I6 | 12,78 L / 12,78 L | 376,5 kW (512 hk) / 368 kW | +2,3 % | 2 519 Nm / 2 500 Nm | +0,8 % | 166,8 g/kWh* | 196 bar | 679 °C | 0 / 0 |
| **NordicPower H13 H2-ICE** *(koncept, LP-DI)* | I6 | 12,78 L / 12,78 L | 322,0 kW (438 hk) / 330 kW | −2,4 % | 2 131 Nm / 2 150 Nm | −0,9 % | 71,9 g/kWh** | 204 bar | 526 °C | 0 / 0 |

*\*HPDI LNG Dual-Fuel: Lägre massbaserad BSFC (166,8 g/kWh) beror på metans högre $Q_{\text{LHV}} = 50,0\text{ MJ/kg}$ (~44,2 % BTE, > 18 % lägre tank-to-wheel $\text{CO}_2$ per kWh).*
*\*\*NordicPower H13 H2-ICE (`ref-h13-h2`, 40 bar LP-DI, $\lambda_{\min} = 2,25$): Massbaserad BSFC `71,9 g/kWh` motsvarar ~41,7 % BTE vid vätgasens $Q_{\text{LHV}} = 120,0\text{ MJ/kg}$ och exakt `0,0 g CO₂/kWh` tank-to-wheel (0 kritiska gränsvärdesöverskridanden).*

---

## 2. Level 3 — Valfri 0D Wiebe + Woschni RK4 (1° CA, 721 punkter, WOT, 6 Bränslen) *(Fas 4)*

Samtliga termer ($W_{\text{gross}}$, $Q_{\text{wall}}$, $\Delta U_{\text{closed}}$, $Q_{\text{unburned}}$) integreras oberoende i RK4 utan subtraktion, vilket ger icke-tautologiska 1:a huvudsatsen-residualer $\sim 10^{-15}$ (krav $< 10^{-6}$):

| Bränsle & Driftpunkt | Wiebe-typ | Topp-PCP @ $\theta_{\text{PCP}}$ | CA10 / CA50 / CA90 | $\Delta\theta_{10\text{–}90}$ | Max $dp/d\theta$ | $Q_{\text{wall}}$ | 1:a huvudsatsen fel |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **Diesel** (HD-13 @ 1 300 rpm) | Double | ~218 bar @ +10° | 2,9° / 13,8° / 29,8° | 26,9° | ~9,0 bar/° | 13,6 % | $< 3\times 10^{-15}$ |
| **HPDI LNG** (G13 @ 1 300 rpm) | Double | 216,0 bar @ +10° | 2,9° / 13,8° / 29,8° | 26,9° | 9,0 bar/° | 13,6 % | $1,66\times 10^{-15}$ |
| **Vätgas H₂-ICE** (H13 @ 1 400 rpm) | Single | 178,2 bar @ +15° | 3,8° / 10,4° / 17,2° | 13,4° | 7,9 bar/° | 12,7 % | $2,35\times 10^{-15}$ |
| **Bensin 98** (SI @ 3 000 rpm) | Single | 101,2 bar @ +21° | 4,3° / 16,2° / 28,5° | 24,2° | — | 9,1 % | $1,55\times 10^{-16}$ |
| **Etanol E85** (SI @ 3 000 rpm) | Single | 112,2 bar @ +20° | 3,3° / 14,6° / 26,3° | 23,0° | — | 9,2 % | $1,89\times 10^{-15}$ |
| **CNG** (SI @ 3 000 rpm) | Single | 88,8 bar @ +19° | 5,6° / 20,5° / 36,0° | 30,4° | — | 8,9 % | $1,61\times 10^{-15}$ |

---

## 3. Fordonssimulering (20 Hz, `dtS = 0.05 s`) — Förbrukning, Backtagning & Alppass VEB+ *(Fas 4)*

Samtliga körningar verifierar energibalansens maxfel `2.2e-16` ($< 10^{-6}$) över alla drivna steg och `0` kompressorsurge:

| Vägprofil & Scenario | Fordon & Motor | Förbrukning / Energi | $\text{CO}_2$ | Hastighet / Backtagning | Toppbromstemp / Fading | VEB-andel |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: |
| **`eu_highway_ecoloop`** (20 km, $\Delta h = 0\text{ m}$) | 40 t Semi + HD-13 (12-vxl Direct 2.47) | **33,5 L/100 km** (`334 kWh/100 km`) | 890 g/km | Snitt **78,3 km/h** | OK | — |
| **`eu_highway_ecoloop`** (20 km, $\Delta h = 0\text{ m}$) | 64 t Nordic + HD-16 (12-vxl OD 3.40) | **50,3 L/100 km** | 1 335 g/km | ~78 km/h | OK | — |
| **`eu_highway_ecoloop`** (20 km, $\Delta h = 0\text{ m}$) | 74 t HCT + HD-16 (16-vxl 3.40) | **58,3 L/100 km** | 1 549 g/km | ~78 km/h | OK | — |
| **`nordic_timber_hct`** (+4,5 % stigning, 2,5 km) | 74 t HCT + HD-16 vs. HD-13 | — | — | Min **45,3 km/h** (HD-16) vs **32,3 km/h** (HD-13) | OK | — |
| **`alpine_pass_veb`** (8,5 km −6,5/−7,5 %) | 40 t Semi + HD-13 (**VEB+ PÅ**) | — | — | 60 km/h nedför | **154 °C** (`fade = false`) | **82 %** |
| **`alpine_pass_veb`** (8,5 km −6,5/−7,5 %) | 40 t Semi + HD-13 (**VEB AV**) | — | — | 60 km/h nedför | **640 °C** (`fade = true`, KRITISK) | 0 % |
| **`alpine_pass_veb`** (+5,5 % / −7,5 %) | 64 t Nordic + HD-16 (**VEB+ PÅ**) | — | — | Min klättring **42,7 km/h** | **256 °C** (`fade = false`, 0 kritiska) | **69 %** |
| **`alpine_pass_veb`** (8,5 km −6,5/−7,5 %) | 64 t Nordic + HD-16 (**VEB AV**) | — | — | 60 km/h nedför | **717 °C** (`fade = true`, KRITISK) | 0 % |

---

## 4. Hållbarhetslabb — Deterministisk B10-Livslängd & 5 Fellmodeller *(Fas 4)*

### 4.1 Referensmotorernas B10-kalibrering (Tvåstegs deterministisk lösare, 10 000 h horisont)

| Motor / Körcykel | Projicerad B10-livslängd | 10 000 h-test | Kommentar |
| :--- | :---: | :---: | :--- |
| **`ref-hd13-i6` — `rated_continuous` (100 % märkeffekt)** | **20 928 h** | Godkänd | Inom målfönster `[12 000, 25 000] h`; `cumulative_fatigue_eol` |
| **`ref-hd13-i6` — `hd_long_haul` (blandad fjärrtransport)** | **40 586 h** (`> 3,0M km`) | Godkänd | Delast ger signifikant längre B10 än 100 % kontinuerlig fullast |
| **Samtliga 8 referensmotorer (inkl. `ref-h13-h2`) @ `rated_continuous`** | **$> 10\,000\text{ h}$** (samtliga 8) | **8 / 8 Godkända** | Balanserad dimensionering över lager, kolvar, packning, turbo och ventiltåg |

### 4.2 Verifierade deterministiska haverilägen (5 delsystem + smörjning + sugmotor)

| Provscenario | Havererat delsystem | Deterministisk grundorsak (`FailureRootCauseId`) | Verifierat utfall |
| :--- | :---: | :--- | :--- |
| Överladdat aluminiumbygge (`3.3 bar`, `420 mg`, CR 19,5) | `headGasket` | `head_gasket_pcp_blowout` | Haveri $< 10\text{ h}$ (~2,3 h) |
| Kylvätskeöverhettning `122 °C` + olja `145 °C` (`2.1 bar`) | `headGasket` | `coolant_overheat_warp` | Haveri `17–37 h` (aluminium 1,8× känsligare) |
| Kraftig SI-knackning (Bensin CR 12, `1.8 bar`, 30° förtändning) | `pistons` | `si_detonation` | Haveri $< 5\text{ h}$ (~0,4 h; `knockIndex > 1.3`) |
| Kontinuerlig kompressorsurge (PR 3,6 @ 950 rpm) | `turbo` | `compressor_surge` | Instant B10 $< 5\text{ h}$ (~0,7 h) |
| Turboövervarvning (`112 %` av $N_{\text{tc,max}}$) | `turbo` | `turbo_overspeed` | Instant B10 $< 50\text{ h}$ (~28,5 h) |
| Kallstartsövergrepp (`-15 °C`, 100 % WOT vs. kall tomgång) | `bearings` | `cold_oil_high_load` | $> 5\times$ högre lagerslitage (`< 4 000 h` vs. `> 20 000 h`) |
| Övervarvning (`2 450 rpm` på `2 100` rödmarkering, +16,7 %) | `valvetrain` | `valvetrain_rpm_overspeed` | Instant B10 $< 120\text{ s}$ (~48 s; haveri inom 60 s) |
| Sugmotor (`naturally_aspirated`) | `turbo` (exkl.) | — | Exakt `turboRatePerS === 0` och `turboOverspeedDamageRatio === 0` |

---

## 5. Verifierade Fysikinvarianter — Fas 1–4 (Automatiserade i Vitest, 16 sviter)

| Invariant | Verifieringsmetod | Resultat |
| :--- | :--- | :---: |
| **Exakt slagvolym & kinematik** | Volvo D11/D13/D16, Scania DC16, TDC/BDC & $a_{\max}=\omega^2 R(1+\lambda)$ | Pass ($< 10^{-6}$) |
| **Effekt-vridmoment & ingen dubbelräkning** | $P_b = T\omega$, $\text{BMEP} = \text{IMEP}_g - \text{PMEP} - \text{FMEP} + \text{MEP}_{\text{tc}}$ (motor + fordon) | Pass (exakt) |
| **1:a huvudsatsens energibalans (alla 6 bränslen, 6 laddtyper, Level 1–3 & fordon)** | $|\dot{Q}_{\text{fuel}} - \Sigma(\text{outputs})| / \dot{Q}_{\text{fuel}} < 10^{-6}$ (inkl. ECU-momentbegränsning & Wiebe RK4 $\sim 10^{-15}$) | Pass ($< 10^{-6}$) |
| **Syntetisk kompressorkarta (Surge / Choke / Overspeed)** | `turboSizeFactor = 0.65` triggar choke; `1.55` @ 3,1 bar VGT triggar surge; alla 8 referensmotorer 0 surge/choke | Pass |
| **Level 2 Turbolag, ECU-kartor & 8-Noders kallstart (-15 °C)** | Tip-in turbolag, bilinjära 8×6 ECU-kartor, kalloljeviskositet $> 1.35\times$ och 2D BSFC-konturkarta | Pass |
| **6 Bränslen inkl. Vätgas $\text{H}_2$-ICE (PFI vs. DI) *(Fas 4)*** | E85 laddkylning, CNG 125 RON, $\text{H}_2$ PFI molär undanträngning vs. DI ($\ge 20\text{ bar}$), `0,0 g CO₂/kWh`, ultramager kvalitetsreglering och förtändnings-/baktändningsindex | Pass |
| **Level 3 0D Wiebe + Woschni RK4 *(Fas 4)*** | Dubbel-Wiebe (CI) vs. enkel-Wiebe (SI), `CA10 < CA50 < CA90`, monoton förtändningsrespons, PMEP-pumpögla och noll `NaN` vid motoring | Pass ($\sim 10^{-15}$) |
| **Fordonssimulering & Alppass VEB+ *(Fas 4)*** | Bit-identisk determinism, `sampleIntervalS`-invarians, 40 t < 64 t < 74 t förbrukning, VEB+ vs. färdbromsfading, rent backstopp (`stalledOnGrade`) | Pass |
| **Hållbarhetslabb & IndexedDB v2 *(Fas 4)*** | Bit-identisk B10, 8/8 referensmotorer $> 10\,000\text{ h}$, 5 fellmodeller, renovering (`overhaulWearState`) och bakåtkompatibel `schemaVersion: 1` backup-import | Pass |
| **3D-Kinematik, Wear-färg & Procedurakustik *(Fas 3–4)*** | 9 arkitekturer, exakt låst vevstakslängd ($< 10^{-6}$), 8-noders termik- & slitagefärg, I6 vs. V8 + $\text{H}_2$ + VEB-akustik | Pass |

---

## 6. Verifieringsnotering `v0.4.1` — Aktiv VEB vs. Passiv Drivlinjebromsning & 6 Dataintegritetskontroller

* **Separation av aktiv VEB och passiv drivlinjebromsning (`vehicleSim.ts`, `VehicleCharts.tsx`)**:
  * När motorbromsen är satt till **Av** (`engineBrakeMode = 'none'`) rapporterar telemetrin exakt **`0 %`** aktiv VEB-andel (`vebBrakingShare === 0`) och **`0 kW`** aktiv VEB-effekt (`activeVebPowerW === 0` i varje sampel), i stället för att felaktigt bokföra motorns naturliga motordragning (PMEP + FMEP) som VEB-bromsning.
  * Passiv motordragning ackumuleras separat som `passiveEngineRetardingWorkJ`, bevaras i fordonets energibalans (`totalRoadSinkJ`, grafserien *Passiv motorbroms*) och ingår i nämnaren för `vebBrakingShare = vebRetardingWorkJ / (vebRetardingWorkJ + passiveEngineRetardingWorkJ + serviceBrakeHeatJ)` utan dubbelräkning.
* **6 låsta dataintegritets- och telemetriregressioner (Vitest + Playwright E2E)**:
  1. Unika standard-ID:n för fordonskörningar (`config.id` + `createdAt`) så att körningar med olika motorer på samma rutt aldrig skriver över varandra i IndexedDB, med full scrollbar körhistorik.
  2. Backup-import (`importFullBackup` → `importedEngineIds`) synkroniserar `activeEngine` direkt i Konstruktör, Topbar och ECU Tuning samt nollställer `hasUnsavedChanges`.
  3. B10-hållbarhetstest (`durability_test`) sparas, exporteras (CSV/JSON `schemaVersion: 2`) och laddas tillbaka med bibehållen `durabilityResult` (B10-projektion och horisont).
  4. Passiv förhandsvisning vid navigering till Fordonstest (`recordWear = false`) lämnar motorns slitagehistorik orörd tills användaren explicit kör (`#btn-vehicle-run`, `recordWear = true`).
  5. Alppass med VEB Av verifierar exakt `0 %` / `0 kW` aktiv VEB samtidigt som `passiveEngineRetardingWorkJ > 0` redovisas i energifördelningen.
  6. Fordonsutmaningar utvärderas asynkront via Web Worker (`simClient.evaluateChallengeAsync`) med resultatcache per `(challengeId, activeEngine)` och noll dubbelkörning vid inlämning.

---

## 7. Återstående kalibrering för kommande fas

* **Fas 5**: Marknads-, kontrakts-, garanti- och produktionsekonomi i karriärläge (1980–2050).

