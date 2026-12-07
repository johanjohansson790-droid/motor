# TESTING.md — Teststrategi och Verifieringsresultat

## Automatiserade testkommandon

```bash
npm run typecheck   # Strikt TypeScript (strict + noUncheckedIndexedAccess)
npm run test:unit   # Vitest enhets-, fysik-, stabilitets- och lagringstester
npm run build       # Produktionsbygge inkl. Service Worker & PWA-manifest
npm run test:e2e    # Playwright E2E-, touch-, visuell och offline-PWA-testning
npm test            # Kör hela kedjan ovan i följd
```

---

## 1. Enhets- och Fysiktester (Vitest — 7 sviter, 25 tester)

| Testfil | Vad som verifieras |
| :--- | :--- |
| `tests/unit/geometry.test.ts` | Exakt slagvolym mot officiella mått (Volvo D11/D13/D16, Scania DC16), TDC/BDC-villkor, kompressionsförhållande, kolvhastighet och analytisk toppacceleration |
| `tests/unit/thermodynamics.test.ts` | $P_b = T\omega$, $\text{BMEP} = \text{IMEP}_n - \text{FMEP} + \text{MEP}_{\text{tc}}$ (ingen dubbelräkning), 1:a huvudsatsens energibalans ($< 10^{-6}$), Diesel vs. HPDI LNG $\text{CO}_2$/BSFC, motorbroms utan NaN, turbo-compound energikonservering |
| `tests/unit/stability.test.ts` | Fuzz- och gränsfall (`NaN`, `Infinity`, negativa tryck/temperaturer, 0 rpm, extrema mått) samt alla 9 motorkonfigurationer (`I3`–`V12`, `BOXER`) |
| `tests/unit/dyno.test.ts` | Bit-identisk determinism, FPS-/samplingsintervall-oberoende, alla 5 dynamometertestlägen samt CSV/JSON-export utan `NaN` |
| `tests/unit/referenceEngines.test.ts` | Samtliga 7 referensmotorer verifierade inom ±8 % (faktiskt utfall ≤ ±3,8 %) av mål för slagvolym, effekt och vridmoment samt giltig BSFC och säkerhetsmarginal |
| `tests/unit/challenges.test.ts` | 74-tons backtagningsfysik (rull-, luft-, lutningsmotstånd vid 4,5 % stigning) samt lösbarhet och poängsättning för samtliga 6 utmaningar |
| `tests/unit/storage.test.ts` | IndexedDB CRUD (via `fake-indexeddb`), full JSON backup/restore round-trip samt korruptionsskydd |

---

## 2. Integrations-, Touch-, Visuella och Offline-tester (Playwright)

Körs mot det verkliga produktionsbygget (`vite preview` på `127.0.0.1:4173`) i två projekt:
1. **`ipad-pro-13-landscape`**: `1366 × 1024`, `hasTouch: true`, `deviceScaleFactor: 2`
2. **`desktop-windows`**: `1440 × 900`, `hasTouch: false`, `deviceScaleFactor: 1`

Verifierade scenarier i `tests/e2e/engine-works.spec.ts`:
* Giltigt PWA-manifest (`display: "standalone"`, PNG + SVG-ikoner).
* Noll horisontellt överspill (`scrollWidth <= clientWidth`) och tryckytor `≥ 44 px`.
* Motorkonstruktion (namnbyte, `I6 → V8`, touch-stegknapp för borrning, verifierad slagvolym- och effektuppdatering).
* Sparning till IndexedDB och verifiering av återställning efter full `page.reload()`.
* Motorbibliotek med alla 7 referensmotorer.
* Dyno Lab med `step_load`-körning, icke-`NaN` liveinstrument, spara testkörning och verifierad `.csv`-nedladdning.
* Motorjämförelse mellan minst 2 motorer.
* Utmaningar (6 spelbara utmaningar, godkänd utvärdering av `NordicPower HD-13 I6` med medalj).
* Språkbyte `SV ↔ EN` och synlig visning av modellens begränsningar.
* **Äkta Offline-PWA-test**: Väntar på aktiv Workbox Service Worker, slår på `context.setOffline(true)`, laddar om sidan helt offline och kör aktiv fysiksimulering i Motorkonstruktören utan nätverk.

---

## 3. Återstående fysisk enhetsverifiering

Eftersom denna utvecklingsmiljö kör headless Chromium på Linux har följande **inte** testats på fysisk Apple-hårdvara och kvarstår för manuell verifiering:
* Installation via Safari *"Dela → Lägg till på hemskärmen"* på fysisk **iPad Pro 13" (M5)**.
* Faktisk ProMotion 120 Hz-känsla, Apple Pencil-precision och iPadOS Safe-Area-marginaler i standalone-läge.
