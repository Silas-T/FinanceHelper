# FinanceHelper – Projektplan

## Context
Das Repo `silas-t/financehelper` ist leer (nur README). Für das Kursprojekt bauen wir eine Web-App, die einen Überblick über die privaten Finanzen gibt: Konten, Einnahmen/Ausgaben (einmalig und periodisch), Ausgabenanalyse mit Vergleichswerten, Vermögenswerte, Kredite und eine Vermögensentwicklung mit Forecast.
Pflichtanforderungen: Kurs-Stack (HTML/CSS/JS + Framework), Daten bleiben dauerhaft gespeichert, ≥ 4 Seiten mit Navigation, validierte Formulare, responsives Layout, Git-Commits von allen Teammitgliedern, README.

**Getroffene Entscheidungen:** Node.js + Express · Vanilla HTML/CSS/JS (kein Build-Schritt) · SQLite über **libSQL/Turso** (lokal Datei, online Turso-Cloud) · Hosting auf Render (Free) · Team aus 2 Personen · Code wird durchgehend kommentiert.

---

## 1. Architektur (Überblick)

```
Browser (HTML/CSS/JS, Chart.js)
   │  fetch() → JSON-REST-API (/api/...)
   ▼
Express-Server (Node.js) ── Auth-Middleware (JWT im httpOnly-Cookie)
   │  @libsql/client
   ▼
SQLite-Datenbank
   lokal:  file:./data/finance.db
   Render: libsql://<db>.turso.io  (Turso, dauerhaft gespeichert)
```

- **Ein** Datenbank-Client (`@libsql/client`) für beide Fälle – nur die Umgebungsvariable `DATABASE_URL` ändert sich. Damit bleiben Daten lokal und auf Render nach Neustart/Deploy erhalten.
- Der Server liefert die statischen Seiten aus `public/` aus und stellt die API bereit. Alle Berechnungen (Saldo, Wiederholungen, Forecast) passieren im Backend in `services/`, das Frontend zeigt nur an.

### Abhängigkeiten (package.json)
`express`, `@libsql/client`, `bcrypt` (Passwort-Hash), `jsonwebtoken`, `cookie-parser`, `dotenv`, `helmet` (Security-Header), `express-rate-limit` (Login-Schutz). Dev: `nodemon`.
Frontend: `Chart.js` per CDN (cdn.jsdelivr.net, feste Version).

---

## 2. Datei- und Ordnerstruktur (~45 Dateien)

