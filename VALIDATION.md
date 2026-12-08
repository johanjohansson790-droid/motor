# VALIDATION.md — Vetenskaplig Verifiering & Kalibreringsresultat (Fas 1 + Fas 2)

Detta dokument redovisar uppmätta simuleringsresultat från **Engine Works Level 1 + Level 2 (`v0.2.0`)** jämfört mot verifierade europeiska tunglastbilsspecifikationer, energibalansinvarianter, dynamisk turborespons, flerspåriga bränslen och 8-noders kallstartstermik.

---

## 1. Referensmotorer — Uppmätt vs. Mål med Level 2 Kompressorkartor (WOT-svep, ISO 1585)

| Referensmotor | Konf. | Slagvolym (Sim / Mål) | Toppeffekt (Sim / Mål) | Avvikelse P | Max Vridmoment (Sim / Mål) | Avvikelse T | Bästa BSFC | Topp-PCP | Max EGT | Surge/Choke |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **NordicPower HD-9 I6** | I6 | 9,36 L / 9,36 L | 290,5 kW (395 hk) / 279 kW | +4,1 % | 1 730 Nm / 1 750 Nm | −1,1 % | 191,3 g/kWh | 181 bar | 683 °C | 0 / 0 |
| **NordicPower HD-11 I6** | I6 | 10,84 L / 10,84 L | 346,0 kW (470 hk) / 338 kW | +2,4 % | 2 208 Nm / 2 200 Nm | +0,4 % | 190,2 g/kWh | 198 bar | 685 °C | 0 / 0 |
| **NordicPower HD-13 I6** | I6 | 12,78 L / 12,78 L | 379,6 kW (516 hk) / 368 kW | +3,2 % | 2 537 Nm / 2 500 Nm | +1,5 % | 188,2 g/kWh | 204 bar | 677 °C | 0 / 0 |
| **NordicPower HD-16 I6** | I6 | 16,12 L / 16,12 L | 555,1 kW (755 hk) / 551 kW | +0,7 % | 3 612 Nm / 3 550 Nm | +1,7 % | 192,7 g/kWh | 202 bar | 718 °C | 0 / 0 |
| **ScandiaForge V8-16** | V8 | 16,35 L / 16,35 L | 581,3 kW (790 hk) / 566 kW | +2,7 % | 3 701 Nm / 3 700 Nm | +0,03 % | 191,7 g/kWh | 212 bar | 700 °C | 0 / 0 |
| **ScandiaForge V8-17 HD** *(koncept)* | V8 | 17,12 L / 17,12 L | 591,8 kW (805 hk) / 574 kW | +3,1 % | 3 801 Nm / 3 800 Nm | +0,03 % | 190,4 g/kWh | 209 bar | 690 °C | 0 / 0 |
| **NordicPower G13 LNG** *(HPDI)* | I6 | 12,78 L / 12,78 L | 376,5 kW (512 hk) / 368 kW | +2,3 % | 2 519 Nm / 2 500 Nm | +0,8 % | 166,8 g/kWh* | 196 bar | 679 °C | 0 / 0 |

*\*Notera för HPDI LNG Dual-Fuel: Lägre massbaserad BSFC (166,8 g/kWh vs. 188,2 g/kWh för diesel) beror direkt på metans högre undre värmevärde ($50,0\text{ MJ/kg}$ mot dieselns $42,7\text{ MJ/kg}$), vilket motsvarar ~44,2 % BTE och > 18 % lägre tank-to-wheel $\text{CO}_2$-utsläpp per kWh.*

---

## 2. Verifierade Fysikinvarianter — Fas 1–3 (Automatiserade i Vitest, 12 sviter / 44 tester)

| Invariant | Verifieringsmetod | Resultat |
| :--- | :--- | :---: |
| **Exakt slagvolym & kinematik** | Volvo D11/D13/D16, Scania DC16, TDC/BDC & $a_{\max}=\omega^2 R(1+\lambda)$ | Pass ($< 10^{-6}$) |
| **Effekt-vridmoment & ingen dubbelräkning** | $P_b = T\omega$, $\text{BMEP} = \text{IMEP}_g - \text{PMEP} - \text{FMEP} + \text{MEP}_{\text{tc}}$ | Pass (exakt) |
| **1:a huvudsatsens energibalans (alla 5 bränslen & 6 laddtyper)** | $|\dot{Q}_{\text{fuel}} - \Sigma(\text{outputs})| / \dot{Q}_{\text{fuel}} < 10^{-6}$ (inkl. ECU-momentbegränsning) | Pass ($< 10^{-6}$) |
| **Syntetisk kompressorkarta (Surge / Choke / Overspeed)** | `turboSizeFactor = 0.65` triggar choke; `turboSizeFactor = 1.55` @ 3,1 bar VGT triggar surge; alla 7 OEM-referensmotorer har 0 surge/choke | Pass |
| **Level 2 Turbolag & Rotationsinerti** | `transient_tip_in` vid 1 250 rpm: stor `single_turbo` (`1.30×`) laggar signifikant längre än matchad `vgt_turbo` (`0.90×`) | Pass |
| **2D/3D ECU-kartor & konsekvenser** | Överbränsling höjer EGT & sänker $\lambda$; förtidig SOI höjer PCP; momentbegränsare minskar fuel-massflöde med bevarad energibalans | Pass |
| **5 Bränslen (SI vs. CI fysik)** | E85 ger lägre $T_{\text{int}}$, lägre knackindex och högre massflöde än Bensin; CNG ger gasundanträngning + 125 RON vid CR 13:1; SI-delast ger högre PMEP än ostrupen diesel | Pass |
| **8-Noders kallstart (-15 °C)** | Initial oljeviskositetsfaktor $> 1.35\times$ som sjunker vid varmkörning; kolvkrona värms snabbare än kylvätska och olja | Pass |
| **Motorbromstest** | Negativt bromsmoment $< -500\text{ Nm}$ och $> 100\text{ kW}$ bromseffekt utan `NaN` | Pass |
| **2D BSFC-konturkarta** | `19 × 14` RPM × BMEP-rutnät med minsta BSFC inom realistiska `170–205 g/kWh` under WOT-taket | Pass |
| **3D-Kinematik & 8-Noders Termikfärg *(Fas 3)*** | Icke-överlappande cylindrar för alla 9 motortyper, exakt låst vevstakslängd $L$ ($\text{fel} < 10^{-6}$) över 0–720°, exakt ventillyft per takt | Pass ($< 10^{-6}$) |
| **Procedurakustik *(Fas 3)*** | Exakt $f_{\text{fire}}$ (`60 Hz` I6 vs `80 Hz` V8 @ 1 200 rpm), 4× starkare V8 cross-plane sub-harmonik, dieselknatter, SI-knackping, turbovissling, surge-flutter & VEB-bark | Pass |
| **Determinism, FPS-oberoende & robusthet** | Bit-identiska körningar, samplingsintervall-oberoende, `NaN`/`Infinity`-skydd, alla 9 motorarkitekturer | Pass |

---

## 3. Återstående kalibrering för kommande faser

* **Fas 4**: Kalibrering av full lastbilsdrivlina (12–16-växlade växellådor, VEB+ 372–470 kW bromsutförande i lång nedförsbacke), vätgasmodell (`hydrogen`), valfri Level 3 Wiebe-cykel och kumulativa livslängds-/utmattningskurvor.
* **Fas 5**: Marknads-, kontrakts- och produktionsekonomi i karriärläge (1980–2050).
