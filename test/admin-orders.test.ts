import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { setup, type Client } from "./helpers.ts";

let t: ReturnType<typeof setup>;
afterEach(() => t.cleanup());

const ADDR = "1 Main St, Springfield";
const orderIds = () => (t.db.prepare("SELECT id FROM orders ORDER BY id").all() as { id: number }[]).map((r) => r.id);
const status = (id: number) => (t.db.prepare("SELECT status FROM orders WHERE id = ?").get(id) as { status: string }).status;
const customer = async (email: string, address: string) => {
  const c = t.customer();
  await c.post("/signup", { email, password: "longenough" });
  const pid = (t.db.prepare("SELECT id FROM products WHERE name = 'Classic White'").get() as { id: number }).id;
  await c.post(`/products/${pid}/cart`, { size: "Small", quantity: "2" });
  await c.post("/checkout", { address });
  return c;
};
const admin = async (): Promise<Client> => {
  const a = t.admin();
  await a.post("/login", { email: "admin@test.local", password: "test-password" });
  return a;
};

test("Admin lists every Customer's Orders and opens one to see lines and address", async () => {
  t = setup({ seeded: true });
  await customer("a@x.com", ADDR);
  await customer("b@x.com", "B Road");
  const [first, second] = orderIds();
  const a = await admin();
  const list = await (await a.get("/admin/orders")).text();
  for (const s of ["a@x.com", "b@x.com", `/admin/orders/${first}`, `/admin/orders/${second}`, "$18.00", "Paid"]) assert.ok(list.includes(s), s);
  assert.match(list, /\d{4}-\d{2}-\d{2}/);
  const page = await (await a.get(`/admin/orders/${first}`)).text();
  for (const s of ["Classic White", "Small", "$9.00", ADDR, "a@x.com", "Paid"]) assert.ok(page.includes(s), s);
  assert.equal((await a.get("/admin/orders/9999")).status, 404);
});

test("Admin moves a Paid Order to Shipped; shipping again is refused", async () => {
  t = setup({ seeded: true });
  await customer("a@x.com", ADDR);
  const [id] = orderIds();
  const a = await admin();
  assert.equal((await a.post(`/admin/orders/${id}/ship`)).status, 303);
  assert.equal(status(id), "Shipped");
  assert.equal((await a.post(`/admin/orders/${id}/ship`)).status, 409);
  assert.equal(status(id), "Shipped");
  assert.equal((await a.post("/admin/orders/9999/ship")).status, 404);
});

test("visitors and Customers are refused the Admin Order actions", async () => {
  t = setup({ seeded: true });
  const c = await customer("a@x.com", ADDR);
  const [id] = orderIds();
  for (const [who, code] of [[t.visitor(), 401], [c, 403]] as const) {
    assert.equal((await who.get("/admin/orders")).status, code);
    assert.equal((await who.get(`/admin/orders/${id}`)).status, code);
    assert.equal((await who.post(`/admin/orders/${id}/ship`)).status, code);
  }
  assert.equal(status(id), "Paid");
});

const stock = () => (t.db.prepare("SELECT v.stock FROM variants v JOIN products p ON p.id = v.product_id WHERE p.name = 'Classic White' AND v.size = 'Small'").get() as { stock: number }).stock;

test("Admin cancels a Paid Order: restocks once, Customer sees Cancelled", async () => {
  t = setup({ seeded: true });
  const c = await customer("a@x.com", ADDR);
  const [id] = orderIds();
  const before = stock();
  const a = await admin();
  assert.equal((await a.post(`/admin/orders/${id}/cancel`)).status, 303);
  assert.equal(status(id), "Cancelled");
  assert.equal(stock(), before + 2);
  assert.ok((await (await c.get("/orders")).text()).includes("Cancelled"));
  assert.equal((await a.post(`/admin/orders/${id}/cancel`)).status, 409);
  assert.equal(stock(), before + 2);
  assert.equal((await a.post("/admin/orders/9999/cancel")).status, 404);
});

test("a Shipped Order cannot be cancelled; visitors and Customers are refused", async () => {
  t = setup({ seeded: true });
  const c = await customer("a@x.com", ADDR);
  const [id] = orderIds();
  const a = await admin();
  for (const [who, code] of [[t.visitor(), 401], [c, 403]] as const) assert.equal((await who.post(`/admin/orders/${id}/cancel`)).status, code);
  assert.equal(status(id), "Paid");
  await a.post(`/admin/orders/${id}/ship`);
  const before = stock();
  assert.equal((await a.post(`/admin/orders/${id}/cancel`)).status, 409);
  assert.equal(status(id), "Shipped");
  assert.equal(stock(), before);
});
