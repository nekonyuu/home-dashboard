// Widget iOS « Maison » pour l'app Scriptable (https://scriptable.app, gratuite).
// Même langage visuel que la tablette murale du dashboard : cadrans Séjour et Eau chaude (comme `Gauge` du design system),
// température extérieure, consommation du dernier jour publié avec la répartition chauffage / eau chaude.
// Lecture seule : trois GET sur l'API du dashboard. Rien n'est inventé : une donnée absente s'affiche « — ».
// Installation : docs/ios-widget.md.

const BASE_URL = "http://nas:8080"; // adresse du dashboard, joignable depuis l'iPhone (réseau local ou VPN)
const THEME = "auto"; // "auto" (suit l'iPhone), "dark" ou "light"

// ---------- Charte (jetons du design system, clair / sombre : `frontend/src/ds/tokens.css`) ----------
const THEMES = {
  light: { bg: "#ffffff", tile: "#f4f6f9", track: "#dde1e8", text: "#101828", text2: "#475467", text3: "#5d6b82", good: "#0e7a55", warn: "#8a5a00",
    crit: "#b42323", room: "#eda100", dhw: "#eb6834", heat: "#2a78d6", outdoor: "#2a78d6" },
  dark: { bg: "#171d27", tile: "#1e2632", track: "#323a48", text: "#eef1f6", text2: "#c0c8d4", text3: "#8e9aab", good: "#6fe0b2", warn: "#fab219",
    crit: "#ef7a7a", room: "#c98500", dhw: "#d95926", heat: "#3987e5", outdoor: "#3987e5" },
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
  const dhwTemp = latest.find((l) => l.metric === "dhw_temperature");
  const dhwSetpoint = latest.find((l) => l.metric === "dhw_setpoint");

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
    dhwTemp: num(dhwTemp),
    dhwSetpoint: num(dhwSetpoint),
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
const CARD_H = 124; // hauteur des cartes : tient dans le plus petit widget moyen (148 pt) avec ses marges
const GAUGE_START = 135; // cadran de 270°, ouverture en bas (mêmes constantes que `ds/geometry.ts`)
const GAUGE_SWEEP = 270;

/** Position (0 à 1) d'une valeur sur l'échelle [min, max]. */
const gaugeRatio = (v, min, max) => Math.min(Math.max((v - min) / Math.max(max - min, 1e-9), 0), 1);

function label(stack, text, color, size = 9, bold = false) {
  const t = stack.addText(text);
  t.textColor = new Color(color);
  t.font = bold ? Font.semiboldSystemFont(size) : Font.mediumSystemFont(size);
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
    u.font = Font.mediumSystemFont(size * 0.5);
    u.textColor = new Color(th.text3);
  }
}

function cardStack(parent, th, width, padding) {
  const s = parent.addStack();
  s.layoutVertically();
  s.backgroundColor = new Color(th.tile);
  s.cornerRadius = 16;
  s.setPadding(...padding);
  s.size = new Size(width, CARD_H); // largeur 0 = prend la place restante
  return s;
}

function header(stack, th, title, accent, right) {
  const head = stack.addStack();
  head.centerAlignContent();
  const dot = head.addText("●");
  dot.font = Font.systemFont(7);
  dot.textColor = new Color(accent);
  head.addSpacer(4);
  label(head, title, th.text2, 9.5, true);
  head.addSpacer();
  if (right) label(head, right, th.text3, 9);
}

function point(c, r, deg) {
  const a = (deg * Math.PI) / 180;
  return new Point(c + r * Math.cos(a), c + r * Math.sin(a));
}

function strokeArc(ctx, c, r, from, to, color, width) {
  const a0 = GAUGE_START + GAUGE_SWEEP * from;
  const a1 = GAUGE_START + GAUGE_SWEEP * to;
  const steps = Math.max(2, Math.ceil((a1 - a0) / 4));
  const path = new Path();
  path.move(point(c, r, a0));
  for (let i = 1; i <= steps; i++) path.addLine(point(c, r, a0 + ((a1 - a0) * i) / steps));
  ctx.addPath(path);
  ctx.setStrokeColor(new Color(color));
  ctx.setLineWidth(width);
  ctx.strokePath();
  ctx.setFillColor(new Color(color)); // extrémités arrondies
  for (const a of [a0, a1]) {
    const p = point(c, r, a);
    ctx.fillEllipse(new Rect(p.x - width / 2, p.y - width / 2, width, width));
  }
}

/** Cadran « Gauge » du design system : arc de 270°, repère de consigne, valeur et consigne au centre. */
function gaugeImage(th, g) {
  const ctx = new DrawContext();
  ctx.size = new Size(200, 200);
  ctx.opaque = false;
  ctx.respectScreenScale = false;
  const c = 100, r = 80, w = 15;
  strokeArc(ctx, c, r, 0, 1, th.track, w);
  if (g.value !== null) strokeArc(ctx, c, r, 0, Math.max(gaugeRatio(g.value, g.min, g.max), 0.001), g.color, w);
  if (g.setpoint !== null) {
    const a = GAUGE_START + GAUGE_SWEEP * gaugeRatio(g.setpoint, g.min, g.max);
    const tick = new Path();
    tick.move(point(c, r - 11, a));
    tick.addLine(point(c, r + 13, a));
    ctx.addPath(tick);
    ctx.setStrokeColor(new Color(th.text));
    ctx.setLineWidth(5);
    ctx.strokePath();
  }
  ctx.setTextAlignedCenter();
  ctx.setFont(Font.boldRoundedSystemFont(g.value === null ? 38 : 42));
  ctx.setTextColor(new Color(th.text));
  ctx.drawTextInRect(g.value === null ? "—" : `${fmt(g.value)}°`, new Rect(30, 58, 140, 50));
  if (g.setpoint !== null) {
    ctx.setFont(Font.mediumSystemFont(16));
    ctx.setTextColor(new Color(th.text3));
    ctx.drawTextInRect(`consigne ${fmt(g.setpoint, Number.isInteger(g.setpoint) ? 0 : 1)}°`, new Rect(30, 112, 140, 22));
  }
  return ctx.getImage();
}

