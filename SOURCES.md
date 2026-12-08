# SOURCES.md — Vetenskapliga Källor och Referensmotorernas Proviniens

Detta dokument redovisar källorna bakom fysikmodellerna och de 7 Heavy Duty-referensmotorerna i **Engine Works**, med tydlig uppdelning mellan **Verifierade tillverkarspecifikationer**, **Beräknade värden**, **Kalibrerade modellparametrar** och **Uppskattningar/Generiska koncept**.

---

## 1. Vetenskaplig litteratur för fysik- och termodynamikmodeller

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
| Fordonets färdmotstånd | Klassisk longitudinell fordonsdynamik (Gillespie, *Fundamentals of Vehicle Dynamics*) | Rull-, luft- och lutningsmotstånd för 74-tons backtagningsprov |

---

## 2. Referensmotorer (Heavy Duty Edition) — Källredovisning

> **Viktig princip**: Inga saknade OEM-värden har hittats på. Alla referensmotorer använder egna generiska namn och redovisar explicit vad som är verifierat respektive kalibrerat eller uppskattat.

### 1. NordicPower HD-9 I6 (9,36 L I6 Diesel)
* **Inspiration**: Volvo D9 / D9B-familjen (9,4 L rak 6:a).
* **Verifierade källvärden**: Borrning `120 mm`, slaglängd `138 mm`, kompressionsförhållande `17,4:1`, D9B380 märkeffektklass `380 hk (279 kW)` (Volvo Penta/Trucks D9 tekniska datablad).
* **Beräknat**: Slagvolym `9,364 L` (ur $6 \times \frac{\pi}{4} \cdot 0.120^2 \cdot 0.138$).
* **Kalibrerade modellparametrar**: `maxFuelPerCycleKg = 202 mg`, `targetBoostPa = 1.90 bar`, `injectionTiming = 5.5° BTDC`.

### 2. NordicPower HD-11 I6 (10,84 L I6 Diesel)
* **Inspiration**: Volvo D11K460 (10,8 L rak 6:a).
* **Verifierade källvärden**: Borrning `123 mm`, slaglängd `152 mm`, kompressionsförhållande `17,0:1`, common-rail upp till `2 400 bar`, märkeffekt `460 hk (338 kW) @ 1 700–1 800 rpm` (Volvo D11K460 faktablad).
* **Beräknat**: Slagvolym `10,837 L`.
* **Kalibrerade modellparametrar**: `maxFuelPerCycleKg = 234 mg`, `targetBoostPa = 2.08 bar`, VGT.

### 3. NordicPower HD-13 I6 (12,78 L I6 Diesel)
* **Inspiration**: Volvo D13K500 (12,8 L rak 6:a).
* **Verifierade källvärden**: Borrning `131 mm`, slaglängd `158 mm`, kompressionsförhållande `18,0:1`, tändföljd `1-5-3-6-2-4`, torrvikt `~1 195 kg`, märkeffekt `500 hk (368 kW) @ 1 530–1 800 rpm`, maxvridmoment `2 500 Nm`, common rail `2 400 bar` (Volvo Trucks officiella D13/D13K500-datablad).
* **Beräknat**: Slagvolym `12,777 L`.
* **Kalibrerade modellparametrar**: `maxFuelPerCycleKg = 266 mg`, `targetBoostPa = 2.02 bar`, `conRodLength = 268 mm`.

### 4. NordicPower HD-16 I6 (16,12 L I6 Diesel)
* **Inspiration**: Volvo D16K750 (16,1 L rak 6:a).
* **Verifierade källvärden**: Borrning `144 mm`, slaglängd `165 mm`, slagvolym `16,1 L`, kompressionsförhållande `16,0:1`, märkeffekt `750 hk (551 kW) @ 1 600–1 700 rpm`, maxvridmoment `3 550 Nm @ 950–1 400 rpm` (Volvo D16K750 faktablad).
* **Beräknat**: Slagvolym `16,123 L`.
* **Kalibrerade modellparametrar**: `maxFuelPerCycleKg = 382 mg`, `targetBoostPa = 2.40 bar`, `conRodLength = 285 mm`.

### 5. ScandiaForge V8-16 (16,35 L 90° V8 Diesel)
* **Inspiration**: Scania DC16 770 (16,4 L V8).
* **Verifierade källvärden**: Borrning `130 mm`, slaglängd `154 mm`, slagvolym `16,4 L`, märkeffekt `770 hk (566 kW)`, maxvridmoment `3 700 Nm`, 4 ventiler/cyl (Scania DC16 770 faktablad & datablad).
* **Beräknat**: Slagvolym `16,353 L`.
* **Kalibrerade modellparametrar**: Kompressionsförhållande `17,0:1` (inom seriens verifierade intervall 16–18:1), `maxFuelPerCycleKg = 292 mg`, `targetBoostPa = 2.32 bar`.

### 6. ScandiaForge V8-17 HD (17,12 L 90° V8 Diesel — Generiskt koncept)
* **Inspiration**: Europeisk 770–780 hk tungtransportklass.
* **Transparensnotering**: Verkliga 17-liters europeiska lastbilsmotorer (t.ex. Volvo D17, 17,3 L, 780 hk / 3 800 Nm) är raka sexcylindriga motorer, medan Scania DC16 är en 16,4 L V8. Inga tillverkarspecifika data har därför fabricerats för en 17 L V8; denna motor är tydligt märkt som **Uppskattat / Kalibrerat generiskt koncept** (`133 × 154 mm = 17,12 L`, måleffekt ~780 hk / 3 800 Nm).

### 7. NordicPower G13 LNG (12,78 L I6 HPDI LNG Dual-Fuel)
* **Inspiration**: Volvo G13C460 / G13S500A (12,8 L gasdriven HPDI-motor baserad på D13-plattformen).
* **Verifierade källvärden**: Slagvolym `12,8 L` (baserad på D13-block `131 × 158 mm`), HPDI-princip med högtrycksinjicerad LNG/metan som antänds av en liten dieselpilotinsprutning via koncentrisk spridare, märkeffekt `500 hk (368 kW)`, maxvridmoment `2 500 Nm` (Volvo G13C460 & G13S500A faktablad).
* **Kalibrerade modellparametrar**: Dieselpilotens energiandel `8 %`, kompressionsförhållande `17,5:1`, `maxFuelPerCycleKg = 234 mg` (lägre bränslemassa per slag p.g.a. metans högre värmevärde 50 MJ/kg).
