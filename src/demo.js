import { MongoMemoryServer } from "mongodb-memory-server-core";
import { randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";
const db = await MongoMemoryServer.create({
  binary: { version: "7.0.14" },
  instance: {
    ip: "127.0.0.1",
    args:
      process.platform === "linux"
        ? [
            "--nounixsocket",
            "--setParameter",
            "diagnosticDataCollectionEnabled=false",
          ]
        : [],
  },
});
Object.assign(process.env, {
  CARESYNC_ISOLATED: "1", SSL_LOCAL_RELAY:"false", SSLCOMMERZ_STORE_ID:"", SSLCOMMERZ_STORE_PASSWORD:"", PAYMENT_CALLBACK_ORIGIN:"",
  MONGODB_URI: db.getUri("caresync_demo"),
  JWT_SECRET: randomBytes(48).toString("hex"),
  CLIENT_URL: "http://localhost:3000",
  PORT: "5000",
  DEMO: "true",
  NODE_ENV: "development",
  GOOGLE_CLIENT_ID: "",
  STRIPE_SECRET_KEY: "",
  STRIPE_WEBHOOK_SECRET: "",
  IMGBB_KEY: "",
  OPENAI_API_KEY: "",
});
const seed = spawnSync(process.execPath, ["src/seed.js"], { stdio: "inherit" });
if (seed.status !== 0) {
  await db.stop();
  process.exit(1);
}
for (const event of ["SIGINT", "SIGTERM"])
  process.once(event, async () => {
    await db.stop();
    process.exit();
  });
console.log(
  "Demo database resets when this process exits. Only use fictional records.",
);
await import("./index.js");
