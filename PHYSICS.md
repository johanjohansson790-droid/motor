# PHYSICS.md — Fysik- och Termodynamikmodell (Level 1 + Level 2)

Detta dokument redovisar samtliga ekvationer, SI-enheter, antaganden, kalibreringsparametrar, begränsningar och giltighetsområden i **Engine Works Level 1 + Level 2** (`v0.2.0`).

## 1. Enhetskonvention

Alla interna beräkningar i `src/sim/` sker i strikta SI-enheter (`m`, `m³`, `kg`, `s`, `Pa`, `K`, `J`, `W`, `N·m`, `rad/s`, `kg/J`). Konvertering till `kW`, `hk` ($1\text{ hk} = 735.49875\text{ W}$), `Nm`, `bar`, `MPa`, `°C`, `g/kWh`, `l/h` och `kg/h` sker uteslutande i `src/utils/units.ts`.

---

## 2. Geometri och Vevslängskinematik

**Källa**: Heywood, *Internal Combustion Engine Fundamentals*, 2:a uppl. (2018), kap. 2.2.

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

---

## 3. Laddning, Syntetiska Kompressorkartor & Level 2 Dynamisk Turboinerti

**Källor**: Heywood kap. 6; SAE J1826 (korrigerat luftflöde); Jensen & Kristensen (1991); Moraal & Kolmanovsky (1999).

> **Transparensnotering**: Kompressorkartorna i `src/sim/turbo/compressorMap.ts` är uttryckligen märkta som **syntetiska fysikbaserade kartor (`isSyntheticMap: true`)** parametriserade ur dimensionslösa turbomaskinsprinciper — inte leverantörsspecifika OEM-bänkdata.

* **SAE J1826 korrigerat luftmassflöde**:
  $$\dot{m}_{\text{corr}} = \dot{m}_a \frac{\sqrt{T_0 / T_{\text{ref}}}}{p_0 / p_{\text{ref}}}, \quad T_{\text{ref}} = 298.15\text{ K},\; p_{\text{ref}} = 101\,325\text{ Pa}$$
* **6 Turbotopologier**: `naturally_aspirated`, `single_turbo`, `twin_turbo` (2 parallella aggregat med halvt flöde/enhet), `sequential_turbo` (stegsatt inkoppling från 1 till 2 aggregat), `vgt_turbo` (variabel munstycksarea), `compound_turbo` (mekanisk kraftturbin) + hjulstorleksfaktor `turboSizeFactor` $\in [0.65, 1.55]$.
* **Dimensionsskalning**: Hjulskala $s_D = \sqrt{\dot{m}_{\text{design}} / 0.56}$, maxvarvtal $N_{\text{tc,max}} \propto s_D^{-1}$ och polar rotorinerti $J_{\text{tc}} \propto s_D^4$ ($J_{\text{ref}} = 5.0\times 10^{-4}\text{ kg}\cdot\text{m}^2$ för 13 L tung diesel).
* **Surge-, Choke- och Verkningsgradsöar**:
  * Surge-linje (ported shroud): $\dot{m}_{\text{surge}}(\pi_c) = \dot{m}_{\text{design}}\left(0.085 + 0.175(\pi_c - 1)^{1.18}\right)$.
  * Choke-linje: $\dot{m}_{\text{choke}}(\pi_c) = \dot{m}_{\text{design}}\left(1.56 - 0.065(\pi_c - 1)^{1.55}\right)$.
  * Elliptiska isentropiska verkningsgradsöar $\eta_c(\dot{m}_{\text{corr}}, \pi_c) \in [0.42, 0.80]$ med tvåstegs fixpunktiteration mot insugsdensitet $\rho_{\text{int}}$.
* **Level 2 Dynamisk Turbininerti & Plenumfyllning (i Dyno Lab, $\Delta t = 10\text{ ms}$)**:
  $$J_{\text{tc}} \frac{d\omega_{\text{tc}}}{dt} = \eta_m M_{\text{turb}} - M_{\text{comp}} - B_{\text{bearing}}\omega_{\text{tc}}$$
  där Stodola-munstycksexpansionen $\pi_t = 1 + 2.35\left(\frac{\dot{m}_t\sqrt{T_{\text{exh}}/800}}{\dot{m}_{\text{design}}\cdot A_{\text{VGT}}}\right)^{1.65}$ bygger turbinmoment direkt vid gaspådrag (tip-in), hydrodynamisk lagerfriktion $B_{\text{bearing}} = 8\times 10^{-6}\text{ N}\cdot\text{m}\cdot\text{s/rad}$, PI-wastegate/VGT-regulator styr mot målladdtryck, och insugsplenumet ($V_{\text{plenum}} \approx 1.6\,V_d$) fylls med tidskonstant $\tau_{\text{plenum}} = \frac{V_{\text{plenum}} p_{\text{int}}}{R_a T_{\text{int}} \dot{m}_a}$.
