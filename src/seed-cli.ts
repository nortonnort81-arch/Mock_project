import { openDb } from "./db.ts";
import { seed } from "./seed.ts";

// Credentials come from the environment (.env is gitignored; see .env.example).
seed(openDb(process.env.DB_PATH ?? "shop.db"), {
  adminEmail: process.env.ADMIN_EMAIL ?? "",
  adminPassword: process.env.ADMIN_PASSWORD ?? "",
});
console.log("Seeded.");
