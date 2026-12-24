const express = require("express");
const multer = require("multer");
const crypto = require("crypto");
const path = require("path");
const fs = require("fs");

const app = express();
const PORT = process.env.PORT || 3000;

const BOT_TOKEN = (process.env.BOT_TOKEN || "").trim();
const ADMIN_CHAT_ID = (process.env.ADMIN_CHAT_ID || "7649619488").trim();
const SECRET_KEY = (process.env.ADMIN_KEY || "6236").trim();

// --- ABA PayWay Config ---
const PAYWAY_MERCHANT_ID = (process.env.PAYWAY_MERCHANT_ID || "").trim();
const PAYWAY_API_KEY = (process.env.PAYWAY_API_KEY || "").trim();
const PAYWAY_CHECKOUT_URL = (
  process.env.PAYWAY_CHECKOUT_URL ||
  "https://checkout-sandbox.payway.com.kh/api/payment-gateway/v1/payments/purchase"
).trim();
const PAYWAY_PUSHBACK_SECRET = (process.env.PAYWAY_PUSHBACK_SECRET || "").trim();

// --- Bakong KHQR Config (ជម្រើសបម្រុង) ---
const BAKONG_API_BASE = (process.env.BAKONG_API_BASE || "https://api-bakong.nbc.gov.kh")
  .trim()
  .replace(/\/+$/, "");
const BAKONG_TOKEN = (process.env.BAKONG_TOKEN || "").trim();
const BAKONG_ACCOUNT_ID = (process.env.BAKONG_ACCOUNT_ID || "").trim();

function normalizeMiniAppUrl(raw) {
  let val = String(raw || "https://ai-drama-mini-app.onrender.com").trim();
  const mdMatch = val.match(/\((https?:\/\/[^)\s]+)\)/i);
  if (mdMatch) val = mdMatch[1];
  val = val.replace(/^["'<\[]+|["'>\]]+$/g, "").trim();
  return val.replace(/\/+$/, "");
}

const MINI_APP_URL = normalizeMiniAppUrl(process.env.MINI_APP_URL);

// ប្រើ /var/data បើមានកំណត់ក្នុង DATA_DIR ដើម្បីរក្សាទិន្នន័យកុំឱ្យបាត់ពេល Deploy ថ្មី
const BASE_DATA_DIR = process.env.DATA_DIR || __dirname;
const UPLOADS_DIR = path.join(BASE_DATA_DIR, "uploads");
const POSTERS_DIR = path.join(UPLOADS_DIR, "posters");
const RECEIPTS_DIR = path.join(BASE_DATA_DIR, "receipts");
const DATA_FILE = path.join(BASE_DATA_DIR, "dramas.json");
const WALLETS_FILE = path.join(BASE_DATA_DIR, "wallets.json");
const PAYMENTS_FILE = path.join(BASE_DATA_DIR, "payments.json");
const PROCESSED_TX_FILE = path.join(BASE_DATA_DIR, "processed_tx.json");
const KHQR_SESSIONS_FILE = path.join(BASE_DATA_DIR, "khqr_sessions.json");
const PAYWAY_ORDERS_FILE = path.join(BASE_DATA_DIR, "payway_orders.json");
const LOGO_FILE = path.join(BASE_DATA_DIR, "logo.png");
const DEFAULT_LOGO_FILE = path.join(__dirname, "logo.png");

[BASE_DATA_DIR, UPLOADS_DIR, POSTERS_DIR, RECEIPTS_DIR].forEach((dir) => {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
});

function ensureJsonFile(file, fallback) {
  if (!fs.existsSync(file)) {
    fs.writeFileSync(file, JSON.stringify(fallback, null, 2));
  }
}

ensureJsonFile(DATA_FILE, []);
ensureJsonFile(WALLETS_FILE, {});
ensureJsonFile(PAYMENTS_FILE, []);
ensureJsonFile(PROCESSED_TX_FILE, {});
ensureJsonFile(KHQR_SESSIONS_FILE, {});
ensureJsonFile(PAYWAY_ORDERS_FILE, {});

if (!fs.existsSync(LOGO_FILE) && fs.existsSync(DEFAULT_LOGO_FILE)) {
  try {
    fs.copyFileSync(DEFAULT_LOGO_FILE, LOGO_FILE);
  } catch (_) {}
}

const ALLOWED_VIDEO_EXT = [".mp4", ".mov", ".webm", ".mkv"];
const ALLOWED_IMG_EXT = [".png", ".jpg", ".jpeg", ".webp"];
const MAX_VIDEO_BYTES = 10 * 1024 * 1024 * 1024; // 10GB (គាំទ្រ 5GB+)

// Multer storage សម្រាប់វីដេអូ និង Poster
const mediaStorage = multer.diskStorage({
  destination: (_, file, cb) => {
    cb(null, file.fieldname === "poster" ? POSTERS_DIR : UPLOADS_DIR);
  },
  filename: (_, file, cb) => {
    const ext =
      path.extname(file.originalname).toLowerCase() ||
      (file.fieldname === "poster" ? ".jpg" : ".mp4");
    cb(null, `${Date.now()}-${Math.round(Math.random() * 1e6)}${ext}`);
  },
});

const uploadMedia = multer({
  storage: mediaStorage,
  limits: { fileSize: MAX_VIDEO_BYTES },
  fileFilter: (_, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (file.fieldname === "poster") {
      return ALLOWED_IMG_EXT.includes(ext)
        ? cb(null, true)
        : cb(new Error("Poster ត្រូវជា file រូបភាព (.jpg, .png, .webp) ប៉ុណ្ណោះ"));
    }
    return ALLOWED_VIDEO_EXT.includes(ext)
      ? cb(null, true)
      : cb(new Error("វីដេអូត្រូវជា file (.mp4, .mov, .webm, .mkv) ប៉ុណ្ណោះ"));
  },
});

// Multer storage សម្រាប់ Logo / Profile
const logoStorage = multer.diskStorage({
  destination: (_, __, cb) => cb(null, BASE_DATA_DIR),
  filename: (_, __, cb) =>
    cb(null, `logo-upload-${Date.now()}-${Math.round(Math.random() * 1e6)}.png`),
});

const uploadLogo = multer({
  storage: logoStorage,
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (_, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    return ALLOWED_IMG_EXT.includes(ext)
      ? cb(null, true)
      : cb(new Error("Logo ត្រូវជា file រូបភាព (.jpg, .png, .webp) ប៉ុណ្ណោះ"));
  },
});

// Multer storage សម្រាប់ Receipt Fallback
const uploadReceipt = multer({
  storage: multer.diskStorage({
    destination: (_, __, cb) => cb(null, RECEIPTS_DIR),
    filename: (_, file, cb) => {
      const ext = ALLOWED_IMG_EXT.includes(path.extname(file.originalname).toLowerCase())
        ? path.extname(file.originalname).toLowerCase()
        : ".jpg";
      cb(null, `rcpt-${Date.now()}-${Math.round(Math.random() * 1e6)}${ext}`);
    },
  }),
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (_, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    return ALLOWED_IMG_EXT.includes(ext)
      ? cb(null, true)
      : cb(new Error("វិក្កយបត្រត្រូវជា file រូបភាព (.jpg, .png, .webp) ប៉ុណ្ណោះ"));
  },
});

app.use(express.json({ limit: "20mb" }));
app.use(express.urlencoded({ extended: true, limit: "20mb" }));

app.get("/logo.png", (_, res) => {
  res.setHeader("Cache-Control", "no-cache");
  if (fs.existsSync(LOGO_FILE)) return res.sendFile(LOGO_FILE);
  if (fs.existsSync(DEFAULT_LOGO_FILE)) return res.sendFile(DEFAULT_LOGO_FILE);
  return res.status(404).end();
});

app.get("/khqr-payment.png", (_, res) => {
  const inData = path.join(BASE_DATA_DIR, "khqr-payment.png");
  const inRoot = path.join(__dirname, "khqr-payment.png");
  if (fs.existsSync(inData)) return res.sendFile(inData);
  if (fs.existsSync(inRoot)) return res.sendFile(inRoot);
  return res.status(404).end();
});

app.use(express.static(__dirname, { index: false }));
app.use("/uploads", express.static(UPLOADS_DIR, { acceptRanges: true }));

// --- Safe Atomic File Helpers ---
const fileQueues = new Map();
function enqueueFileOp(key, fn) {
  const prev = fileQueues.get(key) || Promise.resolve();
  const next = prev
    .catch(() => {})
    .then(async () => fn());
  fileQueues.set(key, next.catch(() => {}));
  return next;
}

function readJsonSafe(file, fallback) {
  try {
    const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
    return parsed ?? fallback;
  } catch {
    return fallback;
  }
}

function writeJsonAtomic(file, data) {
  const tmpFile = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(data, null, 2));
  fs.renameSync(tmpFile, file);
}

