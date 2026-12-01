<img src="public/favicon.svg" width="64" alt="">

# Kickbase Kaderplaner

Eine Entscheidungshilfe für [Kickbase](https://www.kickbase.com/), die im
Browser läuft. Sie zeigt deinen Kader mit einem Score je Spieler, dem nächsten
Gegner und deinen offenen Geboten, und lässt dich in vier Spalten durchspielen,
wen du verkaufst und was danach auf dem Konto steht.

Keine Datenbank. Ein kleiner Worker reicht die Abfragen an die Kickbase-API
weiter, die App legt nichts ab außer in deinem `localStorage`.

![Die Startseite am Desktop](docs/shot-start.png)

Die Startseite: Anmeldung mit dem eigenen Kickbase-Konto, dahinter ein Blick auf
Tabelle, Spielerdialog und Aufstellung.

![Kaderplaner am Desktop](docs/shot-desktop.png)

## Was drin ist

- **Score je Spieler**, 0 bis 100 %. Aus Form, Startelf-Prognose und
  Verfügbarkeit. Der Gegner zählt nicht mit, er steht in seiner eigenen Spalte;
  bei der Auswahl der besten Elf gibt er nur bei fast gleichem Score den
  Ausschlag. Die beste Elf sucht der Kaderplaner über alle zehn Formationen.
- **Vier Szenariospalten.** S1 bis S3 hakst du selbst an, BANK hakt von allein
  jeden an, der gerade nicht in deiner Elf steht. Kontostand, Verkäufe und
  Gebote rechnen live mit.
- **Erlös statt Marktwert.** Die Spalte zeigt, was ein Verkauf bringt: das
  höchste Gebot eines Mitspielers, sonst den Marktwert. Solche Beträge stehen
  grün, ein Klick zeigt alle Gebote mit Bild des Managers und die Rechnung
  dahinter. G/V rechnet gegen dieselbe Zahl.
- **Gegner am nächsten Spieltag** als Wappen mit Tendenzpfeil, aus dem
  Spielplan des Wettbewerbs.
- **Punkte je Spieltag** ganz unten im Spielerdialog, ein Balken je Spieltag
  mit Gegner und Punktzahl, umschaltbar zwischen dieser und der letzten Saison.
- **Offene Gebote** unter dem Kader, auch die aus der Kickbase-App.
- **Aufstellung** auf einem Spielfeld. Der Formations-Chip im Kopf, etwa
  `5-4-1`, öffnet sie. Von dort geht die Elf auch zurück an Kickbase.
- **Statistik** deiner Liga in drei Tabs: dein Platz und je Spieltag dein
  Balken vor dem Ligabesten (ein Tipp zeigt die ersten drei des Spieltags),
  Podium, Platzierungen und Meilensteine der Saison, dazu eine Tabelle mit
  allen Managern und allen Spieltagen, mit Gesamt und Rückstand, umschaltbar
  auf Hin- oder Rückrunde.
- **Eine Tabelle für jede Breite.** Von 320 px bis Desktop entscheidet CSS über
  Container-Queries, welche Spalten passen.
- **Hell und dunkel.** Der Mond im Kopf schaltet um, die Wahl bleibt im
  Browser. Kein `prefers-color-scheme`: wer umschaltet, meint diese Seite,
  nicht sein Betriebssystem.
- **Auf den Startbildschirm.** Manifest und Icons liegen bei: am Handy
  abgelegt startet der Kaderplaner mit eigenem Symbol und ohne Adressleiste.
  Der Service Worker hält nur die Bilder vom CDN eine Woche vor, die
  App-Daten reicht er durch; offline läuft also nichts.

Alles außer der Aufstellung ist nur lesend.

<table>
  <tr valign="top">
    <td><img src="docs/shot-mobile.png" alt="Kaderplaner auf dem Handy" width="200"></td>
    <td><img src="docs/shot-lineup.png" alt="Aufstellung auf dem Spielfeld" width="200"></td>
    <td><img src="docs/shot-player.png" alt="Der Spielerdialog" width="200"></td>
    <td><img src="docs/shot-offers.png" alt="Der Gebotsdialog" width="200"></td>
    <td><img src="docs/shot-stats.png" alt="Die Statistik" width="200"></td>
  </tr>
</table>

Die Tabelle auf einem 412 px breiten Handy, die Aufstellung hinter dem
Formations-Chip, der Spielerdialog, der Gebotsdialog und die Statistik (mit
ausgetauschten Namen der Mitspieler).

## Lokal starten

```sh
npm install
npm run dev          # http://localhost:5173
```

## Bauen und testen

```sh
npm run build        # tsc --noEmit + vite build → dist/
npm run preview      # den fertigen Build lokal ausliefern
npm test             # Vitest, einmalig
npm run test:watch
```

Getestet ist die Rechenlogik: Suche nach der besten Elf, Score-Lauf,
Planungstabelle, Gegner-Spalte, Aufstellung, Statistik und der API-Client, dazu
das Markup der Statistik-Ebene. Die übrige Oberfläche wird von Hand geprüft.

## Aufbau

```
├─ index.html
├─ public/                   favicon, Rechtstexte, Features- und Score-Seite
├─ src/
│  ├─ main.ts                Einstieg, hängt die App an #app
│  ├─ api/                   Kickbase-Client und Typen
│  ├─ compute/
│  │  ├─ optimizer.ts        Score je Spieler, beste Elf je Formation
│  │  ├─ score.ts            Score-Lauf, Cache, Gegner-Spalte
│  │  ├─ planning.ts         Szenariospalten, Summen, Formationsprüfung
│  │  ├─ lineup.ts           Aufstellung auf dem Feld
│  │  └─ stats.ts            Manager-Rangliste, Meilensteine, Bereiche
│  ├─ state/                 Sitzung, Szenarien, Cache der besten Elf,
│  │                         Aufstellungsentwurf, Gegneransicht, Statistik
│  ├─ storage/local.ts       getippter localStorage-Wrapper
│  ├─ ui/                    Seiten und reine Renderer
│  └─ styles/
└─ tests/
```

## Anmeldung und Daten

Die Anmeldung geht direkt an `https://api.kickbase.com/v4/user/login`. Das
Passwort wird nicht gespeichert, nur das zurückgegebene Token, und das liegt in
deinem Browser. Es gilt sieben Tage.

Im `localStorage` liegen:

| Schlüssel | Inhalt |
| --- | --- |
| `kb.session` | Token, E-Mail, Anzeigename, Ligaliste |
| `kb.lastLeagueId` | zuletzt geöffnete Liga |
| `kb.scenarios.<leagueId>` | deine Häkchen in S1 bis S3 |
| `kb.optimizer.<leagueId>` | Spielerdetails und Tabelle, damit nicht jeder Klick neu abruft |
| `kb.oppview.<leagueId>` | Spaltenzahl und Spieltag der Gegner-Spalte, damit sie beim Laden nicht springt |
| `kb.lineup.<leagueId>` | dein Aufstellungsentwurf, bis die Seite neu startet oder du auf „Laden“ klickst |
| `kb.stats.<leagueId>` | Rangliste und Punkte je Spieltag aller Manager, eine Stunde gültig |
| `kb.adjustments.<leagueId>` | Korrekturen der Liga-Admins an Punkten und Budget mit Datum, weil Kickbase sie nur rund zwei Monate liefert |
| `kb.performance.<leagueId>.<playerId>` | Punkte je Spieltag eines Spielers, sechs Stunden gültig |
| `kb.theme` | die Wahl zwischen hellem und dunklem Design |

Abmelden löscht Sitzung und Ligaauswahl. Szenarien und Cache bleiben.

## Lizenz

[MIT](LICENSE). Kurz: nimm es, ändere es, gib es weiter, nenn die Herkunft,
und erwarte keine Garantie.

## Rechtliches

Der Kaderplaner ist ein privates Fan-Projekt, entstanden aus Spaß am Spiel. Er
gehört nicht zur Kickbase GmbH und wird von dort weder betreut noch empfohlen.
Der Name "Kickbase" gehört seinen Inhabern, hier steht er nur, damit klar ist,
worum es geht.

Du meldest dich mit deinen eigenen Zugangsdaten an, gelesen wird nur, was du in
der App ohnehin siehst. Geschrieben wird genau eine Sache, deine Aufstellung,
und auch die nur, wenn du sie abschickst. Gebote gibt der Kaderplaner keine ab.

Wie bei jedem Hobbyprojekt: ohne Gewähr. Wenn dir etwas auffällt, mach gern ein
Issue auf.
