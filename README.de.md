# <img src="https://raw.githubusercontent.com/thokaro/solarwatt-schedule-card/main/brand/icon.png" width="36" height="36" alt=""> SOLARWATT Schedule Card

Mit der Karte bearbeitest du die Wochenpläne von Batterien, Wallboxen und Plugs direkt im Home-Assistant-Dashboard. Du kannst Zeitfenster anlegen, einen Tagesplan auf mehrere Wochentage kopieren oder die ganze Woche zurücksetzen. Die Karte prüft Überschneidungen und behält deinen Entwurf, wenn sich der Portalstand zwischenzeitlich ändert.

Für echte Geräte brauchst du die [SOLARWATT-Manager-Integration](https://github.com/thokaro/solarwatt-manager-homeassistant) mit Portalzugang und Zeitplanaktionen. Verwende Manager **2026.12.1** oder neuer. Die Browserdemo läuft ohne Integration.

<img src="docs/schedule-de.png" width="600" alt="Batterie mit Ladezeiten am Morgen und gehaltenem Ladezustand am Abend. Unter der Woche sind zwei Zeitfenster ausgewählt.">

## Installation

### Marketplace ab Home Assistant 2026.11

1. Öffne als Administrator **Einstellungen → Marketplace → Über Link hinzufügen**.
2. Gib `https://github.com/thokaro/solarwatt-schedule-card` ein und wähle **Hinzufügen**. Falls Home Assistant nach dem Typ fragt, wähle **Dashboard**.
3. Öffne **SOLARWATT Schedule Card**, wähle **Installieren** und lade den Browser neu. Bei über YAML verwalteten Ressourcen übernimm den im Installationsdialog angezeigten Eintrag.
4. Bearbeite dein Dashboard und wähle **Karte hinzufügen → Manuell**. Verwende eines der Beispiele unten.

[Weitere Hinweise zum Marketplace](https://www.home-assistant.io/integrations/marketplace/#custom-repositories)

### HACS bis Home Assistant 2026.10

Füge in HACS unter **⋮ → Benutzerdefinierte Repositories** denselben GitHub-Link als **Dashboard** hinzu. Lade die Karte herunter und aktualisiere die Browserseite.

### Manuelle Installation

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

Für Batterien stehen „Laden“ und „Ladezustand halten“ zur Verfügung. Wallboxen und Plugs verwenden `ON`. Außerhalb eines Zeitfensters gibt die Karte keinen Schaltzustand vor. Teile Zeiträume über Mitternacht auf zwei Tage auf. Als Endzeit steht 24:00 für das Ende des gewählten Tages.

Du kannst Batteriezeiten minutengenau eingeben. Mit den Pfeiltasten springst du im Minutenfeld zur nächsten oder vorherigen Viertelstunde. Bei Wallboxen und Plugs ändern die Pfeiltasten die Zeit um eine Minute.

Unter **Überlappende Zeitfenster im Portal** siehst du Batteriezeiten mit gleichem Beginn und gleicher Betriebsart, aber unterschiedlichem Ende. Solange die Bestätigung aussteht, kannst du mit **Portalstand prüfen** die Woche erneut lesen. Sobald die Sperre aufgehoben ist, wähle den betroffenen Tag und entferne oder korrigiere den unerwünschten Eintrag. Prüfe die ganze Woche vor dem Speichern.

Mit **Manager 2026.12.2** oder neuer zeigt die Karte **Automatische Zeitfenster** separat an. Diese Zeiten steuert die Optimierung. Du kannst sie hier nur ansehen. Beim Kopieren und Zurücksetzen änderst du ausschließlich deine eigenen Zeitfenster.

**Woche zurücksetzen** leert zuerst den Entwurf. Erst nach **Änderungen speichern** und der Bestätigung für das gewählte Gerät sendet die Karte den Löschauftrag. Wenn die Bestätigung aussteht, nutze **Portalstand prüfen**. Dabei wird nur gelesen. Schlägt die Prüfung fehl, bleibt der Entwurf in der geöffneten Karte erhalten.

Ändert sich der Wochenplan unter **Diagnose → Zeitplan**, liest die geöffnete Karte den Plan des ausgewählten Geräts erneut, sofern du gerade keine neuen Änderungen bearbeitest. Ab Manager 2026.12.2 sind weitere Zeitplanänderungen für das betroffene Gerät gesperrt, solange die Bestätigung aussteht. Das gilt auch für andere Karten und Automationen. Die Karte behält deinen Entwurf und vergleicht ihn beim nächsten Abruf mit dem Portalstand. Warte auch im SOLARWATT Portal auf die Bestätigung, bevor du erneut etwas änderst.

Bleibt die Bestätigung aus, wähle **Portalstand prüfen** und vergleiche unter **Diagnose → Zeitplan** den Portalstand mit **Zuletzt gesendeter Zeitplan**. Mit **Sperre aufheben** und der anschließenden Bestätigung beendest du die lokale Prüfung für diesen Auftrag. Die Karte liest danach die Woche erneut. Sie sendet den Entwurf nicht automatisch. **Der frühere Auftrag kann im Portal weiterhin wirksam werden.**

**⚠️ Prüfe nach einem Reset den gesamten Batteriezeitplan.** In einem Test mit der Battery vision three hat Home Assistant den leeren Zeitplan erstmals **4 Stunden, 11 Minuten und 44 Sekunden** nach dem Zurücksetzen erkannt. Die Wartezeit kann variieren. Bereits gelöschte Zeiten können wieder auftauchen. [Diskussion #25](https://github.com/thokaro/solarwatt-manager-homeassistant/discussions/25)

Die optionale Testintegration nutzt `demo: server`. Sie speichert Testpläne lokal in Home Assistant und lädt die Karte automatisch. Binde dabei keine zweite Kopie der Karte ein.
