# Deine eigene Karte für Milo’s Map

**Kein offizielles Minecraft-Produkt. Nicht von Mojang oder Microsoft genehmigt oder mit ihnen verbunden.**
*Not an official Minecraft product. Not approved by or associated with Mojang or Microsoft.*

Mit diesem Ordner bekommst du eine Karten-Webseite für deinen Minecraft-Server: Was deine Spieler mit der Mod sehen,
erscheint live auf der Karte. Beides, Webseite und Kartenserver, läuft als ein Programm bei Cloudflare. Du brauchst
keinen eigenen Rechner, der durchläuft, und nichts auf dem Minecraft-Server.

## Was du brauchst

- [Node.js](https://nodejs.org) 22 oder neuer (herunterladen und installieren)
- ein kostenloses [Cloudflare-Konto](https://dash.cloudflare.com/sign-up) (erst zum Veröffentlichen)
- für dich und deine Spieler: Minecraft Java mit [Fabric](https://fabricmc.net), Fabric API und der Mod
  „Milo’s Map“, jeweils die neueste Version
- die Erlaubnis deines Minecraft-Servers, so eine Karte zu führen. Prüfe seine Regeln und sag es deinen Spielern.

Öffne ein Terminal in diesem Ordner (Windows: im Ordner Rechtsklick, „Im Terminal öffnen“; Mac: Rechtsklick auf den
Ordner, unter „Dienste“ „Neues Terminal beim Ordner“).

## 1. Einrichten

```
node einrichten.mjs
```

Du wirst nach Name, Serveradresse, Gebiet, Adresse der Webseite und deinem Minecraft-Namen gefragt. Alles lässt sich
später ändern: einfach erneut starten. Ein Gebiet ist ein Quadrat auf der Karte; nur was darin liegt, wird gezeigt.
Die Koordinaten siehst du im Spiel mit F3.

Unsicher? Nimm die Vorgabe mit Enter. Dann läuft die Karte ohne eigene Domain, ohne dauerhaften Speicher (R2), ohne
Discord und für jeden sichtbar; alles lässt sich später ändern. Nur die Serveradresse und deinen Kontakt musst du selbst
eintragen.

## 2. Ausprobieren, noch ohne Konto

```
node einrichten.mjs ausprobieren
```

Öffne <http://127.0.0.1:8787>. In einem zweiten Terminal legt `node einrichten.mjs testfeld` ein grünes Probefeld in
die Mitte deines Gebiets: Es erscheint sofort auf der Karte. Beenden mit Strg+C.
Beim ersten Start lädt `npx` das Werkzeug „wrangler“ von Cloudflare herunter.

## Echte Blockbilder (freiwillig)

Von Haus aus zeigt die Karte jeden Block als Farbfläche, denn Mojangs Texturen dürfen nicht mitgeliefert werden. Aus
deiner eigenen Minecraft-Installation erzeugst du sie selbst:

```
node einrichten.mjs texturen
```

Gesucht wird die neueste Version des offiziellen Launchers. Bei einem anderen Launcher nennst du die Spieldatei:
`node einrichten.mjs texturen <Pfad zur .jar>`. Gedrehte oder gewachsene Zustände eines Blocks zeigen dabei dasselbe Bild
wie sein Grundzustand. Danach `online`. Die Bilder gehören Mojang; beachte die
[Minecraft Usage Guidelines](https://www.minecraft.net/en-us/usage-guidelines).

Nah herangezoomt zeigt die Karte Blöcke räumlich. Die genauen Formen (Modelle aus dem Spiel) liegen bei der Karte in
`s26map/bloecke/modelle.json` und `modelle.png`. Sie enthalten Mojangs Texturen und werden deshalb nicht mitgeliefert; ohne die
beiden Dateien zeichnet die Karte solche Blöcke aus einfachen Quadern. Es ist nichts einzustellen.

## 3. Veröffentlichen

```
node einrichten.mjs online
```

Der Browser öffnet sich zur Anmeldung bei Cloudflare. Ohne eigene Domain fragt Wrangler beim ersten Mal nach einem
Namen für deine `workers.dev`-Adresse und nennt danach die fertige Adresse; die trägst du ein, wenn du gefragt wirst.
Am Ende stehen die **Verbindungszeile für die Mod** und dein **Verwaltungslink** da. Später zeigt sie
`node einrichten.mjs zeile` noch einmal.

Beide Zeilen sind Passwörter. Die Verbindungszeile bekommen nur deine Spieler, den Verwaltungslink nur du.

## 4. Die erste Mod verbinden

1. Mit deinem Minecraft-Server verbinden.
2. `/map connect` eingeben, die Verbindungszeile einfügen, verbinden.
3. Herumlaufen. Die Karte im Browser füllt sich.

Nimmt die Karte nichts an, steht der Grund in `/map status`. Liegt es an der Welt, nennt `/map world` ihre Kennung;
trag sie in der Verwaltung beim Gebiet ein.

## 5. Gebiete, Team und Mitglieder

- **Gebiete und Sperrzonen:** Verwaltungsseite (`…/s26map/verwalten.html`, am besten dein Verwaltungslink). Eine Sperrzone friert die Karte dort ein.
- **Gezeichnete Flächen** (in der Mod oder auf der Karte, etwa für Events) zeigt die Karte beim Knopf „Bereiche“.
- **Team:** `/map team add <Name>` im Spiel (du als Besitzer) oder in der Verwaltung.
- **Mitglieder:** `/map team member add <Name>`; Helfer mit `/map team helper add <Name>`.
- **Wegpunkte und Aufgaben:** im Spiel auf der Karte bzw. mit `/map tasks`.
- **Fotos:** Mitglieder teilen Bildschirmfotos mit der Mod oder hängen auf der Karte per Rechtsklick ein Bild an einen Ort
  („Foto hier hinzufügen“). Ohne Anmeldung sichtbar sind nur freigegebene Fotos in deinen Gebieten. Ordner für eine
  Galerie legst du in der Verwaltung unter Galerie → Spielerfotos an.
- **Selbst verbinden lassen:** Mit einer öffentlichen Mitgliederliste (Frage beim Einrichten) holen sich Spieler ihre
  eigene Verbindung per Klick. Dafür muss deine Karte zusätzlich in der Liste der Mod stehen; ohne das gibst du die
  Verbindungszeile selbst weiter.

Das Admin-Passwort änderst du mit `node einrichten.mjs` (danach wieder `online`), `node einrichten.mjs passwort-weg`
entfernt es. Ein geändertes Passwort macht den alten Schlüssel nicht ungültig.

## Anmeldung mit Discord (freiwillig)

Damit melden sich Spieler auf der Webseite an und nutzen dort Aufgaben, Postfach und Zeichnen. Anmelden darf, wer auf
deinem Discord-Server ist.

1. <https://discord.com/developers/applications> öffnen, **New Application**, Namen vergeben.
2. Unter **OAuth2** die **Client ID** notieren und mit **Reset Secret** ein **Client Secret** erzeugen.
3. In Discord unter Einstellungen → Erweitert den **Entwicklermodus** einschalten, dann Rechtsklick auf deinen Server →
   **Server-ID kopieren**.
4. `node einrichten.mjs` (bei „Mit Discord-Anmeldung?“ `j`), dann `node einrichten.mjs online`.
5. Die Adresse, die am Ende bei „Redirects eintragen“ steht, in der Discord-Anwendung unter **OAuth2 → Redirects**
   speichern.

Dabei entsteht bei Cloudflare ein zweites kleines Programm (`karte-…-anmeldung`). Wer angemeldet ist, darf lesen; um
jemandem Mitgliedsrechte zu geben, verknüpfe in der Verwaltung seine Discord-ID mit seinem Spieler. Das Ausprobieren auf
dem PC läuft immer ohne Anmeldung.

Oben rechts und auf der Karte im Kasten neben der unteren Leiste (mit Wegpunkten, Aufgaben und Biomsuche) sitzt dann der
Konto-Knopf: Profil mit Minecraft-Kopf, eigene Marker (Name und
Lage ändern) und Abmelden. Alle Discord-Rollen mit Beschreibung zeigt das Konto mit dem Secret `DISCORD_BOT_TOKEN` (dazu optional `ROLLEN_TEXTE`,
`ROLLEN_VERSTECKT`); ohne Bot zeigt die Variable `INSEL_ROLLEN` (`Name=<Rollen-ID>,…`) einzelne Rollen, beide beim
Anmelde-Programm im Cloudflare-Dashboard.

## Nur für Angemeldete

Bei der Frage „Nur Angemeldete?“ `j` sagen: Dann zeigt die Webseite ohne Anmeldung nur den Namen der Karte. Der Server
prüft das selbst. Im Spiel sehen die Gemeinschaftskarte dann nur noch Mitglieder mit eigener Verbindung (dauerhaft
gespeicherte Teile ab Mod 0.34.0). Zurückstellen geht jederzeit: erneut einrichten und `online`.
Was du selbst in die Dateien `web/s26map/markers_…js` und `areas_…js` schreibst, bleibt für jeden abrufbar.

## Eigene Domain

Ohne Domain funktioniert alles unter der `workers.dev`-Adresse. Mit eigener Domain:

1. Domain bei einem Anbieter kaufen (auch direkt bei Cloudflare unter „Domain Registration“).
2. Liegt sie woanders: in Cloudflare „Domain hinzufügen“ und beim Anbieter die zwei Nameserver eintragen, die
   Cloudflare nennt. Das kann ein paar Stunden dauern.
3. `node einrichten.mjs` erneut, bei „Eigene Domain“ zum Beispiel `karte.example.org`, dann `node einrichten.mjs online`.
   Cloudflare legt den Eintrag und das Zertifikat selbst an.

Danach gilt die neue Adresse: Gib deinen Spielern die neue Verbindungszeile.

## Kosten und Grenzen

- Der kostenlose Tarif von Cloudflare hält bei seiner Grenze an (unter anderem 100 000 Anfragen am Tag für dein ganzes
  Konto). Er berechnet nichts.
- Ohne den Speicher R2 behält der Server höchstens 20 MB neue Karte und nimmt dann nichts mehr an. Für eine Karte, die
  auf Dauer wachsen soll, brauchst du R2.
- Mit dem Speicher R2 (dauerhafte Karte, ältere Stände, Bilder an Aufgaben) verlangt Cloudflare ein Zahlungsmittel.
  Der Server begrenzt sich selbst, prüfe trotzdem ab und zu den Verbrauch im Cloudflare-Dashboard.
- Die Kartenkacheln belegen in R2 höchstens etwa 6 GB (öffentlich 1,8 GB, außerhalb der Gebiete 2 GB, Zeitstrahl 1 GB,
  Checkpoints 0,5 GB); gratis sind 10 GB. Liegt noch anderes in deinem R2-Konto, senke `ERKUNDUNG` und `R2_GRENZEN`/`GESAMT`.
- Die echten Blöcke für die räumliche Karte (Wände, Fenster, Zimmer, Höhlen) liegen im Kartenserver selbst, höchstens 512 MB je
  Karte. Ist das voll, geht zuerst, was am längsten niemand gemeldet hat, Zimmer und Höhlen vor der Oberfläche.
  Jede Mod schickt nur, was sich geändert hat oder dem Server noch fehlt, und holt ältere eigene Aufnahmen nach und nach nach.
  Dazu gehören auch Höhlen, die ein Mitglied aus Xaeros Weltkarte übernommen hat; Selbstgesehenes geht immer vor.
  Cloudflare gibt deinem ganzen Konto kostenlos 100 000 geschriebene Datenbankzeilen am Tag; sind sie verbraucht, ruht die
  Karte bis Mitternacht (UTC). Der Server sammelt deshalb bis zu zwei
  Minuten und packt alle Gegenden zusammen in wenige Zeilen (`src/pakete.js`), so hängt der Verbrauch kaum an der Zahl der
  Spieler; `node test/last.mjs 40` rechnet nach, was 40 verteilte Spieler schreiben.

### Selbstbremse

Der Server zählt seinen eigenen Verbrauch (Anfragen, gelesene und geschriebene Zeilen) und bremst, bevor ein Tageskontingent
reißt: zuerst kommen die Standorte seltener, dann neue Kartenteile ein paar Minuten später, ganz zuletzt wartet auch die
Antwort auf ältere Mods; große Übernahmen alter Karten ruhen, sobald die Hälfte verbraucht ist. Er sieht dabei nur sich
selbst, nicht die Aufrufe deiner Webseite. Wer einen bezahlten Tarif hat, stellt die Grenzen mit der Variable
`TAGESGRENZEN` unter `vars` ein: `"{\"anfragen\":1000000,\"geschrieben\":5000000,\"gelesen\":500000000}"`.

### Falsch übernommene Gegenden entfernen

Hat ein Import aus Xaero Gegenden einer anderen Welt mitgebracht, entfernt das Team sie auf der Verwaltungsseite unter
Gebiete → Altdaten: Rechteck aufziehen, zählen lassen, bestätigen. Besitzer können dort auch die ganze Karte prüfen lassen.

### Kopie der Karte (freiwillig)

Mit dem Geheimnis `SICHERUNG_SCHLUESSEL` (`npx wrangler secret put SICHERUNG_SCHLUESSEL`, ein langer Zufallswert) kann ein
eigener Rechner die ganze Karte abholen: je Karte Datenbank und Kartenbilder, nur lesend und in kleinen Stücken. Steht
zusätzlich `"SICHERUNG": "pflicht"` unter `vars`, löscht der Server an seinen Speichergrenzen nur noch, was schon abgeholt
ist, und nimmt sonst nichts Neues mehr an. Ohne eigenes Abholprogramm lass `SICHERUNG` weg. Das Protokoll (mit dem
Schlüssel als `Authorization: Bearer`):

1. `GET /<karte>/sicherung` nennt eine Marke und die Tabellen, `GET /<karte>/sicherung?tabelle=…&ab=0` liefert deren Zeilen
   seitenweise (`weiter` ist das nächste `ab`).
2. `GET /<karte>/sicherung/dateien?ab=…` listet die Dateien im Speicher, `POST` mit `{"namen":[…]}` (höchstens 200) liefert
   sie: je Datei 4 Bytes Länge, ein Kopf als JSON, dann der Inhalt.
3. Erst wenn alles gespeichert ist: `POST /<karte>/sicherung` mit `{"marke":…}`.

Mit R2 legt der Server außerdem fertige Kopien der öffentlichen Karte ab (`src/kopie.js`): Ist die Datenbank an der
Tagesgrenze, zeigt die Seite diesen Stand samt 3D weiter. Höchstens alle 10 Minuten, mit eigenem Deckel (1000 Schreibaufrufe
am Tag, 100 MB), nie bei Karten nur für Angemeldete.

## Zeitstrahl (freiwillig)

Steht bei deiner Karte in `EINBAU` (`wrangler.jsonc`) `"zeitstrahl": true`, kann man die Karte Stunde für Stunde zurückblättern. Gespeichert wird je Stunde nur, was sich geändert hat, höchstens 1 GiB (`zeitstrahlBytes`). Mit `"PACKEN": "alles"` unter `vars` (bei neuen Einrichtungen gesetzt) liegen die Kacheln und diese alten Stände verlustfrei rund ein Drittel bis die Hälfte kleiner im Speicher (`"verlauf"`: nur die alten Stände; ältere Mods ohne Brotli laden dabei mehr Daten); dafür braucht `wrangler.jsonc` `"compatibility_flags": ["nodejs_compat"]`. Wer eine ältere Einrichtung aktualisiert, trägt das Zweite auch ohne PACKEN ein.

## Datenschutz

- In Häuser und Höhlen sehen auf der Karte nur Mitglieder; nur sie haben den Höhenregler. Alle anderen sehen, was man draußen
  sieht: die Oberfläche, oben Offenes (etwa einen Krater) und ein paar Blöcke weit durch Türen und Fenster. Mehr schickt ihnen
  der Kartenserver nicht. Ohne Mitgliederliste gilt jeder Spieler mit deiner Verbindungszeile als Mitglied.
- Hochgeladene Bilder wandelt der Server in WebP um (Cloudflare Images, gratis bis 5.000 Umwandlungen im Monat; darüber
  bleibt das Original).
- Die Karte in deinen Gebieten kann **jeder sehen, der die Adresse kennt**, außer du hast „Nur Angemeldete“ gewählt.
- Die **Standorte der Spieler** sehen nur angemeldete Mitglieder. Ohne Anmeldung (siehe oben) sieht sie im Web niemand.
- Was die Mod sendet, steht auf `…/seiten/daten.html`. Sag deinen Spielern davon. Du bist als Betreiber dafür
  verantwortlich; je nach Land brauchst du zusätzlich ein Impressum.
- Du (und dein Team) könnt Nachrichten und Verläufe ansehen. Jede Einsicht wird vermerkt.

## Nur die Original-Mod

Der Kartenserver kann prüfen, dass nur die unveränderte, veröffentlichte Mod sendet. Umbauten (etwa mit X-Ray) weist er
dann ab, auch wenn sie eine gültige Verbindungszeile haben. Du stellst das in der Verwaltung unter „Zugang“ ein („Welche
Mod darf senden“), nur als Betreiber; es gilt für alle Karten. „Nur die Original-Mod“ weist auch veraltete Mods ab, die
noch keine Prüfung mitschicken: Sag deinen Spielern vorher, dass sie aktualisieren sollen. Solange du nichts wählst, steht
es zurzeit auf „Auch veränderte Versionen“, weil die Mod mit der Prüfung noch nicht veröffentlicht ist.

Die Prüfung hält einfache Umbauten ab, ist aber kein sicherer Kopierschutz: Wer auch die Prüfung umbaut, kommt durch.

## Blöcke ausblenden

Der Besitzer der Karte kann in der Verwaltung unter „Zugang“ Truhen, Schilder, Banner, Köpfe und Schalter ausblenden. Das gilt für die Webkarte und im Spiel; gespeichert wird weiter alles.

## Aktualisieren

1. Neuen Baukasten von <https://github.com/JosuaM/milos-map-server> holen (**Code → Download ZIP**) und **über** diesen
   Ordner kopieren. `einstellungen.json`, `schluessel.json` und
   `web/admin/betreiber.js` behalten (den letzten nach dem Kopieren notfalls mit `node einrichten.mjs` neu anlegen).
2. `node einrichten.mjs online`. Deine Karte und Daten bleiben erhalten.

Sichere `schluessel.json`: Ohne sie müsstest du allen eine neue Verbindungszeile geben.

## Was (noch) nicht dabei ist

- eine Anmeldung auf der Webseite ohne Discord: Wer keine will, nutzt Aufgaben, Postfach und Zeichnen im Spiel.
- ein eigenes Kartenbild als Hintergrund: Die Karte entsteht nur aus dem, was Spieler mit der Mod sehen.

## Lizenz

MIT, siehe [LICENSE](LICENSE). Leaflet und die Schriften (Inter Tight, Roboto, Monocraft) haben ihre eigenen Lizenzen,
sie liegen bei den Dateien.

Angemeldete sehen neben ihrem Kopf den Briefkasten (`s26map/briefkasten.html`): dieselben Nachrichten wie im Spiel, mit Suche.
