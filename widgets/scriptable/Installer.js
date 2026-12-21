// Installeur des widgets Scriptable « Maison » : à coller UNE fois dans Scriptable (script « Installer »), puis à lancer.
// Il télécharge maison-lib, Chauffage et Meteo depuis le dashboard et les écrit dans le dossier Scriptable ; relancé, il les met
// à jour en gardant votre THEME. L'adresse ci-dessous est celle du dashboard, joignable depuis l'iPhone (réseau local ou VPN).
// Rien n'est exécuté ici hors de ces trois fichiers, qui viennent de votre propre serveur. Voir docs/ios-widget.md.

const BASE_URL = "http://nas:8080";

// Fichier servi par le dashboard -> nom du script dans Scriptable (le nom « maison-lib » est celui que les widgets importent).
const FILES = [
  ["maison-lib.js", "maison-lib"],
  ["chauffage.js", "Chauffage"],
  ["meteo.js", "Meteo"],
];

/** Vérifie qu'on a bien reçu du JavaScript et non la page d'accueil du dashboard (qui répond 200 à toute adresse inconnue). */
function checkScript(name, text) {
  if (typeof text !== "string" || text.trim() === "" || text.trimStart().startsWith("<")) {
    throw new Error(`${name} : réponse inattendue (le dashboard à jour est-il déployé ?)`);
  }
  return text;
}

/** maison-lib reçue : y reporter l'adresse de cet installeur et le THEME déjà choisi dans la version installée (s'il y en a une). */
function configureLib(text, baseUrl, installed) {
  let out = text.replace(/^const BASE_URL = "[^"]*";/m, `const BASE_URL = ${JSON.stringify(baseUrl)};`);
  const theme = installed && installed.match(/^const THEME = "(auto|dark|light)";/m);
  if (theme) out = out.replace(/^const THEME = "[^"]*";/m, `const THEME = "${theme[1]}";`);
  return out;
}

/** `env` : { fm, dir, fetchText } (injectés pour les tests). Écrit tout ou rien : un échec de téléchargement ne touche aucun fichier. */
async function install(env, baseUrl = BASE_URL) {
  const { fm, dir, fetchText } = env;
  const received = [];
  for (const [file, script] of FILES) received.push([script, checkScript(file, await fetchText(`${baseUrl}/widgets/${file}`))]);
  const done = [];
  for (const [script, text] of received) {
    const path = fm.joinPath(dir, `${script}.js`);
    const previous = fm.fileExists(path) ? fm.readString(path) : null;
    fm.writeString(path, script === "maison-lib" ? configureLib(text, baseUrl, previous) : text);
    done.push(previous === null ? `${script} (nouveau)` : `${script} (mis à jour)`);
  }
  return done;
}

module.exports = { install, configureLib, checkScript, FILES };

// Scriptable définit `config` ; hors Scriptable (tests Node) on n'exécute rien.
if (typeof config !== "undefined") {
  (async () => {
    const alert = new Alert();
    try {
      // Le dossier de ce script est le dossier Scriptable (iCloud ou local selon le réglage de l'app).
      const dir = module.filename.slice(0, module.filename.lastIndexOf("/"));
      const local = FileManager.local();
      const fm = dir === local.documentsDirectory() ? local : FileManager.iCloud();
      const done = await install({
        fm, dir,
        fetchText: async (url) => {
          const req = new Request(url);
          req.timeoutInterval = 15;
          const text = await req.loadString();
          if (req.response && req.response.statusCode !== 200) throw new Error(`HTTP ${req.response.statusCode} pour ${url}`);
          return text;
        },
      });
      alert.title = "Widgets installés";
      alert.message = `${done.join("\n")}\n\nAjoutez un widget Scriptable à l'écran d'accueil (ou à l'écran verrouillé) et choisissez le script Chauffage ou Meteo. Le champ Parameter change la vue : ecs, conso, jours, heures, pluie, air, tel.`;
    } catch (e) {
      alert.title = "Installation impossible";
      alert.message = String((e && e.message) || e);
    }
    alert.addAction("OK");
    await alert.present();
    Script.complete();
  })();
}
