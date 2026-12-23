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
  const lastMinute = [slot("23:59", "24:00"), slot("00:00", "23:59")];
  assert.equal(validate(lastMinute), null);
  assert.equal(validate([slot("23:45", "24:00"), slot("00:00", "23:45")]), null);
  assert.equal(validate([slot("05:30", "07:00"), slot("04:00", "06:00")]), "overlap");
  for (const [start, end] of [["06:00","05:00"],["12:00","12:00"],["23:00","00:00"],
    ["24:00","24:00"],["22:00","24:01"],["09:60","10:30"],["","11:00"]]) {
    assert.equal(validate([slot(start, end)]), "timeError");
  }
  assert.deepEqual(freeSlot([slot("00:00", "15:30"), slot("15:45", "24:00")]), slot("15:30","15:45"));
  for (const profile of ["wallbox", "plug"]) {
    const on = (start, end) => ({ start, end, mode: "ON" });
    assert.deepEqual(freeSlot([on("00:00", "15:31"), on("15:45", "24:00")], profile), on("15:31","15:45"));
  }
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
    x => x.automatic_days = { tuesday: [] },
    x => x.pending = "false",
    x => x.pending_id = "unexpected",
    x => { x.pending = true; x.pending_id = 42; },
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


test("battery times keep minute precision for manual and automatic windows", async () => {
  const valid = await request(createDemo().callWS, "one");
  valid.days.monday = [slot("03:00", "03:05")];
  valid.automatic_days = structuredClone(valid.days);
  const loaded = snapshot(valid, "one");
  assert.equal(loaded.days.monday[0].end, "03:05");
  assert.equal(validate(loaded.days.monday), null);
  assert.equal(validate([slot("03:05", "03:15")]), null);
  assert.equal(validate([slot("03:00", "03:15")]), null);
});

test("only explicitly marked same-start battery overlaps are readable", async () => {
  const valid = await request(createDemo().callWS, "one");
  const short = slot("03:00", "03:15");
  const long = slot("03:00", "03:45");
  valid.days.wednesday = [long, short];
  assert.throws(() => snapshot(valid, "one"));
  valid.overlap_days = ["wednesday"];
  const loaded = snapshot(valid, "one");
  assert.deepEqual(loaded.days.wednesday, [long, short]);
  assert.equal(validate(loaded.days.wednesday), "overlap");
  assert.equal(freeSlot(loaded.days.wednesday), null);
  loaded.days.wednesday.reverse();
  assert.deepEqual(changes(valid.days, loaded.days), {});
  for (const marker of [null, [], ["monday"], ["wednesday", "wednesday"], ["wednesday", "other"]]) {
    assert.throws(() => snapshot({...valid, overlap_days:marker}, "one"));
  }
  assert.throws(() => snapshot({...valid, automatic_days:valid.days}, "one"));
  for (const slots of [[short], [short, short], [short, {...long, mode:CHARGE}],
    [short, {...long, start:"03:10"}], [long, short, null]]) {
    assert.throws(() => snapshot({...valid, days:{...valid.days, wednesday:slots}}, "one"));
  }
});
