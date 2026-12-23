import express from "express";
import { randomBytes } from "node:crypto";

import {
  db,
  env,
  slots,
  check,
  id,
  origin,
  demo,
} from "./db.js";

import { patient } from "./auth.js";

// ========================================
// SSLCOMMERZ SANDBOX CONFIGURATION
// ========================================

const host = "https://sandbox.sslcommerz.com";

const sessions = db.collection("ssl_sessions");

const base = (env.PAYMENT_CALLBACK_ORIGIN || "")
  .trim()
  .replace(/\/$/, "");

const store = env.SSLCOMMERZ_STORE_ID;

const password = env.SSLCOMMERZ_STORE_PASSWORD;

// ========================================
// SSLCOMMERZ API REQUEST
// ========================================

async function gateway(path, data, post = false) {
  const params = new URLSearchParams({
    ...data,
    store_id: store,
    store_passwd: password,
    format: "json",
  });

  const response = await fetch(
    host + path + (post ? "" : "?" + params),
    {
      method: post ? "POST" : "GET",
      body: post ? params : undefined,
      redirect: "error",
      signal: AbortSignal.timeout(15000),
    }
  );

  check(
    response.ok,
    "Sandbox unavailable",
    503
  );

  return response.json();
}

// ========================================
// VERIFY AND CONFIRM PAYMENT
// ========================================

async function settle(a, val) {
  if (a.payment === "Paid") {
    return "/success";
  }

  const filter = {
    _id: a._id,
    checkout: a.checkout,
    provider: "sslcommerz",
    status: "Pending",
    payment: "Unpaid",
  };

  // Check existing payment session
  if (!val) {
    const s = await sessions.findOne({
      _id: a.checkout,
    });

    check(
      s,
      "Checkout needs review",
      409
    );

    const state = await gateway(
      "/validator/api/merchantTransIDvalidationAPI.php",
      {
        sessionkey: s.key,
      }
    );

    check(
      state.tran_id === a.checkout,
      "Cannot verify session yet",
      409
    );

    // Cancelled or failed payment
    if (
      [
        "CANCELLED",
        "CANCELED",
        "FAILED",
        "EXPIRED",
      ].includes(state.status)
    ) {
      await slots.updateOne(filter, {
        $unset: {
          checkout: 1,
          provider: 1,
        },
      });

      return state.status.startsWith("CANCEL")
        ? "/cancel"
        : "/fail";
    }

    if (
      !["VALID", "VALIDATED"].includes(
        state.status
      ) ||
      !state.val_id
    ) {
      return null;
    }

    val = state.val_id;
  }

  // Verify transaction with SSLCommerz
  const v = await gateway(
    "/validator/api/validationserverAPI.php",
    {
      val_id: val,
    }
  );

  check(
    ["VALID", "VALIDATED"].includes(v.status) &&
      v.tran_id === a.checkout &&
      v.val_id === val &&
      v.currency === "BDT" &&
      Number(v.amount) === a.fee &&
      String(v.risk_level) === "0" &&
      Boolean(v.bank_tran_id),

    "Payment needs verification. Do not pay again.",
    409
  );

  // Update MongoDB appointment
  await slots.updateOne(filter, {
    $set: {
      payment: "Paid",
      status: "Confirmed",
      room: id(),
      paidAt: new Date(),
      transaction: v.bank_tran_id,
    },
  });

  check(
    await slots.findOne({
      _id: a._id,
      checkout: a.checkout,
      payment: "Paid",
    }),

    "Payment needs review",
    409
  );

  return "/success";
}

// ========================================
// SSLCOMMERZ PAYMENT ROUTES
// ========================================

