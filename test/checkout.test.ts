import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { setup, type Client } from "./helpers.ts";

let t: ReturnType<typeof setup>;
afterEach(() => t.cleanup());

const pid = () => (t.db.prepare("SELECT id FROM products WHERE name = 'Classic White'").get() as { id: number }).id;
const stock = (size: string) => (t.db.prepare("SELECT stock s FROM variants WHERE product_id = ? AND size = ?").get(pid(), size) as { s: number }).s;
const rows = (sql: string) => t.db.prepare(sql).all() as Record<string, any>[];
const customer = async (email = "sam@x.com") => {
  const b = t.customer();
  await b.post("/signup", { email, password: "longenough" });
  return b;
};
const add = (b: Client, size: string, quantity: string) => b.post(`/products/${pid()}/cart`, { size, quantity });
const ADDR = "1 Main St, Springfield";

test("checkout creates a Paid Order, snapshots lines, cuts stock, empties the Cart, shows the number", async () => {
  t = setup({ seeded: true });
  const b = await customer();
  const before = stock("Small");
  await add(b, "Small", "2");
  await add(b, "Large", "1");
  assert.equal((await b.get("/checkout")).status, 200);
  const res = await b.post("/checkout", { address: ADDR });
  assert.equal(res.status, 303);
  const orders = rows("SELECT id, status, address FROM orders");
  assert.equal(orders.length, 1);
  assert.equal(orders[0].status, "Paid");
  assert.equal(orders[0].address, ADDR);
  assert.equal(res.headers.get("location"), `/orders/${orders[0].id}`);
  const lines = rows("SELECT name, size, unit_price, quantity FROM order_lines ORDER BY unit_price");
  assert.deepEqual(lines.map((l) => ({ ...l })), [
    { name: "Classic White", size: "Small", unit_price: 900, quantity: 2 },
    { name: "Classic White", size: "Large", unit_price: 1300, quantity: 1 },
  ]);
  assert.equal(stock("Small"), before - 2);
  assert.equal(rows("SELECT 1 FROM cart_lines").length, 0);
  // a later price change does not touch the Order
  t.db.prepare("UPDATE variants SET price = 5000").run();
  assert.equal(rows("SELECT unit_price FROM order_lines WHERE size = 'Small'")[0].unit_price, 900);
  const page = await (await b.get(`/orders/${orders[0].id}`)).text();
  assert.ok(page.includes(`Order #${orders[0].id}`));
  assert.ok(page.includes("Total: $31.00"));
});

test("bad address, empty Cart or insufficient stock creates nothing", async () => {
  t = setup({ seeded: true });
  const b = await customer();
  assert.equal((await b.post("/checkout", { address: ADDR })).status, 400); // empty cart
  await add(b, "Small", "2");
  assert.equal((await b.post("/checkout", { address: "  " })).status, 400);
  t.db.prepare("UPDATE variants SET stock = 1 WHERE size = 'Small'").run();
  assert.equal((await b.post("/checkout", { address: ADDR })).status, 400);
  assert.equal(rows("SELECT 1 FROM orders").length, 0);
  assert.equal(rows("SELECT 1 FROM cart_lines").length, 1);
});

test("an Archived Product in the Cart cannot be bought", async () => {
  t = setup({ seeded: true });
  const b = await customer();
  await add(b, "Small", "1");
  t.db.prepare("UPDATE products SET archived = 1").run();
  assert.equal((await b.post("/checkout", { address: ADDR })).status, 400);
  assert.equal(rows("SELECT 1 FROM orders").length, 0);
});

test("visitors and Admins are refused; one Customer cannot see another's Order", async () => {
  t = setup({ seeded: true });
  assert.equal((await t.visitor().post("/checkout", { address: ADDR })).status, 401);
  const a = t.admin();
  await a.post("/login", { email: "admin@test.local", password: "test-password" });
  assert.equal((await a.post("/checkout", { address: ADDR })).status, 403);
  const b = await customer();
  await add(b, "Small", "1");
  await b.post("/checkout", { address: ADDR });
  const id = rows("SELECT id FROM orders")[0].id;
  assert.equal((await (await customer("o@x.com")).get(`/orders/${id}`)).status, 404);
});

test("refusals show a clear message and change nothing", async () => {
  t = setup({ seeded: true });
  const b = await customer();
  assert.ok((await (await b.post("/checkout", { address: ADDR })).text()).includes("Your Cart is empty."));
  await add(b, "Small", "3");
  assert.ok((await (await b.post("/checkout", {})).text()).includes("Enter a shipping address."));
  t.db.prepare("UPDATE variants SET stock = 2 WHERE size = 'Small'").run();
  const res = await b.post("/checkout", { address: ADDR });
  assert.equal(res.status, 400);
  assert.ok((await res.text()).includes("Only 2 of Classic White Small in stock."));
  assert.equal(rows("SELECT 1 FROM orders").length, 0);
  assert.equal(rows("SELECT 1 FROM order_lines").length, 0);
  assert.equal(stock("Small"), 2);
  assert.equal(rows("SELECT quantity FROM cart_lines")[0].quantity, 3);
});

test("a failing line rolls back the whole checkout", async () => {
  t = setup({ seeded: true });
  const b = await customer();
  await add(b, "Small", "1");
  await add(b, "Large", "2");
  const [small, large] = [stock("Small"), stock("Large")];
  t.db.prepare("UPDATE variants SET stock = 1 WHERE size = 'Large'").run();
  assert.equal((await b.post("/checkout", { address: ADDR })).status, 400);
  assert.equal(stock("Small"), small);
  assert.equal(stock("Large"), 1);
  assert.notEqual(large, 1);
  assert.equal(rows("SELECT 1 FROM orders").length, 0);
  assert.equal(rows("SELECT 1 FROM cart_lines").length, 2);
});

test("two Customers racing for the last unit: exactly one Order, stock never below zero", async () => {
  t = setup({ seeded: true });
  const [a, b] = [await customer("a@x.com"), await customer("b@x.com")];
  await add(a, "Small", "1");
  await add(b, "Small", "1");
  t.db.prepare("UPDATE variants SET stock = 1 WHERE size = 'Small'").run();
  const res = await Promise.all([a.post("/checkout", { address: ADDR }), b.post("/checkout", { address: ADDR })]);
  assert.deepEqual(res.map((r) => r.status).sort(), [303, 400]);
  assert.equal(rows("SELECT 1 FROM orders").length, 1);
  assert.equal(stock("Small"), 0);
});
