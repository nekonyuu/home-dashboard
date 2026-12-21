// Bibliothèque commune des widgets Scriptable « Maison » (chauffage.js et meteo.js), à placer dans le même dossier
// Scriptable que les deux widgets : ils la chargent par `importModule("maison-lib")`.
// C'est ici, et seulement ici, que se règlent BASE_URL et THEME.
// Lecture seule : GET sur l'API du dashboard. Rien n'est inventé : une donnée absente s'affiche « — ».
// Installation : docs/ios-widget.md. Les fonctions pures (résumés, barres de pluie) sont testées sous Node :
// `node --test widgets/scriptable`.

const BASE_URL = "http://nas:8080"; // adresse du dashboard, joignable depuis l'iPhone (réseau local ou VPN)
const THEME = "auto"; // "auto" (suit l'iPhone), "dark" ou "light"

// ---------- Charte (jetons du design system, clair / sombre : `frontend/src/ds/tokens.css`) ----------
const THEMES = {
  light: { bg: "#ffffff", tile: "#f4f6f9", track: "#dde1e8", text: "#101828", text2: "#475467", text3: "#5d6b82", good: "#0e7a55", warn: "#8a5a00",
    crit: "#b42323", room: "#eda100", dhw: "#eb6834", heat: "#2a78d6", outdoor: "#2a78d6", rain: "#2a78d6" },
  dark: { bg: "#171d27", tile: "#1e2632", track: "#323a48", text: "#eef1f6", text2: "#c0c8d4", text3: "#8e9aab", good: "#6fe0b2", warn: "#fab219",
    crit: "#ef7a7a", room: "#c98500", dhw: "#d95926", heat: "#3987e5", outdoor: "#3987e5", rain: "#3987e5" },
};

const theme = () => {
  const dark = THEME === "auto" ? Device.isUsingDarkAppearance() : THEME === "dark";
  return dark ? THEMES.dark : THEMES.light;
};

// ---------- Données ----------
/** GET JSON ; une erreur HTTP (hors 404 si `optional`) lève, pour afficher l'écran d'erreur plutôt qu'une valeur fausse. */
async function get(path, optional = false) {
  const req = new Request(BASE_URL + path);
  req.timeoutInterval = 10;
  const json = await req.loadJSON();
  const status = req.response ? req.response.statusCode : 200;
  if (optional && status === 404) return null; // fonction absente côté serveur
  if (status >= 400) throw new Error(`HTTP ${status} (${path})`);
  return json;
}

