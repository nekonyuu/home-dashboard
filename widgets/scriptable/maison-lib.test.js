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
