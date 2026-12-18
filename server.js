const express = require("express");
const multer = require("multer");
const path = require("path");
const fs = require("fs");

const app = express();
const PORT = process.env.PORT || 3000;

const BOT_TOKEN = process.env.BOT_TOKEN || "9265952114:AAFXT6Akcg1mb1lHuVVkxTLdFAvJe16AVaY";
const ADMIN_CHAT_ID = process.env.ADMIN_CHAT_ID || "7649619488";
const MINI_APP_URL = process.env.MINI_APP_URL || "https://ai-drama-mini-app.onrender.com";
const SECRET_KEY = process.env.ADMIN_KEY || "6236";

// ប្រើ /var/data បើមានកំណត់ក្នុង DATA_DIR ដើម្បីរក្សាទិន្នន័យកុំឱ្យបាត់ពេល Deploy ថ្មី
const BASE_DATA_DIR = process.env.DATA_DIR || __dirname;
const UPLOADS_DIR = path.join(BASE_DATA_DIR, "uploads");
const POSTERS_DIR = path.join(UPLOADS_DIR, "posters");
const DATA_FILE = path.join(BASE_DATA_DIR, "dramas.json");
const LOGO_FILE = path.join(BASE_DATA_DIR, "logo.png");
const DEFAULT_LOGO_FILE = path.join(__dirname, "logo.png");

[BASE_DATA_DIR, UPLOADS_DIR, POSTERS_DIR].forEach((dir) => {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
});
if (!fs.existsSync(DATA_FILE)) fs.writeFileSync(DATA_FILE, JSON.stringify([], null, 2));
if (!fs.existsSync(LOGO_FILE) && fs.existsSync(DEFAULT_LOGO_FILE)) {
  try {
    fs.copyFileSync(DEFAULT_LOGO_FILE, LOGO_FILE);
  } catch (_) {}
}

const ALLOWED_VIDEO_EXT = [".mp4", ".mov", ".webm", ".mkv"];
const ALLOWED_IMG_EXT = [".png", ".jpg", ".jpeg", ".webp"];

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
  limits: { fileSize: 1500 * 1024 * 1024 }, // អតិបរមា 1500MB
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
  filename: (_, __, cb) => cb(null, "logo.png"),
});

const uploadLogo = multer({
  storage: logoStorage,
  limits: { fileSize: 10 * 1024 * 1024 }, // អតិបរមា 10MB
  fileFilter: (_, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    return ALLOWED_IMG_EXT.includes(ext)
      ? cb(null, true)
      : cb(new Error("Logo ត្រូវជា file រូបភាព (.jpg, .png, .webp) ប៉ុណ្ណោះ"));
  },
});

app.use(express.json({ limit: "20mb" }));
app.use(express.urlencoded({ extended: true, limit: "20mb" }));

// បម្រើ logo.png ពី DATA_DIR ជាមុន បើគ្មានទើបយកពី __dirname
app.get("/logo.png", (_, res) => {
  if (fs.existsSync(LOGO_FILE)) {
    return res.sendFile(LOGO_FILE);
  }
  if (fs.existsSync(DEFAULT_LOGO_FILE)) {
    return res.sendFile(DEFAULT_LOGO_FILE);
  }
  return res.status(404).end();
});

app.use(express.static(__dirname));
app.use("/uploads", express.static(UPLOADS_DIR));

function readDramas() {
  try {
    return JSON.parse(fs.readFileSync(DATA_FILE, "utf8"));
  } catch {
    return [];
  }
}

function writeDramas(list) {
  fs.writeFileSync(DATA_FILE, JSON.stringify(list, null, 2));
}

function removeFileIfExists(relativeUrl) {
  if (!relativeUrl) return;
  const cleanRel = relativeUrl.replace(/^\/+/, "");
  const candidatePaths = [
    path.join(BASE_DATA_DIR, cleanRel),
    path.join(__dirname, cleanRel),
  ];
  for (const fullPath of candidatePaths) {
    if (fs.existsSync(fullPath)) {
      try {
        fs.unlinkSync(fullPath);
      } catch (_) {}
    }
  }
}

