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
const home = (cookie: string, location = "/") => new Response(null, { status: 303, headers: { location, ...(cookie && { "set-cookie": cookie }) } });
// Path prefix -> the only role allowed. Add new Customer/Admin routes under these prefixes.
const GUARDS = [["/admin", "admin"], ["/cart", "customer"], ["/checkout", "customer"], ["/orders", "customer"]] as const;
const MAX_QTY = 10;
const SIZES = ["Small", "Medium", "Large"];
const limitError = (qty: number, stock: number) =>
  !Number.isInteger(qty) || qty < 1 || qty > MAX_QTY ? `Quantity must be a whole number from 1 to ${MAX_QTY}.` : stock < 1 ? "Sold out." : qty > stock ? `Only ${stock} in stock.` : "";
const DUMMY_HASH = hashPassword("not-a-real-password");

// Only same-site paths, so ?next= cannot send people to another site.
const safeNext = (v: string | null) => (v && /^\/(?![/\\])[^\x00-\x1f]*$/.test(v) ? v : "/");
const authForm = (kind: "signup" | "login", error = "", email = "", next = "/") =>
  `<h1>${kind === "signup" ? "Sign up" : "Log in"}</h1>${error && `<p role="alert">${esc(error)}</p>`}<form method="post" action="/${kind}?next=${encodeURIComponent(next)}"><label>Email <input type="email" name="email" value="${esc(email)}" required autocomplete="email"></label><label>Password <input type="password" name="password" required${kind === "signup" ? ' minlength="8"' : ""} autocomplete="${kind === "signup" ? "new-password" : "current-password"}"></label><button>${kind === "signup" ? "Sign up" : "Log in"}</button></form><p><a href="/${kind === "signup" ? "login" : "signup"}?next=${encodeURIComponent(next)}">${kind === "signup" ? "Log in" : "Sign up"} instead</a></p>`;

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
      const { pathname, searchParams } = new URL(req.url);
      const next = safeNext(searchParams.get("next"));
      const userId = readSession(secret, req.headers.get("cookie"));
      const user = userId ? (db.prepare("SELECT id, email, role FROM users WHERE id = ?").get(userId) as { id: number; email: string; role: string } | undefined) : undefined;
      // Role guard for every method, before any route runs: 401 for visitors, 403 for the wrong role.
      const requiredRole = GUARDS.find(([prefix]) => pathname === prefix || pathname.startsWith(`${prefix}/`))?.[1];
      if (requiredRole && !user) return new Response("Log in required", { status: 401 });
      if (requiredRole && user && user.role !== requiredRole) return new Response("Forbidden", { status: 403 });
      const page = (body: string, status?: number) =>
        html(`<nav>${user ? `${esc(user.email)} <form method="post" action="/logout" style="display:inline"><button>Log out</button></form>` : '<a href="/login">Log in</a> <a href="/signup">Sign up</a>'}</nav>${body}`, status);
      const addTo = pathname.match(/^\/products\/([^/]+)\/cart$/);
      const findProduct = (raw: string) =>
        db.prepare("SELECT id, name, description, image FROM products WHERE id = ? AND archived = 0").get(/^\d+$/.test(raw) ? Number(raw) : -1) as ProductRow | undefined;
      const notFound = () => page('<h1>Product not found</h1><p><a href="/">Back to the shop</a></p>', 404);
      const productPage = (p: ProductRow, error = "", status = 200) => {
        const variantRows = variantsOf(p.id)
          .map((v) => `<label class="${v.stock ? "" : "soldout"}"><input type="radio" name="size" value="${esc(v.size)}"${v.stock ? "" : " disabled"}> <span>${esc(v.size)}</span> <span>${money(v.price)}</span>${v.stock ? "" : " <strong>Sold out</strong>"}</label>`)
          .join("");
        return page(`<p><a href="/">&larr; Mug Shop</a></p><h1>${esc(p.name)}</h1><img src="${esc(p.image)}" alt="${esc(p.name)}" width="240" height="240"><p>${esc(p.description)}</p>${error && `<p role="alert">${esc(error)}</p>`}<form method="post" action="/products/${p.id}/cart">${variantRows}<label>Quantity <input type="number" name="quantity" value="1" min="1" max="${MAX_QTY}" required></label><button>Add to Cart</button></form>`, status);
      };
      const cartPage = (error = "", status = 200) => {
        const lines = db
          .prepare("SELECT v.id, p.name, v.size, v.price, v.stock, p.archived gone, c.quantity FROM cart_lines c JOIN variants v ON v.id = c.variant_id JOIN products p ON p.id = v.product_id WHERE c.user_id = ? ORDER BY c.rowid")
          .all(user!.id) as { id: number; name: string; size: string; price: number; stock: number; gone: number; quantity: number }[];
        const rows = lines
          .map((l) => `<li>${esc(l.name)} ${esc(l.size)} ${l.gone ? "<strong>no longer available</strong>" : `${money(l.price)} <form method="post" action="/cart/update" style="display:inline"><input type="hidden" name="variant" value="${l.id}"><input type="number" name="quantity" value="${l.quantity}" min="1" max="${MAX_QTY}" required aria-label="Quantity"><button>Update</button></form>`} <form method="post" action="/cart/remove" style="display:inline"><input type="hidden" name="variant" value="${l.id}"><button>Remove</button></form></li>`)
          .join("");
        const total = lines.reduce((sum, l) => sum + l.price * l.quantity, 0);
        return page(`<h1>Your Cart</h1>${error && `<p role="alert">${esc(error)}</p>`}${lines.length ? `<ul>${rows}</ul><p>Total: ${money(total)}</p>` : '<p>Your Cart is empty.</p>'}${lines.length ? '<p><a href="/checkout">Check out</a></p>' : ""}<p><a href="/">Keep shopping</a></p>`, status);
      };
      if (req.method === "POST" && pathname === "/signup") {
        const form = new URLSearchParams(await req.text());
        const email = (form.get("email") ?? "").trim().toLowerCase();
        const password = form.get("password") ?? "";
        if (!/^[^@\s]+@[^@\s]+$/.test(email)) return page(authForm("signup", "Enter a valid email address.", email, next), 400);
        if (password.length < 8) return page(authForm("signup", "Password must be at least 8 characters.", email, next), 400);
        if (db.prepare("SELECT 1 FROM users WHERE lower(email) = ?").get(email)) return page(authForm("signup", "That email is already registered. Try logging in.", email, next), 409);
        const { lastInsertRowid } = db
          .prepare("INSERT INTO users (email, password_hash, role) VALUES (?, ?, 'customer')")
          .run(email, hashPassword(password));
        return home(`session=${sign(secret, Number(lastInsertRowid))}; ${COOKIE}`, next);
      }
      if (req.method === "POST" && pathname === "/login") {
        const form = new URLSearchParams(await req.text());
        const row = db.prepare("SELECT id, password_hash, role FROM users WHERE lower(email) = ?").get((form.get("email") ?? "").trim().toLowerCase()) as { id: number; password_hash: string; role: string } | undefined;
        // Unknown emails still pay for a hash, so response time does not reveal which emails exist.
        const ok = verifyPassword(form.get("password") ?? "", row?.password_hash ?? DUMMY_HASH);
        if (!row || !ok) return page(authForm("login", "Incorrect email or password.", "", next), 401);
        return home(`session=${sign(secret, row.id)}; ${COOKIE}`, row.role === "admin" ? "/admin" : next);
      }
      if (req.method === "POST" && pathname === "/logout") {
        return home(`session=; ${COOKIE}; Max-Age=0`);
      }
      if (req.method === "GET" && (pathname === "/signup" || pathname === "/login")) return page(authForm(pathname.slice(1) as "signup" | "login", "", "", next));
      const checkoutPage = (error = "", status = 200) => page(`<h1>Checkout</h1>${error && `<p role="alert">${esc(error)}</p>`}<form method="post" action="/checkout"><label>Shipping address <textarea name="address" required></textarea></label><p>Payment is simulated and always succeeds. Prices in USD; no tax or shipping.</p><button>Pay and place Order</button></form><p><a href="/cart">Back to Cart</a></p>`, status);
      if (req.method === "POST" && pathname === "/checkout") {
        const address = (new URLSearchParams(await req.text()).get("address") ?? "").trim();
        if (!address) return checkoutPage("Enter a shipping address.", 400);
        // One all-or-nothing transaction: re-check stock, create Order + lines, cut stock, empty Cart.
        db.exec("BEGIN IMMEDIATE");
        try {
          const lines = db
            .prepare("SELECT v.id, p.name, v.size, v.price, v.stock, p.archived gone, c.quantity FROM cart_lines c JOIN variants v ON v.id = c.variant_id JOIN products p ON p.id = v.product_id WHERE c.user_id = ?")
            .all(user!.id) as { id: number; name: string; size: string; price: number; stock: number; gone: number; quantity: number }[];
          const gone = lines.find((l) => l.gone);
          const bad = lines.find((l) => l.quantity > l.stock);
          const err = !lines.length ? "Your Cart is empty." : gone ? `${gone.name} ${gone.size} is no longer available. Remove it from your Cart to check out.` : bad ? `Only ${bad.stock} of ${bad.name} ${bad.size} in stock.` : "";
          if (err) {
            db.exec("ROLLBACK");
            return checkoutPage(err, 400);
          }
          const id = Number(db.prepare("INSERT INTO orders (user_id, address) VALUES (?, ?)").run(user!.id, address).lastInsertRowid);
          for (const l of lines) {
            db.prepare("INSERT INTO order_lines (order_id, variant_id, name, size, unit_price, quantity) VALUES (?, ?, ?, ?, ?, ?)").run(id, l.id, l.name, l.size, l.price, l.quantity);
            db.prepare("UPDATE variants SET stock = stock - ? WHERE id = ?").run(l.quantity, l.id);
          }
          db.prepare("DELETE FROM cart_lines WHERE user_id = ?").run(user!.id);
          db.exec("COMMIT");
          return home("", `/orders/${id}`);
        } catch (e) {
          db.exec("ROLLBACK");
          throw e;
        }
      }
      if (req.method === "POST" && (addTo || pathname === "/cart/update" || pathname === "/cart/remove")) {
        const form = new URLSearchParams(await req.text());
        const qty = Number(form.get("quantity"));
        if (addTo) {
          const p = findProduct(addTo[1]);
          if (!p) return notFound();
          // Visitors log in or sign up, then come back to this Product.
          if (!user) return home("", `/login?next=${encodeURIComponent(`/products/${p.id}`)}`);
          if (user.role !== "customer") return new Response("Forbidden", { status: 403 });
          const v = db.prepare("SELECT id, stock FROM variants WHERE product_id = ? AND size = ?").get(p.id, form.get("size") ?? "") as { id: number; stock: number } | undefined;
          if (!v) return productPage(p, "Choose a size.", 400);
          const have = (db.prepare("SELECT quantity FROM cart_lines WHERE user_id = ? AND variant_id = ?").get(user.id, v.id) as { quantity: number } | undefined)?.quantity ?? 0;
          const merged = limitError(have + qty, v.stock);
          const err = limitError(qty, v.stock) || (have && merged && `${merged} You already have ${have} in your Cart.`);
          if (err) return productPage(p, err, 400);
          db.prepare("INSERT INTO cart_lines (user_id, variant_id, quantity) VALUES (?, ?, ?) ON CONFLICT (user_id, variant_id) DO UPDATE SET quantity = excluded.quantity").run(user.id, v.id, have + qty);
          return home("", "/cart");
        }
        // Guard above guarantees a Customer here; every query is scoped to their own user id.
        const variantId = Number(form.get("variant"));
        if (pathname === "/cart/remove") {
          db.prepare("DELETE FROM cart_lines WHERE user_id = ? AND variant_id = ?").run(user!.id, variantId);
          return home("", "/cart");
        }
        const line = db.prepare("SELECT v.stock, c.quantity FROM cart_lines c JOIN variants v ON v.id = c.variant_id WHERE c.user_id = ? AND c.variant_id = ?").get(user!.id, variantId) as { stock: number; quantity: number } | undefined;
        if (!line) return cartPage("That item is not in your Cart.", 404);
        // Lowering is always allowed, even if stock has since dropped; only raising is checked against stock.
        const err = Number.isInteger(qty) && qty >= 1 && qty < line.quantity ? "" : limitError(qty, line.stock);
        if (err) return cartPage(err, 400);
        db.prepare("UPDATE cart_lines SET quantity = ? WHERE user_id = ? AND variant_id = ?").run(qty, user!.id, variantId);
        return home("", "/cart");
      }
      // Admin Product form: one page for create and edit; the guard above guarantees an Admin.
      const adminProduct = pathname.match(/^\/admin\/products\/(new|\d+)$/);
      const productForm = (id: number | null, v: Record<string, string>, error = "", status = 200) =>
        page(`<h1>${id ? "Edit" : "New"} Product</h1>${error && `<p role="alert">${esc(error)}</p>`}<form method="post" action="/admin/products${id ? `/${id}` : ""}"><label>Name <input name="name" value="${esc(v.name ?? "")}" required></label><label>Description <textarea name="description" required>${esc(v.description ?? "")}</textarea></label><label>Image URL <input name="image" value="${esc(v.image ?? "")}" required></label>${SIZES.map((s) => `<label>${s} price (USD) <input name="price_${s}" value="${esc(v[`price_${s}`] ?? "")}" inputmode="decimal" required></label><label>${s} stock <input name="stock_${s}" value="${esc(v[`stock_${s}`] ?? "")}" inputmode="numeric" required></label>`).join("")}<button>Save</button></form><p><a href="/admin">Back to Products</a></p>`, status);
      const toggle = pathname.match(/^\/admin\/products\/(\d+)\/(archive|restore)$/);
      if (req.method === "POST" && toggle) {
        const { changes } = db.prepare("UPDATE products SET archived = ? WHERE id = ?").run(toggle[2] === "archive" ? 1 : 0, Number(toggle[1]));
        return changes ? home("", "/admin") : new Response("Not found", { status: 404 });
      }
      const ship = pathname.match(/^\/admin\/orders\/(\d+)\/ship$/);
      if (req.method === "POST" && ship) {
        const id = Number(ship[1]);
        if (db.prepare("UPDATE orders SET status = 'Shipped' WHERE id = ? AND status = 'Paid'").run(id).changes) return home("", `/admin/orders/${id}`);
        return db.prepare("SELECT 1 FROM orders WHERE id = ?").get(id) ? new Response("Only a Paid Order can be shipped", { status: 409 }) : new Response("Not found", { status: 404 });
      }
      const cancel = pathname.match(/^\/admin\/orders\/(\d+)\/cancel$/);
      if (req.method === "POST" && cancel) {
        const id = Number(cancel[1]);
        db.exec("BEGIN IMMEDIATE");
        try {
          // Status guard inside the transaction: only a Paid Order is cancelled, so restock happens at most once.
          if (db.prepare("UPDATE orders SET status = 'Cancelled' WHERE id = ? AND status = 'Paid'").run(id).changes) {
            db.prepare("UPDATE variants SET stock = stock + (SELECT SUM(quantity) FROM order_lines WHERE order_id = ? AND variant_id = variants.id) WHERE id IN (SELECT variant_id FROM order_lines WHERE order_id = ?)").run(id, id);
            db.exec("COMMIT");
            return home("", `/admin/orders/${id}`);
          }
          db.exec("ROLLBACK");
        } catch (e) {
          db.exec("ROLLBACK");
          throw e;
        }
        return db.prepare("SELECT 1 FROM orders WHERE id = ?").get(id) ? new Response("Only a Paid Order can be cancelled", { status: 409 }) : new Response("Not found", { status: 404 });
      }
      if (req.method === "POST" && pathname.startsWith("/admin/products")) {
        if (!adminProduct && pathname !== "/admin/products") return new Response("Not found", { status: 404 });
        const id = !adminProduct || adminProduct[1] === "new" ? null : Number(adminProduct[1]);
        const f = Object.fromEntries(new URLSearchParams(await req.text())) as Record<string, string>;
        const name = (f.name ?? "").trim(), description = (f.description ?? "").trim(), image = (f.image ?? "").trim();
        const fail = (m: string) => productForm(id, f, m, 400);
        if (id && !db.prepare("SELECT 1 FROM products WHERE id = ?").get(id)) return new Response("Not found", { status: 404 });
        if (!name || !description || !image) return fail("Name, description and image are required.");
        const vs = [];
        for (const size of SIZES) {
          const price = (f[`price_${size}`] ?? "").trim(), stock = (f[`stock_${size}`] ?? "").trim();
          if (!/^\d+(\.\d{1,2})?$/.test(price) || Math.round(Number(price) * 100) < 1) return fail(`${size} price must be a positive amount like 9.50.`);
          if (!/^\d+$/.test(stock)) return fail(`${size} stock must be a whole number, 0 or more.`);
          vs.push({ size, price: Math.round(Number(price) * 100), stock: Number(stock) });
        }
        db.exec("BEGIN");
        try {
          const pid = id ?? Number(db.prepare("INSERT INTO products (name, description, image) VALUES (?, ?, ?)").run(name, description, image).lastInsertRowid);
          if (id) db.prepare("UPDATE products SET name = ?, description = ?, image = ? WHERE id = ?").run(name, description, image, id);
          for (const v of vs) {
            if (id) db.prepare("UPDATE variants SET price = ?, stock = ? WHERE product_id = ? AND size = ?").run(v.price, v.stock, pid, v.size);
            else db.prepare("INSERT INTO variants (product_id, size, price, stock) VALUES (?, ?, ?, ?)").run(pid, v.size, v.price, v.stock);
          }
          db.exec("COMMIT");
        } catch (e) {
          db.exec("ROLLBACK");
          if (String(e).includes("UNIQUE")) return fail("A Product with that name already exists.");
          throw e;
        }
        return home("", "/admin");
      }
      if (req.method !== "GET") return new Response("Method not allowed", { status: 405 });
      if (adminProduct) {
        if (adminProduct[1] === "new") return productForm(null, {});
        const p = db.prepare("SELECT id, name, description, image FROM products WHERE id = ?").get(Number(adminProduct[1])) as ProductRow | undefined;
        if (!p) return new Response("Not found", { status: 404 });
        const vals: Record<string, string> = { name: p.name, description: p.description, image: p.image };
        for (const v of variantsOf(p.id)) (vals[`price_${v.size}`] = (v.price / 100).toFixed(2)), (vals[`stock_${v.size}`] = String(v.stock));
        return productForm(p.id, vals);
      }
      if (pathname === "/admin/orders") {
        const os = db
          .prepare("SELECT o.id, o.created_at, o.status, u.email, (SELECT SUM(unit_price * quantity) FROM order_lines WHERE order_id = o.id) total FROM orders o JOIN users u ON u.id = o.user_id ORDER BY o.id DESC")
          .all() as { id: number; created_at: string; status: string; email: string; total: number }[];
        return page(`<h1>Orders</h1>${os.length ? `<ul>${os.map((o) => `<li><a href="/admin/orders/${o.id}">Order #${o.id}</a> ${esc(o.email)} ${esc(o.created_at.slice(0, 10))} ${money(o.total)} ${esc(o.status)}</li>`).join("")}</ul>` : "<p>No Orders yet.</p>"}<p><a href="/admin">Back to Products</a></p>`);
      }
      const adminOrder = pathname.match(/^\/admin\/orders\/(\d+)$/);
      if (adminOrder) {
        const o = db.prepare("SELECT o.id, o.address, o.status, o.created_at, u.email FROM orders o JOIN users u ON u.id = o.user_id WHERE o.id = ?").get(Number(adminOrder[1])) as { id: number; address: string; status: string; created_at: string; email: string } | undefined;
        if (!o) return new Response("Not found", { status: 404 });
        const lines = db.prepare("SELECT name, size, unit_price, quantity FROM order_lines WHERE order_id = ?").all(o.id) as { name: string; size: string; unit_price: number; quantity: number }[];
        const total = lines.reduce((s, l) => s + l.unit_price * l.quantity, 0);
        return page(`<h1>Order #${o.id}</h1><p>${esc(o.email)} ${esc(o.created_at.slice(0, 10))} Status: ${esc(o.status)}</p><ul>${lines.map((l) => `<li>${esc(l.name)} ${esc(l.size)} ${money(l.unit_price)} &times; ${l.quantity}</li>`).join("")}</ul><p>Total: ${money(total)}</p><p>Ships to: ${esc(o.address)}</p>${o.status === "Paid" ? `<form method="post" action="/admin/orders/${o.id}/ship"><button>Mark as Shipped</button></form><form method="post" action="/admin/orders/${o.id}/cancel"><button>Cancel Order</button></form>` : ""}<p><a href="/admin/orders">Back to Orders</a></p>`);
      }
      if (pathname === "/admin") {
        const rows = (db.prepare("SELECT id, name, archived FROM products ORDER BY id").all() as { id: number; name: string; archived: number }[])
          .map((p) => `<li>${esc(p.name)}${p.archived ? " <strong>Archived</strong>" : ""} <a href="/admin/products/${p.id}">Edit</a> <form method="post" action="/admin/products/${p.id}/${p.archived ? "restore" : "archive"}" style="display:inline"><button>${p.archived ? "Restore" : "Archive"}</button></form></li>`)
          .join("");
        return page(`<h1>Products</h1><ul>${rows}</ul><p><a href="/admin/products/new">New Product</a> <a href="/admin/orders">Orders</a></p>`);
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
        if (p) return productPage(p);
        return notFound();
      }
      if (pathname === "/cart") return cartPage();
      if (pathname === "/checkout") return checkoutPage();
      if (pathname === "/orders") {
        const os = db
          .prepare("SELECT o.id, o.created_at, o.status, (SELECT SUM(unit_price * quantity) FROM order_lines WHERE order_id = o.id) total FROM orders o WHERE o.user_id = ? ORDER BY o.id DESC")
          .all(user!.id) as { id: number; created_at: string; status: string; total: number }[];
        return page(`<h1>My Orders</h1>${os.length ? `<ul>${os.map((o) => `<li><a href="/orders/${o.id}">Order #${o.id}</a> ${esc(o.created_at.slice(0, 10))} ${money(o.total)} ${esc(o.status)}</li>`).join("")}</ul>` : "<p>No Orders yet.</p>"}<p><a href="/">Keep shopping</a></p>`);
      }
      const order = pathname.match(/^\/orders\/(\d+)$/);
      if (order) {
        const o = db.prepare("SELECT id, address, status FROM orders WHERE id = ? AND user_id = ?").get(Number(order[1]), user!.id) as { id: number; address: string; status: string } | undefined;
        if (!o) return page("<h1>Order not found</h1>", 404);
        const lines = db.prepare("SELECT name, size, unit_price, quantity FROM order_lines WHERE order_id = ?").all(o.id) as { name: string; size: string; unit_price: number; quantity: number }[];
        const total = lines.reduce((s, l) => s + l.unit_price * l.quantity, 0);
        return page(`<h1>Order #${o.id}</h1><p>Thank you! Status: ${esc(o.status)}</p><ul>${lines.map((l) => `<li>${esc(l.name)} ${esc(l.size)} ${money(l.unit_price)} &times; ${l.quantity}</li>`).join("")}</ul><p>Total: ${money(total)}</p><p>Ships to: ${esc(o.address)}</p>`);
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
