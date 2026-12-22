import Stripe from "stripe";
import { slots, env, check, origin, demo, id } from "./db.js";
import { patient } from "./auth.js";
const stripe = env.STRIPE_SECRET_KEY ? new Stripe(env.STRIPE_SECRET_KEY) : null;
if (stripe && !env.STRIPE_SECRET_KEY.startsWith("sk_test_"))
  throw Error("Use a Stripe test key");
async function reconcile(s) {
  const filter = {
    _id: s.metadata.booking,
    checkout: s.id,
    status: "Pending",
    fee: s.amount_total / 100,
  };
  if (s.status === "expired")
    await slots.updateOne(filter, { $unset: { checkout: 1 } });
  if (s.payment_status === "paid" && s.currency === "bdt" && !s.livemode)
    await slots.updateOne(filter, {
      $set: {
        payment: "Paid",
        room: id(),
        status: "Confirmed",
        paidAt: new Date(),
        transaction: s.payment_intent,
      },
    });
}
export async function webhook(q, r) {
  check(stripe && env.STRIPE_WEBHOOK_SECRET, "Webhook unavailable", 503);
  let e;
  try {
    e = stripe.webhooks.constructEvent(
      q.body,
      q.headers["stripe-signature"],
      env.STRIPE_WEBHOOK_SECRET,
    );
  } catch {
    check(false, "Invalid signature");
  }
  if (
    [
      "checkout.session.completed",
      "checkout.session.expired",
      "checkout.session.async_payment_succeeded",
    ].includes(e.type)
  )
    await reconcile(e.data.object);
  r.json({ received: true });
}
export function payments(app) {
  app.post("/api/pay/:id", patient, async ({ params, user, body }, r) => {
    const filter = { _id: params.id, patient: user._id, status: "Pending" };
    const a = await slots.findOne(filter);
    check(a, "Appointment is no longer pending", 409);
    if (!stripe) {
      check(
        demo && body.simulate === true,
        "Stripe test keys are required",
        503,
      );
      check(
        (
          await slots.updateOne(
            { ...filter, checkout: { $exists: false } },
            {
              $set: {
                payment: "Paid",
                room: id(),
                status: "Confirmed",
                paidAt: new Date(),
                transaction: "DEMO-" + id(),
              },
            },
          )
        ).modifiedCount,
        "Refresh appointments",
        409,
      );
      return r.json({ url: origin + "/success" });
    }
    if (a.checkout) {
      let s = await stripe.checkout.sessions.retrieve(a.checkout);
      if (body.release && s.status === "open")
        s = await stripe.checkout.sessions.expire(s.id);
      await reconcile(s);
      return r.json({
        url:
          s.url ||
          origin + (s.payment_status === "paid" ? "/success" : "/cancel"),
      });
    }
    const s = await stripe.checkout.sessions.create(
      {
        mode: "payment",
        payment_method_types: ["card"],
        metadata: { booking: a._id },
        line_items: [
          {
            price_data: {
              currency: "bdt",
              unit_amount: a.fee * 100,
              product_data: { name: "CareSync consultation" },
            },
            quantity: 1,
          },
        ],
        success_url: origin + "/success?session={CHECKOUT_SESSION_ID}",
        cancel_url: origin + "/cancel?booking=" + encodeURIComponent(a._id),
      },
      { idempotencyKey: "appointment-" + a._id + "-" + (a.attempt || 0) },
    );
    const saved = await slots.updateOne(
      { ...filter, checkout: { $exists: false } },
      { $set: { checkout: s.id }, $inc: { attempt: 1 } },
    );
    check(saved.modifiedCount, "Reload this appointment", 409);
    r.json({ url: s.url });
  });
  app.post("/api/verify/:session", patient, async ({ params, user }, r) => {
    check(
      stripe &&
        (await slots.findOne({ checkout: params.session, patient: user._id })),
      "Checkout unavailable",
      404,
    );
    const s = await stripe.checkout.sessions.retrieve(params.session);
    await reconcile(s);
    r.json({ paid: s.payment_status === "paid" });
  });
}
