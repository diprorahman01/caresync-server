import { users, slots, departments, tickets, check, str } from "./db.js";
import { operator, admin } from "./auth.js";
const revenue = { $sum: { $cond: [{ $eq: ["$payment", "Paid"] }, "$fee", 0] } };
export function analytics(app) {
  app.get("/api/analytics/operator", operator, async ({ user }, r) => {
    const months = await slots
      .aggregate([
        {
          $match: {
            doctor: user._id,
            status: { $nin: ["Available", "Cancelled"] },
          },
        },
        {
          $group: {
            _id: { $substrBytes: ["$date", 0, 7] },
            revenue,
            appointments: { $sum: 1 },
            rating: { $avg: "$rating" },
            reviews: { $sum: { $cond: [{ $isNumber: "$rating" }, 1, 0] } },
          },
        },
        {
          $project: {
            _id: 0,
            month: "$_id",
            revenue: 1,
            appointments: 1,
            rating: 1,
            reviews: 1,
          },
        },
        { $sort: { month: -1 } },
      ])
      .toArray();
    const total = months.reduce(
      (a, m) => ({
        revenue: a.revenue + m.revenue,
        appointments: a.appointments + m.appointments,
        score: a.score + m.rating * m.reviews,
        reviews: a.reviews + m.reviews,
      }),
      { revenue: 0, appointments: 0, score: 0, reviews: 0 },
    );
    r.json({
      ...total,
      rating: total.reviews ? total.score / total.reviews : null,
      months,
    });
  });
  app.use("/api/admin", admin);
  app.get("/api/admin/overview", async (q, r) => {
    const [stats] = await slots
      .aggregate([
        { $match: { status: { $nin: ["Available", "Cancelled"] } } },
        {
          $facet: {
            summary: [
              {
                $group: {
                  _id: null,
                  revenue,
                  active: {
                    $sum: { $cond: [{ $eq: ["$status", "Completed"] }, 0, 1] },
                  },
                },
              },
            ],
            top: [{ $sortByCount: "$department" }],
          },
        },
      ])
      .toArray();
    r.json({
      ...stats,
      users: await users
        .find({}, { projection: { hash: 0, saved: 0 } })
        .toArray(),
      tickets: await tickets.find().toArray(),
      records: await slots
        .find(
          { patient: { $exists: true } },
          {
            projection: {
              doctorName: 1,
              patientName: 1,
              fee: 1,
              date: 1,
              payment: 1,
              provider: 1,
              transaction: 1,
              paidAt: 1,
              status: 1,
            },
          },
        )
        .toArray(),
    });
  });
  app.patch("/api/admin/users/:id", async ({ user, body: b, params }, r) => {
    check(user._id !== params.id, "Cannot edit your own access");
    const u = await users.findOne({ _id: params.id });
    check(u, "User missing", 404);
    let change;
    if (typeof b.suspended === "boolean") change = { suspended: b.suspended };
    else if (["patient", "operator", "admin"].includes(b.role)) {
      check(b.role !== "operator" || u.license, "Doctor credentials required");
      change = { role: b.role, verified: false };
    } else {
      check(
        u.role === "operator" &&
          ["Approved", "Rejected", "Pending"].includes(b.review),
      );
      change = { review: b.review, verified: b.review === "Approved" };
    }
    await users.updateOne({ _id: u._id }, { $set: change });
    r.json({ ok: true });
  });
  app.post("/api/admin/departments", async ({ body }, r) => {
    const name = str(body.name, 60);
    check(name);
    if (body.remove) {
      check(!(await users.findOne({ department: name })), "Department in use");
      await departments.deleteOne({ _id: name });
    } else await departments.insertOne({ _id: name, name });
    r.json({ ok: true });
  });
}
