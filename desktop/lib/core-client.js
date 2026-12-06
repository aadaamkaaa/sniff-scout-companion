"use strict";
// Talks to TERRIER CORE (the cloud brain). Everything is queued locally first
// (outbox.json) so nothing is lost offline; sending is retried later.
const fs = require("fs");
const path = require("path");
const os = require("os");
const crypto = require("crypto");

const BASE = "https://project--077a6b3e-a63b-4db5-a853-62b7c15812ff.lovable.app/api/public/core";

class CoreClient {
  constructor(dir, version) {
    this.dir = dir;
    this.version = version;
    this.file = path.join(dir, "core.json");
    this.s = { installId: crypto.randomUUID(), token: null, notes: [], sentEventIds: [], lastOk: null, lastError: null, status: null, latest: null };
    try { Object.assign(this.s, JSON.parse(fs.readFileSync(this.file, "utf8"))); } catch { /* first run */ }
    this.save();
    try { this.enrollKey = fs.readFileSync(path.join(__dirname, "..", "enroll.key"), "utf8").trim(); } catch { this.enrollKey = null; }
    this.busy = false;
  }
  save() {
    const tmp = this.file + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify(this.s, null, 1));
    fs.renameSync(tmp, this.file);
  }
  async req(p, method, body) {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 60000);
    try {
      const r = await fetch(BASE + p, {
        method, signal: ctl.signal,
        headers: { "content-type": "application/json", ...(this.s.token ? { authorization: `Bearer ${this.s.token}` } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      });
      const j = await r.json().catch(() => ({}));
      if (r.status === 401 && p !== "/register") { this.s.token = null; this.save(); }
      if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
      this.s.lastOk = Date.now(); this.s.lastError = null;
      return j;
    } catch (e) {
      this.s.lastError = { t: Date.now(), msg: String(e.name === "AbortError" ? "timeout" : e.message) };
      throw e;
    } finally { clearTimeout(t); }
  }
  async ensureToken() {
    if (this.s.token) return true;
    if (!this.enrollKey) { this.s.lastError = { t: Date.now(), msg: "no_enroll_key" }; return false; }
    const j = await this.req("/register", "POST", { enrollKey: this.enrollKey, installId: this.s.installId, hostname: os.hostname(), platform: process.platform, version: this.version });
    this.s.token = j.token; this.s.latest = j.latest; this.save();
    return true;
  }

  /** Owner writes into the Füzet: stored locally right away, sent when possible. */
  addNote(text, kind = "note", tags = {}) {
    const n = { topic: tags.topic || null, who: tags.who || null, clientId: `note-${Date.now()}-${crypto.randomBytes(3).toString("hex")}`, t: Date.now(), text: String(text).slice(0, 4000), kind, sent: false, taskId: null, status: "local", reply: null };
    this.s.notes.unshift(n);
    this.s.notes = this.s.notes.slice(0, 200);
    this.save();
    return n;
  }

  /** One sync round: heartbeat + events, send notes, let CORE work, fetch results. Returns newly finished notes. */
  async sync({ summary, events, mode, shiftEnded, dayKey }) {
    if (this.busy) return [];
    this.busy = true;
    const finished = [];
    try {
      if (!(await this.ensureToken())) return [];
      const sent = new Set(this.s.sentEventIds);
      const fresh = (events || []).filter((e) => !sent.has(e.id)).slice(-300);
      const hb = await this.req("/heartbeat", "POST", { summary, events: fresh, mode, version: this.version, shiftEnded, dayKey });
      this.s.sentEventIds = [...this.s.sentEventIds, ...fresh.map((e) => e.id)].slice(-2000);
      this.s.latest = hb.latest || this.s.latest;
      this.s.instinct = hb.instinct || null;
      for (const n of this.s.notes.filter((x) => !x.sent)) {
        const j = await this.req("/notebook", "POST", { clientId: n.clientId, text: n.text, kind: n.kind, topic: n.topic || undefined, who: n.who || undefined });
        n.sent = true; n.taskId = j.task?.id || null; n.status = j.task?.status || "queued";
      }
      // let CORE think: a few tasks per round, owner's first (priority handled by CORE)
      for (let i = 0; i < 3; i++) {
        const w = await this.req("/work", "POST", {});
        if (!w.ran) break;
        if (!w.queued) break;
      }
      const st = await this.req("/status", "GET");
      this.s.status = { ai: st.ai, knowledge: st.knowledge, at: Date.now() };
      this.s.tasks = (st.tasks || []).slice(0, 30);
      const byId = new Map(this.s.tasks.map((t) => [t.id, t]));
      for (const n of this.s.notes) {
        const t = n.taskId && byId.get(n.taskId);
        if (!t) continue;
        const was = n.status;
        n.status = t.status; n.reply = t.reply || n.reply; n.role = t.role;
        if (was !== "done" && t.status === "done") finished.push(n);
      }
      this.save();
    } catch {
      this.save();
    } finally {
      this.busy = false;
    }
    return finished;
  }

  async approve(taskId, ok) {
    await this.req("/approve", "POST", { taskId, approve: Boolean(ok) });
  }

  view() {
    return {
      connected: Boolean(this.s.token) && Boolean(this.s.lastOk) && (!this.s.lastError || this.s.lastError.t < this.s.lastOk),
      lastOk: this.s.lastOk, lastError: this.s.lastError, hasKey: Boolean(this.enrollKey),
      notes: this.s.notes.slice(0, 40),
      tasks: (this.s.tasks || []).filter((t) => t.source !== "owner").slice(0, 10),
      ai: this.s.status?.ai || null, knowledge: this.s.status?.knowledge || [],
      latest: this.s.latest, instinct: this.s.instinct || null,
    };
  }
}
module.exports = { CoreClient };