/** Carte à cadran : titre, cadran centré, puis une ou deux lignes d'état. */
function gaugeCard(parent, th, o) {
  const s = cardStack(parent, th, o.width, [7, 6, 7, 6]);
  header(s, th, o.title, o.color);
  s.addSpacer(2);
  const mid = s.addStack();
  mid.addSpacer();
  const img = mid.addImage(gaugeImage(th, o));
  img.imageSize = new Size(o.size, o.size);
  mid.addSpacer();
  s.addSpacer(1);
  for (const parts of o.lines) {
    const row = s.addStack();
    row.centerAlignContent();
    row.addSpacer();
    parts.forEach(([text, color], i) => {
      if (i) label(row, " · ", th.text3, 9);
      label(row, text, color, 9, i === 0 && parts.length === 1);
    });
    row.addSpacer();
  }
  s.addSpacer(); // contenu aligné en haut, identique d'une carte à l'autre
  return s;
}

/** Barre chauffage / eau chaude du dernier jour publié (comme `SplitBar`). */
function splitBar(parent, th, heat, dhw, width) {
  const bar = parent.addStack();
  bar.size = new Size(width, 5);
  bar.cornerRadius = 2.5;
  bar.backgroundColor = new Color(th.track);
  const total = heat + dhw;
  if (total <= 0) return;
  const hw = Math.round((width * heat) / total);
  for (const [px, color] of [[hw, th.heat], [width - hw, th.dhw]]) {
    if (px <= 0) continue;
    const part = bar.addStack();
    part.size = new Size(px, 5);
    part.backgroundColor = new Color(color);
  }
}

function infoCard(parent, th, d) {
  const s = cardStack(parent, th, 0, [7, 9, 7, 9]);
  header(s, th, "Dehors", th.outdoor, d.outHumidity === null ? null : `${fmt(d.outHumidity, 0)} %`);
  value(s, fmt(d.outdoor), "°C", th.text, th, 19);
  s.addSpacer();
  header(s, th, `Conso ${d.dayLabel ?? ""}`.trim(), th.heat);
  const total = d.heatKwh === null ? null : d.heatKwh + d.dhwKwh;
  value(s, fmt(total), "kWh", th.text, th, 15);
  s.addSpacer(3);
  if (d.heatKwh !== null) splitBar(s, th, d.heatKwh, d.dhwKwh, 80);
  s.addSpacer(3);
  label(s, d.heatKwh === null ? " " : `chauf. ${fmt(d.heatKwh)} · ECS ${fmt(d.dhwKwh)}`, th.text3, 8);
}

/** Phrase d'état du chauffage. L'absence est une déduction : le fournisseur ne la signale pas (voir docs/ios-widget.md). */
function heatingState(d, th) {
  const off = d.thermostatMode === "Arrêt";
  const lowered = !d.override && d.setpoint !== null && d.scheduled !== null && d.scheduled - d.setpoint >= 3;
  if (off) return ["À l'arrêt", th.text2];
  if (d.heatingOn) return ["Chauffe en cours", th.heat];
  if (d.override) return ["Dérogation en cours", th.text2];
  if (lowered) return ["Absence probable", th.text2];
  return [d.heatingOn === null ? "—" : "Au repos", th.text2];
}

/** Ligne « 62 % · CO₂ 272 » sous le séjour ; le CO₂ prend la couleur de son niveau (sain ≤ 800 ppm, à aérer ≤ 1 500). */
function airLine(d, th) {
  const parts = [];
  if (d.humidity !== null) parts.push([`${fmt(d.humidity, 0)} %`, th.text3]);
  if (d.co2 !== null) parts.push([`CO₂ ${fmt(d.co2, 0)}`, d.co2 <= 800 ? th.text3 : d.co2 <= 1500 ? th.warn : th.crit]);
  return parts.length ? parts : [[" ", th.text3]];
}

function build(d, family, th) {
  const w = new ListWidget();
  w.backgroundColor = new Color(th.bg);
  w.setPadding(8, 8, 8, 8);
  w.refreshAfterDate = new Date(Date.now() + 5 * 60 * 1000); // l'API est relevée toutes les 5 min
  w.url = BASE_URL + "/";

  const room = { title: "Séjour", color: th.room, value: d.indoor, min: 10, max: 26, setpoint: d.setpoint,
    lines: [[heatingState(d, th)], airLine(d, th)] };

  if (family === "small") {
    gaugeCard(w, th, { ...room, width: 0, size: 86, lines: [[heatingState(d, th)], [[`Dehors ${fmt(d.outdoor)}°`, th.text3]]] });
    return w;
  }
  const row = w.addStack();
  row.spacing = 6;
  gaugeCard(row, th, { ...room, width: 100, size: 72 });
  gaugeCard(row, th, { title: "Eau chaude", color: th.dhw, value: d.dhwTemp, min: 30, max: 60, setpoint: d.dhwSetpoint, width: 100, size: 72,
    lines: [[d.dhwHeating === null ? ["—", th.text3] : d.dhwHeating ? ["En chauffe", th.dhw] : ["Au repos", th.text2]]] });
  infoCard(row, th, d);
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
else module.exports = { summarize, fmt, gaugeRatio };