export function sslPayments(app) {
  app.locals.sslEnabled = false;

  if (
    !demo ||
    env.SSL_LOCAL_RELAY !== "true"
  ) {
    return;
  }

  // Separate callback server
  const relay = express();

  relay.get("/health", (req, res) => {
    res.json({
      relay: true,
    });
  });

  relay.use(
    express.urlencoded({
      extended: false,
      limit: "32kb",
    })
  );

  // ======================================
  // SUCCESS, FAIL, CANCEL AND IPN
  // ======================================

  relay.post(
    "/api/ssl/:action",
    async (req, res) => {
      const action = req.params.action;

      if (
        ![
          "success",
          "fail",
          "cancel",
          "ipn",
        ].includes(action)
      ) {
        return res.sendStatus(404);
      }

      try {
        const {
          tran_id,
          val_id,
        } = req.body || {};

        check(
          typeof tran_id === "string" &&
            /^CS[a-f0-9]{26}$/.test(tran_id)
        );

        check(
          !val_id ||
            (typeof val_id === "string" &&
              val_id.length < 150)
        );

        const a = await slots.findOne({
          checkout: tran_id,
          provider: "sslcommerz",
        });

        check(
          a,
          "Unknown checkout",
          404
        );

        const target = await settle(
          a,
          val_id
        );

        if (action === "ipn") {
          return res.sendStatus(
            target ? 200 : 409
          );
        }

        res.redirect(
          303,
          origin +
            (target || "/dashboard/patient")
        );
      } catch (e) {
        console.error(
          "SSL callback verification failed",
          e.name,
          e.status
        );

        if (action === "ipn") {
          return res.sendStatus(409);
        }

        res.redirect(
          303,
          origin + "/dashboard/patient"
        );
      }
    }
  );

  // ======================================
  // START CALLBACK SERVER ON PORT 5052
  // ======================================

  relay
    .listen(5052, "127.0.0.1")
.once("listening", () => {
      app.locals.sslEnabled = Boolean(
        store &&
          password &&
          /^https:\/\/[a-z0-9-]+\.trycloudflare\.com$/i.test(
            base
          )
      );

      console.log(
        "SSL relay on 5052. Configured:",
        app.locals.sslEnabled
      );
    })
    .on("error", (e) => {
      console.error(
        "SSL relay failed",
        e.code
      );
    });

  // ======================================
  // INITIATE PAYMENT
  // ======================================

  app.post(
    "/api/ssl/pay/:id",
    patient,
    async (req, res) => {
      check(
        app.locals.sslEnabled,
        "Check SSLCommerz settings",
        503
      );

      const filter = {
        _id: req.params.id,
        patient: req.user._id,
        status: "Pending",
        payment: "Unpaid",
      };

      const a = await slots.findOne(filter);

      check(
        a,
        "Refresh appointments",
        409
      );

      // Resume existing checkout
      if (a.checkout) {
        check(
          a.provider === "sslcommerz",
          "Finish Stripe checkout first",
          409
        );

        const target = await settle(a);

        if (target) {
          return res.json({
            url: origin + target,
          });
        }

        const s = await sessions.findOne({
          _id: a.checkout,
        });

        return res.json({
          url: s.url,
        });
      }

      // Generate unique transaction ID
      const ref =
        "CS" +
        randomBytes(13).toString("hex");

      const cb = base + "/api/ssl/";

      // Create sandbox payment
      const result = await gateway(
        "/gwprocess/v4/api.php",
        {
          tran_id: ref,

          total_amount: String(a.fee),

          currency: "BDT",

          success_url: cb + "success",

          fail_url: cb + "fail",

          cancel_url: cb + "cancel",

          ipn_url: cb + "ipn",

          shipping_method: "NO",

          product_name: "Demo appointment",

          product_category: "Services",

          product_profile: "non-physical-goods",

          cus_name: "Demo Customer",

          cus_email: "customer@example.com",

          cus_phone: "01700000000",

          cus_add1: "Demo Road",

          cus_city: "Dhaka",

          cus_state: "Dhaka",

          cus_postcode: "1205",

          cus_country: "Bangladesh",
        },
        true
      );

      check(
        result.status === "SUCCESS" &&
          result.sessionkey &&
          result.GatewayPageURL,

        "Sandbox rejected checkout. Check store credentials.",
        503
      );

      const url = new URL(
        result.GatewayPageURL
      );

      check(
        url.origin === host,
        "Unexpected checkout address",
        503
      );

      // Save checkout session in MongoDB
      await sessions.insertOne({
        _id: ref,
        key: result.sessionkey,
        url: url.href,
      });

      // Lock appointment to this payment
      const saved = await slots.updateOne(
        {
          ...filter,
          checkout: {
            $exists: false,
          },
        },
        {
          $set: {
            checkout: ref,
            provider: "sslcommerz",
          },
        }
      );

      check(
        saved.modifiedCount,
        "Refresh appointments",
        409
      );

      // Redirect patient to payment gateway
      res.json({
        url: url.href,
      });
    }
  );
}