function moveFileSafe(src, dest) {
  try {
    fs.renameSync(src, dest);
  } catch (err) {
    if (err && err.code === "EXDEV") {
      fs.copyFileSync(src, dest);
      fs.unlinkSync(src);
    } else {
      throw err;
    }
  }
}

function readDramas() {
  const parsed = readJsonSafe(DATA_FILE, []);
  return Array.isArray(parsed) ? parsed : [];
}

function writeDramas(list) {
  writeJsonAtomic(DATA_FILE, list);
}

function computeDramaTotalEps(drama) {
  const listLen = Array.isArray(drama?.episodes) ? drama.episodes.length : 0;
  const maxEp = Array.isArray(drama?.episodes)
    ? drama.episodes.reduce((m, e) => Math.max(m, Number(e?.ep) || 0), 0)
    : 0;
  return Math.max(1, Number(drama?.totalEps) || 0, listLen, maxEp);
}

// --- Check-in & Wallet Persistence ---
const REWARD_CENTS = [2, 2, 3, 3, 5, 5, 50];
const EPISODE_UNLOCK_CENTS = 5;

function readWallets() {
  const parsed = readJsonSafe(WALLETS_FILE, {});
  return parsed && typeof parsed === "object" ? parsed : {};
}

function writeWallets(map) {
  writeJsonAtomic(WALLETS_FILE, map);
}

function getDayKey(offsetDays = 0) {
  const d = new Date(Date.now() + offsetDays * 86400000);
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Phnom_Penh",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(d);
}

function verifyTelegramInitData(initData) {
  if (!initData || !BOT_TOKEN.includes(":")) return null;
  try {
    const params = new URLSearchParams(initData);
    const hash = params.get("hash");
    if (!hash) return null;
    params.delete("hash");
    const checkString = [...params.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `${k}=${v}`)
      .join("\n");
    const secret = crypto.createHmac("sha256", "WebAppData").update(BOT_TOKEN).digest();
    const computed = crypto.createHmac("sha256", secret).update(checkString).digest("hex");
    const a = Buffer.from(computed, "hex");
    const b = Buffer.from(hash, "hex");
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    const userRaw = params.get("user");
    if (!userRaw) return null;
    const parsedUser = JSON.parse(userRaw);
    return parsedUser?.id ? String(parsedUser.id) : null;
  } catch {
    return null;
  }
}

function resolveWalletUserId(body = {}) {
  const verified = verifyTelegramInitData(body.initData);
  if (verified) return `tg_${verified}`;
  if (body.userId) return `tg_${String(body.userId).replace(/[^a-zA-Z0-9_-]/g, "")}`;
  return "guest";
}

function getOrCreateWallet(wallets, userId) {
  if (!wallets[userId]) {
    wallets[userId] = {
      balanceCents: 0,
      streak: 0,
      lastClaimDay: "",
      unlocked: {},
      vipExpiresAt: 0,
    };
  }
  const w = wallets[userId];
  w.balanceCents = Math.max(0, Number(w.balanceCents) || 0);
  w.streak = Math.max(0, Math.min(7, Number(w.streak) || 0));
  w.lastClaimDay = String(w.lastClaimDay || "");
  w.unlocked = w.unlocked && typeof w.unlocked === "object" ? w.unlocked : {};
  w.vipExpiresAt = Math.max(0, Number(w.vipExpiresAt) || 0);
  return w;
}

function isUserVipActive(wallet) {
  return (Number(wallet?.vipExpiresAt) || 0) > Date.now();
}

