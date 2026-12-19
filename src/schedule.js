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

export function validate(slots, profile = "battery") {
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

// A partial response must never turn missing days into deletions.
export function snapshot(response, device, profile = "battery") {
  if (response?.device_id !== device || typeof response.revision !== "string" ||
      !response.revision.trim() || typeof response.editable !== "boolean" ||
      !response.days || Object.keys(response.days).length !== 7 ||
      DAYS.some(day => validate(response.days[day], profile) || response.days[day].some(slot =>
        Object.keys(slot).some(key => !["start", "end", "mode"].includes(key))))) {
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
