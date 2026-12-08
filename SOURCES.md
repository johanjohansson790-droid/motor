# SOURCES.md — Vetenskapliga Källor och Referensmotorernas Proviniens

Detta dokument redovisar källorna bakom fysikmodellerna, drivlinorna och de 8 Heavy Duty-referensmotorerna i **Engine Works** (`v0.4.0`), med tydlig uppdelning mellan **Verifierade tillverkarspecifikationer (`verified`)**, **Beräknade värden (`calculated`)**, **Kalibrerade modellparametrar (`calibrated`)** och **Uppskattningar/Generiska koncept (`estimated`)**.

---

## 1. Vetenskaplig litteratur för fysik-, förbrännings-, fordons- och hållbarhetsmodeller

| Modellkomponent | Källa | Användning i Engine Works |
| :--- | :--- | :--- |
| Geometri, slider-crank-kinematik, Dual/Seiliger-cykel, gasväxling & Mach-index | John B. Heywood, *Internal Combustion Engine Fundamentals*, 2nd ed., McGraw-Hill (2018), Ch. 2, 5, 6, 10, 13 | Exakt kolvkinematik, Dual-cykelns termiska verkningsgrad, volymetrisk verkningsgrad och förbränningsverkningsgrad |
| Friktionsmedeltryck (FMEP) | S. K. Chen & P. F. Flynn, *Development of a Single Cylinder Compression Ignition Research Engine*, SAE Paper 650733 (1965); Heywood Ch. 13 | Modifierad Chen-Flynn FMEP-korrelation (exklusive separat PMEP) som funktion av $p_{\max}$ och $\bar{S}_p$ |
| Dieselbränslets referensvärden | ECE R24 Annex 6 / Scania Industrial Engine Datasheet (DC16) | Densitet $840\text{ kg/m}^3$, undre värmevärde $Q_{\text{LHV}} = 42.7\text{ MJ/kg}$ |
| Metan / LNG bränsleegenskaper | Standard termokemiska tabeller ($\text{CH}_4$) & Volvo G13 HPDI-teknikblad | $Q_{\text{LHV}} = 50.0\text{ MJ/kg}$, $\text{AFR}_s = 17.2$, stökiometrisk $\text{CO}_2 = 2.75\text{ kg/kg}$ |
| Referensatmosfär för motoreffekt | ISO 1585 / ECE R24 | $p_0 = 101\,325\text{ Pa}$, $T_0 = 298.15\text{ K}$ ($25^\circ\text{C}$) |
| Turbokompressorkartor & korrigerat flöde *(Fas 2)* | SAE J1826; J. P. Jensen, A. F. Kristensen et al., *Mean Value Modeling of a Small Turbocharged Diesel Engine*, SAE 910070 (1991); P. Moraal & I. Kolmanovsky, *Turbocharger Modeling for Automotive Control Applications*, SAE 1999-01-0908 | Parametrisering av syntetiska fysikbaserade kompressorkartor (`isSyntheticMap: true`), surge-/choke-gränser, Stodola-munstycke och rotorinerti $J_{\text{tc}}\dot{\omega}_{\text{tc}}$ |
| Tändstiftsbränslen (Bensin, E85, CNG) & förångningskylning *(Fas 2)* | T. G. Leone et al., *The Effect of Compression Ratio, Fuel Octane Rating, and Ethanol Content on Spark-Ignition Engine Efficiency*, Environ. Sci. Technol. (2015); Heywood Ch. 3 & 9 | Bränslevärmevärde, oktantal (RON), latent förångningsvärme $h_{fg}$ för E85 och portinjicerad gasundanträngning för CNG |
| Knackningsmarginal i tändstiftsmotorer *(Fas 2)* | A. M. Douaud & P. Eyzat, *Four-Octane-Number Method for Predicting the Anti-Knock Behavior of Fuels and Engines*, SAE 780080 (1978) | Fysikaliskt motiverad knackindikator som funktion av oktantal (RON), kompressionstemperatur $T_2$, tryck $p_2$, tändförställning, borrning och varvtal |
| Vätgasförbränning ($\text{H}_2$-ICE, PFI vs. DI) *(Fas 4)* | S. Verhelst & T. Wallner, *Hydrogen-fueled internal combustion engines*, *Prog. Energy Combust. Sci.* 35(6), 490–527 (2009); Heywood Ch. 3 | $Q_{\text{LHV}} = 120.0\text{ MJ/kg}$, $\text{AFR}_s = 34.3$, $\text{RON} = 130$, PFI molär luftundanträngning $1/(1+2.387\lambda)$ vs. DI efter IVC, ultramager kvalitetsreglering, kort släckningsavstånd ($\times 1.12$ väggvärmeförlust) och förtändnings-/baktändningsindex |
| Vevaxelvinkelupplöst 0D Wiebe & väggvärmeöverföring *(Fas 4)* | I. I. Wiebe (1956) / Heywood Ch. 10.7; G. Woschni, *A Universally Applicable Equation for the Instantaneous Heat Transfer Coefficient in the Internal Combustion Engine*, SAE Paper 670931 (1967) | Opt-in Level 3 0D enkel-/dubbel-Wiebe brännhastighet och Woschni-korrelation $h_g(\theta)$ i konserverande RK4-integrering (ej 1D gasdynamik/CFD) |
| Longitudinell fordonsdynamik, VECTO / HCT & färdbromstermik *(Fas 4)* | T. D. Gillespie, *Fundamentals of Vehicle Dynamics* (SAE, 1992); EU-förordning (EU) 2017/2400 (VECTO referensprofiler); Trafikverket nordiska 64 t / 74 t HCT-utvärderingar | Reflekterad rotationsinerti $m_{\text{eff}}(g)$, färdmotstånd, barometrisk höjdkorrigering, klumpad termisk gjutjärnsbroms-ODE och referensintervall för förbrukning & backtagning (`calculated`/`calibrated`) |
| Kumulativ utmattning, lagerlivslängd & termisk krypning *(Fas 4)* | ISO 281 (lagerlivslängdsexponent $m_b = 3.33$); M. A. Miner, *Cumulative Damage in Fatigue*, *J. Appl. Mech.* 12 (1945); Arrhenius termisk degradering | Deterministisk nedströms Palmgren-Miner / Arrhenius B10-modell för ram-/vevlager, kolvar, topplockspackning, turbo och ventiltåg (ej 3D FEA eller stokastisk Weibull) |