```
FinanceHelper/
├── package.json, .env.example, .gitignore, README.md
├── server.js                      # Einstiegspunkt: Express-App, Middleware, Routen, Start
├── db/
│   ├── connection.js              # libSQL-Client aus DATABASE_URL / DATABASE_AUTH_TOKEN
│   ├── schema.sql                 # alle CREATE TABLE-Anweisungen
│   ├── init.js                    # führt schema.sql aus + Seed beim Start (idempotent)
│   └── seed.js                    # Standard-Kategorien, Asset-Gruppen, Vergleichswerte
├── middleware/
│   ├── auth.js                    # prüft JWT-Cookie, setzt req.userId, sonst 401
│   └── validate.js                # wiederverwendbare Validierungs-Helfer (Pflichtfeld, Zahl, Datum…)
├── routes/                        # je Ressource eine Datei (REST-Endpunkte)
│   ├── auth.js                    # register, login, logout, me
│   ├── accounts.js
│   ├── categories.js              # Einnahme-/Ausgabe-Kategorien (Standard + eigene)
│   ├── transactions.js            # einmalig + periodisch
│   ├── assets.js                  # Vermögenswerte + Wert-Updates
│   ├── assetGroups.js
│   ├── loans.js
│   ├── analysis.js                # Ausgabenanalyse + Vergleichswerte
│   └── wealth.js                  # Vermögensverlauf + Forecast + Dashboard-Kennzahlen
├── services/                      # reine Rechenlogik, gut testbar
│   ├── recurrence.js              # expandiert periodische Buchungen in konkrete Termine
│   ├── balances.js                # Kontostände zu einem Stichtag
│   ├── loanCalc.js                # Tilgungsplan / Restschuld zu Datum
│   ├── wealthCalc.js              # Nettovermögen pro Monat (Historie)
│   └── forecast.js                # Prognose für N Jahre, 3 Szenarien
├── public/                        # alles, was der Browser lädt
│   ├── index.html                 # Landingpage (öffentlich)
│   ├── login.html, register.html
│   ├── dashboard.html             # Übersicht
│   ├── accounts.html              # Bankkonten
│   ├── transactions.html          # Einnahmen & Ausgaben
│   ├── analysis.html              # Ausgabenanalyse
│   ├── assets.html                # Vermögenswerte
│   ├── loans.html                 # Kredite
│   ├── wealth.html                # Vermögensentwicklung & Forecast
│   ├── settings.html              # Kategorien/Gruppen verwalten, Profil (Einkommensklasse)
│   ├── css/
│   │   ├── base.css               # Variablen (Farben, Abstände), Reset, Typografie
│   │   ├── layout.css             # Navigation, Grid, Cards, responsive Breakpoints
│   │   └── components.css         # Buttons, Formulare, Fehlermeldungen, Tabellen, Modals
│   └── js/
│       ├── api.js                 # fetch-Wrapper: JSON, Fehlerbehandlung, 401 → Login
│       ├── nav.js                 # baut Navigation ein, markiert aktive Seite, Logout, Burger-Menü
│       ├── formValidation.js      # Client-Validierung + Anzeige von Fehlertexten am Feld
│       ├── format.js              # Euro-/Datumsformatierung (de-DE)
│       ├── charts.js              # gemeinsame Chart.js-Konfiguration (Farben, Tooltips)
│       └── pages/                 # je Seite ein Skript
│           ├── login.js, register.js, dashboard.js, accounts.js, transactions.js,
│           ├── analysis.js, assets.js, loans.js, wealth.js, settings.js
└── tests/                         # node:test – Rechenlogik
    ├── recurrence.test.js, loanCalc.test.js, forecast.test.js
```

**Prinzip:** Validierung doppelt – im Browser (schnelles Feedback) **und** im Server (Sicherheit). Server antwortet bei Fehlern mit `400 { errors: { feld: "Meldung" } }`, das Frontend zeigt die Meldung direkt unter dem Feld.

---

## 3. Datenbank (SQLite-Schema)

Beträge werden als **Integer in Cent** gespeichert (keine Rundungsfehler). Datumswerte als `TEXT` ISO `YYYY-MM-DD`. Jede Tabelle mit Nutzerdaten hat `user_id` → jede Abfrage filtert danach.

| Tabelle | Wichtige Spalten |
|---|---|
| `users` | id, email (unique), password_hash, display_name, income_bracket (für Vergleich), household_size, created_at |
| `accounts` | id, user_id, name, type (Giro/Spar/Tagesgeld/Depot-Verrechnung/Bar), bank_name, iban_last4 (optional), opening_balance_cents, opening_date, currency='EUR', archived |
| `categories` | id, user_id (NULL = Standard für alle), kind ('income'/'expense'), name, color, icon, comparison_key (Verknüpfung zu Vergleichsdaten) |
| `transactions` | id, user_id, account_id, category_id, kind ('income'/'expense'/'transfer'), amount_cents, description, date (bzw. Startdatum), is_recurring, interval ('weekly'/'monthly'/'quarterly'/'yearly'), interval_count, end_date, target_account_id (bei Umbuchung) |
| `asset_groups` | id, user_id (NULL = Standard), name, color, expected_return_pct (für Forecast) |
| `assets` | id, user_id, group_id, name, purchase_date, purchase_price_cents, notes |
| `asset_valuations` | id, asset_id, date, value_cents  → Verlauf der manuell aktualisierten Werte |
| `loans` | id, user_id, name, lender, principal_cents, interest_rate_pct, start_date, term_months, monthly_payment_cents, loan_type ('annuity'/'fixed_principal'), linked_asset_id (z. B. Immobilie), payment_account_id |
| `loan_extra_payments` | id, loan_id, date, amount_cents (Sondertilgungen) |
| `benchmark_spending` | id, comparison_key, income_bracket ('all' oder Klasse), monthly_avg_cents, source, year |

