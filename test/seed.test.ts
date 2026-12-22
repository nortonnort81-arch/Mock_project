import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { setup } from "./helpers.ts";
import { seed } from "../src/seed.ts";

let t: ReturnType<typeof setup>;
afterEach(() => t.cleanup());

const count = (sql: string) => (t.db.prepare(sql).get() as { n: number }).n;

test("seed creates one Admin, no Customers, and is idempotent", () => {
  t = setup({ seeded: true });
  seed(t.db, { adminEmail: "admin@test.local", adminPassword: "test-password" });
  assert.equal(count("SELECT COUNT(*) n FROM users WHERE role = 'admin'"), 1);
  assert.equal(count("SELECT COUNT(*) n FROM users WHERE role = 'customer'"), 0);
  assert.equal(count("SELECT COUNT(*) n FROM products"), 6);
  assert.equal(count("SELECT COUNT(*) n FROM variants"), 18);
});

test("re-seeding with a different admin email still leaves one Admin", () => {
  t = setup({ seeded: true });
  seed(t.db, { adminEmail: "other@test.local", adminPassword: "x" });
  assert.equal(count("SELECT COUNT(*) n FROM users WHERE role = 'admin'"), 1);
});

test("the Admin password is stored hashed", () => {
  t = setup({ seeded: true });
  const row = t.db.prepare("SELECT password_hash h FROM users").get() as { h: string };
  assert.ok(!row.h.includes("test-password"));
});
