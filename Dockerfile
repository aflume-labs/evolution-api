FROM node@sha256:116b800c3754b440ee0aa3ed2f20f5bf3d99a554bfd9adeea09ea8017f6e85f5 AS base
WORKDIR /evolution

FROM base AS builder
RUN apk add --no-cache git ffmpeg wget curl bash openssl
COPY package.json package-lock.json tsconfig.json tsup.config.ts ./
RUN npm ci --no-audit --no-fund
COPY prisma ./prisma
COPY runWithProvider.js ./
RUN DATABASE_PROVIDER=postgresql npm run db:generate
COPY src ./src
ARG LICENSE_ENDPOINT_ENCODED
ARG LICENSE_ENDPOINT_XOR_KEY
RUN --network=none NODE_OPTIONS="--max-old-space-size=2048" npm run build

COPY .env.example ./
RUN awk -F= '/^[A-Z0-9_]+=/ && ($1 ~ /_PREFIX_KEY$/ || $1 !~ /(PASSWORD|TOKEN|KEY|SECRET|URI)/)' .env.example > .env

FROM base AS assets
COPY manager/dist ./manager/dist
COPY public ./public
COPY localize-manager-assets.mjs ./
COPY manager-assets ./manager-assets
RUN --network=none node localize-manager-assets.mjs manager/dist public manager-assets

FROM base AS runtime
RUN apk add --no-cache tzdata ffmpeg bash openssl
ENV TZ=America/Sao_Paulo DOCKER_ENV=true DATABASE_PROVIDER=postgresql
COPY --from=builder /evolution/node_modules ./node_modules
COPY --from=builder /evolution/dist ./dist
COPY --from=builder /evolution/prisma ./prisma
COPY --from=builder /evolution/.env ./
COPY --from=assets /evolution/manager ./manager
COPY --from=assets /evolution/public ./public
COPY package.json package-lock.json runWithProvider.js license-bootstrap.mjs ./
COPY LICENSE NOTICE TRADEMARKS.md ./
EXPOSE 8080
ENTRYPOINT ["/bin/bash", "-ec", ": \"${AUTHENTICATION_API_KEY:?required}\" \"${DATABASE_CONNECTION_URI:?required}\"; test \"$DATABASE_PROVIDER\" = postgresql; npm run db:deploy; node ./license-bootstrap.mjs; exec npm run start:prod"]
