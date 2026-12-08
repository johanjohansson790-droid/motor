# HANDOFF.md — Överlämningsdokument för fortsatt utveckling (Fas 5+)

Detta dokument är utformat så att en ny utvecklare eller AI-agent omedelbart kan ta över **Engine Works** utan att behöva läsa igenom hela historiken.

---

## 1. Aktuellt läge (`v0.5.0` — Helhetslyft komplett & verifierad inför Fas 5)

* **Version**: `0.5.0` — Helhetslyftet ovanpå Fas 1–4 (Fysikprecision utan "free-lunch sliders", instanserad kollisionsfri AAA-3D, offline crank-angle `AudioWorklet`, Power-User UX & route-level bundle-split) är **färdigt, byggt och verifierat**.
* **Repository**: `johanjohansson790-droid/motor` (branch `main`).
* **Kärnförbättringar i `v0.5.0` (Del 1–4)**:
  1. **Fysik- & ECU-paritet utan "free-lunch"**: $C^1$-slät asymmetrisk Gaussisk kamandning (`0,16–0,34 %` max 15 rpm-steg), `< 0,6 %` stock-vs-ECU-paritet över alla 8 presets, `0,00 %` $\text{H}_2$ delast-kompressorparitet, fysisk nedströms kraftturbin på `compound_turbo`, Stodola dynamiskt VGT-mottryck, skalat 8-noders termiskt nätverk (`218–297 °C` över `1.4 L–24 L`) med fartvindskylning, HP railpumps-/IC-$\Delta p$-/viskofläkt-/sidotrycks-FMEP, 9-layouts analytisk balans (balansaxlar på `I3`/`I4`/`V6`), kallväggsanrikning samt sluten PI-absorber + 0 rpm kallstart i Dyno Lab.
  2. **Level 3+ Wiebe+, Coffin-Manson LCF & Fordon+**: Level-1-förankrad `trappedMassKg`, sammansättningsberoende $c_v(T,\phi,x_b)$ (1:a huvudsatsen $\sim 10^{-16}\text{–}10^{-15}$), parallell RK4 `motoredPressurePa`, Eng Ringing Intensity, Livengood-Wu knackintegral och VEB+ dekompressionsögla (`8,54 bar` PMEP); Coffin-Manson termisk LCF (Al-topp `> 3×` CGI) + 8-reglages deterministisk B10-känslighetsrådgivare (`< 40 ms` i Web Worker, alla 8 presets `> 10 800 h` rated); samt fordonets nyttolastkoppling, frakt-KPI:er (`g CO₂/(t·km)`), motvind, `0–50/0–80/40–80 km/h`, `roadEnergyClosureError < 0.005` och växelmedveten `evaluateGearAwareGrade` (`±0,44 km/h` mot 20 Hz `vehicleSim.ts`).
  3. **AAA Instanserad 3D & Offline Crank-Angle AudioWorklet**: Kollisionsfri $9 \times 6$-montering (plus Boxer-4) @ `turboSizeFactor = 1.55`, `InstancedMesh` → **V12 4V Twin-Turbo = `88` draw calls** (`−75 %`), live EGT-glöd, Z-klippning (`15–100 %`), Tap-to-Inspect HUD (9 delsystem), 380 ms kameralerp; 100 % offline inline-Blob `AudioWorkletProcessor` (`engine-crank-synth`) med `PeriodicWave`-fallback, 3-bands formant-EQ, `Exterior/Cab`, startvevning, BOV-flutter, AMT-växling & live FFT/Oscilloskop.
  4. **Power-User UX, Bundle-split & Atomisk IndexedDB**: `React.lazy`-delning av 9 vyer + `react-vendor` (`218 kB`) + `three-vendor` (`581 kB`) + dynamic `simClient` (single-flight slots & `SimAbortError`) sänkte entry-chunken `index-*.js` från **`666 kB` → `261 kB`** (`−60,8 %`, `35` unika SW precache-poster, `0` dubletter). Komprimerad singleton IndexedDB v2 (`−56,7 %` på 30 s dynokörning, 1-transaktions atomisk backup-import), global `ErrorBoundary`, `Alt+1..9,0` / `Ctrl+S` / `?` kortkommandon, Designer Undo/Redo & Live Δ, ECU multi-cell `Δ vs Stock` & B10 Δ, Comparison Fas 2–4-benchmarks, 100 % rekursiv SV/EN-paritet och WCAG `:focus-visible`.
  5. **Betydelse för Fas 5**: Karriär- och ekonomimodulerna (1980–2050) kan bygga kundkontrakt, frakteffektivitet (`g CO₂/(t·km)`), backtagningskrav (`evaluateGearAwareGrade`), B10-/LCF-garantiekonomi och R&D-beslut direkt på kalibrerade, fuskfria fysikmått utan "free-lunch sliders".