function parsePlanEffect(plan) {
  if (plan === "vip_7d") return { type: "vip", days: 7, creditCents: 0, amountUsd: 2.99 };
  if (plan === "vip_14d") return { type: "vip", days: 14, creditCents: 0, amountUsd: 5.99 };
  if (plan === "vip_30d") return { type: "vip", days: 30, creditCents: 0, amountUsd: 9.99 };
  if (plan === "vip_120d") return { type: "vip", days: 120, creditCents: 0, amountUsd: 25.99 };
  if (plan === "vip_lifetime") return { type: "vip", days: 36500, creditCents: 0, amountUsd: 99.99 };
  if (plan === "topup_10") return { type: "wallet", days: 0, creditCents: 1000, amountUsd: 10 };
  if (plan === "topup_5") return { type: "wallet", days: 0, creditCents: 500, amountUsd: 5 };
  if (plan === "topup_3") return { type: "wallet", days: 0, creditCents: 300, amountUsd: 3 };
  return { type: "wallet", days: 0, creditCents: 100, amountUsd: 1 };
}

function normalizeStreakForDay(wallet) {
  const today = getDayKey(0);
  const yesterday = getDayKey(-1);
  const claimedToday = wallet.lastClaimDay === today;
  if (!claimedToday && wallet.lastClaimDay && wallet.lastClaimDay !== yesterday) {
    wallet.streak = 0;
  }
  return { claimedToday, today };
}

function isPathInside(parent, target) {
  const rel = path.relative(path.resolve(parent), path.resolve(target));
  return Boolean(rel) && !rel.startsWith("..") && !path.isAbsolute(rel);
}

function removeFileIfExists(relativeUrl) {
  if (!relativeUrl || typeof relativeUrl !== "string") return;
  const cleanRel = relativeUrl.split("?")[0].replace(/^\/+/, "");
  const roots = [BASE_DATA_DIR, __dirname];
  for (const root of roots) {
    const fullPath = path.resolve(root, cleanRel);
    if (isPathInside(root, fullPath) && fs.existsSync(fullPath)) {
      try {
        fs.unlinkSync(fullPath);
      } catch (_) {}
    }
  }
}

function getProvidedKey(req) {
  return req.body?.adminKey || req.headers["x-admin-key"] || req.query?.adminKey;
}

function timingSafeEqualStr(aStr, bStr) {
  const a = Buffer.from(String(aStr || ""), "utf8");
  const b = Buffer.from(String(bStr || ""), "utf8");
  return a.length > 0 && a.length === b.length && crypto.timingSafeEqual(a, b);
}

function checkKey(req, res) {
  const key = String(getProvidedKey(req) || "").trim();
  if (!timingSafeEqualStr(key, SECRET_KEY)) {
    res.status(403).json({ ok: false, message: "កូដសម្ងាត់ Admin មិនត្រឹមត្រូវទេ!" });
    return false;
  }
  return true;
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 15000) {
  if (typeof fetch !== "function") {
    throw new Error("Global fetch is unavailable; use Node.js 18+");
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function sendTelegramMessage(chatId, text, replyMarkup = null) {
  if (!BOT_TOKEN.includes(":") || !chatId) return;
  try {
    const payload = { chat_id: chatId, text };
    if (replyMarkup) payload.reply_markup = replyMarkup;
    const res = await fetchWithTimeout(`https://api.telegram.org/bot${BOT_TOKEN}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      console.error("Telegram sendMessage HTTP error:", res.status);
    }
  } catch (err) {
    console.error("Telegram error:", err.message);
  }
}

async function syncMenuButton() {
  if (!BOT_TOKEN.includes(":") || !MINI_APP_URL.startsWith("https://")) return;
  try {
    const res = await fetchWithTimeout(`https://api.telegram.org/bot${BOT_TOKEN}/setChatMenuButton`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        menu_button: {
          type: "web_app",
          text: "AI_Drama",
          web_app: { url: MINI_APP_URL },
        },
      }),
    });
    if (!res.ok) {
      console.error("setChatMenuButton HTTP error:", res.status);
    }
  } catch (_) {}
}

function signPayWayHash(rawString) {
  return crypto.createHmac("sha512", PAYWAY_API_KEY).update(rawString).digest("base64");
}

const bakongVerifyCache = new Map();
const BAKONG_VERIFY_COOLDOWN_MS = 15000;

