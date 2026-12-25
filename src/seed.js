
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

const slotWrites = [];

if (demo || hosted) {
  // Extra fictional profiles use reserved addresses and distinct initials.
  const extra = [
    ["Dr. Tania Noor", "TN", "#226b86", "Heart health and preventive cardiology"],
    ["Dr. Mahir Alam", "MA", "#604698", "Headache and nerve conditions"],
    ["Dr. Sadia Rahman", "SR", "#176853", "Child development and routine checkups"],
    ["Dr. Imran Kabir", "IK", "#913e67", "Skin conditions and acne"],
    ["Dr. Tahmina Haque", "TH", "#345497", "Knee and shoulder injuries"],
    ["Dr. Reza Karim", "RK", "#664394", "General checkups and follow-up visits"],
  ];
  for (const [i, name] of [
    "Dr. Farhan Ahmed",
    "Dr. Nabila Karim",
    "Dr. Arif Hasan",
    "Dr. Rima Khan",
    "Dr. Sami Roy",
    "Dr. Nasrin Ali",
    "Demo Patient",
    "Demo Admin",
    ...extra.map(([name]) => name),
  ].entries()) {
    const profile = extra[i - 8];
    const specialty = profile ? i - 8 : i;
    const location = (specialty + (profile ? 1 : 0)) % 3;
    const email = profile ? `specialist-${specialty + 1}@caresync.invalid` :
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

    // Existing seeded accounts do not need a new password hash on every wake-up.
    let user = await users.findOne({ email });
    if (!user) {
      const hash = await bcrypt.hash(secret, 10);
      user = await users.findOneAndUpdate(
        { email },
        {
          $setOnInsert: {
            _id: id(),
            email,
            name,
            hash,
            role,
            verified: role === "operator",
            department: names[specialty] || "",
            city: ["Dhaka", "Chattogram", "Sylhet"][location],
            clinic: [
              "Maple Medical Centre",
              "Bluebell Clinic",
              "Lakeview Health",
            ][location],
            license: role === "operator" ? "DEMO-" + (570 + i) : "",
            avatar: profile ? "data:image/svg+xml," + encodeURIComponent(
              `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" fill="${profile[2]}"/><text x="50" y="62" text-anchor="middle" font-family="sans-serif" font-size="34" fill="white">${profile[1]}</text></svg>`
            ) :
              [
                "/1.jpg",
                "/0.jpg",
                "/3.jpg",
                "/4.jpg",
                "/5.jpg",
                "/0.jpg",
              ][i] || "",
            rating: profile ? null : 4.9 - i * 0.1,
            bio: profile ? "MBBS • " + profile[3] :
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
    }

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
        const hash = await bcrypt.hash(secret, 10);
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
      role === "operator" &&
      (!profile || user.license === "DEMO-" + (570 + i)) &&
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

          // Batch the idempotent slot upserts instead of hundreds of sequential
          // network round trips. Existing bookings and doctor edits are untouched.
          slotWrites.push({
            updateOne: {
              filter: { _id: user._id + date + start },
              update: {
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
                    fee: profile ? 750 + 100 * specialty : 700 + 100 * i,
                  }),
                },
              },
              upsert: true,
            },
          });
        }
      }
    }
  }
}

if (slotWrites.length) {
  try {
    await slots.bulkWrite(slotWrites, { ordered: false });
  } catch (error) {
    // An existing active overlapping doctor slot can legitimately collide with
    // a demo slot because of the unique time index. All other errors must surface.
    if (
      !Array.isArray(error.writeErrors) ||
      !error.writeErrors.length ||
      error.writeErrors.some((entry) => entry.code !== 11000) ||
      error.result?.getWriteConcernError?.()
    ) throw error;
  }
}

console.log("CareSync database seeding completed.");

await client.close();
