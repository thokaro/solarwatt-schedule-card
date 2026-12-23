import { DAYS, CHARGE, HOLD, PROFILES, changes, discover, freeSlot, minutes, request, validate, verified } from "./schedule.js";
import { createDemo } from "./demo.js";
import de from "./translations/de.json";
import en from "./translations/en.json";
import css from "./card.css";
import icon from "../brand/icon.png";

const tag = "solarwatt-schedule-card";
const messages = { de, en };
const language = code => code?.split("-")[0] === "de" ? "de" : "en";

class SolarwattScheduleCard extends HTMLElement {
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

  get t() { return messages[this.locale]; }
  get modes() { return PROFILES[this.profile].modes; }
  modeName(mode) {
    if (mode === HOLD) return this.t.hold;
    if (mode === CHARGE) return this.t.charge;
    return this.profile === "wallbox" ? this.t.enableCharging : this.t.on;
  }
  get dirty() { return changes(this.base.days, this.draft); }
  get locked() { return this.busy || !this.base?.editable || this.awaitingReadback; }
  el(id) { return this.shadowRoot.getElementById(id); }
  dayName(day, short = false) {
    return new Intl.DateTimeFormat(this.locale, { weekday: short ? "short" : "long" })
      .format(new Date(2024, 0, DAYS.indexOf(day) + 1)).replace(".", "");
  }

  setConfig(config) {
    const demo = config.demo === true;
    const server = config.demo === "server";
    const device = typeof config.device_id === "string" && config.device_id.trim();
    if (((demo || server) && config.device_id != null) || (config.device_id != null && !device) ||
        (!server && config.demo != null && typeof config.demo !== "boolean")) throw new Error(this.t.config);
    this.locale = language(config.language || this.ha?.language || navigator.language);
    const profile = config.demo_device ?? "battery";
    if (typeof profile !== "string" || !Object.hasOwn(PROFILES, profile) ||
        (!demo && !server && config.demo_device != null)) throw new Error(this.t.config);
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
      this.inventory = this.live || (server && this.ha?.services?.solarwatt_schedule_demo?.list_schedule_devices) ? [] : null;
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
    if (this.live && ["managerMissing", "managerUpdate"].includes(this.status) &&
        this.ha.services && !this.managerIssue()) {
      this.load();
      return;
    }
    this.start();
    if (this.live && this.isConnected && this.base && !this.busy && (!this.remote || this.awaitingReadback) &&
        this.scheduleChanged(previous, value) && !this.shadowRoot.activeElement?.matches("input, select") &&
        this.el("confirm").hidden && (this.awaitingReadback || !Object.keys(this.dirty).length)) {
      this.load(false);
    }
  }

  scheduleChanged(previous, current) {
    // Use the diagnostic only as a signal. Only get_schedule supplies a complete, revisioned week.
    if (!current.entities || !previous?.states || !current.states) return false;
    if (this.watchedEntities !== current.entities || this.watchedDevice !== this.device) {
      this.watchedEntities = current.entities;
      this.watchedDevice = this.device;
      this.scheduleEntity = Object.values(current.entities).find(entity =>
        entity.device_id === this.device && entity.platform === "solarwatt_manager" &&
        entity.translation_key === "schedule_text")?.entity_id;
    }
    if (!this.scheduleEntity) return false;
    const before = previous.states[this.scheduleEntity];
    const after = current.states[this.scheduleEntity];
    if (!after || after === before || ["unknown", "unavailable"].includes(after.state)) return false;
    if (this.awaitingReadback && ["released", "timeout"].includes(after.attributes?.measurement) &&
        after.attributes.measurement !== before?.attributes?.measurement) return true;
    if (!after.attributes?.schedule && ["updating", "clearing", "partial", "failed", "timeout"].includes(after.attributes?.measurement)) return false;
    return after.state !== before?.state || after.attributes?.schedule !== before?.attributes?.schedule ||
      after.attributes?.automatic_schedule !== before?.attributes?.automatic_schedule;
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
    return manager.list_schedule_devices && manager.get_schedule && manager.set_schedule
      ? null : "managerUpdate";
  }

  connectedCallback() { this.start(); }
  getCardSize() { return Math.ceil(this.offsetHeight / 50) || 18; }
  start() {
    if (!this.isConnected || this.started || !this.config || !(this.demo || this.ha)) return;
    this.started = true;
    this.load();
  }

