import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { setup, type Client } from "./helpers.ts";

let t: ReturnType<typeof setup>;
afterEach(() => t.cleanup());

const login = async (b: Client, email: string, password: string) => (await b.post("/login", { email, password }), b);
const admin = () => login(t.admin(), "admin@test.local", "test-password");
const customer = async () => {
  const c = t.customer();
  await c.post("/signup", { email: "c@x.com", password: "longenough" });
  return c;
};
const pid = (name = "Classic White") => (t.db.prepare("SELECT id FROM products WHERE name = ?").get(name) as { id: number }).id;

test("archiving hides the Product from visitors; restoring brings it back; Admin list marks it", async () => {
  t = setup({ seeded: true });
  const id = pid();
  const a = await admin();
  assert.equal((await a.post(`/admin/products/${id}/archive`)).status, 303);
  const v = t.visitor();
  assert.ok(!(await (await v.get("/")).text()).includes("Classic White"));
  assert.equal((await v.get(`/products/${id}`)).status, 404);
  assert.match(await (await a.get("/admin")).text(), /Classic White[^<]*<strong>Archived<\/strong>/);
  assert.equal((await a.post(`/admin/products/${id}/restore`)).status, 303);
  assert.ok((await (await v.get("/")).text()).includes("Classic White"));
  assert.equal((await v.get(`/products/${id}`)).status, 200);
});

test("old Orders keep showing an archived Product", async () => {
  t = setup({ seeded: true });
  const c = await customer();
  await c.post(`/products/${pid()}/cart`, { size: "Small", quantity: "1" });
  const order = (await c.post("/checkout", { address: "1 Main St" })).headers.get("location")!;
  await (await admin()).post(`/admin/products/${pid()}/archive`);
  assert.ok((await (await c.get(order)).text()).includes("Classic White"));
  assert.ok((await (await c.get("/orders")).text()).includes("Order #1"));
});

test("Cart shows an archived line as no longer available and checkout is refused until it is removed", async () => {
  t = setup({ seeded: true });
  const c = await customer();
  await c.post(`/products/${pid()}/cart`, { size: "Small", quantity: "1" });
  await (await admin()).post(`/admin/products/${pid()}/archive`);
  assert.match(await (await c.get("/cart")).text(), /no longer available/i);
  const res = await c.post("/checkout", { address: "1 Main St" });
  assert.equal(res.status, 400);
  assert.match(await res.text(), /no longer available/i);
  const variant = (t.db.prepare("SELECT id FROM variants WHERE product_id = ? AND size = 'Small'").get(pid()) as { id: number }).id;
  await c.post("/cart/remove", { variant: String(variant) });
  await c.post(`/products/${pid("Midnight Black")}/cart`, { size: "Small", quantity: "1" });
  assert.equal((await c.post("/checkout", { address: "1 Main St" })).status, 303);
});

test("visitors and Customers cannot archive or restore", async () => {
  t = setup({ seeded: true });
  const c = await customer();
  for (const [b, want] of [[t.visitor(), 401], [c, 403]] as [Client, number][])
    for (const act of ["archive", "restore"]) assert.equal((await b.post(`/admin/products/${pid()}/${act}`)).status, want);
  assert.equal((t.db.prepare("SELECT archived FROM products WHERE id = ?").get(pid()) as { archived: number }).archived, 0);
});
