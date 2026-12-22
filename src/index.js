import express from "express";
import cors from "cors";
import { env, origin, demo } from "./db.js";
import { auth } from "./auth.js";
import { catalog } from "./catalog.js";
import { appointments } from "./appointments.js";
import { payments, webhook } from "./payments.js";
import { analytics } from "./analytics.js";
import { assistant } from "./assistant.js";
import { receipt } from "./receipt.js";
const app = express();
app.disable("x-powered-by");
app.use(cors({ origin }));
app.post("/api/webhook", express.raw({ type: "application/json" }), webhook);
app.use(express.json({ limit: "4mb" }), (q, r, next) => {
  r.set("Cache-Control", "no-store");
  q.body ??= {};
  next();
});
app.get("/api/health", (q, r) => r.json({ ok: true }));
for (const register of [
  auth,
  catalog,
  appointments,
  payments,
  analytics,
  assistant,
  receipt,
])
  register(app);
app.use((q, r) => r.status(404).json({ error: "Route unavailable" }));
app.use((e, q, r, next) => {
  if (e.code === 11000)
    return r.status(409).json({ error: "Overlapping time or duplicate entry" });
  if ((e.status && e.status < 500) || e.status === 503)
    return r.status(e.status).json({ error: e.message });
  console.error(e.name, e.code);
  r.status(500).json({ error: "Request failed. Check server configuration." });
});
app.listen(env.PORT || 5000, demo ? "127.0.0.1" : "0.0.0.0", () =>
  console.log("CareSync API running"),
);
