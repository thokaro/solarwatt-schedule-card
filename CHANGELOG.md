# Changelog

## 2026.12.0 · 2026-12-20

- Edit battery, wallbox and smart plug schedules from one dashboard card. Select a Home Assistant device or pin the card to one device.
- Review a whole week, copy a day, remove a time slot or clear the draft. Portal writes require confirmation for the selected device.
- Enter times with hour and minute fields like in Home Assistant or pick them from the clock. An end time of 24:00 ends the day.
- Compare a pending edit with the portal if a response is delayed. Keep other edits available for review without repeating the write.
- Show setup instructions when SOLARWATT Manager or its schedule actions are missing.
- Try the card in German or English with local sample data.

Portal mode requires SOLARWATT Manager with schedule actions, planned for 2026.12.1. Install the integration first. The dashboard module is `solarwatt-schedule-card.js`.
