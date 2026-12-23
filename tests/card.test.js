import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { fileURLToPath } from "node:url";
import { readFile } from "node:fs/promises";

let browser;
before(async () => {
  browser = await chromium.launch({ channel: "chrome", headless: true });
});
after(async () => { await browser?.close(); });

const time = (slot, key) => {
  const box = slot.locator(`.time[data-key="${key}"]`);
  return {
    async fill(value) {
      const [hours, minutes] = value.split(":");
      await box.locator(".hh").fill(hours);
      await box.locator(".mm").fill(minutes);
      await box.locator(".mm").blur();
    },
    async value() {
      return (await box.locator(".hh").inputValue()) + ":" + (await box.locator(".mm").inputValue());
    },
    isDisabled: () => box.locator(".hh").isDisabled(),
  };
};

async function demo(t, width = 820, lang = "de") {
  const page = await browser.newPage({ viewport: { width, height: 1180 }, colorScheme: "light" });
  const errors = [];
  page.on("pageerror", err => errors.push(err.message));
  page.on("request", req => { if (!req.url().startsWith("file:")) errors.push(req.url()); });
  t.after(async () => { await page.close(); assert.deepEqual(errors, []); });
  await page.goto(new URL("../dist/demo-" + lang + ".html", import.meta.url).href);
  await page.locator(".slot").first().waitFor({ timeout: 3500 });
  page.setDefaultTimeout(4000);
  return page;
}

test("demo device picker protects edits and separates saved ON schedules", async t => {
  const page = await demo(t, 360);
  const picker = page.locator("#profile");
  const start = time(page.locator(".slot").first(), "start");
  const selectDevice = async (device, label) => {
    await picker.selectOption(device);
    await page.locator(".legend").getByText(label).waitFor();
    assert.equal(await page.locator(".slot select").first().inputValue(), "ON");
    assert.equal(await page.locator(".slot select").first().isDisabled(), true);
  };
  await selectDevice("wallbox", "Laden freigeben");
  await start.fill("01:15");
  assert.ok(await picker.isDisabled());
  assert.ok(await page.locator("#switchHint").isVisible());
  await page.locator("#save").click();
  await page.getByText("Übernahme bestätigt (simuliert)").waitFor();
  await selectDevice("plug", "Einschalten");
  assert.equal(await start.value(), "04:15");
  await page.locator("#add").click();
  assert.equal(await page.locator(".slot select").last().inputValue(), "ON");
  await page.locator("#save").click();
  await page.getByText("Übernahme bestätigt (simuliert)").waitFor();
  await selectDevice("wallbox", "Laden freigeben");
  assert.equal(await start.value(), "01:15");
  assert.equal(await page.locator(".slot").count(), 1);
  await picker.selectOption("battery");
  await page.locator(".legend").getByText("Ladezustand halten").waitFor();
  assert.equal(await start.value(), "01:00");
  assert.equal(await page.locator(".slot").count(), 2);
  await selectDevice("plug", "Einschalten");
  assert.equal(await page.locator(".slot").count(), 2);
});

test("header embeds the SOLARWATT integration icon without another request", async t => {
  const page = await demo(t, 390);
  const logo = page.locator("header img");
  const source = await readFile(new URL("../brand/icon.png", import.meta.url));
  assert.equal(await logo.getAttribute("src"), "data:image/png;base64," + source.toString("base64"));
  assert.equal(await logo.evaluate(async img => {
    await img.decode();
    return img.naturalWidth;
  }), 256);
  assert.ok(await logo.isVisible());
  await page.setViewportSize({ width: 320, height: 1000 });
  await page.locator("#add").click();
  assert.ok(await page.locator("#refresh").evaluate(btn => btn.scrollWidth <= btn.clientWidth));
  assert.ok(await page.locator("header").evaluate(el => el.scrollWidth <= el.clientWidth));
});

test("device and mode pickers reserve room for the arrow and follow the selected mode", async t => {
  const page = await demo(t, 340);
  const picker = page.locator("#profile");
  const mode = page.locator(".slot select").first();
  for (const field of [picker, mode]) {
    const [inset, space] = await field.evaluate(select => [
      parseFloat(getComputedStyle(select.parentElement, "::after").right),
      parseFloat(getComputedStyle(select).paddingRight),
    ]);
    assert.ok(inset >= 14 && space >= inset + 20);
  }
  await picker.evaluate(select => { select.selectedOptions[0].textContent = "SOLARWATT Battery vision three · Batterie"; });
  assert.ok(await page.locator("#picker").evaluate(el => el.scrollWidth <= el.clientWidth));
  const color = () => mode.evaluate(select => getComputedStyle(select.parentElement, "::before").backgroundColor);
  const before = await color();
  // Customizable selects open their picker on arrow keys, so choose the other mode directly.
  await mode.selectOption((await mode.inputValue()) === "BATTERY_CHARGE" ? "BATTERY_HOLD_CURRENT_SOC" : "BATTERY_CHARGE");
  assert.notEqual(await color(), before);
  assert.ok(await picker.isDisabled());
});

