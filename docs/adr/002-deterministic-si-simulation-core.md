# ADR-002: Deterministisk, UI-oberoende Simuleringskärna i SI-enheter

* **Status**: Godkänd
* **Datum**: 2026-12-07

## Kontext
En fysikbaserad motorsimulator kräver reproducerbara testresultat, noll koppling mellan grafikens bildfrekvens (60/120 Hz) och fysikutfall, samt skydd mot enhetsfel (bar/MPa/Pa, °C/K, hk/kW).

## Beslut
* All simuleringskod under `src/sim/` är helt fri från React, DOM och `window`.
* Alla interna storheter i `src/sim/` lagras och beräknas uteslutande i SI-enheter (`m`, `m³`, `kg`, `s`, `Pa`, `K`, `J`, `W`, `N·m`, `rad/s`, `kg/J`).
* Presentationskonvertering samlas i en enda modul (`src/utils/units.ts`).
* Dynamometern integrerar rotations- och termisk dynamik med fast tidssteg `dtS = 0.01 s` (100 Hz), helt skilt från UI-sampling och animationer.
* `sanitizeEngineConfig()` klampningsskyddar varje indataförekomst så att `NaN`, `Infinity`, $T < 0\text{ K}$ eller $p < 0\text{ Pa}$ är matematiskt omöjliga.

## Konsekvenser
* Identisk kod körs i Vitest (Node), Web Worker och webbläsarens huvudtråd.
* Enhetstester kan verifiera bit-identisk determinism och FPS-oberoende automatiskt.
