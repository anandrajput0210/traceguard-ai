# TraceGuard AI

Find the cause. Show the evidence. Keep humans in control.

Evidence-grounded AI incident investigation for cloud-native systems. Team AetherForge, CODERED '26, Track 01 (Niveus Solutions / NTT DATA), PS 02.

Read first: [`docs/TraceGuard_AI_Blueprint_v1.3.1.pdf`](docs/TraceGuard_AI_Blueprint_v1.3.1.pdf) and [`docs/contracts.md`](docs/contracts.md).

## Quick start (Backend & Microservices)

```bash
cp .env.example .env
cp backend/.env.example backend/.env
docker compose up -d postgres
npm --prefix backend install
npm run prisma:generate
npm run prisma:migrate
npm run prisma:seed
```

Postgres is exposed on host port `5433`.

Start the microservices and backend ingestion locally:

```bash
npm run start:all          # starts inventory, payment, and order microservices
npm run backend:live       # starts Express API + telemetry ingestion/clustering
npm run traffic            # generates steady checkout traffic
npm run fault:inject       # injects Fault 1 (payment.db.pool_max 20 -> 2)
npm run fault:reset        # restores healthy microservice defaults
```

One-command demo (needs the microservices, traffic and `npm run backend:live` running; see [`docs/DEMO_GUIDE.md`](docs/DEMO_GUIDE.md)):

```bash
npm run demo -- --fault=fault1 --approve   # fault1..fault5; --approve confirms and approves the dry-run fix (nothing is applied)
```

## Database

Migrations in `backend/prisma/migrations` are the source of truth, including ID sequences (`LOG-1000+`, `METRIC-1000+`, `CHANGE-1000+`) and the append-only action audit trigger.

## Team Ownership

| Role | Owner | Primary Folders |
|---|---|---|
| Member 1 — Frontend | `@Pratham-webs` | `frontend/` |
| Member 2 — Backend | `@anandrajput0210` | `backend/` (excluding `backend/src/ai/`), `microservices/`, `scripts/` |
| Member 3 — AI & Evaluation | `@Dharmendraa-yadav` | `backend/src/ai/`, `evaluation/` |
| Shared | All | `docs/` |

## Workflow

- `main` is protected. Work on a branch (`feat/<area>-<thing>`), open a PR, get one review, and merge small and often.
- Never commit `.env` or any API key.
