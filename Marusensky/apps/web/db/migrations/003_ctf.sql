-- 003: marca de entrega de la flag del reto (CTF). Garantiza que la recompensa por
-- fidelidad se entregue como mucho una vez, incluso con varias instancias de `web`
-- comprobando la condición a la vez (INSERT ... ON CONFLICT DO NOTHING).

CREATE TABLE web.ctf_flag_deliveries (
  id           text PRIMARY KEY,
  delivered_at timestamptz NOT NULL DEFAULT now()
);