---

## 2. Referensmotorer (Heavy Duty Edition) — Källredovisning

> **Viktig princip**: Inga saknade OEM-värden har hittats på. Alla referensmotorer använder egna generiska namn och redovisar explicit vad som är verifierat respektive kalibrerat eller uppskattat.

### 1. NordicPower HD-9 I6 (9,36 L I6 Diesel)
* **Inspiration**: Volvo D9 / D9B-familjen (9,4 L rak 6:a).
* **Verifierade källvärden (`verified`)**: Borrning `120 mm`, slaglängd `138 mm`, kompressionsförhållande `17,4:1`, D9B380 märkeffektklass `380 hk (279 kW)` (Volvo Penta/Trucks D9 tekniska datablad).
* **Beräknat (`calculated`)**: Slagvolym `9,364 L` (ur $6 \times \frac{\pi}{4} \cdot 0.120^2 \cdot 0.138$).
* **Kalibrerade modellparametrar (`calibrated`)**: `maxFuelPerCycleKg = 202 mg`, `targetBoostPa = 1.90 bar`, `injectionTiming = 5.5° BTDC`.

### 2. NordicPower HD-11 I6 (10,84 L I6 Diesel)
* **Inspiration**: Volvo D11K460 (10,8 L rak 6:a).
* **Verifierade källvärden (`verified`)**: Borrning `123 mm`, slaglängd `152 mm`, kompressionsförhållande `17,0:1`, common-rail upp till `2 400 bar`, märkeffekt `460 hk (338 kW) @ 1 700–1 800 rpm` (Volvo D11K460 faktablad).
* **Beräknat (`calculated`)**: Slagvolym `10,837 L`.
* **Kalibrerade modellparametrar (`calibrated`)**: `maxFuelPerCycleKg = 234 mg`, `targetBoostPa = 2.08 bar`, VGT.

