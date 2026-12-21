// Widget iOS « Chauffage » pour l'app Scriptable (https://scriptable.app, gratuite) : séjour, eau chaude, consommation.
// Paramètre du widget (appui long > Modifier le widget > Parameter) : vide = le séjour ; « ecs » = l'eau chaude ;
// « conso » = la consommation des 7 derniers jours publiés. Formats : petit, moyen, grand et écran verrouillé.
// Nécessite maison-lib.js (même dossier Scriptable). Installation : docs/ios-widget.md.
// Lecture seule : trois GET sur l'API du dashboard. Rien n'est inventé : une donnée absente s'affiche « — ».

const lib = importModule("maison-lib");
const { fmt, get, dayKey, parseParameter, summarizeHeating, heatingState, dhwState, text, hstack, vstack, hairline, title,
  status, line, weekGraph, canvas, lockScreen, isLockScreen, run } = lib;

const degrees = (v, digits = 1) => (v === null ? "—" : `${fmt(v, digits)}°`);
const dhwDegrees = (v) => degrees(v, 0);
const setpointText = (v) => (v === null ? "Consigne —" : `Consigne ${fmt(v, Number.isInteger(v) ? 0 : 1)}°`);
const total = (d) => (d.heatKwh === null ? null : d.heatKwh + d.dhwKwh);
const dayTitle = (d) => (d.dayLabel ? d.dayLabel[0].toUpperCase() + d.dayLabel.slice(1) : "Conso");

/** Le grand chiffre : titre, valeur fine, puis l'état en bas. */
function hero(parent, o) {
  title(parent, o.name, o.icon);
  text(parent, o.value, 46, { weight: "light" });
  parent.addSpacer();
  status(parent, o.state);
  if (o.detail) text(parent, o.detail, 11, { alpha: 0.75 });
}

function views(d) {
  const room = { name: "Séjour", icon: "house.fill", value: degrees(d.indoor), state: heatingState(d),
    setpoint: setpointText(d.setpoint), path: "/chauffage" };
  const dhw = { name: "Eau chaude", icon: "drop.fill", value: dhwDegrees(d.dhwTemp), state: dhwState(d),
    setpoint: setpointText(d.dhwSetpoint), path: "/ecs" };
  return { room, dhw };
}

function weekBlock(w, d, height) {
  if (!d.week.length) return text(w, "Aucune consommation publiée", 12, { alpha: 0.75 });
  weekGraph(w, d.week, 259, height); // 7 cases de 37, tient sur les plus petits iPhone
}

function split(d) {
  return d.heatKwh === null ? "Chauffage — · eau chaude —" : `Chauffage ${fmt(d.heatKwh)} · eau chaude ${fmt(d.dhwKwh)} kWh`;
}

function consumption(d, family) {
  const w = canvas("calm", "/energie");
  const head = hstack(w);
  title(head, `Conso ${d.dayLabel ?? ""}`.trim(), "bolt.fill");
  head.addSpacer();
  if (family !== "small") text(head, "7 jours", 11, { alpha: 0.7 });
  const big = hstack(w, 3);
  big.bottomAlignContent();
  text(big, fmt(total(d)), family === "small" ? 40 : 34, { weight: "light" });
  text(big, "kWh", 14, { alpha: 0.75 });
  w.addSpacer();
  if (family === "small") {
    text(w, `Chauffage ${fmt(d.heatKwh)}`, 11, { alpha: 0.85 });
    text(w, `Eau chaude ${fmt(d.dhwKwh)}`, 11, { alpha: 0.85 });
    return w;
  }
  weekBlock(w, d, family === "large" ? 170 : 44);
  if (family === "large") {
    w.addSpacer(8);
    text(w, split(d), 12, { alpha: 0.85 });
  }
  return w;
}

function accessory(d, family, view) {
  const { room, dhw } = views(d);
  if (view === "conso") {
    const kwh = fmt(total(d));
    return lockScreen(family, "/energie", { icon: "bolt.fill", value: kwh, title: `${kwh} kWh`,
      lines: [`${dayTitle(d)} · chauf. ${fmt(d.heatKwh)}`, `eau chaude ${fmt(d.dhwKwh)}`], inline: `${dayTitle(d)} : ${kwh} kWh` });
  }
  const o = view === "ecs" ? dhw : room;
  const second = view === "ecs" ? `Séjour ${room.value}` : `ECS ${dhw.value} · dehors ${degrees(d.outdoor, 0)}`;
  return lockScreen(family, o.path, { icon: o.icon, value: view === "ecs" ? o.value : degrees(d.indoor, 0), title: `${o.name} ${o.value}`,
    lines: [o.state.text, second], inline: `${o.value} · ${o.state.text}` });
}

function build(d, family, view) {
  if (isLockScreen(family)) return accessory(d, family, view);
  if (view === "conso") return consumption(d, family);

  const { room, dhw } = views(d);
  const main = view === "ecs" ? dhw : room;
  const other = view === "ecs" ? room : dhw;
  const w = canvas(main.state.warm ? "warm" : view === "ecs" ? "water" : "calm", main.path);

  if (family === "small") {
    hero(w, { ...main, detail: main.setpoint });
    return w;
  }
  const top = w.addStack();
  if (family === "large") top.size = new Size(0, 130);
  const left = vstack(top);
  left.size = new Size(148, 0);
  hero(left, { ...main, detail: main.setpoint });
  top.addSpacer(16);
  const right = vstack(top);
  right.addSpacer();
  line(right, other.icon, other.name, other.value);
  right.addSpacer(7);
  hairline(right);
  right.addSpacer(7);
  line(right, "thermometer", "Dehors", degrees(d.outdoor));
  right.addSpacer(7);
  hairline(right);
  right.addSpacer(7);
  line(right, "bolt.fill", dayTitle(d), fmt(total(d)), "kWh");
  right.addSpacer();

  if (family === "large") {
    w.addSpacer(12);
    hairline(w);
    w.addSpacer(10);
    text(w, "7 derniers jours publiés", 12, { weight: "semibold" });
    w.addSpacer(8);
    weekBlock(w, d, 90);
    w.addSpacer(6);
    text(w, split(d), 11, { alpha: 0.75 });
  }
  return w;
}

async function load(now) {
  const { view } = parseParameter(args.widgetParameter, "chauffage");
  const from = dayKey(new Date(now.getTime() - 14 * 86400000));
  const [latest, equipment, energy] = await Promise.all([get("/api/latest"), get("/api/equipment"), get(`/api/energy?from=${from}`)]);
  return { data: summarizeHeating(latest, equipment, energy, now), view };
}

// Scriptable définit `config` ; hors Scriptable (tests Node) on n'exécute rien.
if (typeof config !== "undefined") await run(load, ({ data, view }, family) => build(data, family, view));
