# <img src="https://raw.githubusercontent.com/thokaro/solarwatt-schedule-card/main/brand/icon.png" width="36" height="36" alt=""> SOLARWATT Schedule Card

[Deutsche Anleitung](README.de.md) · [SOLARWATT Manager integration](https://github.com/thokaro/solarwatt-manager-homeassistant)

Edit a weekly schedule for a battery, wallbox or smart plug on a Home Assistant dashboard. Select a day, adjust time slots, copy the day to other weekdays or clear the whole week. The card checks for overlaps and keeps your draft if the portal schedule changes while you edit.

**Development preview.** The browser demo runs independently. Live schedules require a build of SOLARWATT Manager with the schedule actions listed below. The portal connection has been tested with simulated responses. Verify the displayed week against your portal before saving.

## Installation

In HACS, add this [custom repository](https://www.hacs.xyz/docs/faq/custom_repositories/) as a **Dashboard** repository and download **SOLARWATT Schedule Card**.

```text
https://github.com/thokaro/solarwatt-schedule-card
```

For manual installation, copy [solarwatt-schedule-card.js](https://raw.githubusercontent.com/thokaro/solarwatt-schedule-card/main/dist/solarwatt-schedule-card.js) to `/config/www/` and register `/local/solarwatt-schedule-card.js` as a JavaScript module in your dashboard resources. Use only one installation method. Reload the browser after installation.

## Try it locally

Add a manual card to a dashboard and paste this YAML.

```yaml
type: custom:solarwatt-schedule-card
demo: true
```

This mode uses sample data. Changes disappear when you reload the page. Optionally add `demo_device: wallbox` or `demo_device: plug` to change the initial example. The default is `battery`. The card follows Home Assistant's language. Set `language: de` or `language: en` to override it.

## Connect to SOLARWATT Manager

```yaml
type: custom:solarwatt-schedule-card
```

**Saving in portal mode can affect real devices.** The card lists eligible Home Assistant devices automatically. Optionally set `device_id` to a single Home Assistant device registry ID. Portal credentials stay in the integration.

| Manager action | Purpose |
| --- | --- |
| `solarwatt_manager.list_schedule_devices` | Find selected batteries, wallboxes and plugs |
| `solarwatt_manager.get_schedule` | Read a week and its current revision |
| `solarwatt_manager.set_schedule` | Submit changed days and verify the resulting week |

If the save confirmation is lost, the card compares the entire week with the draft. When all times and modes match, it adopts the latest portal state and its editing permissions without repeating the write.

Battery slots support charging and holding the current charge. Wallboxes and plugs use `ON`. A gap in the schedule does not imply a particular device state. Split overnight periods across two days. The end time 00:00 means the end of the selected day.

The optional local test integration uses `demo: server`. It stores sample weeks in Home Assistant and loads the card automatically. Avoid registering another copy of the module while that integration is active.

## Development

Use Node.js 22.19 or later, npm and Google Chrome for the browser tests.

```sh
npm ci
npm test
```

The build produces the HACS module in `dist/solarwatt-schedule-card.js` and self-contained previews in `dist/demo-de.html` and `dist/demo-en.html`. Commit the rebuilt module alongside source changes.

[Apache License 2.0](LICENSE)
