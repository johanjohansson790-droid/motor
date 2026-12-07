# PHYSICS.md — Fysik- och Termodynamikmodell (Level 1)

Detta dokument redovisar samtliga ekvationer, SI-enheter, antaganden, kalibreringsparametrar, begränsningar och giltighetsområden i **Engine Works Level 1**.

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

## 3. Laddning, Intercooler & Luftflöde

**Källa**: Heywood kap. 6 (gasväxling & Mach-index) samt klassisk isentropisk kompressorteori.

* Isentropisk kompressortemperaturhöjning ($\gamma_a = 1.40$):
  $$T_{\text{comp}} = T_0\left[1 + \frac{1}{\eta_c}\left(\pi_c^{\frac{\gamma_a - 1}{\gamma_a}} - 1\right)\right], \quad \pi_c = \frac{p_{\text{int}}}{p_0}$$
* Laddluftkylning:
  $$T_{\text{int}} = T_{\text{comp}} - \varepsilon_{\text{ic}}(T_{\text{comp}} - T_0)$$
* Insugsluftens densitet: $\rho_{\text{int}} = \frac{p_{\text{int}}}{R_a T_{\text{int}}}$ ($R_a = 287.05\text{ J/(kg}\cdot\text{K)}$).
* Inlopps-Mach-index:
  $$Z = \frac{A_p \bar{S}_p}{A_{v,\text{eff}} c_s}, \quad c_s = \sqrt{\gamma_a R_a T_{\text{int}}}$$
* Volymetrisk verkningsgrad $\eta_v$ beror på ventilantal (2 eller 4 ventiler/cyl), kamaxelprofilens avstämningshastighet, Mach-strypning ($Z > 0.35$) och avgasmottryck — men **aldrig** av laddtrycket direkt (densiteten ligger enbart i $\rho_{\text{int}}$, vilket utesluter dubbelräkning).
* Luftmassflöde (4-takt, $n_R = 2$):
  $$\dot{m}_a = \eta_v \rho_{\text{int}} V_d \frac{N}{120} \quad [\text{kg/s}]$$

---

## 4. Bränslemodeller & Förbränning

* **Diesel (EN 590 / ECE R24 Annex 6)**: $Q_{\text{LHV}} = 42.7\text{ MJ/kg}$, $\rho = 840\text{ kg/m}^3$, $\text{AFR}_s = 14.5$, $\text{CO}_2 = 3.16\text{ kg/kg}$.
* **HPDI LNG Dual-Fuel**: Kompressionsantändning via dieselpilot (justerbar energiandel, standard 8 %) + högtrycksdirektinsprutad metan ($Q_{\text{LHV,CH4}} = 50.0\text{ MJ/kg}$, $\text{AFR}_{s,\text{CH4}} = 17.2$, $\text{CO}_2 = 2.75\text{ kg/kg}$). Massandelar $w_{\text{pilot}}, w_{\text{gas}}$ härleds exakt ur energiandelarna via $w_i \propto E_i / Q_{\text{LHV},i}$.
* **ECU-bränslereglering**:
  * Injektorns flödeskapacitet skalar fysikaliskt med $\sqrt{p_{\text{inj}} / p_{\text{ref}}}$ (Bernoullis munstyckslag).
  * Rökgränsen begränsar injicerad massa till $m_f \le \frac{m_{a,\text{cyl}}}{\lambda_{\min} \cdot \text{AFR}_s}$.
  * Europeisk tunglastbils-ECU tillämpar konstant-effektformning från $0.84 \cdot N_{\text{rated}}$ upp till $N_{\text{rated}}$, följt av mjuk varvtalsregulator mot maxvarvtal.

---

## 5. Termodynamisk cykel — Limited-Pressure (Seiliger / Dual) Cycle

**Källa**: Heywood kap. 5.3–5.4.

* Reell effektiv polytropexponent $\gamma_{\text{eff}}(\lambda) \approx 1.31\text{–}1.35$ (ej kall ideal luft $\gamma = 1.40$).
* Kompressionsslut: $p_2 = p_1 r_c^{\gamma_{\text{eff}}}$, $T_2 = T_1 r_c^{\gamma_{\text{eff}}-1}$.
* Väggvärmeförlustandel $f_{\text{heat}} \in [0.11, 0.30]$ skalas fysikaliskt med yt-till-volymförhållande $(0.131/B)^{0.28}$, uppehållstid $(7.0/\bar{S}_p)^{0.18}$, materialens värmeledning (block, topp, kolv) och kompressionsförhållande.
* Tryckstegringsförhållande $\alpha = p_3/p_2$ styrs av insprutningstidpunkt (SOI), insprutningstryck och förbränningshastighet; cutoff-förhållandet $\beta = V_4/V_3$ löses exakt ur nettotillförd förbränningsvärme $Q_{\text{net}} = m_f Q_{\text{LHV}} \eta_c (1 - f_{\text{heat}})$.
* Dual-cykelns termiska verkningsgrad:
  $$\eta_{\text{dual}} = 1 - \frac{1}{r_c^{\gamma_{\text{eff}}-1}} \cdot \frac{\alpha \beta^{\gamma_{\text{eff}}} - 1}{(\alpha - 1) + \gamma_{\text{eff}} \alpha (\beta - 1)}$$
