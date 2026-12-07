# Engine Works — Heavy Duty Edition (Fas 1 MVP)

**Engine Works** är en deterministisk, fysikbaserad motorsimulator och ingenjörsspel byggd som en installerbar **Progressive Web App (PWA)** med 100 % offlinestöd — primärt optimerad för **Apple iPad Pro 13" (M5, OLED, landskapsläge, touch & Apple Pencil)** samt sekundärt för **Windows 11 desktop**.

## Vad som ingår i Fas 1 (Spelbar MVP)

* **Motorkonstruktör (Engine Designer)**: Konstruera förbränningsmotorer från grunden med fritt valbar borrning, slaglängd, vevstakslängd, kompressionsförhållande, motorblock-/topplocks-/kolvmaterial, 2/4 ventiler per cylinder, kamaxelprofil, bränslesystem (**Diesel EN 590** och **HPDI LNG Dual-Fuel**), common-rail-insprutningstryck, SOI-tidpunkt, rökgräns ($\lambda$), laddning (sugmotor, singelturbo, VGT, turbo-compound), laddluftkylning, avgasmotstånd, kyl- och smörjsystem samt ECU-varvtalsregulator.
* **Motorkonfigurationer**: Prioriterad och kalibrerad för europeiska tunga lastbilsmotorer (**Rak sexa / I6** och **V8**), med arkitektur- och simuleringsstöd för samtliga 9 konfigurationer (`I3`, `I4`, `I5`, `I6`, `V6`, `V8`, `V10`, `V12`, `BOXER`).
* **Fysik- och termodynamikkärna (Level 1, SI-enheter)**:
  * Exakt slagvolym och vevslängskinematik ($s(\theta), v_p(\theta), a_p(\theta), \bar{S}_p$).
  * Limited-Pressure (Seiliger / Dual) cykelmodell med reell polytropexponent och Woschni-skalad väggvärmeförlust.
  * Separat pumpförlust ($\text{PMEP}$) och modifierad Chen-Flynn-friktion ($\text{FMEP}$) utan dubbelräkning.
  * Strikt härledd $\text{BMEP}$, vridmoment ($T$), effekt ($P_b = T\omega$), $\text{BSFC}$ och verifierad **1:a huvudsatsens energibalans** ($\text{fel} < 10^{-6}$).
* **Skalenlig 2D CAD-kinematik**: Live-ritning i HiDPI Canvas som skalar borrning, slaglängd, vevstake och förbränningsrum exakt efter dina mått och animerar tändföljden.
* **7 Heavy Duty-referensmotorer**: Generiska referensmotorer inspirerade av europeiska tunga motorfamiljer (Volvo & Scania) med full källtransparens (`Verifierad`, `Kalibrerad`, `Generiskt koncept`).
* **Dynamometer & Motorlaboratorium (Dyno Lab)**: Deterministisk fast-tidsstegssimulering ($\Delta t = 10\text{ ms}$) på dedikerad Web Worker med 5 testlägen (WOT-svep, stationärt varvtal, stegvis belastning, konstant vridmoment, konstant effekt), 16 liveinstrument, tidslinjescrubber samt **CSV- och JSON-export**.
* **Motorjämförelse**: Överlagrade kurvor (vridmoment, effekt, BSFC) och nyckeltalstabell för 2–4 motorer.
* **6 Konstruktionsutmaningar**: Flerkriterie-poängsatta tekniska uppdrag (Brons/Silver/Guld) inklusive 74-tons nordisk backtagning och 13L HPDI LNG $\text{CO}_2$-optimering.
* **Offline-PWA & Sparfiler**: Fullständig Workbox Service Worker-precaching, IndexedDB-lagring, JSON backup/restore samt språkstöd för **svenska och engelska**.

## Snabbstart (Utveckling & Bygge)

```bash
npm install
npm run dev          # Lokal utvecklingsserver
npm run typecheck    # Strikt TypeScript-kontroll
npm run test:unit    # Vitest fysik-, energi-, stabilitets- och lagringstester
npm run build        # Produktionsbygge inkl. Service Worker & PWA-manifest
npm run test:e2e     # Playwright E2E-, touch- och offline-PWA-tester
```

## Dokumentation

* [ARCHITECTURE.md](./ARCHITECTURE.md) — Systemarkitektur, 15-modulers gränser och dataflöden
* [PHYSICS.md](./PHYSICS.md) — Fysik- och termodynamikekvationer, enheter, antaganden och begränsningar
* [SOURCES.md](./SOURCES.md) — Verifierade tekniska källor och dataproviniens för referensmotorerna
* [VALIDATION.md](./VALIDATION.md) — Kalibreringsutfall, energibalansverifiering och gränsfallstester
* [TESTING.md](./TESTING.md) — Automatiserad teststrategi och resultat (Vitest + Playwright + Offline)
* [ROADMAP.md](./ROADMAP.md) — Utvecklingsplan Fas 1–5
* [CHANGELOG.md](./CHANGELOG.md) — Versionshistorik
* [AGENTS.md](./AGENTS.md) — Riktlinjer för utvecklare och AI-agenter
* [HANDOFF.md](./HANDOFF.md) — Komplett överlämningsdokument för fortsatt utveckling (Fas 2+)
* [docs/adr/](./docs/adr/) — Architecture Decision Records (ADR 001–004)
