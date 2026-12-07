// Resets microservice runtime configs back to healthy defaults.
// Usage (from repo root): node scripts/reset-sandbox.js
import { resetAllFaults } from './inject-fault.js';

resetAllFaults().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
