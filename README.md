# Bühnen-Coach

Installierbare Web-App (PWA) gegen Lampenfieber – läuft auf Android, iPhone/iPad, Windows, macOS und Linux aus einer Codebasis, auch offline.

## Funktionen

- **Gleich geht's los:** Atemübung mit wachsendem/schrumpfendem Spotlight (5 Runden), Laufzettel zum Abhaken.
- **Mein Einstieg:** erste Sätze und Übergangssätze je Veranstaltung, Vollbild-Anzeige („Groß anzeigen“). Neue Veranstaltungen direkt im Auswahlmenü über „＋ Neue Veranstaltung …“ anlegen.
- **Rede:** ganzer Redetext je Veranstaltung – Datei laden (.docx, .odt, .txt, .md) oder einfügen. Wortzahl und geschätzte Sprechzeit (120 Wörter/Min.). „Lesen & üben“ öffnet einen Lesemodus mit einstellbarer Schriftgröße, automatischem Scrollen (Teleprompter, Tempo 1–20) und Stoppuhr. PDF wird nicht direkt unterstützt (Text kopieren und einfügen).
- **Karten:** Karteikarten mit Stichpunkten je Veranstaltung (anlegen, sortieren, löschen). „Karten zeigen“ öffnet eine Vollbildansicht: Tippen = nächste Karte, links tippen oder nach rechts wischen = zurück; Tastatur und Präsentations-Clicker (Bild↓/Bild↑) gehen auch. Stoppuhr und Aufnahme lassen sich dort direkt starten. „Aus Redetext erzeugen“ macht aus jedem Absatz eine Karte (kurze Zeilen ohne Satzzeichen werden Überschrift, lange Absätze werden an Satzgrenzen geteilt, Sätze werden Stichpunkte); vorhandene Karten werden ersetzt, „Rückgängig“ stellt sie wieder her.
- **Üben:** Stoppuhr mit Zielzeit, Bewertung 1–5, Fortschritt bis zum Ziel (Standard 8 Durchläufe). Läuft nach Neuladen weiter.
- **Audioaufnahme beim Üben** (abschaltbar): läuft synchron zur Stoppuhr, wird mit dem Durchlauf gespeichert (IndexedDB, nur auf dem Gerät, nicht im Export). ▶ anhören, 🗑 einzeln löschen, unter *Mehr* alle löschen.
- **Spickzettel:** Tipps gegen Lampenfieber.
- **Mehr:** Veranstaltungen verwalten, Ziel festlegen, Export/Import, Installation, Hell/Dunkel.
- Bildschirm bleibt beim Atmen, Üben und in der Vollbild-Anzeige an (Wake Lock, wo unterstützt).

Die gewählte Veranstaltung gilt in allen Reitern gleichzeitig.

## Daten

Alles liegt lokal im Browser (`localStorage`, Schlüssel `bc_state`) – kein Konto, kein Server.
Gerätewechsel: *Mehr → Exportieren* (JSON-Datei, auf dem Handy über das Teilen-Menü), auf dem neuen Gerät *Importieren*.

> Hinweis: Daten aus der ursprünglichen claude.ai-Artifact-Version werden nicht automatisch übernommen (andere Web-Adresse = anderer Speicher). Eigene Texte einmal per Copy & Paste übertragen.

## Technik

Reines HTML/CSS/JavaScript (ES-Module), kein Build-Schritt.

```
index.html             Oberfläche
css/app.css            Gestaltung (hell/dunkel)
js/app.js              Logik
js/store.js            Speichern, Validierung, Standardwerte
sw.js                  Service Worker (offline, Updates)
manifest.webmanifest   App-Manifest (Installation)
icons/                 App-Icons
```

Lokal starten:

```bash
python3 -m http.server 8000
# http://localhost:8000
```

Bei jedem Release `VERSION` in `sw.js` und `js/app.js` erhöhen – sonst sehen installierte Apps die Änderung nicht. Die App bietet dann „Neue Version – Neu laden“ an.

## Veröffentlichen

**GitHub Pages:** Workflow `.github/workflows/pages.yml` ist vorbereitet. Einmalig unter *Settings → Pages → Source: GitHub Actions* aktivieren. Bei privaten Repos setzt Pages einen bezahlten GitHub-Plan voraus; alternativ das Repo öffentlich machen (es enthält keine persönlichen Daten außer den Beispiel-Veranstaltungenn).

**Alternativ:** Vercel oder Netlify – Repo verbinden, kein Build-Befehl, Ausgabeordner `.`.

Für die Installation als App ist HTTPS nötig (bei allen genannten Anbietern automatisch).
