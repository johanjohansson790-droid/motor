# TESTING.md — Teststrategi och Verifieringsresultat (Fas 1 + Fas 2)

## Automatiserade testkommandon

```bash
npm run typecheck   # Strikt TypeScript (strict + noUncheckedIndexedAccess)
npm run test:unit   # Vitest enhets-, fysik-, stabilitets- och lagringstester
npm run build       # Produktionsbygge inkl. Service Worker & PWA-manifest
npm run test:e2e    # Playwright E2E-, touch-, visuell och offline-PWA-testning
npm test            # Kör hela kedjan ovan i följd
```

---

## 1. Enhets- och Fysiktester (Vitest — 10 sviter, 38 tester)

| Testfil | Vad som verifieras |
| :--- | :--- |
| `tests/unit/geometry.test.ts` | Exakt slagvolym mot officiella mått (Volvo D11/D13/D16, Scania DC16), TDC/BDC-villkor, kompressionsförhållande, kolvhastighet och analytisk toppacceleration |
| `tests/unit/thermodynamics.test.ts` | $P_b = T\omega$, $\text{BMEP} = \text{IMEP}_n - \text{FMEP} + \text{MEP}_{\text{tc}}$ (ingen dubbelräkning), 1:a huvudsatsens energibalans ($< 10^{-6}$), Diesel vs. HPDI LNG $\text{CO}_2$/BSFC, motorbroms utan NaN, turbo-compound energikonservering |
| `tests/unit/stability.test.ts` | Fuzz- och gränsfall (`NaN`, `Infinity`, negativa tryck/temperaturer, 0 rpm, extrema mått) samt alla 9 motorkonfigurationer (`I3`–`V12`, `BOXER`) |
| `tests/unit/dyno.test.ts` | Bit-identisk determinism, FPS-/samplingsintervall-oberoende, dynamometertestlägen samt CSV (30 kolumner) och JSON (`schemaVersion: 2`) export utan `NaN` |
| `tests/unit/referenceEngines.test.ts` | Samtliga 7 referensmotorer verifierade inom ±8 % (faktiskt utfall ≤ ±4,1 %) med aktiva Level 2 kompressorkartor och 0 surge/choke |
| `tests/unit/challenges.test.ts` | 74-tons backtagningsfysik samt lösbarhet och poängsättning för samtliga 8 utmaningar (inkl. Fas 2 Transient Respons & E85/CNG) |
| `tests/unit/storage.test.ts` | IndexedDB CRUD (via `fake-indexeddb`), full JSON backup/restore round-trip samt korruptionsskydd |
| `tests/unit/turboMap.test.ts` *(Fas 2)* | Syntetiska kompressorkartor för alla 6 laddtyper, surge/choke-detektion, dynamiskt turbolag (stor singel vs. VGT), $-15^\circ\text{C}$ kallstart & oljeviskositet, motorbroms och 2D BSFC-konturkarta |
| `tests/unit/ecuMaps.test.ts` *(Fas 2)* | `8 × 6` 2D ECU-generering, bilinjär interpolering, utjämning/skalning, fysiska konsekvenser av överbränsling/förtändning och energikonserverande momentbegränsning |
| `tests/unit/multiFuel.test.ts` *(Fas 2)* | 1:a huvudsatsen ($< 10^{-6}$) över alla 5 bränslen, E85 förångningskylning & knackmarginal vs. Bensin, CNG gasundanträngning & 125 RON vid CR 13:1, samt SI-spjällvakuum-PMEP |

---

## 2. Integrations-, Touch-, Visuella och Offline-tester (Playwright)

Körs mot det verkliga produktionsbygget (`vite preview` på `127.0.0.1:4173`) i två projekt:
1. **`ipad-pro-13-landscape`**: `1366 × 1024`, `hasTouch: true`, `deviceScaleFactor: 2`
2. **`desktop-windows`**: `1440 × 900`, `hasTouch: false`, `deviceScaleFactor: 1`

Verifierade scenarier i `tests/e2e/engine-works.spec.ts`:
* Giltigt PWA-manifest (`display: "standalone"`, PNG + SVG-ikoner), noll horisontellt överspill och tryckytor `≥ 44 px` (inkl. ECU 2D-tabellceller).
* Motorkonstruktör: `I6 → V8`, touch-stegknapp, alla 5 bränslen, alla 6 turbotopologier + turbostorlek, Syntetisk Kompressorkarta (med proviniensbricka) och 2D BSFC-konturkarta i Web Worker.
* **ECU Tuning**: aktivera anpassad ECU, redigera cell i 2D-tabell, växla till interaktiv 3D-yta (`<canvas>`), spara och verifiera full återställning efter `page.reload()`.
* **Dyno Lab**: alla 10 testlägen, `transient_tip_in` (verifierar uppmätt turbolag `t10→90`), `cold_start` (-15 °C), 8-noders termikmatris, noll `NaN` samt `.csv`-nedladdning.
* Motorbibliotek (7 referensmotorer), Motorjämförelse, Utmaningar (8 spelbara utmaningar), språkbyte `SV ↔ EN` och modelltransparens.
* **Äkta Offline-PWA-test**: Aktiv Workbox Service Worker → `context.setOffline(true)` → full omladdning och aktiv fysiksimulering helt utan nätverk.

---

## 3. Återstående fysisk enhetsverifiering

Eftersom denna utvecklingsmiljö kör headless Chromium på Linux kvarstår manuell verifiering på fysisk Apple-hårdvara:
* Installation via Safari *"Dela → Lägg till på hemskärmen"* på fysisk **iPad Pro 13" (M5)**.
* Faktisk ProMotion 120 Hz-känsla, Apple Pencil-precision och iPadOS Safe-Area-marginaler i standalone-läge.
