-- Dominio de carreras: caballos, carreras y participantes con su cuota.
-- La semilla (races.seed) es secreta: solo el servidor la lee, nunca se expone por API ni páginas.
-- El esquema `web` lo crea la infraestructura (infra/postgres/init.sh) o lib/migrate.ts si falta:
-- el rol de la aplicación no tiene CREATE sobre la base de datos.

CREATE TABLE IF NOT EXISTS web.horses (
  id       uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug     text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  name     text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  speed    integer NOT NULL CHECK (speed BETWEEN 0 AND 100),
  stamina  integer NOT NULL CHECK (stamina BETWEEN 0 AND 100),
  power    integer NOT NULL CHECK (power BETWEEN 0 AND 100),
  guts     integer NOT NULL CHECK (guts BETWEEN 0 AND 100),
  wisdom   integer NOT NULL CHECK (wisdom BETWEEN 0 AND 100),
  blurb    text NOT NULL DEFAULT '' CHECK (char_length(blurb) <= 500)
);

CREATE TABLE IF NOT EXISTS web.races (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug            text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  name            text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
  distance_m      integer NOT NULL CHECK (distance_m BETWEEN 400 AND 10000),
  surface         text NOT NULL CHECK (surface IN ('turf', 'dirt')),
  venue           text NOT NULL CHECK (char_length(venue) BETWEEN 1 AND 80),
  status          text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed', 'finished')),
  starts_at       timestamptz NOT NULL,
  seed            text NOT NULL CHECK (char_length(seed) >= 16),
  winner_horse_id uuid REFERENCES web.horses (id),
  -- Una carrera tiene ganador si y solo si está terminada.
  CONSTRAINT races_winner_when_finished CHECK ((status = 'finished') = (winner_horse_id IS NOT NULL))
);

CREATE TABLE IF NOT EXISTS web.race_entries (
  race_id   uuid NOT NULL REFERENCES web.races (id) ON DELETE CASCADE,
  horse_id  uuid NOT NULL REFERENCES web.horses (id),
  odds_x100 integer NOT NULL CHECK (odds_x100 BETWEEN 110 AND 5000),
  PRIMARY KEY (race_id, horse_id)
);

-- El ganador debe ser uno de los participantes de esa misma carrera.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'races_winner_is_entrant' AND conrelid = 'web.races'::regclass
  ) THEN
    ALTER TABLE web.races
      ADD CONSTRAINT races_winner_is_entrant
      FOREIGN KEY (id, winner_horse_id) REFERENCES web.race_entries (race_id, horse_id);
  END IF;
END
$$;

-- Listados por estado y por fecha de salida (avance del ciclo de vida y páginas).
CREATE INDEX IF NOT EXISTS races_status_starts_at_idx ON web.races (status, starts_at);
CREATE INDEX IF NOT EXISTS races_starts_at_idx ON web.races (starts_at DESC);
-- Historial por caballo.
CREATE INDEX IF NOT EXISTS race_entries_horse_idx ON web.race_entries (horse_id, race_id);
