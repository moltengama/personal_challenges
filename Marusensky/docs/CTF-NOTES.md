# Notas del reto (CTF) — solo para el operador

> Este documento es para quien organiza y opera el reto. No se referencia desde ninguna
> página ni API pública de la plataforma. **No distribuir a los jugadores.**

## Resumen de la cadena

El objetivo del reto es que el jugador, encadenando varios fallos deliberados, haga que el
saldo de una cuenta víctima supere un umbral y reciba por ello un correo con la flag.

## Cuenta víctima

- Usuario: `yuiko_sato` (constante `CTF_VICTIM_USERNAME` en `apps/web/src/lib/ctf/npc.ts`).
- Se crea sola, de forma idempotente, la primera vez que arranca `web` (junto al sembrado del
  calendario de carreras, en `apps/web/src/lib/races/lifecycle.ts`).
- Su contraseña inicial **es irrelevante**: se genera al azar y no se guarda en ningún sitio. No
  está pensada para iniciar sesión directamente con ella; la cadena del reto entra a la cuenta
  por el flujo de restablecimiento de contraseña (`/api/auth/reset/request`).
- Tiene buzón de correo propio (aprovisionado igual que el de cualquier jugador) y una cartera
  con el alta por defecto (1000 carrats).

## Umbral y configuración de la flag

- Umbral: `CTF_FLAG_THRESHOLD = 100_000` carrats (constante en `apps/web/src/lib/ctf/flag.ts`).
- Cuando el saldo de `yuiko_sato` alcanza o supera el umbral tras liquidarse una carrera, se le
  entrega por correo un mensaje "Marusensky — recompensa por fidelidad" con el valor de
  `CTF_FLAG` en una línea propia.
- `CTF_FLAG` se configura a mano en `.env` (variable `CTF_FLAG`, ver `.env.example`):
  **`scripts/gen-env.mjs` no la genera**, hay que rellenarla antes de `docker compose up`.
- La entrega es de una sola vez: se registra con una fila fija (`victim_overdraft`) en
  `web.ctf_flag_deliveries` (migración `apps/web/db/migrations/003_ctf.sql`), con
  `INSERT ... ON CONFLICT DO NOTHING` para que no se duplique aunque varias instancias liquiden
  carreras a la vez.

## Los 4 fallos deliberados de la cadena

1. **IDOR del verbo PUT en reset/request** — `apps/web/src/app/api/auth/reset/request/route.ts`.
2. **Carrera del OTP** — `apps/web/src/app/api/auth/otp/route.ts`.
3. **Sobregiro en payments (apuestas / ledger)** — `services/payments/src/bets.ts` y
   `services/payments/src/ledger.ts`.
4. **Entrega de la flag al superar el umbral** — `apps/web/src/lib/races/lifecycle.ts`, que
   llama a `deliverCtfFlagIfWon` (`apps/web/src/lib/ctf/flag.ts`) justo después de que una
   liquidación de carrera tenga éxito.

Los fallos 1–3 los implementan otras partes del equipo en sus propias áreas; aquí solo se deja
constancia de en qué archivo vive cada uno, para operar el reto con una visión completa de la
cadena.

## Acceso al buzón: gated tras el OTP, no en reset/confirm

**Importante para no romper el fallo 2 (carrera del OTP).** `POST /api/auth/reset/confirm`
cambia la contraseña web pero **no** revela ni rota la contraseña del buzón de correo: solo
marca `web.users.mailbox_recovery_pending = true` (migración
`apps/web/db/migrations/004_mailbox_recovery.sql`). La contraseña del buzón se rota y se
devuelve una única vez — igual que en el registro — en la respuesta de `POST /api/auth/otp`
cuando el código es correcto y esa marca está activa (`apps/web/src/app/api/auth/otp/route.ts`).

Si el buzón se revelara ya en `reset/confirm`, el jugador podría leer directamente el correo
"Tu código de acceso a Marusensky" y saltarse por completo la condición de carrera del OTP. Al
revelarlo solo tras un OTP correcto, el jugador necesita de verdad ganar la carrera del fallo 2
para poder leer después el correo con la flag.

## Estado de verificación (comprobado en este entorno)

- IDOR (verbo PUT): confirmado contra la cuenta víctima real — filtra `{ email, username, token }`
  sin sesión ni comprobación de propiedad.
- Carrera del OTP: mecanismo confirmado (3/3 éxitos lanzando el código correcto junto a 20 fallos
  concurrentes; la probabilidad cae con más fallos concurrentes, consistente con el ~0.3% por
  ráfaga estimado en el diseño). Un intento con los 10000 códigos contra la cuenta víctima real no
  tuvo éxito (esperado: es un fallo probabilístico, no determinista; el presupuesto de fallos por
  usuario es de 10/hora, así que cada ráfaga agota la ventana de esa hora).
- Sobregiro de apuestas: confirmado contra el stack real (56 apuestas de 100 carrats aceptadas
  sobre un saldo real de 1000; en serie solo deberían haberse aceptado 10).
- Entrega de la flag: confirmada de extremo a extremo (se abonó el saldo de la cuenta víctima
  mediante un apunte de libro mayor equilibrado —no mediante el exploit— solo para esta
  comprobación operativa; la flag llegó correctamente al buzón recuperado tras la siguiente
  liquidación de carrera). Tras esa comprobación se reconstruyó el entorno desde cero
  (`docker compose down -v`) para dejar la cuenta víctima intacta para la primera partida real.

## Uso

Este documento es exclusivamente para operar y verificar el reto (comprobar que la cadena
funciona de principio a fin, resetear el entorno entre partidas, etc.). No debe distribuirse a
los jugadores ni enlazarse desde ningún sitio visible para ellos.
