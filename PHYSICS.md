# PHYSICS.md — Fysik- och Termodynamikmodell (Level 1 + Level 2 + Valfri Level 3)

Detta dokument redovisar samtliga ekvationer, SI-enheter, antaganden, kalibreringsparametrar, begränsningar och giltighetsområden i **Engine Works Level 1 + Level 2 + Valfri Level 3** (`v0.4.0`), inklusive vätgasdrift ($\text{H}_2$-ICE), longitudinell tungfordonsdynamik och deterministisk Palmgren-Miner / Arrhenius-hållbarhet.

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

## 4. Sex Bränslemodeller, Förångningskylning, SI-Knackning & Vätgas ($\text{H}_2$-ICE)

| Bränsle | Cykel | $Q_{\text{LHV}}$ [MJ/kg] | $\text{AFR}_s$ | Oktantal (RON) | Förångningsvärme $h_{fg}$ [kJ/kg] | $\text{CO}_2$ [kg/kg] |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| **Diesel (EN 590)** | CI | 42,7 | 14,5 | — | 250 | 3,16 |
| **HPDI LNG Dual-Fuel** | CI | 50,0 ($\text{CH}_4$) + pilot | 17,2 ($\text{CH}_4$) | — | 510 | 2,75 ($\text{CH}_4$) |
| **Bensin 98 RON** | SI | 43,5 | 14,7 | 98 | 350 | 3,15 |
| **Etanol E85** | SI | 29,2 | 9,8 | 105 | 840 | 2,06 |
| **CNG Naturgas** | SI | 48,0 | 17,2 | 125 | 0 (gas) | 2,75 |
| **Vätgas ($\text{H}_2$-ICE)** *(Fas 4)* | SI | 120,0 | 34,3 | 130 | 0 (gas, 700 bar ref $40\text{ kg/m}^3$) | 0,00 |

* **Förångningskylning (SI)**: $\Delta T_{\text{evap}} = f_{\text{evap}} \frac{h_{fg}}{\lambda \cdot \text{AFR}_s \cdot c_{p,a}}$. E85:s höga $h_{fg}$ och lägre $\text{AFR}_s$ ger ~3,5× kraftigare laddkylning än bensin, vilket höjer laddningsdensiteten och knackmarginalen samtidigt som bränslemassflödet per kWh ökar (lägre $Q_{\text{LHV}}$).
* **Fysikalisk SI-knackningsmodell (`computeSiKnockIndex`)**: Douaud–Eyzat-inspirerad knackindikator som väger kompressionstemperatur $T_2$, sluttryck $p_2$, oktantal (RON), tändförställning utöver optimalt läge, cylinderdiameter (större borrning = längre flamväg), varvtal (lägre varvtal = längre end-gas-uppehållstid) och bränsleanrikning. Vid `knockIndex > 1.0` straffas indikerad verkningsgrad och gränskontrollen `knock_margin` flaggas `critical`.
* **Vätgasförbränning ($\text{H}_2$-ICE, Verhelst & Wallner 2009)** *(Fas 4)*:
  * **PFI vs. DI via `injectionPressurePa`**: Vid direktinsprutning efter IVC ($p_{\text{inj}} \ge 20\text{ bar}$) är insugsluftens undanträngning `0`. Vid portinsprutning (PFI, $p_{\text{inj}} < 20\text{ bar}$) tränger gasformig $\text{H}_2$ undan insugsluft enligt exakt molfraktion ($M_{\text{H}_2}/M_{\text{air}} = 2.016/28.97$):
    $$y_{\text{H}_2}(\lambda) = \frac{1}{1 + \lambda \cdot 34.3 \cdot \frac{2.016}{28.97}} = \frac{1}{1 + 2.387\,\lambda}$$
    vilket ger ~14–17 % lägre luftfyllning vid $\lambda \in [2.0, 2.5]$ (och därmed ~18–21 % BMEP-fördel för DI).
  * **Ultramager kvalitetsreglering**: $\lambda_{\text{target}}(\text{throttle}) = \min\!\left(5.0,\; \frac{\lambda_{\min}}{\max(0.20,\;\text{throttle}^{0.90})}\right)$ med minimal spjällstrypning först under 25 % last, vilket ger diesel-liknande låg delast-PMEP.
  * **Väggvärmemultiplikator**: $\text{H}_2$:s korta flamsläckningsavstånd (~0,64 mm) skalar väggvärmeförlusten med `wallHeatLossMultiplier = 1.12` (flödar strikt in i $f_{\text{heat}} \rightarrow \dot{Q}_{\text{coolant}}$ med bevarad 1:a huvudsatsen $< 10^{-6}$).
  * **Förtändnings- & baktändningsindex ($\text{idx}_{\text{H}_2}$)**: Låg minsta tändenergi (`0.02 mJ`) modelleras med PFI-baktändningsfaktor $f_{\text{inj}} = 1.35$ (DI: `1.00`):
    $$\text{idx}_{\text{H}_2} = 0.62\left(\frac{2.05}{\max(0.8,\lambda)}\right)^{2.15}\left(\frac{T_2}{790}\right)^{2.1}\left(\frac{p_{2,\text{bar}}}{80}\right)^{0.55}\max\!\left(0.65,\;1+0.032(\theta_{\text{SA}}-10^\circ)\right) f_{\text{inj}}$$
    Bränslets tank-to-wheel $\text{CO}_2$ är exakt `0,0 g/kWh` (spårmängder från smörjolja utelämnas).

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