async function bakongCheckByMd5(md5) {
  const res = await fetchWithTimeout(`${BAKONG_API_BASE}/v1/check_transaction_by_md5`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${BAKONG_TOKEN}`,
    },
    body: JSON.stringify({ md5 }),
  });
  const data = await res.json().catch(() => ({}));
  return { httpOk: res.ok, status: res.status, data };
}

async function creditWalletForPlan(userId, plan, fallbackAmountUsd = 0) {
  const eff = parsePlanEffect(plan);
  const creditCents =
    eff.creditCents > 0 ? eff.creditCents : Math.round(Number(fallbackAmountUsd || 0) * 100);
  await enqueueFileOp("wallets", () => {
    const wallets = readWallets();
    const w = getOrCreateWallet(wallets, userId);
    if (creditCents > 0) w.balanceCents += creditCents;
    if (eff.days > 0) {
      const base = Math.max(Date.now(), Number(w.vipExpiresAt) || 0);
      w.vipExpiresAt = base + eff.days * 86400000;
    }
    writeWallets(wallets);
  });
  return creditCents;
}

async function reviewPayment(paymentId, decision) {
  let result = { ok: false, message: "រកមិនឃើញវិក្កយបត្រ" };

  await enqueueFileOp("payments", async () => {
    const payments = readJsonSafe(PAYMENTS_FILE, []);
    const p = payments.find((x) => x.id === paymentId);
    if (!p) return;
    if (p.status !== "pending") {
      result = { ok: false, message: `វិក្កយបត្រនេះត្រូវបាន ${p.status} រួចហើយ` };
      return;
    }

    p.status = decision;
    p.reviewedAt = new Date().toISOString();
    writeJsonAtomic(PAYMENTS_FILE, payments);

    if (decision === "approved") {
      await creditWalletForPlan(p.userId, p.plan, 0);
    }

    result = { ok: true, payment: p };
  });

  return result;
}

app.get("/health", (_, res) =>
  res.json({
    ok: true,
    status: "running",
    dataDir: BASE_DATA_DIR,
    maxVideoBytes: MAX_VIDEO_BYTES,
    botConfigured: BOT_TOKEN.includes(":"),
    paywayConfigured: Boolean(PAYWAY_MERCHANT_ID && PAYWAY_API_KEY),
    bakongConfigured: Boolean(BAKONG_TOKEN && BAKONG_ACCOUNT_ID),
  })
);

app.post("/api/checkin/status", async (req, res) => {
  const userId = resolveWalletUserId(req.body);
  let payload = null;
  await enqueueFileOp("wallets", () => {
    const wallets = readWallets();
    const wallet = getOrCreateWallet(wallets, userId);
    const prevStreak = wallet.streak;
    const { claimedToday } = normalizeStreakForDay(wallet);
    if (wallet.streak !== prevStreak) {
      writeWallets(wallets);
    }
    payload = {
      ok: true,
      balance: Number((wallet.balanceCents / 100).toFixed(2)),
      balanceCents: wallet.balanceCents,
      streak: wallet.streak,
      claimedToday,
    };
  });
  res.json(payload);
});

app.post("/api/checkin/claim", async (req, res) => {
  const userId = resolveWalletUserId(req.body);
  let out = { status: 500, body: { ok: false, message: "មិនអាចរក្សាទុកបានទេ" } };

  await enqueueFileOp("wallets", () => {
    const wallets = readWallets();
    const wallet = getOrCreateWallet(wallets, userId);
    const { claimedToday, today } = normalizeStreakForDay(wallet);

    if (claimedToday) {
      out = {
        status: 409,
        body: {
          ok: false,
          message: "បានទទួលរង្វាន់ថ្ងៃនេះរួចហើយ",
          balance: Number((wallet.balanceCents / 100).toFixed(2)),
          balanceCents: wallet.balanceCents,
          streak: wallet.streak,
          claimedToday: true,
        },
      };
      return;
    }

    const dayIdx = Math.max(0, Math.min(6, wallet.streak % REWARD_CENTS.length));
    const rewardCents = REWARD_CENTS[dayIdx];
    wallet.balanceCents += rewardCents;
    wallet.streak = (dayIdx + 1) % REWARD_CENTS.length;
    wallet.lastClaimDay = today;
    writeWallets(wallets);

    out = {
      status: 200,
      body: {
        ok: true,
        rewardCents,
        balance: Number((wallet.balanceCents / 100).toFixed(2)),
        balanceCents: wallet.balanceCents,
        streak: wallet.streak,
        claimedToday: true,
      },
    };
  });

  res.status(out.status).json(out.body);
});

app.post("/api/episodes/unlock", async (req, res) => {
  const dramaId = String(req.body?.dramaId || "").trim();
  const epNum = Math.max(1, Number(req.body?.ep) || 1);
  if (!dramaId) {
    return res.status(400).json({ ok: false, message: "ខ្វះ dramaId" });
  }

  const userId = resolveWalletUserId(req.body);
  let out = { status: 500, body: { ok: false, message: "មិនអាចដោះសោបានទេ" } };

  await enqueueFileOp("wallets", () => {
    const wallets = readWallets();
    const wallet = getOrCreateWallet(wallets, userId);
    const key = `${dramaId}_${epNum}`;

    if (isUserVipActive(wallet) || wallet.unlocked[key]) {
      out = {
        status: 200,
        body: {
          ok: true,
          alreadyUnlocked: true,
          balance: Number((wallet.balanceCents / 100).toFixed(2)),
          balanceCents: wallet.balanceCents,
        },
      };
      return;
    }

    if (wallet.balanceCents < EPISODE_UNLOCK_CENTS) {
      out = {
        status: 400,
        body: {
          ok: false,
          message: "សមតុល្យមិនគ្រប់គ្រាន់ទេ! ចុះវត្តមានដើម្បីទទួលបន្ថែម",
          balance: Number((wallet.balanceCents / 100).toFixed(2)),
          balanceCents: wallet.balanceCents,
        },
      };
      return;
    }

    wallet.balanceCents -= EPISODE_UNLOCK_CENTS;
    wallet.unlocked[key] = true;
    writeWallets(wallets);

    out = {
      status: 200,
      body: {
        ok: true,
        balance: Number((wallet.balanceCents / 100).toFixed(2)),
        balanceCents: wallet.balanceCents,
      },
    };
  });

  res.status(out.status).json(out.body);
});

app.post("/api/wallet/summary", (req, res) => {
  const userId = resolveWalletUserId(req.body);
  const wallets = readWallets();
  const wallet = getOrCreateWallet(wallets, userId);
  const payments = readJsonSafe(PAYMENTS_FILE, [])
    .filter((p) => p.userId === userId)
    .slice(0, 15)
    .map((p) => ({
      id: p.id,
      plan: p.plan,
      amount: p.amount,
      status: p.status,
      createdAt: p.createdAt,
    }));

  res.json({
    ok: true,
    balance: Number((wallet.balanceCents / 100).toFixed(2)),
    balanceCents: wallet.balanceCents,
    vipActive: isUserVipActive(wallet),
    vipExpiresAt: Number(wallet.vipExpiresAt) || 0,
    payments,
  });
});

app.post("/api/payments/payway/create", async (req, res) => {
  if (!PAYWAY_MERCHANT_ID || !PAYWAY_API_KEY) {
    return res.status(503).json({
      ok: false,
      code: "PAYWAY_NOT_CONFIGURED",
      message: "មិនទាន់បានកំណត់ PAYWAY_MERCHANT_ID / PAYWAY_API_KEY ទេ",
    });
  }

  const userId = resolveWalletUserId(req.body);
  const plan = String(req.body?.plan || "topup_1").trim();
  const eff = parsePlanEffect(plan);
  const tranId = `AIDR${Date.now()}${Math.floor(Math.random() * 1000)}`;
  const amount = eff.amountUsd.toFixed(2);
  const reqTime = new Date().toISOString().replace(/[-:TZ.]/g, "").slice(0, 14);

  const returnUrl = `${MINI_APP_URL}/?payway_tran=${encodeURIComponent(tranId)}`;
  const cancelUrl = `${MINI_APP_URL}/?payway_cancel=1`;
  const continueSuccessUrl = returnUrl;
  const paymentOption = "abapay_khqr";

  const rawForHash = `${reqTime}${PAYWAY_MERCHANT_ID}${tranId}${amount}${paymentOption}${returnUrl}${cancelUrl}${continueSuccessUrl}`;
  const hash = signPayWayHash(rawForHash);

  await enqueueFileOp("payments_state", () => {
    const orders = readJsonSafe(PAYWAY_ORDERS_FILE, {});
    orders[tranId] = {
      tranId,
      userId,
      plan,
      amountUsd: eff.amountUsd,
      status: "pending",
      createdAt: new Date().toISOString(),
    };
    writeJsonAtomic(PAYWAY_ORDERS_FILE, orders);
  });

  res.json({
    ok: true,
    tranId,
    checkoutUrl: PAYWAY_CHECKOUT_URL,
    fields: {
      req_time: reqTime,
      merchant_id: PAYWAY_MERCHANT_ID,
      tran_id: tranId,
      amount,
      currency: "USD",
      payment_option: paymentOption,
      return_url: returnUrl,
      cancel_url: cancelUrl,
      continue_success_url: continueSuccessUrl,
      hash,
    },
  });
});

app.post("/api/payments/payway/callback", async (req, res) => {
  if (PAYWAY_PUSHBACK_SECRET) {
    const provided = String(
      req.headers["x-payway-secret"] || req.body?.secret || req.query?.secret || ""
    ).trim();
    if (!timingSafeEqualStr(provided, PAYWAY_PUSHBACK_SECRET)) {
      return res.status(401).json({ status: "error", message: "invalid pushback secret" });
    }
  }

  const tranId = String(req.body?.tran_id || "").trim();
  const statusCode = String(req.body?.status ?? req.body?.status_code ?? "").trim();
  if (!tranId) {
    return res.status(400).json({ status: "error", message: "missing tran_id" });
  }

  const isPaid = ["0", "00", "APPROVED", "PAID"].includes(statusCode.toUpperCase());
  if (!isPaid) {
    return res.json({ status: "ignored" });
  }

  let order = null;
  let shouldCredit = false;

  await enqueueFileOp("payments_state", () => {
    const orders = readJsonSafe(PAYWAY_ORDERS_FILE, {});
    const found = orders[tranId];
    if (!found) return;
    order = found;

    const txMap = readJsonSafe(PROCESSED_TX_FILE, {});
    if (txMap[`payway_${tranId}`]) return;

    txMap[`payway_${tranId}`] = {
      userId: found.userId,
      plan: found.plan,
      at: new Date().toISOString(),
    };
    writeJsonAtomic(PROCESSED_TX_FILE, txMap);

    orders[tranId].status = "paid";
    orders[tranId].paidAt = new Date().toISOString();
    writeJsonAtomic(PAYWAY_ORDERS_FILE, orders);
    shouldCredit = true;
  });

  if (!order) {
    return res.status(404).json({ status: "error", message: "order not found" });
  }

  if (shouldCredit) {
    await creditWalletForPlan(order.userId, order.plan, order.amountUsd);
    await sendTelegramMessage(
      ADMIN_CHAT_ID,
      `💳 ABA PayWay Paid\n🧾 Tran: ${tranId}\n👤 ${order.userId}\n📦 ${order.plan} ($${order.amountUsd})`
    );
  }

  return res.json({ status: "ok" });
});

app.post("/api/payments/bakong/create", async (req, res) => {
  if (!BAKONG_TOKEN || !BAKONG_ACCOUNT_ID) {
    return res.status(503).json({
      ok: false,
      code: "BAKONG_NOT_CONFIGURED",
      message: "មិនទាន់បានកំណត់ BAKONG_TOKEN / BAKONG_ACCOUNT_ID ទេ។ សូមប្រើ ABA PayWay ឬ Receipt Upload បណ្ដោះអាសន្ន។",
    });
  }

  const qrString = String(req.body?.qrString || "").trim();
  if (!qrString) {
    return res.status(400).json({ ok: false, message: "ខ្វះ qrString សម្រាប់គណនា MD5" });
  }

  const userId = resolveWalletUserId(req.body);
  const plan = String(req.body?.plan || "topup_1").trim();
  const eff = parsePlanEffect(plan);
  const md5 = crypto.createHash("md5").update(qrString).digest("hex");
  const expiresAt = Date.now() + 10 * 60 * 1000;

  await enqueueFileOp("khqr_sessions", () => {
    const map = readJsonSafe(KHQR_SESSIONS_FILE, {});
    map[md5] = {
      md5,
      userId,
      plan,
      amountUsd: eff.amountUsd,
      status: "pending",
      expiresAt,
      createdAt: new Date().toISOString(),
    };
    writeJsonAtomic(KHQR_SESSIONS_FILE, map);
  });

  res.json({ ok: true, md5, amountUsd: eff.amountUsd, expiresAt });
});

app.post("/api/payments/bakong/verify", async (req, res) => {
  if (!BAKONG_TOKEN) {
    return res.status(503).json({ ok: false, message: "មិនទាន់មាន BAKONG_TOKEN" });
  }

  const md5 = String(req.body?.md5 || "").trim().toLowerCase();
  if (!/^[a-f0-9]{32}$/.test(md5)) {
    return res.status(400).json({ ok: false, message: "MD5 មិនត្រឹមត្រូវ" });
  }

  const sessions = readJsonSafe(KHQR_SESSIONS_FILE, {});
  const session = sessions[md5];
  if (!session) {
    return res.status(404).json({ ok: false, message: "រកមិនឃើញ session" });
  }
  if (session.status === "paid") {
    return res.json({ ok: true, status: "paid", alreadyCredited: true });
  }
  if (Date.now() > Number(session.expiresAt || 0)) {
    return res.status(410).json({ ok: false, status: "expired", message: "QR ផុតកំណត់ហើយ" });
  }

  const cached = bakongVerifyCache.get(md5);
  if (cached && Date.now() - cached.at < BAKONG_VERIFY_COOLDOWN_MS) {
    return res.json({ ok: true, status: "pending", throttled: true });
  }

  const { httpOk, status, data: bakongData } = await bakongCheckByMd5(md5);
  bakongVerifyCache.set(md5, { at: Date.now() });

  if (!httpOk) {
    return res.status(status === 429 ? 429 : 502).json({
      ok: false,
      message: status === 429 ? "លើសកម្រិត request របស់ Bakong ហើយ" : "មិនអាចផ្ទៀងផ្ទាត់ជាមួយ Bakong បានទេ",
    });
  }

  const tx = bakongData?.data;
  const paidAmount = Number(tx?.amount || 0);
  const isPaid = bakongData?.responseCode === 0 && tx && paidAmount >= Number(session.amountUsd || 0);

  if (!isPaid) {
    return res.json({ ok: true, status: "pending" });
  }

  let alreadyProcessed = false;
  await enqueueFileOp("payments_state", () => {
    const txMap = readJsonSafe(PROCESSED_TX_FILE, {});
    if (txMap[md5]) {
      alreadyProcessed = true;
      return;
    }
    txMap[md5] = { userId: session.userId, plan: session.plan, at: new Date().toISOString() };
    writeJsonAtomic(PROCESSED_TX_FILE, txMap);
  });

  if (!alreadyProcessed) {
    await creditWalletForPlan(session.userId, session.plan, session.amountUsd);
  }

  await enqueueFileOp("khqr_sessions", () => {
    const map = readJsonSafe(KHQR_SESSIONS_FILE, {});
    if (map[md5]) {
      map[md5].status = "paid";
      map[md5].paidAt = new Date().toISOString();
      writeJsonAtomic(KHQR_SESSIONS_FILE, map);
    }
  });

  await sendTelegramMessage(
    ADMIN_CHAT_ID,
    `⚡ Bakong KHQR Paid\n🔑 MD5: ${md5}\n👤 ${session.userId}\n📦 ${session.plan} ($${session.amountUsd})`
  );

  return res.json({ ok: true, status: "paid" });
});

app.post("/api/payments/receipt", uploadReceipt.single("receipt"), async (req, res) => {
  if (!req.file) {
    return res.status(400).json({ ok: false, message: "សូមភ្ជាប់រូបវិក្កយបត្រ" });
  }

  const userId = resolveWalletUserId(req.body);
  const plan = String(req.body.plan || "topup_1").trim();
  const amount = String(req.body.amount || "").trim();
  const paymentId = `pay_${Date.now()}_${Math.round(Math.random() * 1e4)}`;
  const username = String(req.body.username || "").replace(/[^a-zA-Z0-9_]/g, "");

  await enqueueFileOp("payments", () => {
    const list = readJsonSafe(PAYMENTS_FILE, []);
    list.unshift({
      id: paymentId,
      userId,
      username,
      plan,
      amount,
      receiptFile: req.file.filename,
      status: "pending",
      createdAt: new Date().toISOString(),
    });
    writeJsonAtomic(PAYMENTS_FILE, list.slice(0, 500));
  });

  await sendTelegramMessage(
    ADMIN_CHAT_ID,
    `🧾 វិក្កយបត្រថ្មី (KHQR)\n🆔 ${paymentId}\n👤 User: ${userId} (@${username || "-"})\n📦 Plan: ${plan} (${amount})\n📁 File: ${req.file.filename}`,
    {
      inline_keyboard: [
        [
          { text: "✅ អនុម័ត", callback_data: `pay_approve:${paymentId}` },
          { text: "❌ បដិសេធ", callback_data: `pay_reject:${paymentId}` },
        ],
      ],
    }
  );

  res.json({ ok: true, paymentId, status: "pending" });
});

app.get("/api/admin/payments", (req, res) => {
  if (!checkKey(req, res)) return;
  const list = readJsonSafe(PAYMENTS_FILE, []);
  res.json({ ok: true, payments: Array.isArray(list) ? list : [] });
});

app.post("/api/admin/payments/:id/review", async (req, res) => {
  if (!checkKey(req, res)) return;
  const decision = req.body?.decision === "approved" ? "approved" : "rejected";
  const out = await reviewPayment(req.params.id, decision);
  if (!out.ok) return res.status(400).json(out);
  res.json(out);
});

app.get("/api/dramas", (_, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.json({ ok: true, dramas: readDramas() });
});

app.post(
  "/api/admin/upload",
  uploadMedia.fields([
    { name: "video", maxCount: 1 },
    { name: "poster", maxCount: 1 },
  ]),
  async (req, res) => {
    const videoFile = req.files?.video?.[0];
    const posterFile = req.files?.poster?.[0];

    if (!checkKey(req, res)) {
      if (videoFile) removeFileIfExists(`/uploads/${videoFile.filename}`);
      if (posterFile) removeFileIfExists(`/uploads/posters/${posterFile.filename}`);
      return;
    }

    const { title, cat, rating, totalEps } = req.body;
    if (!title || !cat || !videoFile) {
      if (videoFile) removeFileIfExists(`/uploads/${videoFile.filename}`);
      if (posterFile) removeFileIfExists(`/uploads/posters/${posterFile.filename}`);
      return res
        .status(400)
        .json({ ok: false, message: "សូមបំពេញចំណងជើង ប្រភេទ និងជ្រើសរើសវីដេអូ!" });
    }

    const list = readDramas();
    const grads = [
      "linear-gradient(135deg, #4b1d52, #182341)",
      "linear-gradient(135deg, #1b3a5c, #2f1b4e)",
      "linear-gradient(135deg, #164e4a, #1d2240)",
      "linear-gradient(135deg, #5e2748, #191932)",
    ];

    const firstVideoUrl = `/uploads/${videoFile.filename}`;
    const nowIso = new Date().toISOString();
    const newDrama = {
      id: `d_${Date.now()}`,
      title: String(title).trim(),
      cat: String(cat).trim(),
      rating: String(rating || "9.2"),
      totalEps: Math.max(1, Number(totalEps) || 1),
      grad: grads[list.length % grads.length],
      posterUrl: posterFile ? `/uploads/posters/${posterFile.filename}` : "",
      videoUrl: firstVideoUrl,
      episodes: [{ ep: 1, videoUrl: firstVideoUrl, isVip: false }],
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    list.unshift(newDrama);
    writeDramas(list);

    await sendTelegramMessage(
      ADMIN_CHAT_ID,
      `✅ Admin បាន Post រឿងថ្មី!\n🎬 ${newDrama.title}\n📂 ប្រភេទ៖ ${newDrama.cat}`
    );

    res.json({ ok: true, drama: newDrama });
  }
);

app.post("/api/admin/dramas/:id/poster", uploadMedia.single("poster"), (req, res) => {
  const file = req.file;
  if (!checkKey(req, res)) {
    if (file) removeFileIfExists(`/uploads/posters/${file.filename}`);
    return;
  }

  const list = readDramas();
  const drama = list.find((d) => d.id === req.params.id);
  if (!drama) {
    if (file) removeFileIfExists(`/uploads/posters/${file.filename}`);
    return res.status(404).json({ ok: false, message: "រកមិនឃើញរឿងនេះទេ" });
  }
  if (!file) {
    return res.status(400).json({ ok: false, message: "សូមជ្រើសរើសរូប Poster!" });
  }

  const oldPosterUrl = drama.posterUrl;
  drama.posterUrl = `/uploads/posters/${file.filename}`;
  drama.updatedAt = new Date().toISOString();
  writeDramas(list);

  if (oldPosterUrl && oldPosterUrl !== drama.posterUrl) {
    removeFileIfExists(oldPosterUrl);
  }

  res.json({ ok: true, drama });
});

app.post("/api/admin/dramas/:id/episodes", uploadMedia.single("video"), (req, res) => {
  const file = req.file;
  if (!checkKey(req, res)) {
    if (file) removeFileIfExists(`/uploads/${file.filename}`);
    return;
  }

  const list = readDramas();
  const drama = list.find((d) => d.id === req.params.id);
  if (!drama) {
    if (file) removeFileIfExists(`/uploads/${file.filename}`);
    return res.status(404).json({ ok: false, message: "រកមិនឃើញរឿងនេះទេ" });
  }
  if (!file) {
    return res.status(400).json({ ok: false, message: "សូមជ្រើសរើស file វីដេអូ!" });
  }

  if (!Array.isArray(drama.episodes)) {
    drama.episodes = drama.videoUrl ? [{ ep: 1, videoUrl: drama.videoUrl, isVip: false }] : [];
  }

  const epNum = Math.max(1, Number(req.body.ep) || drama.episodes.length + 1);
  const isVip = req.body.isVip === "true" || req.body.isVip === true;
  const videoUrl = `/uploads/${file.filename}`;

  const existingIdx = drama.episodes.findIndex((e) => Number(e.ep) === epNum);
  const oldVideoUrl = existingIdx !== -1 ? drama.episodes[existingIdx].videoUrl : "";
  if (existingIdx !== -1) {
    drama.episodes[existingIdx] = { ep: epNum, videoUrl, isVip };
  } else {
    drama.episodes.push({ ep: epNum, videoUrl, isVip });
  }

  drama.episodes.sort((a, b) => Number(a.ep) - Number(b.ep));
  drama.totalEps = Math.max(Number(drama.totalEps) || 1, drama.episodes.length, epNum);
  drama.updatedAt = new Date().toISOString();
  writeDramas(list);

  if (oldVideoUrl && oldVideoUrl !== videoUrl) {
    const stillUsed =
      drama.videoUrl === oldVideoUrl ||
      drama.episodes.some((e) => e.videoUrl === oldVideoUrl) ||
      list.some(
        (d) =>
          d.videoUrl === oldVideoUrl ||
          (Array.isArray(d.episodes) && d.episodes.some((e) => e.videoUrl === oldVideoUrl))
      );
    if (!stillUsed) removeFileIfExists(oldVideoUrl);
  }

  res.json({ ok: true, drama });
});

app.delete("/api/admin/dramas/:id/episodes/:ep", (req, res) => {
  if (!checkKey(req, res)) return;

  const epNum = Number(req.params.ep);
  if (!Number.isInteger(epNum) || epNum < 1) {
    return res.status(400).json({ ok: false, message: "លេខភាគមិនត្រឹមត្រូវទេ" });
  }

  const list = readDramas();
  const drama = list.find((d) => d.id === req.params.id);
  if (!drama) return res.status(404).json({ ok: false, message: "រកមិនឃើញរឿងនេះទេ" });

  drama.episodes = Array.isArray(drama.episodes) ? drama.episodes : [];
  const target = drama.episodes.find((e) => Number(e.ep) === epNum);
  if (!target) return res.status(404).json({ ok: false, message: "រកមិនឃើញភាគនេះទេ" });

  const removedVideoUrl = target.videoUrl;
  drama.episodes = drama.episodes.filter((e) => Number(e.ep) !== epNum);
  drama.totalEps = computeDramaTotalEps({
    ...drama,
    totalEps: Math.max(1, drama.episodes.length),
  });
  drama.updatedAt = new Date().toISOString();
  writeDramas(list);

  const stillReferenced =
    drama.videoUrl === removedVideoUrl ||
    drama.episodes.some((e) => e.videoUrl === removedVideoUrl) ||
    list.some(
      (d) =>
        d.videoUrl === removedVideoUrl ||
        (Array.isArray(d.episodes) && d.episodes.some((e) => e.videoUrl === removedVideoUrl))
    );
  if (!stillReferenced) {
    removeFileIfExists(removedVideoUrl);
  }

  res.json({ ok: true, drama });
});

app.put("/api/admin/dramas/:id", (req, res) => {
  if (!checkKey(req, res)) return;
  const { title, cat, rating, totalEps } = req.body;

  const list = readDramas();
  const idx = list.findIndex((d) => d.id === req.params.id);
  if (idx === -1) return res.status(404).json({ ok: false, message: "រកមិនឃើញរឿងនេះទេ" });

  if (title !== undefined) list[idx].title = String(title).trim();
  if (cat !== undefined) list[idx].cat = String(cat).trim();
  if (rating !== undefined) list[idx].rating = String(rating);
  if (totalEps !== undefined) list[idx].totalEps = Math.max(1, Number(totalEps) || 1);
  list[idx].updatedAt = new Date().toISOString();

  writeDramas(list);
  res.json({ ok: true, drama: list[idx] });
});

app.delete("/api/admin/dramas/:id", (req, res) => {
  if (!checkKey(req, res)) return;
  const list = readDramas();
  const idx = list.findIndex((d) => d.id === req.params.id);
  if (idx === -1) return res.status(404).json({ ok: false, message: "រកមិនឃើញរឿងនេះទេ" });

  const [removed] = list.splice(idx, 1);
  removeFileIfExists(removed.posterUrl);
  removeFileIfExists(removed.videoUrl);
  if (Array.isArray(removed.episodes)) {
    removed.episodes.forEach((ep) => removeFileIfExists(ep.videoUrl));
  }

  writeDramas(list);
  res.json({ ok: true, removed });
});

app.post("/api/admin/logo", uploadLogo.single("logo"), (req, res) => {
  const uploaded = req.file;
  if (!checkKey(req, res)) {
    if (uploaded?.path && fs.existsSync(uploaded.path)) {
      try {
        fs.unlinkSync(uploaded.path);
      } catch (_) {}
    }
    return;
  }
  if (!uploaded) {
    return res.status(400).json({ ok: false, message: "សូមជ្រើសរើសរូបភាព!" });
  }

  try {
    moveFileSafe(uploaded.path, LOGO_FILE);
  } catch (err) {
    try {
      fs.unlinkSync(uploaded.path);
    } catch (_) {}
    return res.status(500).json({ ok: false, message: "មិនអាចរក្សាទុក Logo បានទេ" });
  }

  const logoUpdatedAt = Date.now();
  res.json({ ok: true, logoUrl: `/logo.png?t=${logoUpdatedAt}`, logoUpdatedAt });
});

app.get("/", (_, res) => {
  const indexPath = path.join(__dirname, "index.html");
  if (!fs.existsSync(indexPath)) {
    return res.status(404).send("index.html not found");
  }
  return res.sendFile(indexPath);
});

app.use((err, req, res, next) => {
  if (err) {
    if (err.code === "LIMIT_FILE_SIZE") {
      return res.status(413).json({
        ok: false,
        message: "File មានទំហំធំពេក! កម្រិតអតិបរមាគឺ 10GB។",
      });
    }
    return res.status(400).json({ ok: false, message: err.message || "មានបញ្ហាក្នុងការដំណើរការ" });
  }
  next();
});

process.on("unhandledRejection", (reason) => {
  console.error("Unhandled Rejection:", reason);
});

process.on("uncaughtException", (err) => {
  console.error("Uncaught Exception:", err);
});

let lastUpdateId = 0;

async function clearWebhookOnce() {
  if (!BOT_TOKEN.includes(":")) return;
  try {
    await fetchWithTimeout(
      `https://api.telegram.org/bot${BOT_TOKEN}/deleteWebhook?drop_pending_updates=false`
    );
  } catch (_) {}
}