**Standard-Seed:**
- Ausgaben: Wohnen/Miete, Nebenkosten & Energie, Lebensmittel, Restaurant/Café, Mobilität, Versicherungen, Kommunikation/Internet, Freizeit & Kultur, Gesundheit, Kleidung, Bildung, Abos, Urlaub, Sonstiges.
- Einnahmen: Gehalt, Nebenjob, Kapitalerträge, Mieteinnahmen, Kindergeld/Sozialleistungen, Geschenke, Sonstiges.
- Asset-Gruppen: Immobilien (2 %), Aktien/ETFs (6 %), Edelmetalle (3 %), Krypto, Anleihen, Bargeld/Tagesgeld, Sonstiges – Renditen als änderbare Standardwerte.

**Wiederkehrende Buchungen:** Es wird nur die *Regel* gespeichert (Start, Intervall, Ende). `services/recurrence.js` erzeugt für einen Zeitraum die konkreten Termine on-the-fly. Vorteil: Änderung der Miete ab Datum X = alte Regel beenden, neue anlegen – Historie bleibt korrekt.

---

## 4. API-Endpunkte (alle unter `/api`, außer Auth geschützt)

- `POST /auth/register`, `POST /auth/login`, `POST /auth/logout`, `GET /auth/me`
- CRUD: `/accounts`, `/categories`, `/transactions`, `/asset-groups`, `/assets`, `/loans` (je GET-Liste, POST, PUT `/:id`, DELETE `/:id`)
- `POST /assets/:id/valuations` – neuen Wert erfassen; `GET /assets/:id/valuations`
- `POST /loans/:id/extra-payments`; `GET /loans/:id/schedule` – Tilgungsplan
- `GET /transactions?from&to&account&category&kind` – inkl. expandierter Wiederholungen
- `GET /analysis/spending?from&to&groupBy=month` – Summen pro Kategorie + Zeitverlauf
- `GET /analysis/benchmark?from&to` – eigene Monatsschnitte vs. Durchschnitt gleiche Einkommensklasse vs. Durchschnitt aller
- `GET /wealth/history?from&to&step=month` – Konten, Assets, Kredite, Netto pro Monat
- `GET /wealth/forecast?years=10&scenario=…` – Prognose
- `GET /wealth/summary` – Kennzahlen fürs Dashboard

Löschschutz: Kategorie/Konto, die noch verwendet wird, kann nicht gelöscht werden (Fehlermeldung) → stattdessen archivieren.

---

## 5. Seiten & Inhalte (10 Seiten, gemeinsame Navigation)

1. **Landingpage** – Erklärung der App, Buttons Login/Registrieren.
2. **Registrieren / Login** – E-Mail-Format, Passwort ≥ 8 Zeichen, Passwort-Wiederholung, eindeutige E-Mail; bei Registrierung Einkommensklasse wählbar (änderbar in Einstellungen).
3. **Dashboard** – Karten: Nettovermögen, Summe Konten, Summe Assets, Restschuld Kredite, Einnahmen/Ausgaben diesen Monat, Sparquote. Mini-Diagramm Vermögensverlauf (12 Monate), nächste anstehende periodische Zahlungen, größte Ausgabenkategorien.
4. **Konten** – Liste mit aktuellem Saldo, anlegen/bearbeiten/archivieren, Umbuchung zwischen Konten.
5. **Einnahmen & Ausgaben** – Formular (Typ, Betrag, Konto, Kategorie, Datum, Beschreibung, Checkbox „wiederkehrend“ → Intervall + Enddatum). Tabelle mit Filter (Zeitraum, Konto, Kategorie, Typ), Tab „Periodische Zahlungen“ (Gehalt, Miete, Versicherung …) mit monatlicher Belastung. Inline „Neue Kategorie anlegen“.
6. **Ausgabenanalyse** – Zeitraumwahl (Monat, Quartal, Jahr, benutzerdefiniert).
   - Donut: Anteil je Kategorie · Gestapeltes Balkendiagramm: Ausgaben je Monat nach Kategorie · Liniendiagramm: Trend + gleitender 3-Monats-Durchschnitt.
   - **Vergleichstabelle/Balken je Kategorie:** Ich (Ø/Monat) · Ø gleiche Einkommensklasse · Ø alle Haushalte · Abweichung in % mit Ampel (grün < 0 %, gelb bis +20 %, rot darüber).
   - Eigener Median je Kategorie über die Monate (robust gegen Ausreißer).
   - Einkommensflüsse: Sankey-ähnliche Darstellung bzw. gestapelter Balken Einnahmequellen → Ausgabenblöcke → Sparen.
