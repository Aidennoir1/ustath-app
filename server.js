"use strict";
require("dotenv").config();
const express = require("express");
const path = require("path");
const fs = require("fs");
const multer = require("multer");
const Database = require("better-sqlite3");
let pdfParse = null;
try { pdfParse = require("pdf-parse"); } catch (e) { console.warn("pdf-parse error"); }
const PORT = process.env.PORT || 3000;
const DATA_DIR = path.join(__dirname, "data");
const UPLOAD_DIR = path.join(DATA_DIR, "uploads");
fs.mkdirSync(UPLOAD_DIR, { recursive: true });
const app = express();
app.use(express.json({ limit: "4mb" }));
app.use(express.static(path.join(__dirname, "public")));
const db = new Database(path.join(DATA_DIR, "ustath.db"));
db.pragma("journal_mode = WAL");
db.exec("CREATE TABLE IF NOT EXISTS materials (id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT, title TEXT, subject TEXT, grade TEXT, description TEXT, filename TEXT, original_name TEXT, mime TEXT, size INTEGER, extracted TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP);");
db.exec("CREATE TABLE IF NOT EXISTS teachers (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, subject TEXT, bio TEXT, contact TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP);");
db.exec("CREATE TABLE IF NOT EXISTS chats (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT, mode TEXT, material_id INTEGER, teacher_id INTEGER, created_at TEXT DEFAULT CURRENT_TIMESTAMP);");
db.exec("CREATE TABLE IF NOT EXISTS messages (id INTEGER PRIMARY KEY AUTOINCREMENT, chat_id INTEGER, role TEXT, content TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP);");
const storage = multer.diskStorage({ destination: (_req, _file, cb) => cb(null, UPLOAD_DIR), filename: (_req, file, cb) => cb(null, Date.now() + "-" + Math.random().toString(36).slice(2, 8) + path.extname(file.originalname).toLowerCase()) });
const upload = multer({ storage, limits: { fileSize: 30 * 1024 * 1024 } });
async function extractText(filePath, originalName) {
  const ext = path.extname(originalName).toLowerCase();
  try {
    if (ext === ".txt" || ext === ".md") return fs.readFileSync(filePath, "utf8").slice(0, 200000);
    if (ext === ".pdf" && pdfParse) { const data = await pdfParse(fs.readFileSync(filePath)); return (data.text || "").replace(/\s+/g, " ").trim().slice(0, 200000); }
  } catch (e) {}
  return "";
}
const BASE_PROMPT = "أنت أستاذ، مدرّس خبير. فكّر خطوة بخطوة، ابدأ بالفكرة ثم الحل. اشرح الطريقة بخطوات مرقمة. اختم بسؤال قصير للطالب.";
const MODES = { simple: "بأبسط صورة ممكنة.", steps: "خطوة بخطوة بأرقام.", homework: "لا تعطِ الحل النهائي، وجّه الطالب.", exam: "حضّر الطالب بأسئلة تدريبية." };
function buildSystemPrompt(chat) {
  let prompt = BASE_PROMPT + "\n\nأسلوب: " + (MODES[chat.mode] || MODES.steps);
  if (chat.teacher_id) { const t = db.prepare("SELECT * FROM teachers WHERE id=?").get(chat.teacher_id); if (t) prompt += "\n\nشخصية المدرّس " + t.name + " (" + t.subject + ")."; }
  if (chat.material_id) { const m = db.prepare("SELECT * FROM materials WHERE id=?").get(chat.material_id); if (m && m.extracted) prompt += "\n\nسياق الملف: \n" + m.extracted.slice(0, 7000); }
  return prompt;
}
async function streamAI(messages, onToken, signal) {
  const base = (process.env.OPENAI_BASE_URL || "https://openrouter.ai/api/v1").replace(/\/$/, "");
  const key = process.env.OPENAI_API_KEY || "";
  const model = process.env.OPENAI_MODEL || "google/gemini-2.0-flash-exp:free";
  const headers = { "content-type": "application/json", "authorization": "Bearer " + key };
  if (base.includes("openrouter")) {
    headers["HTTP-Referer"] = "https://openrouter.ai";
    headers["X-Title"] = "Ustath App";
  }
  console.log("Requesting AI with model:", model);
  const res = await fetch(base + "/chat/completions", { method: "POST", headers: headers, body: JSON.stringify({ model, messages, stream: true, temperature: 0.5 }), signal: signal });
  if (!res.ok) { 
    const errText = await res.text(); 
    console.error("AI HTTP Error:", res.status, errText);
    throw new Error("HTTP " + res.status + ": " + errText); 
  }
  const reader = res.body.getReader(); const dec = new TextDecoder(); let buf = "";
  while (true) {
    const { value, done } = await reader.read(); if (done) break; buf += dec.decode(value, { stream: true });
    let idx;
    while ((idx = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, idx).trim(); buf = buf.slice(idx + 1);
      if (!line.startsWith("data:")) continue;
      const p = line.slice(5).trim(); if (p === "[DONE]") return;
      try {
        const j = JSON.parse(p);
        if (j.error) {
           console.error("OpenRouter Stream Error:", j.error);
           throw new Error("OpenRouter: " + (j.error.message || JSON.stringify(j.error)));
        }
        if (j.choices?.[0]?.delta?.content) onToken(j.choices[0].delta.content);
      } catch (e) {
        if (e.message.startsWith("OpenRouter:")) throw e;
      }
    }
  }
}
app.get("/api/health", async (_req, res) => { res.json({ provider: process.env.AI_PROVIDER, online: !!process.env.OPENAI_API_KEY }); });
app.get("/api/materials", (req, res) => { res.json(db.prepare("SELECT * FROM materials ORDER BY id DESC").all()); });
app.post("/api/materials", upload.single("file"), async (req, res) => {
  try {
    let extText = req.file ? await extractText(req.file.path, req.file.originalname) : "";
    const info = db.prepare("INSERT INTO materials (kind,title,subject,grade,description,filename,original_name,mime,size,extracted) VALUES (?,?,?,?,?,?,?,?,?,?)").run(req.body.kind, req.body.title, req.body.subject, req.body.grade, req.body.description, req.file?.filename, req.file?.originalname, req.file?.mimetype, req.file?.size, extText);
    res.json({ id: info.lastInsertRowid });
  } catch (e) { res.status(500).json({ error: "Error" }); }
});
app.get("/api/teachers", (_req, res) => { res.json(db.prepare("SELECT * FROM teachers ORDER BY id DESC").all()); });
app.post("/api/teachers", (req, res) => { res.json({ id: db.prepare("INSERT INTO teachers (name,subject,bio,contact) VALUES (?,?,?,?)").run(req.body.name, req.body.subject, req.body.bio, req.body.contact).lastInsertRowid }); });
app.get("/api/chats", (_req, res) => { res.json(db.prepare("SELECT c.*, (SELECT COUNT(*) FROM messages m WHERE m.chat_id=c.id) AS msg_count FROM chats c ORDER BY c.id DESC").all()); });
app.post("/api/chats", (req, res) => { res.json({ id: db.prepare("INSERT INTO chats (title,mode,material_id,teacher_id) VALUES (?,?,?,?)").run(req.body.title || "محادثة", req.body.mode || "steps", req.body.materialId, req.body.teacherId).lastInsertRowid }); });
app.get("/api/chats/:id/messages", (req, res) => { res.json(db.prepare("SELECT id,role,content FROM messages WHERE chat_id=? ORDER BY id ASC").all(req.params.id)); });
app.post("/api/chat", async (req, res) => {
  const { chatId, message } = req.body || {};
  if (!chatId || !message) return res.status(400).json({ error: "Missing data" });
  const chat = db.prepare("SELECT * FROM chats WHERE id=?").get(chatId);
  db.prepare("INSERT INTO messages (chat_id,role,content) VALUES (?,?,?)").run(chatId, "user", message);
  const history = db.prepare("SELECT role,content FROM messages WHERE chat_id=? ORDER BY id DESC LIMIT 20").all(chatId).reverse();
  const messages = [{ role: "system", content: buildSystemPrompt(chat) }, ...history.map((m) => ({ role: m.role, content: m.content }))];
  
  res.setHeader("Content-Type", "text/event-stream; charset=utf-8"); 
  res.setHeader("Cache-Control", "no-cache"); 
  res.setHeader("Connection", "keep-alive");
  res.flushHeaders();

  res.write(": keep-alive\n\n");

  const keepAliveInterval = setInterval(() => {
    res.write(": keep-alive\n\n");
  }, 15000); 

  const send = (obj) => res.write("data: " + JSON.stringify(obj) + "\n\n");
  
  const ac = new AbortController();
  const timeoutId = setTimeout(() => {
    console.error("Timeout reached, aborting request to AI.");
    ac.abort();
  }, 90000); 
  
  req.on("close", () => {
    console.log("Client closed connection, aborting request to AI.");
    clearTimeout(timeoutId);
    clearInterval(keepAliveInterval);
    ac.abort();
  });

  let full = "";
  try {
    await streamAI(messages, (tok) => { full += tok; send({ token: tok }); }, ac.signal);
    if (full) { 
      db.prepare("INSERT INTO messages (chat_id,role,content) VALUES (?,?,?)").run(chatId, "assistant", full); 
      send({ done: true }); 
    } else {
      send({ error: "لم يصل رد من النموذج." });
    }
  } catch (e) { 
    console.error("Chat Endpoint Error:", e.name, e.message);
    if (!ac.signal.aborted) {
      send({ error: e.message }); 
    } else {
      send({ error: "انتهت مهلة الاتصال أو تم إلغاؤه." });
    }
  } finally {
    clearTimeout(timeoutId);
    clearInterval(keepAliveInterval);
  }
  res.write("data: [DONE]\n\n"); 
  res.end();
});
app.listen(PORT, '0.0.0.0', () => console.log("Server running on port " + PORT));
