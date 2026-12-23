import dns from "node:dns";

import dotenv from "dotenv";

if (!process.env.CARESYNC_ISOLATED)
  dotenv.config({ override: process.env.NODE_ENV !== "production" });
if (process.env.NODE_ENV !== "production" && !process.env.CARESYNC_ISOLATED)
  dns.setServers(["8.8.8.8", "8.8.4.4"]);
if (
  process.env.NODE_ENV === "production" &&
  !/^https:\/\/[a-z0-9.-]+$/i.test(process.env.CLIENT_URL || "")
)
  throw Error(
    "Set CLIENT_URL to the HTTPS frontend origin without a trailing slash",
  );
import { MongoClient } from "mongodb";
import { randomUUID } from "node:crypto";

export const env = process.env,
  id = randomUUID,
  origin = env.CLIENT_URL?.replace(/\/+$/, "") || "http://localhost:3000",
  demo =
    env.DEMO === "true" &&
    /^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(origin) &&
    env.NODE_ENV !== "production";
if (!env.JWT_SECRET || env.JWT_SECRET.length < 32)
  throw Error("Set JWT_SECRET to at least 32 random characters");
export const client = await new MongoClient(env.MONGODB_URI).connect(),
  db = client.db(),
  users = db.collection("users"),
  slots = db.collection("slots"),
  departments = db.collection("departments"),
  tickets = db.collection("tickets");
if (
  env.NODE_ENV === "production" &&
  (await users.findOne({ demo: true }, { projection: { _id: 1 } }))
) {
  throw Error("Use a separate database without public local demo credentials");
}
await users.createIndex({ email: 1 }, { unique: true });
await slots.createIndex(
  { doctor: 1, date: 1, minutes: 1 },
  { unique: true, partialFilterExpression: { active: true } },
);
await slots.createIndex({ patient: 1, date: 1 });
export function check(ok, message = "Invalid request", status = 400) {
  if (!ok) throw Object.assign(Error(message), { status });
}
export const str = (x, n = 150) =>
  typeof x === "string" ? x.trim().slice(0, n) : "";
export function schedule(b) {
  const { date, start, end, mode } = b,
    fee = Number(b.fee);
  const minute = (t) => {
    check(/^([01]\d|2[0-3]):[0-5]\d$/.test(str(t)), "Invalid time");
    return +t.slice(0, 2) * 60 + +t.slice(3);
  };
  const a = minute(start),
    z = minute(end);
  check(
    typeof date === "string" &&
      /^\d{4}-\d\d-\d\d$/.test(date) &&
      Date.parse(date + "T" + start + ":00+06:00") > Date.now() &&
      new Date(date).toISOString().slice(0, 10) === date,
    "Choose a future date and time in Bangladesh",
  );
  check(
    z > a &&
      z - a <= 240 &&
      Number.isInteger(fee) &&
      fee >= 100 &&
      fee <= 50000 &&
      ["Online", "In-person"].includes(mode),
    "Check duration (1–240 minutes), mode and fee (৳100–50,000)",
  );
  return {
    date,
    start,
    end,
    mode,
    fee,
    minutes: Array.from({ length: z - a }, (_, i) => a + i),
    active: true,
    status: "Available",
  };
}
