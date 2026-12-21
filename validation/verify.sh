#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
image="${EVOLUTION_VALIDATION_IMAGE:?Set EVOLUTION_VALIDATION_IMAGE to the local candidate}"
docker image inspect "$image" >/dev/null
bash verify-baileys.sh
network="evolution-smoke-$$-$RANDOM"
api="$network-api"
postgres="$network-postgres"
redis="$network-redis"
validation_instance_id=''
for name in "$api" "$postgres" "$redis"; do
  if docker container inspect "$name" >/dev/null 2>&1; then
    echo 'Validation container already exists; refusing to touch it.' >&2
    exit 1
  fi
done
docker network create --internal "$network" >/dev/null
cleanup() {
  docker rm -fv "$api" "$postgres" "$redis" >/dev/null 2>&1 || true
  docker network rm "$network" >/dev/null 2>&1 || true
}
trap cleanup EXIT
docker run -d --name "$postgres" --network "$network" -e POSTGRES_USER=synthetic -e POSTGRES_PASSWORD=synthetic-validation-only -e POSTGRES_DB=evolution postgres:16-alpine >/dev/null
docker run -d --name "$redis" --network "$network" redis:7-alpine >/dev/null
for attempt in {1..30}; do
  if docker exec "$postgres" pg_isready -h 127.0.0.1 -U synthetic -d evolution >/dev/null 2>&1; then break; fi
  sleep 1
done
start_api() {
  local api_args=(--platform linux/amd64 --pull never)
  if [[ "$1" == 'provision' ]]; then
    api_args+=(-e EVOLUTION_LICENSE_KEY=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa -e "EVOLUTION_LICENSE_INSTANCE_ID=$validation_instance_id" -e EVOLUTION_LICENSE_TIER=community -e EVOLUTION_LICENSE_CUSTOMER_ID=1)
  fi
  docker run -d --name "$api" --network "$network" \
    -e DATABASE_PROVIDER=postgresql -e DATABASE_SAVE_IS_ON_WHATSAPP=true -e DATABASE_SAVE_IS_ON_WHATSAPP_DAYS=7 \
    -e "DATABASE_CONNECTION_URI=postgresql://synthetic:synthetic-validation-only@$postgres:5432/evolution?schema=public" \
    -e CACHE_REDIS_ENABLED=true -e "CACHE_REDIS_URI=redis://$redis:6379/1" \
    -e CACHE_REDIS_PREFIX_KEY=synthetic-rc2 -e AUTHENTICATION_API_KEY=synthetic-validation-only \
    -e TELEMETRY_ENABLED=false -e LOG_LEVEL=ERROR,WARN,INFO "${api_args[@]}" "$image" >/dev/null
  for attempt in {1..120}; do
    if [[ "$(docker inspect -f '{{.State.Running}}' "$api")" != true ]]; then break; fi
    if docker exec "$api" node -e 'fetch("http://127.0.0.1:8080/license/status",{signal:AbortSignal.timeout(2000)}).then(r=>process.exit(r.status===200?0:1)).catch(()=>process.exit(1))' >/dev/null 2>&1; then return 0; fi
    sleep 1
  done
  echo 'Isolated API failed to become ready.' >&2
  docker logs "$api" 2>&1 | tail -30 >&2
  return 1
}
smoke() {
  docker exec -i -e "SYNTHETIC_LICENSE_INSTANCE_ID=$validation_instance_id" "$api" node --input-type=module - "$1" < rc2-api-smoke.mjs
}
start_api inactive
smoke inactive
validation_instance_id=$(docker exec "$api" node -e 'fetch("http://127.0.0.1:8080/license/status").then(r=>r.json()).then(r=>process.stdout.write(r.instance_id))')
docker rm -fv "$api" >/dev/null
start_api provision
smoke active
docker exec -i "$api" node --input-type=module < manager-assets.test.mjs
docker rm -fv "$api" >/dev/null
start_api cached
smoke active
docker exec -i "$api" node --input-type=module < lid-send-api-smoke.mjs
docker exec -i "$api" node --input-type=module - pause < session-pause-api-smoke.mjs
docker rm -fv "$api" >/dev/null
start_api cached
docker exec -i "$api" node --input-type=module - resume < session-pause-api-smoke.mjs
