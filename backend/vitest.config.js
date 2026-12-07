import { defineConfig } from 'vitest/config';

// Integration tests talk to local Postgres (Docker port 5433) and may run alongside microservices.
export default defineConfig({
  test: {
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