### 3. NordicPower HD-13 I6 (12,78 L I6 Diesel)
* **Inspiration**: Volvo D13K500 (12,8 L rak 6:a).
* **Verifierade källvärden (`verified`)**: Borrning `131 mm`, slaglängd `158 mm`, kompressionsförhållande `18,0:1`, tändföljd `1-5-3-6-2-4`, torrvikt `~1 195 kg`, märkeffekt `500 hk (368 kW) @ 1 530–1 800 rpm`, maxvridmoment `2 500 Nm`, common rail `2 400 bar` (Volvo Trucks officiella D13/D13K500-datablad).
* **Beräknat (`calculated`)**: Slagvolym `12,777 L`.
* **Kalibrerade modellparametrar (`calibrated`)**: `maxFuelPerCycleKg = 266 mg`, `targetBoostPa = 2.02 bar`, `conRodLength = 268 mm`.

### 4. NordicPower HD-16 I6 (16,12 L I6 Diesel)
* **Inspiration**: Volvo D16K750 (16,1 L rak 6:a).
* **Verifierade källvärden (`verified`)**: Borrning `144 mm`, slaglängd `165 mm`, slagvolym `16,1 L`, kompressionsförhållande `16,0:1`, märkeffekt `750 hk (551 kW) @ 1 600–1 700 rpm`, maxvridmoment `3 550 Nm @ 950–1 400 rpm` (Volvo D16K750 faktablad).
* **Beräknat (`calculated`)**: Slagvolym `16,123 L`.
* **Kalibrerade modellparametrar (`calibrated`)**: `maxFuelPerCycleKg = 382 mg`, `targetBoostPa = 2.40 bar`, `conRodLength = 285 mm`.

### 5. ScandiaForge V8-16 (16,35 L 90° V8 Diesel)
* **Inspiration**: Scania DC16 770 (16,4 L V8).
* **Verifierade källvärden (`verified`)**: Borrning `130 mm`, slaglängd `154 mm`, slagvolym `16,4 L`, märkeffekt `770 hk (566 kW)`, maxvridmoment `3 700 Nm`, 4 ventiler/cyl (Scania DC16 770 faktablad & datablad).
* **Beräknat (`calculated`)**: Slagvolym `16,353 L`.
* **Kalibrerade modellparametrar (`calibrated`)**: Kompressionsförhållande `17,0:1` (inom seriens verifierade intervall 16–18:1), `maxFuelPerCycleKg = 292 mg`, `targetBoostPa = 2.32 bar`.

### 6. ScandiaForge V8-17 HD (17,12 L 90° V8 Diesel — Generiskt koncept)
* **Inspiration**: Europeisk 770–780 hk tungtransportklass.
* **Transparensnotering**: Verkliga 17-liters europeiska lastbilsmotorer (t.ex. Volvo D17, 17,3 L, 780 hk / 3 800 Nm) är raka sexcylindriga motorer, medan Scania DC16 är en 16,4 L V8. Inga tillverkarspecifika data har därför fabricerats för en 17 L V8; denna motor är tydligt märkt som **Uppskattat / Kalibrerat generiskt koncept** (`133 × 154 mm = 17,12 L`, måleffekt ~780 hk / 3 800 Nm).

### 7. NordicPower G13 LNG (12,78 L I6 HPDI LNG Dual-Fuel)
* **Inspiration**: Volvo G13C460 / G13S500A (12,8 L gasdriven HPDI-motor baserad på D13-plattformen).
* **Verifierade källvärden (`verified`)**: Slagvolym `12,8 L` (baserad på D13-block `131 × 158 mm`), HPDI-princip med högtrycksinjicerad LNG/metan som antänds av en liten dieselpilotinsprutning via koncentrisk spridare, märkeffekt `500 hk (368 kW)`, maxvridmoment `2 500 Nm` (Volvo G13C460 & G13S500A faktablad).
* **Kalibrerade modellparametrar (`calibrated`)**: Dieselpilotens energiandel `8 %`, kompressionsförhållande `17,5:1`, `maxFuelPerCycleKg = 234 mg` (lägre bränslemassa per slag p.g.a. metans högre värmevärde 50 MJ/kg).

