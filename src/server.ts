import { createServer } from "node:http";
import { openDb } from "./db.ts";
import { createApp } from "./app.ts";

const app = createApp(openDb(process.env.DB_PATH ?? "shop.db"));
const port = Number(process.env.PORT ?? 3000);

createServer(async (req, res) => {
  const chunks: Buffer[] = [];
  if (req.method !== "GET" && req.method !== "HEAD") for await (const c of req) chunks.push(c);
  const body = chunks.length ? Buffer.concat(chunks) : undefined;
  const r = await app.fetch(new Request(`http://localhost:${port}${req.url}`, { method: req.method, headers: req.headers as Record<string, string>, body }));
  const headers = Object.fromEntries(r.headers);
  res.writeHead(r.status, { ...headers, "set-cookie": r.headers.getSetCookie() });
  res.end(Buffer.from(await r.arrayBuffer()));
}).listen(port, () => console.log(`Mug Shop on http://localhost:${port}`));
