-- Association prise connectée -> appareil de la maison (réglage de l'utilisateur) : une prise par appareil.
CREATE TABLE plug_assignment (
  plug_id      TEXT PRIMARY KEY,
  appliance_id TEXT NOT NULL UNIQUE,
  updated_at   INTEGER NOT NULL
);
