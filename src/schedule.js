export const DAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"];
export const CHARGE = "BATTERY_CHARGE";
export const HOLD = "BATTERY_HOLD_CURRENT_SOC";

export const PROFILES = {
  battery: { id: "demo", modes: [HOLD, CHARGE] },
  wallbox: { id: "wallbox", modes: ["ON"] },
  plug: { id: "plug", modes: ["ON"] },
};

export function minutes(time) {
  if (time === "24:00") return 1440;
  if (typeof time !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return NaN;
  return Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
}

export function validate(slots, profile = "battery", allowSameStart = false) {
  if (!Array.isArray(slots)) return "invalid";
  let previous;
  let overlap = false;
  for (const slot of sorted(slots)) {
    if (!slot || !PROFILES[profile].modes.includes(slot.mode)) return "invalid";
    if (!(minutes(slot.start) < minutes(slot.end))) return "timeError";
    if (previous && minutes(slot.start) < minutes(previous.end)) {
      if (!allowSameStart || profile !== "battery" || previous.start !== slot.start ||
          previous.mode !== slot.mode || previous.end === slot.end) return "overlap";
      overlap = true;
    }
    previous = slot;
  }
  return allowSameStart && !overlap ? "invalid" : null;
}

function sorted(slots) {
  return [...slots].sort((a, b) => minutes(a?.start) - minutes(b?.start) || minutes(a?.end) - minutes(b?.end));
}

export function changes(before, after) {
  const result = {};
  for (const day of DAYS) {
    const a = sorted(before[day]);
    const b = sorted(after[day]);
    if (a.length !== b.length || b.some((slot, i) =>
      slot.start !== a[i].start || slot.end !== a[i].end || slot.mode !== a[i].mode)) {
      result[day] = b;
    }
  }
  return result;
}

export function freeSlot(slots, profile = "battery") {
  if (validate(slots, profile)) return null;
  let start = 0;
  for (const slot of [...sorted(slots), { start: "24:00" }]) {
    const end = minutes(slot.start);
    if (end > start) {
      const format = n => String(Math.floor(n / 60)).padStart(2, "0") + ":" + String(n % 60).padStart(2, "0");
      return { start: format(start), end: format(Math.min(end, start + 60)), mode: PROFILES[profile].modes[0] };
    }
    start = minutes(slot.end);
  }
  return null;
}

function validWeek(days, profile, overlapDays = []) {
  return days && Object.keys(days).length === 7 && DAYS.every(day =>
    !validate(days[day], profile, overlapDays.includes(day)) && days[day].every(slot =>
      Object.keys(slot).every(key => ["start", "end", "mode"].includes(key))));
}

// A partial response must never turn missing days into deletions.
export function snapshot(response, device, profile = "battery") {
  if (response?.device_id !== device || typeof response.revision !== "string" ||
      !response.revision.trim() || typeof response.editable !== "boolean" ||
      (response.pending !== undefined && typeof response.pending !== "boolean") ||
      (response.pending_id !== undefined &&
        (response.pending !== true || typeof response.pending_id !== "string" || !response.pending_id.trim())) ||
      (response.automatic_days !== undefined && !validWeek(response.automatic_days, profile)) ||
      (response.overlap_days !== undefined && (!Array.isArray(response.overlap_days) ||
        !response.overlap_days.length || !response.overlap_days.every(day => DAYS.includes(day)) ||
        new Set(response.overlap_days).size !== response.overlap_days.length)) ||
      !validWeek(response.days, profile, response.overlap_days)) {
    throw new Error("invalid");
  }
  return structuredClone(response);
}

export async function discover(hass, live = false) {
  const { response } = await hass.callWS({
    type: "call_service", domain: live ? "solarwatt_manager" : "solarwatt_schedule_demo",
    service: "list_schedule_devices", service_data: {}, return_response: true,
  });
  const devices = response?.devices;
  if (typeof response?.configured !== "boolean" || !Array.isArray(devices) ||
      devices.some(d => !d || typeof d.id !== "string" || !d.id.trim() ||
        typeof d.name !== "string" || typeof d.profile !== "string" || !Object.hasOwn(PROFILES, d.profile)) ||
      new Set(devices.map(d => d.id)).size !== devices.length) throw new Error("invalid");
  return live || response.configured ? devices : null;
}

export async function request(callWS, device, data, demoScenario = null, profile = "battery") {
  const serverDemo = demoScenario !== null;
  const registered = serverDemo && device !== PROFILES[profile].id;
  const generic = !serverDemo || registered || profile !== "battery";
  const service = generic ? "schedule" : "battery_schedule";
  const { response } = await callWS({
    type: "call_service",
    domain: serverDemo ? "solarwatt_schedule_demo" : "solarwatt_manager",
    service: (data ? "set_" : "get_") + service,
    ...(serverDemo ? {} : { target: { device_id: device } }),
    service_data: {
      ...data,
      ...(serverDemo && generic ? { device: profile } : {}),
      ...(registered ? { registry_id: device } : {}),
      ...(serverDemo && data ? { scenario: demoScenario } : {}),
    },
    return_response: true,
  });
  return snapshot(response, device, profile);
}

export function verified(response, draft) {
  return response.confirmed === true && !Object.keys(changes(response.days, draft)).length;
}