## 8. Valfri Level 3 — 0D Vevaxelvinkelupplöst Wiebe + Woschni RK4 (`src/sim/thermodynamics/wiebeLevel3.ts`) *(Fas 4)*

> **Transparensnotering**: Level 3 är en strikt valfri **0D enkelzons vevaxelvinkelupplöst modell (`1° CA`, `721` punkter över `-360°..+360°`)** som exekveras on-demand i Web Worker (~1 ms, `0 ms` FPS-påverkan på Level 1/2). Modellen är **inte** 1D gasdynamik (tryckvågor/pulsturbo) och **inte** 3D CFD.

* **Normaliserad Wiebe-förbränningsfraktion ($a = 5.0$, exakt $\hat{x}_b(\theta_{\text{EOC}}) \equiv 1.0$)**:
  $$\hat{x}_b(\theta) = \frac{1 - \exp(-a u^{m+1})}{1 - e^{-a}}, \qquad \frac{d\hat{x}_b}{d\theta} = \frac{a(m+1)}{(1 - e^{-a})\Delta\theta_b} u^m \exp(-a u^{m+1})$$
  * **Dubbel-Wiebe (`diesel`, `lng_dual_fuel`)**: $\hat{x}_b = \beta_{\text{pre}}\hat{x}_{b,1} + (1 - \beta_{\text{pre}})\hat{x}_{b,2}$ efter tändfördröjning $\Delta\theta_{\text{ID}} \in [3^\circ, 9^\circ]$ (förblandad spik + diffusionssvans som kortas med högre railtryck).
  * **Enkel-Wiebe (`gasoline`, `ethanol_e85`, `cng`, `hydrogen`)**: $\Delta\theta_b$ skalas omvänt mot `burnRateFactor` ($\text{H}_2$ snabbast och smalast).
* **Woschni momentan väggvärmeöverföring (`SAE 670931`)**:
  $$h_g(\theta) = 3.26\,B^{-0.2}\left(\frac{p(\theta)}{1000}\right)^{0.8} T(\theta)^{-0.55} w(\theta)^{0.8} \cdot f_{\text{mat}} f_{\text{fuel,wall}} f_{\text{knock}} \quad [\text{W/(m}^2\cdot\text{K)}]$$
  $$w(\theta) = 2.28\,\bar{S}_p + C_2 \frac{V_c T_r}{p_r V_r}\max\!\left(0,\; p(\theta) - p_{\text{mot}}(\theta)\right)$$
