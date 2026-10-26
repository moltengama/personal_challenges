-- 001: usuarios, desafíos OTP y restablecimiento de contraseña.
-- No se usa citext (requiere extensión): la unicidad del usuario es por lower(username).

CREATE TABLE web.users (
  id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  username      text        NOT NULL,
  email         text        NOT NULL,
  password_hash text        NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT users_username_format CHECK (username ~ '^[A-Za-z0-9_]{3,24}$'),
  CONSTRAINT users_email_lower CHECK (email = lower(email) AND char_length(email) <= 120),
  CONSTRAINT users_email_key UNIQUE (email)
);

CREATE UNIQUE INDEX users_username_lower_key ON web.users (lower(username));

CREATE TABLE web.otp_challenges (
  id           uuid        PRIMARY KEY,
  user_id      uuid        NOT NULL REFERENCES web.users (id) ON DELETE CASCADE,
  purpose      text        NOT NULL,
  code_hash    text        NOT NULL,
  attempts     integer     NOT NULL DEFAULT 0,
  max_attempts integer     NOT NULL DEFAULT 5,
  created_at   timestamptz NOT NULL DEFAULT now(),
  expires_at   timestamptz NOT NULL,
  consumed_at  timestamptz,
  CONSTRAINT otp_purpose_format CHECK (purpose ~ '^[a-z_]{1,32}$'),
  CONSTRAINT otp_attempts_range CHECK (attempts >= 0 AND max_attempts > 0 AND attempts <= max_attempts)
);

-- Desafíos vivos de un usuario (se invalidan al emitir uno nuevo).
CREATE INDEX otp_challenges_user_active_idx
  ON web.otp_challenges (user_id, purpose)
  WHERE consumed_at IS NULL;
CREATE INDEX otp_challenges_expires_idx ON web.otp_challenges (expires_at);

CREATE TABLE web.password_resets (
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid        NOT NULL REFERENCES web.users (id) ON DELETE CASCADE,
  token_hash  text        NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  expires_at  timestamptz NOT NULL,
  consumed_at timestamptz,
  CONSTRAINT password_resets_token_hash_key UNIQUE (token_hash)
);

CREATE INDEX password_resets_user_active_idx
  ON web.password_resets (user_id)
  WHERE consumed_at IS NULL;
CREATE INDEX password_resets_expires_idx ON web.password_resets (expires_at);
