# Körperraum

Körperraum macht Bewegung sichtbar. Die Webcam nimmt dich auf, MediaPipe findet 33 Körperpunkte und bis zu zwei Hände mit je 21 Punkten. Über dem Kamerabild erscheinen das Körperskelett und die Fingerskelette, daneben bewegt sich eine 3D-Figur live mit. Ist eine Hand verdeckt, zeigt Körperraum eine geschätzte Geisterhand. Du kannst eine Bewegung aufnehmen, als JSON speichern und auf der Figur abspielen.

## Schnell starten

Du brauchst Node.js 20.19+ oder 22.12+ und npm.

```bash
npm install
npm run dev
```

Öffne dann <http://localhost:3000>. Fehlen die MediaPipe-Dateien, holt `npm run dev` sie vorher automatisch (siehe „MediaPipe-Dateien und Netlify“).

Für die fertige Version:

```bash
npm run build
npm run preview
```

Öffne dann <http://localhost:4173>.

**Wichtig für iPad und andere Geräte:** Die Kamera funktioniert im Browser nur über `https` oder über `localhost`. Eine Adresse wie `http://192.168.1.20:3000` im WLAN reicht auf dem iPad **nicht**. Öffne die Seite dort über eine gehostete `https`-Adresse, zum Beispiel über die Vorschau in Freebuff.

## So bedienst du die Seite

1. Drücke auf **„Kamera starten“** und erlaube die Kamera, wenn der Browser fragt.
2. Stell dich mit dem **ganzen Körper** ins Bild. Etwa zwei Meter Abstand sind ideal. Zeig auch deine Hände, gern mit gespreizten Fingern oder als Faust.
3. Über dem Bild siehst du das **Körperskelett in Blau** und die **echten Hände in Mint**. Ist eine Hand verdeckt, kommt eine **gestrichelte Geisterhand in Gelb** dazu. Auf der rechten Seite (auf dem iPad darunter) bewegt sich die **3D-Figur** mit den Fingern.
4. Wähle bei **Aufnahmedauer** 3, 5 oder 8 Sekunden und drücke auf **„Aufnahme starten“**. Die Aufnahme stoppt von allein und wird danach auf der 3D-Figur abgespielt. Mit **„Aufnahme stoppen“** geht es auch früher.
5. **„JSON speichern“** lädt die letzte Aufnahme als Datei herunter. **„JSON laden“** holt eine solche Datei wieder in die Seite und spielt sie ab.
6. Mit **„Kamera stoppen“** schaltest du die Kamera aus. Die letzte Aufnahme bleibt bis zum Neuladen im Browser gespeichert und lässt sich auch ohne Kamera abspielen.

### Reaktion und Glättung

Unten in der Leiste stehen zwei Regler:

- **Reaktion** bestimmt, wie direkt schnelle Bewegungen durchkommen. Weiter rechts heißt: weniger Nachziehen. Standard ist **Direkt**.
- **Glättung** bestimmt, wie stark kleines Zittern beruhigt wird. Weniger heißt direkter, mehr heißt ruhiger. Standard ist **Mittel**.

**„Standard“** setzt beide Regler zurück. Die Regler wirken live auf Körper und Hände. Die Hände werden seltener gemessen und etwas länger nachgeführt, damit sie bei wenigen Handbildern pro Sekunde ruhig bleiben.

### Verdeckte Hände und Geisterhände

Ist eine Hand nicht zu sehen, ihr Arm (Schulter und Ellbogen) aber im Bild, schätzt Körperraum die Hand aus der Körperlage. Das gilt auch, wenn die Pose den Handpunkt noch schätzt, die Hand selbst aber nicht sichtbar ist. Der Schalter **„Hand schätzen“** in der unteren Leiste schaltet die Schätzung ein und aus.

