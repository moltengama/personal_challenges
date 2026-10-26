#!/bin/sh
# Inicialización de PostgreSQL de Marusensky.
#
# Se ejecuta UNA sola vez, al crear el volumen de datos (docker-entrypoint-initdb.d).
# Es POSIX sh (la imagen alpine no trae bash) y no imprime ningún secreto.
#
# Modelo de aislamiento (propietario separado del rol de ejecución):
#   - una base de datos (POSTGRES_DB) con tres esquemas: web, mail y payments;
#   - por servicio, DOS roles LOGIN:
#       <svc>_migrator  propietario del esquema y de sus tablas. Solo lo usa la tarea de migración de un
#                       solo uso (MIGRATIONS_MODE=only); ningún servicio en ejecución recibe su contraseña.
#       <svc>           rol de ejecución. Solo tiene USAGE sobre su esquema y privilegios DML sobre las
#                       tablas que crea su migrador (ALTER DEFAULT PRIVILEGES). No puede ejecutar DDL:
#                       no puede borrar ni desactivar triggers y restricciones, ni vaciar tablas.
#       En `payments` la migración 004 reduce además los privilegios a una lista cerrada por tabla
#       (sin UPDATE/DELETE sobre ledger_entries ni audit_log, sin UPDATE del saldo);
#   - ningún rol tiene privilegios sobre los esquemas de los demás ni sobre `public`;
#   - ninguno es superusuario ni puede crear bases, roles o conexiones de replicación.
#
# Las contraseñas llegan por variables de entorno y se leen con \getenv de psql,
# de modo que nunca aparecen en la línea de órdenes de ningún proceso.
set -eu

: "${POSTGRES_USER:?POSTGRES_USER no definido}"
: "${POSTGRES_DB:?POSTGRES_DB no definido}"
: "${WEB_DB_PASSWORD:?WEB_DB_PASSWORD no definido}"
: "${MAIL_DB_PASSWORD:?MAIL_DB_PASSWORD no definido}"
: "${PAYMENTS_DB_PASSWORD:?PAYMENTS_DB_PASSWORD no definido}"
: "${WEB_MIGRATOR_PASSWORD:?WEB_MIGRATOR_PASSWORD no definido}"
: "${MAIL_MIGRATOR_PASSWORD:?MAIL_MIGRATOR_PASSWORD no definido}"
: "${PAYMENTS_MIGRATOR_PASSWORD:?PAYMENTS_MIGRATOR_PASSWORD no definido}"

psql -v ON_ERROR_STOP=1 --no-psqlrc --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<'EOSQL'
\getenv dbname POSTGRES_DB
\getenv web_pw WEB_DB_PASSWORD
\getenv mail_pw MAIL_DB_PASSWORD
\getenv payments_pw PAYMENTS_DB_PASSWORD
\getenv web_mig_pw WEB_MIGRATOR_PASSWORD
\getenv mail_mig_pw MAIL_MIGRATOR_PASSWORD
\getenv payments_mig_pw PAYMENTS_MIGRATOR_PASSWORD

-- Roles de ejecución: solo LOGIN, sin ningún atributo privilegiado.
CREATE ROLE web      LOGIN PASSWORD :'web_pw'      NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 40;
CREATE ROLE mail     LOGIN PASSWORD :'mail_pw'     NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 20;
CREATE ROLE payments LOGIN PASSWORD :'payments_pw' NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 20;

-- Roles propietarios de los esquemas (migradores): pocas conexiones, solo para la tarea de migración.
CREATE ROLE web_migrator      LOGIN PASSWORD :'web_mig_pw'      NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 4;
CREATE ROLE mail_migrator     LOGIN PASSWORD :'mail_mig_pw'     NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 4;
CREATE ROLE payments_migrator LOGIN PASSWORD :'payments_mig_pw' NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 4;

-- Solo estos roles pueden conectarse a la base de datos.
REVOKE ALL ON DATABASE :"dbname" FROM PUBLIC;
GRANT CONNECT ON DATABASE :"dbname" TO web, mail, payments, web_migrator, mail_migrator, payments_migrator;

-- El esquema public queda cerrado: ni uso ni creación para nadie salvo el superusuario.
REVOKE ALL ON SCHEMA public FROM PUBLIC;

-- Un esquema por servicio, propiedad de su MIGRADOR (el rol de ejecución no es propietario de nada).
CREATE SCHEMA web      AUTHORIZATION web_migrator;
CREATE SCHEMA mail     AUTHORIZATION mail_migrator;
CREATE SCHEMA payments AUTHORIZATION payments_migrator;
REVOKE ALL ON SCHEMA web, mail, payments FROM PUBLIC;

-- El rol de ejecución solo puede usar su esquema (sin CREATE).
GRANT USAGE ON SCHEMA web      TO web;
GRANT USAGE ON SCHEMA mail     TO mail;
GRANT USAGE ON SCHEMA payments TO payments;

-- Privilegios por defecto sobre lo que cree cada migrador. `web` y `mail` necesitan DML completo;
-- `payments` parte de SELECT/INSERT y la migración 004 concede lo estrictamente necesario tabla a tabla.
ALTER DEFAULT PRIVILEGES FOR ROLE web_migrator      IN SCHEMA web      GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO web;
ALTER DEFAULT PRIVILEGES FOR ROLE web_migrator      IN SCHEMA web      GRANT USAGE, SELECT ON SEQUENCES TO web;
ALTER DEFAULT PRIVILEGES FOR ROLE mail_migrator     IN SCHEMA mail     GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO mail;
ALTER DEFAULT PRIVILEGES FOR ROLE mail_migrator     IN SCHEMA mail     GRANT USAGE, SELECT ON SEQUENCES TO mail;
ALTER DEFAULT PRIVILEGES FOR ROLE payments_migrator IN SCHEMA payments GRANT SELECT, INSERT ON TABLES TO payments;
ALTER DEFAULT PRIVILEGES FOR ROLE payments_migrator IN SCHEMA payments GRANT USAGE, SELECT ON SEQUENCES TO payments;

-- Cada rol resuelve nombres sin calificar solo en su propio esquema.
ALTER ROLE web                SET search_path = web;
ALTER ROLE mail               SET search_path = mail;
ALTER ROLE payments           SET search_path = payments;
ALTER ROLE web_migrator       SET search_path = web;
ALTER ROLE mail_migrator      SET search_path = mail;
ALTER ROLE payments_migrator  SET search_path = payments;

-- Límites de seguridad por rol: consultas y transacciones colgadas no retienen bloqueos indefinidamente.
ALTER ROLE web      SET statement_timeout = '30s';
ALTER ROLE mail     SET statement_timeout = '30s';
ALTER ROLE payments SET statement_timeout = '30s';
ALTER ROLE web      SET idle_in_transaction_session_timeout = '30s';
ALTER ROLE mail     SET idle_in_transaction_session_timeout = '30s';
ALTER ROLE payments SET idle_in_transaction_session_timeout = '30s';
-- Las migraciones pueden tardar más que el tráfico normal.
ALTER ROLE web_migrator      SET statement_timeout = '300s';
ALTER ROLE mail_migrator     SET statement_timeout = '300s';
ALTER ROLE payments_migrator SET statement_timeout = '300s';

-- gen_random_uuid() es nativa desde PostgreSQL 13: no se instalan extensiones.
EOSQL

echo "init.sh: base '$POSTGRES_DB' lista (esquemas web, mail, payments; roles de ejecución y migradores)."
