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
  function validate(slots, profile = "battery") {
    if (!Array.isArray(slots)) return "invalid";
    let end = 0;
    for (const slot of [...slots].sort((a, b) => minutes(a?.start) - minutes(b?.start))) {
      if (!slot || !PROFILES[profile].modes.includes(slot.mode)) return "invalid";
      const from = minutes(slot.start);
      const to = minutes(slot.end);
      if (!(from < to)) return "timeError";
      if (from < end) return "overlap";
      end = to;
    }
    return null;
  }
  function sorted(slots) {
    return [...slots].sort((a, b) => minutes(a.start) - minutes(b.start));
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
  function snapshot(response, device, profile = "battery") {
    if (response?.device_id !== device || typeof response.revision !== "string" || !response.revision.trim() || typeof response.editable !== "boolean" || !response.days || Object.keys(response.days).length !== 7 || DAYS.some((day) => validate(response.days[day], profile) || response.days[day].some((slot) => Object.keys(slot).some((key) => !["start", "end", "mode"].includes(key))))) {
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
    clearLive: "Alle Zeitfenster f\xFCr dieses Ger\xE4t im Portal l\xF6schen?",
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
    mode: "Betriebsart",
    cancel: "Abbrechen",
    replace: "Ausgew\xE4hlte Tage ersetzen",
    copyHint: "Der Tagesplan ersetzt alle Zeitfenster der ausgew\xE4hlten Tage.",
    save: "\xC4nderungen speichern",
    discard: "Verwerfen",
    refresh: "Neu laden",
    empty: "F\xFCr diesen Tag sind keine Zeitfenster geplant.",
    loading: "Zeitplan wird geladen \u2026",
    ready: "Zeitplan geladen",
    editing: "Ungespeicherte \xC4nderungen",
    saving: "\xDCbernahme wird gepr\xFCft \u2026",
    saved: "Zeitplan best\xE4tigt",
    simulated: "\xDCbernahme best\xE4tigt (simuliert)",
    invalid: "Der Zeitplan enth\xE4lt unbekannte oder unvollst\xE4ndige Daten. Speichern ist gesperrt.",
    updateDemo: "F\xFCr Wallbox und Plug bitte die vollst\xE4ndige SOLARWATT Schedule Demo ab Version 0.2.0 installieren und Home Assistant neu starten.",
    readError: "Abruf fehlgeschlagen. Bitte erneut laden.",
    timeError: "Die Endzeit muss nach der Startzeit liegen.",
    overlap: "Zeitfenster d\xFCrfen sich nicht \xFCberschneiden.",
    conflict: "Der Portalplan hat sich ge\xE4ndert. Dein Entwurf bleibt erhalten. Pr\xFCfe die abweichenden Tage, bevor du den Portalstand \xFCbernimmst.",
    unconfirmed: "\xDCbernahme nicht best\xE4tigt. Dein Entwurf bleibt erhalten. Bitte pr\xFCfe den Portalstand.",
    readOnly: "Dieser Zeitplan kann nur angezeigt werden.",
    midnight: "00:00 als Endzeit bedeutet Tagesende (24:00).",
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
    recheck: "Der Portalstand konnte nicht gepr\xFCft werden. Der Entwurf bleibt erhalten.",
    haDevice: "Ger\xE4t aus Home Assistant",
    localOnly: "SOLARWATT \xB7 Demo mit lokalen Testpl\xE4nen. Keine Ger\xE4testeuerung.",
    noDevices: "Keine passende Batterie, Wallbox oder Steckdose gefunden. Pr\xFCfe die Ger\xE4teauswahl im SOLARWATT Manager und lade die Liste neu.",
    deviceMissing: "Das Ger\xE4t ist nicht mehr verf\xFCgbar. Dein Entwurf bleibt erhalten. Pr\xFCfe die Ger\xE4teauswahl oder verwirf den Entwurf zum Neuladen."
  };

  // src/translations/en.json
  var en_default = {
    title: "Schedules",
    live: "SOLARWATT Manager \xB7 Portal",
    saveLive: "Send these changes to the portal for this device?",
    clearLive: "Delete all time slots for this device in the portal?",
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
    mode: "Mode",
    cancel: "Cancel",
    replace: "Replace selected days",
    copyHint: "This schedule replaces all time slots on the selected days.",
    save: "Save changes",
    discard: "Discard",
    refresh: "Refresh",
    empty: "No time slots scheduled for this day.",
    loading: "Loading schedule\u2026",
    ready: "Schedule loaded",
    editing: "Unsaved changes",
    saving: "Checking changes\u2026",
    saved: "Schedule confirmed",
    simulated: "Changes confirmed (simulated)",
    invalid: "Unknown or incomplete schedule data. Saving is disabled.",
    updateDemo: "For wallbox and plug schedules, install the full SOLARWATT Schedule Demo version 0.2.0 or later and restart Home Assistant.",
    readError: "Unable to retrieve the schedule. Try refreshing.",
    timeError: "End time must be after start time.",
    overlap: "Time slots must not overlap.",
    conflict: "The portal schedule changed. Your draft is intact. Check the differing days before loading the portal version.",
    unconfirmed: "Changes not confirmed. Your draft is intact. Check the portal schedule.",
    readOnly: "This schedule is read-only.",
    midnight: "An end time of 00:00 means the end of the day (24:00).",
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
    recheck: "Could not check the portal schedule. Your draft is intact.",
    haDevice: "Home Assistant device",
    localOnly: "SOLARWATT \xB7 Local demo schedules only. Devices are not controlled.",
    noDevices: "No matching batteries, wallboxes or smart plugs found. Check the SOLARWATT Manager device selection and refresh.",
    deviceMissing: "The device is unavailable. Your draft is intact. Check your devices or discard the draft to refresh."
  };

  // src/card.css
  var card_default = ':host {\n  display:block;\n  color:var(--primary-text-color,light-dark(#202124,#eee));\n  --sw-muted:var(--secondary-text-color,light-dark(#62686d,#b6bec3));\n  --sw-border:var(--divider-color,light-dark(#dce2e5,#43494b));\n  --sw-blue:var(--primary-color,light-dark(#007da7,#64ccfb));\n  --sw-charge:light-dark(#00866d,#62dcba);\n  --sw-hold:light-dark(#7053b1,#bda7fa);\n  --sw-error:var(--error-color,light-dark(#ae2820,#ffb4ab));\n  font:14px/1.45 var(--primary-font-family,system-ui,sans-serif);\n}\n* { box-sizing:border-box }\n[hidden] { display:none !important }\nha-card {\n  container-type:inline-size;\n  display:block;\n  background:var(--ha-card-background,var(--card-background-color,light-dark(white,#1d2022)));\n  border:var(--ha-card-border-width,1px) solid var(--sw-border);\n  border-radius:var(--ha-card-border-radius,16px);\n  padding:clamp(14px,3vw,24px);\n}\nh2,h3,p { margin:0 }\nh2 { font-size:21px; font-weight:500; line-height:1.3 }\nh3 { font-size:16px; font-weight:600 }\nsmall,.muted,label { color:var(--sw-muted); font-size:13px }\n.row { display:flex; align-items:center; flex-wrap:wrap; gap:10px }\n.between { justify-content:space-between }\nheader,#picker { margin-bottom:18px }\nheader small { display:block; margin-top:3px }\nbutton,select,input {\n  font:inherit; color:inherit; background:transparent; min-width:0;\n  border:1px solid var(--sw-border); border-radius:9px; min-height:40px; padding:7px 11px;\n}\nbutton { font-weight:500; cursor:pointer }\nbutton:disabled,select:disabled,input:disabled { opacity:.53; cursor:default }\nbutton:enabled:hover { background:color-mix(in srgb,var(--sw-blue) 10%,transparent) }\nbutton.primary { background:var(--sw-blue); color:var(--text-primary-color,light-dark(white,#082739)); border-color:transparent }\nbutton.primary:enabled:hover { background:var(--sw-blue); filter:brightness(.93) }\nbutton.danger { color:var(--sw-error); border-color:currentColor }\nbutton:focus-visible,select:focus-visible,input:focus-visible { outline:2px solid var(--sw-blue); outline-offset:2px }\n.week { margin:10px 0 2px; display:grid; gap:2px }\n.day { display:grid; grid-template-columns:38px 1fr; gap:8px; align-items:center; width:100%; text-align:left; border-color:transparent; padding:6px 9px }\n.day[aria-pressed=true] { border-color:var(--sw-blue); background:color-mix(in srgb,var(--sw-blue) 9%,transparent); font-weight:650 }\n.track { position:relative; height:16px; background:color-mix(in srgb,currentColor 7%,transparent); border-radius:4px; overflow:hidden }\n.track::after { content:""; position:absolute; inset:0; background:linear-gradient(to right,transparent calc(100% - 1px),color-mix(in srgb,currentColor 15%,transparent) 0) 0 0/25% 100% }\n.bar { position:absolute; top:0; height:100% }\n.charge { background:var(--sw-charge) }\n.hold { background:var(--sw-hold) }\n.axis { display:flex; justify-content:space-between; margin:0 10px 0 56px; font-size:12px; font-variant-numeric:tabular-nums }\n.legend { margin-top:13px; column-gap:16px; row-gap:6px }\n.legend i { display:inline-block; width:10px; height:10px; border-radius:3px; margin-right:6px }\n.idle { background:color-mix(in srgb,currentColor 18%,transparent) }\nsection,footer { margin-top:18px; padding-top:16px; border-top:1px solid var(--sw-border) }\n.slot { display:grid; grid-template-columns:minmax(0,1fr) minmax(0,1fr) minmax(0,1.8fr) auto; gap:10px; align-items:end; margin:14px 0 }\nlabel { display:grid; gap:5px; min-width:0 }\ninput,select { color:var(--primary-text-color,light-dark(#202124,#eee)); width:100%; font-size:14px }\nselect option { background:var(--card-background-color,light-dark(white,#1d2022)) }\ninput[type=time] { padding-inline:6px }\n.panel { background:color-mix(in srgb,var(--sw-blue) 7%,transparent); padding:14px; border-radius:10px; margin-top:12px }\n.targets { margin:8px 0; gap:6px }\n.targets label { display:flex; flex-direction:row; align-items:center; min-height:42px; padding:0 7px; color:inherit }\n.targets input { min-height:0; width:18px; height:18px; accent-color:var(--sw-blue) }\n#status { margin-bottom:12px; overflow-wrap:anywhere }\n.error { color:var(--sw-error) }\n#slots>p { margin:16px 0 }\n#midnight { margin-bottom:10px }\n#confirm .row,#diff p { margin-top:9px }\n#diff { font-size:13px }\n@container (max-width:570px) {\n  .slot { grid-template-columns:1fr 1fr; gap:8px }\n  .slot label:nth-child(3) { grid-column:1/-1 }\n  .slot button { grid-column:1/-1; justify-self:end; min-height:36px }\n  .slot+.slot { border-top:1px solid var(--sw-border); padding-top:12px }\n  input,select { font-size:16px }\n  button,input,select { min-height:44px }\n  .day { min-height:44px }\n}\n@container (max-width:320px) {\n  .slot { grid-template-columns:1fr }\n  .row button { max-width:100% }\n}\n';

  // src/card.js
  var tag = "solarwatt-schedule-card";
  var messages = { de: de_default, en: en_default };
  var language = (code) => code?.split("-")[0] === "de" ? "de" : "en";
  var SolarwattScheduleCard = class extends HTMLElement {
    static getStubConfig(hass) {
      if (hass?.services?.solarwatt_schedule_demo) return { demo: "server" };
      return hass?.services?.solarwatt_manager?.list_schedule_devices ? {} : { demo: true };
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
      return this.busy || !this.base?.editable;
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
        this.base = this.remote = this.draft = null;
        this.status = "loading";
        this.busy = false;
        this.day = "monday";
        this.started = false;
      }
      this.render();
      this.start();
    }
    set hass(value) {
      this.ha = value;
      if (!this.config) return;
      const lang = language(this.config.language || value.language || navigator.language);
      if (lang !== this.locale) {
        this.locale = lang;
        this.render();
      }
      this.start();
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
      this.base = snapshot2;
      this.draft = structuredClone(snapshot2.days);
      this.remote = null;
      this.status = status;
    }
    selectDevice(profile, device) {
      this.profile = profile;
      this.device = device;
      this.base = this.remote = this.draft = null;
    }
    async load(refreshDevices = true) {
      if (this.busy) return;
      const generation = this.generation;
      this.busy = true;
      this.status = "loading";
      this.render();
      try {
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
          this.compare(current, "ready");
        } else {
          this.apply(current, "ready");
        }
      } catch (error) {
        if (generation !== this.generation) return;
        this.status = error.message === "invalid" ? "invalid" : "readError";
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
      const changed = current.revision !== this.base.revision || current.editable !== this.base.editable || Object.keys(changes(this.base.days, current.days)).length;
      this.remote = changed ? current : null;
      this.status = changed ? "conflict" : unchanged;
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
        if (verified(current, this.draft)) {
          this.apply(current, this.serverDemo ? "demoSaved" : this.demo ? "simulated" : "saved");
        } else {
          this.compare(current);
        }
      } catch {
        if (generation !== this.generation) return;
        try {
          const current = await this.fetchSchedule();
          if (generation === this.generation) this.compare(current);
        } catch {
          if (generation === this.generation) this.status = "recheck";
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
      <header class="row between"><div><h2>${t.title}</h2><small id="device"></small></div>
        <button id="refresh">${t.refresh}</button></header>
      <label id="picker" ${this.demo || this.serverDemo ? "" : "hidden"}>${this.inventory ? t.haDevice : t.device}
        <select id="profile"></select>
        <small id="switchHint" hidden>${t.switchHint}</small>
      </label>
      <main ${this.base ? "" : "hidden"}>
        <h3>${t.week}</h3>
        <div class="week" id="week"></div>
        <div class="axis muted"><span>00</span><span>06</span><span>12</span><span>18</span><span>24</span></div>
        <div class="row legend muted">${this.modes.map((mode) => `<span><i class="${mode === HOLD ? "hold" : "charge"}"></i>${this.modeName(mode)}</span>`).join("")}
          <span><i class="idle"></i>${t.idle}</span></div>
        <section>
          <div class="row between"><h3>${this.dayName(this.day)}</h3>
            <button id="copy" aria-expanded="false">${t.copy}</button></div>
          <div id="copyPanel" class="panel" hidden>
            <p>${t.copyHint}</p><div class="targets row"></div>
            <div class="row"><button id="replace" disabled>${t.replace}</button>
              <button id="cancelCopy">${t.cancel}</button></div>
          </div>
          <div id="slots"></div><p class="muted" id="midnight" hidden>${t.midnight}</p>
          <button id="add">+ ${t.add}</button>
        </section>
      </main>
      <footer>
        <p id="status" role="status" aria-live="polite"></p>
        <div class="row" id="actions" ${this.base ? "" : "hidden"}>
          <button id="save" class="primary">${t.save}</button>
          <button id="discard">${t.discard}</button>
        </div>
        <div id="diff" hidden class="panel"></div>
        <div id="confirm" hidden class="panel"><p></p><div class="row">
          <button id="yes" class="danger"></button><button id="no">${t.cancel}</button>
        </div></div>
      </footer>
      <section id="testMode" ${this.serverDemo ? "" : "hidden"}>
        <label>${t.scenario}<select id="demoScenario">
          <option value="normal">${t.normal}</option>
          <option value="conflict">${t.fakeConflict}</option>
          <option value="unconfirmed">${t.fakeUnconfirmed}</option>
        </select></label>
      </section></ha-card>`;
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
      this.el("discard").onclick = () => this.confirm(
        t.discardAsk,
        this.remote ? t.applyRemote : t.discard,
        () => {
          if (this.status === "deviceMissing") {
            this.base = this.remote = this.draft = null;
            this.load();
            return;
          }
          this.apply(this.remote || this.base, "ready");
          this.render();
        }
      );
      this.update();
    }
    confirm(text, action, callback) {
      const panel = this.el("confirm");
      panel.hidden = false;
      panel.querySelector("p").textContent = text;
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
      if (!slots.length) this.el("slots").innerHTML = `<p class="muted">${t.empty}</p>`;
      for (const [i, slot] of slots.entries()) {
        const row = document.createElement("div");
        row.className = "slot";
        row.innerHTML = `<label>${t.start}<input type="time"></label>
        <label>${t.end}<input type="time"></label>
        <label>${t.mode}<select>${this.modes.map((mode) => `<option value="${mode}">${this.modeName(mode)}</option>`).join("")}</select></label>
        <button aria-label="${t.remove} \xB7 ${i + 1}">${t.remove}</button>`;
        for (const [j, key] of ["start", "end", "mode"].entries()) {
          const input = row.querySelectorAll("input,select")[j];
          input.value = slot[key] === "24:00" ? "00:00" : slot[key];
          input.disabled = this.locked || key === "mode" && this.modes.length === 1;
          input.oninput = () => {
            slot[key] = key === "end" && input.value === "00:00" ? "24:00" : input.value;
            this.update();
          };
        }
        const remove = row.querySelector("button");
        remove.disabled = this.locked;
        remove.onclick = () => {
          slots.splice(i, 1);
          this.render();
        };
        this.el("slots").append(row);
      }
    }
    update() {
      const t = this.t;
      const dirty = this.dirty;
      const edited = Object.keys(dirty).length > 0;
      const problem = this.problem();
      this.el("profile").disabled = this.busy || edited;
      this.el("switchHint").hidden = !edited || this.busy;
      this.el("week").replaceChildren();
      for (const day of DAYS) {
        const button = document.createElement("button");
        button.className = "day";
        button.disabled = this.busy;
        button.dataset.day = day;
        button.setAttribute("aria-pressed", String(this.day === day));
        button.setAttribute("aria-label", [
          this.dayName(day),
          this.describe(this.draft[day]),
          dirty[day] ? t.changed : ""
        ].filter(Boolean).join(" \xB7 "));
        button.innerHTML = `<span>${this.dayName(day, true)}${dirty[day] ? " *" : ""}</span><span class="track"></span>`;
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
        }
        button.onclick = () => {
          this.day = day;
          this.render();
          this.el("week").querySelector('[aria-pressed="true"]').focus({ preventScroll: true });
        };
        this.el("week").append(button);
      }
      this.el("midnight").hidden = !this.draft[this.day].some((slot) => slot.end === "24:00");
      this.el("add").disabled = this.locked || !freeSlot(this.draft[this.day], this.profile);
      this.el("copy").disabled = this.locked || !!validate(this.draft[this.day], this.profile);
      this.el("replace").disabled = this.el("copy").disabled || !this.el("copyPanel").querySelector("input:checked");
      this.el("confirm").hidden = true;
      const failure = ["invalid", "readError", "recheck", "updateDemo", "deviceMissing"].includes(this.status);
      this.el("save").disabled = this.locked || !edited || !!problem || !!this.remote || failure;
      this.el("discard").disabled = this.busy || !edited && !this.remote;
      this.el("discard").textContent = this.remote ? t.applyRemote : t.discard;
      this.el("refresh").textContent = edited ? t.check : t.refresh;
      const status = this.el("status");
      const warn = failure || this.remote || edited && this.status === "unconfirmed";
      status.className = !this.busy && (warn || problem) ? "error" : "muted";
      let message = this.status;
      if (!this.busy && !warn) {
        if (!this.base.editable) message = "readOnly";
        else if (edited) message = "editing";
        else if (message === "unconfirmed") message = "ready";
      }
      status.textContent = this.busy ? t[message] : problem || t[message];
      const diff = this.el("diff");
      diff.hidden = !this.remote;
      if (this.remote) {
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
