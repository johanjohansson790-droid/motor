# ROADMAP.md — Engine Works Utvecklingsplan (Fas 1–5)

## Fas 1 — Fundament och Spelbar MVP ✅ KLAR & VERIFIERAD (`v0.1.0`)
* Projektstruktur (strict TypeScript, React 19, Vite 6, Vanilla CSS OLED-system, Vitest, Playwright).
* 15-modulers skalbar arkitektur med total separation mellan fysik (`src/sim/`) och UI.
* Motorkonstruktör för alla 9 motortyper (fokus och kalibrering på tunga I6 och V8).
* Level 1 fysikmotor i strikta SI-enheter: Dual/Seiliger-cykel, separat PMEP, Chen-Flynn FMEP, strikt 1:a huvudsatsens energibalans, Diesel EN 590 + HPDI LNG Dual-Fuel.
* Skalenlig animerad 2D CAD-kinematik på HiDPI Canvas.
* 7 Heavy Duty-referensmotorer med full källtransparens (`SOURCES.md`, `VALIDATION.md`).
* Deterministiskt Dyno Lab på Web Worker, motorjämförelse, 6 utmaningar, IndexedDB, SV/EN och 100 % offline-PWA.

---

## Fas 2 — Avancerad Fysik (Level 2) ✅ KLAR & VERIFIERAD (`v0.2.0`)
* **Dynamiskt turbosystem (Level 2)**: Syntetiska fysikbaserade kompressorkartor (`isSyntheticMap: true`) med surge, choke, övervarvning och verkningsgradsöar; alla 6 topologier (`NA`, `Single`, `Twin`, `Sequential`, `VGT`, `Turbo-Compound`) + `turboSizeFactor`; dynamisk rotorinerti $J_{\text{tc}}\dot{\omega}_{\text{tc}}$, Stodola-munstycke och insugsplenumfyllning för realistiskt turbolag.
* **Interaktiv 2D/3D ECU-kalibrering (`ECU Tuning`)**: Redigerbara `8 × 6` RPM × Last-tabeller + touch-roterbar 3D-yta på HiDPI Canvas för bränslemängd, laddtrycksmål, SOI/tändning, railtryck och mållambda, samt 1D-kurvor (momentbegränsare, gasrespons, motorbroms) och termisk derating med omedelbar konsekvensanalys.
* **2D BSFC-konturkarta & 10 dynamometerlägen**: `19 × 14` RPM × BMEP-konturkarta i Web Worker samt 5 nya dynolägen (`transient_tip_in`, `cold_start` vid $-15^\circ\text{C}$, `warm_start`, `endurance_full_load`, `engine_brake`).
* **8-noders dynamiskt termiskt nätverk**: Kopplade kapacitanser för kolvkrona, topplock, block, olja, kylvätska, turbohus, avgassystem och laddluft + kalloljeviskositets-FMEP.
* **5 Bränslemodeller & 8 Utmaningar**: Fysikaliskt åtskilda SI-modeller (spjällvakuum-PMEP, förångningskylning, gasundanträngning, Douaud–Eyzat-inspirerad knackning) för Bensin 98, Etanol E85 och CNG samt 2 nya Fas 2-utmaningar (Transient Respons & Högkomprimerad E85/CNG).

---

## Fas 3 — Visuell & Akustisk Simulering (Nästa steg)
* **Interaktiv 3D-motor (Three.js, WebGL 2, valfri WebGPU)**: Roterbar/zoombar motor synkroniserad med `EngineVisualSnapshot`, exploded view, genomskärningsläge, animerade kolvar/vevaxel/ventiler/kamaxel/turbo och temperaturbaserad värmekarta.
* **Procedurbaserat motorljud (Web Audio API)**: Tändföljds- och varvtalsstyrd syntes driven av `EngineAudioSnapshot` så rak sexcylindrig diesel, 90° V8, turboladdare och motorbroms låter distinkt olika utan statiska pitch-loopar.

---

## Fas 4 — Fordon, Hållbarhet & Utökade Bränslen
* **Fordonssimulering**: 40 t, 64 t, 74 t och anpassad bruttovikt; 12–16-växlade lastbilsväxellådor, slutväxlar, däckradie, växlingsstrategi, motorbromsning (VEB/avgasbroms) i nedförsbacke och interaktivt körtest.
* **Slitage & utmattningslabb**: Kumulativ belastningshistorik för lager, kolvar, topplockspackning, turbo och termisk överhettning.
* **Utökade bränslen & valfri Level 3**: Vätgas samt valfri vevaxelvinkelupplöst 0D Wiebe-cykelsimulering i bakgrundsworker.

---

## Fas 5 — Fullständigt Karriärspel (1980–2050)
* Startkapital, utvecklingsbudget, kundkontrakt, forsknings- och teknologiträd, fabriksutbyggnad, garantikostnader, tillförlitlighetsrykte, konkurrenter och fiktiva utsläppsgenerationer.
