# CareSync API

Express and MongoDB handle signed JWTs, verified specialist search, doctor schedules, appointment ownership, payment verification, role dashboards, reviews, PDF receipts and optional AI routing.

Live API URL pending deployment. Local health check at http://localhost:5000/api/health.

## Start a disposable demo

Use Node.js 22 or 24. Run npm ci and npm run demo. The temporary database resets on shutdown. The first start downloads MongoDB 7.0.14. Run npm test in another terminal against a fresh demo. This creates and changes fictional appointments.

Local users are admin@caresync.com, doctor@caresync.com and patient@caresync.com with password Admin@1234. These are disposable local fixtures only.

## Persistent setup and hosting

Copy .env.example to .env locally, or configure equivalent Render environment variables. Use a dedicated MongoDB URI including a database name, a fresh random JWT_SECRET and the exact browser CLIENT_URL without a trailing slash. Generate a random key using the following command.

~~~sh
node -e "console.log(require('node:crypto').randomBytes(48).toString('hex'))"
~~~

For local testing set DEMO=true and CLIENT_URL=http://localhost:3000. Run npm run seed then npm start. Demo records are added only for localhost outside production. Never reuse this database on a public server.

For Render set DEMO=false, NODE_ENV=production and use a separate MongoDB Atlas database with network access configured for your service. Build with npm ci and start with npm start. Run npm run seed once to create the departments. Register an account, then use your authorized Atlas console to set that account's role to admin in users. Register a doctor, approve the application and add slots. Create isolated evaluator accounts. Do not promote strangers or deploy the local test passwords.

- STRIPE_SECRET_KEY accepts a test key only. Set STRIPE_WEBHOOK_SECRET for the signed endpoint /api/webhook. Subscribe to checkout.session.completed, checkout.session.expired and checkout.session.async_payment_succeeded. Use Stripe test mode with BDT card checkout. Confirm the paid transaction in the admin dashboard.
- GOOGLE_CLIENT_ID must match a web client authorized for the exact frontend origin. New Google users are patients.
- IMGBB_KEY enables public avatar uploads. Never upload clinical documents.
- OPENAI_API_KEY enables department routing through chat completions. OPENAI_MODEL selects the model. Without a key, replies are explicitly directory-only. Only use fictional prompts.

## Booking design

One document holds a slot and its reservation. A partial unique multikey index combines doctor, date and each occupied minute for active slots. Adjacent slots can share a boundary. An atomic findOneAndUpdate requires Available status and a future start. Payment changes Pending to Confirmed. Cancellation preserves the old record and creates fresh availability in a separate write. A failure between these writes may require a doctor to recreate a slot.

GET /api/analytics/operator uses match, group and project stages. GET /api/doctors accepts q, city, department, min, max, sort, page and limit. Protected endpoints recheck the account and permissions on each request. All dates and times are local to Dhaka.
