# Contratos entre componentes (plataforma base)

Documento de referencia para el trabajo en paralelo. Alcance: **plataforma base segura**. No se introducen fallos intencionales; la capa de reto se especifica aparte.

## Reglas generales
- Importes en carrats: enteros. Cuotas (`oddsX100`): entero, 250 = x2.50.
- Identificadores: UUID v4. Fechas: ISO 8601 UTC.
- Errores JSON: `{ "error": "<codigo_snake_case>" }`; sin trazas ni detalles internos.
- Validar toda entrada con Zod (esquemas en `@marusensky/shared` cuando sean compartidos).
- Código en TypeScript estricto, ESM. Comentarios en español, solo donde aporten.
- No ejecutar `npm install`; usar solo las dependencias ya declaradas. Si falta una, indicarlo en el informe final.

## Propiedad de archivos
| Dueño | Rutas |
|---|---|
| web-core | `apps/web/src/lib/{env,db,redis,session,csrf,api,mail-client,crypto,migrate}.ts`, `apps/web/src/middleware.ts`, `apps/web/src/app/layout.tsx`, `apps/web/src/app/globals.css`, `apps/web/src/app/page.tsx`, `apps/web/src/app/(auth)/**`, `apps/web/src/app/(app)/layout.tsx`, `apps/web/src/app/api/auth/**`, `apps/web/src/app/api/health/**`, `apps/web/db/migrations/001_*.sql` |
| races | `packages/shared/src/sim.ts` (+ una línea de export en `index.ts`), `apps/web/src/lib/races/**`, `apps/web/src/app/(app)/races/**`, `apps/web/src/app/(app)/participants/**`, `apps/web/src/app/api/races/**`, `apps/web/db/migrations/002_*.sql` |
| web-payments-ui | `apps/web/src/lib/payments-client.ts`, `apps/web/src/app/(app)/bets/**`, `apps/web/src/app/(app)/cards/**`, `apps/web/src/app/(app)/wallet/**`, `apps/web/src/app/api/{bets,cards,wallet,topups}/**`, `apps/web/src/components/payments/**` |
| mail | `services/mail/**` |
| payments | `services/payments/**` |
| infra | `infra/**`, `docker-compose.yml`, `Dockerfile.*`, `.env.example`, `.dockerignore`, `README.md`, `scripts/**` |
| hardening | Correcciones de seguridad transversales. Ficheros nuevos suyos: `packages/shared/src/secrets.ts` (política de secretos), `apps/web/src/lib/auth-guard.ts` (límites de autenticación), `services/payments/src/integrity-monitor.ts`, `infra/check-secrets.sh` |

## Interfaces internas de `apps/web` (las implementa web-core, las usan los demás)
```ts
// lib/env.ts
export const env: { DATABASE_URL; REDIS_URL; SESSION_SECRET; APP_ORIGIN; MAIL_URL; MAIL_SERVICE_TOKEN;
                    PAYMENTS_URL; PAYMENTS_SERVICE_TOKEN; MAIL_DOMAIN;
                    MIGRATOR_DATABASE_URL?; MIGRATIONS_MODE: "auto" | "only" | "off" };
// SESSION_SECRET, MAIL_SERVICE_TOKEN y PAYMENTS_SERVICE_TOKEN: mínimo 32 caracteres y se rechazan los
// marcadores de .env.example (CAMBIAR_*), los repetidos y los de poca variedad (shared/secrets.ts).
// lib/db.ts
export const db: pg.Pool;
// lib/redis.ts
export const redis: Redis;                       // ioredis
// lib/session.ts
export interface Session { id: string; userId: string; username: string; email: string; csrfToken: string }
export function getSession(): Promise<Session | null>;          // lee cookie SESSION_COOKIE
export function requireSession(): Promise<Session>;             // redirige a /login en páginas
// lib/api.ts
export function jsonError(status: number, code: string): Response;
export function withSession(handler: (req: Request, ctx: { session: Session; params: any }) => Promise<Response>):
  (req: Request, ctx: { params: Promise<any> }) => Promise<Response>;
  // exige sesión; en métodos no GET exige CSRF (cabecera x-csrf-token === session.csrfToken) y Origin === APP_ORIGIN
export async function readJson<T>(req: Request, schema: ZodType<T>): Promise<T | null>;   // null si inválido
```
Páginas autenticadas viven bajo `app/(app)/` y heredan su layout (navegación, saldo, cierre de sesión).
Los formularios cliente envían `x-csrf-token` leyéndolo de `<meta name="csrf-token">` que pinta el layout.

