import express from "express";
import cors from "cors";

import {
  env,
  origin,
  demo,
} from "./db.js";

import { auth } from "./auth.js";
import { catalog } from "./catalog.js";
import { appointments } from "./appointments.js";

import {
  payments,
  webhook,
} from "./payments.js";

import { sslPayments } from "./sslcommerz.js";

import { analytics } from "./analytics.js";
import { assistant } from "./assistant.js";
import { receipt } from "./receipt.js";

// ========================================
// EXPRESS SERVER
// ========================================

const app = express();

app.disable("x-powered-by");
if (env.RENDER === "true") app.set("trust proxy",1);
app.use((req,res,next)=>{
  res.set("X-Content-Type-Options","nosniff");
  res.set("Cache-Control","no-store");
  next();
});

// ========================================
// CORS CONFIGURATION
// ========================================

app.use(
  cors({
    origin,
  })
);

// ========================================
// STRIPE WEBHOOK
// ========================================

app.post(
  "/api/webhook",
  express.raw({
    type: "application/json",
  }),
  webhook
);

// ========================================
// JSON MIDDLEWARE
// ========================================

app.use(
  express.json({
    limit: "4mb",
  }),

  (req, res, next) => {
    res.set(
      "Cache-Control",
      "no-store"
    );

    req.body ??= {};

    next();
  }
);

// ========================================
// SERVER HEALTH CHECK
// ========================================

app.get("/api/health", (req, res) => {
  res.json({
    ok: true,
    assistant:env.OPENAI_API_KEY?.trim() ? "configured" : "directory",
    message: "CareSync API is running",
    stripe: Boolean(
      env.STRIPE_SECRET_KEY?.startsWith(
        "sk_test_"
      )
    ),
    sslcommerz:
      app.locals.sslEnabled === true,
  });
});

// ========================================
// REGISTER ALL ROUTES
// ========================================

for (const register of [
  auth,
  catalog,
  appointments,
  payments,
  sslPayments,
  analytics,
  assistant,
  receipt,
]) {
  register(app);
}

// ========================================
// ROUTE NOT FOUND
// ========================================

app.use((req, res) => {
  res.status(404).json({
    error: "Route unavailable",
  });
});

// ========================================
// GLOBAL ERROR HANDLER
// ========================================

app.use((error, req, res, next) => {
  if (error.code === 11000) {
    return res.status(409).json({
      error:
        "Overlapping time or duplicate entry",
    });
  }

  if (
    (error.status &&
      error.status < 500) ||
    error.status === 503
  ) {
    return res.status(error.status).json({
      error: error.message,
    });
  }

  console.error(
    "Server error:",
    error.name,
    error.code
  );

  res.status(500).json({
    error:
      "Request failed. Check server configuration.",
  });
});

// ========================================
// START SERVER
// ========================================

const PORT = env.PORT || 5051;

app.listen(
  PORT,
  demo ? "127.0.0.1" : "0.0.0.0",

  () => {
    console.log("==============================");

    console.log("CareSync API running");

    console.log(
      `Server: http://127.0.0.1:${PORT}`
    );

    console.log(
      "Stripe:",
      env.STRIPE_SECRET_KEY?.startsWith(
        "sk_test_"
      )
        ? "Test key loaded"
        : "Not configured"
    );

    console.log(
      "SSLCommerz:",
      app.locals.sslEnabled
        ? "Sandbox configured"
        : "Check configuration or relay"
    );

    console.log("==============================");
  }
);
