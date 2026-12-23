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

// Verified doctor configuration
export const verified = {
  role: "operator",
  verified: true,
  suspended: { $ne: true },
};

// Bangladesh time configuration
export const future = () => {
  const now = new Date(
    Date.now() + 21600000
  ).toISOString();

  return {
    $or: [
      {
        date: {
          $gt: now.slice(0, 10),
        },
      },
      {
        date: now.slice(0, 10),
        start: {
          $gt: now.slice(11, 16),
        },
      },
    ],
  };
};

export function catalog(app) {

  // ========================================
  // APPLICATION CONFIGURATION
  // ========================================

  app.get("/api/config", async (q, r) => {

    // Stripe test configuration
    const stripeEnabled = Boolean(
      env.STRIPE_SECRET_KEY
        ?.trim()
        .startsWith("sk_test_")
    );

    // SSLCommerz sandbox configuration
    const sslEnabled =
      app.locals.sslEnabled === true;

    // Local demonstration payment
    const localPayment =
      demo &&
      !stripeEnabled &&
      !sslEnabled;

    r.json({
      departments:
        await departments.distinct("name"),

      demo,

      google:
        env.GOOGLE_CLIENT_ID || "",

      stripe: stripeEnabled,

      sslcommerz: sslEnabled,

      localPay: localPayment,

      doctors:
        await users.countDocuments(verified),

      completed:
        await slots.countDocuments({
          status: "Completed",
        }),
    });
  });

  // ========================================
  // GET ALL VERIFIED DOCTORS
  // ========================================

  app.get(
    "/api/doctors",
    async ({ query: q }, r) => {

      // Safe search expression
      const rx = (v) =>
        new RegExp(
          str(v, 70).replace(
            /[.*+?^${}()|[\]\\]/g,
            "\\$&"
          ),
          "i"
        );

      const filter = {
        ...verified,
      };

      // Department filter
      if (q.department) {
        filter.department = str(
          q.department
        );
      }

      // City filter
      if (q.city) {
        filter.city = rx(q.city);
      }

      // Doctor search
      if (q.q) {
        filter.$or = [
          "name",
          "department",
          "city",
          "clinic",
          "bio",
        ].map((k) => ({
          [k]: rx(q.q),
        }));
      }

      // Saved specialists
      if (q.ids) {
        filter._id = {
          $in: str(q.ids, 3000).split(","),
        };
      }

      // Pagination
      const page = Math.max(
        1,
        Math.min(
          1000,
          parseInt(q.page) || 1
        )
      );

      const limit = Math.max(
        1,
        Math.min(
          24,
          parseInt(q.limit) || 6
        )
      );

      // Available appointment slots
      const available = {
        active: true,
        status: "Available",

        ...future(),

        fee: {
          $gte: Number(q.min || 0),
          $lte: Number(q.max || 50000),
        },
      };

      // Minimum consultation fee
      const fees = await slots
        .aggregate([
          {
            $match: available,
          },
          {
            $group: {
              _id: "$doctor",
              fee: {
                $min: "$fee",
              },
            },
          },
        ])
        .toArray();

      // Consultation fee filter
      if (q.min || q.max) {
        filter.$and = [
          {
            _id: {
              $in: fees.map(
                (f) => f._id
              ),
            },
          },
        ];
      }

      // Retrieve public doctor information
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

      // Sorting and pagination
      const docs = await cursor
        .sort(
          q.sort === "name"
            ? {
                name: 1,
                _id: 1,
              }
            : {
                rating: -1,
                _id: 1,
              }
        )
        .skip((page - 1) * limit)
        .limit(limit)
        .toArray();

      // Return doctors
      r.json({
        total:
          await users.countDocuments(filter),

        docs: docs.map((d) => ({
          ...d,

          fee: fees.find(
            (f) => f._id === d._id
          )?.fee,
        })),
      });
    }
  );

  // ========================================
  // GET INDIVIDUAL DOCTOR APPOINTMENT SLOTS
  // ========================================

  app.get(
    "/api/doctors/:doc",
    async ({ params }, r) => {

      const doctor = params.doc;

      // Verify doctor availability
      check(
        await users.findOne({
          _id: doctor,
          ...verified,
        }),

        "Specialist unavailable",

        404
      );

      // Retrieve available slots
      const availableSlots = await slots
        .find(
          {
            doctor,
            status: "Available",
            active: true,

            ...future(),
          },
          {
            projection: {
              date: 1,
              start: 1,
              end: 1,
              fee: 1,
              mode: 1,
            },
          }
        )
        .sort({
          date: 1,
          start: 1,
        })
        .toArray();

      r.json(availableSlots);
    }
  );

  // ========================================
  // CONTACT AND SUPPORT
  // ========================================

  app.post(
    "/api/contact",
    async ({ body: b }, r) => {

      const t = {
        _id: id(),
        created: new Date(),
      };

      // Validate contact form
      for (const k of [
        "name",
        "email",
        "subject",
        "message",
      ]) {
        t[k] = str(b[k], 1500);

        check(
          t[k],
          "Please fill all fields"
        );
      }

      // Save support ticket
      await tickets.insertOne(t);

      // Return ticket reference
      r.json({
        reference: t._id.slice(0, 8),
      });
    }
  );
}