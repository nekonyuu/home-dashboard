// Widget iOS « Maison » pour l'app Scriptable (https://scriptable.app, gratuite).
// Intérieur · Extérieur · Chauffe · Consommation, aux couleurs du dashboard (`frontend/src/ds/tokens.css`).
// Lecture seule : trois GET sur l'API du dashboard. Rien n'est inventé : une donnée absente s'affiche « — ».
// Installation : docs/ios-widget.md.

const BASE_URL = "http://nas:8080"; // adresse du dashboard, joignable depuis l'iPhone (réseau local ou VPN)
const THEME = "auto"; // "auto" (suit l'iPhone), "dark" ou "light"

// ---------- Charte (jetons du design system, clair / sombre) ----------
const THEMES = {
  light: { bg: "#ffffff", tile: "#f4f6f9", text: "#101828", text2: "#475467", text3: "#5d6b82", good: "#0e7a55", warn: "#8a5a00",
    indoor: "#1baf7a", outdoor: "#2a78d6", heat: "#2a78d6", dhw: "#eb6834" },
  dark: { bg: "#171d27", tile: "#1e2632", text: "#eef1f6", text2: "#c0c8d4", text3: "#8e9aab", good: "#6fe0b2", warn: "#fab219",
    indoor: "#199e70", outdoor: "#3987e5", heat: "#3987e5", dhw: "#d95926" },
};

// ---------- Données ----------
async function get(path) {
  const req = new Request(BASE_URL + path);
  req.timeoutInterval = 10;
  return await req.loadJSON();
}

function dayKey(d) {
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** Réduit les réponses de l'API aux quatre blocs du widget (fonction pure, testable hors Scriptable). */
function summarize(latest, equipment, energy, now) {
  const find = (eq, metric) => latest.find((l) => l.equipment === eq && l.metric === metric);
  const num = (m) => (m && typeof m.value === "number" ? m.value : null);
  const room = latest.find((l) => l.metric === "room_temperature");
  const roomId = room ? room.equipment : "room_1";
  const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
  const station = (kind, metric) =>
    equipment.filter((e) => e.kind === kind).map((e) => num(find(e.id, metric))).filter((v) => v !== null);

  // Intérieur : moyenne des modules intérieurs de la station Netatmo (base + modules), sinon le thermostat de la PAC.
  const indoorTemps = station("weather_indoor", "temperature");
  const indoor = mean(indoorTemps) ?? num(room);
  const humidity = mean(station("weather_indoor", "humidity"));
  const co2s = station("weather_indoor", "co2");

  // Extérieur : le module extérieur Netatmo, sinon la sonde de la PAC.
  const outTemps = station("weather_outdoor", "temperature");
  const outdoor = mean(outTemps) ?? num(find("heat_pump", "outdoor_temperature"));
  const outHumidity = mean(station("weather_outdoor", "humidity"));

  const heating = find(roomId, "heating_ongoing");
  const spMode = find(roomId, "setpoint_mode");
  const thMode = find(roomId, "thermostat_mode");
  const override = find(roomId, "override_active");
  const dhwStatus = find("dhw", "dhw_status");

  // Consommation : dernier jour publié par Atlantic (il a toujours un jour de retard).
  const days = [...new Set(energy.map((e) => e.day))].sort();
  const last = days[days.length - 1] ?? null;
  const sum = (cat) =>
    energy.filter((e) => e.day === last && e.category === cat).reduce((s, e) => s + e.kwh, 0);

  let dayLabel = null;
  if (last) {
    const yesterday = new Date(now.getTime() - 86400000);
    dayLabel = last === dayKey(now) ? "aujourd'hui" : last === dayKey(yesterday) ? "hier" : formatDay(last);
  }
  return {
    indoor,
    indoorModules: indoorTemps.length,
    humidity,
    co2: co2s.length ? Math.max(...co2s) : null,
    outHumidity,
    setpoint: num(find(roomId, "room_setpoint")),
    outdoor,
    scheduled: scheduledSetpoint(latest, roomId, now),
    setpointMode: spMode ? frEnum(spMode.display ?? String(spMode.value)) : null,
    thermostatMode: thMode ? frEnum(thMode.display ?? String(thMode.value)) : null,
    override: override ? override.value === true || override.value === 1 : null,
    heatingOn: heating ? heating.value === true || heating.value === 1 : null,
    dhwHeating: dhwStatus ? dhwStatus.value === 1 : null,
    day: last,
    dayLabel,
    heatKwh: last ? sum(1) : null,
    dhwKwh: last ? sum(2) : null,
  };
}

const ENUM_FR = {
  Heat: "Chauffage", Cool: "Rafraîchissement", Auto: "Automatique", AUTO: "Automatique", Off: "Arrêt",
  PROG: "Programmé", BASIC: "Manuel", PROG_OFF: "Programme arrêté",
};
const frEnum = (label) => ENUM_FR[label] ?? label;

const DAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];

