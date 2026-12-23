# <img src="https://raw.githubusercontent.com/thokaro/solarwatt-schedule-card/main/brand/icon.png" width="36" height="36" alt=""> SOLARWATT Schedule Card

[Deutsche Anleitung](README.de.md) · [SOLARWATT Manager integration](https://github.com/thokaro/solarwatt-manager-homeassistant)

Edit a weekly schedule for a battery, wallbox or smart plug on a Home Assistant dashboard. Select a day, adjust time slots, copy the day to other weekdays or clear the whole week. The card checks for overlaps and keeps your draft if the portal schedule changes while you edit.

For real devices, configure the [SOLARWATT Manager integration](https://github.com/thokaro/solarwatt-manager-homeassistant) with portal access and schedule actions. Use Manager **2026.12.1** or later. The browser demo runs independently.

<img src="docs/schedule-en.png" width="600" alt="Battery schedule with morning charging and evening charge holds on weekdays. The editor shows two Monday time slots.">

## Installation

### Marketplace on Home Assistant 2026.11 and later

1. As an administrator, open **Settings → Marketplace → Add from link**.
2. Enter `https://github.com/thokaro/solarwatt-schedule-card` and select **Add**. Choose **Dashboard** if prompted for a type.
3. Open **SOLARWATT Schedule Card**, select **Install** and reload your browser. If you manage dashboard resources in YAML, add the resource shown in the installation dialog.
4. Edit your dashboard, select **Add card → Manual** and paste one of the examples below.

[Marketplace installation details](https://www.home-assistant.io/integrations/marketplace/#custom-repositories)

### HACS on Home Assistant 2026.10 and earlier

In HACS, add the same GitHub link as a **Dashboard** [custom repository](https://www.hacs.xyz/docs/faq/custom_repositories/). Download the card and reload your browser.

### Manual installation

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

Battery slots support charging and holding the current charge. Wallboxes and plugs use `ON`. A gap in the schedule does not imply a particular device state. Split overnight periods across two days. Enter 24:00 as the end time for the end of the selected day.

Type any minute for battery schedules. The minute arrow keys jump to the next or previous quarter hour. Wallboxes and plugs keep one-minute steps.

**Overlapping time slots in the portal** lists battery slots with the same start and mode but different end times. While confirmation is pending, check the portal schedule without sending another change. Once unlocked, select the affected day and remove or adjust the unwanted slot. Check the entire week before saving.

With **Manager 2026.12.2** or later, **Automatic time slots** shows times controlled by optimization. They are read-only and separate from your own week. Copying a day or clearing the week only affects your slots.

**Clear week** empties the draft. The card sends the reset request only after you select **Save changes** and confirm the device. If confirmation is pending, use **Check portal schedule**. This only reads the schedule. If the check fails, the open card keeps your draft.

When the selected device’s **Diagnostics → Schedule** sensor reports a changed week, the open card reads it again unless you are editing a new draft. From Manager 2026.12.2, a pending write blocks further edits to that device, including from another dashboard or automation. The card keeps your draft and compares it with the next portal reading. Wait for the Manager to confirm before making other changes in the portal. See [how confirmation works](https://github.com/thokaro/solarwatt-manager-homeassistant/blob/main/docs/schedules.md#check-a-delayed-battery-update).

If confirmation is delayed, select **Check portal schedule** and compare the result with **Last schedule sent** under **Diagnostics → Schedule**. With Manager 2026.12.2, **Release lock** asks for confirmation before ending the local check for that specific change. The card reads the week again and keeps any differing draft without resending it. **The portal may still apply the earlier change.**

**⚠️ Check the full battery schedule after resetting.** In one Battery vision three test, Home Assistant first saw an empty user schedule **4 hours, 11 minutes and 44 seconds** after the reset. This delay can vary. Previously cleared slots may reappear. [Discussion #25](https://github.com/thokaro/solarwatt-manager-homeassistant/discussions/25)

The optional local test integration uses `demo: server`. It stores sample weeks in Home Assistant and loads the card automatically. Avoid registering another copy of the module while that integration is active.

## Development

Use Node.js 22.19 or later, npm and Google Chrome for the browser tests.

```sh
npm ci
npm test
```

The build produces the HACS module in `dist/solarwatt-schedule-card.js` and self-contained previews in `dist/demo-de.html` and `dist/demo-en.html`. Commit the rebuilt module alongside source changes.

[Apache License 2.0](LICENSE)
