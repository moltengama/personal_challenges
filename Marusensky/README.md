# Marusensky

Casa de apuestas de carreras de caballos ambientada en el universo de *Umamusume*. La moneda
del casino son los **carrats**. Los jugadores se registran, reciben un buzón de correo propio,
recargan su cartera con tarjeta y apuestan a los resultados de carreras simuladas.

Es un monorepo de Node 22+/TypeScript estricto (ESM) con tres servicios independientes detrás de
un proxy HTTPS:

| Servicio | Tecnología | Puerto interno | Función |
|---|---|---|---|
| `web` | Next.js 15 (App Router) | 3000 | Interfaz, autenticación, carreras y apuestas |
| `mail` | Fastify 5 | 4001 | Buzones, entrega de correos y webmail de los jugadores |
| `payments` | Fastify 5 | 4002 | Carteras, ledger, tarjetas, recargas y liquidación de apuestas |
| `postgres` | PostgreSQL 16 | 5432 | Base `marusensky` con un esquema por servicio |
| `redis` | Redis 7 | 6379 | Sesiones y límites de tasa (sin persistencia) |
| `proxy` | Caddy 2 | 8443 / 8080 | Terminación TLS y enrutado por nombre de host |

## Arquitectura

```mermaid
flowchart LR
  user([Navegador]) -- "HTTPS :8443" --> proxy

  subgraph public["red public"]
    proxy["proxy<br/>Caddy"]
  end

  subgraph edge["red edge (interna)"]
    web["web<br/>Next.js :3000"]
    mail["mail<br/>Fastify :4001"]
  end

  payments["payments<br/>Fastify :4002"]
  pg[("postgres<br/>esquemas web / mail / payments")]
  redis[("redis<br/>sesiones")]

  proxy -- "localhost" --> web
  proxy -- "mail.localhost" --> mail
  web -- "x-service-token (edge)" --> mail
  web -- "x-service-token (paynet)" --> payments
  web -- "db_web" --> pg
  web -- "cache" --> redis
  mail -- "db_mail" --> pg
  payments -- "db_payments" --> pg
```

Cada par de servicios que debe hablarse comparte una red interna propia; ninguna otra pareja tiene
ruta. En particular `mail` (que procesa HTTP no confiable) no puede alcanzar `payments` ni `redis`.

## Redes y aislamiento

| Red | Tipo | Miembros | Propósito |
|---|---|---|---|
| `public` | bridge | proxy | Única red con puertos publicados hacia el anfitrión |
| `edge` | bridge, `internal: true` | proxy, web, mail | Tráfico del proxy hacia las aplicaciones web y entrega de correo de web a mail |
| `paynet` | bridge, `internal: true` | web, payments | Llamadas de web al servicio de pagos |
| `cache` | bridge, `internal: true` | web, redis | Sesiones y límites de tasa |
| `db_web` | bridge, `internal: true` | postgres, web (y `migrate-web`) | Base de datos de web |
| `db_mail` | bridge, `internal: true` | postgres, mail (y `migrate-mail`) | Base de datos de mail |
| `db_payments` | bridge, `internal: true` | postgres, payments (y `migrate-payments`) | Base de datos de payments |

- Solo el **proxy** publica puertos (por defecto en `127.0.0.1`: HTTPS 8443 y HTTP 8080, que
  redirige a HTTPS). Cambia `BIND_ADDRESS`, `HTTPS_PORT` y `HTTP_PORT` en `.env` si lo necesitas.
- `payments` **no** está en `edge`: ni el proxy, ni `mail`, ni nada exterior puede alcanzarlo. Solo
  `web` le habla (red `paynet`), con un token de servicio.
- PostgreSQL y Redis no son alcanzables desde fuera del compose. Como las redes son internas, los
  contenedores de aplicación tampoco tienen salida a Internet.
- El proxy conserva únicamente la capacidad `NET_BIND_SERVICE`: la imagen oficial de Caddy la lleva
  como capacidad de archivo en el binario y, con `cap_drop: [ALL]`, el kernel se negaría a
  ejecutarlo. El resto de capacidades sigue descartado.
- Caddy bloquea `/internal/*` en `mail.localhost`: la API de alta de buzones y entrega no se
  expone al público aunque exista en el servicio.

