#!/usr/bin/env node
// Genera un `.env` con secretos aleatorios nuevos a partir de `.env.example`.
//
//   node scripts/gen-env.mjs            crea .env (falla si ya existe)
//   node scripts/gen-env.mjs --force --rotate-confirmed
//                                       sobrescribe un .env existente ROTANDO todos los secretos
//   node scripts/gen-env.mjs --out ruta escribe en otra ruta (útil para pruebas)
//
// `--force` por sí solo NO sobrescribe: rotar secretos no es inocuo (ver advertencia más abajo) y exige
// confirmarlo con `--rotate-confirmed`. No imprime nunca los secretos generados. Solo usa módulos de Node.
import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/** Variables que son secretos: tras generar, ninguna puede quedar vacía ni con un marcador. */
export const SECRET_KEYS = [
  "POSTGRES_PASSWORD",
  "WEB_DB_PASSWORD",
  "MAIL_DB_PASSWORD",
  "PAYMENTS_DB_PASSWORD",
  "WEB_MIGRATOR_PASSWORD",
  "MAIL_MIGRATOR_PASSWORD",
  "PAYMENTS_MIGRATOR_PASSWORD",
  "REDIS_PASSWORD",
  "SESSION_SECRET",
  "MAIL_SERVICE_TOKEN",
  "PAYMENTS_SERVICE_TOKEN",
  "CARD_VAULT_KEY",
];

/** Variables que incrustan un secreto en una URL de conexión. */
const SECRET_URL_KEYS = ["DATABASE_URL", "REDIS_URL"];

const PLACEHOLDER = /cambiar|changeme|change-me|placeholder|example|ejemplo|replace_?me/i;

export function parseArgs(argv) {
  const options = { force: false, rotateConfirmed: false, out: path.join(root, ".env"), help: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--force") options.force = true;
    else if (arg === "--rotate-confirmed") options.rotateConfirmed = true;
    else if (arg === "--help" || arg === "-h") options.help = true;
    else if (arg === "--out") {
      const value = argv[++i];
      if (!value) throw new Error("--out necesita una ruta");
      options.out = path.resolve(value);
    } else throw new Error(`Argumento desconocido: ${arg}`);
  }
  return options;
}

/** Cadena hexadecimal aleatoria (segura en URLs y sin caracteres especiales). */
const hex = (bytes) => randomBytes(bytes).toString("hex");

export function buildValues(template) {
  const httpsPort = template.get("HTTPS_PORT") || "8443";
  const publishPg = template.get("POSTGRES_PUBLISH_PORT") || "55432";
  const publishRedis = template.get("REDIS_PUBLISH_PORT") || "56379";
  const db = template.get("POSTGRES_DB") || "marusensky";

  const secrets = {
    POSTGRES_PASSWORD: hex(24),
    WEB_DB_PASSWORD: hex(24),
    MAIL_DB_PASSWORD: hex(24),
    PAYMENTS_DB_PASSWORD: hex(24),
    WEB_MIGRATOR_PASSWORD: hex(24),
    MAIL_MIGRATOR_PASSWORD: hex(24),
    PAYMENTS_MIGRATOR_PASSWORD: hex(24),
    REDIS_PASSWORD: hex(24),
    SESSION_SECRET: hex(32),
    MAIL_SERVICE_TOKEN: hex(32),
    PAYMENTS_SERVICE_TOKEN: hex(32),
    CARD_VAULT_KEY: hex(32), // 32 bytes = 64 caracteres hexadecimales (clave HMAC de las huellas de tarjeta)
  };

  return {
    ...secrets,
    APP_ORIGIN: `https://localhost:${httpsPort}`,
    MAIL_PUBLIC_URL: `https://mail.localhost:${httpsPort}`,
    DATABASE_URL: `postgresql://web:${secrets.WEB_DB_PASSWORD}@127.0.0.1:${publishPg}/${db}`,
    REDIS_URL: `redis://:${secrets.REDIS_PASSWORD}@127.0.0.1:${publishRedis}`,
  };
}

/**
 * Comprueba el `.env` resultante: ningún secreto vacío ni con marcador de posición, y ninguna URL con
 * credenciales vacías. Devuelve la lista de problemas (nombres de variable, nunca valores).
 */
export function findProblems(output) {
  const values = new Map();
  for (const line of output.split(/\r?\n/)) {
    const match = /^([A-Z][A-Z0-9_]*)=(.*)$/.exec(line);
    if (match) values.set(match[1], match[2]);
  }
  const problems = [];
  for (const key of SECRET_KEYS) {
    const value = values.get(key);
    // Contraseñas: al menos 16 caracteres; tokens y claves: al menos 32 (CARD_VAULT_KEY, exactamente 64 hex).
    const minLength = key.endsWith("_PASSWORD") ? 16 : 32;
    if (value === undefined) problems.push(`${key}: falta en .env.example`);
    else if (value.trim() === "") problems.push(`${key}: vacío`);
    else if (PLACEHOLDER.test(value)) problems.push(`${key}: marcador de posición`);
    else if (value.length < minLength) problems.push(`${key}: demasiado corto`);
    else if (key === "CARD_VAULT_KEY" && !/^[0-9a-f]{64}$/i.test(value)) problems.push(`${key}: no son 64 caracteres hexadecimales`);
    else if (new Set(value).size < 8) problems.push(`${key}: demasiado poco variado`);
  }
  for (const key of SECRET_URL_KEYS) {
    const value = values.get(key);
    // Debe llevar contraseña: esquema://[usuario]:contraseña@host
    if (!value || !/^[a-z]+:\/\/[^:@/]*:[^@/]+@/.test(value)) problems.push(`${key}: vacío o sin contraseña`);
    else if (PLACEHOLDER.test(value)) problems.push(`${key}: marcador de posición`);
  }
  return problems;
}