function checkKey(req, res) {
  const key = req.body?.adminKey || req.headers["x-admin-key"];
  if (!key || key !== SECRET_KEY) {
    res.status(403).json({ ok: false, message: "កូដសម្ងាត់ Admin មិនត្រឹមត្រូវទេ!" });
    return false;
  }
  return true;
}

async function sendTelegramMessage(chatId, text, replyMarkup = null) {
  if (!BOT_TOKEN.includes(":") || !chatId) return;
  try {
    const payload = { chat_id: chatId, text };
    if (replyMarkup) payload.reply_markup = replyMarkup;
    await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
  } catch (err) {
    console.error("Telegram error:", err.message);
  }
}

// Health Check (សម្រាប់ Hosting / Render)
app.get("/health", (_, res) => res.json({ ok: true, status: "running", dataDir: BASE_DATA_DIR }));

// 1. ទាញបញ្ជីរឿងទាំងអស់
app.get("/api/dramas", (_, res) => {
  res.json({ ok: true, dramas: readDramas() });
});

// 2. Admin Post រឿងថ្មី (គាំទ្រ Poster + ភាគទី 1)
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
    const newDrama = {
      id: `d_${Date.now()}`,
      title: title.trim(),
      cat: cat.trim(),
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

// 3. Admin បន្ថែមភាគថ្មី (Multi-Episode)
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

  const existingIdx = drama.episodes.findIndex((e) => e.ep === epNum);
  if (existingIdx !== -1) {
    removeFileIfExists(drama.episodes[existingIdx].videoUrl);
    drama.episodes[existingIdx] = { ep: epNum, videoUrl, isVip };
  } else {
    drama.episodes.push({ ep: epNum, videoUrl, isVip });
  }

  drama.episodes.sort((a, b) => a.ep - b.ep);
  drama.totalEps = Math.max(drama.totalEps || 1, drama.episodes.length, epNum);
  writeDramas(list);

  res.json({ ok: true, drama });
});

// 4. Admin កែតម្រូវចំណងជើង / Move Category / Rating / ភាគ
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

  writeDramas(list);
  res.json({ ok: true, drama: list[idx] });
});

// 5. Admin លុបរឿងចេញ (លុបទាំង Poster និងវីដេអូគ្រប់ភាគ)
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

// 6. Admin ប្ដូរ Logo / Profile
app.post("/api/admin/logo", uploadLogo.single("logo"), (req, res) => {
  if (!checkKey(req, res)) return;
  if (!req.file) return res.status(400).json({ ok: false, message: "សូមជ្រើសរើសរូបភាព!" });
  res.json({ ok: true, logoUrl: `/logo.png?t=${Date.now()}` });
});

// Global Error Handler (ការពារ Server ពីការ crash និងបង្ហាញមូលហេតុ File ធំ)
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

// Telegram Polling សម្រាប់ /start
let lastUpdateId = 0;
async function clearWebhookOnce() {
  if (!BOT_TOKEN.includes(":")) return;
  try {
    await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/deleteWebhook?drop_pending_updates=false`);
  } catch (_) {}
}

async function pollTelegramUpdates() {
  if (!BOT_TOKEN.includes(":")) return;
  try {
    const res = await fetch(
      `https://api.telegram.org/bot${BOT_TOKEN}/getUpdates?offset=${lastUpdateId + 1}&timeout=10`
    );
    const data = await res.json();
    if (data.ok && Array.isArray(data.result)) {
      for (const update of data.result) {
        lastUpdateId = update.update_id;
        const msg = update.message;
        const text = (msg?.text || "").trim();
        if (msg && (text === "/start" || text.startsWith("/start@"))) {
          const firstName = msg.from?.first_name || "មិត្ត";
          const hasHttps =
            MINI_APP_URL.startsWith("https://") && !MINI_APP_URL.includes("YOUR-TUNNEL-URL");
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
  pollTelegramUpdates();
});
