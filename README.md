# TraceGuard AI

Find the cause. Show the evidence. Keep humans in control.

Evidence-grounded AI incident investigation for cloud-native systems. Team AetherForge, CODERED '26, Track 01 (Niveus Solutions / NTT DATA), PS 02.

Read first: [`docs/TraceGuard_AI_Blueprint_v1.3.1.pdf`](docs/TraceGuard_AI_Blueprint_v1.3.1.pdf) and [`docs/contracts.md`](docs/contracts.md).

## Quick start (database only, for now)

```bash
cp .env.example .env          # then fill in GEMINI_API_KEY
docker compose up -d postgres
npm install                   # once package.json exists (server/client are added in Phase 1)
npx prisma migrate dev --name init
```

After the first migration, add the custom SQL (ID sequences + audit trigger), see `prisma/sql/README.md`.

## Ownership (enforced by `.github/CODEOWNERS`)

| Owner | Area |
|---|---|
| @anandrajput0210 | `/sandbox`, `/prisma`, `/server/src/api`, `docker-compose.yml` |
| @Dharmendraa-yadav | `/server/src/ai`, `/eval` |
| @Pratham-webs | `/client/src/api`, `/client/src/components/incident`, `/client/src/pages/IncidentPage.tsx` |
| Member 4 | `/client/src/components/evidence`, `/client/src/components/charts`, `/client/src/pages/BenchmarkPage.tsx` |
| Shared | `/docs`, `/client/src/mock/inc-001.json` |

Edit only your own folders. Anything shared (schema, contracts, mock) goes through a PR that the other side approves.

## Workflow

- `main` is protected. Work on a branch (`feat/<area>-<thing>`), open a PR, get one review, merge small and often.
- Never commit `.env` or any API key.
- Milestones: schema + mock frozen by 5 Dec; demo freeze 11 Dec; feature freeze 25 Dec; finale 28-29 Dec.