* **Konserverande RK4-integrering (sluten cykel `-180°..+180°`) & gasväxlings-PMEP**:
  * Temperaturberoende ideal gas $c_v(T) = 717 + 0.145(T - 300)\text{ J/(kg}\cdot\text{K)}$ med sluten kvadratisk inversion $U(T) \leftrightarrow T(U)$ och kopplat RK4-system $\mathbf{y} = [U,\; W_{\text{ind}},\; Q_{\text{chem}},\; Q_{\text{wall}}]^T$:
    $$\frac{dU}{d\theta} = \frac{dQ_{\text{chem}}}{d\theta} - \frac{dQ_{\text{wall}}}{d\theta} - p\frac{dV}{d\theta}$$
  * Gasväxlingsloop (`+180°..+360°` avgas med blowdown, `-360°..-180°` insug) ger direkt $W_{\text{pump}} = -\oint_{\text{gas}} p\,dV$ och $\text{PMEP} = W_{\text{pump}}/V_c$.
  * **Icke-tautologisk 1:a huvudsatsen-kontroll**: Varje term integreras oberoende och uppfyller $|Q_{\text{fuel}} - (W_{\text{gross}} + Q_{\text{wall}} + \Delta U_{\text{closed}} + Q_{\text{unburned}})| / Q_{\text{fuel}} < 10^{-6}$ (uppmätt $\sim 10^{-15}$ över alla 6 bränslen).

---

## 9. Longitudinell Tungfordonsdynamik & Termisk Färdbroms-ODE (`src/sim/vehicle/`) *(Fas 4)*

Integreras deterministiskt vid fast tidssteg $\Delta t = 0.05\text{ s}$ (`20 Hz`, med $2\times 0.025\text{ s}$ turbodynamik-delsteg) i Web Worker:

* **Färdmotstånd & barometrisk höjdkorrigering**:
  $$p_{\text{amb}}(z) = p_0\left(1 - 2.25577\times 10^{-5}\,z\right)^{5.25588}, \quad F_{\text{res}} = \tfrac{1}{2}\rho_{\text{air}} C_d A v^2 + C_{rr} k_{\text{surf}} m g \cos\alpha \tanh(v/0.15) + m g \sin\alpha$$
* **Exakt reflekterad rotationsinerti (inga magiska faktorer)**:
  $$m_{\text{eff}}(g) = m + \frac{J_{\text{wheels}}}{r_w^2} + \frac{J_{\text{driveline}} i_a^2}{r_w^2} + \phi_{\text{lock}} \frac{J_{\text{eng}} (i_g i_a)^2}{r_w^2}, \qquad \frac{dv}{dt} = \frac{F_{\text{drive}} - F_{\text{service\_brk}} - F_{\text{res}}}{m_{\text{eff}}(g)}$$
* **Riktningsberoende drivlineverkningsgrad & noll dubbelräkning**:
  * Drivning ($T_{\text{in}} \ge 0$): $F_{\text{drive}} = T_{\text{in}} i_g i_a \eta_{\text{dl}} / r_w$.
  * Retardering ($T_{\text{in}} < 0$, hjulen driver motorn): $F_{\text{drive}} = T_{\text{in}} i_g i_a / (r_w \eta_{\text{dl}})$.
  * Fordonslagret drar endast av chassihjälplast (`auxiliaryPowerW`), kopplingsslir, kugg-/axelförluster, färdmotstånd och färdbromsvärme; motorns egna vatten-/oljepumpar stannar i `FMEP`.
* **VEB+ Prioritet 1 vs. Klumpad Termisk Färdbroms-ODE (Prioritet 2)**:
  * 4-ventils CI VEB+ levererar upp till `12.8 bar` kompressionsbroms-PMEP vid rödmarkering (plus `0.22 * pumpingPowerW` motorbromsvärme i topplock/kylvätska vid bränslefri utförskörning).
  * Färdbromsen tar endast restkraften och integreras över gjutjärnskapacitansen $C_{\text{brk}} = 36\,480 \cdot N_{\text{axles}}\text{ J/K}$:
    $$C_{\text{brk}}\frac{dT_{\text{brk}}}{dt} = P_{\text{service\_brk}} - N_{\text{axles}}(22.0 + 2.8 v)(T_{\text{brk}} - T_{\text{amb}}) - \varepsilon\sigma(0.48 N_{\text{axles}})(T_{\text{brk}}^4 - T_{\text{amb}}^4)$$
    med deterministisk **bromsfading** $f_{\text{fade}} = 1.0$ vid $T_{\text{brk}} \le 450^\circ\text{C}$, linjärt avtagande ned till `0.35` vid `670 °C`.

---

## 10. Deterministisk Hållbarhet — Palmgren-Miner / Arrhenius & B10 (`src/sim/durability/`) *(Fas 4)*

> **Transparensnotering**: Ren nedströms observatör utan slump (`Math.random()` förbjudet) och utan magiska momentmultiplikatorer i `cycleModel.ts`. Utgör en deterministisk Palmgren-Miner / Arrhenius B10-ekvivalent — **inte** 3D FEA eller stokastisk Weibull-analys.