/** Consigne prévue par le programme hebdomadaire à cet instant (heure locale), ou null si le programme est inconnu. */
function scheduledSetpoint(latest, roomId, now) {
  const entries = (offset) => {
    const m = latest.find((l) => l.equipment === roomId && l.metric === `heat_schedule_${DAYS[(now.getDay() + 7 - offset) % 7]}`);
    return m && Array.isArray(m.value) ? [...m.value].sort((x, y) => x.minute - y.minute) : null;
  };
  const minute = now.getHours() * 60 + now.getMinutes();
  const today = entries(0);
  if (!today) return null;
  const past = today.filter((e) => e.minute <= minute);
  if (past.length) return past[past.length - 1].setpoint;
  const yesterday = entries(1); // avant le premier créneau : dernier créneau de la veille
  return yesterday && yesterday.length ? yesterday[yesterday.length - 1].setpoint : null;
}

function formatDay(iso) {
  const [, m, d] = iso.split("-");
  return `${Number(d)}/${m}`;
}

const fmt = (v, digits = 1) => (v === null ? "—" : v.toFixed(digits).replace(".", ","));

// ---------- Rendu ----------
function label(stack, text, color, size = 11, weight = "semibold") {
  const t = stack.addText(text);
  t.textColor = new Color(color);
  t.font = new Font(`Avenir-${weight === "bold" ? "Heavy" : "Medium"}`, size);
  t.lineLimit = 1;
  t.minimumScaleFactor = 0.7;
  return t;
}

function value(stack, text, unit, color, th, size) {
  const row = stack.addStack();
  row.bottomAlignContent();
  const v = row.addText(text);
  v.font = Font.boldRoundedSystemFont(size);
  v.textColor = new Color(color);
  v.minimumScaleFactor = 0.6;
  v.lineLimit = 1;
  if (unit) {
    const u = row.addText(unit);
    u.font = Font.mediumSystemFont(size * 0.45);
    u.textColor = new Color(th.text3);
  }
}

function tile(parent, th, title, accent) {
  const s = parent.addStack();
  s.layoutVertically();
  s.backgroundColor = new Color(th.tile);
  s.cornerRadius = 14;
  s.setPadding(9, 10, 9, 10);
  const head = s.addStack();
  head.centerAlignContent();
  const dot = head.addText("●");
  dot.font = Font.systemFont(8);
  dot.textColor = new Color(accent);
  head.addSpacer(4);
  label(head, title, th.text2, 11);
  s.addSpacer(4);
  return s;
}

