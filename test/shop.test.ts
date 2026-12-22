import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { setup } from "./helpers.ts";

let t: ReturnType<typeof setup>;
afterEach(() => t.cleanup());

type Listed = { name: string; image: string; fromPrice: number; variants: { size: string; price: number; stock: number }[] };

test("visitor sees the six seeded Products with name, image and from-price", async () => {
  t = setup({ seeded: true });
  const products: Listed[] = await (await t.visitor().get("/api/products")).json();
  assert.equal(products.length, 6);
  for (const p of products) {
    assert.ok(p.name && p.image);
    assert.equal(p.fromPrice, Math.min(...p.variants.map((v) => v.price)));
  }
});

test("every seeded Product has Small, Medium and Large Variants with price and stock", async () => {
  t = setup({ seeded: true });
  const products: Listed[] = await (await t.visitor().get("/api/products")).json();
  for (const p of products) {
    assert.deepEqual(p.variants.map((v) => v.size), ["Small", "Medium", "Large"]);
    for (const v of p.variants) assert.ok(v.price > 0 && v.stock > 0);
  }
});

test("an Archived Product does not appear in the shop list", async () => {
  t = setup({ seeded: true });
  t.db.exec("UPDATE products SET archived = 1 WHERE name = 'Classic White'");
  const products: Listed[] = await (await t.visitor().get("/api/products")).json();
  assert.equal(products.length, 5);
  assert.ok(!products.some((p) => p.name === "Classic White"));
  assert.ok(!(await (await t.visitor().get("/")).text()).includes("Classic White"));
});

test("the shop page renders each Product's name and from-price", async () => {
  t = setup({ seeded: true });
  const html = await (await t.visitor().get("/")).text();
  const products: Listed[] = await (await t.visitor().get("/api/products")).json();
  for (const p of products) {
    assert.ok(html.includes(p.name));
    assert.ok(html.includes(`<img src="${p.image}"`));
    assert.ok(html.includes(`from $${(p.fromPrice / 100).toFixed(2)}`));
  }
});
