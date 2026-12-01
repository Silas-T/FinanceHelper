# FinanceHelper

Projekt für *Web Application Programming* von Alexander Rogalski und Silas Tausch.

FinanceHelper ist eine Web-App, die einen Überblick über die privaten Finanzen gibt:

- **Bankkonten** anlegen und Kontostände verfolgen
- **Einnahmen und Ausgaben** erfassen – einmalig oder wiederkehrend (Gehalt, Miete, Versicherungen …)
- **Ausgabenanalyse** nach Kategorien mit zeitlichem Verlauf und Vergleich mit dem Durchschnitt
  der eigenen Einkommensklasse und aller Haushalte
- **Vermögenswerte** (Immobilien, Aktien, Edelmetalle …) mit manuell aktualisierbaren Werten
- **Kredite** mit Tilgungsplan und Restschuld
- **Vermögensentwicklung** über wählbare Zeiträume und **Forecast** für die nächsten Jahre
- Vorgefertigte Kategorien und Gruppen sowie eigene, selbst angelegte

> Status: Meilenstein 1 (Projektfundament) ist umgesetzt. Den vollständigen Plan findest du in
> [`docs/PROJEKTPLAN.md`](docs/PROJEKTPLAN.md).

## Tech-Stack

| Bereich   | Technologie |
|-----------|-------------|
| Frontend  | HTML, CSS, Vanilla JavaScript, Chart.js (CDN) |
| Backend   | Node.js + Express |
| Datenbank | SQLite über `@libsql/client` (lokal als Datei, online über Turso) |
| Hosting   | Render (Web Service) + Turso (Datenbank) |

## Lokal starten

Voraussetzung: [Node.js](https://nodejs.org/) ab Version 20.

```bash
npm install
```

```bash
cp .env.example .env
```

```bash
npm run dev
```

Danach im Browser <http://localhost:3000> öffnen. Die Datenbank wird beim ersten Start automatisch
unter `data/finance.db` angelegt und mit Standard-Kategorien befüllt. Die Daten bleiben nach einem
Neustart erhalten.

Weitere Befehle:

- `npm start` – Server ohne automatischen Neustart starten (Produktion)
- `npm test` – Tests der Rechenlogik ausführen

## Projektstruktur

```
server.js        Einstiegspunkt (Express-App)
db/              Datenbankverbindung, Schema (schema.sql), Initialisierung, Standarddaten
routes/          API-Endpunkte je Ressource (/api/...)
middleware/      Login-Prüfung und Validierungs-Helfer
services/        Rechenlogik (wiederkehrende Buchungen, Kredite, Forecast)
public/          Frontend: HTML-Seiten, css/, js/ (gemeinsame Helfer + ein Skript pro Seite)
tests/           Tests mit dem eingebauten Node-Testrunner
docs/            Projektplan
```

## Deployment (Render + Turso)

Render (Free) löscht lokale Dateien bei jedem Neustart. Deshalb liegt die Datenbank online bei
[Turso](https://turso.tech) (gehostetes SQLite), damit die Daten dauerhaft erhalten bleiben.

1. Bei Turso eine Datenbank anlegen und die URL (`libsql://…`) sowie einen Auth-Token erzeugen.
2. Bei Render einen **Web Service** aus diesem GitHub-Repository erstellen:
   - Build Command: `npm install`
   - Start Command: `npm start`
3. Unter *Environment* folgende Variablen setzen:
   `DATABASE_URL`, `DATABASE_AUTH_TOKEN`, `JWT_SECRET`, `NODE_ENV=production`.

Hinweis: Ein Render-Free-Dienst schläft nach Inaktivität ein; der erste Aufruf kann dann 30–60 s dauern.