function dayKey(d) {
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/**
 * Lieu des prévisions, choisi par le paramètre du widget (appui long > Modifier le widget > Parameter) :
 *   vide ou « maison » : le lieu choisi dans les Réglages du dashboard ;
 *   « tel » : la position du téléphone (3 km de précision suffisent, et ménagent la batterie) ;
 *   « 48,85;2,35 » : des coordonnées fixes.
 * Renvoie la chaîne de requête (« ?lat=…&lon=… », vide pour la maison) et un nom court pour le titre du widget.
 * Position du téléphone indisponible (autorisation refusée, pas de signal) : repli sur la maison, signalé par `fallback`.
 */
async function placeQuery(parameter) {
  const p = (parameter || "").trim().toLowerCase();
  if (!p || p === "maison") return { query: "", name: null, fallback: false };
  const fixed = p.match(/^(-?\d+(?:[.,]\d+)?)\s*[;/ ]\s*(-?\d+(?:[.,]\d+)?)$/);
  if (fixed) {
    const [lat, lon] = [fixed[1], fixed[2]].map((v) => v.replace(",", "."));
    return { query: `?lat=${lat}&lon=${lon}`, name: "Lieu fixe", fallback: false };
  }
  if (p === "tel" || p === "telephone" || p === "téléphone") {
    try {
      Location.setAccuracyToThreeKilometers();
      const here = await Location.current();
      return { query: `?lat=${here.latitude.toFixed(3)}&lon=${here.longitude.toFixed(3)}`, name: "Ici", fallback: false };
    } catch (e) {
      return { query: "", name: null, fallback: true };
    }
  }
  throw new Error(`Paramètre inconnu : « ${parameter} » (maison, tel, ou « lat;lon »)`);
}

const num = (m) => (m && typeof m.value === "number" ? m.value : null);
const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
const finder = (latest) => (eq, metric) => latest.find((l) => l.equipment === eq && l.metric === metric);

/** Valeurs d'une mesure sur tous les modules d'un type de la station (`weather_indoor` / `weather_outdoor`). */
function stationValues(latest, equipment, kind, metric) {
  const find = finder(latest);
  return equipment.filter((e) => e.kind === kind).map((e) => num(find(e.id, metric))).filter((v) => v !== null);
}

const TZ = "Europe/Paris";
const clockFmt = new Intl.DateTimeFormat("fr-FR", { timeZone: TZ, hour: "2-digit", minute: "2-digit" });
const parisDayFmt = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" });
const weekdayFmt = new Intl.DateTimeFormat("fr-FR", { timeZone: "UTC", weekday: "short", day: "numeric" });

/** « 17:45 », heure de Paris comme le reste du dashboard. */
const clock = (epoch) => clockFmt.format(new Date(epoch * 1000));

/** « 9 min », « 1 h 05 ». */
function duration(minutes) {
  if (minutes < 60) return `${minutes} min`;
  return `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, "0")}`;
}

/** « Auj. », « Dem. », puis « mer. 23 » ; `day` est un jour calendaire AAAA-MM-JJ. */
function dayName(day, nowEpoch) {
  const today = parisDayFmt.format(new Date(nowEpoch * 1000));
  const tomorrow = parisDayFmt.format(new Date((nowEpoch + 86400) * 1000));
  if (day === today) return "Auj.";
  if (day === tomorrow) return "Dem.";
  return weekdayFmt.format(new Date(`${day}T12:00:00Z`));
}

const fmt = (v, digits = 1) => (v === null || v === undefined ? "—" : v.toFixed(digits).replace(".", ","));

// ---------- Chauffage ----------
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

/** Réduit les réponses de l'API aux blocs du widget Chauffage (fonction pure, testable hors Scriptable). */
function summarizeHeating(latest, equipment, energy, now) {
  const find = finder(latest);
  const room = latest.find((l) => l.metric === "room_temperature");
  const roomId = room ? room.equipment : "room_1";

  // Intérieur : moyenne des modules intérieurs de la station Netatmo (base + modules), sinon le thermostat de la PAC.
  const indoor = mean(stationValues(latest, equipment, "weather_indoor", "temperature")) ?? num(room);
  // Extérieur : le module extérieur Netatmo, sinon la sonde de la PAC.
  const outdoor = mean(stationValues(latest, equipment, "weather_outdoor", "temperature")) ?? num(find("heat_pump", "outdoor_temperature"));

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
  const sum = (cat) => energy.filter((e) => e.day === last && e.category === cat).reduce((s, e) => s + e.kwh, 0);

  let dayLabel = null;
  if (last) {
    const yesterday = new Date(now.getTime() - 86400000);
    dayLabel = last === dayKey(now) ? "aujourd'hui" : last === dayKey(yesterday) ? "hier" : formatDay(last);
  }
  return {
    indoor,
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

// ---------- Air ambiant, météo ----------
const CO2_GOOD = 800; // sain ≤ 800 ppm, à aérer ≤ 1 500, confiné au-delà (comme la page Air & météo)
const CO2_FAIR = 1500;

const co2Level = (ppm) => (ppm === null ? null : ppm <= CO2_GOOD ? "good" : ppm <= CO2_FAIR ? "fair" : "poor");
const CO2_TEXT = { good: "Air sain", fair: "À aérer", poor: "Air confiné" };
const co2Color = (level, th) => (level === "good" ? th.good : level === "fair" ? th.warn : level === "poor" ? th.crit : th.text3);

const RAIN_WORD = { 1: "temps sec", 2: "pluie faible", 3: "pluie modérée", 4: "pluie forte" };
const RAIN_HEIGHT = { 1: 0, 2: 34, 3: 67, 4: 100 }; // en % de la hauteur du graphique, le temps sec n'a pas de barre

function levelAt(rain, epoch) {
  const step = rain.steps.find((s) => s.start <= epoch && epoch < s.start + s.duration);
  return step ? step.level : null;
}

/** Pluie dans l'heure en un mot ou un délai (`value`), puis le détail (`meta`) ; `null` sans prévision de pluie. */
function rainInfo(rain, now) {
  if (!rain) return null;
  if (rain.state === "dry") return { state: "dry", value: "Sec", meta: `jusqu'à ${clock(rain.covered_until)}` };
  if (rain.state === "coming" && rain.starts_at !== null) {
    const minutes = Math.max(1, Math.ceil((rain.starts_at - now) / 60));
    const word = RAIN_WORD[levelAt(rain, rain.starts_at) ?? rain.peak] ?? "pluie";
    return { state: "coming", value: duration(minutes), meta: `${word} vers ${clock(rain.starts_at)}` };
  }
  const until = rain.ends_at !== null ? `jusqu'à ${clock(rain.ends_at)}` : `au moins jusqu'à ${clock(rain.covered_until)}`;
  return { state: "raining", value: "En cours", meta: until };
}

/** Barres de la fenêtre « maintenant → fin des tranches » : vraie durée de chaque tranche, tranche manquante = vide. */
function rainBars(rain, now) {
  if (!rain) return [];
  const from = now;
  const to = rain.covered_until;
  if (to <= from) return [];
  const span = to - from;
  const bars = [];
  for (const s of rain.steps) {
    const start = Math.max(s.start, from);
    const end = Math.min(s.start + s.duration, to);
    if (end <= start) continue;
    bars.push({ left: ((start - from) / span) * 100, width: ((end - start) / span) * 100, height: RAIN_HEIGHT[s.level] ?? 0, level: s.level });
  }
  return bars;
}

const SKY_SYMBOL = {
  clear: "sun.max.fill", partly: "cloud.sun.fill", cloudy: "cloud.fill", rain: "cloud.rain.fill",
  storm: "cloud.bolt.rain.fill", snow: "cloud.snow.fill", fog: "cloud.fog.fill", unknown: "cloud.fill",
};
const skyColor = (sky, th) => (sky === "clear" || sky === "partly" ? th.room : sky === "rain" || sky === "storm" || sky === "snow" ? th.rain : th.text3);

/**
 * Réduit les réponses de l'API aux blocs du widget Météo & air (fonction pure). `forecast` est nul si non configuré.
 * `remote` : le widget regarde un autre lieu que la maison (paramètre `tel` ou `lat;lon`) ; la température « Dehors » est alors la
 * **prévision** Météo-France de l'heure en cours à ce lieu, jamais la station de la maison (qui n'y est pas) ; absente, elle reste « — ».
 */
function summarizeWeather(latest, equipment, forecast, nowEpoch, remote = false) {
  const find = finder(latest);
  const outdoorTemps = stationValues(latest, equipment, "weather_outdoor", "temperature");
  const rooms = equipment
    .filter((e) => e.kind === "weather_indoor")
    .map((e) => ({ label: e.label, co2: num(find(e.id, "co2")), humidity: num(find(e.id, "humidity")), temperature: num(find(e.id, "temperature")) }))
    .filter((r) => r.co2 !== null || r.humidity !== null || r.temperature !== null);
  const co2s = rooms.map((r) => r.co2).filter((v) => v !== null);
  const worst = co2s.length ? Math.max(...co2s) : null;
  const days = forecast && Array.isArray(forecast.days) ? forecast.days : [];
  return {
    remote,
    outdoor: remote
      ? (forecast && forecast.outdoor && typeof forecast.outdoor.temperature === "number" ? forecast.outdoor.temperature : null)
      : mean(outdoorTemps) ?? num(find("heat_pump", "outdoor_temperature")),
    outHumidity: remote ? null : mean(stationValues(latest, equipment, "weather_outdoor", "humidity")),
    rooms,
    worstCo2: worst,
    worstLevel: co2Level(worst),
    humidity: mean(rooms.map((r) => r.humidity).filter((v) => v !== null)),
    configured: forecast !== null && forecast !== undefined,
    rain: forecast ? forecast.rain : null,
    rainInfo: forecast ? rainInfo(forecast.rain, nowEpoch) : null,
    days,
    today: days[0] ?? null,
  };
}

// ---------- Rendu ----------
const CARD_H = 130; // hauteur des cartes : tient dans le plus petit widget moyen (148 pt) avec ses marges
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

/** Symbole SF du type de temps, teinté ; ignoré silencieusement si le symbole n'existe pas sur cet iOS. */
function skyImage(stack, sky, th, size) {
  const sym = SFSymbol.named(SKY_SYMBOL[sky] ?? SKY_SYMBOL.unknown);
  if (!sym) return;
  const img = stack.addImage(sym.image);
  img.imageSize = new Size(size, size);
  img.tintColor = new Color(skyColor(sky, th));
}

/** Barres de pluie : la hauteur dit l'intensité, le temps sec est un trait, une tranche manquante reste vide. */
function rainImage(th, bars, width, height) {
  const ctx = new DrawContext();
  const W = width * 3, H = height * 3;
  ctx.size = new Size(W, H);
  ctx.opaque = false;
  ctx.respectScreenScale = false;
  ctx.setFillColor(new Color(th.track, 0.35));
  ctx.fillRect(new Rect(0, 0, W, H));
  for (const b of bars) {
    const x = Math.round((b.left / 100) * W);
    const w = Math.max(Math.round((b.width / 100) * W) - 2, 2); // 2 px d'écart entre deux tranches
    if (b.height === 0) {
      ctx.setFillColor(new Color(th.text3, 0.6));
      ctx.fillRect(new Rect(x, H - 3, w, 3));
    } else {
      const h = Math.round((b.height / 100) * H);
      ctx.setFillColor(new Color(th.rain));
      ctx.fillRect(new Rect(x, H - h, w, h));
    }
  }
  return ctx.getImage();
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

/**
 * Point d'entrée commun : charge les données, construit le widget, l'affiche (écran d'erreur si le dashboard est
 * injoignable, jamais de valeur ancienne). `preview` : format montré quand on lance le script depuis l'app.
 */
async function run(load, build, preview = "medium") {
  const th = theme();
  const family = config.widgetFamily || preview;
  let widget;
  try {
    const data = await load(new Date());
    widget = build(data, family, th);
    widget.refreshAfterDate = new Date(Date.now() + 5 * 60 * 1000); // l'API est relevée toutes les 5 min
  } catch (e) {
    widget = errorWidget(th, `${BASE_URL}\n${String(e.message || e)}`);
  }
  if (config.runsInWidget) Script.setWidget(widget);
  else if (family === "small") await widget.presentSmall();
  else if (family === "large") await widget.presentLarge();
  else await widget.presentMedium();
  Script.complete();
}

module.exports = {
  BASE_URL, THEMES, CARD_H,
  get, placeQuery, dayKey, num, mean, fmt, clock, duration, dayName,
  summarizeHeating, heatingState, summarizeWeather, rainInfo, rainBars, co2Level, co2Color, CO2_TEXT, RAIN_WORD,
  gaugeRatio, label, value, cardStack, header, gaugeCard, splitBar, skyImage, rainImage, run,
};