* **Isentropisk kompression & Laddluftkylning**:
  $$T_{\text{comp}} = T_0\left[1 + \frac{1}{\eta_c}\left(\pi_c^{\frac{\gamma_a - 1}{\gamma_a}} - 1\right)\right], \quad T_{\text{int}} = T_{\text{comp}} - \varepsilon_{\text{ic}}(T_{\text{comp}} - T_0)$$
* **Volymetrisk verkningsgrad & SI-spjällvakuum**: För gnisttända motorer (Bensin, E85, CNG) skapar gasspjället delastvakuum i insuget ($\Delta p_{\text{throttle}}$), vilket ger realistiska delastpumpförluster ($\text{PMEP}$). Gasmotorer (CNG) förlorar dessutom ~9,5 % insugsluftvolym genom portinjicerad gasundanträngning.

---

## 4. Fem Bränslemodeller, Förångningskylning & SI-Knackningsmodell

| Bränsle | Cykel | $Q_{\text{LHV}}$ [MJ/kg] | $\text{AFR}_s$ | Oktantal (RON) | Förångningsvärme $h_{fg}$ [kJ/kg] | $\text{CO}_2$ [kg/kg] |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| **Diesel (EN 590)** | CI | 42,7 | 14,5 | — | 250 | 3,16 |
| **HPDI LNG Dual-Fuel** | CI | 50,0 ($\text{CH}_4$) + pilot | 17,2 ($\text{CH}_4$) | — | 510 | 2,75 ($\text{CH}_4$) |
| **Bensin 98 RON** | SI | 43,5 | 14,7 | 98 | 350 | 3,15 |
| **Etanol E85** | SI | 29,2 | 9,8 | 105 | 840 | 2,06 |
| **CNG Naturgas** | SI | 48,0 | 17,2 | 125 | 0 (gas) | 2,75 |

* **Förångningskylning (SI)**: $\Delta T_{\text{evap}} = f_{\text{evap}} \frac{h_{fg}}{\lambda \cdot \text{AFR}_s \cdot c_{p,a}}$. E85:s höga $h_{fg}$ och lägre $\text{AFR}_s$ ger ~3,5× kraftigare laddkylning än bensin, vilket höjer laddningsdensiteten och knackmarginalen samtidigt som bränslemassflödet per kWh ökar (lägre $Q_{\text{LHV}}$).
* **Fysikalisk SI-knackningsmodell (`computeSiKnockIndex`)**: Douaud–Eyzat-inspirerad knackindikator som väger kompressionstemperatur $T_2$, sluttryck $p_2$, oktantal (RON), tändförställning utöver optimalt läge, cylinderdiameter (större borrning = längre flamväg), varvtal (lägre varvtal = längre end-gas-uppehållstid) och bränsleanrikning. Vid `knockIndex > 1.0` straffas indikerad verkningsgrad och gränskontrollen `knock_margin` flaggas `critical`.

---

## 5. Interaktiva 2D/3D ECU-kartor (`src/sim/ecu/ecuMaps.ts`)

* Bilinjär interpolering över `8 × 6` (`RPM × Last`) tabeller för:
  1. Bränslemängd (`fuelMapKg`)
  2. Målladdtryck (`boostTargetMapPa`)
  3. Insprutnings-/tändtidpunkt (`timingMapDegBTDC`)
  4. Railtryck (`railPressureMapPa`)
  5. Mållambda (`lambdaTargetMap`)
* 1D-kurvor för vridmomentbegränsning (`torqueLimitNm`), gasrespons (`throttleResponseCurve`) och motorbromskarta (`engineBrakeMapFraction`) samt termisk effektbegränsning (`thermalDerating`).
* **Energikonserverande momentbegränsning**: När `torqueLimitNm` träder in skalas insprutad bränslemassa ned fysikaliskt och termodynamiken löses om — vridmoment kapas aldrig konstgjort i efterhand, vilket bibehåller 1:a huvudsatsens energibalans ($< 10^{-6}$).

---

## 6. Termodynamisk cykel, Förluster & Energibalans

* **Limited-Pressure (Seiliger / Dual) Cycle**: Reell $\gamma_{\text{eff}}(\lambda) \approx 1.31\text{–}1.35$, Woschni-skalad väggvärmeförlust $f_{\text{heat}} \in [0.11, 0.30]$, tryckstegring $\alpha = p_3/p_2$ (högre Otto-andel för SI, kontrollerad flerpuls-CI för diesel/HPDI) och cutoff $\beta = V_4/V_3$:
  $$\eta_{\text{dual}} = 1 - \frac{1}{r_c^{\gamma_{\text{eff}}-1}} \cdot \frac{\alpha \beta^{\gamma_{\text{eff}}} - 1}{(\alpha - 1) + \gamma_{\text{eff}} \alpha (\beta - 1)}$$
