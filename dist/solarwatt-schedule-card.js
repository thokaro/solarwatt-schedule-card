(() => {
  // src/schedule.js
  var DAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"];
  var CHARGE = "BATTERY_CHARGE";
  var HOLD = "BATTERY_HOLD_CURRENT_SOC";
  var PROFILES = {
    battery: { id: "demo", modes: [HOLD, CHARGE] },
    wallbox: { id: "wallbox", modes: ["ON"] },
    plug: { id: "plug", modes: ["ON"] }
  };
  function minutes(time) {
    if (time === "24:00") return 1440;
    if (typeof time !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return NaN;
    return Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
  }
  function validate(slots, profile = "battery", allowSameStart = false) {
    if (!Array.isArray(slots)) return "invalid";
    let previous;
    let overlap = false;
    for (const slot of sorted(slots)) {
      if (!slot || !PROFILES[profile].modes.includes(slot.mode)) return "invalid";
      if (!(minutes(slot.start) < minutes(slot.end))) return "timeError";
      if (previous && minutes(slot.start) < minutes(previous.end)) {
        if (!allowSameStart || profile !== "battery" || previous.start !== slot.start || previous.mode !== slot.mode || previous.end === slot.end) return "overlap";
        overlap = true;
      }
      previous = slot;
    }
    return allowSameStart && !overlap ? "invalid" : null;
  }
  function sorted(slots) {
    return [...slots].sort((a, b) => minutes(a?.start) - minutes(b?.start) || minutes(a?.end) - minutes(b?.end));
  }
  function changes(before, after) {
    const result = {};
    for (const day of DAYS) {
      const a = sorted(before[day]);
      const b = sorted(after[day]);
      if (a.length !== b.length || b.some((slot, i) => slot.start !== a[i].start || slot.end !== a[i].end || slot.mode !== a[i].mode)) {
        result[day] = b;
      }
    }
    return result;
  }
  function freeSlot(slots, profile = "battery") {
    if (validate(slots, profile)) return null;
    let start = 0;
    for (const slot of [...sorted(slots), { start: "24:00" }]) {
      const end = minutes(slot.start);
      if (end > start) {
        const format = (n) => String(Math.floor(n / 60)).padStart(2, "0") + ":" + String(n % 60).padStart(2, "0");
        return { start: format(start), end: format(Math.min(end, start + 60)), mode: PROFILES[profile].modes[0] };
      }
      start = minutes(slot.end);
    }
    return null;
  }
  function validWeek(days, profile, overlapDays = []) {
    return days && Object.keys(days).length === 7 && DAYS.every((day) => !validate(days[day], profile, overlapDays.includes(day)) && days[day].every((slot) => Object.keys(slot).every((key) => ["start", "end", "mode"].includes(key))));
  }
  function snapshot(response, device, profile = "battery") {
    if (response?.device_id !== device || typeof response.revision !== "string" || !response.revision.trim() || typeof response.editable !== "boolean" || response.pending !== void 0 && typeof response.pending !== "boolean" || response.pending_id !== void 0 && (response.pending !== true || typeof response.pending_id !== "string" || !response.pending_id.trim()) || response.automatic_days !== void 0 && !validWeek(response.automatic_days, profile) || response.overlap_days !== void 0 && (!Array.isArray(response.overlap_days) || !response.overlap_days.length || !response.overlap_days.every((day) => DAYS.includes(day)) || new Set(response.overlap_days).size !== response.overlap_days.length) || !validWeek(response.days, profile, response.overlap_days)) {
      throw new Error("invalid");
    }
    return structuredClone(response);
  }
  async function discover(hass, live = false) {
    const { response } = await hass.callWS({
      type: "call_service",
      domain: live ? "solarwatt_manager" : "solarwatt_schedule_demo",
      service: "list_schedule_devices",
      service_data: {},
      return_response: true
    });
    const devices = response?.devices;
    if (typeof response?.configured !== "boolean" || !Array.isArray(devices) || devices.some((d) => !d || typeof d.id !== "string" || !d.id.trim() || typeof d.name !== "string" || typeof d.profile !== "string" || !Object.hasOwn(PROFILES, d.profile)) || new Set(devices.map((d) => d.id)).size !== devices.length) throw new Error("invalid");
    return live || response.configured ? devices : null;
  }
  async function request(callWS, device, data, demoScenario = null, profile = "battery") {
    const serverDemo = demoScenario !== null;
    const registered = serverDemo && device !== PROFILES[profile].id;
    const generic = !serverDemo || registered || profile !== "battery";
    const service = generic ? "schedule" : "battery_schedule";
    const { response } = await callWS({
      type: "call_service",
      domain: serverDemo ? "solarwatt_schedule_demo" : "solarwatt_manager",
      service: (data ? "set_" : "get_") + service,
      ...serverDemo ? {} : { target: { device_id: device } },
      service_data: {
        ...data,
        ...serverDemo && generic ? { device: profile } : {},
        ...registered ? { registry_id: device } : {},
        ...serverDemo && data ? { scenario: demoScenario } : {}
      },
      return_response: true
    });
    return snapshot(response, device, profile);
  }
  function verified(response, draft) {
    return response.confirmed === true && !Object.keys(changes(response.days, draft)).length;
  }

  // src/demo.js
  function initial(device) {
    const slots = device === "wallbox" ? [{ start: "02:00", end: "03:00", mode: "ON" }] : device === "plug" ? [{ start: "04:15", end: "07:15", mode: "ON" }] : [
      { start: "01:00", end: "05:00", mode: HOLD },
      { start: "05:00", end: "06:00", mode: CHARGE }
    ];
    return {
      version: 1,
      days: Object.fromEntries(DAYS.map((day, i) => [day, i < 5 ? structuredClone(slots) : []]))
    };
  }
  function createDemo() {
    const schedules = /* @__PURE__ */ new Map();
    let mode = "normal";
    return {
      setScenario(value) {
        mode = value;
      },
      async callWS(message) {
        const device_id = message.target.device_id;
        if (!schedules.has(device_id)) schedules.set(device_id, initial(device_id));
        const schedule = schedules.get(device_id);
        const { days } = schedule;
        const write = message.service.startsWith("set_");
        const { revision, changes: changes2 } = message.service_data;
        await new Promise((resolve) => setTimeout(resolve, write ? 550 : 70));
        if (write) {
          if (mode === "conflict") {
            const conflictMode = PROFILES[device_id]?.modes?.[0] ?? HOLD;
            days.sunday = days.sunday.length ? [] : [{ start: "13:00", end: "14:00", mode: conflictMode }];
            schedule.version++;
          }
          if (revision !== String(schedule.version)) throw new Error("conflict");
          if (mode !== "unconfirmed") {
            Object.assign(days, structuredClone(changes2));
            schedule.version++;
          }
        }
        return { response: {
          device_id,
          revision: String(schedule.version),
          editable: true,
          days: structuredClone(days),
          ...write ? { confirmed: mode !== "unconfirmed" } : {}
        } };
      }
    };
  }

  // src/translations/de.json
  var de_default = {
    title: "Zeitpl\xE4ne",
    live: "SOLARWATT Manager \xB7 Portal",
    saveLive: "\xC4nderungen f\xFCr dieses Ger\xE4t ins Portal \xFCbertragen?",
    clearLive: "Alle eigenen Zeitfenster f\xFCr dieses Ger\xE4t l\xF6schen? Automatische Zeitfenster bleiben erhalten.",
    send: "Im Portal speichern",
    device: "Demoger\xE4t",
    battery: "Batterie",
    wallbox: "Wallbox",
    plug: "Plug (Steckdose)",
    enableCharging: "Laden freigeben",
    on: "Einschalten",
    switchHint: "Vor dem Ger\xE4tewechsel \xC4nderungen speichern oder verwerfen.",
    serverDemo: "SOLARWATT \xB7 Demo in Home Assistant",
    demoSaved: "Demo-Zeitplan in Home Assistant gespeichert",
    demo: "Interaktive Demo",
    week: "Wochen\xFCbersicht",
    charge: "Laden",
    hold: "Ladezustand halten",
    idle: "Kein Zeitfenster",
    copy: "Auf andere Tage kopieren",
    add: "Zeitfenster hinzuf\xFCgen",
    remove: "Entfernen",
    start: "Von",
    end: "Bis",
    hour: "Stunde",
    minute: "Minute",
    mode: "Betriebsart",
    cancel: "Abbrechen",
    replace: "Ausgew\xE4hlte Tage ersetzen",
    copyHint: "Der Tagesplan ersetzt alle Zeitfenster der ausgew\xE4hlten Tage.",
    save: "\xC4nderungen speichern",
    reset: "Woche zur\xFCcksetzen",
    discard: "Verwerfen",
    refresh: "Neu laden",
    empty: "F\xFCr diesen Tag sind keine Zeitfenster geplant.",
    loading: "Zeitplan wird geladen \u2026",
    ready: "Zeitplan geladen",
    editing: "Ungespeicherte \xC4nderungen",
    saving: "\xDCbernahme wird gepr\xFCft \u2026",
    saved: "Zeitplan best\xE4tigt",
    matched: "Der Portalplan entspricht deinem Entwurf.",
    matchedReadOnly: "Der Portalplan entspricht deinem Entwurf. Er kann nur angezeigt werden.",
    simulated: "\xDCbernahme best\xE4tigt (simuliert)",
    invalid: "Der Zeitplan enth\xE4lt unbekannte oder unvollst\xE4ndige Daten. Speichern ist gesperrt.",
    updateDemo: "F\xFCr Wallbox und Plug bitte die vollst\xE4ndige SOLARWATT Schedule Demo ab Version 0.2.0 installieren und Home Assistant neu starten.",
    managerMissing: "SOLARWATT Manager ist nicht verf\xFCgbar. Installiere oder aktiviere die Integration ab Version 2026.12.1 und richte den Portalzugang ein. F\xFCr Beispieldaten nutze demo: true.",
    managerUpdate: "Die Zeitplanaktionen fehlen. Aktualisiere SOLARWATT Manager auf mindestens 2026.12.1, starte Home Assistant neu und lade die Karte erneut.",
    readError: "Abruf fehlgeschlagen. Bitte erneut laden.",
    timeError: "Die Endzeit muss nach der Startzeit liegen.",
    overlap: "Zeitfenster d\xFCrfen sich nicht \xFCberschneiden.",
    conflict: "Der Portalplan hat sich ge\xE4ndert. Dein Entwurf bleibt erhalten. Pr\xFCfe die abweichenden Tage, bevor du den Portalstand \xFCbernimmst.",
    pending: "\xC4nderung gesendet. Die Best\xE4tigung des Managers steht noch aus. Mit \u201EPortalstand pr\xFCfen\u201C liest du die Woche erneut, ohne sie zu senden.",
    unconfirmed: "\xDCbernahme nicht best\xE4tigt. Dein Entwurf bleibt erhalten. Bitte pr\xFCfe den Portalstand.",
    readOnly: "Dieser Zeitplan kann nur angezeigt werden.",
    clear: "Alle Zeitfenster dieser Woche l\xF6schen?",
    clearYes: "Woche leeren",
    discardAsk: "Alle ungespeicherten \xC4nderungen verwerfen?",
    applyRemote: "Portalstand \xFCbernehmen",
    remote: "Portal",
    draft: "Entwurf",
    scenario: "Demo beim Speichern",
    normal: "Erfolgreiche \xDCbernahme",
    fakeConflict: "Portal \xE4ndert Sonntag",
    fakeUnconfirmed: "Best\xE4tigung bleibt aus",
    config: "Bitte die Ger\xE4tekonfiguration und den Demomodus pr\xFCfen.",
    changed: "Ge\xE4ndert",
    demoNote: "Die Demo verwendet Beispieldaten. \xC4nderungen bleiben nur bis zum Neuladen der Seite erhalten.",
    check: "Portalstand pr\xFCfen",
    recheck: "Der Portalstand konnte nicht gepr\xFCft werden. Dein Entwurf bleibt erhalten. Versuche es sp\xE4ter \xFCber \u201EPortalstand pr\xFCfen\u201C erneut.",
    haDevice: "Ger\xE4t aus Home Assistant",
    localOnly: "SOLARWATT \xB7 Demo mit lokalen Testpl\xE4nen. Keine Ger\xE4testeuerung.",
    noDevices: "Keine passende Batterie, Wallbox oder Steckdose gefunden. Pr\xFCfe die Ger\xE4teauswahl im SOLARWATT Manager und lade die Liste neu.",
    deviceMissing: "Das Ger\xE4t ist nicht mehr verf\xFCgbar. Dein Entwurf bleibt erhalten. Pr\xFCfe die Ger\xE4teauswahl oder verwirf den Entwurf zum Neuladen.",
    automatic: "Automatische Zeitfenster",
    automaticHint: "Die Optimierung steuert diese Zeiten. Du kannst sie hier nur ansehen.",
    devicePending: "Die Best\xE4tigung einer fr\xFCheren \xC4nderung steht noch aus. Weitere \xC4nderungen sind gesperrt. Bitte pr\xFCfe den Portalstand.",
    userWeek: "Wochen\xFCbersicht \xB7 Eigene Zeitfenster",
    userEmpty: "F\xFCr diesen Tag hast du keine eigenen Zeitfenster geplant.",
    release: "Sperre aufheben",
    releaseAsk: "Nur die Sperre in Home Assistant aufheben? Der fr\xFChere Auftrag kann im Portal sp\xE4ter noch wirksam werden. Es wird nichts gesendet oder storniert.",
    releaseYes: "Lokale Sperre aufheben",
    releasing: "Lokale Sperre wird aufgehoben \u2026",
    released: "Lokale Sperre aufgehoben. Es wurde nichts erneut gesendet. Der fr\xFChere Auftrag kann noch wirksam werden.",
    releaseError: "Freigabe nicht best\xE4tigt. Bitte pr\xFCfe den Portalstand erneut.",
    blocked: "Dein Entwurf wurde nicht gesendet. Die Best\xE4tigung einer fr\xFCheren \xC4nderung steht noch aus. W\xE4hle \u201EPortalstand pr\xFCfen\u201C.",
    portalOverlap: "\xDCberlappende Zeitfenster im Portal"
  };

  // src/translations/en.json
  var en_default = {
    title: "Schedules",
    live: "SOLARWATT Manager \xB7 Portal",
    saveLive: "Send these changes to the portal for this device?",
    clearLive: "Clear your time slots for this device? Automatic time slots will stay in place.",
    send: "Save to portal",
    device: "Demo device",
    battery: "Battery",
    wallbox: "Wallbox",
    plug: "Smart plug",
    enableCharging: "Enable charging",
    on: "Switch on",
    switchHint: "Save or discard changes before switching devices.",
    serverDemo: "SOLARWATT \xB7 Home Assistant demo",
    demoSaved: "Demo schedule saved in Home Assistant",
    demo: "Interactive demo",
    week: "Weekly schedule",
    charge: "Charge",
    hold: "Hold current charge",
    idle: "No time slot",
    copy: "Copy to other days",
    add: "Add time slot",
    remove: "Remove",
    start: "Start",
    end: "End",
    hour: "Hour",
    minute: "Minute",
    mode: "Mode",
    cancel: "Cancel",
    replace: "Replace selected days",
    copyHint: "This schedule replaces all time slots on the selected days.",
    save: "Save changes",
    reset: "Clear week",
    discard: "Discard",
    refresh: "Refresh",
    empty: "No time slots scheduled for this day.",
    loading: "Loading schedule\u2026",
    ready: "Schedule loaded",
    editing: "Unsaved changes",
    saving: "Checking changes\u2026",
    saved: "Schedule confirmed",
    matched: "The portal schedule matches your draft.",
    matchedReadOnly: "The portal schedule matches your draft. It is read-only.",
    simulated: "Changes confirmed (simulated)",
    invalid: "Unknown or incomplete schedule data. Saving is disabled.",
    updateDemo: "For wallbox and plug schedules, install the full SOLARWATT Schedule Demo version 0.2.0 or later and restart Home Assistant.",
    managerMissing: "SOLARWATT Manager is unavailable. Install or enable version 2026.12.1 or later and configure portal access. For sample data, use demo: true.",
    managerUpdate: "Schedule actions are missing. Update SOLARWATT Manager to 2026.12.1 or later, restart Home Assistant and reload the card.",
    readError: "Unable to retrieve the schedule. Try refreshing.",
    timeError: "End time must be after start time.",
    overlap: "Time slots must not overlap.",
    conflict: "The portal schedule changed. Your draft is intact. Check the differing days before loading the portal version.",
    pending: "Change sent. Waiting for confirmation from the Manager. Use \u201CCheck portal schedule\u201D to read the week again without resending it.",
    unconfirmed: "Changes not confirmed. Your draft is intact. Check the portal schedule.",
    readOnly: "This schedule is read-only.",
    clear: "Delete all time slots for this week?",
    clearYes: "Clear week",
    discardAsk: "Discard all unsaved changes?",
    applyRemote: "Load portal version",
    remote: "Portal",
    draft: "Draft",
    scenario: "Simulate on save",
    normal: "Successful update",
    fakeConflict: "Portal changes Sunday",
    fakeUnconfirmed: "No confirmation",
    config: "Check the device configuration and demo mode.",
    changed: "Changed",
    demoNote: "This demo uses sample data. Changes last until the page is reloaded.",
    check: "Check portal schedule",
    recheck: "Could not check the portal schedule. Your draft is intact. Try \u201CCheck portal schedule\u201D again later.",
    haDevice: "Home Assistant device",
    localOnly: "SOLARWATT \xB7 Local demo schedules only. Devices are not controlled.",
    noDevices: "No matching batteries, wallboxes or smart plugs found. Check the SOLARWATT Manager device selection and refresh.",
    deviceMissing: "The device is unavailable. Your draft is intact. Check your devices or discard the draft to refresh.",
    automatic: "Automatic time slots",
    automaticHint: "The optimization controls these time slots. They are read-only here.",
    devicePending: "A previous change is awaiting confirmation. Further changes are locked. Check the portal schedule.",
    userWeek: "Weekly overview \xB7 Your time slots",
    userEmpty: "You have no time slots of your own on this day.",
    release: "Release lock",
    releaseAsk: "Release only the lock in Home Assistant? The portal may still apply the earlier change. Nothing will be sent or cancelled.",
    releaseYes: "Release local lock",
    releasing: "Releasing the local lock \u2026",
    released: "Local lock released. Nothing was resent. The portal may still apply the earlier change.",
    releaseError: "Lock release could not be confirmed. Check the portal schedule again.",
    blocked: "Your draft was not sent. A previous change is awaiting confirmation. Select \u201CCheck portal schedule\u201D.",
    portalOverlap: "Overlapping time slots in the portal"
  };

  // src/card.css
  var card_default = ':host {\n  display:block;\n  color:var(--primary-text-color,light-dark(#202124,#eee));\n  --sw-muted:var(--secondary-text-color,light-dark(#62686d,#b6bec3));\n  --sw-border:var(--divider-color,light-dark(#dce2e5,#43494b));\n  --sw-blue:var(--primary-color,light-dark(#007da7,#64ccfb));\n  --sw-charge:light-dark(#00866d,#62dcba);\n  --sw-hold:light-dark(#7053b1,#bda7fa);\n  --sw-error:var(--error-color,light-dark(#ae2820,#ffb4ab));\n  --sw-field:color-mix(in srgb,currentColor 3%,transparent);\n  --sw-tint:color-mix(in srgb,var(--sw-blue) 8%,transparent);\n  font:14px/1.45 var(--primary-font-family,system-ui,sans-serif);\n}\n* { box-sizing:border-box }\n[hidden] { display:none !important }\nha-card {\n  container-type:inline-size;\n  display:block;\n  background:var(--ha-card-background,var(--card-background-color,light-dark(white,#1d2022)));\n  border:var(--ha-card-border-width,1px) solid var(--sw-border);\n  border-radius:var(--ha-card-border-radius,16px);\n  padding:clamp(14px,3vw,24px);\n}\nh2,h3,p { margin:0 }\nh2 { font-size:21px; font-weight:600; line-height:1.3; letter-spacing:-.01em }\nh3 { font-size:15px; font-weight:600; letter-spacing:.005em }\nsmall,.muted,label { color:var(--sw-muted); font-size:13px }\n.row { display:flex; align-items:center; flex-wrap:wrap; gap:10px }\n.between { justify-content:space-between }\nheader,#picker { margin-bottom:18px }\nheader {\n  display:grid; grid-template-columns:auto minmax(0,1fr) auto;\n  grid-template-areas:"brand title refresh" "brand device refresh"; gap:3px 12px; align-items:center;\n}\n#brand { grid-area:brand }\nheader h2 { grid-area:title }\n#device { grid-area:device }\n#refresh { grid-area:refresh }\nbutton,select,input {\n  font:inherit; color:inherit; background:transparent; min-width:0;\n  border:1px solid var(--sw-border); border-radius:10px; min-height:40px; padding:7px 12px;\n  transition:background-color .15s,border-color .15s,color .15s,filter .15s;\n}\nbutton { font-weight:500; cursor:pointer }\n#refresh,#copy { border-radius:999px; padding-inline:16px }\nbutton:disabled,select:disabled,input:disabled { opacity:.53; cursor:default }\nbutton:enabled:hover { background:color-mix(in srgb,var(--sw-blue) 10%,transparent) }\nbutton.primary { background:var(--sw-blue); color:var(--text-primary-color,light-dark(white,#082739)); border-color:transparent; padding-inline:18px; box-shadow:0 1px 3px color-mix(in srgb,var(--sw-blue) 35%,transparent) }\nbutton.primary:disabled { box-shadow:none }\nbutton.primary:enabled:hover { background:var(--sw-blue); filter:brightness(.93) }\nbutton.danger { color:var(--sw-error); border-color:currentColor }\nbutton.danger:enabled:hover { background:color-mix(in srgb,var(--sw-error) 10%,transparent) }\nbutton:focus-visible,select:focus-visible,input:focus-visible { outline:2px solid var(--sw-blue); outline-offset:2px }\n.overview { margin-top:10px }\n.week { display:grid; gap:6px }\n.day { display:grid; grid-template-columns:44px 1fr; gap:8px; align-items:center; width:100%; text-align:left; border-color:transparent; min-height:38px; padding:0 10px; border-radius:10px; color:var(--sw-muted); font-variant-numeric:tabular-nums }\n.today>span:first-child::after { content:""; display:inline-block; width:5px; height:5px; margin-left:4px; border-radius:50%; background:var(--sw-blue); vertical-align:middle }\n.day:enabled:hover { background:color-mix(in srgb,currentColor 5%,transparent) }\n.day[aria-pressed=true] { background:color-mix(in srgb,var(--sw-blue) 12%,transparent); border-color:var(--sw-blue); color:var(--primary-text-color,light-dark(#202124,#eee)); font-weight:650 }\n.day[aria-pressed=true]:enabled:hover { background:color-mix(in srgb,var(--sw-blue) 12%,transparent) }\n.track { position:relative; height:22px; background:color-mix(in srgb,var(--primary-text-color,currentColor) 6%,transparent); border-radius:7px; overflow:hidden }\n.track::after { content:""; position:absolute; inset:0; background:linear-gradient(to right,transparent calc(100% - 1px),color-mix(in srgb,var(--primary-text-color,currentColor) 12%,transparent) 0) 0 0/25% 100%; pointer-events:none }\n.bar { position:absolute; top:0; height:100%; box-shadow:inset 0 1px 0 #ffffff33,0 0 0 1px var(--ha-card-background,var(--card-background-color,light-dark(white,#1d2022))) }\n.charge { background:var(--sw-charge) }\n.hold { background:var(--sw-hold) }\n.axis { position:relative; height:16px; margin:6px 10px 0 62px; font-size:11px; font-variant-numeric:tabular-nums }\n.axis span { position:absolute; transform:translateX(-50%) }\n.axis span:nth-child(2) { left:25% }\n.axis span:nth-child(3) { left:50% }\n.axis span:nth-child(4) { left:75% }\n.axis span:nth-child(5) { left:100% }\n.legend { margin-top:10px; column-gap:16px; row-gap:6px; font-size:12px }\n.legend i { display:inline-block; width:10px; height:10px; border-radius:50%; margin-right:6px; vertical-align:-1px }\n.idle { background:color-mix(in srgb,currentColor 18%,transparent) }\nsection,footer { margin-top:18px; padding-top:16px; border-top:1px solid var(--sw-border) }\n.slot {\n  display:grid; grid-template-columns:minmax(0,1fr) minmax(0,1fr) minmax(0,1.8fr) auto; gap:10px; align-items:end; margin:12px 0;\n  padding:12px; border:1px solid var(--sw-border); border-radius:14px; background:var(--sw-field);\n}\n.slot>button { color:var(--sw-muted); border-color:transparent }\n.slot>button:enabled:hover { color:var(--sw-error); background:color-mix(in srgb,var(--sw-error) 9%,transparent) }\n#add { border-style:dashed; color:var(--sw-blue); border-color:color-mix(in srgb,var(--sw-blue) 45%,transparent) }\n#add:enabled:hover { border-style:solid }\n#reset { margin-inline-start:auto }\nlabel { display:grid; gap:5px; min-width:0 }\ninput,select { color:var(--primary-text-color,light-dark(#202124,#eee)); width:100%; font-size:14px; background:var(--ha-card-background,var(--card-background-color,light-dark(white,#1d2022))) }\ninput:enabled:hover { border-color:color-mix(in srgb,var(--sw-blue) 60%,var(--sw-border)) }\n.select-field { position:relative; display:grid; min-width:0; align-items:center }\n.select-field select {\n  appearance:none; padding-inline:13px 42px; text-overflow:ellipsis; cursor:pointer;\n}\n.select-field::after {\n  content:""; position:absolute; right:17px; width:8px; height:8px; pointer-events:none;\n  border:solid currentColor; border-width:0 2px 2px 0; transform:translateY(-2px) rotate(45deg);\n}\n.select-field:has(select:disabled)::after { opacity:.5 }\n.select-field:focus-within::after { color:var(--sw-blue) }\n.select-field select:enabled:hover,.select-field select:focus { border-color:var(--sw-blue) }\n.select-field select:disabled { cursor:default }\n.mode-field select { padding-inline-start:32px }\n.mode-field::before {\n  content:""; position:absolute; left:13px; width:10px; height:10px; pointer-events:none;\n  border-radius:50%; background:var(--sw-charge);\n}\n.mode-field:has([data-hold=true]:checked)::before { background:var(--sw-hold) }\nselect option { background:var(--card-background-color,light-dark(white,#1d2022)) }\n@supports (appearance:base-select) {\n  @media (pointer:fine) {\n    .select-field select,.select-field select::picker(select) { appearance:base-select }\n    .select-field select::picker-icon { display:none }\n    .select-field select { overflow-wrap:anywhere }\n    .select-field select::picker(select) {\n      inline-size:anchor-size(width); margin-block:5px; padding:4px; border:1px solid var(--sw-border); border-radius:12px;\n      background:var(--ha-card-background,var(--card-background-color,light-dark(white,#1d2022)));\n      color:inherit; box-shadow:0 6px 22px #0002; max-width:calc(100vw - 24px);\n    }\n    .select-field option { padding:9px 10px; border-radius:8px; background:transparent; white-space:normal; overflow-wrap:anywhere }\n    .select-field option:checked { background:color-mix(in srgb,var(--sw-blue) 12%,transparent) }\n    .select-field option:hover { background:color-mix(in srgb,var(--sw-blue) 7%,transparent) }\n    .select-field option::checkmark { color:var(--sw-blue); order:1; margin-inline-start:auto }\n    .select-field:has(select:open)::after { transform:translateY(2px) rotate(225deg) }\n  }\n}\n.time {\n  position:relative; display:flex; align-items:center; gap:1px; min-height:40px; padding:0 9px; cursor:text;\n  border:1px solid var(--sw-border); border-radius:10px; font-size:14px; font-variant-numeric:tabular-nums;\n  color:var(--primary-text-color,light-dark(#202124,#eee));\n  background:var(--ha-card-background,var(--card-background-color,light-dark(white,#1d2022)));\n  transition:border-color .15s;\n}\n.time:hover { border-color:color-mix(in srgb,var(--sw-blue) 60%,var(--sw-border)) }\n.time:focus-within { border-color:var(--sw-blue) }\n.time:has(:disabled) { opacity:.53; cursor:default }\n.time input {\n  width:2.6ch; min-width:0; min-height:0; padding:3px 0; border:0; border-radius:5px;\n  background:transparent; font-size:inherit; text-align:center; caret-color:var(--sw-blue);\n}\n.time input:focus,.time input:focus-visible { outline:none; background:color-mix(in srgb,var(--sw-blue) 16%,transparent) }\n.time input:disabled { opacity:1 }\n.time .pick {\n  display:grid; place-items:center; width:28px; height:28px; min-height:0; margin-inline:auto -4px; padding:0;\n  border:0; border-radius:50%; color:inherit; background:transparent;\n}\n.time .pick svg { width:17px; height:17px; fill:currentColor }\n.time .pick:disabled { opacity:1 }\n.time .picker { position:absolute; right:0; bottom:0; width:1px; height:1px; min-height:0; padding:0; border:0; opacity:0; pointer-events:none }\n.panel { background:var(--sw-tint); border:1px solid color-mix(in srgb,var(--sw-blue) 22%,transparent); padding:14px; border-radius:14px; margin-top:12px }\n.targets { margin:8px 0; gap:6px }\n.targets label { position:relative; display:flex; flex-direction:row; align-items:center; justify-content:center; min-width:52px; min-height:40px; padding:0 16px; font-weight:500; color:inherit; border:1px solid var(--sw-border); border-radius:999px; background:var(--ha-card-background,var(--card-background-color,light-dark(white,#1d2022))); cursor:pointer; user-select:none }\n.targets label:hover { border-color:color-mix(in srgb,var(--sw-blue) 60%,var(--sw-border)) }\n.targets label:has(:checked) { border-color:var(--sw-blue); background:color-mix(in srgb,var(--sw-blue) 14%,transparent); color:var(--sw-blue) }\n.targets label:has(:focus-visible) { outline:2px solid var(--sw-blue); outline-offset:2px }\n.targets input { position:absolute; inset:0; width:100%; height:100%; min-height:0; margin:0; padding:0; border:0; opacity:0; cursor:pointer }\n#status { margin-bottom:12px; overflow-wrap:anywhere; font-size:13px }\n.error { color:var(--sw-error) }\n#slots>p { margin:16px 0 }\n#overlap { border-inline-start:3px solid var(--warning-color,#e49a24) }\n#overlap p { white-space:pre-line }\n#overlap p,#automatic p { margin-top:5px; font-size:13px }\n#confirm .row,#diff p { margin-top:9px }\n#diff { font-size:13px }\n@container (max-width:570px) {\n  .slot { grid-template-columns:minmax(0,1fr) minmax(0,1fr) auto; gap:8px }\n  .slot label:nth-child(2) { grid-column:2/-1 }\n  .slot label:nth-child(3) { grid-column:1/3 }\n  .slot>button { width:44px; padding:0; font-size:0; line-height:1 }\n  .slot>button::before { content:"\xD7"; font-size:24px; font-weight:400 }\n  input,select,.time { font-size:16px }\n  button,input,select,.time { min-height:44px }\n}\n@media (pointer:coarse) {\n  .day { min-height:40px }\n}\n@container (max-width:420px) {\n  header { grid-template-areas:"brand title refresh" "device device device"; gap:7px 8px }\n  #brand { width:34px; height:34px }\n  #refresh { max-width:max(106px,32cqi); padding-inline:7px }\n}\n@container (max-width:320px) {\n  .slot { grid-template-columns:minmax(0,1fr) auto }\n  .slot label:nth-child(-n+2) { grid-column:1/-1 }\n  .slot label:nth-child(3) { grid-column:1 }\n  .row button { max-width:100% }\n}\n';

  // brand/icon.png
  var icon_default = "data:image/png;base64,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";

  // src/card.js
  var tag = "solarwatt-schedule-card";
  var messages = { de: de_default, en: en_default };
  var language = (code) => code?.split("-")[0] === "de" ? "de" : "en";
  var SolarwattScheduleCard = class extends HTMLElement {
    static getStubConfig(hass) {
      if (hass?.services?.solarwatt_schedule_demo) return { demo: "server" };
      return {};
    }
    constructor() {
      super();
      this.attachShadow({ mode: "open" });
      this.day = "monday";
      this.generation = 0;
      this.locale = language(navigator.language);
    }
    get t() {
      return messages[this.locale];
    }
    get modes() {
      return PROFILES[this.profile].modes;
    }
    modeName(mode) {
      if (mode === HOLD) return this.t.hold;
      if (mode === CHARGE) return this.t.charge;
      return this.profile === "wallbox" ? this.t.enableCharging : this.t.on;
    }
    get dirty() {
      return changes(this.base.days, this.draft);
    }
    get locked() {
      return this.busy || !this.base?.editable || this.awaitingReadback;
    }
    el(id) {
      return this.shadowRoot.getElementById(id);
    }
    dayName(day, short = false) {
      return new Intl.DateTimeFormat(this.locale, { weekday: short ? "short" : "long" }).format(new Date(2024, 0, DAYS.indexOf(day) + 1)).replace(".", "");
    }
    setConfig(config) {
      const demo = config.demo === true;
      const server = config.demo === "server";
      const device = typeof config.device_id === "string" && config.device_id.trim();
      if ((demo || server) && config.device_id != null || config.device_id != null && !device || !server && config.demo != null && typeof config.demo !== "boolean") throw new Error(this.t.config);
      this.locale = language(config.language || this.ha?.language || navigator.language);
      const profile = config.demo_device ?? "battery";
      if (typeof profile !== "string" || !Object.hasOwn(PROFILES, profile) || !demo && !server && config.demo_device != null) throw new Error(this.t.config);
      const key = demo || server ? (server ? "server/" : "demo/") + profile : device ? "device/" + device : "auto";
      this.config = config;
      if (this.key !== key) {
        this.key = key;
        this.generation++;
        this.demo = demo ? createDemo() : null;
        this.serverDemo = server;
        this.scenario = "normal";
        this.live = !demo && !server;
        this.pinned = device || null;
        this.inventory = this.live || server && this.ha?.services?.solarwatt_schedule_demo?.list_schedule_devices ? [] : null;
        this.profile = profile;
        this.device = demo || server ? PROFILES[profile].id : device;
        this.base = this.remote = this.draft = this.pending = null;
        this.status = "loading";
        this.busy = false;
        this.day = "monday";
        this.started = false;
      }
      this.render();
      this.start();
    }
    set hass(value) {
      const previous = this.ha;
      this.ha = value;
      if (!this.config) return;
      const lang = language(this.config.language || value.language || navigator.language);
      if (lang !== this.locale) {
        this.locale = lang;
        this.render();
      }
      if (this.live && ["managerMissing", "managerUpdate"].includes(this.status) && this.ha.services && !this.managerIssue()) {
        this.load();
        return;
      }
      this.start();
      if (this.live && this.isConnected && this.base && !this.busy && (!this.remote || this.awaitingReadback) && this.scheduleChanged(previous, value) && !this.shadowRoot.activeElement?.matches("input, select") && this.el("confirm").hidden && (this.awaitingReadback || !Object.keys(this.dirty).length)) {
        this.load(false);
      }
    }
    scheduleChanged(previous, current) {
      if (!current.entities || !previous?.states || !current.states) return false;
      if (this.watchedEntities !== current.entities || this.watchedDevice !== this.device) {
        this.watchedEntities = current.entities;
        this.watchedDevice = this.device;
        this.scheduleEntity = Object.values(current.entities).find((entity) => entity.device_id === this.device && entity.platform === "solarwatt_manager" && entity.translation_key === "schedule_text")?.entity_id;
      }
      if (!this.scheduleEntity) return false;
      const before = previous.states[this.scheduleEntity];
      const after = current.states[this.scheduleEntity];
      if (!after || after === before || ["unknown", "unavailable"].includes(after.state)) return false;
      if (this.awaitingReadback && ["released", "timeout"].includes(after.attributes?.measurement) && after.attributes.measurement !== before?.attributes?.measurement) return true;
      if (!after.attributes?.schedule && ["updating", "clearing", "partial", "failed", "timeout"].includes(after.attributes?.measurement)) return false;
      return after.state !== before?.state || after.attributes?.schedule !== before?.attributes?.schedule || after.attributes?.automatic_schedule !== before?.attributes?.automatic_schedule;
    }
    get awaitingReadback() {
      return !!this.base?.pending || !!this.pending;
    }
    readFailure(error) {
      if (error?.message === "invalid" || error?.translation_key === "schedule_invalid") return "invalid";
      if (this.live && this.base && Object.keys(this.dirty).length) {
        return error?.translation_key === "schedule_unavailable" ? "deviceMissing" : "recheck";
      }
      return "readError";
    }
    managerIssue() {
      if (!this.live || !this.ha?.services) return null;
      const manager = this.ha.services.solarwatt_manager;
      if (!manager) return "managerMissing";
      return manager.list_schedule_devices && manager.get_schedule && manager.set_schedule ? null : "managerUpdate";
    }
    connectedCallback() {
      this.start();
    }
    getCardSize() {
      return Math.ceil(this.offsetHeight / 50) || 18;
    }
    start() {
      if (!this.isConnected || this.started || !this.config || !(this.demo || this.ha)) return;
      this.started = true;
      this.load();
    }
    async fetchSchedule(data) {
      const provider = this.demo || this.ha;
      return request(
        (message) => provider.callWS(message),
        this.device,
        data,
        this.serverDemo ? this.scenario : null,
        this.profile
      );
    }
    apply(snapshot2, status) {
      this.pending = null;
      this.base = snapshot2;
      this.draft = structuredClone(snapshot2.days);
      this.remote = null;
      this.status = status;
    }
    selectDevice(profile, device) {
      this.profile = profile;
      this.device = device;
      this.base = this.remote = this.draft = this.pending = null;
    }
    async load(refreshDevices = true) {
      if (this.busy) return;
      const generation = this.generation;
      this.busy = true;
      this.status = "loading";
      this.render();
      try {
        const issue = this.managerIssue();
        if (issue) {
          this.status = issue;
          return;
        }
        const listLive = this.live && (!this.pinned || this.ha.services?.solarwatt_manager?.list_schedule_devices);
        const listDemo = this.serverDemo && this.ha.services?.solarwatt_schedule_demo?.list_schedule_devices;
        if (refreshDevices && (listLive || listDemo)) {
          const available = await discover(this.ha, this.live);
          const devices = this.pinned ? available.filter((d) => d.id === this.pinned) : available;
          if (generation !== this.generation) return;
          const selected = devices?.find((d) => d.id === this.device && d.profile === this.profile);
          if (!selected && (devices || this.inventory)) {
            if (this.base && Object.keys(this.dirty).length) {
              this.status = "deviceMissing";
              return;
            }
            const next = devices?.find((d) => d.profile === this.profile) || devices?.[0];
            this.selectDevice(next?.profile ?? this.profile, next?.id ?? PROFILES[this.profile].id);
          }
          this.inventory = devices;
          if (devices?.length === 0) {
            this.status = "noDevices";
            return;
          }
        }
        const current = await this.fetchSchedule();
        if (generation !== this.generation) return;
        if (this.base && Object.keys(this.dirty).length) {
          this.compare(current, this.awaitingReadback ? "unconfirmed" : "ready");
        } else {
          this.apply(current, "ready");
        }
      } catch (error) {
        if (generation !== this.generation) return;
        this.status = this.readFailure(error);
        const services = this.ha?.services?.solarwatt_schedule_demo;
        if (this.serverDemo && this.profile !== "battery" && services && !services.get_schedule) {
          this.status = "updateDemo";
        }
      } finally {
        if (generation === this.generation) {
          this.busy = false;
          this.render();
        }
      }
    }
    compare(current, unchanged = "unconfirmed") {
      this.base.automatic_days = current.automatic_days;
      if (this.base.pending_id && current.pending_id !== this.base.pending_id) this.pending = null;
      this.base.pending = current.pending;
      this.base.pending_id = current.editable ? current.pending_id : void 0;
      if (current.pending) {
        this.remote = current.overlap_days || this.base.overlap_days ? current : null;
        this.status = "pending";
        return;
      }
      if (current.pending === false && this.pending) {
        this.pending = null;
        unchanged = "unconfirmed";
      }
      if (!Object.keys(changes(current.days, this.draft)).length) {
        this.apply(current, "matched");
        return;
      }
      const changed = current.revision !== this.base.revision || current.editable !== this.base.editable || Object.keys(changes(this.base.days, current.days)).length;
      this.remote = changed ? current : null;
      this.status = changed ? "conflict" : unchanged;
    }
    async releaseLock(pendingId) {
      if (this.busy || !this.live || !pendingId || pendingId !== this.base?.pending_id) return;
      const generation = this.generation;
      this.busy = true;
      this.status = "releasing";
      this.render();
      try {
        await this.ha.callWS({
          type: "call_service",
          domain: "solarwatt_manager",
          service: "release_schedule_lock",
          target: { device_id: this.device },
          service_data: { pending_id: pendingId, confirm: true }
        });
        if (generation !== this.generation) return;
        this.pending = null;
        this.base.pending = false;
        delete this.base.pending_id;
        const current = await this.fetchSchedule();
        if (generation !== this.generation) return;
        if (Object.keys(this.dirty).length) this.compare(current, "released");
        else this.apply(current, "released");
      } catch (error) {
        if (generation !== this.generation) return;
        this.status = this.base.pending ? "releaseError" : this.readFailure(error);
      } finally {
        if (generation === this.generation) {
          this.busy = false;
          this.render();
        }
      }
    }
    async save() {
      if (this.locked || this.remote || this.problem() || !Object.keys(this.dirty).length) return;
      const generation = this.generation;
      this.busy = true;
      this.status = "saving";
      this.render();
      try {
        const current = await this.fetchSchedule({ revision: this.base.revision, changes: this.dirty });
        if (generation !== this.generation) return;
        if (current.pending) this.pending = true;
        if (verified(current, this.draft)) {
          this.apply(current, this.serverDemo ? "demoSaved" : this.demo ? "simulated" : "saved");
        } else {
          this.compare(current);
        }
      } catch (error) {
        if (generation !== this.generation) return;
        if (this.live && error?.translation_key === "schedule_pending") {
          this.base.pending = true;
          this.status = "blocked";
          return;
        }
        if (this.live && error?.translation_key === "schedule_unconfirmed") {
          this.pending = true;
          this.status = "pending";
          return;
        }
        try {
          const current = await this.fetchSchedule();
          if (generation === this.generation) this.compare(current);
        } catch (readError) {
          if (generation === this.generation) this.status = this.live ? this.readFailure(readError) : "recheck";
        }
      } finally {
        if (generation === this.generation) {
          this.busy = false;
          this.render();
        }
      }
    }
    problem() {
      for (const day of DAYS) {
        const issue = validate(this.draft[day], this.profile);
        if (issue) return this.dayName(day) + " \xB7 " + this.t[issue];
      }
      return "";
    }
    describe(slots) {
      return slots.map((slot) => `${slot.start}\u2013${slot.end} ${this.modeName(slot.mode)}`).join(", ") || this.t.idle;
    }
    render() {
      const t = this.t;
      this.shadowRoot.innerHTML = `<style>${card_default}</style><ha-card lang="${this.locale}">
      <header>
        <img id="brand" width="40" height="40" alt="">
        <h2>${t.title}</h2><small id="device"></small>
        <button id="refresh">${t.refresh}</button></header>
      <label id="picker" ${this.demo || this.serverDemo ? "" : "hidden"}>${this.inventory ? t.haDevice : t.device}
        <span class="select-field"><select id="profile"></select></span>
        <small id="switchHint" hidden>${t.switchHint}</small>
      </label>
      <main ${this.base ? "" : "hidden"}>
        <h3>${this.base?.automatic_days ? t.userWeek : t.week}</h3>
        <div class="overview"><div class="week" id="week"></div>
          <div class="axis muted"><span>00</span><span>06</span><span>12</span><span>18</span><span>24</span></div></div>
        <div class="row legend muted">${this.modes.map((mode) => `<span><i class="${mode === HOLD ? "hold" : "charge"}"></i>${this.modeName(mode)}</span>`).join("")}
          <span><i class="idle"></i>${t.idle}</span></div>
        <aside id="overlap" class="panel" hidden>
          <strong>${t.portalOverlap}</strong>
        </aside>
        <aside id="automatic" class="panel" hidden>
          <strong>${t.automatic}</strong><p class="muted">${t.automaticHint}</p>
        </aside>
        <section>
          <div class="row between"><h3>${this.dayName(this.day)}</h3>
            <button id="copy" aria-expanded="false">${t.copy}</button></div>
          <div id="copyPanel" class="panel" hidden>
            <p>${t.copyHint}</p><div class="targets row"></div>
            <div class="row"><button id="replace" disabled>${t.replace}</button>
              <button id="cancelCopy">${t.cancel}</button></div>
          </div>
          <div id="slots"></div>
          <div class="row"><button id="add">+ ${t.add}</button>
            <button id="reset">${t.reset}</button></div>
        </section>
      </main>
      <footer>
        <p id="status" role="status" aria-live="polite"></p>
        <div class="row" id="actions" ${this.base ? "" : "hidden"}>
          <button id="save" class="primary">${t.save}</button>
          <button id="discard">${t.discard}</button>
          <button id="release" hidden>${t.release}</button>
        </div>
        <div id="diff" hidden class="panel"></div>
        <div id="confirm" hidden class="panel"><p></p><div class="row">
          <button id="yes" class="danger"></button><button id="no">${t.cancel}</button>
        </div></div>
      </footer>
      <section id="testMode" ${this.serverDemo ? "" : "hidden"}>
        <label>${t.scenario}<span class="select-field"><select id="demoScenario">
          <option value="normal">${t.normal}</option>
          <option value="conflict">${t.fakeConflict}</option>
          <option value="unconfirmed">${t.fakeUnconfirmed}</option>
        </select></span></label>
      </section></ha-card>`;
      this.el("brand").src = icon_default;
      const picker = this.el("profile");
      if (this.inventory) {
        const counts = /* @__PURE__ */ new Map();
        for (const { id, profile, name } of this.inventory) {
          const device = this.ha.devices?.[id];
          const label = device?.name_by_user || device?.name || name;
          const title = label ? label + " \xB7 " + t[profile] : t[profile];
          const count = (counts.get(title) || 0) + 1;
          counts.set(title, count);
          picker.add(new Option(count > 1 ? title + " (" + count + ")" : title, id));
        }
        picker.value = this.device;
      } else {
        for (const profile of Object.keys(PROFILES)) picker.add(new Option(t[profile], profile));
        picker.value = this.profile;
      }
      picker.disabled = this.busy || !picker.length;
      this.el("picker").hidden = !picker.length;
      picker.onchange = () => {
        const match = this.inventory?.find((d) => d.id === picker.value);
        if (this.inventory && !match) return;
        this.selectDevice(match?.profile ?? picker.value, match?.id ?? PROFILES[picker.value].id);
        this.generation++;
        this.load(false);
      };
      this.el("demoScenario").value = this.scenario;
      this.el("demoScenario").disabled = this.busy;
      this.el("demoScenario").onchange = (event) => {
        this.scenario = event.target.value;
      };
      this.el("device").textContent = this.live ? t.live : this.inventory ? t.localOnly : this.serverDemo ? t.serverDemo : "SOLARWATT \xB7 " + t.demo;
      this.el("refresh").disabled = this.busy || !(this.demo || this.ha);
      this.el("refresh").onclick = () => this.load();
      if (!this.base) {
        this.el("status").textContent = t[this.status];
        return;
      }
      const portal = this.remote || this.base;
      if (portal.overlap_days) {
        const panel = this.el("overlap");
        for (const day of portal.overlap_days) {
          const line = document.createElement("p");
          line.textContent = this.dayName(day) + " \xB7 " + portal.days[day].map((slot) => this.describe([slot])).join("\n");
          panel.append(line);
        }
        panel.hidden = false;
      }
      const automatic = this.base.automatic_days;
      if (automatic) {
        const panel = this.el("automatic");
        for (const day of DAYS) {
          if (!automatic[day].length) continue;
          const line = document.createElement("p");
          line.textContent = this.dayName(day) + " \xB7 " + this.describe(automatic[day]);
          panel.append(line);
          panel.hidden = false;
        }
      }
      this.renderSlots();
      this.setupCopy();
      this.el("add").onclick = () => {
        const slots = this.draft[this.day];
        const next = freeSlot(slots, this.profile);
        if (next) {
          slots.push(next);
          this.render();
          this.el("slots").lastElementChild.querySelector("input").focus();
        }
      };
      this.el("save").onclick = () => {
        const empty = DAYS.every((day) => !this.draft[day].length);
        if (this.live) {
          const name = picker.selectedOptions[0]?.textContent || t[this.profile];
          this.confirm((empty ? t.clearLive : t.saveLive) + " \xB7 " + name, t.send, () => this.save());
        } else if (empty) {
          this.confirm(t.clear, t.clearYes, () => this.save());
        } else this.save();
      };
      this.el("release").onclick = () => {
        const pendingId = this.base.pending_id;
        const name = picker.selectedOptions[0]?.textContent || t[this.profile];
        this.confirm(t.releaseAsk, t.releaseYes, () => this.releaseLock(pendingId), name);
      };
      this.el("reset").onclick = () => {
        for (const day of DAYS) this.draft[day] = [];
        this.render();
      };
      this.el("discard").onclick = () => this.confirm(
        t.discardAsk,
        this.remote ? t.applyRemote : t.discard,
        () => {
          if (this.status === "deviceMissing") {
            this.base = this.remote = this.draft = this.pending = null;
            this.load();
            return;
          }
          this.apply(this.remote || this.base, "ready");
          this.render();
        }
      );
      this.update();
    }
    confirm(text, action, callback, deviceName) {
      const panel = this.el("confirm");
      panel.hidden = false;
      const message = panel.querySelector("p");
      message.textContent = text;
      if (deviceName) {
        const title = document.createElement("strong");
        title.textContent = deviceName;
        message.prepend(title, document.createElement("br"));
      }
      this.el("yes").textContent = action;
      this.el("yes").onclick = callback;
      this.el("no").onclick = () => {
        panel.hidden = true;
      };
      this.el("no").focus();
    }
    setupCopy() {
      const panel = this.el("copyPanel");
      const toggle = () => {
        panel.hidden = !panel.hidden;
        this.el("copy").setAttribute("aria-expanded", String(!panel.hidden));
        this.el("confirm").hidden = true;
      };
      this.el("copy").onclick = this.el("cancelCopy").onclick = toggle;
      const targets = /* @__PURE__ */ new Set();
      for (const day of DAYS.filter((day2) => day2 !== this.day)) {
        const label = document.createElement("label");
        const check = document.createElement("input");
        check.type = "checkbox";
        check.value = day;
        check.onchange = () => {
          if (check.checked) targets.add(day);
          else targets.delete(day);
          this.el("replace").disabled = !targets.size || !!validate(this.draft[this.day], this.profile);
        };
        label.append(check, this.dayName(day, true));
        panel.querySelector(".targets").append(label);
      }
      this.el("replace").onclick = () => {
        for (const target of targets) this.draft[target] = structuredClone(this.draft[this.day]);
        this.render();
      };
    }
    renderSlots() {
      const slots = this.draft[this.day];
      const t = this.t;
      if (!slots.length) this.el("slots").innerHTML = `<p class="muted">${this.base.automatic_days ? t.userEmpty : t.empty}</p>`;
      for (const [i, slot] of slots.entries()) {
        const row = document.createElement("div");
        row.className = "slot";
        const clock = (key, label) => `<label>${label}<span class="time" data-key="${key}">
        <input class="hh" inputmode="numeric" maxlength="2" autocomplete="off" aria-label="${label} \xB7 ${t.hour}">
        <span aria-hidden="true">:</span>
        <input class="mm" inputmode="numeric" maxlength="2" autocomplete="off" aria-label="${label} \xB7 ${t.minute}">
        <button type="button" class="pick" tabindex="-1" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M12 20a8 8 0 1 0 0-16 8 8 0 0 0 0 16m0-18a10 10 0 1 1 0 20 10 10 0 0 1 0-20m.5 5v5.25l4.5 2.67-.75 1.23L11 13V7z"/></svg></button>
        <input type="time" class="picker" tabindex="-1" aria-hidden="true"></span></label>`;
        row.innerHTML = `${clock("start", t.start)}${clock("end", t.end)}
        <label>${t.mode}<span class="select-field mode-field"><select>${this.modes.map((mode2) => `<option value="${mode2}" data-hold="${mode2 === HOLD}">${this.modeName(mode2)}</option>`).join("")}</select></span></label>
        <button aria-label="${t.remove} \xB7 ${i + 1}">${t.remove}</button>`;
        for (const key of ["start", "end"]) this.clock(row.querySelector(`[data-key=${key}]`), slot, key);
        const mode = row.querySelector("select");
        mode.value = slot.mode;
        mode.disabled = this.locked || this.modes.length === 1;
        mode.oninput = () => {
          slot.mode = mode.value;
          this.update();
        };
        const remove = row.querySelector(":scope > button");
        remove.disabled = this.locked;
        remove.onclick = () => {
          slots.splice(i, 1);
          this.render();
        };
        this.el("slots").append(row);
      }
    }
    clock(box, slot, key) {
      const [hours, mins, picker] = box.querySelectorAll("input");
      const pick = box.querySelector(".pick");
      const max = key === "end" ? 24 : 23;
      const minuteStep = this.profile === "battery" ? 15 : 1;
      picker.step = "60";
      const show = () => {
        [hours.value, mins.value] = slot[key].split(":");
      };
      const sync = () => {
        for (const input of [hours, mins]) input.value = input.value.replace(/\D/g, "");
        if (Number(hours.value) > max) hours.value = String(max);
        if (Number(mins.value) > 59) mins.value = "59";
        if (hours.value === "24") mins.value = "00";
        const time = hours.value && mins.value ? hours.value.padStart(2, "0") + ":" + mins.value.padStart(2, "0") : "";
        slot[key] = key === "end" && time === "00:00" ? "24:00" : time;
        this.update();
      };
      for (const [input, limit] of [[hours, max], [mins, 59]]) {
        input.disabled = this.locked;
        input.oninput = () => {
          sync();
          if (input === hours && (hours.value.length === 2 || Number(hours.value) > 2)) mins.select();
        };
        input.onkeydown = (event) => {
          const step = { ArrowUp: 1, ArrowDown: -1 }[event.key];
          if (!step) return;
          event.preventDefault();
          const unit = input === mins ? minuteStep : 1;
          const round = step > 0 ? Math.floor : Math.ceil;
          const next = (round(Number(input.value) / unit) + step) * unit;
          input.value = String((next + limit + 1) % (limit + 1)).padStart(2, "0");
          sync();
        };
        input.onfocus = () => input.select();
        input.onblur = () => {
          if (!input.value) input.value = "00";
          sync();
          show();
        };
      }
      pick.disabled = picker.disabled = this.locked;
      pick.onclick = () => {
        picker.value = slot[key] === "24:00" ? "00:00" : slot[key] || "00:00";
        if (picker.showPicker) picker.showPicker();
        else hours.focus();
      };
      picker.onchange = () => {
        if (!picker.value) return;
        [hours.value, mins.value] = picker.value.split(":");
        sync();
        show();
      };
      show();
    }
    update() {
      const t = this.t;
      const dirty = this.dirty;
      const edited = Object.keys(dirty).length > 0;
      const problem = this.problem();
      this.el("profile").disabled = this.busy || edited;
      this.el("switchHint").hidden = !edited || this.busy || this.awaitingReadback;
      const week = this.el("week");
      const today = DAYS[((/* @__PURE__ */ new Date()).getDay() + 6) % 7];
      for (const day of DAYS) {
        const existing = week.querySelector(`[data-day="${day}"]`);
        if (existing && day !== this.day) continue;
        const button = document.createElement("button");
        button.className = day === today ? "day today" : "day";
        button.disabled = this.busy;
        button.dataset.day = day;
        button.setAttribute("aria-pressed", String(this.day === day));
        button.setAttribute("aria-label", [
          this.dayName(day),
          this.describe(this.draft[day]),
          dirty[day] ? t.changed : ""
        ].filter(Boolean).join(" \xB7 "));
        button.innerHTML = `<span>${this.dayName(day, true)}${dirty[day] ? " *" : ""}</span><span class="track"></span>`;
        const barsByStart = this.base.overlap_days?.includes(day) ? /* @__PURE__ */ new Map() : null;
        for (const slot of this.draft[day]) {
          const start = minutes(slot.start);
          const end = minutes(slot.end);
          if (!(start < end)) continue;
          const bar = document.createElement("span");
          bar.className = "bar " + (slot.mode === HOLD ? "hold" : "charge");
          bar.style.left = start / 14.4 + "%";
          bar.style.width = (end - start) / 14.4 + "%";
          bar.title = this.describe([slot]);
          button.lastElementChild.append(bar);
          if (barsByStart) {
            if (!barsByStart.has(start)) barsByStart.set(start, []);
            barsByStart.get(start).push(bar);
          }
        }
        for (const bars of barsByStart?.values() || []) {
          if (bars.length < 2) continue;
          bars.forEach((bar, i) => {
            bar.style.top = i * 100 / bars.length + "%";
            bar.style.height = 100 / bars.length + "%";
          });
        }
        button.onclick = () => {
          this.day = day;
          this.render();
          this.el("week").querySelector('[aria-pressed="true"]').focus({ preventScroll: true });
        };
        if (existing) existing.replaceWith(button);
        else week.append(button);
      }
      this.el("add").disabled = this.locked || !freeSlot(this.draft[this.day], this.profile);
      this.el("copy").disabled = this.locked || !!validate(this.draft[this.day], this.profile);
      this.el("replace").disabled = this.el("copy").disabled || !this.el("copyPanel").querySelector("input:checked");
      this.el("confirm").hidden = true;
      const failure = ["invalid", "readError", "releaseError", "recheck", "updateDemo", "managerMissing", "managerUpdate", "deviceMissing"].includes(this.status);
      const pending = this.awaitingReadback;
      this.el("release").hidden = this.busy || failure || !this.live || !this.base.editable || !this.base.pending_id || !this.ha.services?.solarwatt_manager?.release_schedule_lock;
      this.el("save").disabled = this.locked || !edited || !!problem || !!this.remote || failure;
      this.el("discard").disabled = this.busy || !edited && !this.remote;
      this.el("reset").disabled = this.locked || DAYS.every((day) => !this.draft[day].length);
      this.el("discard").textContent = this.remote ? t.applyRemote : t.discard;
      this.el("refresh").textContent = edited || pending ? t.check : t.refresh;
      const status = this.el("status");
      const warn = failure || this.remote && !pending || edited && this.status === "unconfirmed" && !this.pending;
      status.className = !this.busy && (warn || !pending && problem) ? "error" : "muted";
      let message = this.status;
      if (!this.busy && !warn) {
        if (pending) message = this.pending ? "pending" : this.status === "blocked" ? "blocked" : "devicePending";
        else if (!this.base.editable) message = message === "matched" ? "matchedReadOnly" : "readOnly";
        else if (edited && message !== "released") message = "editing";
        else if (message === "unconfirmed") message = "ready";
      }
      status.textContent = this.busy || pending || failure ? t[message] : problem || t[message];
      if (this.status === "released") this.status = "ready";
      const diff = this.el("diff");
      diff.hidden = !this.remote || pending;
      if (this.remote && !pending) {
        diff.replaceChildren();
        for (const day of Object.keys(changes(this.remote.days, this.draft))) {
          const line = document.createElement("p");
          line.textContent = this.dayName(day) + " \xB7 " + t.remote + " \u2014 " + this.describe(this.remote.days[day]) + " \xB7 " + t.draft + " \u2014 " + this.describe(this.draft[day]);
          diff.append(line);
        }
      }
    }
  };
  if (!customElements.get(tag)) {
    customElements.define(tag, SolarwattScheduleCard);
    window.customCards ??= [];
    window.customCards.push({ type: tag, name: "SOLARWATT \xB7 " + messages[language(navigator.language)].title });
  }
})();