- **Zustände:** Im Kamerabild steht für jede Hand **Sichtbar**, **Geschätzt** oder **Verloren**, dazu das Vertrauen in Prozent und ein Hinweis zur Aktivität, zum Beispiel „ruhig“, „bewegt“, „hinter dem Rücken“, „hinter dem Rücken verschränkt“, „in der Tasche“ oder „außerhalb des Bildes“. Der Hinweis ist nur eine Vermutung, keine sichere Aussage.
- **Kamerabild:** Echte Hände sind durchgezogene mintfarbene Linien mit gefüllten Punkten. Geschätzte Hände sind blasse, gestrichelte gelbe Linien mit hohlen Punkten und dem kleinen Text „Geschätzt · NN %“.
- **3D-Figur:** Geschätzte Hände erscheinen als gedämpfte, halbtransparente gelbe Geisterhände. Sie liegen zum Beispiel hinter dem Rücken nahe der Wirbelsäule oder außen an der Hüfte (Tasche) und drehen sich mit dem Körper mit, auch wenn du von hinten oder seitlich zu sehen bist.
- **Weich statt Sprung:** Die Geisterhand folgt dem Ziel gedämpft, schreibt eine kurze Bewegung fort und klingt dann ab. Taucht die echte Hand wieder auf, wird über etwa 0,24 Sekunden weich von der Geisterhand zur echten Hand übergeblendet.
- **Ohne neues Modell:** Die Schätzung ist reine Logik auf dem Gerät. Sie braucht kein Training und keine neuen Modellgewichte.
- **Ausgeschaltet:** Mit „Hand schätzen“ aus verschwinden Geisterhände sofort. Echte Hände werden weiter erkannt und angezeigt.

### Die drei Modelle

| Auswahl | Körperdatei | Größe | Gedacht für |
| --- | --- | --- | --- |
| Schnell | `pose_landmarker_lite.task` | 5,6 MB | ältere Tablets und langsame Rechner |
| Ausgewogen (Standard) | `pose_landmarker_full.task` | 9 MB | guten Mittelweg aus Tempo und Genauigkeit |
| Maximal | `pose_landmarker_heavy.task` | 30 MB | größte Genauigkeit, braucht viel Leistung |

Das Handmodell `hand_landmarker.task` ist 7,8 MB groß und wird einmal zusätzlich geladen. Du kannst das Körpermodell auch während laufender Kamera wechseln. Die 3D-Figur bleibt dabei stehen und macht kurz nach dem Wechsel weiter.

## MediaPipe-Dateien und Netlify

Die großen MediaPipe-Dateien liegen **nicht** im GitHub-Repo, sondern werden beim Bauen geholt. Das macht `scripts/fetch-mediapipe.mjs`:

- **WASM** (4 Dateien, rund 28 MB): werden aus dem npm-Paket `@mediapipe/tasks-vision` in `node_modules` nach `public/mediapipe/wasm` kopiert. Fehlt das Paket, lädt das Skript sie von jsDelivr.
- **Modelle** (4 Dateien, rund 54 MB): `hand_landmarker.task`, `pose_landmarker_lite/full/heavy.task` werden von Google Storage nach `public/models` geladen (dieselben Dateien wie der CDN-Rückfall der App).

Das Skript läuft automatisch als `predev` und `prebuild`. Einmal geladene Dateien bleiben liegen und werden nicht erneut geladen. Auf Netlify reicht deshalb ein normaler Build:

| Einstellung | Wert |
| --- | --- |
| Build-Befehl | `npm run build` |
| Publish-Ordner | `dist` |
| Node-Version | 22 (auch in `netlify.toml` gesetzt) |

Vite kopiert `public/` in den Publish-Ordner. Im fertigen `dist/` liegen also alle Modelle unter `models/` und die WASM-Dateien unter `mediapipe/wasm/`. Der CDN-Rückfall im Code bleibt bestehen: Fehlen die lokalen Dateien, lädt die App sie von jsDelivr und Google Storage.

Lokal lässt sich das auch von Hand starten: `npm run mediapipe`.

## Was im Hintergrund passiert