test("clear week empties the whole draft and still asks before saving", async t => {
  const page = await demo(t);
  const reset = page.locator("#reset");
  await reset.click();
  assert.equal(await page.locator(".slot").count(), 0);
  assert.equal(await page.locator(".bar").count(), 0);
  assert.ok(await reset.isDisabled());
  await page.getByText("Ungespeicherte Änderungen").waitFor();
  await page.locator("#save").click();
  await page.getByText("Alle Zeitfenster dieser Woche löschen?").waitFor();
  await page.locator("#no").click();
  await page.locator("#discard").click();
  await page.locator("#yes").click();
  assert.equal(await page.locator(".slot").count(), 2);
  assert.ok(await reset.isEnabled());
});

test("weekly overview, mobile layout and copying a day without linking drafts", async t => {
  const page = await demo(t);
  assert.equal(await page.locator(".day").count(), 7);
  for (const width of [830, 675, 390, 320]) {
    await page.setViewportSize({ width, height: 1200 });
    const overflow = await page.locator("ha-card").evaluate(el =>
      [el, ...el.querySelectorAll("header,.slot,.row,.week,section,footer")].some(n => n.scrollWidth > n.clientWidth + 1));
    assert.equal(overflow, false, "overflow at " + width);
    const week = await page.locator(".week").boundingBox();
    assert.ok(week.height <= 330, "compact week at " + width);
    const rows = await page.locator(".day").evaluateAll(days => days.map(day => day.offsetHeight));
    assert.ok(rows.every(height => height >= 38 && height <= 40), "day targets at " + width);
  }
  await page.locator("#copy").click();
  await page.locator('input[value="saturday"]').check();
  await page.locator("#replace").click();
  await page.locator('[data-day="saturday"]').click();
  await page.getByRole("button", { name: "Entfernen · 1" }).click();
  await page.locator('[data-day="monday"]').click();
  assert.equal(await page.locator(".slot").count(), 2);
  await page.locator("#save").click();
  await page.getByText("Übernahme bestätigt (simuliert)").waitFor();
  await page.locator("#refresh").click();
  await page.getByText("Zeitplan geladen").waitFor();
  await page.locator('[data-day="saturday"]').click();
  assert.equal(await page.locator(".slot").count(), 1);
});

test("the distributed module registers a dynamically created card, isolates demo calls and guards clearing", async t => {
  const page = await browser.newPage({ colorScheme: "dark", viewport: { width: 420, height: 900 } });
  t.after(() => page.close());
  page.setDefaultTimeout(4000);
  await page.addScriptTag({ path: fileURLToPath(new URL("../dist/solarwatt-schedule-card.js", import.meta.url)) });
  await page.evaluate(() => {
    const element = document.createElement("solarwatt-schedule-card");
    element.setConfig({ demo: true });
    window.calls = 0;
    element.hass = { language: "de", callWS: () => { window.calls++; } };
    document.body.append(element);
  });
  await page.locator('[data-day="sunday"]').click();
  await page.locator("#copy").click();
  for (const box of await page.locator(".targets input").all()) await box.check();
  await page.locator("#replace").click();
  await page.locator("#save").click();
  await page.getByText("Alle Zeitfenster dieser Woche löschen?").waitFor();
  await page.locator("#no").click();
  assert.equal(await page.locator("#save").isEnabled(), true);
  await page.locator("#save").click();
  await page.locator("#yes").click();
  await page.getByText("Übernahme bestätigt (simuliert)").waitFor();
  assert.equal(await page.locator(".bar").count(), 0);
  assert.equal(await page.evaluate(() => window.calls), 0);
});

test("discovery lists individual HA devices, preserves drafts and never falls back to a sample", async t => {
  const page = await demo(t, 390);
  await page.evaluate(() => {
    const card = document.querySelector("solarwatt-schedule-card");
    window.calls = [];
    window.available = [
      { id: "one", profile: "plug", name: "Plug 1" },
      { id: "two", profile: "plug", name: "<b>Boiler</b>" },
      { id: "three", profile: "wallbox", name: "Garage" },
    ];
    const weeks = new Map();
    card.hass = {
      language: "de", devices: { one: { name_by_user: "Kaffeemaschine" } },
      services: { solarwatt_schedule_demo: { list_schedule_devices: {}, get_schedule: {} } },
      callWS: async message => {
        window.calls.push(message);
        if (message.service === "list_schedule_devices") {
          return {response: { configured: true, devices: structuredClone(window.available) }};
        }
        const { registry_id, changes } = message.service_data;
        if (!weeks.has(registry_id)) {
          const days = Object.fromEntries(Object.keys(window.startDays).map(day => [day, []]));
          days.monday = [{ start: "06:00", end: "08:00", mode: "ON" }];
          weeks.set(registry_id, days);
        }
        const days = weeks.get(registry_id);
        Object.assign(days, changes);
        return {response: { device_id: registry_id, days, editable: true, revision: "1", confirmed: true }};
      },
    };
    window.startDays = card.base.days;
    card.setConfig({ demo: "server" });
  });
  const picker = page.locator("#profile");
  await page.locator(".legend").getByText("Einschalten").waitFor();
  assert.deepEqual(await picker.locator("option").allTextContents(), [
    "Kaffeemaschine · Plug (Steckdose)", "<b>Boiler</b> · Plug (Steckdose)", "Garage · Wallbox",
  ]);
  assert.equal(await picker.inputValue(), "one");
  await picker.selectOption("two");
  const start = time(page.locator(".slot").first(), "start");
  await start.fill("05:30");
  await page.locator("#save").click();
  await page.getByText("Demo-Zeitplan in Home Assistant gespeichert").waitFor();
  const calls = await page.evaluate(() => window.calls);
  assert.ok(calls.every(c => c.domain === "solarwatt_schedule_demo"));
  assert.deepEqual(calls.map(c => c.service_data.registry_id), [undefined, "one", "two", "two"]);
  await picker.selectOption("one");
  assert.equal(await start.value(), "06:00");
  await start.fill("04:30");
  await page.evaluate(() => { window.available.shift(); });
  await page.locator("#refresh").click();
  await page.getByText(/Das Gerät ist nicht mehr verfügbar/).waitFor();
  assert.equal(await start.value(), "04:30");
  assert.ok(await page.locator("#save").isDisabled());
  await page.locator("#discard").click();
  await page.locator("#yes").click();
  await page.getByText("Zeitplan geladen").waitFor();
  assert.equal(await picker.inputValue(), "two");
  assert.equal(await start.value(), "05:30");
  await page.evaluate(() => { window.available = []; });
  await page.locator("#refresh").click();
  await page.getByText(/Keine passende Batterie/).waitFor();
  assert.equal(await picker.isVisible(), false);
  assert.equal(await page.locator("#save").isVisible(), false);
});