## Inicio rápido

Requisitos: Docker con Compose v2 y Node 20+ (solo para generar la configuración).

```bash
# 1. Genera .env con secretos aleatorios nuevos (no sobrescribe uno existente)
node scripts/gen-env.mjs

# 2. Construye y arranca todo
docker compose up --build
```

Cuando los servicios estén sanos:

- Aplicación: <https://localhost:8443>
- Webmail de los jugadores: <https://mail.localhost:8443>

Notas:

- `http://localhost:8080` (y `http://127.0.0.1:8080`) redirige a `https://localhost:8443`, y
  `http://mail.localhost:8080` a `https://mail.localhost:8443`. Los puertos se publican solo en
  `127.0.0.1`: desde otro equipo de la misma red no son accesibles.
- El certificado lo emite la CA interna de Caddy (`tls internal`), por lo que el navegador
  mostrará un aviso la primera vez. Para confiar en ella, exporta el certificado raíz y añádelo
  a tu almacén de confianza:

  ```bash
  docker compose cp proxy:/data/caddy/pki/authorities/local/root.crt ./caddy-root.crt
  ```

  La CA se conserva en el volumen `caddy_data`, de modo que basta con hacerlo una vez.
- El proxy envía HSTS (dos años) para `localhost`; los navegadores lo aplican a cualquier puerto,
  así que otros proyectos locales en `http://localhost:<puerto>` pueden pasar a HTTPS. Si
  molesta, borra la entrada en `chrome://net-internals/#hsts` (o el equivalente de tu navegador).
- Los navegadores resuelven `*.localhost` a tu máquina. Con `curl` usa, por ejemplo,
  `curl -k --resolve mail.localhost:8443:127.0.0.1 https://mail.localhost:8443/`.
- Los scripts de `infra/postgres/init.sh` solo se ejecutan al crear el volumen de datos. Para
  empezar de cero: `docker compose down -v` (borra los datos) y vuelve a arrancar. Esto incluye
  rotar secretos: las contraseñas de los roles de PostgreSQL se fijan al crear el volumen, así que
  `gen-env.mjs --force` **no** sobrescribe un `.env` existente sin `--rotate-confirmed` (y avisa de
  las consecuencias: roles de la base, huellas de tarjeta y tokens de servicio dejan de coincidir).
- `.env.example` deja **todos los secretos vacíos** a propósito. Copiarlo tal cual a `.env` no arranca
  nada: `docker compose` aborta por variables obligatorias vacías y, aunque se rellenaran con valores
  de ejemplo (`CAMBIAR_*`, ceros, repetidos), `web`, `mail`, `payments`, `postgres` y `redis` los
  rechazan al iniciar.
- Al actualizar desde una versión anterior con volumen de datos existente (los roles eran
  propietarios de su esquema) hay que recrear el volumen: `docker compose down -v`.
- Si cambias `HTTPS_PORT`, actualiza también `APP_ORIGIN` y `MAIL_PUBLIC_URL` (los genera
  `gen-env.mjs` de forma coherente a partir de `.env.example`).

## Configuración

Toda la configuración sale de `.env` (plantilla comentada en `.env.example`). Compose entrega a
cada contenedor solo las variables que necesita: `payments` no recibe `SESSION_SECRET`, `mail` no
recibe `CARD_VAULT_KEY`, etc.

