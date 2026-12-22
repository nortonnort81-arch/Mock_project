import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { setup, type Client } from "./helpers.ts";

let t: ReturnType<typeof setup>;
afterEach(() => t.cleanup());

const admin = async () => {
  const b = t.admin();
  await b.post("/login", { email: "admin@test.local", password: "test-password" });
  return b;
};
const form = (o: Record<string, string> = {}) => ({
  name: "Blue Mug", description: "A blue mug", image: "https://img.test/blue.png",
  price_Small: "8.50", stock_Small: "5", price_Medium: "10", stock_Medium: "0", price_Large: "12.25", stock_Large: "3", ...o,
});
const variants = () => t.db.prepare("SELECT size, price, stock FROM variants v JOIN products p ON p.id = v.product_id WHERE p.name = 'Blue Mug' ORDER BY v.id").all();

test("Admin creates a Product with three Variants and it shows in the shop", async () => {
  t = setup({ seeded: true });
  const a = await admin();
  const res = await a.post("/admin/products", form());
  assert.equal(res.status, 303);
  assert.deepEqual(variants().map((v) => ({ ...v })), [
    { size: "Small", price: 850, stock: 5 }, { size: "Medium", price: 1000, stock: 0 }, { size: "Large", price: 1225, stock: 3 },
  ]);
  const shop = await (await t.visitor().get("/")).text();
  assert.ok(shop.includes("Blue Mug") && shop.includes("from $8.50") && shop.includes("https://img.test/blue.png"));
});

test("Admin edits Product details and Variant price and stock", async () => {
  t = setup({ seeded: true });
  const a = await admin();
  await a.post("/admin/products", form());
  const id = (t.db.prepare("SELECT id FROM products WHERE name = 'Blue Mug'").get() as { id: number }).id;
  assert.equal((await a.get(`/admin/products/${id}`)).status, 200);
  await a.post(`/admin/products/${id}`, form({ name: "Navy Mug", description: "Darker", price_Large: "20", stock_Large: "9" }));
  const page = await (await t.visitor().get(`/products/${id}`)).text();
  assert.ok(page.includes("Navy Mug") && page.includes("Darker") && page.includes("$20.00"));
  assert.deepEqual({ ...(t.db.prepare("SELECT price, stock FROM variants WHERE product_id = ? AND size = 'Large'").get(id) as object) }, { price: 2000, stock: 9 });
});

test("bad price, stock or missing text is rejected with a message and changes nothing", async () => {
  t = setup({ seeded: true });
  const a = await admin();
  const count = () => (t.db.prepare("SELECT count(*) n FROM products").get() as { n: number }).n;
  const before = count();
  const bads: [Record<string, string>, RegExp][] = [
    [{ price_Small: "0" }, /price/i], [{ price_Medium: "-3" }, /price/i], [{ price_Large: "abc" }, /price/i],
    [{ stock_Small: "-1" }, /stock/i], [{ stock_Large: "1.5" }, /stock/i], [{ name: " " }, /name/i],
  ];
  for (const [bad, msg] of bads) {
    const res = await a.post("/admin/products", form(bad));
    assert.equal(res.status, 400);
    assert.match(await res.text(), msg);
  }
  assert.equal((await a.post("/admin/products", form({ name: "Classic White" }))).status, 400);
  assert.equal(count(), before);
});

test("visitors and Customers are refused", async () => {
  t = setup({ seeded: true });
  const c = t.customer();
  await c.post("/signup", { email: "c@x.com", password: "longenough" });
  for (const [b, want] of [[t.visitor(), 401], [c, 403]] as [Client, number][]) {
    assert.equal((await b.post("/admin/products", form())).status, want);
    assert.equal((await b.post("/admin/products/1", form({ name: "Hacked" }))).status, want);
    assert.equal((await b.get("/admin/products/new")).status, want);
  }
  assert.equal(variants().length, 0);
});
