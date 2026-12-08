# Engine Works — Heavy Duty Edition (`v0.5.0` · Fysikprecision, AAA-3D, AudioWorklet & Power-User UX)

**Engine Works** (`v0.5.0`) är en deterministisk, fysikbaserad motorsimulator, lastbilstestbänk och ingenjörsspel byggd som en snabb, koddelad **Progressive Web App (PWA)** med 100 % offlinestöd — primärt optimerad för **Apple iPad Pro 13" (M5, OLED, landskapsläge, touch & Apple Pencil)** samt sekundärt för **Windows 11 desktop** med fulla tangentbordsgenvägar.

## Vad som ingår i `v0.5.0`

* **10 Touch-Optimerade & Koddelade OLED-Vyer (`Alt+1..9,0`, `Ctrl+S`, `?`)**: `Hem` (Command Center, eager) plus 9 `React.lazy`-splittade vyer (`Konstruktör`, `3D Studio`, `ECU Tuning`, `Bibliotek`, `Dyno Lab`, `Fordonstest`, `Jämför`, `Utmaningar`, `Inställningar`) — alla kontroller `≥ 44×44 px` med WCAG `:focus-visible`, global `ErrorBoundary`, 100 % rekursiv **SV/EN**-paritet och enhetliga `hk/kW` & `bar/MPa`-inställningar.
* **Fysikmotor utan "Free-Lunch Sliders" (Level 1 + Level 2 + Valfri Level 3+ Wiebe+)**:
  * **$C^1$-slät kamandning**, **Stodola dynamiskt VGT-mottryck**, **fysikalisk kraftturbin** för `compound_turbo`, **skalat 8-noders termiskt nätverk** (`218–297 °C` över `1.4 L–24 L`) med fartvindskylning, **HP railpumps- / laddluftkylare-$\Delta p$- / viskofläkt- / sidotrycks-FMEP**, **9-layouts analytisk vevharmonisk balans** (balansaxlar på `I3`/`I4`/`V6`) samt `< 0,6 %` stock-vs-ECU-paritet och 4-stegs konserverande momentbegränsare (`< 1e-6` 1:a huvudsatsen).
  * **6 bränslen** (Diesel EN 590, HPDI LNG Dual-Fuel, Bensin 98, Etanol E85, CNG och **Vätgas $\text{H}_2$-ICE** PFI/DI med `0,00 %` delast-kompressorparitet och `0,0 g CO₂/kWh`) samt kallväggsanrikning (`< 50 °C`).
  * **Valfri Level 3+ 0D Wiebe+ RK4 (`1° CA / 720°`)**: Sammansättningsberoende $c_v(T,\phi,x_b)$ (1:a huvudsatsen $\sim 10^{-16}\text{–}10^{-15}$), parallell RK4 motored-referenskurva, **Eng Ringing Intensity**, **Livengood-Wu knackintegral** och **VEB+ dekompressionsögla (`8,54 bar` PMEP)** on-demand i Web Worker (tydligt märkt 0D, ej 1D CFD).
* **Kollisionsfri Instanserad 3D-Motor (`3D Studio`) & Offline Crank-Angle `AudioWorklet`**:
  * Parametrisk **Three.js (WebGL 2)** 3D-motor för samtliga **$9 \times 6$ layout-/laddningskombinationer** (`InstancedMesh` → **V12 4V Twin-Turbo = `88` draw calls**, `−75 %`) med böjda grenrör, finnad laddluftkylare, dynamiska ventilfjädrar, PBR-texturer, **live EGT-svartkroppsglöd**, **5 visningslägen**, **Z-klippning (`15–100 %`)**, **Tap-to-Inspect HUD** (9 delsystem) och ~380 ms kameralerp.
  * **100 % offline inline-Blob crank-angle `AudioWorkletProcessor`** (med `PeriodicWave`-fallback), 3-bands avgasformant-EQ, **`Exterior | Cab`-perspektiv**, **24 V startmotorvevning**, **wastegate-flutter**, **AMT-växlingsljud**, VEB-bark, iPadOS Safari `'interrupted'`-återhämtning och live **FFT/Oscilloskop**.
