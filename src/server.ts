import { createServer } from "node:http";
import { openDb } from "./db.ts";
import { createApp } from "./app.ts";

const app = createApp(openDb(process.env.DB_PATH ?? "shop.db"));
const port = Number(process.env.PORT ?? 3000);

createServer(async (req, res) => {
  const r = await app.fetch(new Request(`http://localhost:${port}${req.url}`, { method: req.method }));
  res.writeHead(r.status, Object.fromEntries(r.headers));
  res.end(Buffer.from(await r.arrayBuffer()));
}).listen(port, () => console.log(`Mug Shop on http://localhost:${port}`));
