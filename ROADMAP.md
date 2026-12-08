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

## Fas 4 — Fordonssimulering, Hållbarhetslabb, Vätgas & Valfri Level 3 ✅ KLAR & VERIFIERAD (`v0.4.0`)
* **Longitudinell tungfordonssimulering (`src/sim/vehicle/`, `VehicleTestView.tsx`, 10:e huvudvyn `Fordonstest`)**: Deterministisk 20 Hz-simulering (`dtS = 0.05 s`) i Web Worker för `40 t EU`, `64 t Nordic`, `74 t HCT` och `Anpassad` bruttovikt (`12–90 t`), 3 kalibrerade växellådor (`12-vxl Direct`, `12-vxl Overdrive`, `16-vxl Split-Range`), valbara slutväxlar (`2.31–3.73`), exakt reflekterad rotationsinerti, 4 europeiska/nordiska vägprofiler (EU Eco-Loop, Nordisk Timmerbacke +4,5 %, Alppass VEB+ −6,5/−7,5 %, Regional Distribution), klumpad termisk färdbroms-ODE med bromsfading (`> 450 °C`), 1× ljuduppspelning, CSV/JSON v3-export och 2 nya utmaningar (#9 & #10, totalt 10).
* **Kumulativt slitage & hållbarhetslabb (`src/sim/durability/`, `DurabilityPanel.tsx`)**: Ren nedströms deterministisk Palmgren-Miner / Arrhenius-modell över 5 delsystem (ram-/vevlager, kolvar, topplockspackning, turbo, ventiltåg) med 16 grundorsaker, nytt 11:e dynoläge (`durability_test`, tvåstegs 10 h–10 000 h B10-lösare i Web Worker), koppling till Dyno Lab & Fordonstest, 5:e 3D-visningsläge (`wear` / Slitagevy), ihållande slitage- & renoveringsstatus i Motorbiblioteket samt IndexedDB v2 (`engineWear` + `vehicleRuns`, bakåtkompatibel `schemaVersion: 1 | 2`).
* **Vätgas ($\text{H}_2$-ICE) & Valfri Level 3 0D Wiebe (`fuelModel.ts`, `wiebeLevel3.ts`, `WiebeCharts.tsx`)**: 6:e bränslet `hydrogen` (PFI molär luftundanträngning vs. DI $\ge 20\text{ bar}$, ultramager kvalitetsreglering, `0,0 g CO₂/kWh`, förtändnings-/baktändningsindex), ny 8:e referensmotor `NordicPower H13 H2-ICE` (`ref-h13-h2`) samt strikt valfri 1° CA 720° 0D Wiebe + Woschni RK4-lösare i Web Worker (`p(θ)/HRR` + `p–V` Linear/Log-Log med 1:a huvudsatsen-fel $\sim 10^{-15}$).

---

## Fas 5 — Fullständigt Karriärspel & Ekonomi (1980–2050) *(Nästa steg)*
* Startkapital, utvecklingsbudget, kundkontrakt, forsknings- och teknologiträd, fabriksutbyggnad, garantikostnader kopplade till motorns verkliga B10-hållbarhet, tillförlitlighetsrykte, konkurrenter och fiktiva utsläppsgenerationer (1980–2050).