function build(d, family, th) {
  const w = new ListWidget();
  w.backgroundColor = new Color(th.bg);
  w.setPadding(10, 10, 10, 10);
  w.refreshAfterDate = new Date(Date.now() + 5 * 60 * 1000); // l'API est relevée toutes les 5 min
  w.url = BASE_URL + "/";

  const tiles = [];
  const pct = (v) => (v === null ? null : `${fmt(v, 0)} %`);
  tiles.push((p) => {
    const s = tile(p, th, "Intérieur", th.indoor);
    value(s, fmt(d.indoor), "°C", th.text, th, family === "small" ? 30 : 26);
    const parts = [pct(d.humidity), d.co2 === null ? null : `CO₂ ${fmt(d.co2, 0)}`].filter(Boolean);
    label(s, parts.length ? parts.join(" · ") : " ", th.text3, 10);
  });
  tiles.push((p) => {
    const s = tile(p, th, "Extérieur", th.outdoor);
    value(s, fmt(d.outdoor), "°C", th.text, th, family === "small" ? 30 : 26);
    label(s, pct(d.outHumidity) ?? " ", th.text3, 10);
  });
  tiles.push((p) => {
    const s = tile(p, th, "Chauffe", th.heat);
    const off = d.thermostatMode === "Arrêt";
    const txt = off ? "Arrêt" : d.heatingOn === null ? "—" : d.heatingOn ? "En cours" : "Au repos";
    value(s, txt, "", d.heatingOn && !off ? th.good : th.text, th, 17);
    label(s, d.setpoint === null ? "consigne —" : `consigne ${fmt(d.setpoint)} °C`, th.text2, 10);
    // Absence : Atlantic ne la signale pas par un mode, la consigne tombe simplement bien sous celle du programme.
    const lowered = !d.override && d.setpoint !== null && d.scheduled !== null && d.scheduled - d.setpoint >= 3;
    const mode = d.override ? "Dérogation en cours" : lowered ? "Absence probable" : d.setpointMode;
    if (d.dhwHeating) label(s, "ECS en chauffe", th.dhw, 10);
    else if (mode) label(s, mode, th.text3, 10);
  });
  tiles.push((p) => {
    const s = tile(p, th, `Conso ${d.dayLabel ?? ""}`.trim(), th.heat);
    const total = d.heatKwh === null ? null : d.heatKwh + d.dhwKwh;
    value(s, fmt(total), "kWh", th.text, th, 22);
    label(s, d.heatKwh === null ? " " : `chauf. ${fmt(d.heatKwh)} · ECS ${fmt(d.dhwKwh)}`, th.text3, 10);
  });

  if (family === "small") {
    // petit format : intérieur et extérieur, côte à côte
    const row = w.addStack();
    row.spacing = 6;
    tiles.slice(0, 2).forEach((fn) => fn(row));
    return w;
  }
  const grid = w.addStack();
  grid.layoutVertically();
  grid.spacing = 6;
  for (let i = 0; i < 4; i += 2) {
    const row = grid.addStack();
    row.spacing = 6;
    tiles[i](row);
    tiles[i + 1](row);
  }
  return w;
}

function errorWidget(th, message) {
  const w = new ListWidget();
  w.backgroundColor = new Color(th.bg);
  const t = w.addText("Dashboard injoignable");
  t.font = Font.boldSystemFont(14);
  t.textColor = new Color(th.warn);
  const m = w.addText(message);
  m.font = Font.systemFont(11);
  m.textColor = new Color(th.text3);
  m.minimumScaleFactor = 0.7;
  w.refreshAfterDate = new Date(Date.now() + 5 * 60 * 1000);
  return w;
}

async function main() {
  const dark = THEME === "auto" ? Device.isUsingDarkAppearance() : THEME === "dark";
  const th = dark ? THEMES.dark : THEMES.light;
  const family = config.widgetFamily || "medium";
  let widget;
  try {
    const from = dayKey(new Date(Date.now() - 6 * 86400000));
    const [latest, equipment, energy] = await Promise.all([
      get("/api/latest"),
      get("/api/equipment"),
      get(`/api/energy?from=${from}`),
    ]);
    widget = build(summarize(latest, equipment, energy, new Date()), family === "small" ? "small" : "medium", th);
  } catch (e) {
    widget = errorWidget(th, `${BASE_URL}\n${String(e.message || e)}`);
  }
  if (config.runsInWidget) Script.setWidget(widget);
  else await widget.presentMedium();
  Script.complete();
}

// Scriptable définit `config` (et aussi `module`) ; hors Scriptable (tests Node) on expose seulement la logique pure.
if (typeof config !== "undefined") await main();
else module.exports = { summarize, fmt };
