# CHANGELOG.md

Alla väsentliga ändringar i **Engine Works** dokumenteras här.

## [0.1.0] — 2026-12-07 (Fas 1 — Fundament och Spelbar MVP)

### Tillagt
* **Simuleringskärna (`src/sim/`)**: UI-oberoende, deterministisk Level 1 fysikmotor i SI-enheter med exakt vevslängskinematik, Seiliger/Dual-cykel, separat PMEP, Chen-Flynn FMEP, härledd BMEP, strikt 1:a huvudsatsens energibalans, Diesel EN 590 + HPDI LNG Dual-Fuel, turbo-compound-återvinning, och lumped thermal capacitance-modell.
* **Heavy Duty Edition**: 7 kalibrerade referensmotorer (9L, 11L, 13L, 16L I6, 16L V8, 17L V8 koncept, 13L LNG Dual-Fuel) med fullständig källproviniens.
* **Motorkonstruktör & 2D CAD**: Touchoptimerad konstruktör för alla 9 motorkonfigurationer, skalenlig HiDPI Canvas 2D-tvärsnittsanimation och 5 interaktiva grafer med touch-crosshair.
* **Dyno Lab (Web Worker)**: Deterministisk tidsstegsintegrering (`dt = 10 ms`) med 5 testlägen, 16 liveinstrument, interaktiv tidslinje samt CSV- och JSON-export.
* **Motorjämförelse & Utmaningar**: Jämförelsevy för 2–4 motorer och 6 flerkriterie-utmaningar (inklusive 74-tons backtagningsprov och LNG $\text{CO}_2$-optimering).
* **Lagring, Lokalisering & PWA**: IndexedDB-persistens med JSON backup/restore, komplett svensk och engelsk lokalisering (`SV`/`EN`), samt installerbar Workbox offline-PWA med genererade PNG/SVG-ikoner.
* **Tester & Dokumentation**: 25 Vitest fysik-/stabilitets-/lagringstester, Playwright E2E + offline-PWA-svit för iPad Pro 13" landskap och desktop, samt full dokumentationssvit inkl. ADRs.