test("missing and outdated Manager show setup help and recover when services appear", async t => {
  const page = await demo(t, 320);
  await page.evaluate(() => {
    const card = document.querySelector("solarwatt-schedule-card");
    window.requests = [];
    card.hass = { language:"de", services:{}, callWS:async message => {
      window.requests.push(message.service);
      return {response:{configured:true, devices:[]}};
    }};
    card.setConfig(card.constructor.getStubConfig(card.ha));
  });
  const status = page.locator("#status");
  assert.match(await status.innerText(), /Manager ist nicht verfügbar/);
  await page.evaluate(() => {
    const card = document.querySelector("solarwatt-schedule-card");
    card.hass = {...card.ha, services:{solarwatt_manager:{get_schedule:{}}}};
  });
  await page.locator("#refresh").click();
  assert.match(await status.innerText(), /Zeitplanaktionen fehlen.*2026\.12\.1/);
  assert.deepEqual(await page.evaluate(() => window.requests), []);
  await page.evaluate(() => {
    const card = document.querySelector("solarwatt-schedule-card");
    card.hass = {...card.ha, services:{solarwatt_manager:{list_schedule_devices:{},get_schedule:{},set_schedule:{}}}};
  });
  await page.getByText(/Keine passende Batterie/).waitFor();
  assert.deepEqual(await page.evaluate(() => window.requests), ["list_schedule_devices"]);
});

test("portal card discovers without YAML ids and confirms the selected target before PUT", async t => {
  const page = await demo(t, 390);
  await page.evaluate(() => {
    const card = document.querySelector("solarwatt-schedule-card");
    const days = Object.fromEntries(Object.keys(card.base.days).map(day => [day, []]));
    days.monday = [{ start: "02:00", end: "03:00", mode: "ON" }];
    window.calls = [];
    const hass = {
      language: "de", services: { solarwatt_manager: { list_schedule_devices: {}, get_schedule: {}, set_schedule: {} } },
      callWS: async message => {
        window.calls.push(message);
        if (message.service === "list_schedule_devices") {
          return {response: { configured: true, devices: [{id:"garage", profile:"wallbox", name:"Garage"}] }};
        }
        const write = message.service === "set_schedule";
        if (write) Object.assign(days, message.service_data.changes);
        return {response:{ device_id:"garage", editable:true, days, revision:write ? "2" : "1", confirmed:write }};
      },
    };
    card.hass = hass;
    card.setConfig(card.constructor.getStubConfig(hass));
  });
  await page.locator(".legend").getByText("Laden freigeben").waitFor();
  assert.match(await page.locator("#device").innerText(), /Portal/);
  assert.ok(await page.locator("#testMode").isHidden());
  await time(page.locator(".slot").first(), "start").fill("01:15");
  await page.locator("#save").click();
  assert.match(await page.locator("#confirm").innerText(), /Garage/);
  await page.locator("#no").click();
  assert.equal(await page.evaluate(() => window.calls.length), 2);
  await page.locator("#save").click();
  await page.locator("#yes").click();
  await page.getByText("Zeitplan bestätigt").waitFor();
  const calls = await page.evaluate(() => window.calls);
  assert.deepEqual(calls.map(c => c.service), ["list_schedule_devices","get_schedule","set_schedule"]);
  assert.ok(calls.every(c => c.domain === "solarwatt_manager" && c.return_response));
  assert.deepEqual(calls[2].target, {device_id:"garage"});
  assert.deepEqual(calls[2].service_data, {revision:"1", changes:{
    monday:[{start:"01:15",end:"03:00",mode:"ON"}],
  }});
});