| Variable | La usan | Descripción |
|---|---|---|
| `APP_ORIGIN` | web | Origen exacto de la aplicación (validación de `Origin` y CSRF) |
| `MAIL_PUBLIC_URL`, `MAIL_DOMAIN` | web, mail | URL pública del webmail y dominio de las direcciones de jugador |
| `COOKIE_SECURE` | mail | Atributo `Secure` de la cookie del webmail (la de `web` lleva `Secure` cuando `APP_ORIGIN` es https) |
| `SESSION_SECRET` | web | Secreto de la aplicación web: firma/deriva claves y los hashes de los códigos de acceso (mínimo 32 caracteres, aleatorio) |
| `MAIL_SERVICE_TOKEN` | web, mail | Token de servicio de `mail` (mail lo recibe como `SERVICE_TOKEN`) |
| `PAYMENTS_SERVICE_TOKEN` | web, payments | Token de servicio de `payments` (se recibe como `SERVICE_TOKEN`) |
| `CARD_VAULT_KEY` | payments | Clave **HMAC-SHA256** (64 hexadecimales) con la que se calcula la huella de cada tarjeta. No cifra nada: el PAN no se guarda. Rotarla cambia todas las huellas y desactiva la detección de duplicados de las tarjetas ya registradas |
| `POSTGRES_*` | postgres | Superusuario y base de datos (solo la inicialización los usa) |
| `WEB_DB_PASSWORD`, `MAIL_DB_PASSWORD`, `PAYMENTS_DB_PASSWORD` | postgres + cada servicio | Contraseña del rol de **ejecución** de cada servicio (solo DML) |
| `WEB_MIGRATOR_PASSWORD`, `MAIL_MIGRATOR_PASSWORD`, `PAYMENTS_MIGRATOR_PASSWORD` | postgres + tarea `migrate-*` | Contraseña del rol **propietario** del esquema (DDL). Solo la reciben las tareas de migración, no los servicios en ejecución |
| `REDIS_PASSWORD` | redis, web | Contraseña de Redis |
| `DATABASE_URL`, `REDIS_URL`, `MAIL_URL`, `PAYMENTS_URL` | desarrollo local | Compose construye las suyas; estas solo se usan fuera de Docker |

Variables internas de los servicios (las fija Compose; no van en `.env`):

| Variable | Servicios | Descripción |
|---|---|---|
| `MIGRATIONS_MODE` | web, mail, payments | `auto` (por defecto: migrar al arrancar), `only` (migrar y salir: tarea `migrate-*`), `off` (no migrar: servicios en Docker) |
| `MIGRATOR_DATABASE_URL` | web, mail, payments | Conexión del rol propietario, usada solo para migrar y cerrada después. Sin ella se migra con `DATABASE_URL` (desarrollo con un único rol) |
| `TRUST_PROXY_HOPS` | web, mail | Saltos de proxy de confianza para obtener la IP del cliente (`1` = solo Caddy). Es un número: nunca se confía en una cadena `X-Forwarded-For` ilimitada |
| `INTEGRITY_CHECK_INTERVAL_SECONDS` | payments | Segundos entre comprobaciones de integridad del libro mayor (300 por defecto; 0 = solo al arrancar) |

### Migraciones y roles de base de datos

Cada servicio tiene dos roles: uno **propietario** del esquema (`web_migrator`, `mail_migrator`,
`payments_migrator`), que solo usan las tareas de un solo uso `migrate-web`, `migrate-mail` y
`migrate-payments` (`MIGRATIONS_MODE=only`), y uno de **ejecución** (`web`, `mail`, `payments`) con
únicamente `USAGE` sobre el esquema y privilegios DML. Los servicios esperan a su tarea
(`service_completed_successfully`) y arrancan con `MIGRATIONS_MODE=off`. Así, aunque el código de un
servicio se viera comprometido, no podría borrar triggers ni restricciones, desactivarlos ni vaciar
tablas. En `payments` la migración 004 reduce además los privilegios a una lista cerrada por tabla: el
libro mayor y la auditoría no admiten `UPDATE`, `DELETE` ni `TRUNCATE`, y el saldo de las cuentas solo
lo modifica un trigger del libro mayor.

## Desarrollo por servicio

Para trabajar con `npm run dev` fuera de Docker, publica solo PostgreSQL y Redis en el bucle
local y arranca cada servicio con el entorno derivado de `.env`:

```bash
node scripts/gen-env.mjs
docker compose -f docker-compose.yml -f infra/compose.dev.yml up -d postgres redis

npm ci
npm run build:shared            # los servicios consumen @marusensky/shared compilado

node scripts/dev.mjs web        # equivale a: npm run dev -w @marusensky/web
node scripts/dev.mjs mail       # equivale a: npm run dev -w @marusensky/mail
node scripts/dev.mjs payments   # equivale a: npm run dev -w @marusensky/payments
```

