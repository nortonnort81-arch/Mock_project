import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { setup } from "./helpers.ts";

let t: ReturnType<typeof setup>;
afterEach(() => t.cleanup());

const count = (sql: string) => (t.db.prepare(sql).get() as { n: number }).n;

test("signing up creates a Customer, logs them in, and they stay logged in across pages", async () => {
  t = setup({ seeded: true });
  const b = t.visitor();
  const res = await b.post("/signup", { email: "sam@x.com", password: "longenough" });
  assert.equal(res.status, 303);
  assert.equal(count("SELECT COUNT(*) n FROM users WHERE role = 'customer'"), 1);
  for (const path of ["/", "/products/1"]) {
    const html = await (await b.get(path)).text();
    assert.ok(html.includes("sam@x.com"), `${path} shows who is logged in`);
  }
  assert.ok(!(await (await t.visitor().get("/")).text()).includes("sam@x.com"));
});

test("a password under 8 characters is rejected with a clear message and creates nobody", async () => {
  t = setup({ seeded: true });
  const res = await t.visitor().post("/signup", { email: "sam@x.com", password: "short" });
  assert.equal(res.status, 400);
  assert.ok((await res.text()).includes("at least 8 characters"));
  assert.equal(count("SELECT COUNT(*) n FROM users WHERE role = 'customer'"), 0);
});

test("a malformed email is rejected", async () => {
  t = setup({ seeded: true });
  const res = await t.visitor().post("/signup", { email: "not-an-email", password: "longenough" });
  assert.equal(res.status, 400);
  assert.equal(count("SELECT COUNT(*) n FROM users WHERE role = 'customer'"), 0);
});

test("an email already registered is rejected whatever its letter case, including the Admin's", async () => {
  t = setup({ seeded: true });
  assert.equal((await t.visitor().post("/signup", { email: "Sam@X.com", password: "longenough" })).status, 303);
  for (const email of ["sam@x.com", "SAM@X.COM", "Admin@Test.Local"]) {
    const res = await t.visitor().post("/signup", { email, password: "longenough" });
    assert.equal(res.status, 409, email);
    assert.ok((await res.text()).includes("already registered"));
  }
  assert.equal(count("SELECT COUNT(*) n FROM users"), 2);
});

test("there is no way to sign up as an Admin", async () => {
  t = setup({ seeded: true });
  await t.visitor().post("/signup", { email: "evil@x.com", password: "longenough", role: "admin" });
  assert.equal(count("SELECT COUNT(*) n FROM users WHERE role = 'admin'"), 1);
  assert.equal(count("SELECT COUNT(*) n FROM users WHERE email = 'evil@x.com' AND role = 'customer'"), 1);
});

test("the password is stored only as a salted hash", async () => {
  t = setup({ seeded: true });
  await t.visitor().post("/signup", { email: "a@x.com", password: "longenough" });
  await t.visitor().post("/signup", { email: "b@x.com", password: "longenough" });
  const rows = t.db.prepare("SELECT password_hash h FROM users WHERE role = 'customer'").all() as { h: string }[];
  assert.ok(rows.every((r) => !r.h.includes("longenough")));
  assert.notEqual(rows[0].h, rows[1].h); // same password, different salt
});

test("sign up and log in pages exist, with a viewport tag for phones", async () => {
  t = setup({ seeded: true });
  for (const path of ["/signup", "/login"]) {
    const res = await t.visitor().get(path);
    assert.equal(res.status, 200, path);
    const html = await res.text();
    assert.ok(html.includes('name="viewport"') && html.includes('type="password"') && html.includes('name="email"'), path);
  }
});

const signedUp = async () => {
  const b = t.visitor();
  await b.post("/signup", { email: "Sam@x.com", password: "longenough" });
  return b;
};
const shownAs = async (b: ReturnType<typeof t.visitor>) => (await (await b.get("/")).text()).includes("sam@x.com");

test("logging in with correct credentials works, ignores email case, and persists across pages", async () => {
  t = setup({ seeded: true });
  await signedUp();
  const b = t.visitor();
  assert.equal((await b.post("/login", { email: "SAM@X.COM", password: "longenough" })).status, 303);
  assert.ok(await shownAs(b));
  assert.ok((await (await b.get("/products/1")).text()).includes("sam@x.com"));
});

test("a failed log in gives the same generic message whether or not the email exists", async () => {
  t = setup({ seeded: true });
  await signedUp();
  const wrongPassword = await t.visitor().post("/login", { email: "sam@x.com", password: "not-the-password" });
  const unknownEmail = await t.visitor().post("/login", { email: "nobody@x.com", password: "longenough" });
  assert.equal(wrongPassword.status, 401);
  assert.equal(unknownEmail.status, 401);
  const [a, b] = [await wrongPassword.text(), await unknownEmail.text()];
  assert.equal(a, b);
  assert.ok(a.includes("Incorrect email or password"));
});

test("a failed log in does not log anyone in", async () => {
  t = setup({ seeded: true });
  await signedUp();
  const b = t.visitor();
  await b.post("/login", { email: "sam@x.com", password: "wrong-password" });
  assert.ok(!(await shownAs(b)));
});

test("logging out ends the session", async () => {
  t = setup({ seeded: true });
  const b = await signedUp();
  assert.ok(await shownAs(b));
  assert.equal((await b.post("/logout")).status, 303);
  assert.ok(!(await shownAs(b)));
});

test("a forged or tampered session cookie is not accepted", async () => {
  t = setup({ seeded: true });
  const b = await signedUp();
  const real = b.jar.get("session")!;
  const [id, mac] = real.split(".");
  // Sam's id with a bad mac, another user's id (the Admin, 1) with Sam's mac, and junk.
  for (const forged of [`${id}.${"0".repeat(64)}`, `1.${mac}`, "1.abc", "garbage"]) {
    b.jar.set("session", forged);
    assert.ok(!(await (await b.get("/")).text()).includes('action="/logout"'), forged);
  }
});

test("the seeded Admin can log in on the same page", async () => {
  t = setup({ seeded: true });
  const b = t.admin();
  assert.equal((await b.post("/login", { email: "admin@test.local", password: "test-password" })).status, 303);
  assert.ok((await (await b.get("/")).text()).includes("admin@test.local"));
});
