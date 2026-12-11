# Build context is the REPO ROOT (the backend imports microservices/shared/scenarios.js):
#   docker build -f backend/Dockerfile .
FROM node:22-slim
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY backend/package.json backend/package-lock.json backend/
RUN cd backend && npm ci
COPY backend backend
COPY microservices/shared microservices/shared
RUN cd backend && npx prisma generate --schema prisma/schema.prisma
WORKDIR /app/backend
ENV NODE_ENV=production PORT=4000
EXPOSE 4000
# Apply migrations, (idempotently) seed the INC-001 fixture, then start API + ingestion + rule-based engine.
CMD ["sh", "-c", "npx prisma migrate deploy --schema prisma/schema.prisma && node prisma/seed.js --with-investigation && node src/server.js --ingest --engine=${ENGINE:-heuristic}"]
