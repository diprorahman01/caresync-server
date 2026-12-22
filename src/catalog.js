import {
  slots,
  users,
  departments,
  tickets,
  id,
  check,
  str,
  demo,
  env,
} from "./db.js";
export const verified = {
  role: "operator",
  verified: true,
  suspended: { $ne: true },
};
export const future = () => {
  const now = new Date(Date.now() + 21600000).toISOString();
  return {
    $or: [
      { date: { $gt: now.slice(0, 10) } },
      { date: now.slice(0, 10), start: { $gt: now.slice(11, 16) } },
    ],
  };
};
export function catalog(app) {
  app.get("/api/config", async (q, r) =>
    r.json({
      departments: await departments.distinct("name"),
      demo,
      google: env.GOOGLE_CLIENT_ID,
      localPay: demo && !env.STRIPE_SECRET_KEY,
      doctors: await users.countDocuments(verified),
      completed: await slots.countDocuments({ status: "Completed" }),
    }),
  );
  app.get("/api/doctors", async ({ query: q }, r) => {
    const rx = (v) =>
      new RegExp(str(v, 70).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
    const filter = { ...verified };
    if (q.department) filter.department = str(q.department);
    if (q.city) filter.city = rx(q.city);
    if (q.q)
      filter.$or = ["name", "department", "city", "clinic", "bio"].map((k) => ({
        [k]: rx(q.q),
      }));
    if (q.ids) filter._id = { $in: str(q.ids, 3000).split(",") };
    const page = Math.max(1, Math.min(1000, parseInt(q.page) || 1)),
      limit = Math.max(1, Math.min(24, parseInt(q.limit) || 6));
    const available = {
      active: true,
      status: "Available",
      ...future(),
      fee: { $gte: Number(q.min || 0), $lte: Number(q.max || 50000) },
    };
    const fees = await slots
      .aggregate([
        { $match: available },
        { $group: { _id: "$doctor", fee: { $min: "$fee" } } },
      ])
      .toArray();
    if (q.min || q.max)
      filter.$and = [{ _id: { $in: fees.map((f) => f._id) } }];
    const cursor = users.find(filter, {
      projection: {
        name: 1,
        city: 1,
        department: 1,
        clinic: 1,
        bio: 1,
        avatar: 1,
        rating: 1,
        license: 1,
      },
    });
    const docs = await cursor
      .sort(q.sort === "name" ? { name: 1, _id: 1 } : { rating: -1, _id: 1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .toArray();
    r.json({
      total: await users.countDocuments(filter),
      docs: docs.map((d) => ({
        ...d,
        fee: fees.find((f) => f._id === d._id)?.fee,
      })),
    });
  });
  app.get("/api/doctors/:doc", async ({ params }, r) => {
    const doctor = params.doc;
    check(
      await users.findOne({ _id: doctor, ...verified }),
      "Specialist unavailable",
      404,
    );
    r.json(
      await slots
        .find(
          { doctor, status: "Available", active: true, ...future() },
          { projection: { date: 1, start: 1, end: 1, fee: 1, mode: 1 } },
        )
        .sort({ date: 1, start: 1 })
        .toArray(),
    );
  });
  app.post("/api/contact", async ({ body: b }, r) => {
    const t = { _id: id(), created: new Date() };
    for (const k of ["name", "email", "subject", "message"]) {
      t[k] = str(b[k], 1500);
      check(t[k], "Please fill all fields");
    }
    await tickets.insertOne(t);
    r.json({ reference: t._id.slice(0, 8) });
  });
}
