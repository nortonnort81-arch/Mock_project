import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { setup } from "./helpers.ts";

let t: ReturnType<typeof setup>;
afterEach(() => t.cleanup());

type Role = "visitor" | "customer" | "admin";
const who = async (role: Role) => {
  const b = t.visitor();
  if (role === "customer") await b.post("/signup", { email: `sam${Math.random()}@x.com`, password: "longenough" });
  if (role === "admin") await b.post("/login", { email: "admin@test.local", password: "test-password" });
  return b;
};

// Every guarded action (GET page and POST action) and the only role allowed to use it.
const GUARDED: [string, "GET" | "POST", Role][] = [
  ["/admin", "GET", "admin"],
  ["/admin/products", "POST", "admin"],
  ["/cart", "GET", "customer"],
  ["/cart/add", "POST", "customer"],
  ["/checkout", "POST", "customer"],
  ["/orders", "GET", "customer"],
];

test("every role against every guarded action: only the owning role gets through", async () => {
  t = setup({ seeded: true });
  for (const role of ["visitor", "customer", "admin"] as Role[]) {
    for (const [path, method, allowed] of GUARDED) {
      const b = await who(role);
      const res = method === "GET" ? await b.get(path) : await b.post(path);
      const refused = res.status === 401 || res.status === 403;
      assert.equal(refused, role !== allowed, `${role} ${method} ${path} -> ${res.status}`);
    }
  }
});

test("the Admin logs in and lands on the admin Product list, Archived Products included", async () => {
  t = setup({ seeded: true });
  t.db.prepare("UPDATE products SET archived = 1 WHERE name = 'Rose Pink'").run();
  const b = t.visitor();
  const res = await b.post("/login", { email: "admin@test.local", password: "test-password" });
  assert.equal(res.status, 303);
  assert.equal(res.headers.get("location"), "/admin");
  const html = await (await b.get("/admin")).text();
  assert.ok(html.includes("Classic White") && html.includes("Rose Pink"));
  assert.ok(html.includes("Archived"));
});

test("a Customer logging in lands on the shop", async () => {
  t = setup({ seeded: true });
  await t.visitor().post("/signup", { email: "sam@x.com", password: "longenough" });
  const res = await t.visitor().post("/login", { email: "sam@x.com", password: "longenough" });
  assert.equal(res.headers.get("location"), "/");
});

test("visitors can still read the shop", async () => {
  t = setup({ seeded: true });
  for (const path of ["/", "/products/1", "/api/products"]) assert.equal((await t.visitor().get(path)).status, 200, path);
});
