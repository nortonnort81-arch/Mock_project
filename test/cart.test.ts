import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { setup, type Client } from "./helpers.ts";

let t: ReturnType<typeof setup>;
afterEach(() => t.cleanup());

const pid = () => (t.db.prepare("SELECT id FROM products WHERE name = 'Classic White'").get() as { id: number }).id;
const signup = async (email = "sam@x.com") => {
  const b = t.customer();
  await b.post("/signup", { email, password: "longenough" });
  return b;
};
const add = (b: Client, size: string, quantity: string) => b.post(`/products/${pid()}/cart`, { size, quantity });
const text = async (b: Client) => (await (await b.get("/cart")).text()).replace(/<[^>]*>/g, " ").replace(/\s+/g, " ");
const variantId = (size: string) => (t.db.prepare("SELECT id FROM variants WHERE product_id = ? AND size = ?").get(pid(), size) as { id: number }).id;
const count = () => (t.db.prepare("SELECT count(*) n FROM cart_lines").get() as { n: number }).n;
const qtyOf = (id: number) => (t.db.prepare("SELECT quantity q FROM cart_lines WHERE variant_id = ?").get(id) as { q: number }).q;

test("a visitor who adds is sent to log in or sign up, then returned to the Product", async () => {
  t = setup({ seeded: true });
  const res = await add(t.visitor(), "Small", "1");
  const back = `/products/${pid()}`;
  const q = `?next=${encodeURIComponent(back)}`;
  assert.equal(res.status, 303);
  assert.equal(res.headers.get("location"), `/login${q}`);
  assert.ok((await (await t.visitor().get(`/login${q}`)).text()).includes(`/signup${q}`));
  const up = await t.visitor().post(`/signup${q}`, { email: "new@x.com", password: "longenough" });
  assert.equal(up.headers.get("location"), back);
  const login = await t.visitor().post(`/login${q}`, { email: "new@x.com", password: "longenough" });
  assert.equal(login.headers.get("location"), back);
  const evil = await t.visitor().post("/login?next=//evil.com", { email: "new@x.com", password: "longenough" });
  assert.equal(evil.headers.get("location"), "/");
  const ctl = await t.visitor().post("/login?next=/x%0d%0aSet-Cookie:a=b", { email: "new@x.com", password: "longenough" });
  assert.equal(ctl.headers.get("location"), "/");
});

test("Customer adds, same Variant merges, Cart shows lines and total", async () => {
  t = setup({ seeded: true });
  const b = await signup();
  assert.equal((await add(b, "Small", "2")).status, 303);
  await add(b, "Small", "3");
  await add(b, "Large", "1");
  const c = await text(b);
  assert.ok(c.includes("Classic White Small $9.00"));
  assert.ok(c.includes("Classic White Large $13.00"));
  assert.equal(count(), 2);
  assert.equal(qtyOf(variantId("Small")), 5);
  assert.ok(c.includes("Total: $58.00")); // 5*9 + 13
});

test("quantity below 1, above 10, non-numeric, above stock, or merged above 10 is rejected with a message", async () => {
  t = setup({ seeded: true });
  const b = await signup();
  for (const q of ["0", "11", "-1", "abc", "1.5", ""]) {
    const res = await add(b, "Small", q);
    assert.equal(res.status, 400, q);
    assert.ok((await res.text()).includes('role="alert"'));
  }
  t.db.prepare("UPDATE variants SET stock = 3 WHERE id = ?").run(variantId("Medium"));
  const res = await add(b, "Medium", "4");
  assert.equal(res.status, 400);
  assert.ok((await res.text()).includes("Only 3 in stock"));
  await add(b, "Small", "8");
  assert.equal((await add(b, "Small", "3")).status, 400);
  assert.equal(qtyOf(variantId("Small")), 8);
});

test("a sold-out Variant cannot be added", async () => {
  t = setup({ seeded: true });
  t.db.prepare("UPDATE variants SET stock = 0 WHERE id = ?").run(variantId("Small"));
  const b = await signup();
  const res = await add(b, "Small", "1");
  assert.equal(res.status, 400);
  assert.ok((await res.text()).includes("Sold out"));
  assert.equal(count(), 0);
});

test("a Customer changes a line's quantity within the limits and removes a line", async () => {
  t = setup({ seeded: true });
  const b = await signup();
  await add(b, "Small", "2");
  const id = variantId("Small");
  const variant = String(id);
  assert.equal((await b.post("/cart/update", { variant, quantity: "7" })).status, 303);
  assert.ok((await text(b)).includes("Total: $63.00"));
  for (const quantity of ["0", "11", "x"]) assert.equal((await b.post("/cart/update", { variant, quantity })).status, 400, quantity);
  t.db.prepare("UPDATE variants SET stock = 4 WHERE id = ?").run(id);
  assert.equal((await b.post("/cart/update", { variant, quantity: "8" })).status, 400); // raising above stock
  assert.equal((await b.post("/cart/update", { variant, quantity: "5" })).status, 303); // lowering still allowed
  await b.post("/cart/remove", { variant });
  assert.ok((await text(b)).includes("Your Cart is empty"));
});

test("the Cart survives log out and in, and shows on another device", async () => {
  t = setup({ seeded: true });
  const b = await signup();
  await add(b, "Medium", "2");
  await b.post("/logout");
  const other = t.customer();
  await other.post("/login", { email: "sam@x.com", password: "longenough" });
  assert.ok((await text(other)).includes("Classic White Medium $11.00"));
});

test("an Admin cannot add to a Cart", async () => {
  t = setup({ seeded: true });
  const a = t.admin();
  await a.post("/login", { email: "admin@test.local", password: "test-password" });
  assert.equal((await add(a, "Small", "1")).status, 403);
  assert.equal(count(), 0);
});

test("a Customer only sees and changes their own Cart", async () => {
  t = setup({ seeded: true });
  const a = await signup("a@x.com");
  const b = await signup("b@x.com");
  await add(a, "Small", "2");
  assert.ok((await text(b)).includes("Your Cart is empty"));
  const variant = String(variantId("Small"));
  assert.equal((await b.post("/cart/update", { variant, quantity: "9" })).status, 404);
  await b.post("/cart/remove", { variant });
  assert.equal(qtyOf(variantId("Small")), 2);
});