for (const outcome of ["matching", "read-only", "other day", "delayed"]) {
  test("plug readback after a failed save response: " + outcome, async t => {
    const page = await demo(t, 390);
    await page.evaluate(outcome => {
      const card = document.querySelector("solarwatt-schedule-card");
      const days = Object.fromEntries(Object.keys(card.base.days).map(day => [day, []]));
      days.monday = [{ start: "02:00", end: "03:00", mode: "ON" }];
      window.writes = [];
      let rereads = 0;
      const hass = {
        language: "de", services: { solarwatt_manager: { list_schedule_devices: {}, get_schedule: {}, set_schedule: {} } },
        callWS: async message => {
          if (message.service === "list_schedule_devices") {
            return {response: { configured: true, devices: [{id:"plug", profile:"plug", name:"Plug"}] }};
          }
          if (message.service === "set_schedule") {
            window.writes.push(message.service_data);
            throw new Error("Missing confirmation");
          }
          const updated = window.writes.length && (++rereads > 1 || outcome !== "delayed");
          if (updated) {
            Object.assign(days, window.writes[0].changes);
            if (outcome === "other day") days.sunday = days.monday;
          }
          return {response: {
            device_id: "plug", days, revision: updated ? "2" : "1",
            editable: !(updated && outcome === "read-only"),
          }};
        },
      };
      card.hass = hass;
      card.setConfig({});
    }, outcome);
    const start = time(page.locator(".slot").first(), "start");
    await start.fill("01:15");
    await page.locator("#save").click();
    await page.locator("#yes").click();
    const status = page.locator("#status");
    if (outcome === "delayed") {
      assert.match(await status.innerText(), /Übernahme nicht bestätigt/);
      await page.locator("#refresh").click();
    }
    assert.equal(await start.value(), "01:15");
    assert.ok(await page.locator("#save").isDisabled());
    assert.equal(await page.evaluate(() => window.writes.length), 1);
    if (outcome === "other day") {
      assert.match(await status.innerText(), /Portalplan hat sich geändert/);
      assert.match(await page.locator("#diff").innerText(), /Sonntag/);
      assert.equal(await page.evaluate(() => document.querySelector("solarwatt-schedule-card").draft.sunday.length), 0);
    } else {
      assert.match(await status.innerText(), /Portalplan entspricht deinem Entwurf/);
      assert.ok(await page.locator("#diff").isHidden());
      assert.equal(await start.isDisabled(), outcome === "read-only");
      assert.equal(await page.evaluate(() => document.querySelector("solarwatt-schedule-card").base.revision), "2");
      if (outcome === "read-only") assert.match(await status.innerText(), /nur angezeigt/);
    }
  });
}

test("server card starts on a plug and never sends its draft to a battery", async t => {
  const page = await demo(t, 390);
  await page.evaluate(() => {
    const card = document.querySelector("solarwatt-schedule-card");
    const memory = card.demo;
    window.calls = [];
    card.hass = { language: "de", callWS: message => {
      window.calls.push(message);
      return memory.callWS({ ...message, target: { device_id: message.service_data.device } });
    }};
    card.setConfig({ demo: "server", demo_device: "plug" });
  });
  await page.locator(".legend").getByText("Einschalten").waitFor();
  await time(page.locator(".slot").first(), "start").fill("04:30");
  await page.locator("#save").click();
  await page.getByText("Demo-Zeitplan in Home Assistant gespeichert").waitFor();
  const calls = await page.evaluate(() => window.calls);
  assert.deepEqual(calls.map(c => c.service), ["get_schedule", "set_schedule"]);
  assert.ok(calls.every(c => c.domain === "solarwatt_schedule_demo" && c.service_data.device === "plug"));
  assert.deepEqual(calls[1].service_data.changes, {
    monday: [{ start: "04:30", end: "07:15", mode: "ON" }],
  });
});

test("server demo uses only the isolated HA actions and sends the selected scenario", async t => {
  const page = await demo(t);
  const config = await page.evaluate(() => {
    const card = document.querySelector("solarwatt-schedule-card");
    const memory = card.demo;
    window.calls = [];
    const ha = {
      language: "de",
      services: { solarwatt_schedule_demo: {} },
      callWS: async message => {
        window.calls.push(message);
        memory.setScenario(message.service_data.scenario || "normal");
        return memory.callWS({ ...message, target: { device_id: "demo" } });
      },
    };
    const stub = card.constructor.getStubConfig(ha);
    card.hass = ha;
    card.setConfig(stub);
    return stub;
  });
  assert.deepEqual(config, {demo:"server"});
  await page.locator("#demoScenario").selectOption("unconfirmed");
  await page.getByRole("button", { name: "Entfernen · 1" }).click();
  await page.locator("#save").click();
  await page.getByText(/Übernahme nicht bestätigt/).waitFor();
  await page.locator("#demoScenario").selectOption("normal");
  await page.locator("#save").click();
  await page.getByText("Demo-Zeitplan in Home Assistant gespeichert").waitFor();
  const calls = await page.evaluate(() => window.calls);
  assert.ok(calls.every(call => call.domain === "solarwatt_schedule_demo" &&
    call.type === "call_service" && call.return_response && !call.target));
  assert.deepEqual(calls.map(call => call.service_data.scenario), [undefined, "unconfirmed", "normal"]);
});

test("clicking an hour selects both digits and the next day responds on the first click", async t => {
  const page = await demo(t, 390);
  const hour = page.locator('.slot [data-key="start"] .hh').first();
  const wednesday = page.locator('[data-day="wednesday"]');
  await hour.click();
  assert.deepEqual(await hour.evaluate(el => [el.selectionStart, el.selectionEnd]), [0, 2]);
  await page.keyboard.press("ArrowUp");
  await wednesday.locator(".track").click();
  assert.equal(await wednesday.getAttribute("aria-pressed"), "true");
  await page.locator('[data-day="monday"]').click();
  assert.equal(await hour.inputValue(), "02");
  await hour.fill("");
  await wednesday.locator(".track").click();
  assert.equal(await wednesday.getAttribute("aria-pressed"), "true");
  await page.locator('[data-day="monday"]').click();
  assert.equal(await hour.inputValue(), "00");
});