async function pollTelegramUpdates() {
  if (!BOT_TOKEN.includes(":")) return;
  try {
    const res = await fetchWithTimeout(
      `https://api.telegram.org/bot${BOT_TOKEN}/getUpdates?offset=${lastUpdateId + 1}&timeout=10`,
      {},
      20000
    );
    const data = await res.json();
    if (data.ok && Array.isArray(data.result)) {
      for (const update of data.result) {
        lastUpdateId = update.update_id;

        const cb = update.callback_query;
        if (cb?.data && String(cb.from?.id) === String(ADMIN_CHAT_ID)) {
          const [action, paymentId] = String(cb.data).split(":");
          if (paymentId && (action === "pay_approve" || action === "pay_reject")) {
            const decision = action === "pay_approve" ? "approved" : "rejected";
            const out = await reviewPayment(paymentId, decision);
            try {
              await fetchWithTimeout(`https://api.telegram.org/bot${BOT_TOKEN}/answerCallbackQuery`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  callback_query_id: cb.id,
                  text: out.ok
                    ? decision === "approved"
                      ? "បានអនុម័ត!"
                      : "បានបដិសេធ!"
                    : out.message,
                }),
              });
            } catch (_) {}
            if (out.ok) {
              await sendTelegramMessage(
                ADMIN_CHAT_ID,
                `${decision === "approved" ? "✅" : "❌"} វិក្កយបត្រ ${paymentId} ត្រូវបាន ${decision}`
              );
            }
          }
          continue;
        }

        const msg = update.message;
        const text = (msg?.text || "").trim();
        if (msg && (text === "/start" || text.startsWith("/start@"))) {
          const firstName = msg.from?.first_name || "មិត្ត";
          const hasHttps = MINI_APP_URL.startsWith("https://");
          await sendTelegramMessage(
            msg.chat.id,
            hasHttps
              ? `🎬 សូមស្វាគមន៍ ${firstName} មកកាន់ AI_Drama!\n\n` +
                  `👉 សូមចុចប៊ូតុង «AI_Drama» ខាងក្រោម ឬប៊ូតុង Menu «AI_Drama» នៅជិតប្រអប់សារ ដើម្បីចូលមើលរឿងភាគ និងទទួលរង្វាន់ប្រចាំថ្ងៃ។`
              : `🎬 សូមស្វាគមន៍ ${firstName} មកកាន់ AI_Drama!`,
            hasHttps
              ? {
                  inline_keyboard: [
                    [{ text: "🎬 AI_Drama • ចូលមើលរឿង", web_app: { url: MINI_APP_URL } }],
                  ],
                }
              : null
          );
        }
      }
    }
  } catch (err) {
    console.error("Polling error:", err.message);
  }
  setTimeout(pollTelegramUpdates, 2000);
}

const server = app.listen(PORT, async () => {
  console.log(`Server: http://localhost:${PORT}`);
  console.log(`Admin Panel: http://localhost:${PORT}/admin.html`);
  console.log(`Data Dir: ${BASE_DATA_DIR}`);
  await clearWebhookOnce();
  await syncMenuButton();
  pollTelegramUpdates();
});

// ជួយកុំឲ្យដាច់ request ពេល upload វីដេអូ 5GB+ (បើ reverse proxy មិនកាត់មុន)
server.requestTimeout = 0;
server.headersTimeout = 0;
server.keepAliveTimeout = 120000;
