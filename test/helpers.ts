import { openDb } from "../src/db.ts";
import { createApp } from "../src/app.ts";
import { seed } from "../src/seed.ts";

export type Client = { get(path: string): Promise<Response> };

// Fresh real SQLite database per test (in-memory, so nothing to clean up); never mocked.
export function setup(opts: { seeded?: boolean } = {}) {
  const db = openDb(":memory:");
  if (opts.seeded) seed(db, { adminEmail: "admin@test.local", adminPassword: "test-password" });
  const app = createApp(db);
  const client: Client = { get: (path) => app.fetch(new Request(`http://shop.test${path}`)) };
  return {
    db,
    // Auth does not exist yet; these three are the single place that will gain login when it does.
    visitor: () => client,
    customer: () => client,
    admin: () => client,
    cleanup: () => db.close(),
  };
}
