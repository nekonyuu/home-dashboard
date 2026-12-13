import { useEffect, useState } from "react";

import { useNotificationSettings, useSetNotificationSettings, useTestNotification } from "../api/hooks";
import { ApiError } from "../api/client";
import {
  NOTIFICATION_RULES,
  formProblem,
  isValidUrl,
  phoneServerUrl,
  sameForm,
  suggestTopic,
  toForm,
  type NotificationForm,
} from "../lib/notifications";
import { Alert, Card, ErrorState } from "./ui";

/**
 * Notifications sur le téléphone, par un serveur ntfy auto-hébergé. Tout se règle ici (pas de variable d'environnement) :
 * activation, adresse du serveur vue du conteneur, sujet, et les règles qui comptent. Le sujet tient lieu de mot de passe :
 * on en propose un aléatoire. L'essai part vers le sujet **enregistré**, d'où le bouton grisé tant qu'il reste des
 * modifications non enregistrées.
 */
export function NotificationSettings() {
  const settings = useNotificationSettings();
  const save = useSetNotificationSettings();
  const test = useTestNotification();
  const [form, setForm] = useState<NotificationForm | null>(null);
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    if (settings.data) setForm(toForm(settings.data));
  }, [settings.data]);

  if (settings.error) return <Card title="Notifications"><ErrorState error={settings.error} /></Card>;
  if (!settings.data || !form) return <div className="card skeleton" style={{ minHeight: 220 }} />;

  const stored = toForm(settings.data);
  const dirty = !sameForm(form, stored);
  const problem = formProblem(form);
  const edit = (patch: Partial<NotificationForm>) => {
    setForm({ ...form, ...patch });
    setSaved(false);
    test.reset();
  };
  const active = NOTIFICATION_RULES.filter((r) => stored.rules[r.key]).length;
  const topic = form.topic.trim();
  const saveError = save.error instanceof ApiError ? save.error.message : save.isError ? "Enregistrement impossible." : null;

  return (
    <Card
      title="Notifications"
      subtitle={
        settings.data.enabled
          ? `Activées · ${active} règle${active > 1 ? "s" : ""} sur ${NOTIFICATION_RULES.length}`
          : "Désactivées"
      }
    >
      <form
        className="price-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (problem) return;
          save.mutate({ ...form, url: form.url.trim(), topic: topic }, { onSuccess: () => setSaved(true) });
        }}
      >
        <p className="plug-hint">
          Les alertes arrivent sur le téléphone par ntfy, hébergé sur le NAS avec le tableau de bord. Vous êtes prévenu quand
          un problème apparaît, puis quand il est réglé, jamais en boucle.
        </p>

        <label className="notify-toggle">
          <input type="checkbox" checked={form.enabled} onChange={(e) => edit({ enabled: e.target.checked })} />
          <span>
            <strong>Activer les notifications</strong>
          </span>
        </label>

        <div className="price-fields">
          <label className="price-field" htmlFor="ntfy-url">
            Serveur ntfy
            <span className="price-input">
              <input
                id="ntfy-url"
                value={form.url}
                autoComplete="off"
                spellCheck={false}
                aria-invalid={!isValidUrl(form.url)}
                onChange={(e) => edit({ url: e.target.value })}
              />
            </span>
            <span className="meta">Adresse vue depuis le conteneur du dashboard : http://ntfy:80 avec le docker-compose fourni.</span>
          </label>
          <label className="price-field" htmlFor="ntfy-topic">
            Sujet
            <span className="price-input">
              <input
                id="ntfy-topic"
                value={form.topic}
                autoComplete="off"
                spellCheck={false}
                placeholder="maison-…"
                onChange={(e) => edit({ topic: e.target.value })}
              />
              <button type="button" className="btn" onClick={() => edit({ topic: suggestTopic() })}>
                Générer
              </button>
            </span>
            <span className="meta">Choisissez-le difficile à deviner : c'est lui qui protège vos notifications.</span>
          </label>
        </div>

        <fieldset className="notify-rules">
          <legend>Que surveiller ?</legend>
          {NOTIFICATION_RULES.map((rule) => (
            <label key={rule.key} className="notify-rule">
              <input
                type="checkbox"
                checked={form.rules[rule.key]}
                onChange={(e) => edit({ rules: { ...form.rules, [rule.key]: e.target.checked } })}
              />
              <span>
                <strong>{rule.label}</strong>
                <span className="meta">{rule.hint}</span>
              </span>
            </label>
          ))}
        </fieldset>

        {topic !== "" && !problem && (
          <p className="plug-hint">
            Sur le téléphone, dans l'application ntfy : ajoutez un abonnement au sujet <code>{topic}</code> avec le serveur{" "}
            <code>{phoneServerUrl(window.location)}</code> (adresse du NAS joignable depuis le téléphone, par Tailscale par
            exemple).
          </p>
        )}
        {problem && <p className="meta" role="status">{problem}</p>}

        <div className="price-actions">
          <button type="submit" className="btn" disabled={!!problem || !dirty || save.isPending}>
            Enregistrer
          </button>
          <button
            type="button"
            className="btn"
            disabled={dirty || stored.topic === "" || test.isPending}
            title={dirty ? "Enregistrez d'abord vos modifications" : undefined}
            onClick={() => test.mutate()}
          >
            Envoyer une notification d'essai
          </button>
          {saved && <span className="meta" role="status">Enregistré</span>}
          {test.data?.ok && <span className="meta" role="status">Envoyée : elle doit arriver sur le téléphone.</span>}
        </div>
        {saveError && <Alert tone="critical" title="Réglages refusés.">{saveError}</Alert>}
        {test.data && !test.data.ok && <Alert tone="warning" title="Notification non envoyée.">{test.data.error}</Alert>}
        {test.isError && <ErrorState error={test.error} />}
      </form>
    </Card>
  );
}