* **Strikt separerade förluster (ingen dubbelräkning)**:
  * $\text{PMEP} = \max\left(8\text{ kPa},\; (p_{\text{exh}} - p_{\text{int}}) + \Delta p_{\text{valve}}(Z) + \Delta p_{\text{engineBrake}}\right)$
  * $\text{IMEP}_n = \text{IMEP}_g - \text{PMEP}$
  * **Modifierad Chen-Flynn FMEP** med kalloljeviskositetsfaktor $f_{\text{visc}}(T_{\text{oil}}) \in [0.94, 1.85]$:
    $$\text{FMEP}_{\text{core}} = \left(0.24 + 0.0034\,p_{\max,\text{bar}} + 0.052\,\bar{S}_p + 0.0021\,\bar{S}_p^2\right) f_{\text{layout}} f_{\text{lube}} f_{\text{visc}}(T_{\text{oil}}) \quad [\text{bar}]$$
  * $\text{BMEP} = \text{IMEP}_n - \text{FMEP} + \text{MEP}_{\text{tc}}$, $T = \frac{\text{BMEP}\cdot V_d}{4\pi}$, $P_b = T\omega$, $\text{BSFC} = \dot{m}_f / P_b$.
* **1:a huvudsatsens energibalans** verifieras för varje driftpunkt ($P_b \ge 0$):
  $$\frac{\left|\dot{Q}_{\text{fuel}} - \left(P_b + \dot{Q}_{\text{friction}} + \dot{Q}_{\text{pumping}} + \dot{Q}_{\text{coolant}} + \dot{Q}_{\text{exhaust}} + \dot{Q}_{\text{unburned}}\right)\right|}{\dot{Q}_{\text{fuel}}} < 10^{-6}$$

---

## 7. 8-Noders Dynamiskt Termiskt Nätverk (`src/sim/thermal/thermalModel.ts`)

Integreras deterministiskt med fast tidssteg $\Delta t = 10\text{ ms}$ över åtta kopplade termiska kapacitanser:
1. **Kolvkrona (`pistonTempK`)**: Tar emot ~28 % av förbränningsväggvärmen + 25 % ringfriktion; kyler mot oljekylmunstycken och cylinderfoder ($C_{\text{piston}} = \max(4\,500,\; 7.5\,m_{\text{eng}})\text{ J/K}$).
2. **Topplock (`headTempK`)**: 46 % av väggvärmen + avgasportvärme $\rightarrow$ kylvätska + blockledning.
3. **Motorblock (`blockTempK`)**: 26 % av väggvärmen + ledning från kolv/topp + 25 % friktion $\rightarrow$ kylvätska + omgivning.
4. **Motorolja (`oilTempK`)**: 50 % lager-/ventiltågsfriktion + kolvkylningsvärme $\rightarrow$ oljekylare (till kylvätska). Styr direkt $f_{\text{visc}}(T_{\text{oil}})$ och oljetryck (inklusive kallstart vid $-15^\circ\text{C}$).
5. **Kylvätska (`coolantTempK`)**: Termostatstyrd kylare mot omgivningsluft ($80\text{–}94^\circ\text{C}$ öppningsintervall).
6. **Avgassystem (`exhaustSystemTempK`)**: 1:a ordningens termisk tröghet mot avgasgastemperatur $T_{\text{exh}}$.
7. **Turbohus (`turboHousingTempK`)**: Kopplat mellan avgassystem och olje-/vattenkylning.
8. **Laddluft (`chargeAirTempK`)**: Termisk tröghet i laddluftkylare och plenum ($\tau \approx 0.65\text{ s}$).

---

## 8. Giltighetsområde & Uttryckliga Begränsningar (Level 1 + Level 2)

* **Giltighetsområde**: 4-takts CI (Diesel, HPDI LNG) och SI (Bensin 98, Etanol E85, CNG), 70–175 mm borrning, 70–195 mm slag, 450–7 200 rpm (SI) / 450–3 600 rpm (CI).
* **Uttryckliga begränsningar**:
  1. Inte 1D-gasdynamik (tryckvågor/pulsturbo) och inte 3D CFD/FEA.
  2. Kompressorkartor är syntetiska fysikbaserade kartor (`isSyntheticMap: true`), inte uppmätta OEM-bänktabeller.
  3. Knackningsindex är en empirisk-fysikalisk oktantal/temperatur/tryck-marginal, inte 3D kemisk kinetik.
  4. Vevaxelvinkelupplöst Wiebe-förbränning (Level 3) och kumulativt långtidsslitage/utmattning (Fas 4) ingår ej ännu.