- **Körpertracking:** MediaPipe PoseLandmarker (Tasks Vision API, Version 1.5.0) liefert alle 33 Körperpunkte als Bildpunkte und als 3D-Weltpunkte in Metern.
- **Handtracking:** MediaPipe HandLandmarker läuft zusätzlich und erkennt bis zu zwei Hände mit je 21 Punkten (Handgelenk, Fingeransätze und Fingerspitzen). Jede Hand bekommt ein eigenes Skelett im Kamerabild. Die Hände werden unabhängig vom Körper erkannt, also auch dann, wenn das Körperskelett sie nicht mitnimmt. Sind Körperpunkte da, wird jede Hand über die Nähe zum linken oder rechten Handgelenk der Pose zugeordnet; sonst hilft die Beschriftung von MediaPipe und die Bildseite.
- **Sparsames Handtracking:** Hände laufen nicht in jedem Kamerabild. Im Modell „Schnell“ ist der Abstand größer als bei „Ausgewogen“. Auf dem Prozessor (CPU) und bei wenigen Bildern pro Sekunde wird der Abstand automatisch größer, damit das Körpertracking flüssig bleibt. Während der Wiedergabe läuft kein Handtracking.
- **3D-Hände:** Jede echte Hand hat einen Anker: ihr Handgelenk in Weltkoordinaten. Daran hängen die 21 Handpunkte, dadurch sind Unterarm und Hand verbunden. Die Finger bewegen sich direkt mit den Handpunkten: Spreizen, Faust, Greifen und Drehen werden sichtbar. Ohne erkannten Körper bleiben die Hände trotzdem an der Figur und bewegen sich weiter.
- **Geisterhände:** `HandEstimator` bildet aus Schultern und Hüften ein Körper-Koordinatensystem (seitlich, oben, vorn/hinten). Darin liegt das Ziel hinter dem Rücken bei etwa 32 % der Rumpfhöhe über der Hüfte, leicht seitlich und deutlich hinter der Körperebene. Für die Tasche liegt es außen an der Hüfte. Ist das Handgelenk der Pose außerhalb des Bildes, wird die Hand an den Bildrand gesetzt. Ein Tiefpass mit kurzer Geschwindigkeitsfortschreibung glättet die Bewegung, beim Auftauchen einer echten Hand mischt eine Überblendung (rund 240 ms) Anker und Handform weich.
- **Glättung:** Ein One-Euro-Filter glättet Bild- und Weltpunkte getrennt, für Körper und Hände. Hohe Reaktion lässt schnelle Bewegungen fast ohne Verzögerung durch und glättet trotzdem ruhige Phasen. Die 3D-Figur bekommt danach nur noch eine kurze Beruhigung zwischen den Bildern.
- **Spiegelbild:** Das Kamerabild ist wie ein Spiegel gespiegelt. Auch die 3D-Figur ist gespiegelt: Wenn du rechts den Arm hebst, hebt die Figur den Arm auf der rechten Bildseite. Das gilt genauso für die Finger.
- **Skelett:** Ein Canvas über dem Kamerabild zeichnet Körperknochen und Hände. Bei breiten Kameraflächen (iPad hoch) wird das ganze Kamerabild mit `contain` gezeigt, damit keine Füße abgeschnitten werden. Die Zeichnung rechnet mit derselben Fläche.
- **3D-Figur:** Three.js baut die Figur aus weichen Kugeln und Zylindern. Brustkorb, Kopf, Arme, Hände mit Fingern, Beine und Füße folgen den geglätteten Weltpunkten. Ist einige Zeit weder Körper noch Hand im Bild, kehrt sie ruhig in die Standardhaltung zurück.
- **GPU zuerst:** Beide Tracker versuchen zuerst die GPU (Grafik-Chip). Wenn WebGL fehlt oder die GPU nicht klappt, nehmen sie die CPU (Prozessor). Der aktuelle Rechner steht oben in der Kopfzeile.
- **Lokale Dateien zuerst:** WASM und Modelle liegen im Projekt unter `public/mediapipe/wasm` und `public/models`. Fehlen sie, lädt die Seite automatisch eine Kopie von jsDelivr und Google Storage (CDN). Klappt das Handmodell nicht, läuft das Körpertracking weiter.
- **Alles im Browser:** Die Kamera läuft nur auf deinem Gerät. Es gibt keinen eigenen Server und keine Anmeldung.

