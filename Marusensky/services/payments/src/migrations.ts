import { HOUSE_ACCOUNT_ID } from "./limits.js";

export interface Migration {
  id: string;
  sql: string;
}

/**
 * Migraciones del esquema `payments`. Todo va calificado con el esquema para no depender del search_path.
 * Las restricciones (CHECK, UNIQUE, triggers) son la última barrera: aunque el código fallara, la base de
 * datos no admite saldos negativos, asientos descuadrados, saldos que no salgan del libro mayor ni dos
 * pagos de la misma apuesta. Estas migraciones las ejecuta el rol PROPIETARIO del esquema; el rol de
 * ejecución del servicio solo recibe los privilegios DML que enumera la migración 004.
 */
export const MIGRATIONS: readonly Migration[] = [
  {
    id: "001_accounts_ledger",
    sql: `
CREATE TABLE payments.accounts (
  id         uuid PRIMARY KEY,
  kind       text NOT NULL,
  user_id    uuid UNIQUE,
  balance    bigint NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT accounts_kind_valid CHECK (kind IN ('user', 'house')),
  CONSTRAINT accounts_owner_matches_kind CHECK ((kind = 'user') = (user_id IS NOT NULL)),
  CONSTRAINT accounts_balance_non_negative CHECK (kind = 'house' OR balance >= 0)
);
CREATE UNIQUE INDEX accounts_single_house ON payments.accounts (kind) WHERE kind = 'house';

INSERT INTO payments.accounts (id, kind, balance)
VALUES ('${HOUSE_ACCOUNT_ID}', 'house', 0)
ON CONFLICT DO NOTHING;

CREATE TABLE payments.ledger_entries (
  id         bigserial PRIMARY KEY,
  tx_id      uuid NOT NULL,
  account_id uuid NOT NULL REFERENCES payments.accounts (id),
  delta      bigint NOT NULL,
  reason     text NOT NULL,
  ref        text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ledger_delta_nonzero CHECK (delta <> 0)
);
CREATE INDEX ledger_entries_account_idx ON payments.ledger_entries (account_id, id DESC);
CREATE INDEX ledger_entries_tx_idx ON payments.ledger_entries (tx_id);

-- Doble entrada: los apuntes de cada tx_id deben sumar cero al confirmar la transacción.
CREATE FUNCTION payments.check_ledger_balanced() RETURNS trigger LANGUAGE plpgsql AS $fn$
DECLARE
  total bigint;
BEGIN
  SELECT COALESCE(SUM(delta), 0) INTO total FROM payments.ledger_entries WHERE tx_id = NEW.tx_id;
  IF total <> 0 THEN
    RAISE EXCEPTION 'ledger_unbalanced' USING ERRCODE = '23000';
  END IF;
  RETURN NULL;
END
$fn$;
CREATE CONSTRAINT TRIGGER ledger_entries_balanced
  AFTER INSERT ON payments.ledger_entries
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION payments.check_ledger_balanced();

-- El libro mayor y la auditoría son de solo añadir.
CREATE FUNCTION payments.forbid_mutation() RETURNS trigger LANGUAGE plpgsql AS $fn$
BEGIN
  RAISE EXCEPTION 'tabla de solo anadir' USING ERRCODE = '42501';
END
$fn$;
CREATE TRIGGER ledger_entries_append_only
  BEFORE UPDATE OR DELETE ON payments.ledger_entries
  FOR EACH ROW EXECUTE FUNCTION payments.forbid_mutation();

CREATE TABLE payments.idempotency_keys (
  user_id      uuid NOT NULL,
  key          text NOT NULL,
  endpoint     text NOT NULL,
  request_hash text NOT NULL,
  response     jsonb NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT idempotency_keys_pkey PRIMARY KEY (user_id, key)
);

CREATE TABLE payments.audit_log (
  id         bigserial PRIMARY KEY,
  event      text NOT NULL,
  user_id    uuid,
  data       jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_log_user_idx ON payments.audit_log (user_id, id DESC);
CREATE TRIGGER audit_log_append_only
  BEFORE UPDATE OR DELETE ON payments.audit_log
  FOR EACH ROW EXECUTE FUNCTION payments.forbid_mutation();
`,
  },
  {
    id: "002_cards",
    sql: `
-- El PAN nunca se guarda: solo token, marca, últimos 4, caducidad y huella HMAC.
CREATE TABLE payments.cards (
  id          uuid PRIMARY KEY,
  user_id     uuid NOT NULL,
  holder      text NOT NULL,
  brand       text NOT NULL,
  last4       text NOT NULL,
  exp_month   integer NOT NULL,
  exp_year    integer NOT NULL,
  token       text NOT NULL UNIQUE,
  fingerprint text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT cards_brand_valid CHECK (brand IN ('visa', 'mastercard', 'amex', 'jcb', 'other')),
  CONSTRAINT cards_last4_format CHECK (last4 ~ '^[0-9]{4}$'),
  CONSTRAINT cards_exp_month_range CHECK (exp_month BETWEEN 1 AND 12),
  CONSTRAINT cards_user_fingerprint_unique UNIQUE (user_id, fingerprint)
);
CREATE INDEX cards_user_idx ON payments.cards (user_id, created_at);
`,
  },
  {
    id: "003_bets_settlements",
    sql: `
CREATE TABLE payments.bets (
  id         uuid PRIMARY KEY,
  user_id    uuid NOT NULL,
  race_id    uuid NOT NULL,
  horse_id   uuid NOT NULL,
  amount     bigint NOT NULL,
  odds_x100  integer NOT NULL,
  status     text NOT NULL DEFAULT 'open',
  payout     bigint NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  settled_at timestamptz,
  CONSTRAINT bets_amount_positive CHECK (amount > 0),
  CONSTRAINT bets_odds_range CHECK (odds_x100 BETWEEN 101 AND 10000),
  CONSTRAINT bets_status_valid CHECK (status IN ('open', 'won', 'lost')),
  CONSTRAINT bets_payout_consistent CHECK (payout >= 0 AND (status = 'won' OR payout = 0)),
  CONSTRAINT bets_settled_at_consistent CHECK ((status = 'open') = (settled_at IS NULL))
);
CREATE INDEX bets_user_created_idx ON payments.bets (user_id, created_at);
CREATE INDEX bets_race_status_idx ON payments.bets (race_id, status);

-- Resultado de cada liquidación: hace la operación idempotente y cierra la carrera a nuevas apuestas.
CREATE TABLE payments.race_settlements (
  race_id         uuid PRIMARY KEY,
  winner_horse_id uuid NOT NULL,
  settled         integer NOT NULL,
  won             integer NOT NULL,
  lost            integer NOT NULL,
  total_paid      bigint NOT NULL,
  settled_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT race_settlements_counts CHECK (settled = won + lost AND total_paid >= 0)
);
`,
  },
  {
    id: "004_ledger_integrity",
    sql: `
-- El libro mayor es el único escritor de saldos: cada INSERT en ledger_entries actualiza las cuentas
-- afectadas en la misma sentencia. Sin UPDATE manual de balance no puede haber saldos sin apuntes.
-- SECURITY DEFINER: el rol de ejecución no necesita (ni tiene) permiso de UPDATE sobre el saldo.
CREATE FUNCTION payments.apply_ledger_to_balances() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $fn$
BEGIN
  -- Orden global de bloqueo (evita interbloqueos): cuentas de usuario por id y la casa al final.
  -- NO KEY UPDATE y no UPDATE: la comprobación de la clave foránea de ledger_entries toma KEY SHARE sobre
  -- las cuentas, que choca con FOR UPDATE y provocaría interbloqueos entre transacciones concurrentes.
  PERFORM 1 FROM payments.accounts a
   WHERE a.id IN (SELECT n.account_id FROM new_rows n)
   ORDER BY (a.kind = 'house'), a.id
   FOR NO KEY UPDATE;

  PERFORM set_config('payments.ledger_writer', 'on', true);
  UPDATE payments.accounts a
     SET balance = a.balance + s.total
    FROM (SELECT n.account_id, SUM(n.delta) AS total FROM new_rows n GROUP BY n.account_id) s
   WHERE a.id = s.account_id;
  PERFORM set_config('payments.ledger_writer', 'off', true);
  RETURN NULL;
END
$fn$;

CREATE TRIGGER ledger_entries_apply_balance
  AFTER INSERT ON payments.ledger_entries
  REFERENCING NEW TABLE AS new_rows
  FOR EACH STATEMENT EXECUTE FUNCTION payments.apply_ledger_to_balances();

-- Cualquier cambio de saldo que no venga del trigger anterior se rechaza (UPDATE manual, código defectuoso).
CREATE FUNCTION payments.guard_balance_update() RETURNS trigger LANGUAGE plpgsql AS $fn$
BEGIN
  IF NEW.balance IS DISTINCT FROM OLD.balance
     AND COALESCE(current_setting('payments.ledger_writer', true), '') <> 'on' THEN
    RAISE EXCEPTION 'el saldo solo lo modifica el libro mayor' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$fn$;
CREATE TRIGGER accounts_balance_guard
  BEFORE UPDATE ON payments.accounts
  FOR EACH ROW EXECUTE FUNCTION payments.guard_balance_update();

-- Una apuesta solo puede tener un apunte de cargo y un apunte de pago por cuenta.
CREATE UNIQUE INDEX ledger_one_entry_per_bet
  ON payments.ledger_entries (reason, ref, account_id)
  WHERE reason IN ('bet_stake', 'bet_payout');

-- TRUNCATE no dispara los triggers de fila: el libro mayor y la auditoría también lo prohíben.
CREATE TRIGGER ledger_entries_no_truncate
  BEFORE TRUNCATE ON payments.ledger_entries
  FOR EACH STATEMENT EXECUTE FUNCTION payments.forbid_mutation();
CREATE TRIGGER audit_log_no_truncate
  BEFORE TRUNCATE ON payments.audit_log
  FOR EACH STATEMENT EXECUTE FUNCTION payments.forbid_mutation();

-- Privilegios del rol de ejecución (lista cerrada). Se omite si ese rol no existe (pruebas con un único
-- usuario) o si es quien migra (desarrollo con un solo rol): revocarse a sí mismo dejaría el esquema inservible.
DO $do$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'payments') AND current_user <> 'payments' THEN
    REVOKE ALL ON ALL TABLES IN SCHEMA payments FROM payments;
    GRANT SELECT, INSERT ON
      payments.accounts, payments.ledger_entries, payments.idempotency_keys, payments.audit_log,
      payments.cards, payments.bets, payments.race_settlements
      TO payments;
    -- SELECT ... FOR UPDATE exige UPDATE sobre alguna columna; el saldo no es actualizable por el rol.
    GRANT UPDATE (created_at) ON payments.accounts TO payments;
    -- Lectura del registro de migraciones: permite comprobar que el esquema está al día sin poder alterarlo.
    GRANT SELECT ON payments.schema_migrations TO payments;
    GRANT UPDATE ON payments.bets TO payments;
    GRANT DELETE ON payments.cards TO payments;
    GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA payments TO payments;
  END IF;
END
$do$;
`,
  },
  {
    id: "005_bet_stake_fast_path",
    sql: `
-- Camino rápido de apuestas: el apunte puede llevar el saldo resultante ya calculado por el
-- llamador (lectura sin bloqueo), en vez de dejar que el trigger lo derive acumulando el delta.
ALTER TABLE payments.ledger_entries ADD COLUMN resulting_balance bigint;

CREATE OR REPLACE FUNCTION payments.apply_ledger_to_balances() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $fn$
BEGIN
  -- Orden global de bloqueo (evita interbloqueos): cuentas de usuario por id y la casa al final.
  -- NO KEY UPDATE y no UPDATE: la comprobación de la clave foránea de ledger_entries toma KEY SHARE sobre
  -- las cuentas, que choca con FOR UPDATE y provocaría interbloqueos entre transacciones concurrentes.
  PERFORM 1 FROM payments.accounts a
   WHERE a.id IN (SELECT n.account_id FROM new_rows n)
   ORDER BY (a.kind = 'house'), a.id
   FOR NO KEY UPDATE;

  PERFORM set_config('payments.ledger_writer', 'on', true);

  -- Apuntes con saldo resultante explícito: fijan el saldo tal cual, sin acumular el delta.
  UPDATE payments.accounts a SET balance = n.resulting_balance
    FROM new_rows n
   WHERE a.id = n.account_id AND n.resulting_balance IS NOT NULL;

  -- Resto de apuntes: comportamiento de siempre, acumulando el delta sobre el saldo.
  UPDATE payments.accounts a
     SET balance = a.balance + s.total
    FROM (SELECT n.account_id, SUM(n.delta) AS total FROM new_rows n WHERE n.resulting_balance IS NULL GROUP BY n.account_id) s
   WHERE a.id = s.account_id;

  PERFORM set_config('payments.ledger_writer', 'off', true);
  RETURN NULL;
END
$fn$;
`,
  },
];