  async fetchSchedule(data) {
    const provider = this.demo || this.ha;
    return request(message => provider.callWS(message), this.device, data,
      this.serverDemo ? this.scenario : null, this.profile);
  }

  apply(snapshot, status) {
    this.pending = null;
    this.base = snapshot;
    this.draft = structuredClone(snapshot.days);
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
        const devices = this.pinned ? available.filter(d => d.id === this.pinned) : available;
        if (generation !== this.generation) return;
        const selected = devices?.find(d => d.id === this.device && d.profile === this.profile);
        if (!selected && (devices || this.inventory)) {
          if (this.base && Object.keys(this.dirty).length) {
            this.status = "deviceMissing";
            return;
          }
          const next = devices?.find(d => d.profile === this.profile) || devices?.[0];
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
    this.base.pending_id = current.editable ? current.pending_id : undefined;
    if (current.pending) {
      this.remote = current.overlap_days || this.base.overlap_days ? current : null;
      this.status = "pending";
      return;
    }
    if (current.pending === false && this.pending) {
      this.pending = null;
      unchanged = "unconfirmed";
    }
    // A write can reach the portal even if its confirmation never reached HA.
    if (!Object.keys(changes(current.days, this.draft)).length) {
      this.apply(current, "matched");
      return;
    }
    const changed = current.revision !== this.base.revision ||
      current.editable !== this.base.editable || Object.keys(changes(this.base.days, current.days)).length;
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
        type: "call_service", domain: "solarwatt_manager", service: "release_schedule_lock",
        target: { device_id: this.device }, service_data: { pending_id: pendingId, confirm: true },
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
      // A transport error can follow a successful PUT. Check once, never repeat the write.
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
      if (issue) return this.dayName(day) + " · " + this.t[issue];
    }
    return "";
  }

  describe(slots) {
    return slots.map(slot => `${slot.start}–${slot.end} ${this.modeName(slot.mode)}`)
      .join(", ") || this.t.idle;
  }

