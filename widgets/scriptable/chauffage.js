// Widget iOS « Chauffage » pour l'app Scriptable (https://scriptable.app, gratuite) : séjour, eau chaude, consommation.
// Même langage visuel que la tablette murale du dashboard. L'air ambiant et la météo sont dans meteo.js.
// Nécessite maison-lib.js (même dossier Scriptable). Installation : docs/ios-widget.md.
// Lecture seule : trois GET sur l'API du dashboard. Rien n'est inventé : une donnée absente s'affiche « — ».

const lib = importModule("maison-lib");
const { BASE_URL, fmt, get, dayKey, summarizeHeating, heatingState, gaugeCard, cardStack, header, value, splitBar, label, run } = lib;

function consumptionCard(parent, th, d) {
  const s = cardStack(parent, th, 0, [7, 9, 7, 9]);
  header(s, th, "Dehors", th.outdoor);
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

function build(d, family, th) {
  const w = new ListWidget();
  w.backgroundColor = new Color(th.bg);
  w.setPadding(8, 8, 8, 8);
  w.url = BASE_URL + "/chauffage";

  const room = { title: "Séjour", color: th.room, value: d.indoor, min: 10, max: 26, setpoint: d.setpoint };
  if (family === "small") {
    gaugeCard(w, th, { ...room, width: 0, size: 86, lines: [[heatingState(d, th)], [[`Dehors ${fmt(d.outdoor)}°`, th.text3]]] });
    return w;
  }
  const row = w.addStack();
  row.spacing = 6;
  gaugeCard(row, th, { ...room, width: 100, size: 72, lines: [[heatingState(d, th)]] });
  gaugeCard(row, th, { title: "Eau chaude", color: th.dhw, value: d.dhwTemp, min: 30, max: 60, setpoint: d.dhwSetpoint, width: 100, size: 72,
    lines: [[d.dhwHeating === null ? ["—", th.text3] : d.dhwHeating ? ["En chauffe", th.dhw] : ["Au repos", th.text2]]] });
  consumptionCard(row, th, d);
  return w;
}

async function load(now) {
  const from = dayKey(new Date(now.getTime() - 6 * 86400000));
  const [latest, equipment, energy] = await Promise.all([get("/api/latest"), get("/api/equipment"), get(`/api/energy?from=${from}`)]);
  return summarizeHeating(latest, equipment, energy, now);
}

// Scriptable définit `config` ; hors Scriptable (tests Node) on n'exécute rien.
if (typeof config !== "undefined") await run(load, (d, family, th) => build(d, family === "small" ? "small" : "medium", th));
