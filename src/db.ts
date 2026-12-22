import { DatabaseSync } from "node:sqlite";

export type Db = DatabaseSync;

export function openDb(path: string): Db {
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('customer', 'admin'))
    );
    CREATE TABLE IF NOT EXISTS products (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL UNIQUE,
      description TEXT NOT NULL,
      image TEXT NOT NULL,
      archived INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS variants (
      id INTEGER PRIMARY KEY,
      product_id INTEGER NOT NULL REFERENCES products(id),
      size TEXT NOT NULL CHECK (size IN ('Small', 'Medium', 'Large')),
      price INTEGER NOT NULL CHECK (price > 0), -- cents
      stock INTEGER NOT NULL CHECK (stock >= 0),
      UNIQUE (product_id, size)
    );
    CREATE TABLE IF NOT EXISTS cart_lines (
      user_id INTEGER NOT NULL REFERENCES users(id),
      variant_id INTEGER NOT NULL REFERENCES variants(id),
      quantity INTEGER NOT NULL CHECK (quantity BETWEEN 1 AND 10),
      PRIMARY KEY (user_id, variant_id)
    );
    CREATE TABLE IF NOT EXISTS orders (
      id INTEGER PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id),
      address TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, -- shortcut: existing dev DBs predate this column, recreate them
      status TEXT NOT NULL DEFAULT 'Paid' CHECK (status IN ('Paid', 'Shipped', 'Cancelled'))
    );
    CREATE TABLE IF NOT EXISTS order_lines (
      order_id INTEGER NOT NULL REFERENCES orders(id),
      variant_id INTEGER NOT NULL REFERENCES variants(id),
      name TEXT NOT NULL,
      size TEXT NOT NULL,
      unit_price INTEGER NOT NULL, -- cents, as at purchase
      quantity INTEGER NOT NULL
    );
  `);
  return db;
}
