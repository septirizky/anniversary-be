# BDG Anniversary API (Express + Socket.IO). Plain JS runtime, no build step.
FROM node:22.23.4-alpine

WORKDIR /app
ENV NODE_ENV=production

# Production dependencies only (sharp and bcrypt ship prebuilt binaries for Alpine/musl).
COPY package*.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY . .

# Run as the unprivileged "node" user from the base image.
USER node

# Listens on PORT from the env file (5000 by default).
EXPOSE 5000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD wget -qO- "http://127.0.0.1:${PORT:-5000}/api/health" >/dev/null || exit 1

CMD ["node", "src/server.js"]
