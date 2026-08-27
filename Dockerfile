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

# THE MIGRATION FILES — belt and braces, and the honest reason is worth stating.
#
# `/api/admin/migrate` reads `drizzle/*.sql` and `drizzle/meta/_journal.json` from disk at request time
# (see src/app/api/admin/migrate/route.ts). MEASURED, in both directions: Next's file tracer DOES
# currently follow that `readFileSync` and emit `.next/standalone/drizzle` — the image contains all ten
# migrations even with this COPY removed. So this line is not load-bearing today.
#
# It stays anyway, because the tracer's inference is the fragile part rather than the guarantee.
# `.next/standalone/drizzle` was ABSENT before this route existed, which is exactly the point: the
# files are in the image only as a side effect of static analysis finding one `readFileSync` in one
# route handler. Refactor that read behind a helper, or move it to a script the tracer does not scan,
# and the image silently loses the ability to migrate — on the VPS only, while Vercel keeps working
# because the whole repo is present there. That asymmetry between phase 1 and phase 2 is precisely
# what the portability budget exists to prevent (rule 2: a working Dockerfile maintained from day one).
#
# An explicit COPY costs a few hundred KB and one line, and turns an inference into a fact.
COPY --from=builder --chown=nextjs:nodejs /app/drizzle ./drizzle

USER nextjs
EXPOSE 3000

CMD ["node", "server.js"]
