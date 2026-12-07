# ADR-003: Level 1 Seiliger/Dual-cykel, Chen-Flynn FMEP & Energibalans utan dubbelräkning

* **Status**: Godkänd
* **Datum**: 2026-12-07

## Kontext
Spelaren behöver snabb realtidsåterkoppling i Motorkonstruktören samtidigt som effekt, vridmoment, BSFC, cylindertryck och temperaturer följer verklig termodynamik utan artificiella effektmultiplikatorer eller dubbelräkning av förluster.

## Beslut
* Level 1 implementerar en Limited-Pressure (Seiliger / Dual) cykel med reell polytropexponent ($\gamma_{\text{eff}} \approx 1.31\text{–}1.35$) och yta/volym- samt uppehållstidsskalad väggvärmeförlust ($f_{\text{heat}}$).
* **Strikt separation av förluster**:
  1. `IMEP_gross` härleds ur tillförd bränsleenergi, förbränningsverkningsgrad, väggvärmeförlust och Dual-cykelns verkningsgrad.
  2. `PMEP` beräknas separat från avgasmottryck (inkl. turbintryckfall + DPF/SCR) minus insugstryck samt ventilflödesförlust.
  3. `FMEP` beräknas med modifierad Chen-Flynn-korrelation (basfriktion + $p_{\max}$ + $\bar{S}_p$ + $\bar{S}_p^2$ + hjälpaggregat) och inkluderar **aldrig** pumpförluster.
  4. `BMEP = IMEP_gross - PMEP - FMEP + CompoundMEP`.
* **Första huvudsatsen**: Alla energiströmmar (axelarbete, friktion, pumpning, kylning, avgasentalpi, oförbränt) summerar exakt till tillförd bränsleeffekt ($\text{relativt fel} < 10^{-6}$). Turbo-compound tar sin axeleffekt direkt från avgasentalpin.
* Tunglastbils-ECU:n formar bränslet med ett konstant-effektknä vid `0.84 × governedPeakPowerRpm`, vilket reproducerar europeiska Volvo/Scania-moment- och effektplatåer med hög precision.

## Konsekvenser
* Samtliga 7 Heavy Duty-referensmotorer kalibrerar inom ±4 % av verifierade OEM-mål utan ovetenskapliga effektmultiplikatorer.
* Enkel uppgraderingsväg till Level 2 (dynamisk turbo + 2D/3D ECU) och valfri Level 3 (vevaxelupplöst Wiebe).
