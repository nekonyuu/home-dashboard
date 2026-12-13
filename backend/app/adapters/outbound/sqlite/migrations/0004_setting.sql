-- Réglages de l'utilisateur en clé / valeur texte (prix du kWh en heures creuses et pleines).
CREATE TABLE setting (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
