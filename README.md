# Engine Works — Heavy Duty Edition (Fas 4 · Fordon, Hållbarhet, Vätgas & Level 3 Wiebe)

**Engine Works** (`v0.4.0`) är en deterministisk, fysikbaserad motorsimulator, lastbilstestbänk och ingenjörsspel byggd som en installerbar **Progressive Web App (PWA)** med 100 % offlinestöd — primärt optimerad för **Apple iPad Pro 13" (M5, OLED, landskapsläge, touch & Apple Pencil)** samt sekundärt för **Windows 11 desktop**.

## Vad som ingår t.o.m. Fas 4 (`v0.4.0`)

* **10 Touch-Optimerade OLED-Vyer**: `Hem`, `Konstruktör`, `3D Studio`, `ECU Tuning`, `Bibliotek`, `Dyno Lab`, **`Fordonstest`**, `Jämför`, `Utmaningar` och `Inställningar` — alla kontroller `≥ 44×44 px` utan hover-krav, med full **SV/EN**-lokalisering.
* **Fordonstest (`VehicleTestView`) — 20 Hz Longitudinell Tunglastbilssimulator**: Testa dina motorer i **`40 t EU`**, **`64 t Nordic`**, **`74 t HCT`** eller anpassade ekipage (`12–90 t`) med **3 växellådor** (12-vxl Direct, 12-vxl Overdrive, 16-vxl Split-Range), slutväxlar (`2.31–3.73`), exakt reflekterad rotationsinerti och **4 vägprofiler** (EU Eco-Loop, Nordisk Timmerbacke +4,5 %, Alppass VEB+ −6,5/−7,5 %, Regional Distribution). Inkluderar prioriterad **VEB+ motorbroms** mot klumpad termisk **färdbroms-ODE med bromsfading (`> 450 °C`)**, 4 touch-skrubbade grafer, **1× procedurljud** samt CSV/JSON v3-export.
* **Hållbarhetslabb (`DurabilityPanel`, 11:e dynoläget `durability_test`)**: Ren nedströms deterministisk **Palmgren-Miner / Arrhenius B10-modell** över 5 delsystem (ram-/vevlager, kolvar, topplockspackning, turbo, ventiltåg) och 16 grundorsaker, med tvåstegs **10 h – 10 000 h** utmattningstest i Web Worker, kumulativt slitage från Dyno Lab & Fordonstest, **3D Slitagevy (`wear`)** samt ihållande slitage- och renoveringsstatus i Motorbiblioteket.
* **Motorkonstruktör, 6 Bränslen (inkl. Vätgas $\text{H}_2$-ICE) & Valfri Level 3 0D Wiebe**:
  * **6 bränslen**: Diesel EN 590, HPDI LNG Dual-Fuel, Bensin 98, Etanol E85, CNG och **Vätgas $\text{H}_2$-ICE** (PFI molär luftundanträngning vs. DI `≥ 20 bar`, ultramager kvalitetsreglering, `0,0 g CO₂/kWh`, förtändnings-/baktändningsindex) med verifierad **1:a huvudsatsens energibalans** (`< 1e-6`).
  * **Valfri Level 3 0D Wiebe + Woschni RK4 (`1° CA / 720°`)**: On-demand i Web Worker (0 ms FPS-påverkan på Level 1/2) med dubbel-Wiebe (CI) vs. enkel-Wiebe (SI), `p(θ) & HRR`, `p–V` (Linear/Log-Log med Level 1-överlagring) och 1:a huvudsatsen-fel $\sim 10^{-15}$ (tydligt märkt som 0D, ej 1D CFD).
  * Syntetiska fysikbaserade **kompressorkartor** (`isSyntheticMap: true`) för 6 turbotopologier, dynamisk turboinerti ($J_{\text{tc}}\dot{\omega}_{\text{tc}}$), **8-noders termiskt nätverk** och **ECU Tuning** (`8 × 6` 2D/3D-kartor).
* **Interaktiv 3D-Motor (`3D Studio`) & Procedurbaserat Motorljud (Web Audio API)**: Parametrisk **Three.js (WebGL 2)** 3D-motor skalad ur dina SI-mått för alla **9 motortyper** (`I3`–`V12`, `BOXER`) med **5 visningslägen** (Monterad, Genomskärning, Sprängskiss, 8-noders Termisk vy, **Slitagevy**), plus realtidssyntetiserat motorljud (I6, 90° V8, $\text{H}_2$-ICE, dieselknatter, SI-knack, turbovissling, surge-flutter, VEB-bark) i 3D Studio, Dyno Lab 1× och Fordonstest 1×.
* **8 Heavy Duty-Referensmotorer, Jämförelse & 10 Utmaningar**: Inkluderar nya **`NordicPower H13 H2-ICE`** (`ref-h13-h2`, 12,8 L LP-DI vätgas) med full källtransparens (`SOURCES.md`), motorjämförelse (2–4 motorer) och **10 flerkriterie-utmaningar** (inkl. EU 40 t Eco-Loop & 64 t Alppass VEB+).
* **100 % Offline-PWA & IndexedDB v2**: Workbox Service Worker-precaching (inkl. Web Worker & lazy `three-vendor`), IndexedDB v2 (`engines`, `dynoRuns`, `challengeResults`, `settings`, `engineWear`, `vehicleRuns`) och bakåtkompatibel `schemaVersion: 1 | 2` JSON backup/restore.

## Snabbstart (Utveckling & Bygge)

```bash
npm install
npm run dev          # Lokal utvecklingsserver
npm run typecheck    # Strikt TypeScript-kontroll
npm run test:unit    # Vitest (16 sviter — fysik, fordon, hållbarhet, H2, Level 3 Wiebe, lagring)
npm run build        # Produktionsbygge inkl. Service Worker & lazy Three.js-chunk
npm run test:e2e     # Playwright E2E-, 3D-, ljud-, fordon-, hållbarhet-, touch- och offline-PWA-tester
npm test             # Kör hela verifieringskedjan i följd
```

## Dokumentation

* [ARCHITECTURE.md](./ARCHITECTURE.md) — Systemarkitektur, 15-modulers gränser, IndexedDB v2 och 10-vyers navigationskarta
* [PHYSICS.md](./PHYSICS.md) — Fysik- och termodynamikekvationer (Level 1–3, $\text{H}_2$-ICE, fordonsdynamik, hållbarhet) och begränsningar
* [SOURCES.md](./SOURCES.md) — Verifierade tekniska källor och dataproviniens för de 8 referensmotorerna och drivlinorna
* [VALIDATION.md](./VALIDATION.md) — Kalibreringsutfall, energibalansverifiering, Level 3 Wiebe, fordonstest och B10-hållbarhet
* [TESTING.md](./TESTING.md) — Automatiserad teststrategi och resultat (16 Vitest-sviter + Playwright E2E + Offline)
* [ROADMAP.md](./ROADMAP.md) — Utvecklingsplan Fas 1–5
* [CHANGELOG.md](./CHANGELOG.md) — Versionshistorik
* [AGENTS.md](./AGENTS.md) — Riktlinjer för utvecklare och AI-agenter
* [HANDOFF.md](./HANDOFF.md) — Komplett överlämningsdokument för fortsatt utveckling (Fas 5+)
* [docs/adr/](./docs/adr/) — Architecture Decision Records (ADR 001–007)
