# <img src="https://raw.githubusercontent.com/thokaro/solarwatt-schedule-card/main/brand/icon.png" width="36" height="36" alt=""> SOLARWATT Schedule Card

Mit der Karte bearbeitest du die Wochenpläne von Batterien, Wallboxen und Plugs direkt im Home-Assistant-Dashboard. Du kannst Zeitfenster anlegen, einen Tagesplan auf mehrere Wochentage kopieren oder die ganze Woche zurücksetzen. Die Karte prüft Überschneidungen und behält deinen Entwurf, wenn sich der Portalstand zwischenzeitlich ändert.

**Entwicklungsvorschau.** Die Browserdemo funktioniert eigenständig. Für echte Zeitpläne brauchst du eine Version der [SOLARWATT-Manager-Integration](https://github.com/thokaro/solarwatt-manager-homeassistant) mit den drei unten genannten Aktionen. Die Anbindung wurde mit simulierten Portalantworten getestet. Vergleiche den angezeigten Plan vor dem ersten Speichern mit dem Portal.

## Installation

Öffne in HACS das Menü **⋮ → Benutzerdefinierte Repositories**. Füge die folgende Adresse als Typ **Dashboard** hinzu und lade **SOLARWATT Schedule Card** herunter.

```text
https://github.com/thokaro/solarwatt-schedule-card
```

Für die manuelle Installation kopiere [solarwatt-schedule-card.js](https://raw.githubusercontent.com/thokaro/solarwatt-schedule-card/main/dist/solarwatt-schedule-card.js) nach `/config/www/` und füge `/local/solarwatt-schedule-card.js` als JavaScript-Modul unter den Dashboard-Ressourcen hinzu. Verwende nur eine Installationsart. Lade die Browserseite anschließend vollständig neu.

## Mit Beispieldaten testen

Füge dem Dashboard eine manuelle Karte hinzu.

```yaml
type: custom:solarwatt-schedule-card
demo: true
```

Die Browserdemo beginnt nach jedem Neuladen mit den Beispielplänen. Über `demo_device: wallbox` oder `demo_device: plug` änderst du das Startgerät. Die Voreinstellung ist `battery`. Die Sprache richtet sich nach Home Assistant. Mit `language: de` oder `language: en` kannst du sie festlegen.

## Mit dem Portal verbinden

```yaml
type: custom:solarwatt-schedule-card
```

**Das Speichern im Portalbetrieb kann echte Geräte steuern.** Die Karte übernimmt die in Home Assistant ausgewählten Geräte automatisch. Optional beschränkt `device_id` die Auswahl auf ein Gerät aus dem HA-Geräteregister. Die Portalzugangsdaten bleiben in der Integration.

Die Integration benötigt die Aktionen `solarwatt_manager.list_schedule_devices`, `solarwatt_manager.get_schedule` und `solarwatt_manager.set_schedule`. Sie prüft vor der Übertragung den geladenen Stand und liest anschließend die Woche erneut ein. Fehlt die Bestätigung, vergleicht die Karte alle sieben Tage mit dem Entwurf. Stimmen die Zeiten und Betriebsarten überein, übernimmt sie den Portalstand ohne erneutes Speichern. Ein Schreibschutz bleibt erhalten.

Für Batterien stehen „Laden“ und „Ladezustand halten“ zur Verfügung. Wallboxen und Plugs verwenden `ON`. Außerhalb eines Zeitfensters gibt die Karte keinen Schaltzustand vor. Teile Zeiträume über Mitternacht auf zwei Tage auf. Als Endzeit bedeutet 00:00 das Ende des gewählten Tages.

Die optionale Testintegration nutzt `demo: server`. Sie speichert Testpläne lokal in Home Assistant und lädt die Karte automatisch. Binde dabei keine zweite Kopie der Karte ein.