### 8. NordicPower H13 H2-ICE (`ref-h13-h2`, 12,78 L I6 Vätgas LP-DI — Generiskt koncept) *(Fas 4)*
* **Inspiration**: Generiskt europeiskt 13-liters tungt $\text{H}_2$-ICE-koncept (Volvo / MAN / Cummins 13 L-klass; vetenskaplig grund i Verhelst & Wallner, *Prog. Energy Combust. Sci.* 35(6), 2009).
* **Verifierat (`verified`)**: Grundgeometri `131 × 158 mm` (`12,777 L`, delat grundblock med HD-13 I6, `conRodLength = 268 mm`, 4 ventiler/cyl).
* **Uppskattat (`estimated`)**: Kompressionsförhållande `11,5:1`, måleffekt `~330 kW (449 hk)` och målvridmoment `~2 150 Nm` (realistisk ~12–18 % BMEP-kompromiss mot 500 hk diesel p.g.a. ultramager $\lambda$-drift).
* **Kalibrerade modellparametrar (`calibrated`)**: `40 bar` LP-DI efter IVC (`injectionPressurePa = 40e5`, ingen insugsluftundanträngning eller baktändning), `maxFuelPerCycleKg = 105 mg`, `minLambda = 2,25`, `targetBoostPa = 2,35 bar` VGT, `injectionTiming = 9,0° BTDC`, `600 / 1 800 / 2 200 rpm`.
* **Transparensnotering**: Inga tillverkarspecifika OEM-datablad har fabricerats. Bränslets tank-to-wheel $\text{CO}_2$ är exakt `0,0 kg/kg` (försumbara spårmängder $\text{CO}_2$ från smörjoljeförbrukning är utelämnade).

---

## 3. Drivlinor, Växellådor & Vägprofiler — Proviniens (`calibrated` / `calculated`) *(Fas 4)*

| Komponent | Proviniens | Underlag & parametrisering |
| :--- | :---: | :--- |
| **12-växlad Direktväxel (`amt12_direct`)** | `calibrated` | Utväxlingsserie `14.94`–`1.00` (direkt 12:a, $\eta = 0.985$) kalibrerad mot publika Volvo I-Shift / Scania Opticruise direktväxlade familjer; växlingstid `0.70 s` |
| **12-växlad Overdrive (`amt12_overdrive`)** | `calibrated` | Utväxlingsserie `11.73`–`0.78` (direkt 11:a `1.00`, OD 12:a `0.78`, $\eta_{\text{OD}} = 0.968$) kalibrerad mot publika I-Shift/Opticruise OD-familjer; växlingstid `0.70 s` |
| **16-växlad Split-Range (`split16_range`)** | `calibrated` | Utväxlingsserie `13.80`–`0.84` (direkt 15:e `1.00`, OD 16:e `0.84`) kalibrerad mot publika ZF 16S / tungtransport split-range-familjer; split `0.55 s` / huvudväxel `0.95 s` |
| **Slutväxlar (`2.31`–`3.73`)** | `calibrated` | Standardiserade europeiska enkelreduktions- ($\eta = 0.965$) och navreduktionsaxlar ($\ge 3.40$, $\eta = 0.955$) |
| **Fordonsklasser & Vägprofiler (`40 t` / `64 t` / `74 t`)** | `calculated` / `calibrated` | $C_d A \in [5.26, 6.32]\text{ m}^2$, $C_{rr} \in [0.0055, 0.0065]$, däckradier `315/70`–`315/80 R22.5`; förbruknings- och backtagningsintervall avstämda mot EU VECTO long-haul (`29–34 L/100 km` @ 40 t) och Trafikverkets nordiska 64 t / 74 t HCT-data (`46–63 L/100 km`, `+4,5 %` stigning) |

