# Custom SQL (not expressible in schema.prisma)

`001_sequences_and_audit.sql` adds the evidence ID sequences (start at 1000) and the append-only trigger on `actions`.

Apply it as a real Prisma migration so every teammate gets it with `prisma migrate dev`:

```bash
npx prisma migrate dev --name init                          # creates the tables
npx prisma migrate dev --create-only --name audit_and_ids   # empty migration
# paste the contents of prisma/sql/001_sequences_and_audit.sql into the new migration.sql, then:
npx prisma migrate dev
```

Notes
- Seed fixtures (INC-001) insert explicit ids below 1000. Live ingestion leaves `id` empty (`""`, the schema default) and the trigger mints the next id.
- A decided action cannot be updated or deleted, so the seed must not `deleteMany` actions; use `prisma migrate reset` to start clean (dropping tables does not fire the trigger).
