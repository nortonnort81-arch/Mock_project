import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { setup } from "./helpers.ts";

let t: ReturnType<typeof setup>;
afterEach(() => t.cleanup());

const idOf = (name: string) => (t.db.prepare("SELECT id FROM products WHERE name = ?").get(name) as { id: number }).id;

test("Product page shows name, description, image and the three Variants with their prices", async () => {
  t = setup({ seeded: true });
  const res = await t.visitor().get(`/products/${idOf("Classic White")}`);
  assert.equal(res.status, 200);
  const html = await res.text();
  const text = html.replace(/<[^>]*>/g, "").replace(/\s+/g, " ");
  assert.ok(html.includes("Classic White"));
  assert.ok(html.includes("A plain white ceramic mug."));
  assert.ok(html.includes('<img src="/images/classic-white.svg"'));
  // Seed prices: base $9.00, +$2.00 per size step.
  for (const [size, price] of [["Small", "$9.00"], ["Medium", "$11.00"], ["Large", "$13.00"]]) {
    assert.ok(text.includes(`${size} ${price}`), `${size} ${price}`);
  }
  assert.ok(html.includes('name="viewport"'));
});

test("a sold-out Variant is marked and cannot be selected; in-stock Variants can", async () => {
  t = setup({ seeded: true });
  const id = idOf("Classic White");
  t.db.prepare("UPDATE variants SET stock = 0 WHERE product_id = ? AND size = 'Medium'").run(id);
  const html = await (await t.visitor().get(`/products/${id}`)).text();
  const radios = html.match(/<input type="radio"[^>]*>/g)!;
  assert.equal(radios.length, 3);
  assert.equal(radios.filter((r) => r.includes("disabled")).length, 1);
  assert.ok(radios.find((r) => r.includes('value="Medium"'))!.includes("disabled"));
  assert.ok(html.includes("Sold out"));
});

test("an Archived Product's page is not shown to a visitor", async () => {
  t = setup({ seeded: true });
  const id = idOf("Classic White");
  t.db.prepare("UPDATE products SET archived = 1 WHERE id = ?").run(id);
  const res = await t.visitor().get(`/products/${id}`);
  assert.equal(res.status, 404);
  assert.ok(!(await res.text()).includes("Classic White"));
});

test("a Product that does not exist gives a clear not-found page", async () => {
  t = setup({ seeded: true });
  for (const path of ["/products/9999", "/products/abc", "/products/1e0", "/products/0x1"]) {
    const res = await t.visitor().get(path);
    assert.equal(res.status, 404);
    assert.ok((await res.text()).includes("Product not found"));
  }
});

test("the shop list links each Product to its page", async () => {
  t = setup({ seeded: true });
  const html = await (await t.visitor().get("/")).text();
  assert.ok(html.includes(`href="/products/${idOf("Classic White")}"`));
});