`scripts/dev.mjs` solo añade las variables de entorno correctas (URLs de PostgreSQL con el rol de
cada servicio, `SERVICE_TOKEN`, etc.); `--print` muestra los nombres de las variables que pasaría.
En este modo la aplicación web escucha en <http://localhost:3000> y el webmail en
<http://localhost:4001>. `dev.mjs` entrega además a cada servicio `MIGRATOR_DATABASE_URL` (rol
propietario) para que migre al arrancar; en Docker lo hace la tarea `migrate-*`.

## Pruebas y comprobaciones

```bash
npm test                              # pruebas de todos los workspaces
npm test -w @marusensky/payments      # un workspace concreto
npm run typecheck                     # tipos de todo el monorepo
npm run build                         # compila shared, mail, payments y web
```

Validación de la infraestructura (no levanta nada). La plantilla `.env.example` tiene los secretos
vacíos, así que `docker compose --env-file .env.example config` falla a propósito; se valida con un
`.env` generado:

```bash
node scripts/gen-env.mjs --out .env.check
docker compose --env-file .env.check config -q
rm .env.check
bash -n infra/postgres/init.sh infra/check-secrets.sh
```

Pruebas de integración de `payments` contra una PostgreSQL desechable (opcionales; sin
`TEST_DATABASE_URL` se omiten). Con `TEST_MIGRATOR_DATABASE_URL` se migra con el rol propietario y
las pruebas se ejecutan con el rol de ejecución, comprobando también que no tiene permisos DDL:

```bash
TEST_DATABASE_URL=postgres://... TEST_MIGRATOR_DATABASE_URL=postgres://... npm test -w @marusensky/payments
```

## Medidas de seguridad de la plataforma base

**Red y contenedores**

- Segmentación en tres redes; bases de datos y `payments` sin ninguna ruta desde el exterior.
- Contenedores de aplicación y datos con sistema de ficheros de solo lectura (`tmpfs` para
  `/tmp` y la caché de Next), `cap_drop: [ALL]`, `no-new-privileges`, límites de memoria y de
  procesos, `init` y rotación de logs.
- Imágenes multietapa sobre `node:22-slim`, con código propiedad de root y ejecución como usuario sin
  privilegios (UID 10001); PostgreSQL y Redis también corren sin root. La salida `standalone` de Next
  excluye TypeScript y `sharp`/libvips (el optimizador `/_next/image` está desactivado: la aplicación no
  usa `next/image`).
- Todas las imágenes base (`node`, `postgres`, `redis`, `caddy`) están fijadas por digest
  (`tag@sha256:...`): una reconstrucción no cambia por un cambio posterior de la etiqueta. Para
  actualizarlas: `docker buildx imagetools inspect <imagen>:<etiqueta>` y sustituir el `sha256` en
  `docker-compose.yml` y en los `Dockerfile.*` (o automatizarlo con Renovate/Dependabot).
- `HEALTHCHECK` en cada imagen y `depends_on` con `service_healthy`: nada arranca contra una
  dependencia que no está lista.
- Sin secretos en las imágenes ni en el repositorio: `.env` se genera con `crypto.randomBytes` y
  está fuera del contexto de construcción (`.dockerignore`). `.env.example` no contiene ningún
  valor secreto; `web`, `mail` y `payments` rechazan al arrancar secretos con marcadores de ejemplo
  (`CAMBIAR_*`), repetidos o de poca variedad, y `postgres` y `redis` hacen lo mismo con sus
  contraseñas (`infra/check-secrets.sh`, ejecutado como `ENTRYPOINT` antes de inicializar nada).

**Proxy (Caddy)**

- HTTPS con HSTS, HTTP/1.1 y HTTP/2, `strict_sni_host` y sin cabecera `Server`.
- Límites de tamaño de cuerpo, de cabeceras y de tiempo (lectura, escritura, inactividad).
- Las cabeceras `X-Forwarded-*` del cliente se descartan y se regeneran; `Forwarded`, `X-Real-IP`
  y `X-Service-Token` entrantes se eliminan.
- Registro de acceso en la salida estándar con secretos de la query string y cabeceras de
  CSRF/servicio redactados.

**Datos**

- Por servicio, un rol propietario del esquema (solo para migrar) y un rol de ejecución sin permisos
  DDL, ambos con contraseña propia (`scram-sha-256`), sin atributos privilegiados y con
  `search_path` fijado a su esquema. Ningún rol tiene derechos sobre los esquemas de los demás ni
  sobre `public`; la conexión a la base queda restringida a esos seis roles. Ver «Migraciones y
  roles de base de datos».
