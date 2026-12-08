# PHYSICS.md — Fysik- och Termodynamikmodell (Level 1 + Level 2 + Valfri Level 3+)

Detta dokument redovisar samtliga ekvationer, SI-enheter, antaganden, kalibreringsparametrar, begränsningar och giltighetsområden i **Engine Works Level 1 + Level 2 + Valfri Level 3+** (`v0.5.0`), inklusive $C^1$-slät kamandning, fysisk kraftturbins-turbo-compound, skalat 8-noders termiskt nätverk, 9-layouts balans, Level 3 Wiebe+, Coffin-Manson LCF, vätgasdrift ($\text{H}_2$-ICE) och 20 Hz tungfordonsdynamik.

## 1. Enhetskonvention

Alla interna beräkningar i `src/sim/` sker i strikta SI-enheter (`m`, `m³`, `kg`, `s`, `Pa`, `K`, `J`, `W`, `N·m`, `rad/s`, `kg/J`, `kg/(kg·m)`). Konvertering till `kW`, `hk` ($1\text{ hk} = 735.49875\text{ W}$), `Nm`, `bar`, `MPa`, `°C`, `g/kWh`, `l/h`, `kg/h`, `L/100 km`, `L/(100 t·km)` och `g CO₂/(t·km)` sker uteslutande i `src/utils/units.ts`.

---

## 2. Geometri, Vevslängskinematik & 9-Layouts Vevharmonisk Balans

**Källa**: Heywood, *Internal Combustion Engine Fundamentals*, 2:a uppl. (2018), kap. 2.2; Taylor, *The Internal-Combustion Engine in Theory and Practice*.

* Cylinderarea: $A_p = \frac{\pi}{4} B^2$ $[\text{m}^2]$
* Slagvolym per cylinder & totalt: $V_c = A_p S$, $V_d = N_{\text{cyl}} V_c$ $[\text{m}^3]$
* Förbränningsrumsvolym: $V_{\text{cl}} = \frac{V_c}{r_c - 1}$ $[\text{m}^3]$
* Vevradie & vevstaksförhållande: $R = S / 2$, $\lambda_r = R / L_{\text{rod}}$ (klampat så $1.45 \le L_{\text{rod}}/S \le 2.35$)
* Momentan kolvposition från ÖD:
  $$s(\theta) = R\left(1 - \cos\theta + \frac{1}{\lambda_r}\left(1 - \sqrt{1 - \lambda_r^2 \sin^2\theta}\right)\right)$$
* Momentan kolvhastighet:
  $$v_p(\theta) = \omega R\left(\sin\theta + \frac{\lambda_r \sin\theta \cos\theta}{\sqrt{1 - \lambda_r^2 \sin^2\theta}}\right)$$
* Exakt kolvacceleration $a_p(\theta) = \frac{d^2 s}{dt^2}$ med toppvärde vid ÖD: $a_{\max} = \omega^2 R (1 + \lambda_r)$.
* Medelkolvhastighet: $\bar{S}_p = 2 S \frac{N}{60}$ $[\text{m/s}]$.
* **Slät potenslagsskalning av torrvikt & svänghjuls-/vevaxelinerti (`geometry.ts`)** *(v0.5.0)*: Skalad över hela spannet från kompakta motorer (`1.4 L Al I3`: `126 kg`, $J = 0.186\text{ kg}\cdot\text{m}^2$) till tunga lastbils- och V12-motorer (`12.8 L HD-13`: `1 194 kg`, $J = 2.86\text{ kg}\cdot\text{m}^2$), inklusive laddluftkylarens och avgasefterbehandlingens vikt/kostnad.
* **Analytisk 9-layouts vevharmonisk balans (`LAYOUT_SPECS`, `GeometrySummary`)** *(v0.5.0)*:
  * Varje konfiguration anger `primaryUnbalance`, `secondaryUnbalance` och `requiresBalanceShaft`.
  * **`I6`, `V12` och `BOXER-6`** har inneboende perfekt 1:a- och 2:a-ordnings kraft- och momentbalans (`0.0 / 0.0`, `requiresBalanceShaft = false`); **`V8` (90° cross-plane)** balanseras med motvikter.
  * **`I3`** (120° vippningsmoment `0.85/0.85`), **`I4`** (2:a ordningens vertikala skakkraft `0.0/1.0`) och **`V6`** (60° vippningsmoment `0.45/0.25`) sätter `requiresBalanceShaft = true`, vilket fysikaliskt adderar balansaxelns massa, tillverkningskostnad och parasitiska friktion (`balanceShaftFmepBar`).