7. **Vermögenswerte** – Karten pro Asset mit aktuellem Wert, Gewinn/Verlust ggü. Kaufpreis, „Wert aktualisieren“ (Datum + Wert), Mini-Verlauf. Donut nach Gruppe (wie viel in Immobilien/Aktien/Edelmetalle …).
8. **Kredite** – Formular (Betrag, Zins, Laufzeit, Startdatum, Rate, Typ, optional verknüpftes Asset/Zahlungskonto). Anzeige: Restschuld heute, bezahlte Zinsen, Enddatum, Tilgungsplan-Tabelle, Sondertilgungen. Die Rate kann automatisch als periodische Ausgabe („Kreditrate“) angelegt werden.
9. **Vermögensentwicklung & Forecast** – Zeitraumwahl (6 M, 1 J, 3 J, 5 J, Gesamt, benutzerdefiniert). Gestapeltes Flächendiagramm: Konten + Asset-Gruppen positiv, Kredite negativ, Linie = Nettovermögen. Forecast-Bereich: Jahre (1–30), Szenario pessimistisch/realistisch/optimistisch, anpassbare monatliche Sparrate und Renditen; gestrichelte Prognoselinie + Band.
10. **Einstellungen** – eigene Kategorien & Asset-Gruppen anlegen/bearbeiten (Name, Farbe, erwartete Rendite), Profil (Name, Einkommensklasse, Haushaltsgröße), Passwort ändern, Konto löschen.

**Eigene Zusatzideen (optional, falls Zeit):** Budgets je Kategorie mit Warnung · CSV-Export · Dark Mode · Demo-Account mit Beispieldaten (sehr hilfreich für Präsentation und Bewertung).

---

## 6. Berechnungslogik

- **Kontostand(Datum)** = Anfangssaldo + Einnahmen − Ausgaben ± Umbuchungen bis Datum (inkl. expandierter Wiederholungen).
- **Asset-Wert(Datum)** = letzte Bewertung ≤ Datum (vorher Kaufpreis).
- **Kredit-Restschuld(Datum)** – Annuitätenrechnung: monatlicher Zins = Restschuld × Zins/12, Tilgung = Rate − Zins, Sondertilgungen abziehen.
- **Nettovermögen** = Σ Konten + Σ Assets − Σ Restschulden. Mit Immobilien-Kredit verknüpft: zusätzlich „Eigenkapital in Immobilie“ anzeigen.
- **Forecast (monatlich iteriert):**
  - Sparrate = Ø periodische Einnahmen − Ø periodische Ausgaben (inkl. Kreditraten) + Ø einmalige Ausgaben der letzten 12 Monate (vorausgefüllt, änderbar).
  - Assets wachsen mit `expected_return_pct` ihrer Gruppe; Szenarien ±2 Prozentpunkte.
  - Kredite laufen nach Tilgungsplan ab; nach Kreditende wird die Rate zur Sparrate.
  - Ergebnis: Kurve je Szenario + Tabelle pro Jahr.

**Vergleichsdaten:** Seed-Tabelle `benchmark_spending` auf Basis der Destatis „Laufende Wirtschaftsrechnungen“ (Konsumausgaben privater Haushalte nach Haushaltsnettoeinkommen, aktuellstes verfügbares Jahr). Einkommensklassen z. B. < 1.300 €, 1.300–2.600 €, 2.600–3.600 €, 3.600–5.000 €, > 5.000 € netto/Monat und „alle Haushalte“. Die exakten Werte werden bei der Umsetzung aus der Quelle übernommen und mit Quellenangabe + Jahr in der App und im README dokumentiert. Hinweis in der UI: Durchschnitt pro Haushalt, nicht pro Person.

---

## 7. Sicherheit
Passwörter mit bcrypt (Kostenfaktor 12) · JWT im httpOnly-, SameSite=Lax-Cookie (secure in Produktion) · ausschließlich parametrisierte SQL-Abfragen · jede Abfrage nach `user_id` gefiltert · Rate-Limit auf Login/Registrierung · `helmet` · Secrets nur in `.env` (nie committen), `.env.example` im Repo.

