#!/bin/sh
# Volumes montados pela plataforma (Fly, bind mounts) costumam vir com dono root.
# Ajusta a posse de /data e roda o app como o usuário sem privilégios "node".
set -e
if [ "$(id -u)" = "0" ]; then
  mkdir -p /data
  chown -R node:node /data
  exec su-exec node "$@"
fi
exec "$@"