test("time fields work like Home Assistant: hour and minute, arrows, limits and 24:00", async t => {
  const page = await demo(t, 390);
  const slot = page.locator(".slot").first();
  const hours = slot.locator('[data-key="start"] .hh');
  const minutes = slot.locator('[data-key="start"] .mm');
  assert.equal(await time(slot, "start").value(), "01:00");
  await hours.focus();
  await page.keyboard.type("7");
  assert.ok(await minutes.evaluate(el => el.matches(":focus")));
  await page.keyboard.type("x45");
  assert.equal(await time(slot, "start").value(), "07:45");
  await page.keyboard.press("ArrowUp");
  assert.equal(await minutes.inputValue(), "00");
  await minutes.press("ArrowDown");
  assert.equal(await minutes.inputValue(), "45");
  await hours.fill("31");
  assert.equal(await hours.inputValue(), "23");
  await hours.fill("02");
  await minutes.fill("");
  await minutes.blur();
  assert.equal(await time(slot, "start").value(), "02:00");
  await time(slot, "end").fill("24:30");
  assert.equal(await time(slot, "end").value(), "24:00");
  assert.equal(await page.evaluate(() => document.querySelector("solarwatt-schedule-card").draft.monday[0].start), "02:00");
  assert.match(await page.locator("#status").innerText(), /überschneiden/);
  await page.evaluate(() => { HTMLInputElement.prototype.showPicker = function () { window.picked = this.value; }; });
  await slot.locator('[data-key="start"] .pick').click();
  assert.equal(await page.evaluate(() => window.picked), "02:00");
  assert.equal(await page.locator(".slot").count(), 2);
  await slot.locator('[data-key="end"] .pick').click();
  assert.equal(await page.evaluate(() => window.picked), "00:00");
  await slot.locator('[data-key="end"] .picker').evaluate(el => {
    el.value = "03:30";
    el.dispatchEvent(new Event("change"));
  });
  assert.equal(await time(slot, "end").value(), "03:30");
});

test("overlap, midnight, simulated failure and portal conflict preserve user input", async t => {
  const page = await demo(t);
  const end = time(page.locator(".slot").first(), "end");
  await end.fill("05:15");
  assert.equal(await page.locator("#save").isDisabled(), true);
  assert.match(await page.locator("#status").innerText(), /überschneiden/);
  await end.fill("04:45");
  await page.locator("#scenario").selectOption("unconfirmed");
  await page.locator("#save").click();
  assert.equal(await page.locator("#add").isDisabled(), true);
  await page.getByText(/Übernahme nicht bestätigt/).waitFor();
  assert.equal(await end.value(), "04:45");
  await page.locator("#scenario").selectOption("conflict");
  await page.locator("#save").click();
  await page.locator("#diff").waitFor();
  assert.match(await page.locator("#diff").innerText(), /Sonntag/);
  assert.equal(await end.value(), "04:45");
  assert.equal(await page.locator("#save").isDisabled(), true);
  await page.locator("#discard").click();
  await page.locator("#no").click();
  assert.equal(await end.value(), "04:45");
  await page.locator("#discard").click();
  await page.locator("#yes").click();
  assert.equal(await end.value(), "05:00");
  await page.locator('[data-day="sunday"]').click();
  await end.fill("00:00");
  assert.equal(await end.value(), "24:00");
  assert.equal(await page.locator("#save").isEnabled(), true);
});

test("HA state updates do not fetch again or overwrite edits, stale device responses are ignored", async t => {
  const page = await demo(t, 600, "en");
  const state = await page.evaluate(async () => {
    const card = document.querySelector("solarwatt-schedule-card");
    const original = card.demo;
    const calls = [];
    let release;
    const ha = { language:"en", callWS: async message => {
      calls.push(message.target.device_id);
      if (message.target.device_id === "A") await new Promise(resolve => { release = resolve; });
      const reply = await original.callWS(message);
      if (message.target.device_id === "A") reply.response.days.monday = [];
      return reply;
    }};
    card.hass = ha;
    card.setConfig({device_id:"A"});
    card.setConfig({device_id:"B"});
    for (let i=0; i<100 && card.busy; i++) await new Promise(resolve => setTimeout(resolve, 10));
    card.shadowRoot.getElementById("add").click();
    for(let i=0;i<20;i++) card.hass = {...ha};
    release();
    await new Promise(resolve => setTimeout(resolve, 160));
    return { calls, device:card.base.device_id, count:card.draft.monday.length };
  });
  assert.deepEqual(state, { calls:["A","B"],device:"B",count:3 });
});

