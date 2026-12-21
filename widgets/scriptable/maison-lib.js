// Bibliothèque commune des widgets Scriptable « Maison » (chauffage.js et meteo.js), à placer dans le même dossier
// Scriptable que les deux widgets : ils la chargent par `importModule("maison-lib")`.
// C'est ici, et seulement ici, que se règlent BASE_URL et THEME.
// Lecture seule : GET sur l'API du dashboard. Rien n'est inventé : une donnée absente s'affiche « — ».
// Installation : docs/ios-widget.md. Les fonctions pures (résumés, barres de pluie) sont testées sous Node :
// `node --test widgets/scriptable`.

const BASE_URL = "http://nas:8080"; // adresse du dashboard, joignable depuis l'iPhone (réseau local ou VPN)
const THEME = "auto"; // "auto" (suit l'iPhone), "dark" ou "light"

// ---------- Charte : plein cadre, un dégradé par situation, texte blanc ----------
// Chaque paire = [haut, bas] en clair puis en sombre ; assez foncées pour que le texte blanc reste lisible.
const BACKGROUNDS = {
  warm: [["#c2601a", "#a33a16"], ["#4a2a16", "#7a3718"]], // ça chauffe (chauffage ou ballon)
  calm: [["#4b5a72", "#2f3b50"], ["#1b222e", "#2b3545"]], // au repos, consommation, donnée inconnue
  water: [["#17707c", "#12515f"], ["#0c2b33", "#14454f"]], // ballon au repos
  sun: [["#1d63b8", "#3a84cf"], ["#0c1a33", "#1f3d66"]], // ciel dégagé ou voilé, de jour
  cloud: [["#526780", "#6d8299"], ["#1d2736", "#344156"]],
  rain: [["#394a66", "#566b88"], ["#141c29", "#2c3a50"]],
  night: [["#101a3a", "#2a3a68"], ["#080d1f", "#18234a"]],
  good: [["#1d7a53", "#125c42"], ["#0c2e22", "#155039"]],
  fair: [["#9a6a06", "#7a4d05"], ["#3a2a06", "#5e420a"]],
  poor: [["#b23a3a", "#8c2424"], ["#3d1414", "#6b2020"]],
};

const WHITE = "#ffffff";
const ink = (alpha = 1) => new Color(WHITE, alpha);

/** Couleurs du dégradé ; « auto » suit l'iPhone au moment de l'affichage (`Color.dynamic`). */
function background(name) {
  const [light, dark] = BACKGROUNDS[name] ?? BACKGROUNDS.calm;
  return [0, 1].map((i) => {
    if (THEME === "light") return new Color(light[i]);
    if (THEME === "dark") return new Color(dark[i]);
    return Color.dynamic(new Color(light[i]), new Color(dark[i]));
  });
}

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
    week: consumptionWeek(energy, last),
  };
}

/** Les 7 jours qui finissent au dernier jour publié ; un jour sans donnée reste nul (un trou, pas un zéro). */
function consumptionWeek(energy, last) {
  if (!last) return [];
  const end = Date.parse(`${last}T12:00:00Z`);
  return [6, 5, 4, 3, 2, 1, 0].map((back) => {
    const day = new Date(end - back * 86400000).toISOString().slice(0, 10);
    const rows = energy.filter((e) => e.day === day);
    const sum = (cat) => (rows.length ? rows.filter((e) => e.category === cat).reduce((t, e) => t + e.kwh, 0) : null);
    return { day, heat: sum(1), dhw: sum(2) };
  });
}

/** Phrase d'état du chauffage. L'absence est une déduction : le fournisseur ne la signale pas (voir docs/ios-widget.md). */
function heatingState(d) {
  const lowered = !d.override && d.setpoint !== null && d.scheduled !== null && d.scheduled - d.setpoint >= 3;
  if (d.thermostatMode === "Arrêt") return { text: "À l'arrêt", icon: "power", warm: false };
  if (d.heatingOn) return { text: "Chauffe en cours", icon: "flame.fill", warm: true };
  if (d.override) return { text: "Dérogation en cours", icon: "hand.raised.fill", warm: false };
  if (lowered) return { text: "Absence probable", icon: "figure.walk", warm: false };
  if (d.heatingOn === null) return { text: "État inconnu", icon: "questionmark.circle", warm: false };
  return { text: "Au repos", icon: "pause.circle", warm: false };
}

