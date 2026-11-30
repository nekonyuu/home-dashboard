import { Link } from "react-router-dom";

import { useEquipment, useHealth } from "../api/hooks";
import { IconGauge } from "../components/icons";
import { useSystemState } from "../components/StatusBanner";
import { Card, PageHeader, Status } from "../components/ui";
import { formatAge, formatBytes, formatDateTime, formatDuration, GAP_CAUSES } from "../lib/format";
import { isHomeKind } from "../lib/home";

const KIND_ORDER = ["heat_pump", "generator", "dhw", "circuit", "room"];

function EquipmentCard() {
  const { data, isPending } = useEquipment();
  if (isPending) return <div className="card skeleton" style={{ minHeight: 240 }} />;
  return (
    <Card title="Équipements" subtitle="Disponibilité vue par le cloud Atlantic">
      <ul className="list">
        {[...(data ?? [])]
          .filter((e) => !isHomeKind(e.kind))
          .sort((a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind))
          .map((e) => (
            <li key={e.id}>
              <span>
                <span className="primary">{e.label}</span>
                <br />
                <span className="secondary">{e.last_seen ? `vu ${formatAge(Date.now() / 1000 - e.last_seen)}` : "jamais vu"}</span>
              </span>
              {e.available === false ? (
                <Status tone="critical">Injoignable</Status>
              ) : e.available ? (
                <Status tone="good">En ligne</Status>
              ) : (
                <Status tone="neutral">Inconnu</Status>
              )}
            </li>
          ))}
      </ul>
    </Card>
  );
}

function CollectCard() {
  const { data } = useHealth();
  if (!data) return <div className="card skeleton" style={{ minHeight: 240 }} />;
  const gaps = data.recent_gaps;
  const errors = Object.entries(data.errors.counts);
  return (
    <Card title="Collecte" subtitle="7 derniers jours">
      <ul className="list">
        <li>
          <span className="secondary">Dernière collecte réussie</span>
          <span className="kv">{data.poller.last_success ? formatAge(Date.now() / 1000 - data.poller.last_success) : "—"}</span>
        </li>
        {data.poller.next_poll_in_seconds !== null && (
          <li>
            <span className="secondary">Prochaine collecte</span>
            <span className="kv">dans {formatDuration(data.poller.next_poll_in_seconds)}</span>
          </li>
        )}
        <li>
          <span className="secondary">Interruptions</span>
          <span className="kv">
            {gaps.length === 0 ? "Aucune" : `${gaps.length} · ${formatDuration(gaps.reduce((a, g) => a + g.duration_seconds, 0))}`}
          </span>
        </li>
        {gaps.slice(-3).map((g) => (
          <li key={g.start}>
            <span className="secondary">
              {GAP_CAUSES[g.cause] ?? g.cause} · {formatDateTime(g.start)}
              {g.ongoing ? " (en cours)" : ""}
            </span>
            <span className="kv">{formatDuration(g.duration_seconds)}</span>
          </li>
        ))}
        <li>
          <span className="secondary">Erreurs récentes</span>
          <span className="kv">{errors.reduce((a, [, n]) => a + n, 0)}</span>
        </li>
        {errors.map(([kind, n]) => (
          <li key={kind}>
            <span className="secondary">
              {kind}
              {data.errors.last[kind]?.message ? ` : ${data.errors.last[kind].message}` : ""}
            </span>
            <span className="kv">{n}</span>
          </li>
        ))}
        <li>
          <span className="secondary">Base de données</span>
          <span className="kv">{formatBytes(data.db_size_bytes)}</span>
        </li>
      </ul>
    </Card>
  );
}

/** État de la collecte et de l'installation : utile en cas de panne, retiré de l'accueil. */
export function System() {
  const { problem } = useSystemState();
  return (
    <>
      <PageHeader
        title="Système"
        subtitle="Collecte des données et équipements de l'installation"
        actions={problem ? <Status tone={problem.tone}>{problem.title.replace(/[.:]$/, "")}</Status> : <Status tone="good">Tout fonctionne</Status>}
      />
      <div className="stack">
        <div className="grid-2">
          <EquipmentCard />
          <CollectCard />
        </div>
        <p className="note" style={{ display: "flex", gap: 6, alignItems: "center" }}>
          <IconGauge size={14} /> Les valeurs de la pompe à chaleur sont celles transmises par le cloud Atlantic ; elles ne
          changent que lorsque l'installation signale une évolution.
        </p>
        <p className="note">
          <Link to="/design">Design system de l'interface</Link> : jetons, composants et exemples.
        </p>
      </div>
    </>
  );
}
