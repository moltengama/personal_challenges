# personal_challenges

Ejercicios CTF propios, para practicar. Cada carpeta es un reto independiente.

> ⚠️ Los retos web contienen vulnerabilidades **intencionales**. Levántalos solo en tu máquina o en un laboratorio aislado, nunca expuestos a Internet.
>
> ⚠️ **Spoilers:** este índice no incluye flags ni soluciones, pero el código y la documentación de cada carpeta sí pueden revelarlas.

## Retos

| Reto | Categoría | Dificultad | Stack | Cómo se juega |
|------|-----------|------------|-------|---------------|
| [ICSPark](ICSPark/) | Web + OT/ICS | Alta | Node/React, Python, Modbus TCP | Docker Compose |
| [Marusensky](Marusensky/) | Web | Sin indicar | Next.js, Fastify, PostgreSQL, Redis, Caddy | Docker Compose |
| [OverCorp](OverCorp/) | Web | Sin indicar | FastAPI, OpenLDAP | Docker Compose |
| [ReversingH4ckl4bs](ReversingH4ckl4bs/) | Reversing | Fácil | C++ (Windows x64) | Binario |
| [Matikane Fukukitaru](Matikane%20Fukukitaru/) | Reversing / cripto | Sin indicar | C++ (Windows x64), AES | Binario |

### ICSPark

Ambientado en Jurassic Park. Entras como auditor externo y tienes que encadenar varias debilidades, desde el portal web hasta la red industrial, para abrir la puerta del recinto del T-Rex.

```bash
cd ICSPark
cp .env.example .env
docker compose up --build -d
```

Portal en <http://localhost:8081>. Su [README](ICSPark/README.md) incluye la solución al final.

### Marusensky

Casa de apuestas de carreras ambientada en *Umamusume*. El objetivo es encadenar varios fallos para que una cuenta víctima supere cierto saldo y reciba la flag por correo.

```bash
cd Marusensky
node scripts/gen-env.mjs   # requiere Node 20+
# añade CTF_FLAG en .env (el script no la genera)
docker compose up --build
```

App en <https://localhost:8443> y webmail en <https://mail.localhost:8443>. Más detalle en su [README](Marusensky/README.md). Las notas del operador están en `docs/` (spoilers).

### OverCorp

Portal corporativo de una empresa de seguridad ficticia, con autenticación LDAP y un servicio interno. Reto web por etapas, con varias flags.

```bash
cd OverCorp
docker compose up --build -d   # requiere crear antes un archivo .env
```

Portal en <http://localhost:8000>.

### ReversingH4ckl4bs

El equipo de OverCorp detectó un binario procedente de una dirección maliciosa atribuida a una APT. Las pruebas dinámicas no muestran nada: encuentra el servidor C2 con el que intenta comunicarse.

- Binario para el jugador: `ReversingH4ckl4bs/x64/Release/Chall-reversing-Easy/OverUma.exe`
- Formato de la flag: `H4L{...}`

### Matikane Fukukitaru

Programa en C++ que cifra un payload con AES-256-CBC usando la API BCrypt de Windows. Todavía no tiene enunciado ni formato de flag.

- Fuente: `Matikane Fukukitaru/Matikane Fukukitaru.cpp`
- Binario: `Matikane Fukukitaru/x64/Release/Matikane Fukukitaru.exe`
