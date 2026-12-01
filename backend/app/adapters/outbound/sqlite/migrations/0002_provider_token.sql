-- Jetons de renouvellement tournants (Netatmo : chaque renouvellement invalide le précédent).
CREATE TABLE provider_token (
  provider   TEXT PRIMARY KEY,
  token      TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