test("failed Wednesday recheck preserves the draft and follows only the selected schedule sensor", async t => {
  const page = await demo(t, 390);
  await page.evaluate(() => {
    const card = document.querySelector("solarwatt-schedule-card");
    const slot = { start: "00:00", end: "01:00", mode: "BATTERY_CHARGE" };
    const days = Object.fromEntries(Object.keys(card.base.days).map(day => [day, []]));
    days.tuesday = [slot];
    days.wednesday = [{...slot}];
    window.requests = [];
    window.online = true;
    const entity = "sensor.custom_name";
    const ha = {
      language: "de",
      services: { solarwatt_manager: { list_schedule_devices: {}, get_schedule: {}, set_schedule: {} } },
      entities: {
        [entity]: { entity_id: entity, platform: "solarwatt_manager", device_id: "battery", translation_key: "schedule_text" },
        "sensor.other": { entity_id: "sensor.other", platform: "solarwatt_manager", device_id: "other", translation_key: "schedule_text" },
      },
      states: { [entity]: {state: "A", attributes: { schedule: "A" }} },
      callWS: async message => {
        window.requests.push(message.service);
        if (message.service === "list_schedule_devices") {
          return {response: { configured: true, devices: [{id:"battery", profile:"battery", name:"Battery"}] }};
        }
        if (message.service === "set_schedule") {
          window.sent = message.service_data;
          throw { translation_domain: "solarwatt_manager", translation_key: "schedule_unconfirmed" };
        }
        if (!window.online) throw new Error("offline");
        return {response: {device_id:"battery", editable:true, days, revision: JSON.stringify(days)}};
      },
    };
    window.report = (name, state, attributes) => {
      ha.states = { ...ha.states, [name]: {state, attributes} };
      card.hass = { ...ha };
    };
    window.removeDay = day => { days[day] = []; };
    card.hass = { ...ha };
    card.setConfig({});
  });
  const wednesday = page.locator('[data-day="wednesday"]');
  await wednesday.click();
  await page.getByRole("button", { name: "Entfernen · 1" }).click();
  await page.locator("#save").click();
  await page.locator("#yes").click();
  await page.getByText(/Bestätigung des Managers steht noch aus/).waitFor();
  assert.ok(await page.locator("#save").isDisabled());
  assert.deepEqual(await page.evaluate(() => window.sent.changes), {wednesday: []});
  await page.evaluate(() => { window.online = false; });
  await page.locator("#refresh").click();
  await page.getByText(/Entwurf bleibt erhalten/).waitFor();
  assert.match(await wednesday.innerText(), /\*/);
  assert.ok(await page.locator("#save").isDisabled());
  assert.equal(await page.locator('[data-day="tuesday"] .bar').count(), 1);
  const count = await page.evaluate(() => window.requests.length);
  await page.evaluate(() => {
    window.online = true;
    window.report("sensor.other", "new", {});
    window.report("sensor.custom_name", "A", {schedule: "A", last_mismatch_seconds: 45});
    window.report("sensor.custom_name", "Portalstand nicht lesbar", {measurement: "updating"});
    window.report("sensor.custom_name", "unavailable", {});
  });
  assert.equal(await page.evaluate(() => window.requests.length), count);
  await page.evaluate(() => {
    window.removeDay("wednesday");
    window.report("sensor.custom_name", "B", {schedule: "B"});
  });
  await page.getByText(/Portalplan entspricht deinem Entwurf/).waitFor();
  assert.doesNotMatch(await wednesday.innerText(), /\*/);
  await page.evaluate(() => {
    window.removeDay("tuesday");
    window.report("sensor.custom_name", "Kein Zeitplan", {});
  });
  await page.getByText("Zeitplan geladen").waitFor();
  assert.equal(await page.locator(".bar").count(), 0);
  await page.locator("#add").click();
  await page.evaluate(() => window.report("sensor.custom_name", "C", {schedule:"C"}));
  assert.equal(await page.locator(".slot").count(), 1);
  const calls = await page.evaluate(() => window.requests);
  assert.deepEqual(calls.slice(count), ["get_schedule", "get_schedule"]);
  assert.equal(calls.filter(s => s === "set_schedule").length, 1);
});

