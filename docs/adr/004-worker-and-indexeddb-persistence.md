# ADR-004: Web Worker-isolering och IndexedDB-persistens

* **Status**: Godkänd
* **Datum**: 2026-12-07

## Kontext
Längre dynamometertester (t.ex. 30 s vid 100 Hz = 3 000 tidssteg, samt kommande Level 2/3-simuleringar) får inte blockera huvudtrådens 60–120 Hz touch-rendering på iPad Pro. Dessutom krävs robust lokal lagring som överlever offline-läge och stora dynamometer-tidsserier.

## Beslut
* **Web Worker (`src/sim/worker/simWorker.ts` + `simClient.ts`)**: Tidsstegsbaserade dynamometertester körs asynkront i en separat ES-module Web Worker bundlad av Vite, med automatisk synkron fallback i miljöer utan Worker (t.ex. Node/Vitest).
* **IndexedDB (`src/storage/database.ts`, `engine-works-db` v1)**: 4 object stores (`engines`, `dynoRuns`, `challengeResults`, `settings`) ger hög lagringskapacitet utan `localStorage`:s 5 MB-tak eller synkrona huvudtrådsblockering.
* **Full backup**: Versionsmärkt JSON-export/import (`schemaVersion: 1`) låter spelaren flytta sparfiler mellan t.ex. iPad Pro och Windows 11.

## Konsekvenser
* UI förblir mjukt och responsivt även under tunga dyno-körningar.
* Enkelt att utöka med schemamigrering (`v2+`) när karriärläge och ECU-kartor tillkommer i Fas 2–5.