* **Fordonstest (20 Hz), Hållbarhetslabb (B10 + Coffin-Manson LCF) & Power-User Verktyg**:
  * **Fordonstest**: `40 t EU` / `64 t Nordic` / `74 t HCT` / Custom, 3 växellådor, 4 vägprofiler, nyttolastkoppling, **frakt-KPI:er (`g CO₂/(t·km)`, `L/(100 t·km)`)**, motvind, farthållartak, `0–50/0–80/40–80 km/h`, prioriterad VEB+ mot bromsfading och växelmedveten `evaluateGearAwareGrade` (`±0,44 km/h`).
  * **Hållbarhetslabb**: Deterministisk Palmgren-Miner / Arrhenius + **Coffin-Manson termisk LCF** (`10 h–10 000 h`, alla 8 presets `> 10 800 h` rated) samt **8-reglages B10-Känslighetsrådgivare** i Web Worker (`< 40 ms`, ej 3D FEA).
  * **Power-User UX**: Designer **50-stegs Undo/Redo + Live Δ + Limit Drill-Down**, ECU **Multi-cell + `Δ vs Stock` + B10 Δ**, Jämförelse **6 grafer + Fas 2–4-benchmarks + Best-in-Row**, Bibliotek **sök/filter/sortering** och 10 utmaningar med medaljprogress.
* **Snabb Offline-PWA & Atomisk IndexedDB v2**: Entry-bunt `261 kB` (`−60,8 %`), Workbox Service Worker (`35` unika precache-poster, `0` dubletter), single-flight `simClient`-slots samt komprimerad, atomisk IndexedDB v2 (`schemaVersion: 1 | 2`).

## Snabbstart (Utveckling & Bygge)

```bash
npm install
npm run dev          # Lokal utvecklingsserver
npm run typecheck    # Strikt TypeScript-kontroll (app + node)
npm run test:unit    # Vitest (20 sviter / 143 tester — fysik, fordon, hållbarhet, Wiebe+, 3D, audio, worker, i18n, lagring)
npm run build        # Produktionsbygge inkl. route-split, react-vendor, three-vendor, simWorker & Workbox SW
npm run test:e2e     # Playwright E2E-, 3D-, AudioWorklet-, fordon-, hållbarhets-, touch-, kortkommando- & offline-PWA-tester
npm test             # Kör hela verifieringskedjan i följd
```

## Dokumentation

* [ARCHITECTURE.md](./ARCHITECTURE.md) — Systemarkitektur, 15-modulers gränser, route-split, `simClient`-slots, `AudioWorklet` och atomisk IndexedDB v2
* [PHYSICS.md](./PHYSICS.md) — Fysik- och termodynamikekvationer (Level 1–3+, $C^1$-kam, kraftturbin, skalad termik, Wiebe+, LCF, fordon) och begränsningar
* [SOURCES.md](./SOURCES.md) — Verifierade tekniska källor och dataproviniens för de 8 referensmotorerna och drivlinorna
* [VALIDATION.md](./VALIDATION.md) — Kalibreringsutfall (`v0.5.0`), 8 presets, energibalans, Wiebe+, frakt-KPI:er, B10, 3D draw-calls och bundle-budget
* [TESTING.md](./TESTING.md) — Automatiserad teststrategi och resultat (20 Vitest-sviter / 143 tester + Playwright E2E + Offline)
* [ROADMAP.md](./ROADMAP.md) — Utvecklingsplan Fas 1–5
* [CHANGELOG.md](./CHANGELOG.md) — Versionshistorik t.o.m. `v0.5.0`
* [AGENTS.md](./AGENTS.md) — Riktlinjer för utvecklare och AI-agenter
* [HANDOFF.md](./HANDOFF.md) — Komplett överlämningsdokument för fortsatt utveckling (Fas 5 — Karriär & Ekonomi 1980–2050)
* [docs/adr/](./docs/adr/) — Architecture Decision Records (ADR 001–008)