test("automatic slots stay separate during a delayed reset and a second card sees the device guard", async t => {
  const page = await demo(t, 360);
  await page.evaluate(() => {
    const card = document.querySelector("solarwatt-schedule-card");
    card.id = "firstCard";
    const days = Object.fromEntries(Object.keys(card.base.days).map(day => [day, []]));
    const slot = { start: "00:00", end: "01:00", mode: "BATTERY_CHARGE" };
    const automatic_days = { ...days, monday: [slot], sunday: [slot] };
    days.monday = [slot];
    window.calls = [];
    let pending = false;
    window.complete = () => { days.monday = []; pending = false; };
    const hass = {
      language: "de",
      callWS: async message => {
        window.calls.push(message);
        if (message.service === "set_schedule") pending = true;
        return {response: {device_id: "battery", editable: true, days, automatic_days,
          confirmed: false, pending, revision: days.monday.length ? "1" : "2"}};
      },
    };
    card.hass = hass;
    card.setConfig({device_id:"battery"});
    window.openSecond = () => {
      const second = document.createElement("solarwatt-schedule-card");
      second.id = "secondCard";
      second.hass = hass;
      second.setConfig({device_id:"battery"});
      document.body.append(second);
    };
  });
  const first = page.locator("#firstCard");
  const auto = first.locator("#automatic");
  assert.match(await auto.innerText(), /Sonntag · 00:00–01:00 Laden/);
  assert.equal(await first.locator(".slot").count(), 1);
  assert.equal(await first.locator('[data-day="sunday"] .bar').count(), 0);
  await first.locator("#reset").click();
  assert.ok(await auto.isVisible());
  await first.locator("#save").click();
  assert.match(await first.locator("#confirm").innerText(), /Automatische Zeitfenster bleiben erhalten/);
  await first.locator("#yes").click();
  await first.getByText(/Bestätigung des Managers steht noch aus/).waitFor();
  assert.ok(await first.locator("#add").isDisabled());
  assert.ok(await first.locator("#save").isDisabled());
  assert.equal(await first.locator(".bar").count(), 0);
  assert.deepEqual(await page.evaluate(() => window.calls.map(m => m.service)), ["get_schedule", "set_schedule"]);
  assert.deepEqual(await page.evaluate(() => window.calls[1].service_data), {revision:"1", changes:{monday:[]}});
  await page.evaluate(() => window.openSecond());
  const second = page.locator("#secondCard");
  await second.getByText(/Bestätigung einer früheren Änderung/).waitFor();
  assert.ok(await second.locator("#reset").isDisabled());
  assert.equal(await second.locator(".bar").count(), 1);
  await page.evaluate(() => window.complete());
  await first.locator("#refresh").click();
  await first.getByText(/Portalplan entspricht deinem Entwurf/).waitFor();
  assert.ok(await first.locator("#add").isEnabled());
  assert.ok(await first.locator("#reset").isDisabled());
  assert.match(await first.locator("#slots").innerText(), /keine eigenen Zeitfenster/);
  assert.ok(await auto.isVisible());
  await second.locator("#refresh").click();
  assert.ok(await second.locator("#add").isEnabled());
  assert.equal(await second.locator(".bar").count(), 0);
  assert.equal(await page.evaluate(() => window.calls.filter(m => m.service === "set_schedule").length), 1);
});

test("an intervening automation blocks the write without claiming the draft was sent", async t => {
  const page = await demo(t);
  await page.evaluate(() => {
    const card = document.querySelector("solarwatt-schedule-card");
    const days = Object.fromEntries(Object.keys(card.base.days).map(day => [day, []]));
    card.hass = {
      language: "de",
      callWS: async message => {
        if (message.service === "set_schedule") throw {translation_key:"schedule_pending"};
        return {response:{device_id:"battery", editable:true, days, pending:false, revision:"1"}};
      },
    };
    card.setConfig({device_id:"battery"});
  });
  await page.locator("#add").click();
  await page.locator("#save").click();
  await page.locator("#yes").click();
  await page.getByText(/Bestätigung einer früheren Änderung/).waitFor();
  assert.ok(await page.locator("#save").isDisabled());
  assert.doesNotMatch(await page.locator("#status").innerText(), /Änderung gesendet/);
  assert.match(await page.locator("#status").innerText(), /Entwurf wurde nicht gesendet/);
  await page.locator("#refresh").click();
  assert.equal(await page.locator(".slot").count(), 1);
  assert.ok(await page.locator("#save").isEnabled());
});

test("battery times accept manual minutes and keep quarter-hour keyboard shortcuts", async t => {
  const page = await demo(t, 360);
  const slot = page.locator(".slot").first();
  const end = time(slot, "end");
  const minutes = slot.locator('[data-key="end"] .mm');
  const picker = slot.locator('[data-key="end"] .picker');
  assert.equal(await picker.getAttribute("step"), "60");
  await time(slot, "start").fill("03:00");
  await end.fill("03:05");
  assert.equal(await end.value(), "03:05");
  assert.ok(await page.locator("#save").isEnabled());
  await minutes.press("ArrowUp");
  assert.equal(await end.value(), "03:15");
  assert.ok(await page.locator("#save").isEnabled());
  await picker.evaluate(el => {
    el.value = "03:08";
    el.dispatchEvent(new Event("change"));
  });
  assert.equal(await end.value(), "03:08");
  assert.ok(await page.locator("#save").isEnabled());
  await page.locator("#discard").click();
  await page.locator("#yes").click();
  for (const profile of ["plug", "wallbox"]) {
    await page.locator("#profile").selectOption(profile);
    await page.locator("#add:enabled").waitFor();
    assert.equal(await picker.getAttribute("step"), "60");
    await end.fill("08:05");
    await minutes.press("ArrowUp");
    assert.equal(await end.value(), "08:06");
    assert.ok(await page.locator("#save").isEnabled());
    await page.locator("#discard").click();
    await page.locator("#yes").click();
  }
});