/** ¿Existe el volumen de datos de PostgreSQL? (mejor esfuerzo: sin Docker se asume que no se sabe). */
function postgresVolumeExists() {
  try {
    const result = spawnSync("docker", ["volume", "ls", "-q", "--filter", "name=marusensky_pgdata"], {
      encoding: "utf8",
      timeout: 5000,
    });
    return result.status === 0 && result.stdout.trim().length > 0;
  } catch {
    return false;
  }
}

export const ROTATION_WARNING = [
  "ADVERTENCIA: --force rota TODOS los secretos y eso no es inocuo:",
  "  - Las contraseñas de los roles de PostgreSQL solo se establecen al crear el volumen de datos",
  "    (infra/postgres/init.sh). Con un volumen existente, las nuevas *_DB_PASSWORD y *_MIGRATOR_PASSWORD",
  "    no coincidirán con los roles ya creados y los tres servicios dejarán de autenticarse. Recrea el",
  "    volumen (`docker compose down -v`, BORRA los datos) o cambia las contraseñas con ALTER ROLE.",
  "  - Una CARD_VAULT_KEY nueva cambia todas las huellas de tarjeta: se desactiva la detección de",
  "    tarjetas duplicadas de las ya registradas.",
  "  - Un SESSION_SECRET nuevo invalida los códigos de acceso pendientes; los tokens de servicio nuevos",
  "    exigen reiniciar web, mail y payments a la vez.",
];

function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    console.log("Uso: node scripts/gen-env.mjs [--force --rotate-confirmed] [--out <ruta>]");
    return;
  }

  const exists = existsSync(options.out);
  if (exists && !options.force) {
    console.error(`Ya existe ${options.out}. No se sobrescribe.`);
    console.error("Para rotar todos los secretos: --force --rotate-confirmed (lee antes la advertencia con --force).");
    process.exit(1);
  }
  if (exists && options.force && !options.rotateConfirmed) {
    console.error(ROTATION_WARNING.join("\n"));
    if (postgresVolumeExists()) {
      console.error("\nEl volumen marusensky_pgdata EXISTE: rotar ahora dejaría los servicios sin acceso a la base de datos.");
    }
    console.error(`\nNo se ha modificado ${options.out}. Si es lo que quieres, repite con: --force --rotate-confirmed`);
    process.exit(1);
  }

  const templateText = readFileSync(path.join(root, ".env.example"), "utf8");
  const lines = templateText.split(/\r?\n/);

  // Primera pasada: valores de la plantilla (para derivar puertos y nombres).
  const template = new Map();
  for (const line of lines) {
    const match = /^([A-Z][A-Z0-9_]*)=(.*)$/.exec(line);
    if (match) template.set(match[1], match[2]);
  }

  const values = buildValues(template);
  const output = lines
    .map((line) => {
      const match = /^([A-Z][A-Z0-9_]*)=(.*)$/.exec(line);
      if (match && Object.hasOwn(values, match[1])) return `${match[1]}=${values[match[1]]}`;
      return line;
    })
    .join("\n");

  // La configuración resultante debe ser utilizable: ni secretos vacíos ni marcadores sin sustituir.
  const problems = findProblems(output);
  if (problems.length > 0) {
    throw new Error(`El .env generado no es válido (${problems.join("; ")}); revisa .env.example y gen-env.mjs`);
  }

  try {
    // 'wx' falla de forma atómica si el fichero existe; 'w' lo sobrescribe (rotación confirmada).
    writeFileSync(options.out, output, { flag: exists ? "w" : "wx", mode: 0o600 });
    try {
      chmodSync(options.out, 0o600); // también al sobrescribir; sin efecto en Windows
    } catch {
      // Sistemas de ficheros sin permisos POSIX.
    }
  } catch (error) {
    if (error && error.code === "EEXIST") {
      console.error(`Ya existe ${options.out}. No se sobrescribe; usa --force --rotate-confirmed si es lo que quieres.`);
      process.exit(1);
    }
    throw error;
  }

  console.log(`Escrito ${options.out} con secretos aleatorios nuevos (no se muestran).`);
  if (exists) {
    console.warn(ROTATION_WARNING.join("\n"));
    if (postgresVolumeExists()) {
      console.warn("\nEl volumen marusensky_pgdata existe: recréalo (docker compose down -v) para que las nuevas contraseñas surtan efecto.");
    }
  }
  console.log("Siguiente paso: docker compose up --build");
}

// Solo se ejecuta como script (importarlo desde una prueba no escribe nada).
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (error) {
    console.error(`Error: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
}
