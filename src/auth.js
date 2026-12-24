import { env, users, id, check, str, departments } from "./db.js";
import jwt from "jsonwebtoken";
import bcrypt from "bcryptjs";
import { OAuth2Client } from "google-auth-library";
import { rateLimit } from "express-rate-limit";
export const safe = ({ hash, ...u }) => u;
export const guard =
  (...roles) =>
  async (req, res, next) => {
    let sub;
    try {
      sub = jwt.verify(
        req.headers.authorization?.split(" ")[1],
        env.JWT_SECRET,
        { algorithms: ["HS256"] },
      ).sub;
    } catch {
      check(false, "Please sign in", 401);
    }
    const u = await users.findOne({ _id: sub });
    check(u, "Session expired", 401);
    check(
      !u.suspended && (!roles.length || roles.includes(u.role)),
      "Access denied",
      403,
    );
    req.user = u;
    next();
  };
export const patient = guard("patient"),
  operator = guard("operator"),
  admin = guard("admin");
export function auth(app) {
  app.use("/api/auth", rateLimit({ windowMs: 60000, limit: 25 }));
  const session = (u, res) => {
    check(!u.suspended, "Account suspended", 403);
    res.json({
      user: safe(u),
      token: jwt.sign({ sub: u._id }, env.JWT_SECRET, { expiresIn: "8h" }),
    });
  };
  app.post(
    "/api/auth/:action",
    async ({ body: b, params: { action } }, res) => {
      let email = str(b.email).toLowerCase(),
        password = str(b.password, 100);
      if (action === "google") {
        check(env.GOOGLE_CLIENT_ID, "Google sign-in is not configured", 503);
        const ticket = await new OAuth2Client()
          .verifyIdToken({
            idToken: str(b.credential, 5000),
            audience: env.GOOGLE_CLIENT_ID,
          })
          .catch(() => null);
        const p = ticket?.getPayload();
        check(p?.email_verified, "Google verification failed", 401);
        email = p.email.toLowerCase();
        const u = await users.findOneAndUpdate(
          { email },
          {
            $setOnInsert: {
              _id: id(),
              name: p.name,
              email,
              avatar: p.picture,
              role: "patient",
              google: p.sub,
            },
          },
          { upsert: true, returnDocument: "after" },
        );
        check(
          u.google === p.sub,
          "Please use the original sign-in method",
          403,
        );
        return session(u, res);
      }
      check(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email), "Enter a valid email");
      if (action === "login") {
        const u = await users.findOne({ email });
        check(
          u?.hash && (await bcrypt.compare(password, u.hash)),
          "Incorrect email or password",
          401,
        );
        return session(u, res);
      }
      check(
        action === "register" &&
          str(b.name) &&
          ["operator", "patient"].includes(b.role),
        "Check your name and role",
      );
      check(
        password.length >= 6 &&
          /[A-Z]/.test(password) &&
          /[a-z]/.test(password) &&
          Buffer.byteLength(password) <= 72,
        "Use 6–72 bytes with uppercase and lowercase letters",
      );
      const avatar = str(b.avatar, 501);
      if (avatar) {
        check(!b.image, "Choose either an image URL or a file");
        const url = URL.canParse(avatar) ? new URL(avatar) : null;
        check(avatar.length <= 500 && url?.protocol === "https:" && !url.username && !url.password,
          "Enter a public HTTPS image URL without login details (500 characters maximum)");
      }
      const u = {
        _id: id(),
        name: str(b.name),
        email,
        role: b.role,
        hash: await bcrypt.hash(password, 12),
        avatar,
        verified: false,
      };
      if (u.role === "operator") {
        check(
          (await departments.findOne({ _id: str(b.department) })) &&
            str(b.clinic) &&
            str(b.city) &&
            str(b.license) &&
            /^https:\/\//.test(str(b.certificate)),
          "Complete all professional details",
        );
        for (const k of [
          "department",
          "clinic",
          "city",
          "license",
          "certificate",
        ])
          u[k] = str(b[k], 500);
      }
      if (b.image) {
        check(env.IMGBB_KEY, "Profile photo upload is not configured", 503);
        const image = b.image;
        check(typeof image === "string" && image.length <= 2796204 && /^[A-Za-z0-9+/]+={0,2}$/.test(image), "Invalid profile photo");
        const bytes = Buffer.from(image, "base64");
        const jpeg = bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
        const png = bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]));
        const webp = bytes.toString("ascii",0,4) === "RIFF" && bytes.toString("ascii",8,12) === "WEBP";
        check(bytes.length <= 2 * 1024 * 1024 && (jpeg || png || webp), "Choose a JPG, PNG or WebP photo up to 2 MB");
        check(!(await users.findOne({email})), "Email already registered", 409);
        const form = new FormData();
        form.append("image", image);
        const response = await fetch("https://api.imgbb.com/1/upload?key=" + encodeURIComponent(env.IMGBB_KEY), {method:"POST",body:form,signal:AbortSignal.timeout(15000)}).catch(() => null);
        check(response?.ok, "Photo upload unavailable. Try again or remove the photo.", 503);
        const result = await response.json();
        check(result.success && /^https:\/\//.test(result.data?.url || ""), "Photo upload failed", 503);
        u.avatar = result.data.url;
      }
      await users.insertOne(u);
      session(u, res);
    },
  );
  app.get("/api/me", guard(), (q, r) => r.json(safe(q.user)));
  app.patch("/api/me", guard(), async ({ user, body: b }, r) => {
    const update = {
      name: str(b.name),
      bio: str(b.bio, 800),
      phone: str(b.phone),
      avatar: str(b.avatar, 600),
    };
    check(update.name, "Name required");
    if (b.image) {
      check(env.IMGBB_KEY, "ImgBB is not configured", 503);
      const form = new FormData();
      form.append("image", str(b.image, 3000000));
      const v = await fetch(
        "https://api.imgbb.com/1/upload?key=" + env.IMGBB_KEY,
        { method: "POST", body: form },
      ).then((x) => x.json());
      check(v.success, "Upload failed");
      update.avatar = v.data.url;
    }
    r.json(
      safe(
        await users.findOneAndUpdate(
          { _id: user._id },
          { $set: update },
          { returnDocument: "after" },
        ),
      ),
    );
  });
  app.post("/api/saved/:doc", patient, async ({ user, params }, r) => {
    const op = user.saved?.includes(params.doc) ? "$pull" : "$addToSet";
    r.json(
      safe(
        await users.findOneAndUpdate(
          { _id: user._id },
          { [op]: { saved: params.doc } },
          { returnDocument: "after" },
        ),
      ),
    );
  });
}