function dhwState(d) {
  if (d.dhwHeating === null) return { text: "État inconnu", icon: "questionmark.circle", warm: false };
  return d.dhwHeating ? { text: "En chauffe", icon: "flame.fill", warm: true } : { text: "Au repos", icon: "pause.circle", warm: false };
}

// ---------- Air ambiant, météo ----------
const CO2_GOOD = 800; // sain ≤ 800 ppm, à aérer ≤ 1 500, confiné au-delà (comme la page Air)
const CO2_FAIR = 1500;

const co2Level = (ppm) => (ppm === null ? null : ppm <= CO2_GOOD ? "good" : ppm <= CO2_FAIR ? "fair" : "poor");
const CO2_TEXT = { good: "Air sain", fair: "À aérer", poor: "Air confiné" };
const CO2_ICON = { good: "leaf.fill", fair: "wind", poor: "exclamationmark.triangle.fill" };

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
const NIGHT_SYMBOL = { clear: "moon.stars.fill", partly: "cloud.moon.fill" };

/** Vrai entre le coucher et le lever du jour considéré ; faux si le fournisseur ne les donne pas. */
function isNight(days, epoch) {
  const key = parisDayFmt.format(new Date(epoch * 1000));
  const day = days.find((x) => x.day === key);
  if (!day || !day.sunrise || !day.sunset) return false;
  return epoch < day.sunrise || epoch >= day.sunset;
}

const skySymbol = (sky, night = false) => (night && NIGHT_SYMBOL[sky]) || SKY_SYMBOL[sky] || SKY_SYMBOL.unknown;

/** Les prochaines échéances horaires (pas de 1 h puis 3 h), celle en cours comprise. */
function nextHours(forecast, nowEpoch, count) {
  const hours = forecast && Array.isArray(forecast.hours) ? forecast.hours : [];
  return hours.filter((h) => h.at + (h.span_hours || 1) * 3600 > nowEpoch).slice(0, count);
}

const hourLabel = (epoch, nowEpoch) => (epoch <= nowEpoch ? "Maint." : `${Number(clock(epoch).slice(0, 2))} h`);

/** Fond du widget Météo : la pluie d'abord, puis la nuit, puis le ciel du jour. */
function weatherBackground(d, nowEpoch) {
  const state = d.rainInfo ? d.rainInfo.state : null;
  if (state === "raining" || state === "coming") return "rain";
  const sky = d.hours.length ? d.hours[0].sky : d.today ? d.today.sky : null;
  if (sky === "rain" || sky === "storm") return "rain";
  if (isNight(d.days, nowEpoch)) return "night";
  if (sky === "clear" || sky === "partly") return "sun";
  return sky ? "cloud" : "calm";
}

/** La pluie en une phrase courte (`title`) et son détail ; sans prévision, on le dit. */
function rainHeadline(d) {
  const info = d.rainInfo;
  if (!d.configured || !info) return { title: d.configured ? "Pas de prévision de pluie" : "Prévisions non configurées", detail: "" };
  if (info.state === "dry") return { title: "Pas de pluie", detail: info.meta };
  if (info.state === "raining") return { title: "Il pleut", detail: info.meta };
  return { title: `Pluie dans ${info.value}`, detail: info.meta };
}

const VIEWS = { chauffage: ["ecs", "conso"], meteo: ["pluie", "jours", "heures", "air"] };

/**
 * Paramètre d'un widget : un mot de vue (`ecs`, `jours`…) et, pour la météo, un lieu (`tel`, `maison`, « lat;lon »), dans
 * l'ordre que l'on veut : « tel jours ». Un mot inconnu est refusé, jamais ignoré.
 */
