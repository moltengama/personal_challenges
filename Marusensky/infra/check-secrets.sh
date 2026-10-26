#!/bin/sh
# Rechaza secretos vacíos, de ejemplo o triviales ANTES de arrancar un servicio y después ejecuta la orden.
#
#   check-secrets.sh VARIABLE [VARIABLE...] -- orden [argumentos...]
#
# Lo usan como ENTRYPOINT postgres y redis (docker-compose.yml): si alguien copia .env.example a .env en
# lugar de ejecutar `node scripts/gen-env.mjs`, el contenedor se niega a iniciar con contraseñas públicas.
# POSIX sh (busybox/alpine). Nunca imprime los valores, solo el nombre de la variable y el motivo.
set -eu

names=""
while [ "$#" -gt 0 ]; do
  if [ "$1" = "--" ]; then
    shift
    break
  fi
  names="$names $1"
  shift
done

bad=0
for name in $names; do
  eval "value=\${$name:-}"
  if [ -z "$value" ]; then
    echo "check-secrets: $name está vacío; genera .env con: node scripts/gen-env.mjs" >&2
    bad=1
    continue
  fi
  if [ "${#value}" -lt 16 ]; then
    echo "check-secrets: $name es demasiado corto (mínimo 16 caracteres)" >&2
    bad=1
    continue
  fi
  if printf '%s' "$value" | grep -Eqi 'cambiar|changeme|change-me|placeholder|example|ejemplo|replace_?me'; then
    echo "check-secrets: $name parece un marcador de posición o un valor de ejemplo" >&2
    bad=1
    continue
  fi
  distinct=$(printf '%s' "$value" | fold -w1 | sort -u | wc -l)
  if [ "$distinct" -lt 8 ]; then
    echo "check-secrets: $name tiene muy pocos caracteres distintos" >&2
    bad=1
  fi
done

if [ "$bad" -ne 0 ]; then
  exit 78
fi

if [ "$#" -gt 0 ]; then
  exec "$@"
fi
