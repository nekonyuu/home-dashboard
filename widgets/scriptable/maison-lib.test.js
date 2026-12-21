// Tests de la logique pure des widgets Scriptable : `node --test widgets/scriptable` (Node 22, aucune dépendance).
const test = require("node:test");
const assert = require("node:assert/strict");
const lib = require("./maison-lib.js");

const NOW = Date.UTC(2026, 11, 21, 16, 20) / 1000; // 17:20 à Paris
const m = (equipment, metric, value, extra = {}) => ({ equipment, metric, value, ...extra });
const equipment = [
  { id: "weather_out", kind: "weather_outdoor", label: "Jardin" },
  { id: "weather_in", kind: "weather_indoor", label: "Séjour" },
  { id: "weather_in2", kind: "weather_indoor", label: "Chambre" },
];
const latest = [
  m("weather_out", "temperature", 6.4), m("weather_out", "humidity", 88),
  m("weather_in", "temperature", 20.5), m("weather_in", "co2", 900), m("weather_in", "humidity", 50),
  m("weather_in2", "temperature", 18.5), m("weather_in2", "co2", 600), m("weather_in2", "humidity", 60),
  m("room_1", "room_temperature", 19), m("room_1", "room_setpoint", 20), m("room_1", "heating_ongoing", true),
];

test("chauffage : moyenne des pièces, consigne et conso du dernier jour publié", () => {
  const energy = [
    { day: "2026-12-19", category: 1, kwh: 9 },
    { day: "2026-12-20", category: 1, kwh: 10 }, { day: "2026-12-20", category: 2, kwh: 2.5 },
  ];
  const d = lib.summarizeHeating(latest, equipment, energy, new Date(NOW * 1000));
  assert.equal(d.indoor, 19.5);
  assert.equal(d.outdoor, 6.4);
  assert.equal(d.setpoint, 20);
  assert.equal(d.heatingOn, true);
  assert.deepEqual([d.dayLabel, d.heatKwh, d.dhwKwh], ["hier", 10, 2.5]);
});

test("chauffage : sans donnée, tout est nul (jamais inventé)", () => {
  const d = lib.summarizeHeating([], [], [], new Date(NOW * 1000));
  assert.deepEqual([d.indoor, d.outdoor, d.heatKwh, d.dayLabel], [null, null, null, null]);
});

test("air : le CO2 le plus haut des pièces donne le niveau (800 ppm, 1 500 ppm)", () => {
  assert.deepEqual(["good", "fair", "poor"], [lib.co2Level(800), lib.co2Level(801), lib.co2Level(1501)]);
  const w = lib.summarizeWeather(latest, equipment, null, NOW);
  assert.equal(w.worstCo2, 900);
  assert.equal(w.worstLevel, "fair");
  assert.equal(w.humidity, 55);
  assert.equal(w.configured, false);
  assert.equal(w.rainInfo, null);
});

const rain = (state, extra = {}) => ({ state, starts_at: null, ends_at: null, peak: 2, covered_until: NOW + 1800, steps: [], ...extra });

test("pluie : sec, à venir (délai arrondi au-dessus), en cours", () => {
  assert.equal(lib.rainInfo(null, NOW), null);
  assert.deepEqual(lib.rainInfo(rain("dry"), NOW), { state: "dry", value: "Sec", meta: "jusqu'à 17:50" });
  const coming = rain("coming", { starts_at: NOW + 11 * 60 + 5, steps: [{ start: NOW + 660, duration: 300, level: 2 }] });
  assert.deepEqual(lib.rainInfo(coming, NOW), { state: "coming", value: "12 min", meta: "pluie faible vers 17:31" });
  const on = rain("raining", { ends_at: NOW + 900 });
  assert.deepEqual(lib.rainInfo(on, NOW), { state: "raining", value: "En cours", meta: "jusqu'à 17:35" });
  const unknownEnd = rain("raining");
  assert.equal(lib.rainInfo(unknownEnd, NOW).meta, "au moins jusqu'à 17:50");
});

