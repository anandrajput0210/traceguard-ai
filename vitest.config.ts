import { defineConfig } from 'vitest/config';

// The integration tests talk to a real Postgres (docker, port 5433) and can be slow when the sandbox is also running.
export default defineConfig({
  test: { testTimeout: 30_000, hookTimeout: 60_000 },
});
