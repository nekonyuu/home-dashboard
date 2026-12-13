-- Mémoire des notifications : alertes déjà annoncées (clé = alerte) et curseurs de fin de cycle des appareils.
CREATE TABLE alert_state (
  key   TEXT PRIMARY KEY,
  rule  TEXT NOT NULL,
  since INTEGER NOT NULL
);
