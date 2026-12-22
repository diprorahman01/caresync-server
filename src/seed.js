import { users, departments, slots, id, schedule, demo, client } from "./db.js";
import bcrypt from "bcryptjs";
const names = [
  "Cardiology",
  "Neurology",
  "Pediatrics",
  "Dermatology",
  "Orthopedics",
  "General Medicine",
];
for (const name of names)
  await departments.updateOne(
    { _id: name },
    { $setOnInsert: { name } },
    { upsert: true },
  );
if (demo) {
  const hash = await bcrypt.hash("Admin@1234", 10);
  for (const [i, name] of [
    "Dr. Farhan Ahmed",
    "Dr. Nabila Karim",
    "Dr. Arif Hasan",
    "Dr. Rima Khan",
    "Dr. Sami Roy",
    "Dr. Nasrin Ali",
    "Demo Patient",
    "Demo Admin",
  ].entries()) {
    const email =
      [
        "doctor",
        "neuro",
        "child",
        "skin",
        "bone",
        "general",
        "patient",
        "admin",
      ][i] + "@caresync.com";
    const user = await users.findOneAndUpdate(
      { email },
      {
        $setOnInsert: {
          _id: id(),
          email,
          name,
          hash,
          role: i === 7 ? "admin" : i === 6 ? "patient" : "operator",
          verified: i < 6,
          department: names[i] || "",
          city: ["Dhaka", "Chattogram", "Sylhet"][i % 3],
          clinic: [
            "Maple Medical Centre",
            "Bluebell Clinic",
            "Lakeview Health",
          ][i % 3],
          license: i < 6 ? "DEMO-" + (570 + i) : "",
          avatar:
            ["/1.jpg", "/0.jpg", "/3.jpg", "/4.jpg", "/5.jpg", "/0.jpg"][i] ||
            "",
          rating: 4.9 - i * 0.1,
          bio:
            i < 6
              ? "MBBS • " +
                [
                  "Heart health and high blood pressure",
                  "Migraine and headache",
                  "Child health and growth",
                  "Skin care and acne",
                  "Joint pain and sports injuries",
                  "General checkups and follow-up visits",
                ][i]
              : "",
          demo: true,
        },
      },
      { upsert: true, returnDocument: "after" },
    );
    if (i < 6 && user.demo)
      for (let day = 1; day <= 4; day++)
        for (const start of ["10:00", "11:00", "15:00"]) {
          const date = new Date(Date.now() + day * 86400000 + 21600000)
            .toISOString()
            .slice(0, 10);
          try {
            await slots.updateOne(
              { _id: user._id + date + start },
              {
                $setOnInsert: {
                  doctor: user._id,
                  doctorName: name,
                  department: user.department,
                  clinic: user.clinic,
                  license: user.license,
                  ...schedule({
                    date,
                    start,
                    end: start.slice(0, 2) + ":30",
                    mode: start === "11:00" ? "Online" : "In-person",
                    fee: 700 + 100 * i,
                  }),
                },
              },
              { upsert: true },
            );
          } catch (e) {
            if (e.code !== 11000) throw e;
          }
        }
  }
}
await client.close();