## Aufnahme als JSON

Die letzte Aufnahme wird im Browser unter `koerperraum.aufnahme.v1` gespeichert. „JSON speichern“ lädt dieselben Daten als Datei herunter, zum Beispiel `koerperraum-aufnahme-2026-12-23-14-30.json`.

```json
{
  "format": "koerperraum-aufnahme",
  "version": 1,
  "createdAt": "2026-12-23T13:30:00.000Z",
  "durationMs": 3018,
  "fps": 11,
  "frames": [
    {
      "t": 0,
      "p": [0.51, 0.27, -0.42, 0.99, "… 33 mal x, y, z, Sichtbarkeit"],
      "w": [0.02, -0.71, -0.08, "… 33 mal x, y, z in Metern"]
    }
  ],
  "hands": [
    {
      "t": 0,
      "l": null,
      "r": {
        "p": [0.71, 0.47, 0.0, 1, "… 21 mal x, y, z, Sichtbarkeit"],
        "w": [0, 0, 0, "… 21 mal x, y, z in Metern, relativ zum Handgelenk"],
        "a": [0.64, -0.49, -0.19],
        "s": "estimated",
        "c": 0.68,
        "act": "hinter dem Rücken"
      }
    }
  ]
}
```

- `t` ist die Zeit in Millisekunden seit dem ersten erkannten Bild.
- `p` enthält die Bildpunkte: 33 Gruppen aus `x`, `y`, `z` und `visibility` (Sichtbarkeit von 0 bis 1).
- `w` enthält die Weltpunkte: 33 Gruppen aus `x`, `y`, `z` in Metern.
- `hands` ist optional und enthält die Handmessungen mit eigenem Zeitpunkt `t`: `l` für links, `r` für rechts (jeweils `null`, wenn die Hand fehlt). Pro Hand hat `p` 21 Gruppen aus `x`, `y`, `z` und Sichtbarkeit (84 Zahlen), `w` hat 21 Gruppen aus `x`, `y`, `z` in Metern relativ zum Handgelenk (63 Zahlen). Die Wiedergabe blendet auch zwischen zwei Handmessungen über.
- Zusätzliche Handfelder: `a` ist der Anker `[x, y, z]` in Metern (rohe MediaPipe-Welt, Handgelenk), `s` ist `"real"` oder `"estimated"`, `c` ist das Vertrauen von 0 bis 1, `act` ist der Aktivitätshinweis. Alle vier Felder sind optional. Fehlen sie, gilt die Hand als echt und sicher, und der Anker kommt aus dem Handgelenk der Pose. So bleiben alte Aufnahmen mit und ohne `hands` gültig.
- Die Wiedergabe spielt Zustand, Anker, Vertrauen und Hinweis mit ab: Geisterhände bleiben gelb und halbtransparent, echte Hände mint. Während der Aufnahme werden Hand-Schnappschüsse bei jeder echten Erkennung, bei jedem Zustandswechsel und bei bewegten Geisterhänden regelmäßig gespeichert.
- Alte Aufnahmen ohne `hands` bleiben gültig und werden weiter abgespielt. Die Wiedergabe blendet zwischen benachbarten Körperbildern über. Ist die Person kurz aus dem Bild gelaufen (Lücke über 300 ms), bleibt die Figur stehen, statt durch den Raum zu gleiten.

## Wenn etwas nicht klappt

Die Seite zeigt bei Kamera-Problemen eine klare Meldung im Kamerabereich:

- **„Kamera nicht erlaubt“**: Kamera im Browser erlauben und erneut auf „Kamera starten“ drücken. Auf dem iPad: Einstellungen → Apps → Safari → Kamera. In Chrome: Schloss-Symbol links in der Adressleiste → Kamera → Erlauben.
- **„Keine Kamera gefunden“**: Kamera anschließen oder ein Gerät mit Kamera benutzen.
- **„Kamera ist gerade belegt“**: Andere Kamera-App oder anderen Tab schließen.
- **„Sichere Verbindung nötig“**: Die Seite über `https` oder `localhost` öffnen.
- **„Bewegungsmodell nicht geladen“**: Internetverbindung prüfen und erneut versuchen.
- **„Kamera wurde getrennt“**: Kabel oder Verbindung prüfen und neu starten.

**Langsame GPU?** Hänge `?delegate=CPU` an die Adresse an, zum Beispiel `http://localhost:3000/?delegate=CPU`. Dann rechnen immer die Prozessoren. Das hilft, wenn ein Grafik-Chip von MediaPipe nicht richtig unterstützt wird.

## Getestet

Geprüft in einem Cloud-Chromium ohne echten Grafik-Chip. Als Kamera dienten künstliche Streams: das Ganzkörper-Testbild `pose.jpg` (Yoga-Pose, leicht gedreht und gezoomt) und das Hände-Testbild `woman_hands.jpg` (zwei offene Hände, leicht bewegt). Ein echtes iPad und eine echte Webcam standen hier nicht zur Verfügung.

- `npm run build` (TypeScript-Prüfung und Vite-Build) läuft durch.
- Seite laden: Körper- und Handmodell kommen lokal, Standardmodell „Ausgewogen“, GPU-Weg wird erkannt, mit `?delegate=CPU` läuft beides auf der CPU. Keine Fehler in der Browser-Konsole und keine fehlgeschlagenen Anfragen.
- Körper-Testbild: 33 von 33 Punkten, Skelett und 3D-Figur bewegen sich, eine Hand wird erkannt, im Kamerabild in Mint gezeichnet und an das rechte Handgelenk der Figur angehängt.
- Hände-Testbild ohne Körper: beide Hände werden erkannt, beide Fingerskelette im Kamerabild gezeichnet, die Hände an der 3D-Figur bewegt. Der Hinweis zeigt „2 Hände erkannt · Körper suchen …“.
- Spiegelung: Im Test lagen das linke Handgelenk der Figur bei negativem x (linke Bildseite) und das rechte bei positivem x (rechte Bildseite). Der rechte Zeigefinger zeigte vom Handgelenk nach rechts außen, passend zum gespiegelten Kamerabild. Das Kamerabild zeigte die rechte Hand auf der rechten Seite.
- Aufnahme mit Körper und Hand: 3-Sekunden-Aufnahme ergab 24 Körperbilder und 13 Handmessungen, 3,1 s lang, rund 61 KB JSON. Die Wiedergabe zeigte die Hand an der Figur. Die gespeicherte Hand hat 84 Bildwerte in `p` und 63 Weltwerte in `w`.
- JSON: Alte Aufnahme ohne `hands` wird geladen und abgespielt. Neue Aufnahme mit `hands` wird per „JSON laden“ importiert und mit Hand abgespielt. Eine Datei mit kaputten Handdaten wird mit „Diese Datei ist keine gültige Körperraum-Aufnahme.“ abgelehnt.
- Regler: Reaktion und Glättung ändern die Filterwerte sofort (Standard: minCutoff 4,25, beta 4,665; Maximum: minCutoff 6, beta 9; Minimum: minCutoff 1, beta 0,5). „Standard“ setzt auf 70/35 zurück.
- Modellwechsel im laufenden Betrieb: Schnell, Ausgewogen und Maximal laden jeweils mit Handmodell und erkennen weiter.
- Layouts: 1440 × 900 (Desktop, nebeneinander) und 820 × 1180 (iPad hoch, untereinander) passen ohne Scrollen, alle Knöpfe und Regler sind sichtbar.

