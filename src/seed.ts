import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import type { Db } from "./db.ts";

const PRODUCTS = [
  ["Classic White", "A plain white ceramic mug.", 900],
  ["Midnight Black", "Matte black, glossy inside.", 1000],
  ["Forest Green", "Deep green glaze.", 1000],
  ["Sunrise Orange", "Warm orange for early mornings.", 1100],
  ["Ocean Blue", "Speckled blue stoneware.", 1100],
  ["Rose Pink", "Soft pink with a gold rim.", 1200],
] as const;
const SIZES = [["Small", 0], ["Medium", 200], ["Large", 400]] as const;

export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString("hex");
  return `${salt}:${scryptSync(password, salt, 32).toString("hex")}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [salt, hash] = stored.split(":");
  const got = scryptSync(password, salt, 32);
  const want = Buffer.from(hash, "hex");
  return got.length === want.length && timingSafeEqual(got, want);
}

// Idempotent: every insert is skipped if the row already exists.
export function seed(db: Db, cfg: { adminEmail: string; adminPassword: string }) {
  if (!cfg.adminEmail || !cfg.adminPassword) throw new Error("ADMIN_EMAIL and ADMIN_PASSWORD are required");
  db.exec("BEGIN");
  try {
    // Only one Admin ever, even if ADMIN_EMAIL changes between runs.
    db.prepare("INSERT INTO users (email, password_hash, role) SELECT ?, ?, 'admin' WHERE NOT EXISTS (SELECT 1 FROM users WHERE role = 'admin')")
      .run(cfg.adminEmail, hashPassword(cfg.adminPassword));
    for (const [name, description, base] of PRODUCTS) {
      const slug = name.toLowerCase().replace(/ /g, "-");
      db.prepare("INSERT OR IGNORE INTO products (name, description, image) VALUES (?, ?, ?)")
        .run(name, description, `/images/${slug}.svg`);
      const { id } = db.prepare("SELECT id FROM products WHERE name = ?").get(name) as { id: number };
      for (const [size, extra] of SIZES) {
        db.prepare("INSERT OR IGNORE INTO variants (product_id, size, price, stock) VALUES (?, ?, ?, 25)")
          .run(id, size, base + extra);
      }
    }
    db.exec("COMMIT");
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}