test("pluie : les barres suivent la vraie durée des tranches et laissent un trou vide", () => {
  const r = rain("coming", {
    covered_until: NOW + 1200,
    steps: [
      { start: NOW - 100, duration: 400, level: 1 }, // commence avant maintenant : rognée à 300 s
      { start: NOW + 300, duration: 300, level: 3 },
      { start: NOW + 900, duration: 300, level: 2 }, // trou de 300 s avant
    ],
  });
  const bars = lib.rainBars(r, NOW);
  assert.equal(bars.length, 3);
  assert.deepEqual([bars[0].left, bars[0].width], [0, 25]);
  assert.deepEqual([bars[1].left, bars[1].width, bars[1].height], [25, 25, 67]);
  assert.deepEqual([bars[2].left, bars[2].width], [75, 25]);
  assert.deepEqual(lib.rainBars(null, NOW), []);
});

test("jours : Auj., Dem., puis jour de la semaine", () => {
  assert.equal(lib.dayName("2026-12-21", NOW), "Auj.");
  assert.equal(lib.dayName("2026-12-22", NOW), "Dem.");
  assert.match(lib.dayName("2026-12-23", NOW), /mer\.? 23/);
});

test("durées", () => {
  assert.equal(lib.duration(9), "9 min");
  assert.equal(lib.duration(65), "1 h 05");
});

test("lieu : maison par défaut, coordonnées fixes, téléphone avec repli, paramètre inconnu refusé", async () => {
  assert.deepEqual(await lib.placeQuery(undefined), { query: "", name: null, fallback: false });
  assert.deepEqual(await lib.placeQuery("Maison"), { query: "", name: null, fallback: false });
  assert.equal((await lib.placeQuery("48,85;2,35")).query, "?lat=48.85&lon=2.35");
  assert.equal((await lib.placeQuery("-20.1 55.5")).query, "?lat=-20.1&lon=55.5");

  global.Location = { setAccuracyToThreeKilometers() {}, current: async () => ({ latitude: 45.76412, longitude: 4.83566 }) };
  assert.deepEqual(await lib.placeQuery("tel"), { query: "?lat=45.764&lon=4.836", name: "Ici", fallback: false });
  global.Location = { setAccuracyToThreeKilometers() {}, current: async () => { throw new Error("refusé"); } };
  assert.deepEqual(await lib.placeQuery("tel"), { query: "", name: null, fallback: true });
  await assert.rejects(lib.placeQuery("paris"), /Paramètre inconnu/);
  delete global.Location;
});

// ---------- Installeur (Installer.js) ----------
const installer = require("./Installer.js");
const fs = require("node:fs");

const LIB = fs.readFileSync(`${__dirname}/maison-lib.js`, "utf8");
const memoryFiles = (initial = {}) => {
  const files = { ...initial };
  return {
    files,
    fm: {
      joinPath: (d, n) => `${d}/${n}`,
      fileExists: (p) => p in files,
      readString: (p) => files[p],
      writeString: (p, t) => { files[p] = t; },
    },
  };
};
const server = (overrides = {}) => async (url) => {
  const file = url.split("/").pop();
  if (file in overrides) return overrides[file];
  return fs.readFileSync(`${__dirname}/${file}`, "utf8");
};

test("installeur : écrit les trois scripts, avec l'adresse de l'installeur dans maison-lib", async () => {
  const { fm, files } = memoryFiles();
  const done = await installer.install({ fm, dir: "/S", fetchText: server() }, "http://192.168.1.5:8080");
  assert.deepEqual(Object.keys(files).sort(), ["/S/Chauffage.js", "/S/Meteo.js", "/S/maison-lib.js"]);
  assert.match(files["/S/maison-lib.js"], /^const BASE_URL = "http:\/\/192\.168\.1\.5:8080";/m);
  assert.match(files["/S/maison-lib.js"], /^const THEME = "auto";/m);
  assert.equal(files["/S/Chauffage.js"], fs.readFileSync(`${__dirname}/chauffage.js`, "utf8"));
  assert.ok(done.every((l) => l.endsWith("(nouveau)")));
  assert.ok(installer.configureLib(LIB, "http://x:1", null).includes("module.exports")); // le reste de la lib est intact
});

test("installeur : une mise à jour garde le THEME choisi et le dit", async () => {
  const installed = LIB.replace('const THEME = "auto";', 'const THEME = "dark";').replace("http://nas:8080", "http://ancien:1");
  const { fm, files } = memoryFiles({ "/S/maison-lib.js": installed });
  const done = await installer.install({ fm, dir: "/S", fetchText: server() }, "http://nas:8080");
  assert.match(files["/S/maison-lib.js"], /^const THEME = "dark";/m);
  assert.match(files["/S/maison-lib.js"], /^const BASE_URL = "http:\/\/nas:8080";/m);
  assert.ok(done[0].includes("mis à jour"));
});