* Indikerat bruttomedeltryck:
  $$\text{IMEP}_g = \frac{\eta_c (1 - f_{\text{heat}}) \eta_{\text{dual}} \eta_{\text{phasing}} \cdot m_{f,\text{cyl}} Q_{\text{LHV}}}{V_c}$$

---

## 6. Pumpförluster, Friktion & Härledd BMEP (Utan dubbelräkning)

* **Pumpförluster ($\text{PMEP}$)**:
  $$\text{PMEP} = \max\left(8\text{ kPa},\; (p_{\text{exh}} - p_{\text{int}}) + \Delta p_{\text{valve}}(Z)\right)$$
  där $p_{\text{exh}}$ beräknas ur turbintryckfallet som krävs för att driva kompressorn plus avgasrestriktion (DPF/SCR).
* **Netto indikerat medeltryck**: $\text{IMEP}_n = \text{IMEP}_g - \text{PMEP}$.
* **Friktionsförluster ($\text{FMEP}$)** enligt modifierad **Chen-Flynn-korrelation** (Heywood kap. 13, exklusive pumpförluster):
  $$\text{FMEP}_{\text{core}} = \left(0.24 + 0.0034\,p_{\max,\text{bar}} + 0.052\,\bar{S}_p + 0.0021\,\bar{S}_p^2\right) f_{\text{layout}} f_{\text{lube}} \quad [\text{bar}]$$
  plus hjälpaggregat ($\text{FMEP}_{\text{aux}}$: ventiltåg, kylpump, oljepump).
* **Turbo-Compound (valfri mekanisk kraftturbin)**: Återvinner en bråkdel $\eta_{\text{tc}}$ av resterande avgasentalpi (dras exakt från $\dot{Q}_{\text{exhaust}}$) och adderar $\text{MEP}_{\text{tc}}$ till axeln.
* **Effektivt medeltryck, Vridmoment, Effekt & BSFC**:
  $$\text{BMEP} = \text{IMEP}_n - \text{FMEP} + \text{MEP}_{\text{tc}}, \quad T = \frac{\text{BMEP} \cdot V_d}{4\pi}, \quad P_b = T \cdot \omega, \quad \text{BSFC} = \frac{\dot{m}_f}{P_b}$$

---

## 7. Energibalans (Termodynamikens 1:a huvudsats)

För varje drivande driftpunkt ($P_b \ge 0$) uppfylls exakt:
$$\dot{Q}_{\text{fuel}} = P_b + \dot{Q}_{\text{friction}} + \dot{Q}_{\text{pumping}} + \dot{Q}_{\text{coolant}} + \dot{Q}_{\text{exhaust}} + \dot{Q}_{\text{unburned}}$$
Avgasgasens temperatur beräknas direkt ur den konserverade avgasentalpin:
$$T_{\text{exh}} = T_0 + \frac{\dot{Q}_{\text{exhaust}}}{(\dot{m}_a + \dot{m}_f) c_{p,\text{exh}}}$$

---

## 8. Dynamometer & Termisk tidsstegning

* Fast tidssteg $\Delta t = 0.01\text{ s}$ (100 Hz), helt oberoende av FPS:
  $$J_{\text{eng}} \frac{d\omega}{dt} = T_{\text{eng}}(\omega, u) - T_{\text{dyno}}(\omega, t)$$
* Termisk modell (lumped thermal capacitance): integrerar kylvätske-, olje- och avgasgrenrörstemperatur samt viskositets- och varvtalsberoende oljetryck över tid.

---

## 9. Giltighetsområde, Begränsningar & Förväntad felmarginal

* **Giltighetsområde**: 4-takts direktinsprutade kompressionstända (CI) tunga motorer (Diesel och HPDI LNG Dual-Fuel), 70–175 mm borrning, 70–195 mm slaglängd, CR 13–23:1, 450–3 600 rpm.
* **Förväntad felmarginal**: ±3–6 % mot verifierade tillverkarvärden för fullast-effekt, maxvridmoment och minsta BSFC efter kalibrering av bränsle- och laddtrycksgränser (se `VALIDATION.md`).
* **Uttryckliga begränsningar i Level 1**:
  1. Ej 1D-gasdynamik (vågtryck i grenrör) och ej 3D CFD/FEA.
  2. Turboladdaren är kvasi-stationär (kompressorkarta, surge/choke och turbolag införs i Fas 2).
  3. Indikator-diagrammet ($p$-$V$) är en 6-punkts Dual-cykelapproximation, ej vevaxelupplöst Wiebe-förbränning (planerad valfri Level 3).
  4. Mekaniska/termiska gränsvärden utvärderar momentan belastningsmarginal; kumulativ utmattning och komponentfel över drifttimmar införs i Fas 4.