### Esquema `web` (PostgreSQL, usuario `web`)
- `users(id uuid pk, username citext unique, email text unique, password_hash text, created_at)`
- `otp_challenges(id uuid pk, user_id, purpose text, code_hash text, attempts int, max_attempts int, expires_at, consumed_at)`
- `password_resets(id uuid pk, user_id, token_hash text unique, expires_at, consumed_at)`
- `horses(id uuid pk, slug unique, name, speed, stamina, power, guts, wisdom, blurb)`
- `races(id uuid pk, slug unique, name, distance_m, surface, venue, status check in ('open','closed','finished'), starts_at, seed text, winner_horse_id null)`
- `race_entries(race_id, horse_id, odds_x100 int, primary key(race_id, horse_id))`
Las sesiones viven en Redis (`sess:<id>`), no en PostgreSQL.
Las migraciones son ficheros `apps/web/db/migrations/NNN_nombre.sql`, aplicados en orden por `lib/migrate.ts`.

### Autenticación (web)
- Código de acceso (OTP) numérico de `OTP_LENGTH` = 4 dígitos (requisito del producto) (`@marusensky/shared`), guardado como HMAC, 5 intentos por desafío.
- Además hay un presupuesto de **fallos de OTP por usuario** (10 por hora, `rl:otp:fail:user`) común a todos sus desafíos: pedir un desafío nuevo no devuelve intentos. `login` lo consulta antes de emitir un código y `otp` antes de comparar; ambos responden `429 rate_limited` cuando se agota.
- Límites de login: por IP (30/10 min), por (IP, usuario) (10/15 min) y, por usuario, solo **fallos de contraseña** con espera corta y exponencial a partir del 20.º fallo (máx. 5 min). Las IP que ya completaron un acceso del usuario («clientes de confianza», 30 días) no sufren la espera por usuario. Recuperación de contraseña: 3/h por (IP, usuario) y tope global de 20/h por usuario (no aplicable a clientes de confianza).

### Roles y migraciones de base de datos
Por servicio hay un rol **propietario** del esquema (`web_migrator`, `mail_migrator`, `payments_migrator`) y un rol de **ejecución** (`web`, `mail`, `payments`) con `USAGE` y solo privilegios DML (en `payments`, lista cerrada por tabla, ver migración `004_ledger_integrity`). Las migraciones se aplican con el propietario: variable `MIGRATOR_DATABASE_URL` y `MIGRATIONS_MODE` (`auto` = migrar al arrancar, `only` = migrar y salir, `off` = no migrar) en web, mail y payments. En Docker lo hacen las tareas `migrate-web|mail|payments` y los servicios arrancan con `off`.

## API del servicio `mail` (interno, cabecera `x-service-token`)
- `POST /internal/mailboxes { address, password }` → 201 `{ id }` | 409
- `POST /internal/deliver { to, subject, text }` → 202 `{ id }` | 404
Configuración: `SERVICE_TOKEN` con la misma política de secretos que web; `TRUST_PROXY_HOPS` (0–5, por defecto 0) en lugar del antiguo booleano `TRUST_PROXY`: con 1 la IP del cliente es la última entrada de `X-Forwarded-For` (la que añade Caddy).
Webmail para jugadores (cookie de sesión propia `mail_sid`, HttpOnly, SameSite=Strict):
- `POST /api/session { address, password }` → 204 | 401 (con rate-limit)
- `POST /api/logout` → 204
- `GET /api/messages` → `{ messages: [{ id, subject, createdAt, read }] }`
- `GET /api/messages/:id` → `{ id, subject, body, createdAt }` (marca como leído)
- `GET /` → bandeja HTML renderizada en servidor (todo escapado, CSP estricta)
Dirección de un jugador: `<username>@<MAIL_DOMAIN>`; contraseña del buzón aleatoria, se muestra una sola vez al registrarse.

