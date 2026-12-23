import Stripe from "stripe";

import {
  slots,
  env,
  check,
  origin,
  demo,
  id,
} from "./db.js";

import { patient } from "./auth.js";

// ========================================
// STRIPE CONFIGURATION
// ========================================

const stripeKey = env.STRIPE_SECRET_KEY?.trim();

if (stripeKey && !stripeKey.startsWith("sk_test_")) {
  throw new Error("Please use a Stripe test secret key");
}

const stripe = stripeKey
  ? new Stripe(stripeKey)
  : null;

const clientURL = origin.replace(/\/+$/, "");

console.log(
  "Stripe configuration:",
  stripe ? "Test key loaded" : "Not configured"
);

console.log("Client URL:", clientURL);

// ========================================
// SAFE PAYMENT ERROR HANDLER
// ========================================

function paymentError(error, res, stage) {
  console.error("Payment error:", {
    stage,
    type: error.type || error.name,
    code: error.code,
    status: error.statusCode || error.status,
    parameter: error.param,
    requestId: error.requestId,
  });

  if (
    error.status &&
    error.status >= 400 &&
    error.status < 500 &&
    !error.type
  ) {
    return res.status(error.status).json({
      error: error.message,
    });
  }

  const messages = {
    StripeAuthenticationError:
      "Stripe authentication failed.",

    StripeInvalidRequestError:
      "Stripe rejected the checkout request.",

    StripeConnectionError:
      "Unable to connect to Stripe.",

    StripePermissionError:
      "Stripe permission denied.",

    StripeRateLimitError:
      "Too many requests. Please try again.",

    StripeIdempotencyError:
      "Checkout conflict. Please refresh.",
  };

  const message =
    messages[error.type] ||
    "Payment request failed.";

  return res.status(500).json({
    error: demo
      ? `${message} Stage: ${stage}. Code: ${
          error.code || error.type || error.name
        }`
      : message,
  });
}

// ========================================
// PAYMENT VERIFICATION
// ========================================

async function reconcile(session) {
  const bookingId = session.metadata?.booking;

  if (!bookingId || session.livemode !== false) {
    return false;
  }

  const filter = {
    _id: bookingId,
    checkout: session.id,
    status: "Pending",
    payment: "Unpaid",
    provider: { $ne: "sslcommerz" },
  };

  // Expired checkout
  if (session.status === "expired") {
    await slots.updateOne(filter, {
      $unset: {
        checkout: 1,
        provider: 1,
      },
    });

    return false;
  }

  // Verify Stripe payment
  if (
    session.payment_status !== "paid" ||
    session.currency !== "bdt" ||
    !Number.isSafeInteger(session.amount_total) ||
    !session.payment_intent
  ) {
    return false;
  }

  const transaction =
    typeof session.payment_intent === "string"
      ? session.payment_intent
      : session.payment_intent.id;

  if (!transaction) return false;

  await slots.updateOne(
    {
      ...filter,
      fee: session.amount_total / 100,
    },
    {
      $set: {
        payment: "Paid",
        status: "Confirmed",
        provider: "stripe",
        paidAt: new Date(),
        transaction,
        room: id(),
      },
    }
  );

  const confirmed = await slots.findOne({
    _id: bookingId,
    checkout: session.id,
    payment: "Paid",
    transaction,
    fee: session.amount_total / 100,
  });

  if (confirmed) {
    console.log("Stripe payment verified successfully");
  }

  return Boolean(confirmed);
}

// ========================================
// STRIPE WEBHOOK
// ========================================

export async function webhook(req, res) {
  if (!stripe || !env.STRIPE_WEBHOOK_SECRET) {
    return res.status(503).json({
      error: "Stripe webhook is not configured",
    });
  }

  let event;

  try {
    event = stripe.webhooks.constructEvent(
      req.body,
      req.headers["stripe-signature"],
      env.STRIPE_WEBHOOK_SECRET.trim()
    );
  } catch {
    console.error("Invalid Stripe webhook signature");

    return res.status(400).json({
      error: "Invalid webhook signature",
    });
  }

  try {
    const supportedEvents = [
      "checkout.session.completed",
      "checkout.session.expired",
      "checkout.session.async_payment_succeeded",
    ];

    if (supportedEvents.includes(event.type)) {
      await reconcile(event.data.object);
    }

    return res.json({
      received: true,
    });
  } catch (error) {
    return paymentError(
      error,
      res,
      "Webhook verification"
    );
  }
}

// ========================================
// PAYMENT ROUTES
// ========================================

