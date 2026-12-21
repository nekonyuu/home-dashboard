// Widget iOS « Météo & air » pour l'app Scriptable : pluie dans l'heure, prévisions à 3 jours (Météo-France via le
// dashboard), température dehors et qualité de l'air des pièces (station Netatmo).
// Nécessite maison-lib.js (même dossier Scriptable). Installation : docs/ios-widget.md.
// Paramètre du widget (appui long > Modifier le widget > Parameter) : vide = la maison ; « tel » = la position du
// téléphone ; « 48,85;2,35 » = des coordonnées fixes. La station Netatmo (air intérieur) reste celle de la maison ; « Dehors »
// devient alors la température prévue sur place (Météo-France).
// Lecture seule. Rien n'est inventé : une donnée absente s'affiche « — » ou la carte disparaît.

const lib = importModule("maison-lib");
const { BASE_URL, fmt, get, placeQuery, summarizeWeather, rainBars, rainImage, skyImage, dayName, co2Color, CO2_TEXT,
  cardStack, header, value, label, run } = lib;

/** Carte « Pluie » : un mot (Sec / dans 12 min / En cours), le détail, puis les barres des prochaines tranches. */
function rainCard(parent, th, d, now, width, place) {
  const s = cardStack(parent, th, width, [7, 9, 7, 9]);
  header(s, th, place.name ? `Pluie · ${place.name}` : "Pluie · 1 h", th.rain);
  const info = d.rainInfo;
  if (!d.configured || !info) {
    value(s, "—", null, th.text3, th, 22);
    s.addSpacer(2);
    label(s, d.configured ? "pas de prévision ici" : "prévisions non configurées", th.text3, 9);
    s.addSpacer();
    return s;
  }
  value(s, info.value, null, info.state === "dry" ? th.good : th.text, th, 22);
  s.addSpacer(1);
  label(s, info.meta, th.text2, 9);
  s.addSpacer();
  const bars = rainBars(d.rain, now);
  if (bars.length) {
    const img = s.addImage(rainImage(th, bars, 100, 22));
    img.imageSize = new Size(100, 22);
    img.cornerRadius = 3;
    const axis = s.addStack();
    label(axis, "maint.", th.text3, 8);
    axis.addSpacer();
    label(axis, lib.clock(d.rain.covered_until), th.text3, 8);
  }
  return s;
}

/**
 * Carte « Dehors et air » : température extérieure, puis pièce la plus chargée en CO₂. Chez soi, « Dehors » est la station
 * Netatmo ; ailleurs (paramètre tel / lat;lon), c'est la prévision Météo-France du lieu, dite « prévu », et l'air reste celui de la maison.
 */
function airCard(parent, th, d, place) {
  const s = cardStack(parent, th, 0, [7, 9, 7, 9]);
  header(s, th, d.remote ? `Dehors · ${place.name}` : "Dehors", th.outdoor, d.outHumidity === null ? null : `${fmt(d.outHumidity, 0)} %`);
  value(s, fmt(d.outdoor), "°C", th.text, th, 19);
  if (d.remote) label(s, "prévu · Météo-France", th.text3, 8);
  s.addSpacer();
  header(s, th, d.remote ? "Air · maison" : "Air intérieur", th.good);
  const level = d.worstLevel;
  label(s, level ? CO2_TEXT[level] : "—", co2Color(level, th), 13, true);
  s.addSpacer(2);
  const bits = [];
  if (d.worstCo2 !== null) bits.push(`CO₂ ${fmt(d.worstCo2, 0)}`);
  if (d.humidity !== null) bits.push(`${fmt(d.humidity, 0)} %`);
  label(s, bits.length ? bits.join(" · ") : " ", th.text3, 9);
  return s;
}

/** Carte « 3 jours » : une ligne par jour, symbole, mini/maxi et cumul de pluie s'il y en a. */
function daysCard(parent, th, d, nowEpoch) {
  const s = cardStack(parent, th, 0, [7, 9, 7, 9]);
  header(s, th, "3 jours", th.outdoor);
  s.addSpacer(2);
  if (!d.days.length) {
    label(s, "—", th.text3, 12);
    return s;
  }
  for (const day of d.days.slice(0, 3)) {
    const row = s.addStack();
    row.centerAlignContent();
    row.size = new Size(0, 24);
    label(row, dayName(day.day, nowEpoch), th.text2, 10, true);
    row.addSpacer();
    skyImage(row, day.sky, th, 13);
    row.addSpacer(5);
    label(row, `${fmt(day.t_min, 0)}° ${fmt(day.t_max, 0)}°`, th.text, 10, true);
    s.addSpacer(1);
  }
  return s;
}

function build(d, family, th, now, place) {
  const w = new ListWidget();
  w.backgroundColor = new Color(th.bg);
  w.setPadding(8, 8, 8, 8);
  w.url = BASE_URL + "/meteo";
  const nowEpoch = Math.floor(now.getTime() / 1000);

  if (family === "small") {
    rainCard(w, th, d, nowEpoch, 0, place);
    return w;
  }
  const row = w.addStack();
  row.spacing = 6;
  rainCard(row, th, d, nowEpoch, 112, place);
  daysCard(row, th, d, nowEpoch);
  airCard(row, th, d, place);
  if (place.fallback) {
    const note = w.addText("Position indisponible : lieu de la maison");
    note.font = Font.systemFont(8);
    note.textColor = new Color(th.text3);
  }
  return w;
}

async function load(now) {
  const place = await placeQuery(args.widgetParameter);
  const [latest, equipment, forecast] = await Promise.all([
    get("/api/latest"),
    get("/api/equipment"),
    get("/api/forecast" + place.query, true), // 404 = prévisions non configurées : le widget garde l'air et la météo de la station
  ]);
  const nowEpoch = Math.floor(now.getTime() / 1000);
  return { data: summarizeWeather(latest, equipment, forecast, nowEpoch, place.name !== null), place, now };
}

if (typeof config !== "undefined") {
  await run(load, ({ data, place, now }, family, th) => build(data, family === "small" ? "small" : "medium", th, now, place));
}