  render() {
    const t = this.t;
    this.shadowRoot.innerHTML = `<style>${css}</style><ha-card lang="${this.locale}">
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
        <div class="row legend muted">${this.modes.map(mode =>
          `<span><i class="${mode === HOLD ? "hold" : "charge"}"></i>${this.modeName(mode)}</span>`).join("")}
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
    this.el("brand").src = icon;
    const picker = this.el("profile");
    if (this.inventory) {
      const counts = new Map();
      for (const { id, profile, name } of this.inventory) {
        const device = this.ha.devices?.[id];
        const label = device?.name_by_user || device?.name || name;
        const title = label ? label + " · " + t[profile] : t[profile];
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
      const match = this.inventory?.find(d => d.id === picker.value);
      if (this.inventory && !match) return;
      this.selectDevice(match?.profile ?? picker.value, match?.id ?? PROFILES[picker.value].id);
      this.generation++;
      this.load(false);
    };
    this.el("demoScenario").value = this.scenario;
    this.el("demoScenario").disabled = this.busy;
    this.el("demoScenario").onchange = event => { this.scenario = event.target.value; };
    this.el("device").textContent = this.live ? t.live : this.inventory ? t.localOnly :
      this.serverDemo ? t.serverDemo : "SOLARWATT · " + t.demo;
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
        line.textContent = this.dayName(day) + " · " + portal.days[day]
          .map(slot => this.describe([slot])).join("\n");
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
        line.textContent = this.dayName(day) + " · " + this.describe(automatic[day]);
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
      const empty = DAYS.every(day => !this.draft[day].length);
      if (this.live) {
        const name = picker.selectedOptions[0]?.textContent || t[this.profile];
        this.confirm((empty ? t.clearLive : t.saveLive) + " · " + name, t.send, () => this.save());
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
    this.el("discard").onclick = () => this.confirm(t.discardAsk,
      this.remote ? t.applyRemote : t.discard, () => {
        if (this.status === "deviceMissing") {
          this.base = this.remote = this.draft = this.pending = null;
          this.load();
          return;
        }
        this.apply(this.remote || this.base, "ready");
        this.render();
      });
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
    this.el("no").onclick = () => { panel.hidden = true; };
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
    const targets = new Set();
    for (const day of DAYS.filter(day => day !== this.day)) {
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
        <input class="hh" inputmode="numeric" maxlength="2" autocomplete="off" aria-label="${label} · ${t.hour}">
        <span aria-hidden="true">:</span>
        <input class="mm" inputmode="numeric" maxlength="2" autocomplete="off" aria-label="${label} · ${t.minute}">
        <button type="button" class="pick" tabindex="-1" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M12 20a8 8 0 1 0 0-16 8 8 0 0 0 0 16m0-18a10 10 0 1 1 0 20 10 10 0 0 1 0-20m.5 5v5.25l4.5 2.67-.75 1.23L11 13V7z"/></svg></button>
        <input type="time" class="picker" tabindex="-1" aria-hidden="true"></span></label>`;
      row.innerHTML = `${clock("start", t.start)}${clock("end", t.end)}
        <label>${t.mode}<span class="select-field mode-field"><select>${this.modes.map(mode =>
          `<option value="${mode}" data-hold="${mode === HOLD}">${this.modeName(mode)}</option>`).join("")}</select></span></label>
        <button aria-label="${t.remove} · ${i + 1}">${t.remove}</button>`;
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
      remove.onclick = () => { slots.splice(i, 1); this.render(); };
      this.el("slots").append(row);
    }
  }

  clock(box, slot, key) {
    // Hour and minute fields like Home Assistant's time input; 24:00 ends the day.
    const [hours, mins, picker] = box.querySelectorAll("input");
    const pick = box.querySelector(".pick");
    const max = key === "end" ? 24 : 23;
    const minuteStep = this.profile === "battery" ? 15 : 1;
    picker.step = "60";
    const show = () => { [hours.value, mins.value] = slot[key].split(":"); };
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
      input.onkeydown = event => {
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
    const today = DAYS[(new Date().getDay() + 6) % 7];
    for (const day of DAYS) {
      // A time field blurs before the next click. Keep the other days' click targets in place.
      const existing = week.querySelector(`[data-day="${day}"]`);
      if (existing && day !== this.day) continue;
      const button = document.createElement("button");
      button.className = day === today ? "day today" : "day";
      button.disabled = this.busy;
      button.dataset.day = day;
      button.setAttribute("aria-pressed", String(this.day === day));
      button.setAttribute("aria-label", [this.dayName(day), this.describe(this.draft[day]),
        dirty[day] ? t.changed : ""].filter(Boolean).join(" · "));
      button.innerHTML = `<span>${this.dayName(day, true)}${dirty[day] ? " *" : ""}</span><span class="track"></span>`;
      const barsByStart = this.base.overlap_days?.includes(day) ? new Map() : null;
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
    this.el("replace").disabled = this.el("copy").disabled ||
      !this.el("copyPanel").querySelector("input:checked");
    this.el("confirm").hidden = true;
    const failure = ["invalid", "readError", "releaseError", "recheck", "updateDemo", "managerMissing", "managerUpdate", "deviceMissing"].includes(this.status);
    const pending = this.awaitingReadback;
    this.el("release").hidden = this.busy || failure || !this.live || !this.base.editable ||
      !this.base.pending_id || !this.ha.services?.solarwatt_manager?.release_schedule_lock;
    this.el("save").disabled = this.locked || !edited || !!problem || !!this.remote || failure;
    this.el("discard").disabled = this.busy || (!edited && !this.remote);
    this.el("reset").disabled = this.locked || DAYS.every(day => !this.draft[day].length);
    this.el("discard").textContent = this.remote ? t.applyRemote : t.discard;
    this.el("refresh").textContent = edited || pending ? t.check : t.refresh;
    const status = this.el("status");
    const warn = failure || (this.remote && !pending) || (edited && this.status === "unconfirmed" && !this.pending);
    status.className = !this.busy && (warn || (!pending && problem)) ? "error" : "muted";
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
        line.textContent = this.dayName(day) + " · " + t.remote + " — " + this.describe(this.remote.days[day])
          + " · " + t.draft + " — " + this.describe(this.draft[day]);
        diff.append(line);
      }
    }
  }
}

if (!customElements.get(tag)) {
  customElements.define(tag, SolarwattScheduleCard);
  window.customCards ??= [];
  window.customCards.push({ type: tag, name: "SOLARWATT · " + messages[language(navigator.language)].title });
}
