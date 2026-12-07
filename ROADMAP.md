# ROADMAP.md — Engine Works Utvecklingsplan (Fas 1–5)

## Fas 1 — Fundament och Spelbar MVP ✅ KLAR & VERIFIERAD
* Projektstruktur (strict TypeScript, React 19, Vite 6, Vanilla CSS OLED-system, Vitest, Playwright).
* 15-modulers skalbar arkitektur med total separation mellan fysik (`src/sim/`) och UI.
* Motorkonstruktör för alla 9 motortyper (fokus och kalibrering på tunga I6 och V8).
* Level 1 fysikmotor i strikta SI-enheter: Dual/Seiliger-cykel, separat PMEP, Chen-Flynn FMEP, strikt 1:a huvudsatsens energibalans, Diesel EN 590 + HPDI LNG Dual-Fuel.
* Skalenlig animerad 2D CAD-kinematik på HiDPI Canvas.
* 7 Heavy Duty-referensmotorer med full källtransparens (`SOURCES.md`, `VALIDATION.md`).
* Deterministiskt Dyno Lab på Web Worker (5 testlägen, 16 liveinstrument, tidslinjescrubber, CSV/JSON-export).
* Motorjämförelse (2–4 motorer) & 6 flerkriterie-utmaningar med medaljer (inkl. 74-tons backtagning).
* IndexedDB-sparfiler, JSON backup/restore, SV/EN-lokalisering och 100 % offline-PWA.

---

## Fas 2 — Avancerad Fysik (Nästa steg)
* **Dynamiskt turbosystem (Level 2)**: Kompressorkartor (tydligt märkta syntetiska men fysikaliskt förankrade), turbininerti $J_t \dot{\omega}_t$, turbolag, surge, choke, wastegate och VGT-spjällstyrning.
* **2D/3D ECU-kalibrering**: Redigerbara tabeller och interaktiva 3D-ytor för bränslemängd, SOI, railtryck, laddtrycksmål, momentbegränsare och temperaturbaserad derating.
* **BSFC-konturkarta (2D-öar)** över hela varvtal × BMEP-fältet.
* **Transient dynamometersimulering**: Gassteg, accelerationsprov och utökad bränslemodell (Bensin, Etanol, CNG).

---

## Fas 3 — Visuell & Akustisk Simulering
* **Interaktiv 3D-motor (Three.js, WebGL 2, valfri WebGPU)**: Roterbar/zoombar motor synkroniserad med `EngineVisualSnapshot`, exploded view, genomskärningsläge, animerade kolvar/vevaxel/ventiler/kamaxel/turbo och temperaturbaserad färgvisualisering.
* **Procedurbaserat motorljud (Web Audio API)**: Tändföljds- och varvtalsstyrd syntes driven av `EngineAudioSnapshot` så rak sexcylindrig diesel, V8 och motorbroms låter distinkt olika utan statiska pitch-loopar.

---

## Fas 4 — Fordon, Hållbarhet & Utökade Bränslen
* **Fordonssimulering**: 40 t, 64 t, 74 t och anpassad bruttovikt; 12–16-växlade lastbilsväxellådor, slutväxlar, däckradie, växlingsstrategi, motorbromsning (VEB/avgasbroms) i nedförsbacke, interaktivt körtest.
* **Slitage & utmattningslabb**: Kumulativ belastningshistorik för lager, kolvar, topplockspackning, turbo och termisk överhettning.
* **Utökade bränslen**: Vätgas och fördjupad gas/dual-fuel-dynamik.
* **Valfri Level 3**: Vevaxelvinkelupplöst 0D Wiebe-cykelsimulering i bakgrundsworker.

---

## Fas 5 — Fullständigt Karriärspel (1980–2050)
* Startkapital, utvecklingsbudget, kundkontrakt, forsknings- och teknologiträd, fabriksutbyggnad, garantikostnader, tillförlitlighetsrykte, konkurrenter och fiktiva utsläppsgenerationer.