test("installeur : la page d'accueil du dashboard (HTML) ou une erreur n'écrase rien", async () => {
  const before = { "/S/maison-lib.js": "ancienne", "/S/Chauffage.js": "ancien", "/S/Meteo.js": "ancien" };
  for (const bad of ["<!doctype html><html></html>", "  \n", undefined]) {
    const { fm, files } = memoryFiles(before);
    await assert.rejects(installer.install({ fm, dir: "/S", fetchText: server({ "meteo.js": bad }) }));
    assert.deepEqual(files, before); // tout ou rien : maison-lib et Chauffage, valides, ne sont pas écrits non plus
  }
  const { fm, files } = memoryFiles(before);
  const boom = async () => { throw new Error("hors ligne"); };
  await assert.rejects(installer.install({ fm, dir: "/S", fetchText: boom }), /hors ligne/);
  assert.deepEqual(files, before);
});

test("météo : chez soi « Dehors » est la station ; ailleurs c'est la prévision du lieu, jamais la station", () => {
  const withStation = latest; // station : 6,4 °C et 88 % dehors
  const home = lib.summarizeWeather(withStation, equipment, null, NOW);
  assert.equal(home.remote, false);
  assert.equal(home.outdoor, 6.4);
  assert.equal(home.outHumidity, 88);
  const forecast = { rain: null, days: [], outdoor: { temperature: 3.4, at: NOW - 600 } };
  const away = lib.summarizeWeather(withStation, equipment, forecast, NOW, true);
  assert.equal(away.remote, true);
  assert.equal(away.outdoor, 3.4);
  assert.equal(away.outHumidity, null); // l'humidité de la station n'est pas celle d'ici
  assert.equal(away.worstCo2, 900); // l'air intérieur reste celui de la maison
  for (const none of [null, { rain: null, days: [] }, { rain: null, days: [], outdoor: null }]) {
    assert.equal(lib.summarizeWeather(withStation, equipment, none, NOW, true).outdoor, null); // « — », pas la station
  }
});

// ---------- Vues, paramètres, rendu ----------
test("paramètre : un mot de vue et un lieu, dans n'importe quel ordre ; un mot inconnu est refusé côté chauffage", () => {
  assert.deepEqual(lib.parseParameter(undefined, "meteo"), { view: null, place: "" });
  assert.deepEqual(lib.parseParameter("tel Jours", "meteo"), { view: "jours", place: "tel" });
  assert.deepEqual(lib.parseParameter("air 48,85;2,35", "meteo"), { view: "air", place: "48,85;2,35" });
  assert.deepEqual(lib.parseParameter("48.85 2.35 heures", "meteo"), { view: "heures", place: "48.85 2.35" });
  assert.deepEqual(lib.parseParameter("ECS", "chauffage"), { view: "ecs", place: "" });
  assert.deepEqual(lib.parseParameter("séjour", "chauffage"), { view: null, place: "" });
  assert.throws(() => lib.parseParameter("jours", "chauffage"), /Paramètre inconnu/);
});

test("conso : 7 jours jusqu'au dernier publié, un jour sans donnée reste un trou", () => {
  const week = lib.consumptionWeek([{ day: "2026-12-18", category: 1, kwh: 8 }, { day: "2026-12-20", category: 2, kwh: 2 }], "2026-12-20");
  assert.deepEqual([week.length, week[0].day, week[6].day], [7, "2026-12-14", "2026-12-20"]);
  assert.deepEqual([week[4].heat, week[4].dhw], [8, 0]);
  assert.deepEqual([week[5].heat, week[5].dhw], [null, null]);
  assert.deepEqual(lib.consumptionWeek([], null), []);
});

