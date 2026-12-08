# ROADMAP.md — Engine Works Utvecklingsplan (Fas 1–5)

## Fas 1 — Fundament och Spelbar MVP ✅ KLAR & VERIFIERAD (`v0.1.0`)
* Projektstruktur (strict TypeScript, React 19, Vite 6, Vanilla CSS OLED-system, Vitest, Playwright).
* 15-modulers skalbar arkitektur med total separation mellan fysik (`src/sim/`) och UI.
* Level 1 fysikmotor i SI-enheter, 2D CAD-kinematik, 7 Heavy Duty-referensmotorer, 6 utmaningar, IndexedDB och offline-PWA.

---

## Fas 2 — Avancerad Fysik (Level 2) ✅ KLAR & VERIFIERAD (`v0.2.0`)
* Dynamiskt turbosystem: syntetiska fysikbaserade kompressorkartor (`isSyntheticMap: true`), 6 topologier, `turboSizeFactor`, dynamisk axelinerti $J_{\text{tc}}\dot{\omega}_{\text{tc}}$ & plenumfyllning.
* Interaktiv 2D/3D ECU-kalibrering (`ECU Tuning`) med `8 × 6` tabeller, 3D Canvas-yta, 1D-kurvor och termisk derating.
* 2D BSFC-konturkarta i Web Worker, 8-noders termiskt nätverk, 5 bränslemodeller (Diesel, HPDI LNG, Bensin 98, E85, CNG), 10 dynolägen och 8 utmaningar.

---

## Fas 3 — Visuell 3D & Akustisk Simulering ✅ KLAR & VERIFIERAD (`v0.3.0`)
* **Parametrisk 3D-motor (`src/renderer/three/`, Three.js WebGL 2 + WebGPU-detektering)**: All 3D-geometri (block, foder, kolvar, vevstakar, vevaxel med exakta motvikter, svänghjul, topplock, kamaxlar, 2/4 ventiler/cyl, grenrör och samtliga 6 turbotopologier) byggs procedurellt ur dina SI-mått för alla 9 motortyper.
* **4 visningslägen & Touch-kamera**: Monterad, Genomskärning (med förbränningsblixt), Sprängskiss (`0–100 %`) och 8-noders Termisk vy, med 1-finger orbit, 2-finger pinch-zoom och 5 kameraförval.
* **Procedurbaserat motorljud (`src/audio/`, Web Audio API)**: Fysikdriven realtidssyntes utan statiska loopar — tändningsfrekvens $f_{\text{fire}}$, skilda övertoner för I6 vs 90° V8, dieselknatter, SI-knackningsping, turbovissling, surge-flutter och VEB-motorbromsbark.
* **Integrering**: Ny huvudvy **`3D Studio`**, **2D CAD / 3D Live**-växlare i Motorkonstruktören samt **1× Realtidsuppspelning med motorljud** i Dyno Lab.

---

## Fas 4 — Fordon, Hållbarhet & Utökade Bränslen (Nästa steg)
* **Fordonssimulering**: 40 t, 64 t, 74 t och anpassad bruttovikt; 12–16-växlade lastbilsväxellådor (I-Shift/Opticruise-typ), slutväxlar, däckradie, växlingsstrategi, lång nedförsbacke med motorbroms och interaktivt körtest på verklighetstrogna vägprofiler.
* **Slitage & utmattningslabb**: Kumulativ belastningshistorik över drifttimmar (lager, kolvar, topplockspackning, turbo, överhettning, otillräcklig smörjning) baserat på dokumenterade gränsvärden.
* **Utökade bränslen & valfri Level 3**: Vätgas (`hydrogen`) samt valfri vevaxelvinkelupplöst 0D Wiebe-cykelsimulering i bakgrundsworker.

---

## Fas 5 — Fullständigt Karriärspel (1980–2050)
* Startkapital, utvecklingsbudget, kundkontrakt, forsknings- och teknologiträd, fabriksutbyggnad, garantikostnader, tillförlitlighetsrykte, konkurrenter och fiktiva utsläppsgenerationer.