test("releasing an observed lock requires confirmation, preserves the draft and never resends", async t => {
  const page = await demo(t, 360);
  await page.evaluate(() => {
    const card = document.querySelector("solarwatt-schedule-card");
    const days = Object.fromEntries(Object.keys(card.base.days).map(day => [day, []]));
    window.calls = [];
    let lock;
    card.hass = {
      language: "de",
      services: { solarwatt_manager: {
        list_schedule_devices: {}, get_schedule: {}, set_schedule: {}, release_schedule_lock: {},
      } },
      callWS: async message => {
        window.calls.push(message);
        if (message.service === "list_schedule_devices") {
          return {response:{configured:true, devices:[{id:"bat", name:"Akku", profile:"battery"}]}};
        }
        if (message.service === "set_schedule") lock = "first";
        if (message.service === "release_schedule_lock") {
          if (lock === "first") {
            lock = "second";
            throw {translation_key:"schedule_pending_changed"};
          }
          lock = undefined;
          return {};
        }
        return {response:{device_id:"bat", editable:true, days, pending:!!lock, pending_id:lock, revision:"1"}};
      },
    };
    card.setConfig({});
  });
  const button = id => page.locator("#" + id);
  assert.ok(await button("release").isHidden());
  await button("add").click();
  await button("save").click();
  await button("yes").click();
  assert.ok(await button("switchHint").isHidden());
  assert.ok(await button("save").isDisabled());
  await button("release").click();
  assert.match(await button("confirm").innerText(), /später noch wirksam.*nichts gesendet oder storniert/);
  assert.match(await button("confirm").locator("strong").innerText(), /Akku/);
  await button("no").click();
  assert.equal(await page.evaluate(() => window.calls.some(c => c.service === "release_schedule_lock")), false);
  await button("release").click();
  await button("yes").click();
  await page.getByText(/Freigabe nicht bestätigt/).waitFor();
  assert.ok(await button("release").isHidden());
  assert.ok(await button("save").isDisabled());
  await button("refresh").click();
  await page.getByText(/Bestätigung einer früheren Änderung/).waitFor();
  await button("release").click();
  await button("yes").click();
  await page.getByText(/Lokale Sperre aufgehoben/).waitFor();
  assert.ok(await button("release").isHidden());
  assert.ok(await button("save").isEnabled());
  assert.equal(await page.locator(".slot").count(), 1);
  const calls = await page.evaluate(() => window.calls);
  assert.equal(calls.filter(c => c.service === "set_schedule").length, 1);
  const releases = calls.filter(c => c.service === "release_schedule_lock");
  assert.deepEqual(releases.map(c => c.service_data), [
    {pending_id:"first", confirm:true}, {pending_id:"second", confirm:true},
  ]);
  assert.ok(releases.every(c => c.target.device_id === "bat" && c.domain === "solarwatt_manager"));
  assert.equal(calls.at(-1).service, "get_schedule");
});

async function batteryOverlap(page, duringSave) {
  await page.evaluate(duringSave => {
    const card = document.querySelector("solarwatt-schedule-card");
    const days = Object.fromEntries(Object.keys(card.base.days).map(day => [day, []]));
    const hold = end => ({ start:"03:00", end, mode:"BATTERY_HOLD_CURRENT_SOC" });
    const overlap = [hold("03:15"), hold("03:45")];
    days.wednesday = duringSave ? [hold("03:05")] : overlap;
    window.writes = [];
    let pending = false;
    window.complete = () => {
      pending = false;
      days.wednesday = [hold("03:45")];
    };
    card.hass = {
      language:"de",
      callWS: async message => {
        if (message.service === "set_schedule") {
          window.writes.push(message.service_data);
          pending = duringSave;
          days.wednesday = pending ? overlap : message.service_data.changes.wednesday;
        }
        return {response:{
          device_id:"bat", editable:true, revision:String(1 + window.writes.length), days,
          pending, confirmed:!pending, overlap_days:days.wednesday.length > 1 ? ["wednesday"] : undefined,
        }};
      },
    };
    card.setConfig({device_id:"bat"});
  }, duringSave);
  await page.locator("[data-day=wednesday]").click();
}

test("a user can repair a portal overlap without resending the shorter slot", async t => {
  const page = await demo(t, 360);
  await batteryOverlap(page, false);
  assert.match(await page.locator("#overlap").innerText(), /Mittwoch.*03:00–03:15.*03:00–03:45/s);
  const bars = page.locator("[data-day=wednesday] .bar");
  const short = await bars.first().boundingBox();
  const long = await bars.last().boundingBox();
  assert.ok(short.y + short.height <= long.y && short.width < long.width);
  assert.equal(await page.locator(".slot").count(), 2);
  assert.ok(await page.locator("#save").isDisabled());
  assert.ok(await page.locator("#copy").isDisabled());
  await page.getByRole("button", {name:"Entfernen · 1"}).click();
  await page.locator("#save").click();
  assert.deepEqual(await page.evaluate(() => window.writes), []);
  await page.locator("#yes").click();
  await page.locator("#overlap").waitFor({state:"hidden"});
  assert.deepEqual(await page.evaluate(() => window.writes), [
    {revision:"1", changes:{wednesday:[{start:"03:00", end:"03:45", mode:"BATTERY_HOLD_CURRENT_SOC"}]}},
  ]);
});

test("pending readback shows both portal slots until only the requested window remains", async t => {
  const page = await demo(t, 360);
  await batteryOverlap(page, true);
  const end = time(page.locator(".slot").first(), "end");
  await end.fill("03:45");
  await page.locator("#save").click();
  await page.locator("#yes").click();
  assert.match(await page.locator("#overlap").innerText(), /Mittwoch.*03:00–03:15.*03:00–03:45/s);
  assert.equal(await page.locator(".slot").count(), 1);
  assert.equal(await end.value(), "03:45");
  assert.ok(await page.locator("#save").isDisabled());
  assert.match(await page.locator("#status").innerText(), /Bestätigung des Managers steht noch aus/);
  await page.evaluate(() => window.complete());
  await page.locator("#refresh").click();
  await page.getByText(/Portalplan entspricht deinem Entwurf/).waitFor();
  assert.ok(await page.locator("#overlap").isHidden());
  assert.equal(await page.evaluate(() => window.writes.length), 1);
});
