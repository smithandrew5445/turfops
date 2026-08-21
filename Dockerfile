# PORTABILITY BUDGET rule 2: maintained from day one, not retrofitted at migration time.
# The image this builds is what runs on the phase-2 VPS via `docker compose up`.
# Standard Node runtime throughout — no platform-specific build step, no edge runtime.

FROM node:22-alpine AS base
# Next.js standalone output shells out to nothing, but sharp and node:22-alpine want libc6-compat.
RUN apk add --no-cache libc6-compat

# --- deps: install once, cached on lockfile changes only -----------------------------
FROM base AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

# --- builder ------------------------------------------------------------------------
FROM base AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
# Telemetry off: no phoning home from a self-hosted box.
ENV NEXT_TELEMETRY_DISABLED=1
# The build must not need a live database. If a build ever fails here for want of
# DATABASE_URL, something is querying at module scope — fix that, don't bake in a URL.
RUN npm run build

# --- runner: minimal image, non-root ------------------------------------------------
FROM base AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV PORT=3000
ENV HOSTNAME=0.0.0.0

RUN addgroup --system --gid 1001 nodejs \
 && adduser --system --uid 1001 nextjs

COPY --from=builder /app/public ./public
# `output: 'standalone'` emits server.js plus only the node_modules actually reached.
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static

USER nextjs
EXPOSE 3000

CMD ["node", "server.js"]