- **Geisterhände mit synthetischen Pose-Daten (Node-Test):** Eine Hand hinter dem Rücken wird als `behindBack` erkannt, der Geist liegt etwa 0,17–0,19 m hinter der Körperebene nahe der Wirbelsäule, bei beiden Händen mit dem Hinweis „hinter dem Rücken verschränkt“. Tasche, außerhalb des Bildes, fehlender Ellbogen (verloren) und fehlende Handerkennung (verloren) werden unterschieden. Ruhiges Halten bleibt stabil (unter 2 cm pro Bild), ein Zielwechsel um etwa 0,3 m erzeugt keinen Sprung, und beim Auftauchen einer echten Hand startet die echte Hand innerhalb von 4 cm am Geist, überblendet in rund 0,24 s und springt nicht (unter 8 cm pro Bild). Bei 0°, 90°, 180° und 270° Drehung liegt der Geist jeweils hinter dem Körper. Ein/Aus schaltet die Schätzung sofort um.
- **Aufnahme mit Geisterhand (Node-Test und Browser):** Eine 3-Sekunden-Aufnahme mit `pose.jpg` (Hände werden nicht erkannt, Arme schon) speicherte 3 Körperbilder und 4 Hand-Schnappschüsse mit `s: "estimated"`, Anker `a`, Vertrauen `c` und `act`. Die Wiedergabe zeigte beide Hände als gelbe Geisterhände an der Figur. Eine alte Aufnahme ohne `a/s/c/act` wurde geladen und mit echten Händen am Pose-Handgelenk abgespielt. Ungültige Werte für `s`, `a` oder `c` werden abgelehnt.
- **Browser mit künstlichem Stream:** Mit `pose.jpg` wurden beide Hände als „Geschätzt“ (rund 68 %, Hinweis „ruhig“) angezeigt, die Statusanzeige stand im Kamerabild, die 3D-Figur zeigte `handModes: estimated`. Der Schalter „Hand schätzen“ aus schaltete auf „Verloren“ und entfernte die Geisterhände, ein wieder ein. Mit `woman_hands.jpg` wurden zwei echte Hände als „Sichtbar 100 %“ erkannt. Keine Fehler in der Konsole.
- **Layout mit neuer Anzeige und Schalter:** 1440 × 900, 820 × 1180 und 1180 × 820 ohne waagerechtes Scrollen; die Statusanzeige bleibt im Kamerabild, der Schalter passt in die bestehende Reglerzeile (Leiste auf dem iPad hoch weiterhin 184 px hoch).

**Tempo im Testbrowser:** Der Cloud-Browser rechnet ohne echten Grafik-Chip. Mit dem Prozessor und aktivem Handtracking erreichte die Seite etwa 8–10 Bilder/s bei „Schnell“ und „Ausgewogen“ (rund 48–80 ms pro Bild) und etwa 4 Bilder/s bei „Maximal“ (rund 180 ms pro Bild). Ohne Handtracking waren es vorher 12–18 Bilder/s bei „Schnell“ und „Ausgewogen“. Die Hand läuft dort nur alle zwei bis drei Bilder. Auf einem echten iPad oder Desktop mit Grafik-Chip sollte es deutlich schneller sein; das Ziel 30–60 Bilder/s konnte hier **nicht** bestätigt werden. Die Werte oben in der Seite zeigen es dir.

## Was du selbst testen musst

