// Widget iOS « Météo & air » pour l'app Scriptable : pluie dans l'heure, heures et jours à venir (Météo-France via le
// dashboard), température dehors et qualité de l'air des pièces (station Netatmo).
// Nécessite maison-lib.js (même dossier Scriptable). Installation : docs/ios-widget.md.
// Paramètre du widget (appui long > Modifier le widget > Parameter), une vue et/ou un lieu, ex. « tel jours » :
//   vue  : vide = automatique (la pluie quand elle arrive, sinon les jours), « pluie », « heures », « jours », « air » ;
//   lieu : vide = la maison ; « tel » = la position du téléphone ; « 48,85;2,35 » = des coordonnées fixes.
// La station Netatmo (air intérieur) reste celle de la maison ; ailleurs, « Dehors » est la température prévue sur place.
// Lecture seule. Rien n'est inventé : une donnée absente s'affiche « — » ou le bloc disparaît.

const lib = importModule("maison-lib");
const { fmt, get, placeQuery, parseParameter, summarizeWeather, rainHeadline, rainGraph, hourColumns, dayColumns, dayRows,
  weatherBackground, skySymbol, isNight, co2Level, CO2_TEXT, CO2_ICON, text, symbol, hstack, vstack, hairline, title,
  status, canvas, lockScreen, isLockScreen, run } = lib;

const temp = (v) => (v === null ? "—" : `${fmt(v, 0)}°`);
const currentSky = (d) => (d.hours.length ? d.hours[0].sky : d.today ? d.today.sky : "unknown");
const icon = (d, now) => skySymbol(currentSky(d), isNight(d.days, now));
const placeName = (place) => place.name ?? "Maison";
const wet = (d) => d.rainInfo !== null && d.rainInfo.state !== "dry";
const todayRange = (d) => (d.today ? `${temp(d.today.t_min)} / ${temp(d.today.t_max)} aujourd'hui` : "");

/** La pièce la plus chargée en CO₂ donne le niveau ; on la nomme. */
function worstRoom(d) {
  return d.rooms.find((r) => r.co2 === d.worstCo2 && d.worstCo2 !== null) ?? null;
}

function airLine(parent, d) {
  const room = worstRoom(d);
  if (!room) return;
  const row = hstack(parent, 5);
  symbol(row, CO2_ICON[d.worstLevel], 11);
  text(row, CO2_TEXT[d.worstLevel], 11, { weight: "semibold" });
  text(row, `${room.label} · CO₂ ${fmt(room.co2, 0)} ppm`, 11, { alpha: 0.75 });
}

/** En-tête : le lieu et la température à gauche, la pluie à droite. */
function header(w, d, place, now) {
  const row = w.addStack();
  const left = vstack(row);
  title(left, placeName(place), place.name ? "location.fill" : "house.fill");
  text(left, temp(d.outdoor), 40, { weight: "light" });
  if (d.remote) text(left, "prévu", 10, { alpha: 0.7 });
  row.addSpacer();
  const right = vstack(row);
  const rightRow = (fill) => {
    const r = hstack(right);
    r.addSpacer();
    fill(r);
  };
  const rain = rainHeadline(d);
  rightRow((r) => symbol(r, icon(d, now), 20));
  right.addSpacer(3);
  rightRow((r) => text(r, rain.title, 13, { weight: "semibold" }));
  rightRow((r) => text(r, wet(d) ? rain.detail : todayRange(d) || rain.detail, 11, { alpha: 0.75 }));
}

/** Bloc central du format moyen, selon la vue. */
function middle(w, d, view, now) {
  const chosen = view ?? (wet(d) ? "pluie" : "jours");
  if (chosen === "pluie" && rainGraph(w, d, now, 260, 34)) return;
  if (chosen === "heures" && d.hours.length) return hourColumns(w, d, now);
  if (chosen !== "pluie" && d.days.length) return dayColumns(w, d.days.slice(0, 4), now);
  text(w, d.configured ? "Pas de prévision ici" : "Choisissez le lieu dans les Réglages du dashboard", 12, { alpha: 0.75, lines: 2 });
}