function parseParameter(parameter, widget) {
  let view = null;
  const rest = (parameter || "")
    .trim()
    .split(/\s+/)
    .filter((word) => {
      if (!VIEWS[widget].includes(word.toLowerCase())) return true;
      view = word.toLowerCase();
      return false;
    })
    .join(" ");
  if (widget === "chauffage" && rest && rest.toLowerCase() !== "sejour" && rest.toLowerCase() !== "séjour") {
    throw new Error(`Paramètre inconnu : « ${parameter} » (vide, ecs ou conso)`);
  }
  return { view, place: widget === "meteo" ? rest : "" };
}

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
    hours: nextHours(forecast, nowEpoch, 6),
  };
}

// ---------- Rendu (aucune carte : le fond est la surface, la typographie fait la hiérarchie) ----------
function text(stack, content, size, { alpha = 1, weight = "medium", lines = 1 } = {}) {
  const t = stack.addText(content);
  const font = { light: "lightSystemFont", medium: "mediumSystemFont", semibold: "semiboldSystemFont", rounded: "semiboldRoundedSystemFont" }[weight];
  t.font = Font[font](size);
  t.textColor = ink(alpha);
  t.lineLimit = lines;
  t.minimumScaleFactor = 0.6;
  return t;
}

/** Symbole SF blanc ; ignoré sans bruit s'il n'existe pas sur cet iOS. */
function symbol(stack, name, size, alpha = 1) {
  const sym = SFSymbol.named(name);
  if (!sym) return;
  const img = stack.addImage(sym.image);
  img.imageSize = new Size(size, size);
  img.tintColor = ink(alpha);
}

function hstack(parent, spacing = 0) {
  const s = parent.addStack();
  s.centerAlignContent();
  if (spacing) s.spacing = spacing;
  return s;
}

function vstack(parent) {
  const s = parent.addStack();
  s.layoutVertically();
  return s;
}

/** Centre horizontalement ce que `fill` ajoute. */
function centered(parent, fill) {
  const row = hstack(parent);
  row.addSpacer();
  fill(row);
  row.addSpacer();
}

function hairline(parent) {
  const line = parent.addStack();
  line.size = new Size(0, 1);
  line.backgroundColor = ink(0.18);
  line.addSpacer();
}

/** Titre du widget : un nom, et un symbole discret. */
function title(parent, name, icon) {
  const row = hstack(parent, 4);
  text(row, name, 13, { weight: "semibold" });
  if (icon) symbol(row, icon, 11);
  return row;
}

/** Ligne d'état : toujours un symbole et un libellé. */
function status(parent, state, size = 12) {
  const row = hstack(parent, 4);
  symbol(row, state.icon, size);
  text(row, state.text, size, { weight: "semibold" });
}

/** Ligne « symbole, libellé … valeur ». */
function line(parent, icon, name, val, unit = "") {
  const row = hstack(parent, 7);
  symbol(row, icon, 13, 0.9);
  text(row, name, 12, { alpha: 0.75 });
  row.addSpacer();
  text(row, val, 16, { weight: "rounded" });
  if (unit) text(row, unit, 11, { alpha: 0.75 });
}

function image(ctxWidth, ctxHeight, draw) {
  const ctx = new DrawContext();
  ctx.size = new Size(ctxWidth * 3, ctxHeight * 3);
  ctx.opaque = false;
  ctx.respectScreenScale = false;
  draw(ctx, ctxWidth * 3, ctxHeight * 3);
  return ctx.getImage();
}

function bar(ctx, x, y, w, h, alpha) {
  const path = new Path();
  const r = Math.min(7, w / 2, h / 2);
  path.addRoundedRect(new Rect(x, y, w, h), r, r);
  ctx.addPath(path);
  ctx.setFillColor(ink(alpha));
  ctx.fillPath();
}

function addImage(parent, img, width, height) {
  const el = parent.addImage(img);
  el.imageSize = new Size(width, height);
}

