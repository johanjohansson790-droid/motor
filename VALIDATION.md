# VALIDATION.md — Vetenskaplig Verifiering & Kalibreringsresultat (Fas 1)

Detta dokument redovisar uppmätta simuleringsresultat från **Engine Works Level 1** jämfört mot verifierade europeiska tunglastbilsspecifikationer, energibalansinvarianter och gränsfallstester.

---

## 1. Referensmotorer — Uppmätt vs. Mål (WOT-svep, ISO 1585: 101,325 kPa, 25 °C)

| Referensmotor | Konf. | Slagvolym (Sim / Mål) | Toppeffekt (Sim / Mål) | Avvikelse P | Max Vridmoment (Sim / Mål) | Avvikelse T | Bästa BSFC | Topp-PCP | Max EGT |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **NordicPower HD-9 I6** | I6 | 9,36 L / 9,36 L | 289,7 kW (394 hk) / 279 kW | +3,8 % | 1 729 Nm / 1 750 Nm | −1,2 % | 191,5 g/kWh | 181 bar | 683 °C |
| **NordicPower HD-11 I6** | I6 | 10,84 L / 10,84 L | 345,4 kW (470 hk) / 338 kW | +2,2 % | 2 206 Nm / 2 200 Nm | +0,3 % | 190,5 g/kWh | 198 bar | 685 °C |
| **NordicPower HD-13 I6** | I6 | 12,78 L / 12,78 L | 378,7 kW (515 hk) / 368 kW | +2,9 % | 2 534 Nm / 2 500 Nm | +1,4 % | 188,5 g/kWh | 205 bar | 677 °C |
| **NordicPower HD-16 I6** | I6 | 16,12 L / 16,12 L | 557,8 kW (758 hk) / 551 kW | +1,2 % | 3 611 Nm / 3 550 Nm | +1,7 % | 192,8 g/kWh | 202 bar | 718 °C |
| **ScandiaForge V8-16** | V8 | 16,35 L / 16,35 L | 583,0 kW (793 hk) / 566 kW | +3,0 % | 3 698 Nm / 3 700 Nm | −0,1 % | 191,8 g/kWh | 212 bar | 700 °C |
| **ScandiaForge V8-17 HD** *(koncept)* | V8 | 17,12 L / 17,12 L | 593,0 kW (806 hk) / 574 kW | +3,3 % | 3 797 Nm / 3 800 Nm | −0,1 % | 190,7 g/kWh | 210 bar | 690 °C |
| **NordicPower G13 LNG** *(HPDI)* | I6 | 12,78 L / 12,78 L | 375,8 kW (511 hk) / 368 kW | +2,1 % | 2 515 Nm / 2 500 Nm | +0,6 % | 167,0 g/kWh* | 196 bar | 679 °C |

*\*Notera för HPDI LNG Dual-Fuel: Lägre massbaserad BSFC (167,0 g/kWh vs. 188,5 g/kWh för diesel) beror direkt på metans högre undre värmevärde ($50,0\text{ MJ/kg}$ mot dieselns $42,7\text{ MJ/kg}$), vilket motsvarar jämförbar bromsad termisk verkningsgrad (~44,1 % BTE) och > 18 % lägre tank-to-wheel $\text{CO}_2$-utsläpp per kWh.*

---

## 2. Verifierade Fysikinvarianter (Automatiserade i Vitest)

| Invariant | Verifieringsmetod | Resultat |
| :--- | :--- | :---: |
| **Exakt slagvolym** | Analytisk jämförelse mot Volvo D11, D13, D16 och Scania DC16 | Pass (±0,001 L) |
| **Kolvkinematik (TDC/BDC & $a_{\max}$)** | $s(0)=0$, $s(\pi)=S$, $v_p(0)=v_p(\pi)=0$, $V(\pi)/V(0)=r_c$, $a_p(0)=\omega^2 R(1+\lambda)$ | Pass ($< 10^{-6}$) |
| **Effekt-vridmomentsamband** | $P_b = T \cdot \omega$ verifierat över samtliga varvtalspunkter och referensmotorer | Pass ($< 10^{-4}$ W) |
| **Ingen dubbelräkning av förluster** | $\text{IMEP}_n = \text{IMEP}_g - \text{PMEP}$ och $\text{BMEP} = \text{IMEP}_n - \text{FMEP} + \text{MEP}_{\text{tc}}$ | Pass (exakt) |
| **1:a huvudsatsens energibalans** | $|\dot{Q}_{\text{fuel}} - (P_b + \dot{Q}_f + \dot{Q}_p + \dot{Q}_c + \dot{Q}_e + \dot{Q}_u)| / \dot{Q}_{\text{fuel}} < 10^{-6}$ | Pass ($< 10^{-6}$) |
| **Verkningsgradstak** | $P_b < \dot{Q}_{\text{fuel}}$ och $\eta_{\text{th}} < 0.65$ över samtliga driftpunkter & fuzz-fall | Pass |
| **74-tons backtagningsfysik** | 74 000 kg @ 4,5 % lutning: $F_{\text{grade}} \approx 32.6\text{ kN}$, $F_{\text{roll}} \approx 4.7\text{ kN}$; 500 hk klarar ej 46 km/h, 750 hk klarar | Pass |
| **Determinism & FPS-oberoende** | Upprepad körning & olika samplingsintervall (`0.1 s` vs `0.5 s`) vid fast `dt = 0.01 s` | Pass (bit-identiskt) |
| **Numerisk robusthet** | `NaN`, `Infinity`, negativa mått, 0 rpm, negativa tryck/temperaturer | Pass (0 krascher/NaN) |

---

## 3. Återstående kalibrering för kommande faser

* **Fas 2**: Kalibrering av syntetiska men fysikaliskt förankrade kompressorkartor (surge/choke-gränser och turbininerti $J_t$) samt validering av transient boost-stigtid ($0.8\text{–}1.8\text{ s}$ för tunga VGT-dieslar).
* **Fas 3**: Validering av ljudspektrum (tändningsordningsharmoniker för I6 vs. 90° V8).
* **Fas 4**: Kalibrering av motorbromseffekt (t.ex. Volvo VEB+ 372–470 kW @ 2 200–2 300 rpm, Scania avgasbroms ~300 kW @ 2 400 rpm) och växellådstegning (12-växlad I-Shift / Opticruise).