---

## 8. Responsives Design
Mobile-first CSS mit CSS-Variablen. Breakpoints 600 px / 900 px. Navigation: Seitenleiste am Laptop, Burger-Menü am Handy. Karten im CSS-Grid (1 → 2 → 3–4 Spalten). Breite Tabellen werden auf dem Handy zu gestapelten Karten. Charts mit `responsive: true, maintainAspectRatio: false` in Containern mit fester Höhe.

---

## 9. Hosting (Render + Turso)
1. Turso-Account anlegen, Datenbank erstellen → `DATABASE_URL` (libsql://…) + `DATABASE_AUTH_TOKEN`.
2. Render „Web Service“ aus dem GitHub-Repo, Build `npm install`, Start `npm start`, Node-Version in `package.json` (`engines`).
3. Environment-Variablen bei Render: `DATABASE_URL`, `DATABASE_AUTH_TOKEN`, `JWT_SECRET`, `NODE_ENV=production`.
4. `db/init.js` legt beim Start Tabellen an (CREATE TABLE IF NOT EXISTS) und seedet nur, wenn leer.
5. Hinweis: Render Free schläft nach Inaktivität ein – erster Aufruf dauert ~30–60 s, Daten bleiben dank Turso erhalten.

Lokal: `npm install` → `.env` aus `.env.example` kopieren (`DATABASE_URL=file:./data/finance.db`) → `npm run dev`.

---

## 10. Team- & Git-Organisation (2 Personen)
- Branch pro Feature (`feature/accounts`, …), Merge per Pull Request mit gegenseitigem Review → beide haben Commits über die gesamte Laufzeit.
- **Person A (Backend-Schwerpunkt):** Server-Setup, DB/Schema/Seed, Auth, CRUD-Routen, `services/` (Wiederholungen, Kredite, Forecast), Tests, Deployment.
- **Person B (Frontend-Schwerpunkt):** CSS-Design-System, Navigation, alle HTML-Seiten, Formular-Validierung, Charts, Analyse- und Vermögensseiten-UI, Vergleichsdaten-Recherche, README.
- Beide arbeiten an jedem Meilenstein in beiden Bereichen mit (z. B. B schreibt `analysis`-Route, A die Kredite-Seite), damit jeder Bereiche voll versteht.

## 11. Meilensteine
1. **Fundament:** package.json, Server, DB-Verbindung, Schema, Seed, CSS-Basis, Navigation, README-Grundgerüst.
2. **Auth:** Registrieren/Login/Logout, geschützte Seiten, Validierung.
3. **Konten + Kategorien + Buchungen** (einmalig & periodisch), Einstellungen-Seite.
4. **Dashboard + Ausgabenanalyse** inkl. Vergleichswerte.
5. **Vermögenswerte + Kredite.**
6. **Vermögensentwicklung + Forecast.**
7. **Feinschliff:** Responsive-Tests, Fehlerfälle, Demo-Daten, Deployment auf Render/Turso, README final.

---

## 12. Verifikation
- `npm test` (node:test) für `recurrence`, `loanCalc`, `forecast` mit bekannten Rechenbeispielen (z. B. Annuitätenkredit 100.000 € / 4 % / 20 J → bekannte Rate).
- Manuell: Registrieren → Konto, Gehalt (monatlich), Miete, einmalige Ausgabe, Asset mit 2 Bewertungen, Kredit anlegen → Dashboard, Analyse, Vermögensverlauf prüfen.
- Leere/ungültige Eingaben in jedem Formular → klare Fehlermeldung, keine Abstürze; API direkt mit fehlerhaftem JSON testen (400 statt 500).
- Persistenz: Server neu starten / Seite neu laden → Daten vorhanden; auf Render nach Redeploy prüfen.
- Responsive: Playwright-Screenshots bei 375 px und 1440 px Breite für alle Seiten.
- Zugriffsschutz: zweiter Nutzer sieht keine Daten des ersten; geschützte Seiten ohne Login → Weiterleitung.

## Erster Umsetzungsschritt nach Freigabe
Meilenstein 1 auf Branch `claude/ecstatic-babbage-0upbqh`: Projektgerüst, Server, DB-Schema/Seed, CSS-Basis, Navigation, README – kommentiert, committet und gepusht.
