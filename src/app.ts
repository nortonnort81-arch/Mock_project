import type { Db } from "./db.ts";

type Row = { id: number; name: string; image: string };
type ProductRow = Row & { description: string };
type VariantRow = { size: string; price: number; stock: number };

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const money = (cents: number) => `$${(cents / 100).toFixed(2)}`;
const SWATCH = ["#f5f5f0", "#222", "#2f6b3f", "#e8782a", "#2f6fa8", "#e58fa5"];

const html = (body: string, status = 200) =>
  new Response(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Mug Shop</title><style>body{font-family:system-ui,sans-serif;max-width:40rem;margin:0 auto;padding:1rem}img{max-width:100%;height:auto}label{display:block;padding:.75rem;border:1px solid #ccc;border-radius:.5rem;margin:.5rem 0}.soldout{color:#888;background:#f3f3f3}</style>${body}</html>`, {
    status,
    headers: { "content-type": "text/html; charset=utf-8" },
  });

export function createApp(db: Db) {
  const variantsOf = (id: number) =>
    db
      .prepare("SELECT size, price, stock FROM variants WHERE product_id = ? ORDER BY CASE size WHEN 'Small' THEN 1 WHEN 'Medium' THEN 2 ELSE 3 END")
      .all(id) as VariantRow[];

  const listProducts = () =>
    (db.prepare("SELECT id, name, image FROM products WHERE archived = 0 ORDER BY id").all() as Row[]).map((p) => {
      const variants = variantsOf(p.id);
      return { id: p.id, name: p.name, image: p.image, fromPrice: Math.min(...variants.map((v) => v.price)), variants };
    });

  return {
    async fetch(req: Request): Promise<Response> {
      const { pathname } = new URL(req.url);
      if (req.method !== "GET") return new Response("Method not allowed", { status: 405 });
      if (pathname === "/api/products") return Response.json(listProducts());
      if (pathname === "/") {
        const items = listProducts()
          .map((p) => `<li><a href="/products/${p.id}"><img src="${esc(p.image)}" alt="" width="120" height="120"><h2>${esc(p.name)}</h2></a><p>from ${money(p.fromPrice)}</p></li>`)
          .join("");
        return new Response(`<!doctype html><html lang="en"><meta charset="utf-8"><title>Mug Shop</title><h1>Mug Shop</h1><ul>${items}</ul></html>`, {
          headers: { "content-type": "text/html; charset=utf-8" },
        });
      }
      const page = pathname.match(/^\/products\/([^/]+)$/);
      if (page) {
        const p = db.prepare("SELECT id, name, description, image FROM products WHERE id = ? AND archived = 0").get(Number(page[1])) as ProductRow | undefined;
        if (p) {
          const options = variantsOf(p.id)
            .map((v) => `<label class="${v.stock ? "" : "soldout"}"><input type="radio" name="size" value="${v.size}"${v.stock ? "" : " disabled"}> <span>${v.size}</span> <span>${money(v.price)}</span>${v.stock ? "" : " <strong>Sold out</strong>"}</label>`)
            .join("");
          return html(`<p><a href="/">&larr; Mug Shop</a></p><h1>${esc(p.name)}</h1><img src="${esc(p.image)}" alt="${esc(p.name)}" width="240" height="240"><p>${esc(p.description)}</p><form>${options}</form>`);
        }
        return html("<h1>Product not found</h1><p><a href=\"/\">Back to the shop</a></p>", 404);
      }
      // Placeholder mug image, coloured by product position.
      const img = pathname.match(/^\/images\/([a-z-]+)\.svg$/);
      if (img) {
        const row = db.prepare("SELECT id FROM products WHERE image = ?").get(pathname) as { id: number } | undefined;
        if (row) {
          const fill = SWATCH[(row.id - 1) % SWATCH.length];
          return new Response(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120"><rect x="25" y="35" width="55" height="60" rx="8" fill="${fill}" stroke="#555"/><path d="M80 50h12a10 10 0 010 25H80" fill="none" stroke="#555" stroke-width="5"/></svg>`, {
            headers: { "content-type": "image/svg+xml" },
          });
        }
      }
      return new Response("Not found", { status: 404 });
    },
  };
}