## API del servicio `payments` (interno, cabecera `x-service-token`, prefijo `/v1`)
La identidad (`userId`) la afirma `web` tras validar la sesión; `payments` comprueba que cada recurso pertenece a ese `userId`.
- `POST /v1/wallets { userId }` → `{ userId, balance }` (idempotente; primera vez abona 1000 carrats, motivo `signup_grant`)
- `GET /v1/wallets/:userId` → `{ userId, balance, entries: [{ id, delta, reason, ref, createdAt }] }` (últimas 50)
- `POST /v1/cards { userId, holder, pan, expMonth, expYear }` → 201 `{ id, brand, last4, expMonth, expYear, holder, createdAt }` | 409 duplicada | 422 inválida
- `GET /v1/cards?userId=` → `{ cards: [...] }`
- `DELETE /v1/cards/:id?userId=` → 204 | 404
- `POST /v1/topups { userId, cardId, amount }` + `idempotency-key` → 201 `{ balance }` | 402 `card_declined`
- `POST /v1/bets { userId, raceId, horseId, amount, oddsX100, closesAt }` + `idempotency-key` → 201 `{ id, status, amount, oddsX100, balance }` | 402 `insufficient_funds` | 409 `race_closed`
  - `closesAt` (ISO 8601 con zona) es la hora de salida de la carrera que web lee de su base; **payments decide el corte**: dentro de la transacción, con los bloqueos tomados y **después** de buscar la clave de idempotencia, rechaza con `409 race_closed` si `clock_timestamp() >= closesAt`. Así un reintento de una apuesta ya aceptada recibe su 201 original aunque llegue pasada la hora de salida. `closesAt` no forma parte del hash de idempotencia. Web ya no responde `race_closed` por su cuenta: solo comprueba que carrera y participante existen y, si la carrera ya no está abierta, envía un corte en el pasado (`1970-01-01`).
- `GET /v1/bets?userId=` → `{ bets: [{ id, raceId, horseId, amount, oddsX100, status, payout, createdAt, settledAt }] }` (`status`: open|won|lost)
- `POST /v1/races/:raceId/settle { winnerHorseId }` → `{ settled, won, lost, totalPaid }` (idempotente)
- `GET /v1/ops/integrity` → `{ unbalancedTransactions, balanceMismatches }` (ambos deben ser 0; también se comprueba al arrancar y cada `INTEGRITY_CHECK_INTERVAL_SECONDS` y una violación se registra como error)
Garantías: ledger de doble entrada (cuenta de usuario ↔ cuenta de la casa), cada operación atómica en una transacción SQL, bloqueo de fila de la cartera, idempotencia por clave. **El PAN no se guarda** (ni cifrado); se persiste token, marca, últimos 4 y huella HMAC-SHA256 calculada con `CARD_VAULT_KEY`, que es una clave HMAC (no de cifrado): rotarla cambia todas las huellas y desactiva la detección de duplicados (`cards_user_fingerprint_unique`) de las tarjetas ya registradas.
Invariantes en la base de datos (migración `004_ledger_integrity`): el saldo de `accounts` solo lo modifica el trigger `apply_ledger_to_balances` al insertar apuntes (un `UPDATE` manual del saldo se rechaza); índice único `ledger_one_entry_per_bet` (`reason, ref, account_id` para `bet_stake` y `bet_payout`); `TRUNCATE` prohibido en `ledger_entries` y `audit_log`. El rol de ejecución no tiene `UPDATE`/`DELETE`/`TRUNCATE` sobre el libro mayor ni la auditoría.
Configuración: `SERVICE_TOKEN` (política de secretos de web) y `CARD_VAULT_KEY` (64 hex con variedad: se rechazan ceros o repeticiones).
Tarjetas de prueba: cualquier PAN con Luhn válido; los terminados en `0002` son rechazados en `topups`.