/** Barres de pluie : la hauteur dit l'intensité, le temps sec est un trait, une tranche manquante reste vide. */
function rainGraph(parent, d, nowEpoch, width, height) {
  const bars = rainBars(d.rain, nowEpoch);
  if (!bars.length) return false;
  let col;
  centered(parent, (r) => (col = vstack(r)));
  col.size = new Size(width, 0);
  addImage(col, image(width, height, (ctx, W, H) => {
    for (const b of bars) {
      const x = (b.left / 100) * W;
      const w = Math.max((b.width / 100) * W - 6, 4);
      const h = b.height === 0 ? 6 : (b.height / 100) * H;
      bar(ctx, x, H - h, w, h, b.height === 0 ? 0.35 : 0.9);
    }
  }), width, height);
  const axis = hstack(col);
  text(axis, "Maint.", 10, { alpha: 0.7 });
  axis.addSpacer();
  text(axis, clock(d.rain.covered_until), 10, { alpha: 0.7 });
  return true;
}

/** 7 jours de consommation : chauffage plein, eau chaude au-dessus en transparence ; un jour sans donnée reste vide. */
function weekGraph(parent, week, width, height) {
  const max = Math.max(...week.map((x) => (x.heat === null ? 0 : x.heat + x.dhw)), 0.001);
  let col;
  centered(parent, (r) => (col = vstack(r)));
  col.size = new Size(width, 0);
  addImage(col, image(width, height, (ctx, W, H) => {
    const slot = W / week.length;
    week.forEach((x, i) => {
      if (x.heat === null) return;
      const heat = (x.heat / max) * H;
      const dhw = (x.dhw / max) * H;
      const w = slot * 0.62;
      const left = i * slot + (slot - w) / 2;
      if (heat > 0) bar(ctx, left, H - heat, w, heat, 0.95);
      if (dhw > 0) bar(ctx, left, Math.max(H - heat - dhw - 3, 0), w, dhw, 0.45);
    });
  }), width, height);
  const axis = hstack(col); // une case par barre : l'initiale reste sous son jour
  for (const x of week) {
    const slot = hstack(axis);
    slot.size = new Size(width / week.length, 0);
    centered(slot, (r) => text(r, "DLMMJVS"[new Date(`${x.day}T12:00:00Z`).getUTCDay()], 10, { alpha: 0.7 }));
  }
}

/** Colonnes d'heures : heure, symbole du ciel (lune la nuit), température prévue. */
function hourColumns(parent, d, nowEpoch) {
  const row = parent.addStack();
  d.hours.forEach((h, i) => {
    if (i) row.addSpacer();
    const col = vstack(row);
    col.size = new Size(40, 0);
    col.spacing = 3;
    centered(col, (r) => text(r, hourLabel(h.at, nowEpoch), 11, { alpha: 0.75, weight: "semibold" }));
    centered(col, (r) => symbol(r, skySymbol(h.sky, isNight(d.days, h.at)), 17));
    centered(col, (r) => text(r, `${fmt(h.temperature, 0)}°`, 13, { weight: "rounded" }));
  });
}

/** Colonnes de jours : nom, symbole, maxi puis mini. */
function dayColumns(parent, days, nowEpoch) {
  const row = parent.addStack();
  days.forEach((day, i) => {
    if (i) row.addSpacer();
    const col = vstack(row);
    col.size = new Size(62, 0);
    col.spacing = 3;
    centered(col, (r) => text(r, dayName(day.day, nowEpoch), 11, { alpha: 0.75, weight: "semibold" }));
    centered(col, (r) => symbol(r, skySymbol(day.sky), 17));
    centered(col, (r) => {
      r.spacing = 4;
      text(r, `${fmt(day.t_max, 0)}°`, 13, { weight: "rounded" });
      text(r, `${fmt(day.t_min, 0)}°`, 13, { alpha: 0.65, weight: "rounded" });
    });
  });
}

