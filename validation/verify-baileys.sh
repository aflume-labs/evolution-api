#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
docker run --rm --pull never --platform linux/amd64 --network none --read-only \
  --mount "type=bind,source=$PWD/probes,target=/probes,readonly" \
  --mount "type=bind,source=$PWD/../src,target=/src,readonly" \
  --tmpfs /tmp --workdir /tmp --entrypoint sh \
  "${EVOLUTION_VALIDATION_IMAGE:?Set EVOLUTION_VALIDATION_IMAGE to the local candidate}" -ec '
    cp /probes/*.mjs .
    ln -s /evolution/node_modules node_modules
    node generate.mjs
    node --test *.test.mjs
  '
