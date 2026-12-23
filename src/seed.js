
import {
  users,
  departments,
  slots,
  id,
  schedule,
  demo,
  client,
  env,
} from "./db.js";

import bcrypt from "bcryptjs";

const names = [
  "Cardiology",
  "Neurology",
  "Pediatrics",
  "Dermatology",
  "Orthopedics",
  "General Medicine",
];

for (const name of names) {
  await departments.updateOne(
    { _id: name },
    { $setOnInsert: { name } },
    { upsert: true },
  );
}

const hosted =
  !demo &&
  env.NODE_ENV === "production" &&
  env.SEED_EVALUATION === "true";

if (hosted) {
  const credentials = [
    env.EVAL_PATIENT_PASSWORD,
    env.EVAL_DOCTOR_PASSWORD,
    env.EVAL_ADMIN_PASSWORD,
  ];

  if (
    new Set(credentials).size !== 3 ||
    credentials.some(
      (x) =>
        !x ||
        Buffer.byteLength(x) < 16 ||
        Buffer.byteLength(x) > 72
    )
  ) {
    throw Error(
      "Set three different private evaluation passwords of 16 to 72 bytes",
    );
  }
}

if (demo || hosted) {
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

    const role =
      i === 7 ? "admin" : i === 6 ? "patient" : "operator";

    const secret = demo
      ? "Admin@1234"
      : i === 7
        ? env.EVAL_ADMIN_PASSWORD
        : i === 6
          ? env.EVAL_PATIENT_PASSWORD
          : i === 0
            ? env.EVAL_DOCTOR_PASSWORD
            : id();

    const hash = await bcrypt.hash(secret, 10);

    const user = await users.findOneAndUpdate(
      { email },
      {
        $setOnInsert: {
          _id: id(),
          email,
          name,
          hash,
          role,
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
            [
              "/1.jpg",
              "/0.jpg",
              "/3.jpg",
              "/4.jpg",
              "/5.jpg",
              "/0.jpg",
            ][i] || "",
          rating: 4.9 - i * 0.1,
          bio:
            i < 6
              ? "MBBS \u2022 " +
                [
                  "Heart health and high blood pressure",
                  "Migraine and headache",
                  "Child health and growth",
                  "Skin care and acne",
                  "Joint pain and sports injuries",
                  "General checkups and follow-up visits",
                ][i]
              : "",
          demo,
          evaluation: hosted,
        },
      },
      {
        upsert: true,
        returnDocument: "after",
      },
    );

    // Synchronize only the three hosted evaluator accounts.
    if (hosted && [0, 6, 7].includes(i)) {
      if (
        user.evaluation !== true ||
        user.demo !== false ||
        user.role !== role ||
        user.suspended
      ) {
        throw new Error(
          `Evaluator account requires manual review: ${email}`
        );
      }

      const passwordMatches =
        typeof user.hash === "string" &&
        await bcrypt.compare(secret, user.hash);

      if (!passwordMatches) {
        const result = await users.updateOne(
          {
            _id: user._id,
            email,
            role,
            evaluation: true,
            demo: false,
            suspended: { $ne: true },
          },
          {
            $set: { hash },
          },
        );

        if (result.matchedCount !== 1) {
          throw new Error(
            `Unable to synchronize evaluator: ${email}`
          );
        }

        console.log(
          `Evaluator password synchronized: ${email}`
        );
      } else {
        console.log(
          `Evaluator password already synchronized: ${email}`
        );
      }
    }

    if (
      i < 6 &&
      (demo
        ? user.demo
        : user.evaluation &&
          user.role === "operator" &&
          user.verified &&
          !user.suspended)
    ) {
      for (let day = 1; day <= (hosted ? 14 : 4); day++) {
        for (const start of ["10:00", "11:00", "15:00"]) {
          const date = new Date(
            Date.now() + day * 86400000 + 21600000
          )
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
                    mode:
                      start === "11:00"
                        ? "Online"
                        : "In-person",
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
  }
}

console.log("CareSync database seeding completed.");

await client.close();
