# CareSync API

Express and MongoDB handle signed JWTs, verified specialist search, doctor schedules, appointment ownership, payment verification, role dashboards, reviews, PDF receipts and optional AI routing.

[CareSync website](https://caresync-client-tau.vercel.app) · [Frontend source](https://github.com/diprorahman01/caresync-client)

For a disposable demo use http://localhost:5000/api/health. The persistent server defaults to port 5051 when PORT is unset. The example file sets PORT to 5000. The API is ready when the deployed /api/health returns JSON and /api/config lists the expected departments.

## Start a disposable demo

Use Node.js 22 or 24. Run npm ci and npm run demo. The temporary database resets on shutdown. The first start downloads MongoDB 7.0.14. Run npm test in another terminal against a fresh demo. This creates and changes fictional appointments.

Local users are admin@caresync.com, doctor@caresync.com and patient@caresync.com with password Admin@1234. These are disposable local fixtures only.

## Persistent setup and hosting

Copy .env.example to .env locally, or configure equivalent Render environment variables. Use a dedicated MongoDB URI including a database name, a fresh random JWT_SECRET and the exact browser CLIENT_URL without a trailing slash. Generate a random key using the following command.

~~~sh
node -e "console.log(require('node:crypto').randomBytes(48).toString('hex'))"
~~~

For local testing set DEMO=true and CLIENT_URL=http://localhost:3000. Run npm run seed then npm start. Demo records are added only for localhost outside production. Never reuse this database on a public server.

## Render deployment

Use Node 22 or 24, build with `npm ci`, and start with `npm run seed && npm start`. Leave PORT to Render. Set NODE_ENV=production, DEMO=false, CLIENT_URL=https://caresync-client-tau.vercel.app and a random JWT_SECRET of at least 32 characters. Set MONGODB_URI to a dedicated Atlas database, including the database name. Allow the service's outbound addresses in Atlas. The startup check blocks databases with known local demo accounts.

The seed command creates the department list. To add fictional profiles and two weeks of appointments on an isolated academic deployment, enable SEED_EVALUATION=true and generate different private values for EVAL_ADMIN_PASSWORD, EVAL_DOCTOR_PASSWORD and EVAL_PATIENT_PASSWORD (16 to 72 bytes each). The emails are the same as the local users above. Share the hosted passwords privately with the evaluator. The seed only inserts missing users and slots. Changing the variables does not rotate existing passwords. Keep real data off this deployment.

## Integrations

- Set SSLCOMMERZ_STORE_ID and SSLCOMMERZ_STORE_PASSWORD for the sandbox. Hosted callbacks use RENDER_EXTERNAL_URL automatically. On another host set PAYMENT_CALLBACK_ORIGIN to the public HTTPS backend origin. Local development can use SSL_LOCAL_RELAY=true with a tunnel forwarding only to 127.0.0.1:5052 and PAYMENT_CALLBACK_ORIGIN set to that HTTPS tunnel. The callback paths are /api/ssl/success, /api/ssl/fail, /api/ssl/cancel and /api/ssl/ipn. Payment status is verified server-side before confirmation.
- STRIPE_SECRET_KEY accepts a test key only. Set STRIPE_WEBHOOK_SECRET for the signed endpoint /api/webhook. Subscribe to checkout.session.completed, checkout.session.expired and checkout.session.async_payment_succeeded. Use Stripe test mode with BDT card checkout. Confirm the paid transaction in the admin dashboard.
- GOOGLE_CLIENT_ID must match a web client authorized for the exact frontend origin. New Google users are patients.
- IMGBB_KEY enables public avatar uploads. Never upload clinical documents.
- Set `GEMINI_API_KEY` and explicitly set `GEMINI_MODEL=gemini-3.5-flash-lite` to match the hosted assistant. The code default is a different model. Only the backend needs the key.
- `OPENAI_API_KEY` and `OPENAI_MODEL` are optional for a separate fallback. Leave the key blank for Gemini only. When no provider succeeds, the response is labelled directory only. Use fictional prompts only.
- For a quick check, sign in as a patient and ask a sample question. Check the AI guidance label and the Render log for a validated response. On HTTP 429 check the project's model quotas. On 503 or timeout check provider availability and request duration.

## Registration and transactions

Registration accepts either `avatar` (a public HTTPS URL of at most 500 characters without embedded credentials) or `image` (a base64 JPG, PNG or WebP up to 2 MB decoded). Both are optional. Only file uploads require ImgBB.

The admin overview returns the stored `provider` alongside the payment status, transaction ID and timestamp. Values include `stripe`, `sslcommerz` and `demo` for local simulation. Older records can have no provider. Confirm payment using the payment status, not the presence of a provider.

## Booking design

One document holds a slot and its reservation. A partial unique multikey index combines doctor, date and each occupied minute for active slots. Adjacent slots can share a boundary. An atomic findOneAndUpdate requires Available status and a future start. Payment changes Pending to Confirmed. Cancellation preserves the old record and creates fresh availability in a separate write. A failure between these writes may require a doctor to recreate a slot.

GET /api/analytics/operator uses match, group and project stages. GET /api/doctors accepts q, city, department, min, max, sort, page and limit. Protected endpoints recheck the account and permissions on each request. All dates and times are local to Dhaka.
