# mary-jane-worker

Der Worker nimmt Anfragen vom mary-jane-Gerät an und führt damit den Ablauf der mary.now-Website aus – mit genau den Aufrufen, die die Website im Browser macht.

| Website | Aufruf | Worker |
|---|---|---|
| Adresse | `/ajax_search_address` | Adresse → Koordinaten |
| Apotheke wählen | `POST /api/pharmacies` | Apotheke vom Gerät suchen |
| Blüten | `GET /api/category/:id` | Bestand laden |
| Fragebogen (f3–f25) | – | Antworten vom Gerät |
| „Weiter“ bei Blüten | `POST /api/questionnaire` | Server prüft und baut den Warenkorb |
| CODE an der Kasse | `POST /api/coupon` | Code `NOW` |
| Kasse | `GET /api/me` | Warenkorb und Summe |
| „Bestellen“ | `POST /api/checkout` | **nur, wenn scharf geschaltet** |

**Trockenlauf (Standard):** Der Ablauf stoppt direkt vor `POST /api/checkout`. Das Gerät bekommt Summe, Apotheke und den Inhalt zurück, der gesendet würde. Gesundheitsangaben und Kontaktdaten sind dabei maskiert.

**Scharf:** Nur mit `DRY_RUN=false` **und** `CONFIRM_REAL_ORDERS=JA`. Bezahlt wird vor Ort (`payment: onsite`).

## Kopplung mit dem mary.now-Konto

Zahlung vor Ort geht nur mit Konto. Darum wird jedes Gerät einmal gekoppelt:

1. Gerät ruft `POST /api/pair/start` auf und zeigt Code + QR-Code (`url`).
2. Am Handy öffnet sich `/koppeln?c=…` (Seite liegt auf dem Worker). Dort anmelden – oder registrieren mit SMS-Code.
3. Der Worker meldet sich mit den vorhandenen Aufrufen der Website an (`/api/login`, `/api/register/...`) und speichert die Zugangsdaten verschlüsselt (`SECRET_KEY`). Läuft die Sitzung ab, meldet er sich selbst neu an.
4. Name, E-Mail, Telefon und Geburtsdatum kommen aus dem Konto. Fehlt etwas, schickt das Gerät es im Feld `patient` mit.

## Status fürs Gerät

| Status | Quelle |
|---|---|
| In Prüfung | Bestellung angelegt, noch kein `signed` |
| Rezept ausgestellt | `signed = true` in der mary.now-Instanz (Sleekshop-API, alle 15 Minuten, nur offene Bestellungen) |
| Abgeholt | am Gerät bestätigt: `POST /api/requests/:id/picked-up` (erst nach dem Rezept) |

## Mengen

Die Schrittgröße kommt pro Sorte aus dem Bestand (`step` = Packungsgröße, 3 g oder 5 g). Pro Bestellung höchstens 60 g und 3 Sorten.

## Lokal testen

```bash
npm test          # 19 Tests gegen die nachgebaute mary.now-Testumgebung
npm run mock      # Testumgebung auf Port 8090
MARYNOW_BASE=http://127.0.0.1:8090 npm start   # Worker gegen die Testumgebung
curl -X POST localhost:8080/api/requests -H "X-Device-Key: test-device-key" \
  -H "Content-Type: application/json" -d @test/sample-request.json
```

In der Testumgebung darf `DRY_RUN=false` + `CONFIRM_REAL_ORDERS=JA` gesetzt werden – dann wird dort eine Bestellung ausgelöst, ohne die echte Website zu berühren.

## Railway

1. Dieses Verzeichnis als neues GitHub-Repo hochladen.
2. Railway → New Project → Deploy from GitHub → Repo wählen. Gebaut wird über das `Dockerfile`.
3. Volume anlegen und unter `/data` einhängen.
4. Variablen aus `.env.example` setzen (mindestens `DEVICE_KEYS`, `PUBLIC_URL`, `SECRET_KEY`, Sleekshop-Zugang).
5. Unter Settings → Networking eine Domain erzeugen. `/health` muss `"dryRun": true` zeigen.

## Emulator im Live-Modus

Unter `/geraet` liefert der Worker den T-Embed-Emulator im Live-Modus aus. Er fragt einmal nach dem Geräte-Schlüssel (`DEVICE_KEYS`) und der Adresse und nutzt dann echte Daten: Kopplung per QR-Code, Apotheken, Bestand, Anfrage, Status, „Abgeholt“. Die Datei ist `public/geraet.html` (gebaut aus dem Emulator-Code, Ziel `live`).

## Endpunkte fürs Gerät

| Methode | Pfad | Schlüssel |
|---|---|---|
| GET | `/health` | – |
| GET | `/api/pharmacies?plz=22765` | – |
| GET | `/api/pharmacies/:id/stock` | – |
| GET | `/api/questionnaire` (Fragen + Antwortoptionen) | – |
| GET | `/api/new-on-market` | – |
| POST | `/api/pair/start` (Kopplungscode + QR-Link) | `X-Device-Key` |
| GET / DELETE | `/api/pair` (Status / entkoppeln) | `X-Device-Key` |
| POST | `/api/requests` | `X-Device-Key` |
| GET | `/api/requests`, `/api/requests/:id` | `X-Device-Key` |
| POST | `/api/requests/:id/picked-up` | `X-Device-Key` |

Beispiel für eine Anfrage: `test/sample-request.json`. Die Antwortwerte sind die deutschen Optionstexte der Website.

## Offen

- Antwortform von `/api/login` und `/api/register/*` der echten Website ist noch nicht live geprüft (nur nachgebaut). Beim ersten Koppeln auf Railway im Log nachsehen.
