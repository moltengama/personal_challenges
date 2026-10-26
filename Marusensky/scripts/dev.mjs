#!/usr/bin/env node
// Arranca un servicio en modo desarrollo con el entorno derivado de `.env`.
//
//   node scripts/dev.mjs web        ->  npm run dev -w @marusensky/web
//   node scripts/dev.mjs mail       ->  npm run dev -w @marusensky/mail
//   node scripts/dev.mjs payments   ->  npm run dev -w @marusensky/payments
//   node scripts/dev.mjs mail --print   muestra los NOMBRES de las variables (sin valores)
//   node scripts/dev.mjs web --env-file ruta   usa otro fichero en lugar de .env
//
// Requisitos: .env (node scripts/gen-env.mjs) y PostgreSQL/Redis publicados en el bucle local:
//   docker compose -f docker-compose.yml -f infra/compose.dev.yml up -d postgres redis
//
// Cada servicio recibe solo lo que necesita, igual que en docker-compose.yml. Además de su rol de
// ejecución recibe MIGRATOR_DATABASE_URL (rol propietario) para migrar al arrancar; en Docker eso lo
// hace una tarea aparte y el servicio arranca con MIGRATIONS_MODE=off.
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SERVICES = ["web", "mail", "payments"];

/** Lector mínimo de .env (KEY=VALUE, comentarios con #, comillas opcionales). */
function readEnvFile(file) {
  const values = {};
  for (const raw of readFileSync(file, "utf8").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq < 1) continue;
    let value = line.slice(eq + 1).trim();
    if (/^(".*"|'.*')$/.test(value)) value = value.slice(1, -1);
    values[line.slice(0, eq).trim()] = value;
  }
  return values;
}

function need(env, key) {
  const value = env[key];
  if (!value) throw new Error(`Falta ${key} en .env (genera uno con: node scripts/gen-env.mjs)`);
  return value;
}

/** Entorno de cada servicio (las URLs apuntan a los puertos publicados por compose.dev.yml). */
function serviceEnv(service, env) {
  const db = env.POSTGRES_DB || "marusensky";
  const pgPort = env.POSTGRES_PUBLISH_PORT || "55432";
  const pgUrl = (role, passwordKey) =>
    `postgresql://${role}:${need(env, passwordKey)}@127.0.0.1:${pgPort}/${db}`;
  // El rol de ejecución no tiene permisos DDL: las migraciones del arranque usan el rol propietario del
  // esquema (migrador), igual que la tarea migrate-* de Docker. Se cierra al terminar de migrar.
  const migrator = (service) => ({
    MIGRATOR_DATABASE_URL: pgUrl(`${service}_migrator`, `${service.toUpperCase()}_MIGRATOR_PASSWORD`),
  });

  switch (service) {
    case "web":
      return {
        DATABASE_URL: pgUrl("web", "WEB_DB_PASSWORD"),
        ...migrator("web"),
        REDIS_URL: need(env, "REDIS_URL"),
        SESSION_SECRET: need(env, "SESSION_SECRET"),
        APP_ORIGIN: "http://localhost:3000",
        MAIL_URL: env.MAIL_URL || "http://127.0.0.1:4001",
        MAIL_PUBLIC_URL: "http://localhost:4001",
        MAIL_SERVICE_TOKEN: need(env, "MAIL_SERVICE_TOKEN"),
        PAYMENTS_URL: env.PAYMENTS_URL || "http://127.0.0.1:4002",
        PAYMENTS_SERVICE_TOKEN: need(env, "PAYMENTS_SERVICE_TOKEN"),
        MAIL_DOMAIN: env.MAIL_DOMAIN || "mail.localhost",
        TRUST_PROXY_HOPS: "0",
      };
    case "mail":
      return {
        PORT: "4001",
        DATABASE_URL: pgUrl("mail", "MAIL_DB_PASSWORD"),
        ...migrator("mail"),
        SERVICE_TOKEN: need(env, "MAIL_SERVICE_TOKEN"),
        MAIL_DOMAIN: env.MAIL_DOMAIN || "mail.localhost",
        COOKIE_SECURE: "false",
      };
    case "payments":
      return {
        PORT: "4002",
        DATABASE_URL: pgUrl("payments", "PAYMENTS_DB_PASSWORD"),
        ...migrator("payments"),
        SERVICE_TOKEN: need(env, "PAYMENTS_SERVICE_TOKEN"),
        CARD_VAULT_KEY: need(env, "CARD_VAULT_KEY"),
      };
    default:
      throw new Error(`Servicio desconocido: ${service}`);
  }
}

function main() {
  const [service, ...flags] = process.argv.slice(2);
  if (!service || !SERVICES.includes(service)) {
    console.error(`Uso: node scripts/dev.mjs <${SERVICES.join("|")}> [--print]`);
    process.exit(2);
  }

  const fileFlag = flags.indexOf("--env-file");
  const envFile = fileFlag >= 0 && flags[fileFlag + 1] ? path.resolve(flags[fileFlag + 1]) : path.join(root, ".env");
  if (!existsSync(envFile)) {
    console.error(`No existe ${envFile}. Genera uno con: node scripts/gen-env.mjs`);
    process.exit(1);
  }

  const vars = serviceEnv(service, readEnvFile(envFile));

  if (flags.includes("--print")) {
    console.log(`Variables para ${service}: ${Object.keys(vars).join(", ")}`);
    return;
  }

  // Una sola cadena con shell: así `npm` (npm.cmd en Windows) se resuelve en cualquier plataforma.
  const child = spawn(`npm run dev -w @marusensky/${service}`, {
    cwd: root,
    env: { ...process.env, ...vars },
    stdio: "inherit",
    shell: true,
  });
  child.on("exit", (code, signal) => process.exit(code ?? (signal ? 1 : 0)));
  for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => child.kill(signal));
}

try {
  main();
} catch (error) {
  console.error(`Error: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}
