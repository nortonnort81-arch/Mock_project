import { createHmac, timingSafeEqual } from "node:crypto";

const mac = (secret: string, id: number) => createHmac("sha256", secret).update(String(id)).digest("hex");

// Cookie value is "<userId>.<hmac>"; the HMAC stops anyone forging another user's id.
export const sign = (secret: string, id: number) => `${id}.${mac(secret, id)}`;

export function readSession(secret: string, cookieHeader: string | null): number | null {
  const raw = cookieHeader?.split(/;\s*/).find((c) => c.startsWith("session="))?.slice(8);
  const m = raw?.match(/^(\d+)\.([0-9a-f]{64})$/);
  if (!m) return null;
  const good = Buffer.from(mac(secret, Number(m[1])));
  const got = Buffer.from(m[2]);
  return good.length === got.length && timingSafeEqual(good, got) ? Number(m[1]) : null;
}