/** Vue « air » : une ligne par pièce, la plus chargée en tête. Le fond suit le plus mauvais niveau. */
function air(d, family) {
  const w = canvas(d.worstLevel ?? "calm", "/air");
  const head = hstack(w);
  title(head, "Air intérieur", "leaf.fill");
  head.addSpacer();
  if (family !== "small" && d.outdoor !== null) text(head, `Dehors ${temp(d.outdoor)}`, 11, { alpha: 0.75 });
  w.addSpacer(4);
  if (d.worstLevel) status(w, { icon: CO2_ICON[d.worstLevel], text: CO2_TEXT[d.worstLevel] }, family === "small" ? 17 : 20);
  else text(w, "Aucune mesure", 17, { weight: "semibold" });
  if (family === "large") w.addSpacer(14);
  else w.addSpacer();
  const rooms = [...d.rooms].sort((a, b) => (b.co2 ?? -1) - (a.co2 ?? -1)).slice(0, family === "large" ? 8 : 3);
  for (const room of rooms) {
    hairline(w);
    w.addSpacer(3);
    const row = hstack(w, 6);
    if (room.co2 !== null) symbol(row, CO2_ICON[co2Level(room.co2)], 10, 0.9);
    text(row, room.label, 12, { weight: "semibold" });
    row.addSpacer();
    if (family !== "small") {
      text(row, `${fmt(room.temperature)}° · ${fmt(room.humidity, 0)} %`, 11, { alpha: 0.75 });
      row.addSpacer(8);
    }
    text(row, fmt(room.co2, 0), 13, { weight: "rounded" });
    if (family !== "small") text(row, "ppm", 10, { alpha: 0.7 });
    w.addSpacer(3);
  }
  if (family === "large") w.addSpacer();
  return w;
}

function accessory(d, family, view, place, now) {
  if (view === "air") {
    const level = d.worstLevel ? CO2_TEXT[d.worstLevel] : "Air —";
    const room = worstRoom(d);
    return lockScreen(family, "/air", { icon: d.worstLevel ? CO2_ICON[d.worstLevel] : "leaf.fill", value: fmt(d.worstCo2, 0),
      title: level, lines: room ? [room.label, `CO₂ ${fmt(room.co2, 0)} ppm`] : ["Aucune mesure"], inline: `${level} · ${fmt(d.worstCo2, 0)} ppm` });
  }
  const rain = rainHeadline(d);
  const soon = d.rainInfo && d.rainInfo.state === "coming";
  return lockScreen(family, "/meteo", { icon: wet(d) ? "cloud.rain.fill" : icon(d, now), value: soon ? d.rainInfo.value : temp(d.outdoor),
    title: `${temp(d.outdoor)} · ${placeName(place)}`, lines: [rain.title, wet(d) ? rain.detail : todayRange(d)],
    inline: `${temp(d.outdoor)} · ${rain.title}` });
}

function build(d, family, view, place, now) {
  if (isLockScreen(family)) return accessory(d, family, view, place, now);
  if (view === "air") return air(d, family);
  const w = canvas(weatherBackground(d, now), "/meteo");
  const rain = rainHeadline(d);

  if (family === "small") {
    title(w, placeName(place), place.name ? "location.fill" : "house.fill");
    text(w, temp(d.outdoor), 46, { weight: "light" });
    if (d.remote) text(w, "prévu", 10, { alpha: 0.7 });
    w.addSpacer();
    symbol(w, wet(d) ? "cloud.rain.fill" : icon(d, now), 18);
    w.addSpacer(4);
    text(w, rain.title, 12, { weight: "semibold" });
    text(w, place.fallback ? "Position indisponible" : rain.detail, 11, { alpha: 0.75 });
    return w;
  }

  header(w, d, place, now);
  w.addSpacer();
  if (family === "large") {
    if (wet(d) && rainGraph(w, d, now, 260, 40)) w.addSpacer(10);
    if (d.hours.length) {
      hairline(w);
      w.addSpacer(8);
      hourColumns(w, d, now);
      w.addSpacer(8);
    }
    if (d.days.length) {
      hairline(w);
      w.addSpacer(6);
      dayRows(w, d.days.slice(0, wet(d) ? 3 : 5), now);
    }
    w.addSpacer();
  } else {
    middle(w, d, view, now);
  }
  w.addSpacer(6);
  if (place.fallback) text(w, "Position indisponible : lieu de la maison", 10, { alpha: 0.75 });
  else airLine(w, d);
  return w;
}

async function load(now) {
  const { view, place: wanted } = parseParameter(args.widgetParameter, "meteo");
  const place = await placeQuery(wanted);
  const [latest, equipment, forecast] = await Promise.all([
    get("/api/latest"),
    get("/api/equipment"),
    get("/api/forecast" + place.query, true), // 404 = prévisions non configurées : le widget garde l'air et la météo de la station
  ]);
  const nowEpoch = Math.floor(now.getTime() / 1000);
  return { data: summarizeWeather(latest, equipment, forecast, nowEpoch, place.name !== null), view, place, now: nowEpoch };
}

if (typeof config !== "undefined") {
  await run(load, ({ data, view, place, now }, family) => build(data, family, view, place, now));
}