test("météo : heures à venir (celle en cours comprise), nuit et fond", () => {
  const hours = [-7200, -1200, 2400, 6000].map((s) => ({ at: NOW + s, span_hours: 1, temperature: 5, sky: "clear" }));
  assert.deepEqual(lib.nextHours({ hours }, NOW, 6).map((h) => h.at - NOW), [-1200, 2400, 6000]);
  assert.deepEqual(lib.nextHours(null, NOW, 6), []);
  const days = [{ day: "2026-12-21", sunrise: NOW - 30000, sunset: NOW - 100, sky: "clear" }];
  assert.equal(lib.isNight(days, NOW), true);
  assert.equal(lib.isNight(days, NOW - 200), false);
  assert.equal(lib.isNight([], NOW), false);
  assert.equal(lib.skySymbol("clear", true), "moon.stars.fill");
  const base = { rainInfo: null, hours: [], days, today: days[0] };
  assert.equal(lib.weatherBackground(base, NOW), "night");
  assert.equal(lib.weatherBackground(base, NOW - 200), "sun");
  assert.equal(lib.weatherBackground({ ...base, rainInfo: { state: "coming" } }, NOW), "rain");
});

/** Faux Scriptable minimal : assez pour exécuter les scripts et relever les textes affichés (la mise en page se juge sur iPhone). */
function fakeScriptable(responses) {
  const texts = [];
  const node = () => new Proxy({ addText: (t) => (texts.push(String(t)), node()), addStack: () => node(), addImage: () => node() }, {
    get: (o, k) => (k in o || k === "then" ? o[k] : () => {}),
    set: (o, k, v) => ((o[k] = v), true),
  });
  const any = function () { return node(); };
  Object.assign(globalThis, {
    ListWidget: any, LinearGradient: any, DrawContext: function () { return new Proxy({ getImage: () => ({}) }, { get: (o, k) => o[k] ?? (() => {}), set: () => true }); },
    Color: Object.assign(function () {}, { dynamic: () => ({}) }), Size: function () {}, Rect: function () {}, Path: any,
    Font: new Proxy({}, { get: () => () => ({}) }), SFSymbol: { named: () => ({ image: {} }) }, Device: { isUsingDarkAppearance: () => false },
    Request: function (url) {
      this.loadJSON = async () => {
        const path = url.replace(lib.BASE_URL, "").split("?")[0];
        if (!(path in responses)) throw new Error("hors ligne");
        return responses[path];
      };
    },
  });
  return texts;
}

async function runWidget(script, family, parameter, responses) {
  const texts = fakeScriptable(responses);
  Object.assign(globalThis, {
    config: { widgetFamily: family, runsInWidget: true }, args: { widgetParameter: parameter },
    Script: { setWidget() {}, complete() {} },
  });
  const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor;
  await new AsyncFunction("importModule", fs.readFileSync(`${__dirname}/${script}.js`, "utf8"))(() => lib);
  return texts;
}

test("widgets : chaque format et chaque vue s'affichent, avec ou sans données, et l'erreur reste lisible", async () => {
  const day = { day: "2026-12-21", t_min: 2, t_max: 8, rain_mm: 0, sky: "partly", sunrise: null, sunset: null };
  const full = {
    "/api/latest": latest, "/api/equipment": equipment,
    "/api/energy": [{ day: "2026-12-20", category: 1, kwh: 10 }],
    "/api/forecast": { rain: rain("dry"), days: [day], hours: [{ at: Date.now() / 1000, span_hours: 1, temperature: 5, sky: "rain" }] },
  };
  const empty = { "/api/latest": [], "/api/equipment": [], "/api/energy": [], "/api/forecast": { rain: null, days: [], hours: [] } };
  const families = ["small", "medium", "large", "accessoryCircular", "accessoryRectangular", "accessoryInline"];
  const cases = [["chauffage", ["", "ecs", "conso"]], ["meteo", ["", "pluie", "jours", "heures", "air"]]];
  try {
    for (const [script, views] of cases) {
      for (const family of families) {
        for (const view of views) {
          for (const data of [full, empty]) {
            const texts = await runWidget(script, family, view, data);
            const where = `${script} ${family} ${view}`;
            assert.ok(texts.length > 0 && !texts.some((t) => /injoignable|undefined|NaN|null/.test(t)), `${where} : ${texts}`);
          }
        }
        const down = await runWidget(script, family, "", {});
        assert.ok(down.some((t) => t === "—" || t === "Dashboard injoignable"), `${script} ${family} hors ligne : ${down}`);
      }
    }
  } finally {
    for (const name of ["config", "args", "Script"]) delete globalThis[name];
  }
});
