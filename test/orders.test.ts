import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { setup, type Client } from "./helpers.ts";

let t: ReturnType<typeof setup>;
afterEach(() => t.cleanup());

const rows = (sql: string) => t.db.prepare(sql).all() as Record<string, any>[];
const ADDR = "1 Main St, Springfield";
const buy = async (b: Client, size: string, quantity: string, address: string) => {
  const pid = (rows("SELECT id FROM products WHERE name = 'Classic White'")[0] as { id: number }).id;
  await b.post(`/products/${pid}/cart`, { size, quantity });
  await b.post("/checkout", { address });
};
const customer = async (email: string) => {
  const b = t.customer();
  await b.post("/signup", { email, password: "longenough" });
  return b;
};

test("My Orders lists own Orders newest first; Order page shows lines, address, status; others are hidden", async () => {
  t = setup({ seeded: true });
  const a = await customer("a@x.com");
  const b = await customer("b@x.com");
  await buy(a, "Small", "2", ADDR);
  await buy(a, "Large", "1", "2 Side St");
  await buy(b, "Small", "1", "B Road");
  const [first, second, theirs] = rows("SELECT id FROM orders ORDER BY id").map((r) => r.id);
  t.db.prepare("UPDATE orders SET status = 'Shipped' WHERE id = ?").run(first);
  const list = await (await a.get("/orders")).text();
  assert.ok(list.indexOf(`/orders/${second}`) < list.indexOf(`/orders/${first}`), "newest first");
  assert.ok(!list.includes(`/orders/${theirs}`));
  assert.ok(list.includes("$18.00") && list.includes("$13.00") && list.includes("Shipped") && list.includes("Paid"));
  assert.match(list, /\d{4}-\d{2}-\d{2}/);
  const page = await (await a.get(`/orders/${first}`)).text();
  for (const s of ["Classic White", "Small", "$9.00", ADDR, "Shipped"]) assert.ok(page.includes(s), s);
  assert.equal((await a.get(`/orders/${theirs}`)).status, 404);
});

test("visitors and Admins are refused My Orders", async () => {
  t = setup({ seeded: true });
  assert.equal((await t.visitor().get("/orders")).status, 401);
  const ad = t.admin();
  await ad.post("/login", { email: "admin@test.local", password: "test-password" });
  assert.equal((await ad.get("/orders")).status, 403);
});