/** Liste de jours (grand format). */
function dayRows(parent, days, nowEpoch) {
  for (const day of days) {
    const row = hstack(parent, 8);
    const name = hstack(row);
    name.size = new Size(58, 22);
    text(name, dayName(day.day, nowEpoch), 13, { weight: "semibold" });
    name.addSpacer();
    symbol(row, skySymbol(day.sky), 15);
    row.addSpacer();
    if (day.rain_mm) text(row, `${fmt(day.rain_mm)} mm`, 11, { alpha: 0.7 });
    row.addSpacer(10);
    text(row, `${fmt(day.t_min, 0)}°`, 14, { alpha: 0.65, weight: "rounded" });
    text(row, `${fmt(day.t_max, 0)}°`, 14, { weight: "rounded" });
  }
}

/** Widget plein cadre ; `path` : page du dashboard ouverte d'un toucher. */
function canvas(backgroundName, path) {
  const w = new ListWidget();
  const gradient = new LinearGradient();
  gradient.colors = background(backgroundName);
  gradient.locations = [0, 1];
  w.backgroundGradient = gradient;
  w.setPadding(14, 16, 14, 16);
  w.url = BASE_URL + path;
  return w;
}

const isLockScreen = (family) => family.startsWith("accessory");

/**
 * Widgets de l'écran verrouillé : iOS les teinte lui-même, donc ni fond ni couleur. `o` : `icon`, `value` (rond),
 * `title`, `lines` (rectangle), `inline` (ligne au-dessus de l'heure).
 */
function lockScreen(family, path, o) {
  const w = new ListWidget();
  w.url = BASE_URL + path;
  if (family === "accessoryInline") {
    w.addText(o.inline);
    return w;
  }
  if (family === "accessoryCircular") {
    w.addAccessoryWidgetBackground = true;
    centered(w, (r) => symbol(r, o.icon, 13));
    centered(w, (r) => text(r, o.value, 17, { weight: "rounded" }));
    return w;
  }
  const head = hstack(w, 4);
  symbol(head, o.icon, 12);
  text(head, o.title, 14, { weight: "semibold" });
  for (const l of o.lines) text(w, l, 12);
  return w;
}

function errorWidget(family, message) {
  if (isLockScreen(family)) {
    const w = new ListWidget();
    w.addText(family === "accessoryCircular" ? "—" : "Dashboard injoignable");
    return w;
  }
  const w = canvas("calm", "/");
  text(w, "Dashboard injoignable", 14, { weight: "semibold" });
  w.addSpacer(4);
  text(w, message, 11, { alpha: 0.75, lines: 4 });
  return w;
}

/**
 * Point d'entrée commun : charge les données, construit le widget, l'affiche (écran d'erreur si le dashboard est
 * injoignable, jamais de valeur ancienne). Lancé depuis l'app, le script propose le format à prévisualiser.
 */
async function run(load, build) {
  const family = config.widgetFamily || "medium";
  let widget;
  try {
    widget = build(await load(new Date()), family);
  } catch (e) {
    widget = errorWidget(family, `${BASE_URL}\n${String(e.message || e)}`);
  }
  widget.refreshAfterDate = new Date(Date.now() + 5 * 60 * 1000); // l'API est relevée toutes les 5 min
  if (config.runsInWidget || config.runsInAccessoryWidget) Script.setWidget(widget); // écran d'accueil ou verrouillé
  else if (family === "small") await widget.presentSmall();
  else if (family === "large") await widget.presentLarge();
  else await widget.presentMedium();
  Script.complete();
}

module.exports = {
  BASE_URL, BACKGROUNDS, VIEWS,
  get, placeQuery, parseParameter, dayKey, num, mean, fmt, clock, duration, dayName,
  summarizeHeating, heatingState, dhwState, consumptionWeek, summarizeWeather, rainInfo, rainBars, rainHeadline,
  co2Level, CO2_TEXT, CO2_ICON, RAIN_WORD, isNight, skySymbol, nextHours, weatherBackground,
  text, symbol, hstack, vstack, centered, hairline, title, status, line, rainGraph, weekGraph, hourColumns, dayColumns,
  dayRows, canvas, lockScreen, isLockScreen, run,
};
