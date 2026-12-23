import { slots, users, check, schedule, id, str } from "./db.js";
import { operator, patient, guard } from "./auth.js";
import { verified, future } from "./catalog.js";
export function appointments(app) {
  app.get("/api/slots", operator, async ({ user: u }, r) =>
    r.json(
      await slots
        .find({ doctor: u._id, status: "Available" })
        .sort({ date: 1, start: 1 })
        .toArray(),
    ),
  );
  app.post("/api/slots", operator, async ({ user: u, body: b }, r) => {
    check(u.verified, "Awaiting verification", 403);
    const data = {
      ...schedule(b),
      doctor: u._id,
      doctorName: u.name,
      clinic: u.clinic,
      license: u.license,
      department: u.department,
    };
    if (b._id)
      check(
        (
          await slots.updateOne(
            { _id: str(b._id), doctor: u._id, status: "Available" },
            { $set: data },
          )
        ).matchedCount,
        "Slot unavailable",
        409,
      );
    else await slots.insertOne({ ...data, _id: id() });
    r.json({ ok: true });
  });
  app.delete("/api/slots/:id", operator, async ({ params, user }, r) => {
    check(
      (
        await slots.deleteOne({
          _id: params.id,
          doctor: user._id,
          status: "Available",
        })
      ).deletedCount,
      "Slot unavailable",
      409,
    );
    r.json({ ok: true });
  });
  app.post("/api/appointments", patient, async ({ user: u, body: b }, r) => {
    const doctor = str(b.doctor);
    check(
      await users.findOne({ _id: doctor, ...verified }),
      "Doctor unavailable",
      409,
    );
    const slot = await slots.findOneAndUpdate(
      {
        _id: str(b.slot),
        doctor,
        status: "Available",
        active: true,
        ...future(),
      },
      {
        $set: {
          patient: u._id,
          patientName: u.name,
          symptoms: str(b.symptoms, 1500),
          status: "Pending",
          payment: "Unpaid",
          booked: new Date(),
        },
      },
      { returnDocument: "after" },
    );
    check(slot, "This slot is no longer available", 409);
    r.json(slot);
  });
  app.get(
    "/api/appointments",
    guard("patient", "operator"),
    async ({ user: u }, r) => {
      const owner = { [u.role === "patient" ? "patient" : "doctor"]: u._id };
      const missing = await slots.find({...owner, mode:"Online", payment:"Paid", status:{$in:["Confirmed","In-Progress"]}, $or:[{room:{$exists:false}},{room:null},{room:""}]}).toArray();
      for (const visit of missing) {
        await slots.updateOne({_id:visit._id,...owner,mode:"Online",payment:"Paid",status:{$in:["Confirmed","In-Progress"]},$or:[{room:{$exists:false}},{room:null},{room:""}]},{$set:{room:id()}});
      }
      r.json(
        await slots
          .find(
            {
              [u.role === "patient" ? "patient" : "doctor"]: u._id,
              status: { $ne: "Available" },
            },
            { projection: { minutes: 0 } },
          )
          .sort({ date: 1, start: 1 })
          .toArray(),
      );
    },
  );
  app.post(
    "/api/appointments/:id/cancel",
    patient,
    async ({ params, user }, r) => {
      const old = await slots.findOneAndUpdate(
        {
          _id: params.id,
          patient: user._id,
          status: "Pending",
          checkout: { $exists: false },
        },
        { $set: { active: false, status: "Cancelled" } },
      );
      check(old, "Close the checkout first or refresh your appointments", 409);
      const {
        doctor,
        doctorName,
        department,
        clinic,
        license,
        date,
        start,
        end,
        minutes,
        mode,
        fee,
      } = old;
      try {
        await slots.insertOne({
          _id: id(),
          doctor,
          doctorName,
          department,
          clinic,
          license,
          date,
          start,
          end,
          minutes,
          mode,
          fee,
          active: true,
          status: "Available",
        });
      } catch (e) {
        if (e.code !== 11000) throw e;
      }
      r.json({ ok: true });
    },
  );
  app.post(
    "/api/appointments/:id/progress",
    operator,
    async ({ params, user, body: b }, r) => {
      check(user.verified, "Verification required", 403);
      const update =
        b.status === "In-Progress"
          ? { status: "In-Progress", attended: true }
          : {
              status: "Completed",
              notes: str(b.notes, 3000),
              prescription: str(b.prescription, 2000),
            };
      check(update.attended || update.notes, "Please enter consultation notes");
      check(
        (
          await slots.updateOne(
            {
              _id: params.id,
              doctor: user._id,
              status: update.attended ? "Confirmed" : "In-Progress",
            },
            { $set: update },
          )
        ).modifiedCount,
        "Invalid status transition",
        409,
      );
      r.json({ ok: true });
    },
  );
  app.post(
    "/api/appointments/:id/rate",
    patient,
    async ({ params, user, body }, r) => {
      const rating = Number(body.rating);
      check([1, 2, 3, 4, 5].includes(rating));
      const a = await slots.findOneAndUpdate(
        { _id: params.id, patient: user._id, status: "Completed" },
        { $set: { rating } },
      );
      check(a, "Visit unavailable", 404);
      const [avg] = await slots
        .aggregate([
          { $match: { doctor: a.doctor } },
          { $group: { _id: null, rating: { $avg: "$rating" } } },
        ])
        .toArray();
      await users.updateOne(
        { _id: a.doctor },
        { $set: { rating: avg.rating } },
      );
      r.json({ ok: true });
    },
  );
}