- Libro mayor de `payments`: el saldo solo lo modifica un trigger al insertar apuntes (no hay
  `UPDATE` de saldos), un índice único impide dos apuntes de cargo o de pago por apuesta y cuenta,
  `TRUNCATE` está prohibido y la integridad (apuntes equilibrados, saldo = suma de apuntes) se
  comprueba al arrancar, periódicamente y bajo demanda (`GET /v1/ops/integrity`); una violación se
  registra como error.
- Redis con contraseña, sin persistencia, memoria acotada y sin comandos de administración
  peligrosos (`CONFIG`, `DEBUG`, `MODULE`, `REPLICAOF`, `FLUSHALL`…).

**Aplicación**

- Toda entrada validada con Zod; SQL siempre parametrizado; errores JSON sin trazas ni detalles
  internos.
- Contraseñas con Argon2; sesiones en Redis con cookie `HttpOnly` y `SameSite`; protección CSRF
  (token + comprobación de `Origin`); CSP con nonce y cabeceras de seguridad estáticas.
- Códigos OTP (4 dígitos) y tokens de restablecimiento almacenados como hash, con caducidad e
  intentos limitados por desafío **y por usuario** (10 fallos por hora entre todos sus desafíos:
  pedir un código nuevo no devuelve intentos). Los bloqueos por usuario no se pueden provocar desde
  el anonimato: el límite estrecho es por (IP, usuario), el global solo cuenta fallos de contraseña,
  crece con una espera corta y exponencial (máx. 5 min) y no afecta a una IP desde la que el
  propietario ya completó un acceso. Límites de tasa también en el webmail.
- Autorización por recurso: `payments` comprueba que cada cartera, tarjeta o apuesta pertenece al
  `userId` afirmado por `web`.
- Operaciones de dinero atómicas: ledger de doble entrada, bloqueo de fila de la cartera,
  transacciones SQL e idempotencia por clave. Importes enteros (carrats). El corte de apuestas lo
  decide `payments` dentro de la transacción y después de buscar la clave de idempotencia, de modo
  que reintentar una apuesta aceptada tras un timeout devuelve su respuesta original aunque la
  carrera ya haya salido.
- Tarjetas: el PAN nunca se guarda (ni cifrado); se persisten token, marca, últimos cuatro dígitos y
  una huella HMAC-SHA256 calculada con `CARD_VAULT_KEY`.
- Autenticación entre servicios con token (`x-service-token`) comparado en tiempo constante.
- Webmail con todo el contenido escapado y CSP estricta.

## Estructura del proyecto

```text
.
├── apps/
│   └── web/                     Next.js: interfaz, API de autenticación, carreras, apuestas
│       ├── db/migrations/       Migraciones SQL del esquema `web` (NNN_nombre.sql)
│       └── src/                 app/, components/, lib/, middleware.ts
├── services/
│   ├── mail/                    Servicio de correo y webmail (Fastify)
│   └── payments/                Carteras, ledger, tarjetas, recargas y apuestas (Fastify)
├── packages/
│   └── shared/                  Esquemas Zod, constantes y simulación de carreras compartidos
├── infra/
│   ├── caddy/Caddyfile         Proxy inverso, TLS interno y cabeceras de seguridad
│   ├── postgres/init.sh        Roles (propietarios y de ejecución) y esquemas (al crear el volumen)
│   ├── check-secrets.sh        Rechaza secretos vacíos/de ejemplo antes de arrancar postgres y redis
│   ├── redis/redis.conf        Configuración endurecida de Redis
│   ├── compose.dev.yml         Publica Postgres/Redis en 127.0.0.1 para desarrollo
│   └── healthcheck.mjs         Sonda usada por los HEALTHCHECK de las imágenes
├── scripts/
│   ├── gen-env.mjs             Genera .env con secretos aleatorios
│   └── dev.mjs                 Arranca un servicio en desarrollo con su entorno
├── docs/CONTRACTS.md           Contratos entre componentes
├── Dockerfile.web | .mail | .payments
├── docker-compose.yml
└── .env.example
```
