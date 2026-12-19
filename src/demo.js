import { DAYS, CHARGE, HOLD, PROFILES } from "./schedule.js";

function initial(device) {
  const slots = device === "wallbox" ? [{ start: "02:00", end: "03:00", mode: "ON" }]
    : device === "plug" ? [{ start: "04:15", end: "07:15", mode: "ON" }] : [
    { start: "01:00", end: "05:00", mode: HOLD },
    { start: "05:00", end: "06:00", mode: CHARGE },
  ];
  return {
    version: 1,
    days: Object.fromEntries(DAYS.map((day, i) => [day, i < 5 ? structuredClone(slots) : []])),
  };
}

export function createDemo() {
  const schedules = new Map();
  let mode = "normal";
  return {
    setScenario(value) { mode = value; },
    async callWS(message) {
      const device_id = message.target.device_id;
      if (!schedules.has(device_id)) schedules.set(device_id, initial(device_id));
      const schedule = schedules.get(device_id);
      const { days } = schedule;
      const write = message.service.startsWith("set_");
      const { revision, changes } = message.service_data;
      await new Promise(resolve => setTimeout(resolve, write ? 550 : 70));
      if (write) {
        if (mode === "conflict") {
          const conflictMode = PROFILES[device_id]?.modes?.[0] ?? HOLD;
          days.sunday = days.sunday.length ? [] : [{ start: "13:00", end: "14:00", mode: conflictMode }];
          schedule.version++;
        }
        if (revision !== String(schedule.version)) throw new Error("conflict");
        if (mode !== "unconfirmed") {
          Object.assign(days, structuredClone(changes));
          schedule.version++;
        }
      }
      return { response: {
        device_id, revision: String(schedule.version), editable: true, days: structuredClone(days),
        ...(write ? { confirmed: mode !== "unconfirmed" } : {}),
      } };
    },
  };
}
