# Changelog

## 2026.12.2 · 2026-12-23

### 🔄 Waiting for the Manager

- Accept minute-precise battery times and use quarter-hour shortcuts on the minute arrow keys.
- Show overlapping battery slots reported by the Manager alongside a pending draft. Require a conflict-free week before saving.
- Let users release a specific pending check after a warning. Read the portal again and preserve any differing draft without automatically saving it.
- Show pending confirmation across dashboards with Manager 2026.12.2. Keep the draft and allow manual checks without sending another change.
- Show optimization-controlled slots in a separate read-only section. Only user slots can be edited, copied or cleared.

## 2026.12.1 · 2026-12-20

### 🕒 Time slots and portal confirmation

- Switch days with one click even when the hour or minute field still has focus.
- Open the start-time picker with the clock button. Only the Remove button deletes the selected slot from the draft.
- Keep the draft visible when a portal check fails. Show pending confirmations separately and prevent duplicate submissions while waiting.
- Recheck the selected device’s schedule when its Home Assistant schedule sensor reports a change. Leave unsent edits untouched.

## 2026.12.0 · 2026-12-20

- Edit battery, wallbox and smart plug schedules from one dashboard card. Select a Home Assistant device or pin the card to one device.
- Review a whole week, copy a day, remove a time slot or clear the draft. Portal writes require confirmation for the selected device.
- Enter times with hour and minute fields like in Home Assistant or pick them from the clock. An end time of 24:00 ends the day.
- Compare a pending edit with the portal if a response is delayed. Keep other edits available for review without repeating the write.
- Show setup instructions when SOLARWATT Manager or its schedule actions are missing.
- Try the card in German or English with local sample data.

Portal mode requires SOLARWATT Manager with schedule actions, planned for 2026.12.1. Install the integration first. The dashboard module is `solarwatt-schedule-card.js`.