* **Verifieringskedja**: `npm run typecheck` (`app` + `node`), `npm run test:unit` (**20 Vitest-sviter / 143 tester**), `npm run build` (route-split + Workbox offline-PWA med `35` unika poster) och `npm run test:e2e` (Playwright `ipad-pro-13-landscape` + `desktop-windows` + v0.5.0-flöden + äkta offline-laddning av lazy-vyer).

---

## 2. Viktiga tekniska beslut (Se `docs/adr/001`–`008`)

1. **Total UI-frikoppling i `src/sim/` (`ADR-002`)**: Samtliga fysik-, fordons-, hållbarhets-, 3D-projektions-, ljud- och Wiebe+-moduler har noll beroende till React, DOM, Three.js eller Web Audio och enhetstestas deterministiskt i Node.
2. **Noll dubbelräkning, noll "free-lunch" & strikt 1:a huvudsatsen (`ADR-003`, `ADR-007`, `ADR-008`)**: Varje konstruktionsparameter bär sin fysikaliska motkostnad (`Δp_ic`, railpump, viskofläkt, balansaxel, sidotryck, LCF), motorns och fordonets förluster hålls strikt åtskilda och hållbarheten förblir ren nedströms observatör.
3. **Route-Split, Dynamic `simClient` Single-Flight & Instanserad 3D / Inline AudioWorklet (`ADR-006`, `ADR-008`)**: 9 `React.lazy`-vyer, 0 statiska solver-importer i `simClient.ts`, single-flight slot-koalescering (`SimAbortError`), `InstancedMesh` (`<= 88` draw calls på V12) och 100 % offline inline-Blob `AudioWorkletProcessor`.
4. **Komprimerad & Atomisk IndexedDB v2 (`ADR-007`, `ADR-008`)**: Singleton-anslutning, toppbevarande `compactDynoRun`, atomisk multi-store `importFullBackup` (`schemaVersion: 1 | 2`), frikopplad `engineWear` och global `ErrorBoundary`.

---

## 3. Kända luckor & fysisk enhetsverifiering

* **Fysisk Apple-hårdvara**: Headless Chromium på Linux verifierar layout, WebGL 2, touch-ytor, keyboard-a11y och Workbox offline-cache, men fysisk provning återstår på **iPad Pro 13" (M5) Safari** (lyssning på inline-Blob `AudioWorkletProcessor` / Safari `'interrupted'`-återhämtning, 120 Hz ProMotion touch-orbit, Z-klippning, Tap-to-Inspect & Apple Pencil chart-scrubbing samt standalone PWA-uppgradering av IndexedDB).
* **Medvetna fysikavgränsningar**: Level 3+ är 0D enkelzons Wiebe + Woschni (inte 1D gasdynamik/CFD), hållbarheten är deterministisk Palmgren-Miner / Arrhenius / Coffin-Manson B10 (inte 3D FEA eller stokastisk Weibull), kompressorkartor är syntetiska (`isSyntheticMap: true`) och fordonssimulatorn är 1D longitudinell (ingen kurv-/sidodynamik).

---

## 4. Konkreta nästa steg (Fas 5 — Karriärspel & Ekonomi 1980–2050)

1. **Karriär- och Ekonomikärna (`src/sim/career/` & `src/sim/economy/`, strikt UI-oberoende SI/EUR)**:
   * Aktivera och utöka `CompanyStateContract` i `src/sim/boundaries/futureSystems.ts`: tidslinje **1980–2050** (kvartals-/årssteg), startkapital, R&D-budget, teknologi- och materialupplåsning (mekanisk radpump → common rail → VGT / turbo-compound → HPDI LNG → $\text{H}_2$-ICE DI) samt fiktiva stegvisa utsläpps- och $\text{CO}_2$-kravgenerationer.
   * **Kundkontrakt kopplade till verklig fysik**: Utvärdera levererade motorer direkt mot **Dyno Lab** (effekt/BSFC/EGT/turbolag), **Fordonstest** (`g CO₂/(t·km)`, `L/100 km`, `evaluateGearAwareGrade`, Alppass VEB+) och **Hållbarhetslabbet** (B10-/LCF-krav $\ge 15\,000\text{ h}$ → lägre garantikostnader och högre tillförlitlighetsrykte; underdimensionerade motorer utlöser garantikrav och återkallelser).
2. **Produktion, Fabriksutbyggnad & Konkurrenter**:
   * Produktionskostnad per enhet kopplad direkt till `geometry.estimatedCostEur`, volymrabatter, produktionslinjekapacitet och AI-konkurrenter i Europa/Norden/Nordamerika.
3. **Lagring & UI (`CareerView.tsx` som `React.lazy`, IndexedDB v3)**:
   * Ny `STORE_CAREER_SAVES` med `schemaVersion: 1 | 2 | 3` atomisk multi-store backup/restore, touch-optimerad karriäröversikt, teknologiträd och kvartalsrapporter utan att bryta befintliga 10 sandlådevyer eller öka entry-chunken.