1. **Echte Kamera am Desktop:** Seite in Chrome öffnen, „Kamera starten“ drücken, Kamerafrage erlauben. Prüfen, ob Bilder pro Sekunde bei 30–60 liegen und ob die Zeit pro Bild klein bleibt.
2. **iPad Safari:** Seite über eine `https`-Adresse öffnen, Kamera erlauben und das Hochformat prüfen. Die Seite wurde hier nur in Chromium getestet, nicht auf einem echten iPad.
3. **Hände:** Beide Hände heben, Finger spreizen, eine Faust machen, eine Hand drehen. Prüfen, ob beide Fingerskelette im Bild sitzen und die Finger der 3D-Figur mitmachen. Prüfen, ob die Hände auch noch sichtbar sind, wenn sie aus dem Körperskelett herausragen.
4. **Spiegelbild:** Den rechten Arm heben. Die Figur soll den Arm auf der rechten Bildseite heben, genau wie im Kamerabild.
5. **Reaktion und Glättung:** Mit „Reaktion“ und „Glättung“ spielen. Schnelle Armbewegungen sollen direkt ankommen, im Stand soll nichts stark zittern.
6. **Ganzkörper:** Prüfen, ob Füße, Hände und Kopf im Bild bleiben. Auf dem iPad wird das ganze Bild gezeigt; auf dem Desktop wird bei hohen Flächen links und rechts etwas abgeschnitten.
7. **Aufnahme und JSON:** 3–8 Sekunden mit Handbewegung aufnehmen, Wiedergabe ansehen, „JSON speichern“ drücken und die Datei laden. Danach eine ältere Datei ohne `hands` testen, falls vorhanden.
8. **Geisterhand auf dem iPad:** Hände hinter dem Rücken verschränken oder in die Hosentasche stecken und von vorn, von der Seite und von hinten filmen. Prüfen, ob die gelbe gestrichelte Hand im Kamerabild und die halbtransparente Geisterhand an der Figur plausibel sitzen und sich mitdrehen. Dann eine Hand wieder hervorholen: Sie soll weich und ohne Sprung von Gelb auf Mint wechseln. Prüfen, ob Statusanzeige, Prozentwert und Hinweis gut lesbar sind und ob „Hand schätzen“ die Geisterhände sofort ein- und ausschaltet.
9. **Geisterhand aufnehmen:** Eine Aufnahme mit verdeckter Hand machen und abspielen. Die Geisterhand soll auch in der Wiedergabe gelb bleiben. Eine ältere Aufnahme ohne neue Handfelder soll weiter funktionieren.

## Projektdateien

- `index.html` – Aufbau der Seite mit deutschen Texten
- `src/main.ts` – Einstieg: Kamera, Verarbeitungsschleife, Aufnahme, Wiedergabe, Ereignisse
- `src/appCore.ts` – Zustand der Seite, Seitenelemente, Anzeige-Logik (Status, Meldungen, Regler) und Handzuordnung
- `src/styles.css` – Gestaltung und responsive Layouts
- `src/tracking/poseTracker.ts` – MediaPipe für Körper und Hände laden, GPU/CPU und CDN-Rückfall
- `src/tracking/oneEuroFilter.ts` – Glättung für Körper und Hände, Umrechnung der Regler
- `src/tracking/skeleton.ts` – Körper- und Hand-Skelett zeichnen, echte Hände mint, Geisterhände gelb gestrichelt
- `src/tracking/handEstimator.ts` – verdeckte Hände aus der Pose schätzen, weich halten und überblenden
- `src/stage/Stage3D.ts` – gespiegelte 3D-Figur mit Fingern und Geisterhänden aus Three.js
- `src/recording.ts` – JSON-Format mit Handdaten, Speichern, Prüfen und Abspielen
- `src/types.ts` – Typen für Körper- und Handpunkte
- `scripts/fetch-mediapipe.mjs` – holt WASM und Modelle nach `public/` (nicht im Repo)
- `public/models` – die drei Körpermodelle und `hand_landmarker.task` (entstehen beim Build)
- `public/mediapipe/wasm` – WASM-Dateien für MediaPipe (entstehen beim Build)
- `netlify.toml` – Build-Befehl, Publish-Ordner, Node-Version und Kopffelder für Netlify

## Datenschutz

Kamerabilder werden nur im Browser verarbeitet und nicht an einen eigenen Server geschickt. Die Modelldateien liegen im Projekt. Nur wenn diese Dateien fehlen, lädt die Seite sie von jsDelivr und Google Storage. Die Aufnahme bleibt im Browser-Speicher, bis du sie löschst oder der Browser-Speicher geleert wird.
