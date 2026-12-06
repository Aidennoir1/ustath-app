"use strict";
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
function toast(msg) {
  const t = $("#toast"); t.textContent = msg; t.classList.add("show");
  clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove("show"), 1900);
}
async function api(path, opts) {
  const r = await fetch(path, opts);
  if (!r.ok) throw new Error((await r.text()).slice(0, 200));
  return r.json();
}
function inlineMd(s) {
  return s.replace(/([^]+)/g, '<code class="ic">$1</code>').replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>").replace(/(^|[^*])\*([^*\n]+)\*/g, "$1<em>$2</em>");
}
function md(src) {
  const lines = esc(src).split("\n"); const out = []; let inCode = false, codeBuf = [], inUl = false, inOl = false;
  const closeLists = () => { if (inUl) { out.push("</ul>"); inUl = false; } if (inOl) { out.push("</ol>"); inOl = false; } };
  for (const raw of lines) {
    const line = raw;
    if (/^``/.test(line)) { if (inCode) { out.push('<pre class="code"><code>' + codeBuf.join("\n") + "</code></pre>"); codeBuf = []; inCode = false; } else { closeLists(); inCode = true; } continue; }
    if (inCode) { codeBuf.push(line); continue; }
    if (/^\s*$/.test(line)) { closeLists(); continue; }
    let m;
    if ((m = line.match(/^\s*[-*]\s+(.+)$/))) { if (inOl) { out.push("</ol>"); inOl = false; } if (!inUl) { out.push("<ul>"); inUl = true; } out.push("<li>" + inlineMd(m[1]) + "</li>"); continue; }
    if ((m = line.match(/^\s*\d+\.\s+(.+)$/))) { if (inUl) { out.push("</ul>"); inUl = false; } if (!inOl) { out.push("<ol>"); inOl = true; } out.push("<li>" + inlineMd(m[1]) + "</li>"); continue; }
    closeLists();
    if ((m = line.match(/^#{1,4}\s+(.+)$/))) { out.push("<h4>" + inlineMd(m[1]) + "</h4>"); continue; }
    out.push("<p>" + inlineMd(line) + "</p>");
  }
  closeLists(); if (inCode) out.push('<pre class="code"><code>' + codeBuf.join("\n") + "</code></pre>");
  return out.join("");
}
$$(".tab").forEach((btn) => {
  btn.addEventListener("click", () => {
    const tab = btn.dataset.tab;
    $$(".tab").forEach((b) => b.classList.toggle("active", b === btn));
    $$(".view").forEach((v) => v.classList.toggle("active", v.id === "view-" + tab));
    if (tab === "notes") loadMaterials("note");
    if (tab === "books") loadMaterials("book");
    if (tab === "teachers") loadTeachers();
    if (tab === "settings") renderSettings();
  });
});
const themeBtn = $("#themeBtn");
const savedTheme = localStorage.getItem("ustath-theme") || "light";
document.documentElement.setAttribute("data-theme", savedTheme);
themeBtn.textContent = savedTheme === "dark" ? "☀️" : "🌙";
themeBtn.addEventListener("click", () => {
  const next = document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
  document.documentElement.setAttribute("data-theme", next);
  localStorage.setItem("ustath-theme", next);
  themeBtn.textContent = next === "dark" ? "☀️" : "🌙";
});
async function checkAI() {
  const el = $("#aiStatus");
  try {
    const h = await api("/api/health");
    if (h.online) { el.className = "pill ok"; el.textContent = "متصل · " + h.model; }
    else { el.className = "pill bad"; el.textContent = "غير متصل"; }
  } catch { el.className = "pill bad"; el.textContent = "الخادم غير متاح"; }
}let currentChatId = null;
let busy = false;
const messagesEl = $("#messages"), inputEl = $("#input"), sendBtn = $("#sendBtn"), modeEl = $("#mode"), chatsListEl = $("#chatsList");
async function loadChats() {
  try {
    const list = await api("/api/chats");
    if (!list.length) { chatsListEl.innerHTML = '<p class="empty" style="padding:20px 10px;font-size:12.5px">لا توجد محادثات</p>'; return; }
    chatsListEl.innerHTML = list.map((c) => <button class="chat-item ${c.id === currentChatId ? "active" : ""}" data-id="${c.id}"><span>${esc(c.title)}</span><span class="del" data-del="${c.id}">×</span></button>).join("");
  } catch (e) { console.error(e); }
}
chatsListEl.addEventListener("click", async (e) => {
  const delId = e.target.dataset.del;
  if (delId) {
    e.stopPropagation(); if (!confirm("حذف المحادثة؟")) return;
    await api("/api/chats/" + delId, { method: "DELETE" });
    if (Number(delId) === currentChatId) { currentChatId = null; messagesEl.innerHTML = ""; $("#chatTitle").textContent = "محادثة جديدة"; }
    loadChats(); return;
  }
  const item = e.target.closest(".chat-item");
  if (item) openChat(Number(item.dataset.id));
});
async function openChat(id) {
  currentChatId = id; const chats = await api("/api/chats"); const chat = chats.find((c) => c.id === id);
  if (chat) { $("#chatTitle").textContent = chat.title; modeEl.value = chat.mode || "steps"; }
  const msgs = await api("/api/chats/" + id + "/messages"); messagesEl.innerHTML = "";
  msgs.forEach((m) => addBubble(m.role, m.content)); scrollBottom(); loadChats();
}
async function createChat(title = "محادثة جديدة", opts = {}) {
  const res = await api("/api/chats", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ title, mode: modeEl.value, materialId: opts.materialId  null, teacherId: opts.teacherId  null }) });
  currentChatId = res.id; messagesEl.innerHTML = ""; $("#chatTitle").textContent = title; await loadChats(); return res.id;
}
$("#newChat").addEventListener("click", async () => { await createChat("محادثة جديدة"); inputEl.focus(); });
function addBubble(role, content) {
  const div = document.createElement("div"); div.className = "msg " + role;
  div.innerHTML = role === "assistant" ? md(content) : esc(content).replace(/\n/g, "<br>");
  messagesEl.appendChild(div); return div;
}
function addTyping() {
  const div = document.createElement("div"); div.className = "msg assistant";
  div.innerHTML = '<div class="typing"><i></i><i></i><i></i></div>'; messagesEl.appendChild(div); return div;
}
function scrollBottom() { messagesEl.scrollTop = messagesEl.scrollHeight; }
async function sendMessage() {
  const text = inputEl.value.trim(); if (!text || busy) return;
  busy = true; sendBtn.disabled = true;
  if (!currentChatId) { await createChat(text.slice(0, 50)); } else if ($("#chatTitle").textContent === "محادثة جديدة") { $("#chatTitle").textContent = text.slice(0, 50); }
  inputEl.value = ""; inputEl.style.height = "auto"; addBubble("user", text); const typingEl = addTyping(); scrollBottom();
  let buf = ""; let frame = false; const target = document.createElement("div"); target.className = "msg assistant";
  try {
    const res = await fetch("/api/chat", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ chatId: currentChatId, message: text }) });
    if (!res.ok) throw new Error(await res.text());
    const reader = res.body.getReader(); const dec = new TextDecoder(); let raw = "";
    while (true) {
      const { value, done } = await reader.read(); if (done) break; raw += dec.decode(value, { stream: true });
      let idx;
      while ((idx = raw.indexOf("\n\n")) >= 0) {
        const chunk = raw.slice(0, idx); raw = raw.slice(idx + 2);
        for (const line of chunk.split("\n")) {if (!line.startsWith("data:")) continue; const payload = line.slice(5).trim(); if (payload === "[DONE]") continue;
          let j; try { j = JSON.parse(payload); } catch { continue; }
          if (j.token) { if (!buf) { typingEl.remove(); messagesEl.appendChild(target); } buf += j.token; if (!frame) { frame = true; requestAnimationFrame(() => { target.innerHTML = md(buf); scrollBottom(); frame = false; }); } }
          if (j.error) { typingEl.remove(); const err = addBubble("assistant", "⚠️ " + j.error); err.classList.add("error"); }
        }
      }
    }
    typingEl.remove();
    if (!buf) { const err = addBubble("assistant", "⚠️ لم يصل رد."); err.classList.add("error"); }
    else { target.innerHTML = md(buf); scrollBottom(); }
  } catch (e) { typingEl.remove(); const err = addBubble("assistant", "⚠️ " + e.message); err.classList.add("error"); }
  finally { busy = false; sendBtn.disabled = false; loadChats(); inputEl.focus(); }
}
sendBtn.addEventListener("click", sendMessage);
inputEl.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); sendMessage(); } });
inputEl.addEventListener("input", () => { inputEl.style.height = "auto"; inputEl.style.height = Math.min(inputEl.scrollHeight, 160) + "px"; });const MATERIAL_META = { note: { title: "الملازم", sub: "ارفع ملازمك واسأل عنها.", form: "إضافة ملزمة" }, book: { title: "الكتب", sub: "ارفع كتبك المرجعية.", form: "إضافة كتاب" } };
function buildMaterialView(kind) {
  const container = $("#" + kind + "sContainer"); const meta = MATERIAL_META[kind];
  container.innerHTML = <div class="page-head"><h2>${meta.title}</h2><p>${meta.sub}</p></div><form class="panel form" id="${kind}Form"><div class="field"><label>العنوان *</label><input name="title" required></div><div class="field"><label>المادة</label><input name="subject"></div><div class="field"><label>الصف</label><input name="grade"></div><div class="field"><label>الملف (PDF/TXT)</label><input type="file" name="file" accept=".pdf,.txt"></div><div class="field full"><label>وصف</label><textarea name="description" rows="2"></textarea></div><div class="full" style="display:flex;justify-content:flex-end"><button type="submit" class="btn btn--primary">${meta.form}</button></div></form><div class="cards" id="${kind}List"></div>;
  container.querySelector("#" + kind + "Form").addEventListener("submit", async (e) => {
    e.preventDefault(); const fd = new FormData(e.target); fd.append("kind", kind); const btn = e.target.querySelector("button[type=submit]"); btn.disabled = true; btn.textContent = "جارٍ الرفع…";
    try { await api("/api/materials", { method: "POST", body: fd }); e.target.reset(); toast("تمت الإضافة ✓"); loadMaterials(kind); } catch (err) { toast("فشل: " + err.message); } finally { btn.disabled = false; btn.textContent = meta.form; }
  });
}
async function loadMaterials(kind) {
  const listEl = $("#" + kind + "List"); if (!listEl) return;
  try {
    const rows = await api(/api/materials?kind=${kind});
    if (!rows.length) { listEl.innerHTML = '<div class="empty">لا توجد ملفات.</div>'; return; }
    listEl.innerHTML = rows.map((m) => <div class="card"><h3>${esc(m.title)}</h3><div class="meta">${m.subject ? <span class="tag">${esc(m.subject)}</span> : ""}</div><div class="actions"><button class="btn btn--sm btn--primary" data-ask="${m.id}" data-title="${esc(m.title)}">اسأل عن هذا الملف</button></div></div>).join("");
    listEl.querySelectorAll("[data-ask]").forEach((b) => { b.addEventListener("click", async () => { await createChat("سؤال عن: " + b.dataset.title, { materialId: Number(b.dataset.ask) }); $$(".tab").forEach((x) => x.classList.toggle("active", x.dataset.tab === "chat")); $$(".view").forEach((v) => v.classList.toggle("active", v.id === "view-chat")); addBubble("assistant", "حمّلت الملف " + b.dataset.title + ". اسألني عنه."); inputEl.focus(); }); });
  } catch (e) { listEl.innerHTML = '<div class="empty">خطأ: ' + esc(e.message) + "</div>"; }
}
function buildTeachersView() {
  const c = $("#teachersContainer");
  c.innerHTML = <div class="page-head"><h2>المدرسون</h2><p>أضف مدرسين واسألهم بأسلوبهم.</p></div><form class="panel form" id="teacherForm"><div class="field"><label>الاسم *</label><input name="name" required></div><div class="field"><label>المادة *</label><input name="subject" required></div><div class="field"><label>نبذة</label><input name="bio"></div><div class="field"><label>تواصل</label><input name="contact"></div><div class="full" style="display:flex;justify-content:flex-end"><button type="submit" class="btn btn--primary">إضافة مدرّس</button></div></form><div class="cards" id="teachersList"></div>;
  c.querySelector("#teacherForm").addEventListener("submit", async (e) => { e.preventDefault(); try { await api("/api/teachers", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(Object.fromEntries(new FormData(e.target).entries())) }); e.target.reset(); toast("تمت الإضافة ✓"); loadTeachers(); } catch (err) { toast("فشل: " + err.message); } });
}
async function loadTeachers() {const listEl = $("#teachersList"); if (!listEl) return;
  try {
    const rows = await api("/api/teachers");
    if (!rows.length) { listEl.innerHTML = '<div class="empty">لا يوجد مدرسون.</div>'; return; }
    listEl.innerHTML = rows.map((t) => <div class="card"><h3>${esc(t.name)}</h3><div class="meta"><span class="tag">${esc(t.subject)}</span></div><div class="actions"><button class="btn btn--sm btn--primary" data-chat="${t.id}" data-name="${esc(t.name)}" data-subject="${esc(t.subject)}">اسأل هذا المدرّس</button></div></div>).join("");
    listEl.querySelectorAll("[data-chat]").forEach((b) => { b.addEventListener("click", async () => { await createChat("مع " + b.dataset.name, { teacherId: Number(b.dataset.chat) }); $$(".tab").forEach((x) => x.classList.toggle("active", x.dataset.tab === "chat")); $$(".view").forEach((v) => v.classList.toggle("active", v.id === "view-chat")); addBubble("assistant", "أهلاً! أنا " + b.dataset.name + "، مدرّس " + b.dataset.subject + "."); inputEl.focus(); }); });
  } catch (e) { listEl.innerHTML = '<div class="empty">خطأ: ' + esc(e.message) + "</div>"; }
}
async function renderSettings() {
  const c = $("#settingsContainer");
  c.innerHTML = <div class="page-head"><h2>الإعدادات</h2></div><div class="panel" id="aiPanel"><p>جارٍ الفحص…</p></div>;
  try { const h = await api("/api/health"); $("#aiPanel").innerHTML = <div style="display:flex;justify-content:space-between;align-items:center"><div><div style="font-size:13px;color:var(--muted)">المزوّد</div><div style="font-size:15px;font-weight:800">${esc(h.provider)}</div></div><span class="pill ${h.online ? "ok" : "bad"}">${h.online ? "متصل ✓" : "غير متصل ✗"}</span></div>; } catch { $("#aiPanel").innerHTML = '<p style="color:#a11230">تعذّر الوصول للخادم.</p>'; }
}
buildMaterialView("note"); buildMaterialView("book"); buildTeachersView(); checkAI(); loadChats(); inputEl.focus();
