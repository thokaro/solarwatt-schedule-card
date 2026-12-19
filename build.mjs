import { build } from "esbuild";
import { readFile, writeFile } from "node:fs/promises";
import de from "./src/translations/de.json" with { type: "json" };
import en from "./src/translations/en.json" with { type: "json" };

const outfile = "dist/solarwatt-schedule-card.js";
await build({
  entryPoints: ["src/card.js"],
  bundle: true,
  format: "iife",
  loader: { ".css": "text", ".png": "dataurl" },
  target: "es2022",
  outfile,
});
const script = await readFile(outfile, "utf8");
for (const [language, t] of Object.entries({ de, en })) {
  const page = `<!doctype html>
<html lang="${language}">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>SOLARWATT · ${t.title}</title>
<style>
  :root { color-scheme:light dark; font:14px/1.5 system-ui,sans-serif }
  body { margin:0; background:light-dark(#f4f6f7,#121416); color:light-dark(#202124,#eee) }
  main { max-width:790px; margin:auto; padding:clamp(8px,2vw,24px) }
  aside { margin-top:16px; padding:0 6px; color:light-dark(#53606b,#bdc8d2); font-size:13px }
  label { display:flex; flex-wrap:wrap; align-items:center; gap:8px }
  select { font:inherit; font-size:16px; padding:8px; border-radius:8px; max-width:100% }
</style>
<main>
  <solarwatt-schedule-card></solarwatt-schedule-card>
  <aside>
    <label>${t.scenario}
      <select id="scenario">
        <option value="normal">${t.normal}</option>
        <option value="conflict">${t.fakeConflict}</option>
        <option value="unconfirmed">${t.fakeUnconfirmed}</option>
      </select>
    </label>
    <p>${t.demoNote}</p>
  </aside>
</main>
<script>${script}</script>
<script>
  const card = document.querySelector("solarwatt-schedule-card");
  card.setConfig({ demo: true, language: "${language}" });
  document.getElementById("scenario").onchange = event => card.demo.setScenario(event.target.value);
</script>
</html>`;
  await writeFile(`dist/demo-${language}.html`, page);
}
