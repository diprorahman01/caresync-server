import test from "node:test";
import assert from "node:assert/strict";
async function api(
  path,
  token,
  data,
  expected = 200,
  method = data ? "POST" : "GET",
) {
  const r = await fetch("http://127.0.0.1:5000/api/" + path, {
    method,
    headers: {
      Authorization: "Bearer " + token,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(data),
  });
  assert.equal(r.status, expected, path + " " + r.status);
  return r.headers.get("content-type").startsWith("application/pdf")
    ? r.arrayBuffer()
    : r.json();
}
const login = async (name) =>
  (
    await api("auth/login", null, {
      email: name + "@caresync.com",
      password: "Admin@1234",
    })
  ).token;
test("local API end to end", async (t) => {
  const config = await api("config");
  assert.ok(
    config.demo && config.localPay,
    "Use a disposable demo database without Stripe",
  );
  const p = await login("patient"),
    d = await login("doctor"),
    admin = await login("admin");
  await t.test("JWT identity and role checks", async () => {
    await api("appointments", null, undefined, 401);
    await api("admin/overview", p, undefined, 403);
    await api("slots", p, undefined, 403);
  });
  const a = (await api("slots", d))[0];
  await t.test("compound search and pagination", async () => {
    assert.equal(
      (await api("doctors?department=Cardiology&min=600&max=800&city=Dhaka"))
        .total,
      1,
    );
    assert.equal((await api("doctors?limit=2&page=2")).docs.length, 2);
  });
  await t.test("reject partial schedule collision", () =>
    api(
      "slots",
      d,
      { ...a, _id: undefined, start: "10:10", end: "10:40" },
      409,
    ),
  );
  const reserve = { slot: a._id, doctor: a.doctor };
  await t.test("exactly one concurrent reservation succeeds", async () => {
    const results = await Promise.all(
      [1, 2].map(() =>
        fetch("http://127.0.0.1:5000/api/appointments", {
          method: "POST",
          headers: {
            Authorization: "Bearer " + p,
            "Content-Type": "application/json",
          },
          body: JSON.stringify(reserve),
        }),
      ),
    );
    assert.deepEqual(results.map((x) => x.status).sort(), [200, 409]);
  });
  await t.test("payment, receipt and confirmed collision", async () => {
    await api("pay/" + a._id, p, { simulate: true });
    await api("appointments", p, reserve, 409);
    assert.ok((await api("receipt/" + a._id, p)).byteLength > 800);
  });
  await t.test("attendance, completion and analytics", async () => {
    for (const status of ["In-Progress", "Completed"])
      await api("appointments/" + a._id + "/progress", d, {
        status,
        notes: "Demo visit",
      });
    await api("appointments/" + a._id + "/rate", p, { rating: 5 });
    assert.equal((await api("analytics/operator", d)).rating, 5);
    assert.ok((await api("admin/overview", admin)).summary[0].revenue >= a.fee);
  });
  await t.test("cancellation releases time", async () => {
    const b = (await api("slots", d))[0];
    await api("appointments", p, { ...reserve, slot: b._id });
    await api("appointments/" + b._id + "/cancel", p, {});
    assert.ok(
      (await api("slots", d)).some(
        (x) => x.date === b.date && x.start === b.start,
      ),
    );
  });
});
