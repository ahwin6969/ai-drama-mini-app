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
const ALLOW_GUEST_WALLET = process.env.ALLOW_GUEST_WALLET !== "false";

function normalizeMiniAppUrl(raw) {
  let val = String(raw || "https://ai-drama-mini-app.onrender.com").trim();
  const mdMatch = val.match(/\((https?:\/\/[^)\s]+)\)/i);
  if (mdMatch) val = mdMatch[1];
  val = val.replace(/^["'<\[]+|["'>\]]+$/g, "").trim();
  return val;
}

const MINI_APP_URL = normalizeMiniAppUrl(process.env.MINI_APP_URL);

// ប្រើ /var/data បើមានកំណត់ក្នុង DATA_DIR ដើម្បីរក្សាទិន្នន័យកុំឱ្យបាត់ពេល Deploy ថ្មី
const BASE_DATA_DIR = process.env.DATA_DIR || __dirname;
const UPLOADS_DIR = path.join(BASE_DATA_DIR, "uploads");
const POSTERS_DIR = path.join(UPLOADS_DIR, "posters");
const DATA_FILE = path.join(BASE_DATA_DIR, "dramas.json");
const WALLETS_FILE = path.join(BASE_DATA_DIR, "wallets.json");
const TOPUPS_FILE = path.join(BASE_DATA_DIR, "topups.json");
const LOGO_FILE = path.join(BASE_DATA_DIR, "logo.png");
const DEFAULT_LOGO_FILE = path.join(__dirname, "logo.png");
const QR_FILE = path.join(BASE_DATA_DIR, "qr-sokmean.png");
const DEFAULT_QR_FILE = path.join(__dirname, "qr-sokmean.png");

[BASE_DATA_DIR, UPLOADS_DIR, POSTERS_DIR].forEach((dir) => {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
});
if (!fs.existsSync(DATA_FILE)) {
  fs.writeFileSync(DATA_FILE, JSON.stringify([], null, 2));
}
if (!fs.existsSync(WALLETS_FILE)) {
  fs.writeFileSync(WALLETS_FILE, JSON.stringify({}, null, 2));
}
if (!fs.existsSync(TOPUPS_FILE)) {
  fs.writeFileSync(TOPUPS_FILE, JSON.stringify([], null, 2));
}
if (!fs.existsSync(LOGO_FILE) && fs.existsSync(DEFAULT_LOGO_FILE)) {
  try {
    fs.copyFileSync(DEFAULT_LOGO_FILE, LOGO_FILE);
  } catch (_) {}
}
if (!fs.existsSync(QR_FILE) && fs.existsSync(DEFAULT_QR_FILE)) {
  try {
    fs.copyFileSync(DEFAULT_QR_FILE, QR_FILE);
  } catch (_) {}
}

const ALLOWED_VIDEO_EXT = [".mp4", ".mov", ".webm", ".mkv"];
const ALLOWED_IMG_EXT = [".png", ".jpg", ".jpeg", ".webp"];
const REWARD_CENTS = [2, 2, 3, 3, 5, 5, 50];
const EPISODE_UNLOCK_CENTS = 5;
const TOPUP_AMOUNT_CENTS = 500; // $5.00 USD

// Simple in-memory rate limiter (no external dependency needed)
const rateBuckets = new Map();
function createRateLimiter({ windowMs = 60000, max = 30 }) {
  return (req, res, next) => {
    const ip = req.headers["x-forwarded-for"]?.split(",")[0]?.trim() || req.ip || "unknown";
    const key = `${req.path}:${ip}`;
    const now = Date.now();
    const bucket = rateBuckets.get(key) || { count: 0, resetAt: now + windowMs };
    if (now > bucket.resetAt) {
      bucket.count = 0;
      bucket.resetAt = now + windowMs;
    }
    bucket.count += 1;
    rateBuckets.set(key, bucket);
    if (bucket.count > max) {
      return res.status(429).json({
        ok: false,
        message: "អ្នកបានផ្ញើសំណើញឹកញាប់ពេក សូមរង់ចាំបន្តិច!",
      });
    }
    next();
  };
}

const strictLimiter = createRateLimiter({ windowMs: 60000, max = 20 });
const adminLimiter = createRateLimiter({ windowMs: 60000, max = 40 });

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
  limits: { fileSize: 1500 * 1024 * 1024 },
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

app.use(express.json({ limit: "20mb" }));
app.use(express.urlencoded({ extended: true, limit: "20mb" }));

// បម្រើ logo.png និង qr-sokmean.png ពី DATA_DIR ជាមុន
app.get("/logo.png", (_, res) => {
  res.setHeader("Cache-Control", "public, max-age=300");
  if (fs.existsSync(LOGO_FILE)) return res.sendFile(LOGO_FILE);
  if (fs.existsSync(DEFAULT_LOGO_FILE)) return res.sendFile(DEFAULT_LOGO_FILE);
  return res.status(404).end();
});

app.get("/qr-sokmean.png", (_, res) => {
  res.setHeader("Cache-Control", "public, max-age=300");
  if (fs.existsSync(QR_FILE)) return res.sendFile(QR_FILE);
  if (fs.existsSync(DEFAULT_QR_FILE)) return res.sendFile(DEFAULT_QR_FILE);
  return res.status(404).end();
});

app.use(express.static(__dirname, { index: false }));
app.use(
  "/uploads",
  express.static(UPLOADS_DIR, {
    maxAge: "7d",
    immutable: false,
  })
);

function safeWriteJson(filePath, data) {
  const tmpFile = `${filePath}.tmp`;
  try {
    fs.writeFileSync(tmpFile, JSON.stringify(data, null, 2));
    fs.renameSync(tmpFile, filePath);
  } catch (err) {
    try {
      if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
    } catch (_) {}
    throw err;
  }
}

function readDramas() {
  try {
    const parsed = JSON.parse(fs.readFileSync(DATA_FILE, "utf8"));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeDramas(list) {
  safeWriteJson(DATA_FILE, list);
}

function readWallets() {
  try {
    const parsed = JSON.parse(fs.readFileSync(WALLETS_FILE, "utf8"));
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function writeWallets(map) {
  safeWriteJson(WALLETS_FILE, map);
}

function readTopups() {
  try {
    const parsed = JSON.parse(fs.readFileSync(TOPUPS_FILE, "utf8"));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeTopups(list) {
  safeWriteJson(TOPUPS_FILE, list);
}

// ប្រើ timezone Asia/Phnom_Penh ជាប់លាប់
function getDayKey(offsetDays = 0) {
  const date = new Date(Date.now() + offsetDays * 86400000);
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Phnom_Penh",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

function timingSafeEqualStr(a, b) {
  const ba = Buffer.from(String(a || ""));
  const bb = Buffer.from(String(b || ""));
  if (ba.length !== bb.length || ba.length === 0) return false;
  return crypto.timingSafeEqual(ba, bb);
}

function verifyTelegramInitData(initData) {
  if (!initData || !BOT_TOKEN.includes(":")) return null;
  try {
    const params = new URLSearchParams(initData);
    const hash = params.get("hash");
    if (!hash) return null;
    const authDate = Number(params.get("auth_date") || 0);
    if (authDate > 0 && Math.floor(Date.now() / 1000) - authDate > 86400) {
      return null;
    }
    params.delete("hash");
    const checkString = [...params.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `${k}=${v}`)
      .join("\n");
    const secret = crypto.createHmac("sha256", "WebAppData").update(BOT_TOKEN).digest();
    const computed = crypto.createHmac("sha256", secret).update(checkString).digest("hex");
    if (!timingSafeEqualStr(computed, hash)) return null;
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
  if (ALLOW_GUEST_WALLET || !BOT_TOKEN.includes(":")) {
    if (body.userId) return `tg_${String(body.userId).replace(/[^a-zA-Z0-9_-]/g, "")}`;
    return "guest";
  }
  return null;
}

function getOrCreateWallet(wallets, userId) {
  if (!wallets[userId]) {
    wallets[userId] = {
      balanceCents: 0,
      streak: 0,
      lastClaimDay: "",
      unlocked: {},
      transactions: [],
    };
  }
  const w = wallets[userId];
  w.balanceCents = Math.max(0, Number(w.balanceCents) || 0);
  w.streak = Math.max(0, Math.min(7, Number(w.streak) || 0));
  w.lastClaimDay = String(w.lastClaimDay || "");
  w.unlocked = w.unlocked && typeof w.unlocked === "object" ? w.unlocked : {};
  w.transactions = Array.isArray(w.transactions) ? w.transactions : [];
  return w;
}

function appendTx(wallet, tx) {
  wallet.transactions = Array.isArray(wallet.transactions) ? wallet.transactions : [];
  wallet.transactions.unshift({
    id: tx.id || `tx_${Date.now()}_${Math.round(Math.random() * 1e4)}`,
    type: tx.type, // "gift" | "unlock" | "topup_pending" | "topup"
    title: tx.title,
    deltaCents: Number(tx.deltaCents) || 0,
    status: tx.status || "completed",
    at: new Date().toISOString(),
  });
  wallet.transactions = wallet.transactions.slice(0, 50);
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
  return rel && !rel.startsWith("..") && !path.isAbsolute(rel);
}

function removeFileIfExists(relativeUrl) {
  if (!relativeUrl || typeof relativeUrl !== "string") return;
  const cleanRel = relativeUrl.replace(/^\/+/, "");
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
  return req.body?.adminKey || req.headers["x-admin-key"];
}

function checkKey(req, res) {
  const key = getProvidedKey(req);
  if (!key || !timingSafeEqualStr(String(key).trim(), SECRET_KEY)) {
    res.status(403).json({ ok: false, message: "កូដសម្ងាត់ Admin មិនត្រឹមត្រូវទេ!" });
    return false;
  }
  return true;
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 15000) {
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

// Health Check
app.get("/health", (_, res) =>
  res.json({
    ok: true,
    status: "running",
    dataDir: BASE_DATA_DIR,
    botConfigured: BOT_TOKEN.includes(":"),
    qrConfigured: fs.existsSync(QR_FILE) || fs.existsSync(DEFAULT_QR_FILE),
  })
);

// Wallet History
app.post("/api/wallet/history", (req, res) => {
  const userId = resolveWalletUserId(req.body);
  if (!userId) return res.status(401).json({ ok: false, message: "សូមបើកតាម Telegram Mini App" });
  const wallets = readWallets();
  const wallet = getOrCreateWallet(wallets, userId);
  res.json({
    ok: true,
    balanceCents: wallet.balanceCents,
    balance: Number((wallet.balanceCents / 100).toFixed(2)),
    transactions: wallet.transactions,
  });
});

// Check-in Status
app.post("/api/checkin/status", (req, res) => {
  const userId = resolveWalletUserId(req.body);
  if (!userId) return res.status(401).json({ ok: false, message: "សូមបើកតាម Telegram Mini App" });
  const wallets = readWallets();
  const wallet = getOrCreateWallet(wallets, userId);
  const prevStreak = wallet.streak;
  const { claimedToday } = normalizeStreakForDay(wallet);
  if (wallet.streak !== prevStreak) {
    writeWallets(wallets);
  }
  res.json({
    ok: true,
    balance: Number((wallet.balanceCents / 100).toFixed(2)),
    balanceCents: wallet.balanceCents,
    streak: wallet.streak,
    claimedToday,
    transactions: wallet.transactions,
  });
});

// Check-in Claim
app.post("/api/checkin/claim", strictLimiter, (req, res) => {
  const userId = resolveWalletUserId(req.body);
  if (!userId) return res.status(401).json({ ok: false, message: "សូមបើកតាម Telegram Mini App" });
  const wallets = readWallets();
  const wallet = getOrCreateWallet(wallets, userId);
  const { claimedToday, today } = normalizeStreakForDay(wallet);

  if (claimedToday) {
    return res.status(409).json({
      ok: false,
      message: "បានទទួលរង្វាន់ថ្ងៃនេះរួចហើយ",
      balance: Number((wallet.balanceCents / 100).toFixed(2)),
      balanceCents: wallet.balanceCents,
      streak: wallet.streak,
      claimedToday: true,
      transactions: wallet.transactions,
    });
  }

  const dayIdx = Math.max(0, Math.min(6, wallet.streak % REWARD_CENTS.length));
  const rewardCents = REWARD_CENTS[dayIdx];
  wallet.balanceCents += rewardCents;
  wallet.streak = (dayIdx + 1) % REWARD_CENTS.length;
  wallet.lastClaimDay = today;

  appendTx(wallet, {
    type: "gift",
    title: `រង្វាន់កាដូចុះវត្តមាន (ថ្ងៃទី ${dayIdx + 1})`,
    deltaCents: rewardCents,
    status: "completed",
  });

  writeWallets(wallets);

  res.json({
    ok: true,
    rewardCents,
    balance: Number((wallet.balanceCents / 100).toFixed(2)),
    balanceCents: wallet.balanceCents,
    streak: wallet.streak,
    claimedToday: true,
    transactions: wallet.transactions,
  });
});

// Unlock Episode using Wallet Balance (with drama validation)
app.post("/api/episodes/unlock", strictLimiter, (req, res) => {
  const dramaId = String(req.body?.dramaId || "").trim();
  const epNum = Math.max(1, Number(req.body?.ep) || 1);
  if (!dramaId) {
    return res.status(400).json({ ok: false, message: "ខ្វះ dramaId" });
  }

  const dramas = readDramas();
  const drama = dramas.find((d) => d.id === dramaId);
  if (!drama) {
    return res.status(404).json({ ok: false, message: "រកមិនឃើញរឿងនេះទេ" });
  }
  const totalEps = Math.max(1, Number(drama.totalEps) || 1);
  if (epNum > totalEps) {
    return res.status(400).json({ ok: false, message: "មិនមានភាគនេះទេ" });
  }
  const dramaTitle = drama.title || dramaId;

  const userId = resolveWalletUserId(req.body);
  if (!userId) return res.status(401).json({ ok: false, message: "សូមបើកតាម Telegram Mini App" });
  const wallets = readWallets();
  const wallet = getOrCreateWallet(wallets, userId);
  const key = `${dramaId}_${epNum}`;

  if (wallet.unlocked[key]) {
    return res.json({
      ok: true,
      alreadyUnlocked: true,
      balance: Number((wallet.balanceCents / 100).toFixed(2)),
      balanceCents: wallet.balanceCents,
      transactions: wallet.transactions,
    });
  }

  if (wallet.balanceCents < EPISODE_UNLOCK_CENTS) {
    return res.status(400).json({
      ok: false,
      message: "សមតុល្យមិនគ្រប់គ្រាន់ទេ! ចុះវត្តមាន ឬបញ្ចូលលុយដើម្បីទទួលបន្ថែម",
      balance: Number((wallet.balanceCents / 100).toFixed(2)),
      balanceCents: wallet.balanceCents,
      transactions: wallet.transactions,
    });
  }

  wallet.balanceCents -= EPISODE_UNLOCK_CENTS;
  wallet.unlocked[key] = true;

  appendTx(wallet, {
    type: "unlock",
    title: `ទិញរឿង ${dramaTitle} EP ${epNum}`,
    deltaCents: -EPISODE_UNLOCK_CENTS,
    status: "completed",
  });

  writeWallets(wallets);

  res.json({
    ok: true,
    balance: Number((wallet.balanceCents / 100).toFixed(2)),
    balanceCents: wallet.balanceCents,
    transactions: wallet.transactions,
  });
});

// User ចុច «ខ្ញុំបានបង់រួចហើយ» សម្រាប់ Top-Up $5.00 KHQR
app.post("/api/topup/submit", strictLimiter, async (req, res) => {
  const userId = resolveWalletUserId(req.body);
  if (!userId) return res.status(401).json({ ok: false, message: "សូមបើកតាម Telegram Mini App" });
  const amountCents = TOPUP_AMOUNT_CENTS;
  const wallets = readWallets();
  const wallet = getOrCreateWallet(wallets, userId);

  const txId = `topup_${Date.now()}_${Math.round(Math.random() * 1e5)}`;
  appendTx(wallet, {
    id: txId,
    type: "topup_pending",
    title: "បញ្ចូលលុយ $5.00 (រង់ចាំផ្ទៀងផ្ទាត់ KHQR)",
    deltaCents: amountCents,
    status: "pending",
  });
  writeWallets(wallets);

  const topups = readTopups();
  topups.unshift({
    id: txId,
    userId,
    amountCents,
    status: "pending",
    createdAt: new Date().toISOString(),
  });
  writeTopups(topups.slice(0, 500));

  await sendTelegramMessage(
    ADMIN_CHAT_ID,
    `💳 សំណើបញ្ចូលលុយថ្មី (AI_Drama)\n👤 User: ${userId}\n💵 ចំនួន: $5.00 USD\n🆔 TX: ${txId}\n✅ Approve: POST /api/admin/topups/${txId}/approve`
  );

  res.json({
    ok: true,
    txId,
    status: "pending",
    transactions: wallet.transactions,
    message: "បានបញ្ជូនសំណើបញ្ចូលលុយ $5.00 រង់ចាំ Admin ផ្ទៀងផ្ទាត់។",
  });
});

// Admin អនុម័តការបញ្ចូលលុយ -> បូក $5.00 ចូល balance ពិត
app.post("/api/admin/topups/:txId/approve", adminLimiter, (req, res) => {
  if (!checkKey(req, res)) return;
  const { txId } = req.params;
  const topups = readTopups();
  const reqItem = topups.find((t) => t.id === txId);
  if (!reqItem) return res.status(404).json({ ok: false, message: "រកមិនឃើញ TX នេះទេ" });
  if (reqItem.status === "approved") {
    return res.json({ ok: true, alreadyApproved: true });
  }

  const wallets = readWallets();
  const wallet = getOrCreateWallet(wallets, reqItem.userId);
  wallet.balanceCents += reqItem.amountCents;
  wallet.transactions = wallet.transactions.map((t) =>
    t.id === txId
      ? { ...t, type: "topup", title: "បញ្ចូលលុយ KHQR ($5.00)", status: "completed" }
      : t
  );
  reqItem.status = "approved";
  reqItem.approvedAt = new Date().toISOString();

  writeWallets(wallets);
  writeTopups(topups);
  res.json({ ok: true, userId: reqItem.userId, balanceCents: wallet.balanceCents });
});

// Admin បញ្ជី Top-up Pending
app.get("/api/admin/topups", adminLimiter, (req, res) => {
  if (!checkKey(req, res)) return;
  res.json({ ok: true, topups: readTopups() });
});

// 1. ទាញបញ្ជីរឿងទាំងអស់
app.get("/api/dramas", (_, res) => {
  res.json({ ok: true, dramas: readDramas() });
});

// 2. Admin Post រឿងថ្មី
app.post(
  "/api/admin/upload",
  adminLimiter,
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
      createdAt: new Date().toISOString(),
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

// 3. Admin បន្ថែមភាគថ្មី
app.post("/api/admin/dramas/:id/episodes", adminLimiter, uploadMedia.single("video"), (req, res) => {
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
  if (existingIdx !== -1) {
    removeFileIfExists(drama.episodes[existingIdx].videoUrl);
    drama.episodes[existingIdx] = { ep: epNum, videoUrl, isVip };
  } else {
    drama.episodes.push({ ep: epNum, videoUrl, isVip });
  }

  drama.episodes.sort((a, b) => Number(a.ep) - Number(b.ep));
  drama.totalEps = Math.max(Number(drama.totalEps) || 1, drama.episodes.length, epNum);
  writeDramas(list);

  res.json({ ok: true, drama });
});

// 4. Admin កែតម្រូវ
app.put("/api/admin/dramas/:id", adminLimiter, (req, res) => {
  if (!checkKey(req, res)) return;
  const { title, cat, rating, totalEps } = req.body;

  const list = readDramas();
  const idx = list.findIndex((d) => d.id === req.params.id);
  if (idx === -1) return res.status(404).json({ ok: false, message: "រកមិនឃើញរឿងនេះទេ" });

  if (title !== undefined) list[idx].title = String(title).trim();
  if (cat !== undefined) list[idx].cat = String(cat).trim();
  if (rating !== undefined) list[idx].rating = String(rating);
  if (totalEps !== undefined) list[idx].totalEps = Math.max(1, Number(totalEps) || 1);

  writeDramas(list);
  res.json({ ok: true, drama: list[idx] });
});

// 5. Admin លុបរឿងចេញ
app.delete("/api/admin/dramas/:id", adminLimiter, (req, res) => {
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

// 6. Admin ប្ដូរ Logo
app.post("/api/admin/logo", adminLimiter, uploadLogo.single("logo"), (req, res) => {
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
    fs.renameSync(uploaded.path, LOGO_FILE);
  } catch (err) {
    try {
      fs.unlinkSync(uploaded.path);
    } catch (_) {}
    return res.status(500).json({ ok: false, message: "មិនអាចរក្សាទុក Logo បានទេ" });
  }

  res.json({ ok: true, logoUrl: `/logo.png?t=${Date.now()}` });
});

app.get("/", (_, res) => {
  res.setHeader("Cache-Control", "no-cache");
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
        message: "File មានទំហំធំពេក! កម្រិតអតិបរមាគឺ 1500MB។",
      });
    }
    return res.status(400).json({ ok: false, message: err.message || "មានបញ្ហាក្នុងការដំណើរការ" });
  }
  next();
});

// Telegram Polling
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

app.listen(PORT, async () => {
  console.log(`Server: http://localhost:${PORT}`);
  console.log(`Admin Panel: http://localhost:${PORT}/admin.html`);
  console.log(`Data Dir: ${BASE_DATA_DIR}`);
  await clearWebhookOnce();
  await syncMenuButton();
  pollTelegramUpdates();
});