export function payments(app) {

  // ======================================
  // CREATE STRIPE CHECKOUT SESSION
  // ======================================

  app.post(
    "/api/pay/:id",
    patient,
    async (req, res) => {
      let stage = "Appointment lookup";

      try {
        const { params, user } = req;

        const body = req.body || {};

        const filter = {
          _id: params.id,
          patient: user._id,
          status: "Pending",
          payment: "Unpaid",
        };

        const appointment =
          await slots.findOne(filter);

        check(
          appointment,
          "Appointment is unavailable or already paid",
          409
        );

        // Prevent simultaneous gateway payments
        check(
          appointment.provider !== "sslcommerz",
          "Complete or cancel SSLCommerz payment first",
          409
        );

        if (body.release === true && !appointment.checkout) return res.json({url:clientURL+"/cancel"});
        if(demo && !stripe && !app.locals.sslEnabled && body.simulate===true){
          const saved=await slots.updateOne({...filter,checkout:{$exists:false}},{$set:{payment:"Paid",provider:"demo",room:id(),status:"Confirmed",paidAt:new Date(),transaction:"DEMO-"+id()}});
          check(saved.modifiedCount,"Refresh appointments",409);
          return res.json({url:clientURL+"/success"});
        }
        // Check Stripe configuration
        check(
          stripe,
          "Stripe secret key is missing",
          503
        );

        // Validate consultation fee
        const fee = Number(appointment.fee);

        check(
          Number.isFinite(fee) && fee > 0,
          "Invalid consultation fee",
          400
        );

        const amount = Math.round(fee * 100);

        check(
          Number.isSafeInteger(amount) &&
            amount / 100 === fee,
          "Invalid payment amount",
          400
        );

        // Existing checkout session
        if (appointment.checkout) {
          stage = "Retrieve existing Stripe session";

          let session =
            await stripe.checkout.sessions.retrieve(
              appointment.checkout
            );

          if (
            body.release === true &&
            session.status === "open"
          ) {
            stage = "Expire Stripe session";

            session =
              await stripe.checkout.sessions.expire(
                session.id
              );
          }

          stage = "Verify existing session";

          const paid = await reconcile(session);

          if (paid) {
            return res.json({
              url: clientURL + "/success",
            });
          }

          if (session.status === "expired") {
            return res.json({
              url: clientURL + "/cancel",
            });
          }

          if (session.url) {
            return res.json({
              url: session.url,
            });
          }

          return res.status(409).json({
            error:
              "Payment verification pending. Refresh your dashboard.",
          });
        }

        if (body.release === true) {
          return res.json({
            url: clientURL + "/cancel",
          });
        }

        // Create a new Stripe checkout
        stage = "Create Stripe checkout";

        console.log("Creating Stripe checkout", {
          currency: "bdt",
          fee,
          amount,
        });

        const session =
          await stripe.checkout.sessions.create(
            {
              mode: "payment",

              allowed_payment_method_types: ["card"],

              line_items: [
                {
                  price_data: {
                    currency: "bdt",

                    product_data: {
                      name: "CareSync consultation",
                    },

                    unit_amount: amount,
                  },

                  quantity: 1,
                },
              ],

              metadata: {
                booking: String(appointment._id),
              },

              success_url:
                clientURL +
                "/success?session={CHECKOUT_SESSION_ID}",

              cancel_url:
                clientURL +
                "/cancel?booking=" +
                encodeURIComponent(appointment._id),
            },
            {
  idempotencyKey:
    "caresync-stripe-v2-" +
    appointment._id +
    "-" +
    (appointment.attempt || 0),
},
          );

        check(
          session.url,
          "Stripe did not return a checkout URL",
          503
        );

        console.log("Stripe checkout created");

        // Save checkout information
        stage = "Save checkout in MongoDB";

        const saved = await slots.updateOne(
          {
            ...filter,
            checkout: { $exists: false },
          },
          {
            $set: {
              checkout: session.id,
              provider: "stripe",
            },

            $inc: {
              attempt: 1,
            },
          }
        );

        check(
          saved.modifiedCount === 1,
          "Please refresh your appointment",
          409
        );

        console.log("Stripe checkout saved");

        return res.json({
          success: true,
          url: session.url,
        });
      } catch (error) {
        return paymentError(error, res, stage);
      }
    }
  );

  // ======================================
  // VERIFY STRIPE CHECKOUT
  // ======================================

  app.post(
    "/api/verify/:session",
    patient,
    async (req, res) => {
      let stage = "Find checkout";

      try {
        const { params, user } = req;

        check(
          stripe,
          "Stripe is unavailable",
          503
        );

        const appointment = await slots.findOne({
          checkout: params.session,
          patient: user._id,
          provider: { $ne: "sslcommerz" },
        });

        check(
          appointment,
          "Checkout unavailable",
          404
        );

        stage = "Retrieve Stripe payment";

        const session =
          await stripe.checkout.sessions.retrieve(
            params.session
          );

        stage = "Confirm payment in MongoDB";

        const paid = await reconcile(session);

        return res.json({
          success: true,
          paid,
          paymentStatus: session.payment_status,
        });
      } catch (error) {
        return paymentError(error, res, stage);
      }
    }
  );
}
