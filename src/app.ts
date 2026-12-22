import { randomBytes } from "node:crypto";
import type { Db } from "./db.ts";
import { readSession, sign } from "./auth.ts";
import { hashPassword, verifyPassword } from "./seed.ts";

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

const COOKIE = "HttpOnly; SameSite=Lax; Path=/";
// 303 back to the shop, setting (or clearing) the session cookie.
const home = (cookie: string, location = "/") => new Response(null, { status: 303, headers: { location, "set-cookie": cookie } });
// Path prefix -> the only role allowed. Add new Customer/Admin routes under these prefixes.
const GUARDS = [["/admin", "admin"], ["/cart", "customer"], ["/checkout", "customer"], ["/orders", "customer"]] as const;
const DUMMY_HASH = hashPassword("not-a-real-password");

const authForm = (kind: "signup" | "login", error = "", email = "") =>
  `<h1>${kind === "signup" ? "Sign up" : "Log in"}</h1>${error && `<p role="alert">${esc(error)}</p>`}<form method="post" action="/${kind}"><label>Email <input type="email" name="email" value="${esc(email)}" required autocomplete="email"></label><label>Password <input type="password" name="password" required${kind === "signup" ? ' minlength="8"' : ""} autocomplete="${kind === "signup" ? "new-password" : "current-password"}"></label><button>${kind === "signup" ? "Sign up" : "Log in"}</button></form>`;

export function createApp(db: Db, opts: { secret?: string } = {}) {
  // shortcut: sessions are stateless (no expiry, logout only clears the browser's cookie); add a sessions table to revoke.
  // shortcut: random secret per process means logins reset on restart; set SESSION_SECRET to keep them.
  const secret = opts.secret ?? process.env.SESSION_SECRET ?? randomBytes(32).toString("hex");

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
      const userId = readSession(secret, req.headers.get("cookie"));
      const user = userId && (db.prepare("SELECT id, email, role FROM users WHERE id = ?").get(userId) as { id: number; email: string; role: string } | undefined);
      // Role guard for every method, before any route runs: 401 for visitors, 403 for the wrong role.
      const need = GUARDS.find(([prefix]) => pathname === prefix || pathname.startsWith(`${prefix}/`))?.[1];
      if (need && !user) return new Response("Log in required", { status: 401 });
      if (need && user && user.role !== need) return new Response("Forbidden", { status: 403 });
      const page = (body: string, status?: number) =>
        html(`<nav>${user ? `${esc(user.email)} <form method="post" action="/logout" style="display:inline"><button>Log out</button></form>` : '<a href="/login">Log in</a> <a href="/signup">Sign up</a>'}</nav>${body}`, status);
      if (req.method === "POST" && pathname === "/signup") {
        const form = new URLSearchParams(await req.text());
        const email = (form.get("email") ?? "").trim().toLowerCase();
        const password = form.get("password") ?? "";
        if (!/^[^@\s]+@[^@\s]+$/.test(email)) return page(authForm("signup", "Enter a valid email address.", email), 400);
        if (password.length < 8) return page(authForm("signup", "Password must be at least 8 characters.", email), 400);
        if (db.prepare("SELECT 1 FROM users WHERE lower(email) = ?").get(email)) return page(authForm("signup", "That email is already registered. Try logging in.", email), 409);
        const { lastInsertRowid } = db
          .prepare("INSERT INTO users (email, password_hash, role) VALUES (?, ?, 'customer')")
          .run(email, hashPassword(password));
        return home(`session=${sign(secret, Number(lastInsertRowid))}; ${COOKIE}`);
      }
      if (req.method === "POST" && pathname === "/login") {
        const form = new URLSearchParams(await req.text());
        const row = db.prepare("SELECT id, password_hash FROM users WHERE lower(email) = ?").get((form.get("email") ?? "").trim().toLowerCase()) as { id: number; password_hash: string } | undefined;
        // Unknown emails still pay for a hash, so response time does not reveal which emails exist.
        const ok = verifyPassword(form.get("password") ?? "", row?.password_hash ?? DUMMY_HASH);
        if (!row || !ok) return page(authForm("login", "Incorrect email or password."), 401);
        const { role } = db.prepare("SELECT role FROM users WHERE id = ?").get(row.id) as { role: string };
        return home(`session=${sign(secret, row.id)}; ${COOKIE}`, role === "admin" ? "/admin" : "/");
      }
      if (req.method === "POST" && pathname === "/logout") {
        return home(`session=; ${COOKIE}; Max-Age=0`);
      }
      if (req.method === "GET" && (pathname === "/signup" || pathname === "/login")) return page(authForm(pathname.slice(1) as "signup" | "login"));
      if (req.method !== "GET") return new Response("Method not allowed", { status: 405 });
      if (pathname === "/admin") {
        const rows = (db.prepare("SELECT id, name, archived FROM products ORDER BY id").all() as { id: number; name: string; archived: number }[])
          .map((p) => `<li>${esc(p.name)}${p.archived ? " <strong>Archived</strong>" : ""}</li>`)
          .join("");
        return page(`<h1>Products</h1><ul>${rows}</ul>`);
      }
      if (pathname === "/api/products") return Response.json(listProducts());
      if (pathname === "/") {
        const items = listProducts()
          .map((p) => `<li><a href="/products/${p.id}"><img src="${esc(p.image)}" alt="" width="120" height="120"><h2>${esc(p.name)}</h2></a><p>from ${money(p.fromPrice)}</p></li>`)
          .join("");
        return page(`<h1>Mug Shop</h1><ul>${items}</ul>`);
      }
      const product = pathname.match(/^\/products\/([^/]+)$/);
      if (product) {
        const p = db.prepare("SELECT id, name, description, image FROM products WHERE id = ? AND archived = 0").get(/^\d+$/.test(product[1]) ? Number(product[1]) : -1) as ProductRow | undefined;
        if (p) {
          const variantRows = variantsOf(p.id)
            .map((v) => `<label class="${v.stock ? "" : "soldout"}"><input type="radio" name="size" value="${esc(v.size)}"${v.stock ? "" : " disabled"}> <span>${esc(v.size)}</span> <span>${money(v.price)}</span>${v.stock ? "" : " <strong>Sold out</strong>"}</label>`)
            .join("");
          return page(`<p><a href="/">&larr; Mug Shop</a></p><h1>${esc(p.name)}</h1><img src="${esc(p.image)}" alt="${esc(p.name)}" width="240" height="240"><p>${esc(p.description)}</p><form>${variantRows}</form>`);
        }
        return page("<h1>Product not found</h1><p><a href=\"/\">Back to the shop</a></p>", 404);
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