---

## 3. $C^1$-Kamandning, Laddning, Kraftturbin & Level 2 Dynamisk Turboinerti

**Källor**: Heywood kap. 6; SAE J1826; Jensen & Kristensen (SAE 910070, 1991); Moraal & Kolmanovsky (SAE 1999-01-0908).

> **Transparensnotering**: Kompressorkartorna i `src/sim/turbo/compressorMap.ts` är uttryckligen märkta som **syntetiska fysikbaserade kartor (`isSyntheticMap: true`)** parametriserade ur dimensionslösa turbomaskinsprinciper — inte leverantörsspecifika OEM-bänkdata.

* **$C^1$-slät asymmetrisk Gaussisk kamandning & gasväxlingsspolning (`computeVolumetricEfficiency`)** *(v0.5.0)*:
  $$\delta = \frac{\bar{S}_p - \bar{S}_{p,\text{opt}}}{\max(3,\; \bar{S}_{p,\text{opt}})}, \qquad \eta_{\text{cam}}(\bar{S}_p) = f_{\text{peak}} \exp\!\left(-k_{\pm}\,\delta^2\right), \quad k_{\pm} = \begin{cases} k_{\text{low}}, & \delta < 0 \\ k_{\text{high}}, & \delta \ge 0 \end{cases}$$
  Funktionen är strikt $C^1$-kontinuerlig över $\bar{S}_{p,\text{opt}}$ ($\eta'_{\text{cam}}(\bar{S}_{p,\text{opt}}) = 0$, max 15 rpm-steg `0.16–0.34 %`), kombinerad med Mach-index-strypning ($Z > 0.35$) och ventilöverlappskänslighet (`overlapScavengingFactor`) mot tryckförhållandet `backpressureRatio` $= p_{\text{exh}}/p_{\text{int}}$.
* **SAE J1826 korrigerat luftmassflöde**:
  $$\dot{m}_{\text{corr}} = \dot{m}_a \frac{\sqrt{T_0 / T_{\text{ref}}}}{p_0 / p_{\text{ref}}}, \quad T_{\text{ref}} = 298.15\text{ K},\; p_{\text{ref}} = 101\,325\text{ Pa}$$
  Sann volymetrisk verkningsgrad, $\text{H}_2$-kvalitetsreglering, SI-förångningskylning och gasformig insugsundanträngning kopplas direkt in i `evaluateCompressorMapPoint` (ger **`0.00 %`** avvikelse i $\text{H}_2$-delastens kompressorflöde).
* **6 Turbotopologier & Dimensionsskalning**: `naturally_aspirated`, `single_turbo`, `twin_turbo`, `sequential_turbo` (med massbevarande sekundär axel `secondaryTurboOmegaRadS` vid överkoppling), `vgt_turbo` (VGT PI-skovelstängning) och `compound_turbo` + `turboSizeFactor` $\in [0.65, 1.55]$. Hjulskala $s_D = \sqrt{\dot{m}_{\text{design}} / 0.56}$, $N_{\text{tc,max}} \propto s_D^{-1}$, $J_{\text{tc}} \propto s_D^4$.
* **Fysikalisk nedströms kraftturbin för `compound_turbo` (`cycleModel.ts`)** *(v0.5.0)*:
  $$P_{\text{pt}} = \min\!\left(0.65\,\dot{Q}_{\text{exh,raw}},\;\; \dot{m}_{\text{exh}}\, c_{p,\text{exh}}\, T_{\text{post}}\, \eta_{\text{pt}}\, \eta_{\text{gear}}\left(1 - \text{PR}_{\text{pt}}^{-\gamma_{\text{exp}}}\right)\right)$$
  med $\eta_{\text{pt}} = 0.78$, $\eta_{\text{gear}} = 0.94$, $\gamma_{\text{exp}} = 0.242$ och temperatur efter primärturbin $T_{\text{post}}$ härledd ur kompressorns effektuttag. Ökat avgasmottryck (`exhaustRestrictionFactor`) minskar $\text{PR}_{\text{pt}}$ och sänker därmed $P_{\text{pt}}$ fysikaliskt under strikt 1:a huvudsatsen ($< 10^{-6}$).
* **Level 2 Dynamisk Turbininerti, Stodola-mottryck & Plenumfyllning ($\Delta t = 10\text{ ms}$)**:
  $$J_{\text{tc}} \frac{d\omega_{\text{tc}}}{dt} = \eta_m M_{\text{turb}} - M_{\text{comp}} - B_{\text{bearing}}\omega_{\text{tc}}, \qquad \pi_t = 1 + 2.35\left(\frac{\dot{m}_t\sqrt{T_{\text{exh}}/800}}{\dot{m}_{\text{design}}\cdot A_{\text{VGT}}}\right)^{1.65}$$
  Stodola-dynamiskt pre-turbinmottryck (`dynamicExhaustPressurePa`, ovanför $p_0 + \Delta p_{\text{aftertreatment}}$) återkopplas till PMEP och gasväxlingsspolning så att VGT-stängning vid tip-in bygger både snabbare boost och högre momentant mottryck.
* **Isentropisk kompression, Laddluftkylarens $\Delta p_{\text{ic}}$ & Heat-Soak** *(v0.5.0)*:
  $$T_{\text{comp}} = T_0\left[1 + \frac{1}{\eta_c}\left(\pi_c^{\frac{\gamma_a - 1}{\gamma_a}} - 1\right)\right], \quad T_{\text{int}} = T_{\text{comp}} - \varepsilon_{\text{ic}}(T_{\text{comp}} - T_0)$$
  Laddluftkylaren ger ett strömningsberoende tryckfall $\Delta p_{\text{ic}} \propto (\dot{m}_a/\dot{m}_{\text{ref}})^2 \cdot (\varepsilon_{\text{ic}}/0.85)^{1.35}$ (`6–14 kPa` vid märkeffekt; noll för sugmotor) och termisk heat-soak från `thermalNodes.chargeAirTempK` återkopplas i insugsdensiteten med kontinuitetskonsistent omvärdering av kompressorkartan.

---

## 4. Sex Bränslemodeller, Förångningskylning, Kallväggsanrikning, SI-Knackning & Vätgas ($\text{H}_2$-ICE)

| Bränsle | Cykel | $Q_{\text{LHV}}$ [MJ/kg] | $\text{AFR}_s$ | Oktantal (RON) | Förångningsvärme $h_{fg}$ [kJ/kg] | $\text{CO}_2$ [kg/kg] |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| **Diesel (EN 590)** | CI | 42,7 | 14,5 | — | 250 | 3,16 |
| **HPDI LNG Dual-Fuel** | CI | 50,0 ($\text{CH}_4$) + pilot | 17,2 ($\text{CH}_4$) | — | 510 | 2,75 ($\text{CH}_4$) |
| **Bensin 98 RON** | SI | 43,5 | 14,7 | 98 | 350 | 3,15 |
| **Etanol E85** | SI | 29,2 | 9,8 | 105 | 840 | 2,06 |
| **CNG Naturgas** | SI | 48,0 | 17,2 | 125 | 0 (gas) | 2,75 |
| **Vätgas ($\text{H}_2$-ICE)** | SI | 120,0 | 34,3 | 130 | 0 (gas, 700 bar ref $40\text{ kg/m}^3$) | 0,00 |

* **Förångningskylning (SI)**: $\Delta T_{\text{evap}} = f_{\text{evap}} \frac{h_{fg}}{\lambda \cdot \text{AFR}_s \cdot c_{p,a}}$ (E85 ~3,5× kraftigare än bensin).
* **Kallväggsförångning & HPDI låglastpilot (`fuelModel.ts`)** *(v0.5.0)*:
  * Vid kylvätsketemperatur $< 323\text{ K}$ ($50^\circ\text{C}$) tillämpas bränslespecifik kallväggsanrikning och förbränningsstraff (`E85 > Bensin > Diesel > CNG/H₂ = 0`) under bibehållen 1:a huvudsatsen ($< 10^{-6}$).
  * `getEffectiveFuelPropertiesForLoad()` modellerar ett realistiskt låglastgolv för HPDI-dieselpiloten så att metanandelen minskar fysikaliskt nära tomgång.
* **Fysikalisk SI-knackningsmodell (`computeSiKnockIndex`)**: Douaud–Eyzat-inspirerad indikator av $T_2$, $p_2$, RON, tändförställning, borrning, varvtal, anrikning samt *(v0.5.0)* **kolvkronetemperatur (`thermalNodes.pistonTempK`)** som höjer knack- och ytförtändningsrisken under termisk belastning.
* **Vätgasförbränning ($\text{H}_2$-ICE, Verhelst & Wallner 2009)**:
  * **PFI vs. DI via `injectionPressurePa`**: DI efter IVC ($p_{\text{inj}} \ge 20\text{ bar}$) har `0` luftundanträngning; PFI ($p_{\text{inj}} < 20\text{ bar}$) tränger undan luft enligt $y_{\text{H}_2}(\lambda) = \frac{1}{1 + 2.387\,\lambda}$.
  * **Ultramager kvalitetsreglering**: Minimal spjällstrypning först under `25 %` last, väggvärmemultiplikator `1.12×`, förtändnings-/baktändningsindex kopplat till `pistonTempK` och exakt `0,0 g CO₂/kWh` tank-to-wheel.

---

## 5. Interaktiva 2D/3D ECU-kartor & Stock-Paritet (`src/sim/ecu/ecuMaps.ts`)

* Bilinjär interpolering över `8 × 6` (`RPM × Last`) tabeller (`fuelMapKg`, `boostTargetMapPa`, `timingMapDegBTDC`, `railPressureMapPa`, `lambdaTargetMap`) samt 1D-kurvor (`torqueLimitNm`, `throttleResponseCurve`, `engineBrakeMapFraction`) och `thermalDerating`.
* **Stock-vs-ECU-paritet & Sanering** *(v0.5.0)*: CI-railskalning och $\text{H}_2$-`powerKneeRpm` (med harmonisk ekvivalensförhållande-interpolering) bakas in direkt i standardkartorna, CI-`0.84`-knät är borttaget för SI-bränslen och dubbel `load^1.35`-skalning elimineras när `targetBoostOverridePa` är aktiv (`< 0.6 %` max avvikelse mot stock över alla 8 referensmotorer). `sanitizeEcuCalibration()` validerar axlar, ändlighet och SI-gränser vid backup-import.
* **4-stegs klamrad sekant-/bisektionsmomentbegränsning (`cycleModel.ts`)** *(v0.5.0)*: Skalar insprutad bränslemassa konserverande och löser om hela termodynamiken till `torqueLimitNm` inom **`0.043 %`** (@ 1 800 Nm) med exakt 1:a huvudsatsen-residual `0`.

---

## 6. Termodynamisk Cykel, Noll "Free-Lunch" FMEP/PMEP & Energibalans

* **Limited-Pressure (Seiliger / Dual) Cycle**: Reell $\gamma_{\text{eff}}(\lambda) \approx 1.31\text{–}1.35$, Woschni-skalad väggvärmeförlust $f_{\text{heat}} \in [0.11, 0.30]$, tryckstegring $\alpha = p_3/p_2$ och cutoff $\beta = V_4/V_3$:
  $$\eta_{\text{dual}} = 1 - \frac{1}{r_c^{\gamma_{\text{eff}}-1}} \cdot \frac{\alpha \beta^{\gamma_{\text{eff}}} - 1}{(\alpha - 1) + \gamma_{\text{eff}} \alpha (\beta - 1)}$$
* **Strikt separerade förluster (ingen dubbelräkning & noll "free-lunch sliders")**:
  * $\text{PMEP} = \max\left(8\text{ kPa},\; (p_{\text{exh}} - p_{\text{int}}) + \Delta p_{\text{valve}}(Z) + \Delta p_{\text{engineBrake}}\right)$ med `engineBrakeType: 'exhaust_brake' | 'veb_plus'` (`12.8 bar` 4V CI VEB+ vs. `5.8 bar` avgasbroms).
  * $\text{IMEP}_n = \text{IMEP}_g - \text{PMEP}$.
  * **Modifierad Chen-Flynn + Parasitisk FMEP** *(utökad v0.5.0)*:
    $$\text{FMEP}_{\text{core}} = \left(0.24 + 0.0034\,p_{\max,\text{bar}} + 0.052\,\bar{S}_p + 0.0021\,\bar{S}_p^2\right) f_{\text{layout}} f_{\text{lube}} f_{\text{side}}(\lambda_r) f_{\text{visc}}(T_{\text{oil}}) \quad [\text{bar}]$$
    där sidotrycksfaktorn $f_{\text{side}}(\lambda_r) = \text{clamp}(1 + 0.55(\lambda_r - 0.295),\; 0.92,\; 1.12)$ ger fysisk vinst för längre vevstake. Till kärnfriktionen adderas:
    1. **Exakt hydrauliskt HP railpumps-FMEP**: $\text{FMEP}_{\text{rail}} = \frac{\dot{V}_{\text{fuel}}\,P_{\text{rail}}}{\eta_{\text{hp}}\,V_d\,f_{\text{cyc}}}$ ($\eta_{\text{hp}} = 0.72$; separat pilot/LNG-arbete för HPDI; `0` för tryckreglerad CNG/$\text{H}_2$).
    2. **$\text{RPM}^2$-vattenpump & viskofläkt**: $f_{\text{wp}} \propto 0.28 + 0.72(N/N_{\text{rated}})^2$ plus temperaturkopplad kylfläkt ovanför `92 °C` ($365.15\text{ K}$).
    3. **Oljepump & `variable_displacement`-avlastning**: Delastavlastning $0.58 + 0.42\cdot\text{throttle}$ för variabel oljepump.
    4. **Ventiltåg & balansaxel**: `valvetrainFrictionBar` + `balanceShaftFmepBar` för `I3`/`I4`/`V6`.
  * $\text{BMEP} = \text{IMEP}_n - \text{FMEP} + \text{MEP}_{\text{tc}}$, $T = \frac{\text{BMEP}\cdot V_d}{4\pi}$, $P_b = T\omega$, $\text{BSFC} = \dot{m}_f / P_b$.
* **1:a huvudsatsens energibalans** verifieras för varje drivande driftpunkt ($P_b \ge 0$):
  $$\frac{\left|\dot{Q}_{\text{fuel}} - \left(P_b + \dot{Q}_{\text{friction}} + \dot{Q}_{\text{pumping}} + \dot{Q}_{\text{coolant}} + \dot{Q}_{\text{exhaust}} + \dot{Q}_{\text{unburned}}\right)\right|}{\dot{Q}_{\text{fuel}}} < 10^{-6}$$
* **Dyno-absorber & Diagnostik (`dynamometer.ts`)** *(v0.5.0)*: Sluten PI-gas + varvtalshållande broms på `constant_torque`/`constant_power`, 0 rpm startmotorvevning (`crankTimeToFireS`, `peakColdFmepPa`), 240 s fullast-uthållighet (`timeToThermalDerateS`) och transient momentstigtid (`torqueRiseTime10To90S`).

---

## 7. Skalat 8-Noders Dynamiskt Termiskt Nätverk (`src/sim/thermal/thermalModel.ts`)

Integreras deterministiskt med **semi-implicit noduppdatering** (ovillkorligt numeriskt stabil över `1 L–32 L` och $\Delta t \le 0.5\text{ s}$) över åtta kopplade termiska kapacitanser:

* **Geometrisk, material- & oljemunstycksskalning av alla 6 interna konduktanser** *(v0.5.0)*:
  $$G_{ij} = G_{ij,\text{ref}} \cdot \left(\frac{V_d}{0.0128}\right)^{2/3} \cdot k_{\text{mat}} \cdot f_{\text{jet}}$$
  där `high_pressure_hd` ger $f_{\text{jet}} = 1.25\times$ kolvkylning (oljemunstycken). Detta kalibrerar kolvkronans jämvikt över hela motorregistret (`1.4 L Al I3: 218 °C`, `12.8 L HD-13: ~259 °C`, `24 L V12: 297 °C`).
* **Fartvindskylning (Ram-Air Radiator Modulation)** *(v0.5.0)*: Valfri sjunde parameter `vehicleSpeedMs` modulerar kylaravledning med:
  $$f_{\text{ram}}(v) = 0.72 + 0.28\cdot\text{clamp}\!\left(\frac{v}{22.2},\; 0,\; 1.3\right)$$
  (standard `1.0` i stationär provcell; $\max(0, v + v_{\text{headwind}})$ i fordonssimulatorn).
* **De 8 noderna & termisk återkoppling**:
  1. **Kolvkrona (`pistonTempK`)**: 28 % väggvärme + 25 % ringfriktion → oljemunstycken + foder; återkopplas till SI-knackning / $\text{H}_2$-ytförtändning och kolvkrypning.
  2. **Topplock (`headTempK`)**: 46 % väggvärme + avgasport + 22 % motorbromsvärme → kylvätska + block.
  3. **Motorblock (`blockTempK`)**: 26 % väggvärme + 25 % friktion + ledning från kolv/topp → kylvätska + omgivning.
  4. **Motorolja (`oilTempK`)**: 50 % lager-/ventiltågsfriktion + kolvkylningsvärme → oljekylare; styr $f_{\text{visc}}(T_{\text{oil}}) \in [0.94, 1.85]$ och oljetryck.
  5. **Kylvätska (`coolantTempK`)**: Termostat (`80–94 °C`) × $f_{\text{ram}}(v)$ → omgivning; styr kallväggsanrikning ($< 50^\circ\text{C}$) och viskofläkt ($> 92^\circ\text{C}$).
  6. **Avgassystem (`exhaustSystemTempK`)**: 1:a ordningens tröghet mot $T_{\text{exh}}$; driver live EGT-svartkroppsglöd i 3D.
  7. **Turbohus (`turboHousingTempK`)**: Kopplat mellan avgassystem och olje-/vattenkylning.
  8. **Laddluft (`chargeAirTempK`)**: Plenum-/laddluftkylartröghet ($\tau \approx 0.65\text{ s}$); återkopplar heat-soak till insugsdensiteten i `cycleModel.ts`.

---

## 8. Valfri Level 3+ — 0D Vevaxelvinkelupplöst Wiebe+ & Woschni RK4 (`src/sim/thermodynamics/wiebeLevel3.ts`)

> **Transparensnotering**: Level 3+ är en strikt valfri **0D enkelzons vevaxelvinkelupplöst modell (`1° CA`, `721` punkter över `-360°..+360°`)** som exekveras on-demand i Web Worker (~1 ms, `0 ms` FPS-påverkan på Level 1/2). Modellen är **inte** 1D gasdynamik (tryckvågor/pulsturbo) och **inte** 3D CFD.

* **Level-1-förankrad gasmassa & sammansättningsberoende $c_v(T, \phi, x_b)$** *(v0.5.0)*:
  * `trappedMassKg` förankras direkt i Level 1:s `airMassPerCylKg * (1 + x_res) + fuelMassPerCylKg` (eliminerar 2V-massfel) och ECU-setpoints matas med rå gaspedal (ingen dubbel `throttleResponseCurve`).
  * Specifik värmekapacitet varierar kontinuerligt mellan oförbränd och förbränd gas ($c_v(T, \phi, x_b)$ förankrad vid $T_{\text{ref}} = 298.15\text{ K}$ med sluten kvadratisk inversion $U \leftrightarrow T$), vilket ger 1:a huvudsatsen-residualer $\sim 10^{-16}\text{–}10^{-15}$.
* **Normaliserad Wiebe ($a = 5.0$) + HPDI-pilotkoppling**: Dubbel-Wiebe (`diesel`, `lng_dual_fuel`, där `pilotFuelEnergyShare` styr tändfördröjning och förblandad spik) vs. enkel-Wiebe (`gasoline`, `ethanol_e85`, `cng`, `hydrogen`).
* **Woschni (`SAE 670931`) + Parallell sann RK4 motored-referens (`motoredPressurePa`)** *(v0.5.0)*: En separat motored RK4-integrering (utan förbränning, med Woschni-väggförlust) integreras parallellt och ger både $p_{\text{mot}}(\theta)$ för Woschni-termen och den streckade motored-referenskurvan samt $dp/d\theta$ i `WiebeCharts`.
* **Eng (2002, SAE 2002-01-2859) Combustion Ringing Intensity** *(v0.5.0)*:
  $$\text{RI} = \frac{\left(\beta_{\text{Eng}}\,(dp/dt)_{\max}\right)^2}{2\gamma p_{\max}} \sqrt{\gamma R T_{\max}} \quad [\text{W/m}^2], \qquad \beta_{\text{Eng}} = 0.05\text{ ms}$$
* **Livengood-Wu / Douaud-Eyzat vevaxelvinkelupplöst knackintegral (SI)** *(v0.5.0)*:
  $$I_{\text{knock}} = \int_{\text{IVC}}^{x_b = 0.92} \frac{dt}{\tau(p, T_u, \text{ON})}, \qquad \tau = 0.01768\left(\frac{\text{ON}}{100}\right)^{3.4017} p_{\text{bar}}^{-1.7}\exp\!\left(\frac{3800}{T_u}\right)$$
  med exakt interpolerad tändningsvinkel `knockOnsetAngleDeg` när $I_{\text{knock}} \ge 1.0$.
* **Kamkopplad gasväxling & VEB+ dekompressionsögla** *(v0.5.0)*: `ivcDeg`/`evoDeg` kopplas till `camProfile`. Vid aktiv 4V CI `veb_plus` öppnas en dekompressionsventil nära ÖD (`-18°..+22° ATDC`) med fysikaliskt mass- och entalpiutflöde (`dMass`, `dHVent`), vilket skapar en negativ pumpögla på **`8.54 bar` PMEP** (HD-13 @ 2 100 rpm) utan dubbelräkning.

---

## 9. Longitudinell Tungfordonsdynamik, Frakt-KPI:er & Växelmedveten `gradeCheck` (`src/sim/vehicle/`)

Integreras deterministiskt vid fast tidssteg $\Delta t = 0.05\text{ s}$ (`20 Hz`, $2\times 0.025\text{ s}$ turbo-delsteg) i Web Worker:

* **Färdmotstånd, Motvind & Barometrisk + ISA Höjdkorrigering** *(utökad v0.5.0)*:
  $$p_{\text{amb}}(z) = p_0\left(1 - 2.25577\times 10^{-5}\,z\right)^{5.25588}, \qquad T_{\text{amb}}(z) = T_0 - 0.0065\,z$$
  $$F_{\text{res}} = \tfrac{1}{2}\rho_{\text{air}} C_d A (v + v_w)|v + v_w| + C_{rr} k_{\text{surf}} m g \cos\alpha \tanh(v/0.15) + m g \sin\alpha$$
  där `headwindMs` ($v_w \in [-25, +25]\text{ m/s}$) påverkar både luftmotstånd och kylarflöde $\max(0, v + v_w)$.
* **Exakt reflekterad rotationsinerti & riktningsberoende drivlineverkningsgrad**:
  $$m_{\text{eff}}(g) = m + \frac{J_{\text{wheels}}}{r_w^2} + \frac{J_{\text{driveline}} i_a^2}{r_w^2} + \phi_{\text{lock}} \frac{J_{\text{eng}} (i_g i_a)^2}{r_w^2}, \qquad \frac{dv}{dt} = \frac{F_{\text{drive}} - F_{\text{service\_brk}} - F_{\text{res}}}{m_{\text{eff}}(g)}$$
  Drivning multiplicerar med $\eta_{\text{dl}}$, retardering dividerar med $\eta_{\text{dl}}$; noll dubbelräkning mot motorns `FMEP`.
* **Nyttolastkoppling, Frakt-KPI:er, Farthållare & Accelerationsmått** *(v0.5.0)*:
  * `computeEffectivePayloadKg()` kopplar motorns torrviktsavvikelse mot referensvikten `1 195 kg` direkt in i tillåten nyttolast $m_{\text{payload}} = \max(0,\; m_{\text{gross}} - m_{\text{tare,eff}})$ (`25,5 t` på 40 t Semi, `42,2 t` på 64 t, `49,7 t` på 74 t HCT).
  * Exporterar rena SI-fraktmått (`fuelVolumePerKgM` → `L/(100 t·km)`, `co2MassPerKgM` → `g CO₂/(t·km)`), delstegsinterpolerade accelerationsmått (`0–50`, `0–80`, `40–80 km/h`), konfigurerbar `cruiseSpeedCapMs` (`15–30 m/s`) & `shiftRpmOffset` (`-250..+300 rpm`), samt oberoende hjul-till-väg mekanisk energibalanskontroll (`roadEnergyClosureError < 0.005`).
* **Växelmedveten backtagningslösare (`evaluateGearAwareGrade` i `gradeCheck.ts`)** *(v0.5.0)*: Delar `getDrivelineEfficiency`, `auxiliaryPowerW`, ISA-luftdensitet, motvind och `evaluateOperatingPoint` med `vehicleSim.ts` och löser exakt jämviktshastighet över varje växel $g = 1..N$ (träffar 20 Hz-simuleringen inom **`±0.44 km/h`** på 74 t +4,5 % och Alppass 64 t +5,5 % @ 1 280 m ö.h.).
* **VEB+ Prioritet 1 vs. Klumpad Termisk Färdbroms-ODE (Prioritet 2)**: Oförändrad gjutjärnskapacitans $C_{\text{brk}} = 36\,480 \cdot N_{\text{axles}}\text{ J/K}$, fading $> 450^\circ\text{C}$ ned till `0.35` vid `670 °C`, och strikt separation mellan aktiv VEB och `passiveEngineRetardingWorkJ`.

---

## 10. Deterministisk Hållbarhet — Palmgren-Miner / Arrhenius, Coffin-Manson LCF & B10-Rådgivare (`src/sim/durability/`)

> **Transparensnotering**: Ren nedströms observatör utan slump (`Math.random()` förbjudet) och utan magiska momentmultiplikatorer i `cycleModel.ts`. Utgör en deterministisk Palmgren-Miner / Arrhenius / Coffin-Manson B10-ekvivalent — **inte** 3D FEA eller stokastisk Weibull-analys.

* **Linjär ackumulering över 5 delsystem (16 grundorsaker)** *(uppdaterad v0.5.0)*:
  1. **Ram- & vevlager (`bearings`)**: ISO 281 $m_b = 3.33$, delad V-vevtappsfaktor **`1.06×`** (`layoutSpec.banks === 2 && layout !== 'BOXER'`), oljetrycksbrist, hetoljeförtunning, kalloljesvält och SI-knackimpuls.
  2. **Kolvar & kolvringar (`pistons`)**: Mekanisk PCP-/Archard-last × vevstaks-sidotrycksfaktor $f_{\text{skirt}} = \text{clamp}(1 + 1.2(\lambda_r - 0.295), 0.85, 1.25)$ + Arrhenius krypning kalibrerad mot 8-noders kolvjämvikt ($T_{p,\max} = 345^\circ\text{C}$ smitt stål / $280^\circ\text{C}$ smitt aluminium, $E_a/R_u = 26\,000\text{ K}$) + SI-detonation.
  3. **Topplockspackning (`headGasket`)**: Bult-/eldringsutmattning ($m_g = 4.2$, bimetallisk $k_{\text{bi}} = 1.25$) + kylvätskeöverhettning ($> 102^\circ\text{C}$) och topp/block-gradient ($> 35\text{ K}$) med $k_{\text{warp}} \in \{0.85\text{ CGI}, 1.0\text{ järn}, 1.8\text{ Al}\}$.
  4. **Turboaggregat (`turbo`)**: Exakt `0` för sugmotorer; centrifugallast $r_{\text{tc}}^{5.5}$, kallolja, Arrhenius turbin-EGT ($18\,000\text{ K}$) och kompressorsurge-chock.
  5. **Ventiltåg & övervarv (`valvetrain`)**: Kam-/masskraftsslitage + brant ventilflyt ovanför `redlineRpm`.
* **Coffin-Manson Termisk Lågcykelutmattning (LCF)** *(v0.5.0)*:
  $$\dot{D}_{\text{lcf},k} = \frac{f_{\text{cycles}}}{N_{\text{ref},k}}\, k_{\text{mat},k}\left(\frac{\Delta T_k}{\Delta T_{\text{ref},k}}\right)^{b_k} \quad [\text{s}^{-1}]$$
  Appliceras i tvåstegs B10-lösaren (med 9-punkts deterministisk `peak_torque`-varvtalssökning) utifrån verkliga kalla/varma segment-$\Delta T$ för topplockspackning ($b = 2.8$, bimetallisk skjuvfaktor `1.35×`, aluminiumtopp $> 3\times$ CGI i `thermal_shock`), kolvar ($b = 2.5$) och turbohus ($b = 2.6$, VGT `1.35×`).
* **Deterministisk B10-Känslighetsrådgivare (`computeDurabilitySensitivity`)** *(v0.5.0)*: Utvärderar 8 fysikaliska konstruktionsåtgärder (*sänk laddtryck −0,20 bar*, *senarelägg tändning −2°*, *sänk CR −0,5*, *sänk rödmarkering −150 rpm*, *CGI block+topp*, *smidda stålkolvar*, *uppgradera kylning*, *high-pressure HD-smörjning*) off-main-thread i Web Worker (`< 40 ms`) och rangordnar dem efter $\Delta\text{B10}$, $\Delta P$, $\Delta\text{BSFC}$ och $\Delta\text{kostnad}$.

---

## 11. Giltighetsområde & Uttryckliga Begränsningar (Level 1–3+, `v0.5.0`)

* **Giltighetsområde**: 4-takts CI (Diesel, HPDI LNG) och SI (Bensin 98, Etanol E85, CNG, Vätgas $\text{H}_2$-ICE PFI/DI), 70–175 mm borrning, 70–195 mm slag (`~1.4 L–24 L+`), 450–7 200 rpm (SI) / 450–3 600 rpm (CI), samt 12–90 t tunga vägfordon (12–16 växlar).
* **Uttryckliga begränsningar**:
  1. Level 3+ är **0D enkelzons** Wiebe + Woschni — **inte** 1D gasdynamik (tryckvågor/pulsturbo) och **inte** 3D CFD.
  2. Hållbarhetsmodellen är **deterministisk Palmgren-Miner / Arrhenius / Coffin-Manson B10** — **inte** 3D FEA och **inte** stokastisk Weibull-simulering.
  3. Fordonssimulatorn är **1D longitudinell** (ingen sidodynamik, kurvtagning eller däckslir i sidled).
  4. Kompressorkartor är syntetiska fysikbaserade kartor (`isSyntheticMap: true`), inte uppmätta OEM-bänktabeller.
  5. Knacknings- och förtändningsindex samt Livengood-Wu-integralen är 0D-indikatorer, inte 3D kemisk kinetik; försumbara spårmängder $\text{CO}_2$ från smörjolja utelämnas för vätgas.
