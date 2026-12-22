import { openDb } from "../src/db.ts";
import { createApp } from "../src/app.ts";
import { seed } from "../src/seed.ts";

export type Client = {
  get(path: string): Promise<Response>;
  post(path: string, form?: Record<string, string>): Promise<Response>;
  jar: Map<string, string>; // this browser's cookies; tests tamper with it to forge a session
};

// Fresh real SQLite database per test (in-memory, so nothing to clean up); never mocked.
export function setup(opts: { seeded?: boolean } = {}) {
  const db = openDb(":memory:");
  if (opts.seeded) seed(db, { adminEmail: "admin@test.local", adminPassword: "test-password" });
  const app = createApp(db, { secret: "test-secret" });

  // One browser: keeps cookies between requests, like a real visitor.
  const newClient = (): Client => {
    const jar = new Map<string, string>();
    const send = async (path: string, init: RequestInit = {}) => {
      const cookie = [...jar].map(([k, v]) => `${k}=${v}`).join("; ");
      const res = await app.fetch(new Request(`http://shop.test${path}`, { ...init, headers: { ...(cookie && { cookie }), ...(init.body && { "content-type": "application/x-www-form-urlencoded" }) } }));
      for (const c of res.headers.getSetCookie()) {
        const [pair, ...attrs] = c.split(/;\s*/);
        const [k, v] = [pair.slice(0, pair.indexOf("=")), pair.slice(pair.indexOf("=") + 1)];
        if (v === "" || attrs.includes("Max-Age=0")) jar.delete(k);
        else jar.set(k, v);
      }
      return res;
    };
    return {
      jar,
      get: (path) => send(path),
      post: (path, form = {}) => send(path, { method: "POST", body: new URLSearchParams(form).toString() }),
    };
  };

  return {
    db,
    // Each call is a new browser with its own cookies, not yet logged in. Log in explicitly (POST /login);
    // once role guards exist (#5), customer()/admin() are the one place that should do it for you.
    visitor: newClient,
    customer: newClient,
    admin: newClient,
    cleanup: () => db.close(),
  };
}
