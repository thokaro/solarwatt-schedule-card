import assert from "node:assert/strict";
import test from "node:test";
import { CHARGE, HOLD, changes, freeSlot, request, snapshot, validate, verified } from "../src/schedule.js";
import { createDemo } from "../src/demo.js";

const slot = (start, end) => ({ start, end, mode: HOLD });

test("wallbox and plug use the demo actions with explicit targets and only ON", async () => {
  const memory = createDemo();
  for (const profile of ["wallbox", "plug"]) {
    const calls = [];
    const send = message => {
      calls.push(message);
      return memory.callWS({ ...message, target: { device_id: message.service_data.device } });
    };
    const plan = await request(send, profile, undefined, "normal", profile);
    const on = { start: "03:00", end: "10:00", mode: "ON" };
    assert.deepEqual(validate([on], profile), null);
    assert.equal(validate([on]), "invalid");
    assert.equal(validate([slot("02:00", "03:00")], profile), "invalid");
    assert.equal(validate([on, on], profile), "overlap");
    assert.throws(() => snapshot(plan, profile));
    assert.throws(() => snapshot(plan, "demo", profile));
    const data = {revision: plan.revision, changes: { wednesday: [on] }};
    const saved = await request(send, profile, data, "normal", profile);
    assert.deepEqual(saved.days.wednesday, [on]);
    assert.deepEqual(calls.map(c => c.service), ["get_schedule", "set_schedule"]);
    assert.ok(calls.every(c => c.domain === "solarwatt_schedule_demo" && !c.target));
    assert.deepEqual(calls[0].service_data, { device: profile });
    assert.deepEqual(calls[1].service_data, { ...data, device: profile, scenario: "normal" });
  }
});

test("valid adjacent slots, including the last minute, and invalid times", () => {
  assert.equal(validate([slot("23:59", "24:00"), slot("00:00", "23:59")]), null);
  assert.equal(validate([slot("05:30", "07:00"), slot("04:00", "06:00")]), "overlap");
  for (const [start, end] of [["06:00","05:00"],["12:00","12:00"],["23:00","00:00"],
    ["24:00","24:00"],["22:00","24:01"],["09:60","10:30"],["","11:00"]]) {
    assert.equal(validate([slot(start, end)]), "timeError");
  }
  assert.deepEqual(freeSlot([slot("00:00", "15:31"), slot("15:45", "24:00")]), slot("15:31","15:45"));
  assert.equal(freeSlot([slot("00:00", "24:00")]), null);
});

test("incomplete or foreign responses cannot be saved as an empty week", async () => {
  const valid = await request(createDemo().callWS, "one");
  assert.throws(() => snapshot(valid, "two"));
  for (const mutate of [
    x => delete x.days.monday,
    x => x.days.monday[0].mode = "UNKNOWN",
    x => x.days.monday[0].isUserSchedule = false,
    x => x.days.tuesday = null,
    x => x.revision = "",
    x => delete x.editable,
  ]) {
    const bad = structuredClone(valid);
    mutate(bad);
    assert.throws(() => snapshot(bad, "one"));
  }
});

test("send only edits, including an explicit empty day, and verify the whole week", async () => {
  const demo = createDemo();
  const original = await request(demo.callWS, "battery");
  const draft = structuredClone(original.days);
  draft.tuesday.reverse();
  draft.wednesday = [];
  draft.saturday = [{ ...slot("10:00","11:00"), mode: CHARGE }];
  const payload = { revision: original.revision, changes: changes(original.days, draft) };
  assert.deepEqual(payload.changes, { wednesday: [], saturday: draft.saturday });
  const result = await request(message => {
    assert.deepEqual(message, { type:"call_service", domain:"solarwatt_manager",
      service:"set_schedule", target:{device_id:"battery"}, service_data:payload,
      return_response:true });
    return demo.callWS(message);
  }, "battery", payload);
  assert.equal(verified(result, draft), true);
  assert.equal(verified({...result, confirmed:false}, draft), false);
  result.days.friday = [];
  assert.equal(verified(result, draft), false);
  await assert.rejects(request(demo.callWS, "battery", payload), /conflict/);
});
