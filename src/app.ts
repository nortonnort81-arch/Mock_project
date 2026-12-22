import type { Db } from "./db.ts";

type Row = { id: number; name: string; image: string };
type VariantRow = { size: string; price: number; stock: number };

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const money = (cents: number) => `$${(cents / 100).toFixed(2)}`;
const SWATCH = ["#f5f5f0", "#222", "#2f6b3f", "#e8782a", "#2f6fa8", "#e58fa5"];

export function createApp(db: Db) {
  const listProducts = () =>
    (db.prepare("SELECT id, name, image FROM products WHERE archived = 0 ORDER BY id").all() as Row[]).map((p) => {
      const variants = db
        .prepare("SELECT size, price, stock FROM variants WHERE product_id = ? ORDER BY CASE size WHEN 'Small' THEN 1 WHEN 'Medium' THEN 2 ELSE 3 END")
        .all(p.id) as VariantRow[];
      return { name: p.name, image: p.image, fromPrice: Math.min(...variants.map((v) => v.price)), variants };
    });

  return {
    async fetch(req: Request): Promise<Response> {
      const { pathname } = new URL(req.url);
      if (req.method !== "GET") return new Response("Method not allowed", { status: 405 });
      if (pathname === "/api/products") return Response.json(listProducts());
      if (pathname === "/") {
        const items = listProducts()
          .map((p) => `<li><img src="${esc(p.image)}" alt="" width="120" height="120"><h2>${esc(p.name)}</h2><p>from ${money(p.fromPrice)}</p></li>`)
          .join("");
        return new Response(`<!doctype html><html lang="en"><meta charset="utf-8"><title>Mug Shop</title><h1>Mug Shop</h1><ul>${items}</ul></html>`, {
          headers: { "content-type": "text/html; charset=utf-8" },
        });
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