* **Linjär ackumulering**: $D_k(t + \Delta t) = \min(1,\; D_k(t) + \dot{D}_k(t)\,\Delta t)$ över 5 delsystem (med deterministisk grundorsaksanalys `FailureRootCauseId`, 16 orsaker):
  1. **Ram- & vevlager (`bearings`)**: ISO 281 S–N-exponent $m_b = 3.33$ på kombinerad gas- + masskraftslast $r_b$, multiplicerad med oljetrycksbrist $f_{\text{oilP}}$, hetoljeförtunning $f_{\text{hotOil}} = \exp(\max(0, T_{\text{oil}} - 393.15)/14)$, lastviktad kalloljesvält $f_{\text{cold},b}$ och SI-knackimpuls.
  2. **Kolvar & kolvringar (`pistons`)**: Mekanisk PCP-/Archard-slitagekomponent ($r_{p}^{3.5}$, $r_{\bar{S}_p}^{3.2}$) + Arrhenius termisk krypning ($E_a/R_u = 14\,500\text{ K}$, $T_{p,\max} = 573.15\text{ K}$ stål / $513.15\text{ K}$ aluminium) + SI-detonationsskada ($\text{knockIndex} > 0.90$).
  3. **Topplockspackning (`headGasket`)**: Cyklisk bult-/eldringsutmattning ($m_g = 4.2$, bimetallisk faktor $k_{\text{bi}} = 1.25$) + kylvätskeöverhettning ($> 102^\circ\text{C}$) och topp/block-gradient ($> 35\text{ K}$) med materialkänslighet $k_{\text{warp}} \in \{0.85\text{ CGI}, 1.0\text{ järn}, 1.8\text{ Al}\}$.
  4. **Turboaggregat (`turbo`)**: Exakt `0` för sugmotorer; centrifugallast $r_{\text{tc}}^{5.5}$ (brant sprängskala $> 1.0$), kalloljelagring, Arrhenius turbin-EGT ($18\,000\text{ K}$) samt axiell kompressorsurge-chock.
  5. **Ventiltåg & övervarv (`valvetrain`)**: Kamprofils- och masskraftsslitage + brant ventilflyts-/övervarvsskada ovanför `redlineRpm` ($4.5\,o_{\text{rpm}}^{3.0}$).
* **Tvåstegs 10 h–10 000 h B10-lösare (`durabilityTest.ts`)**: Steg 1 kör konvergerad `dtS = 0.05 s` termik- och turbodynamik över vald körcykel (`rated_continuous`, `hd_long_haul`, `thermal_shock`, `peak_torque_lug`); Steg 2 integrerar cykelsnittade skadehastigheter med exakt analytisk haveritidpunkt $t_{\text{fail}} = \min_k (1 - D_{k,0})/\bar{\dot{D}}_k$.

---

## 11. Giltighetsområde & Uttryckliga Begränsningar (Level 1–3, `v0.4.0`)

* **Giltighetsområde**: 4-takts CI (Diesel, HPDI LNG) och SI (Bensin 98, Etanol E85, CNG, Vätgas $\text{H}_2$-ICE PFI/DI), 70–175 mm borrning, 70–195 mm slag, 450–7 200 rpm (SI) / 450–3 600 rpm (CI), samt 12–90 t tunga vägfordon (12–16 växlar).
* **Uttryckliga begränsningar**:
  1. Level 3 är **0D enkelzons** Wiebe + Woschni — inte 1D gasdynamik (tryckvågor/pulsturbo) och inte 3D CFD.
  2. Hållbarhetsmodellen är **deterministisk Palmgren-Miner / Arrhenius B10** — inte 3D FEA och inte stokastisk Weibull-simulering.
  3. Fordonssimulatorn är **1D longitudinell** (ingen sidodynamik, kurvtagning eller däckslir i sidled).
  4. Kompressorkartor är syntetiska fysikbaserade kartor (`isSyntheticMap: true`), inte uppmätta OEM-bänktabeller.
  5. Knacknings- och förtändningsindex är fysikaliskt motiverade indikatorer, inte 3D kemisk kinetik; försumbara spårmängder $\text{CO}_2$ från smörjolja utelämnas för vätgas.
