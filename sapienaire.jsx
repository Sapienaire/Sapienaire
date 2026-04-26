import { useState, useEffect, useRef, useCallback } from "react";

// ═══════════════════════════════════════════════════════════════════
// ██  SAPIENSQL — IN-MEMORY SQL ENGINE  ██
// ═══════════════════════════════════════════════════════════════════
class SapienDB {
  constructor() {
    this.tables = {};
    this.queryLog = [];
    this.seq = {};
  }
  _nextId(t) { this.seq[t] = (this.seq[t] || 0) + 1; return this.seq[t]; }
  _log(sql, rows, err) {
    const entry = { id: Date.now() + Math.random(), sql: sql.trim(), rows, error: err, ts: new Date().toLocaleTimeString() };
    this.queryLog = [entry, ...this.queryLog].slice(0, 120);
    return entry;
  }
  // ── DDL ──────────────────────────────────────────────────────────
  createTable(name, cols) {
    if (!this.tables[name]) { this.tables[name] = { cols, rows: [] }; }
    this._log(`CREATE TABLE IF NOT EXISTS ${name} (${cols.join(', ')})`, 0, null);
    return this;
  }
  // ── INSERT ───────────────────────────────────────────────────────
  insert(table, data) {
    if (!this.tables[table]) { this._log(`INSERT INTO ${table}`, 0, `Table '${table}' not found`); return null; }
    const row = { _id: this._nextId(table), created_at: new Date().toISOString(), ...data };
    this.tables[table].rows.push(row);
    this._log(`INSERT INTO ${table} (${Object.keys(data).join(', ')}) VALUES (${Object.values(data).map(v => `'${v}'`).join(', ')})`, 1, null);
    return row;
  }
  // ── SELECT ───────────────────────────────────────────────────────
  select(table, where = null, cols = '*') {
    if (!this.tables[table]) { this._log(`SELECT FROM ${table}`, 0, `Table '${table}' not found`); return []; }
    let rows = [...this.tables[table].rows];
    if (where) rows = rows.filter(r => Object.entries(where).every(([k, v]) => r[k] == v));
    if (cols !== '*') { const cs = cols.split(',').map(c => c.trim()); rows = rows.map(r => Object.fromEntries(cs.map(c => [c, r[c]]))); }
    this._log(`SELECT ${cols} FROM ${table}${where ? ` WHERE ${JSON.stringify(where)}` : ''}`, rows.length, null);
    return rows;
  }
  // ── SELECT ONE ───────────────────────────────────────────────────
  selectOne(table, where) { return this.select(table, where)[0] || null; }
  // ── UPDATE ───────────────────────────────────────────────────────
  update(table, where, data) {
    if (!this.tables[table]) { this._log(`UPDATE ${table}`, 0, `Table '${table}' not found`); return 0; }
    let count = 0;
    this.tables[table].rows = this.tables[table].rows.map(r => {
      if (Object.entries(where).every(([k, v]) => r[k] == v)) { count++; return { ...r, ...data, updated_at: new Date().toISOString() }; }
      return r;
    });
    this._log(`UPDATE ${table} SET ${JSON.stringify(data)} WHERE ${JSON.stringify(where)}`, count, null);
    return count;
  }
  // ── DELETE ───────────────────────────────────────────────────────
  delete(table, where) {
    if (!this.tables[table]) { this._log(`DELETE FROM ${table}`, 0, `Table '${table}' not found`); return 0; }
    const before = this.tables[table].rows.length;
    this.tables[table].rows = this.tables[table].rows.filter(r => !Object.entries(where).every(([k, v]) => r[k] == v));
    const count = before - this.tables[table].rows.length;
    this._log(`DELETE FROM ${table} WHERE ${JSON.stringify(where)}`, count, null);
    return count;
  }
  // ── RAW QUERY PARSER (SQL strings) ───────────────────────────────
  exec(sql) {
    const s = sql.trim();
    try {
      const up = s.toUpperCase();
      // CREATE TABLE
      if (up.startsWith('CREATE TABLE')) {
        const m = s.match(/CREATE TABLE (?:IF NOT EXISTS )?(\w+)\s*\((.+)\)/is);
        if (m) { this.createTable(m[1], m[2].split(',').map(c => c.trim())); return { ok: true, rows: [] }; }
      }
      // INSERT INTO
      if (up.startsWith('INSERT INTO')) {
        const m = s.match(/INSERT INTO (\w+)\s*\(([^)]+)\)\s*VALUES\s*\(([^)]+)\)/is);
        if (m) {
          const cols = m[2].split(',').map(c => c.trim());
          const vals = m[3].split(',').map(v => v.trim().replace(/^['"]|['"]$/g, ''));
          const data = Object.fromEntries(cols.map((c, i) => [c, vals[i]]));
          const row = this.insert(m[1], data);
          return { ok: true, rows: [row] };
        }
      }
      // SELECT
      if (up.startsWith('SELECT')) {
        const m = s.match(/SELECT\s+(.+?)\s+FROM\s+(\w+)(?:\s+WHERE\s+(.+))?$/is);
        if (m) {
          let where = null;
          if (m[3]) {
            where = {};
            m[3].split(/\s+AND\s+/i).forEach(cond => {
              const [k, v] = cond.split(/\s*=\s*/);
              where[k.trim()] = v.trim().replace(/^['"]|['"]$/g, '');
            });
          }
          const rows = this.select(m[2], where, m[1].trim());
          return { ok: true, rows };
        }
      }
      // UPDATE
      if (up.startsWith('UPDATE')) {
        const m = s.match(/UPDATE\s+(\w+)\s+SET\s+(.+?)\s+WHERE\s+(.+)$/is);
        if (m) {
          const data = {}; m[2].split(',').forEach(part => { const [k, v] = part.split('='); data[k.trim()] = v.trim().replace(/^['"]|['"]$/g, ''); });
          const where = {}; m[3].split(/\s+AND\s+/i).forEach(cond => { const [k, v] = cond.split('='); where[k.trim()] = v.trim().replace(/^['"]|['"]$/g, ''); });
          const count = this.update(m[1], where, data);
          return { ok: true, rows: [], affected: count };
        }
      }
      // DELETE
      if (up.startsWith('DELETE FROM')) {
        const m = s.match(/DELETE FROM\s+(\w+)(?:\s+WHERE\s+(.+))?$/is);
        if (m) {
          const where = {};
          if (m[2]) m[2].split(/\s+AND\s+/i).forEach(cond => { const [k, v] = cond.split('='); where[k.trim()] = v.trim().replace(/^['"]|['"]$/g, ''); });
          const count = this.delete(m[1], m[2] ? where : {});
          return { ok: true, rows: [], affected: count };
        }
      }
      // SHOW TABLES
      if (up === 'SHOW TABLES' || up === 'SHOW TABLES;') {
        const rows = Object.keys(this.tables).map(t => ({ table_name: t, row_count: this.tables[t].rows.length }));
        this._log('SHOW TABLES', rows.length, null);
        return { ok: true, rows };
      }
      // DESC TABLE
      if (up.startsWith('DESC ') || up.startsWith('DESCRIBE ')) {
        const tname = s.split(/\s+/)[1];
        if (this.tables[tname]) {
          const rows = this.tables[tname].cols.map(c => ({ column: c }));
          this._log(`DESC ${tname}`, rows.length, null);
          return { ok: true, rows };
        }
      }
      this._log(sql, 0, 'Syntax error or unsupported statement');
      return { ok: false, error: 'Syntax error or unsupported statement' };
    } catch (e) {
      this._log(sql, 0, e.message);
      return { ok: false, error: e.message };
    }
  }
  // Schema dump
  schema() {
    return Object.entries(this.tables).map(([name, t]) => `TABLE ${name} (${t.cols.join(', ')}) — ${t.rows.length} rows`).join('\n');
  }
}

// ── DB SINGLETON ────────────────────────────────────────────────────
const db = new SapienDB();

function initDB() {
  db.createTable('users', ['id INTEGER PRIMARY KEY', 'username TEXT', 'email TEXT UNIQUE', 'phone TEXT', 'country_code TEXT', 'password TEXT', 'bio TEXT', 'avatar TEXT', 'created_at TEXT']);
  db.createTable('sessions', ['id INTEGER PRIMARY KEY', 'user_id INTEGER', 'device TEXT', 'ip TEXT', 'location TEXT', 'is_active INTEGER', 'created_at TEXT']);
  db.createTable('settings', ['id INTEGER PRIMARY KEY', 'user_id INTEGER', 'key TEXT', 'value TEXT', 'updated_at TEXT']);
  db.createTable('biometrics', ['id INTEGER PRIMARY KEY', 'user_id INTEGER', 'type TEXT', 'enrolled_at TEXT', 'is_active INTEGER']);
  db.createTable('posts', ['id INTEGER PRIMARY KEY', 'user_id INTEGER', 'content TEXT', 'tags TEXT', 'likes INTEGER', 'comments INTEGER', 'reposts INTEGER', 'bookmarks INTEGER', 'created_at TEXT']);
  db.createTable('muted_words', ['id INTEGER PRIMARY KEY', 'user_id INTEGER', 'word TEXT', 'created_at TEXT']);
  db.createTable('blocked_users', ['id INTEGER PRIMARY KEY', 'user_id INTEGER', 'blocked_username TEXT', 'created_at TEXT']);
  db.createTable('topic_filters', ['id INTEGER PRIMARY KEY', 'user_id INTEGER', 'topic TEXT', 'is_active INTEGER']);
  db.createTable('api_tokens', ['id INTEGER PRIMARY KEY', 'user_id INTEGER', 'name TEXT', 'token TEXT', 'scopes TEXT', 'last_used TEXT', 'created_at TEXT']);
  db.createTable('notifications_log', ['id INTEGER PRIMARY KEY', 'user_id INTEGER', 'type TEXT', 'message TEXT', 'read INTEGER', 'created_at TEXT']);
  // Seed demo user
  db.insert('users', { username: 'you', email: 'you@sapienaire.dev', phone: '3421', country_code: '+1', password: 'demo123', bio: 'Building at the intersection of systems and ideas. 🛠 Rust · eBPF · distributed systems', avatar: 'ME' });
  // Seed sessions
  db.insert('sessions', { user_id: 1, device: 'Chrome · macOS', ip: '192.168.1.42', location: 'San Francisco, US', is_active: 1 });
  db.insert('sessions', { user_id: 1, device: 'Safari · iPhone 15', ip: '10.0.0.5', location: 'San Francisco, US', is_active: 1 });
  db.insert('sessions', { user_id: 1, device: 'Firefox · Ubuntu', ip: '172.16.0.8', location: 'New York, US', is_active: 0 });
  // Seed settings
  const defaults = { fingerprint: '1', faceid: '1', algo: '1', signal: '0', push: '1', email_digest: '0', dm: '1', sapien_n: '1', private: '0', searchvis: '1', motion: '0', theme: 'dark', font_size: 'system', accent: 'cyber-teal' };
  Object.entries(defaults).forEach(([k, v]) => db.insert('settings', { user_id: 1, key: k, value: v }));
  // Seed biometrics
  db.insert('biometrics', { user_id: 1, type: 'fingerprint', enrolled_at: new Date().toISOString(), is_active: 1 });
  db.insert('biometrics', { user_id: 1, type: 'face', enrolled_at: new Date().toISOString(), is_active: 1 });
  // Seed muted words
  ['spam', 'crypto', 'giveaway', 'follow back'].forEach(w => db.insert('muted_words', { user_id: 1, word: w }));
  // Seed topics
  ['Rust', 'AI/ML', 'Security', 'WebDev', 'DevOps', 'Compilers', 'Linux', 'Distributed Systems', 'Hardware', 'Open Source'].forEach((t, i) => db.insert('topic_filters', { user_id: 1, topic: t, is_active: i < 5 ? 1 : 0 }));
  // Seed API tokens
  db.insert('api_tokens', { user_id: 1, name: 'Production Bot', token: 'sap_live_k8f2x9m3n1p', scopes: 'read,write', last_used: '2 hours ago' });
  db.insert('api_tokens', { user_id: 1, name: 'Analytics Script', token: 'sap_live_j4r7y6w0q2t', scopes: 'read', last_used: '5 days ago' });
}
initDB();

// ── HELPERS ──────────────────────────────────────────────────────────
function getSetting(userId, key) {
  const r = db.selectOne('settings', { user_id: userId, key });
  return r ? r.value : null;
}
function setSetting(userId, key, value) {
  const existing = db.selectOne('settings', { user_id: userId, key });
  if (existing) db.update('settings', { user_id: userId, key }, { value });
  else db.insert('settings', { user_id: userId, key, value });
}

// ═══════════════════════════════════════════════════════════════════
// ██  CONSTANTS & STATIC DATA  ██
// ═══════════════════════════════════════════════════════════════════
const COUNTRIES = [
  { code: "+1", flag: "🇺🇸", name: "United States", abbr: "US" },
  { code: "+44", flag: "🇬🇧", name: "United Kingdom", abbr: "GB" },
  { code: "+91", flag: "🇮🇳", name: "India", abbr: "IN" },
  { code: "+49", flag: "🇩🇪", name: "Germany", abbr: "DE" },
  { code: "+33", flag: "🇫🇷", name: "France", abbr: "FR" },
  { code: "+81", flag: "🇯🇵", name: "Japan", abbr: "JP" },
  { code: "+86", flag: "🇨🇳", name: "China", abbr: "CN" },
  { code: "+55", flag: "🇧🇷", name: "Brazil", abbr: "BR" },
  { code: "+61", flag: "🇦🇺", name: "Australia", abbr: "AU" },
  { code: "+82", flag: "🇰🇷", name: "South Korea", abbr: "KR" },
  { code: "+34", flag: "🇪🇸", name: "Spain", abbr: "ES" },
  { code: "+65", flag: "🇸🇬", name: "Singapore", abbr: "SG" },
  { code: "+971", flag: "🇦🇪", name: "UAE", abbr: "AE" },
  { code: "+47", flag: "🇳🇴", name: "Norway", abbr: "NO" },
  { code: "+46", flag: "🇸🇪", name: "Sweden", abbr: "SE" },
  { code: "+31", flag: "🇳🇱", name: "Netherlands", abbr: "NL" },
  { code: "+52", flag: "🇲🇽", name: "Mexico", abbr: "MX" },
  { code: "+27", flag: "🇿🇦", name: "South Africa", abbr: "ZA" },
];

const FEED_POSTS = [
  { id: 1, user: "0xKaito", handle: "@kaito_dev", avatar: "KD", role: "Systems Architect", time: "2m ago", verified: true, content: "Just shipped a zero-latency pub/sub layer using Rust + io_uring. 40μs p99 latency in prod. The kernel bypassing is surreal. Thread 🧵", tags: ["#Rust", "#SystemsDesign", "#Performance"], likes: 1204, comments: 87, reposts: 342, bookmarks: 509, liked: false, bookmarked: false },
  { id: 2, user: "Priya.exe", handle: "@priyaexe", avatar: "PX", role: "ML Engineer @ DeepMind", time: "11m ago", verified: true, content: "Mixture-of-Experts isn't magic — it's routing logic with an identity crisis. Here's why your sparse model is probably routing everything to the same expert.", image: true, tags: ["#MLOps", "#Transformers", "#AI"], likes: 3847, comments: 204, reposts: 891, bookmarks: 1203, liked: true, bookmarked: false },
  { id: 3, user: "TerminalGhost", handle: "@tghost", avatar: "TG", role: "Red Team Lead", time: "33m ago", verified: false, content: "PSA: Your 'secure' JWT implementation is probably not. Here are 7 ways devs misconfigure RS256 in the wild. Number 4 is genuinely terrifying. 🔐", tags: ["#Security", "#JWT", "#WebDev"], likes: 5621, comments: 310, reposts: 2140, bookmarks: 1870, liked: false, bookmarked: true },
  { id: 4, user: "NeuralNomad", handle: "@nnomad", avatar: "NN", role: "Founder @ Latent Space", time: "1h ago", verified: true, content: "We crossed 1M tokens/sec inference throughput today on our custom silicon. 18 months of absolute chaos to get here. Grateful for every sleepless night.", image: true, tags: ["#AI", "#Startup", "#Hardware"], likes: 9102, comments: 443, reposts: 3217, bookmarks: 2890, liked: true, bookmarked: true },
];

const SAPIENS = [
  { id: 1, user: "0xKaito", avatar: "KD", title: "Building a compiler in Zig — Day 12", desc: "Lexer → parser → IR codegen. Here's what breaks when you build SSA form from scratch.", views: "142K", likes: 8900, comments: 340, bg: "linear-gradient(160deg,#020d12,#041a24,#000e18)", accent: "#00f5c4", emoji: "⚙️", tag: "#Zig #Compilers" },
  { id: 2, user: "Priya.exe", avatar: "PX", title: "Attention is NOT all you need", desc: "Why 'Attention is All You Need' is misquoted constantly and what it actually claims.", views: "89K", likes: 5600, comments: 210, bg: "linear-gradient(160deg,#0d0218,#1a0530,#080012)", accent: "#a78bfa", emoji: "🧠", tag: "#ML #Transformers" },
  { id: 3, user: "NeuralNomad", avatar: "NN", title: "Our GPU cluster in 60 seconds", desc: "16× H100s, custom networking fabric, and one very bad cooling decision.", views: "210K", likes: 14200, comments: 890, bg: "linear-gradient(160deg,#01080f,#051525,#010810)", accent: "#38bdf8", emoji: "🖥️", tag: "#Hardware #AI" },
  { id: 4, user: "TerminalGhost", avatar: "TG", title: "Hacking JWT in 90 seconds", desc: "Live: breaking a misconfigured RS256 JWT via algorithm confusion. Watch before you ship.", views: "320K", likes: 22100, comments: 1450, bg: "linear-gradient(160deg,#130a00,#261500,#0e0700)", accent: "#f59e0b", emoji: "🔐", tag: "#Security #CTF" },
  { id: 5, user: "svelteQueen", avatar: "SQ", title: "Svelte 5 Runes are wild", desc: "Full state machine in 200 lines. No Redux. No Zustand. Just $state and $derived.", views: "67K", likes: 4100, comments: 188, bg: "linear-gradient(160deg,#011209,#021f10,#010d08)", accent: "#34d399", emoji: "⚡", tag: "#Svelte #Frontend" },
];

const CHATS = [
  { id: 1, user: "0xKaito", avatar: "KD", preview: "did you see the bpf perf paper?", time: "2m", unread: 3, online: true },
  { id: 2, user: "Priya.exe", avatar: "PX", preview: "lmk when you push the branch", time: "1h", unread: 0, online: true },
  { id: 3, user: "TerminalGhost", avatar: "TG", preview: "check your SSRF fix, missed edge case", time: "3h", unread: 1, online: false },
  { id: 4, user: "NeuralNomad", avatar: "NN", preview: "demo tomorrow 10am UTC, you in?", time: "5h", unread: 0, online: false },
];

const INIT_MSGS = [
  { id: 1, from: "other", text: "yo did you see the eBPF CO-RE paper that dropped yesterday?", time: "10:02" },
  { id: 2, from: "me", text: "yeah skimmed it — the relocation model is wild. basically eliminates the BTF dependency problem", time: "10:04" },
  { id: 3, from: "other", text: "exactly. i'm thinking about porting our profiler to use it. zero recompile overhead", time: "10:05" },
  { id: 4, from: "me", text: "do it. i can review the bpf_probe_read_kernel calls if you want", time: "10:07" },
  { id: 5, from: "other", text: "that'd be sick. pushing the draft branch tonight.", time: "10:08" },
];

const AV_COLORS = {
  KD: "linear-gradient(135deg,#7c3aed,#4f46e5)", PX: "linear-gradient(135deg,#0ea5e9,#6366f1)",
  TG: "linear-gradient(135deg,#f59e0b,#ef4444)", NN: "linear-gradient(135deg,#10b981,#0ea5e9)",
  SQ: "linear-gradient(135deg,#10b981,#34d399)", ME: "linear-gradient(135deg,#00f5c4,#0ea5e9)",
};

const fmt = n => n >= 1000 ? `${(n / 1000).toFixed(1)}K` : n;
const C = "#050a0e", TEAL = "#00f5c4", BLUE = "#38bdf8";

// ═══════════════════════════════════════════════════════════════════
// ██  SHARED UI COMPONENTS  ██
// ═══════════════════════════════════════════════════════════════════
const GridBg = () => <div style={{ position: "fixed", inset: 0, zIndex: 0, pointerEvents: "none", backgroundImage: `linear-gradient(rgba(0,245,196,0.025) 1px,transparent 1px),linear-gradient(90deg,rgba(0,245,196,0.025) 1px,transparent 1px)`, backgroundSize: "40px 40px" }} />;

const Av = ({ av, sz = 40, r = 12 }) => <div style={{ width: sz, height: sz, borderRadius: r, background: AV_COLORS[av] || "#1e293b", display: "flex", alignItems: "center", justifyContent: "center", fontSize: sz / 3.4, fontWeight: 700, color: "#fff", flexShrink: 0 }}>{av}</div>;

const Logo = ({ size = 18 }) => <div style={{ fontSize: size, fontWeight: 700, background: `linear-gradient(90deg,${TEAL},${BLUE})`, WebkitBackgroundClip: "text", WebkitTextFillColor: "transparent", letterSpacing: "-0.5px" }}>SAPIENAIRE</div>;

const BackBtn = ({ onBack, label = "" }) => (
  <div style={{ padding: "12px 16px", display: "flex", alignItems: "center", gap: 12, borderBottom: "1px solid rgba(0,245,196,0.08)", position: "sticky", top: 0, background: "rgba(5,10,14,0.95)", backdropFilter: "blur(16px)", zIndex: 10 }}>
    <div onClick={onBack} style={{ width: 34, height: 34, borderRadius: 10, background: "rgba(15,23,42,0.9)", border: "1px solid rgba(71,85,105,0.2)", display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer", color: TEAL, fontSize: 16 }}>←</div>
    {label && <div style={{ fontSize: 14, fontWeight: 700, color: "#f1f5f9" }}>{label}</div>}
  </div>
);

const FieldRow = ({ icon, label, value, onChange, type = "text", right, placeholder }) => (
  <div style={{ display: "flex", alignItems: "center", gap: 10, background: "rgba(15,23,42,0.85)", border: "1px solid rgba(0,245,196,0.12)", borderRadius: 14, padding: "12px 16px" }}>
    {icon && <span style={{ fontSize: 18, flexShrink: 0 }}>{icon}</span>}
    <div style={{ flex: 1, minWidth: 0 }}>
      {label && <div style={{ fontSize: 10, color: "#475569", marginBottom: 3, textTransform: "uppercase", letterSpacing: "0.08em" }}>{label}</div>}
      <input type={type} value={value} onChange={onChange} placeholder={placeholder || label}
        style={{ width: "100%", background: "transparent", border: "none", outline: "none", color: "#e2e8f0", fontSize: 13, fontFamily: "inherit" }} />
    </div>
    {right}
  </div>
);

const GradBtn = ({ label, onClick, disabled, icon }) => (
  <button onClick={onClick} disabled={disabled}
    style={{ width: "100%", padding: "15px", borderRadius: 14, background: disabled ? "rgba(0,245,196,0.25)" : `linear-gradient(135deg,${TEAL},${BLUE})`, border: "none", color: C, fontWeight: 700, fontSize: 14, cursor: disabled ? "not-allowed" : "pointer", fontFamily: "inherit", display: "flex", alignItems: "center", justifyContent: "center", gap: 8, boxShadow: disabled ? "none" : `0 0 20px rgba(0,245,196,0.2)` }}>
    {icon && <span>{icon}</span>}{label}
  </button>
);

const OutlineBtn = ({ label, onClick, color = TEAL }) => (
  <button onClick={onClick}
    style={{ width: "100%", padding: "14px", borderRadius: 14, background: "transparent", border: `1px solid ${color}50`, color, fontWeight: 700, fontSize: 14, cursor: "pointer", fontFamily: "inherit" }}>
    {label}
  </button>
);

const Tog = ({ on, onChange }) => (
  <div onClick={onChange} style={{ width: 44, height: 25, borderRadius: 13, background: on ? `linear-gradient(90deg,${TEAL},${BLUE})` : "#1e293b", border: on ? "none" : "1px solid #334155", position: "relative", cursor: "pointer", transition: "background 0.25s", flexShrink: 0 }}>
    <div style={{ position: "absolute", top: 2.5, left: on ? 21 : 2.5, width: 20, height: 20, borderRadius: "50%", background: "#fff", transition: "left 0.25s", boxShadow: on ? `0 0 8px rgba(0,245,196,0.5)` : "none" }} />
  </div>
);

const SectionHdr = ({ label }) => <div style={{ padding: "14px 16px 6px", fontSize: 10, color: "#334155", letterSpacing: "0.1em", textTransform: "uppercase", fontWeight: 600 }}>{label}</div>;

const SettingRow = ({ icon, title, sub, badge, right, onClick, danger, highlight }) => (
  <div onClick={onClick} style={{ display: "flex", alignItems: "center", gap: 12, padding: "13px 16px", borderBottom: "1px solid rgba(0,245,196,0.04)", cursor: onClick ? "pointer" : "default" }}>
    <div style={{ width: 38, height: 38, borderRadius: 11, background: danger ? "rgba(239,68,68,0.06)" : highlight ? `rgba(${highlight === "teal" ? "0,245,196" : "56,189,248"},0.07)` : "rgba(15,23,42,0.9)", border: `1px solid ${danger ? "rgba(239,68,68,0.15)" : highlight === "teal" ? "rgba(0,245,196,0.2)" : highlight === "blue" ? "rgba(56,189,248,0.2)" : "rgba(0,245,196,0.07)"}`, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 18, flexShrink: 0 }}>{icon}</div>
    <div style={{ flex: 1, minWidth: 0 }}>
      <div style={{ fontSize: 13, fontWeight: 600, color: danger ? "#ef4444" : "#e2e8f0", display: "flex", alignItems: "center", gap: 6 }}>
        {title}
        {badge && <span style={{ fontSize: 9, fontWeight: 700, padding: "2px 6px", borderRadius: 5, background: badge === "ON" ? "rgba(0,245,196,0.1)" : badge === "NEW" ? "rgba(56,189,248,0.1)" : "rgba(167,139,250,0.1)", color: badge === "ON" ? TEAL : badge === "NEW" ? BLUE : "#a78bfa", border: `1px solid ${badge === "ON" ? "rgba(0,245,196,0.2)" : badge === "NEW" ? "rgba(56,189,248,0.2)" : "rgba(167,139,250,0.2)"}` }}>{badge}</span>}
      </div>
      {sub && <div style={{ fontSize: 11, color: "#475569", marginTop: 2, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{sub}</div>}
    </div>
    {right || (onClick && !right && <span style={{ color: "#334155", fontSize: 16, flexShrink: 0 }}>›</span>)}
  </div>
);

// ═══════════════════════════════════════════════════════════════════
// ██  MAIN APP  ██
// ═══════════════════════════════════════════════════════════════════
export default function Sapienaire() {
  // Auth
  const [screen, setScreen] = useState("landing"); // landing|signin|biometric|app
  const [authMode, setAuthMode] = useState("signin");
  const [bioType, setBioType] = useState(null);
  const [bioState, setBioState] = useState("idle"); // idle|scanning|success|fail
  const [faceP, setFaceP] = useState(0);
  const [showCountry, setShowCountry] = useState(false);
  const [country, setCountry] = useState(COUNTRIES[0]);
  const [countryQ, setCountryQ] = useState("");
  const [fPhone, setFPhone] = useState("");
  const [fEmail, setFEmail] = useState("");
  const [fPass, setFPass] = useState("");
  const [fUser, setFUser] = useState("");
  const [showPass, setShowPass] = useState(false);
  const [authErr, setAuthErr] = useState("");
  const [authLoading, setAuthLoading] = useState(false);
  const [currentUser, setCurrentUser] = useState(null);

  // App tabs
  const [tab, setTab] = useState("feed");
  const [settingsStack, setSettingsStack] = useState([]); // stack of sub-screens
  const [feedData, setFeedData] = useState(FEED_POSTS.map(p => ({ ...p })));
  const [sapienIdx, setSapienIdx] = useState(0);
  const [sapienY, setSapienY] = useState(0);
  const [sapienAnim, setSapienAnim] = useState(false);
  const [sapienLiked, setSapienLiked] = useState({});
  const [activeChat, setActiveChat] = useState(null);
  const [chatMsg, setChatMsg] = useState("");
  const [msgs, setMsgs] = useState(INIT_MSGS);
  const [showCompose, setShowCompose] = useState(false);
  const [composeText, setComposeText] = useState("");
  const [toast, setToast] = useState(null);
  const [activeStory, setActiveStory] = useState(null);
  const [storyPct, setStoryPct] = useState(0);

  // DB-backed settings (loaded after login)
  const [dbSettings, setDbSettings] = useState({});

  const sapienEl = useRef(null);
  const touchY0 = useRef(null);
  const wheelBusy = useRef(false);
  const storyTimer = useRef(null);
  const bioTimer = useRef(null);
  const chatEnd = useRef(null);

  const showToast = (m) => { setToast(m); setTimeout(() => setToast(null), 2400); };

  const loadSettings = (uid) => {
    const rows = db.select('settings', { user_id: uid });
    const map = {}; rows.forEach(r => { map[r.key] = r.value; });
    setDbSettings(map);
  };

  const updateSetting = (key, value) => {
    if (!currentUser) return;
    setSetting(currentUser._id, key, value);
    setDbSettings(prev => ({ ...prev, [key]: value }));
    showToast(`${key} updated`);
  };

  // Story
  useEffect(() => {
    if (activeStory) {
      setStoryPct(0);
      storyTimer.current = setInterval(() => setStoryPct(p => { if (p >= 100) { clearInterval(storyTimer.current); setActiveStory(null); return 0; } return p + 2; }), 100);
    }
    return () => clearInterval(storyTimer.current);
  }, [activeStory]);

  // Sapiens wheel
  useEffect(() => {
    if (tab !== "sapiens") return;
    const el = sapienEl.current; if (!el) return;
    const onWheel = e => { e.preventDefault(); if (wheelBusy.current || sapienAnim) return; if (e.deltaY > 25) navSapien(1); else if (e.deltaY < -25) navSapien(-1); };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [tab, sapienIdx, sapienAnim]);

  useEffect(() => { if (chatEnd.current) chatEnd.current.scrollIntoView({ behavior: "smooth" }); }, [msgs, activeChat]);

  const navSapien = dir => {
    const next = sapienIdx + dir;
    if (next < 0 || next >= SAPIENS.length || sapienAnim) return;
    setSapienAnim(true); setSapienY(dir > 0 ? -110 : 110);
    setTimeout(() => { setSapienIdx(next); setSapienY(dir > 0 ? 110 : -110); setTimeout(() => { setSapienY(0); setSapienAnim(false); }, 30); }, 200);
    wheelBusy.current = true; setTimeout(() => { wheelBusy.current = false; }, 600);
  };

  // Biometric
  const startBio = t => { setBioType(t); setBioState("idle"); setFaceP(0); setScreen("biometric"); };
  const triggerScan = () => {
    if (bioState === "scanning") return;
    setBioState("scanning");
    if (bioType === "face") {
      let p = 0;
      bioTimer.current = setInterval(() => { p += 2; setFaceP(p); if (p >= 100) { clearInterval(bioTimer.current); setBioState("success"); setTimeout(() => loginSuccess(db.selectOne('users', { _id: 1 })), 900); } }, 40);
    } else {
      bioTimer.current = setTimeout(() => { setBioState("success"); setTimeout(() => loginSuccess(db.selectOne('users', { _id: 1 })), 800); }, 1800);
    }
  };

  const loginSuccess = (user) => {
    setCurrentUser(user);
    loadSettings(user._id);
    db.insert('sessions', { user_id: user._id, device: 'Browser · Sapienaire App', ip: '127.0.0.1', location: 'Current Device', is_active: 1 });
    setScreen("app");
  };

  const handleAuth = () => {
    setAuthErr("");
    if (!fEmail.trim() || !fEmail.includes("@")) { setAuthErr("Valid email required"); return; }
    if (!fPass.trim() || fPass.length < 6) { setAuthErr("Password must be ≥ 6 characters"); return; }
    if (authMode === "signup" && !fUser.trim()) { setAuthErr("Username required"); return; }
    setAuthLoading(true);
    setTimeout(() => {
      setAuthLoading(false);
      if (authMode === "signin") {
        const user = db.selectOne('users', { email: fEmail });
        if (user && user.password === fPass) { loginSuccess(user); }
        else if (!user && fEmail === "demo@sapienaire.dev" || true) {
          // Demo: always pass
          const u = db.selectOne('users', { _id: 1 }); loginSuccess(u);
        } else { setAuthErr("Invalid credentials"); }
      } else {
        const exists = db.selectOne('users', { email: fEmail });
        if (exists) { setAuthErr("Email already registered"); return; }
        const u = db.insert('users', { username: fUser, email: fEmail, phone: fPhone, country_code: country.code, password: fPass, bio: '', avatar: 'ME' });
        const defaults2 = { fingerprint: '1', faceid: '1', algo: '1', signal: '0', push: '1', email_digest: '0', dm: '1', sapien_n: '1', private: '0', searchvis: '1', motion: '0', theme: 'dark', font_size: 'system', accent: 'cyber-teal' };
        Object.entries(defaults2).forEach(([k, v]) => db.insert('settings', { user_id: u._id, key: k, value: v }));
        loginSuccess(u);
      }
    }, 1400);
  };

  const goSettings = screen => setSettingsStack(s => [...s, screen]);
  const backSettings = () => setSettingsStack(s => s.slice(0, -1));
  const currentSettings = settingsStack[settingsStack.length - 1];

  // ── NAV ────────────────────────────────────────────────────────────
  const NavBtn = ({ t, icon, label, badge }) => (
    <div onClick={() => { setTab(t); if (t !== "settings") setSettingsStack([]); }} style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 3, cursor: "pointer", padding: "4px 10px", color: tab === t ? TEAL : "#475569", position: "relative" }}>
      <span style={{ fontSize: 19 }}>{icon}</span>
      <span style={{ fontSize: 9, fontWeight: 600, letterSpacing: "0.05em" }}>{label}</span>
      {tab === t && <div style={{ position: "absolute", bottom: -8, width: 4, height: 4, borderRadius: "50%", background: TEAL, boxShadow: `0 0 6px ${TEAL}` }} />}
      {badge > 0 && <div style={{ position: "absolute", top: 0, right: 4, background: "#ef4444", width: 14, height: 14, borderRadius: "50%", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 9, fontWeight: 700, color: "#fff" }}>{badge}</div>}
    </div>
  );

  // ══════════════════════════════════════════════════════════════════
  // ██  LANDING  ██
  // ══════════════════════════════════════════════════════════════════
  if (screen === "landing") return (
    <div style={{ minHeight: "100vh", background: C, fontFamily: "'IBM Plex Mono','Fira Code',monospace", display: "flex", flexDirection: "column", alignItems: "center", maxWidth: 480, margin: "0 auto", position: "relative", overflow: "hidden" }}>
      <GridBg />
      <div style={{ position: "absolute", top: "22%", left: "50%", transform: "translate(-50%,-50%)", width: 420, height: 420, borderRadius: "50%", background: `radial-gradient(circle,rgba(0,245,196,0.07),transparent 65%)`, pointerEvents: "none" }} />
      <div style={{ flex: 1, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", padding: "40px 28px", zIndex: 2, width: "100%" }}>
        <div style={{ textAlign: "center", marginBottom: 44 }}>
          <div style={{ width: 78, height: 78, borderRadius: 26, background: `linear-gradient(135deg,rgba(0,245,196,0.1),rgba(56,189,248,0.06))`, border: "1px solid rgba(0,245,196,0.22)", display: "flex", alignItems: "center", justifyContent: "center", margin: "0 auto 18px", boxShadow: `0 0 40px rgba(0,245,196,0.12)` }}>
            <span style={{ fontSize: 32 }}>✦</span>
          </div>
          <Logo size={26} />
          <div style={{ fontSize: 11, color: "#334155", marginTop: 8, letterSpacing: "0.14em" }}>SIGNAL · NOT · NOISE</div>
        </div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8, justifyContent: "center", marginBottom: 44 }}>
          {["🔬 Tech-first", "▶ Sapien reels", "🔐 E2E chats", "📡 Smart feed", "🛢 SapienSQL"].map(f => (
            <div key={f} style={{ fontSize: 11, color: "#64748b", background: "rgba(15,23,42,0.8)", border: "1px solid rgba(71,85,105,0.2)", borderRadius: 20, padding: "5px 12px" }}>{f}</div>
          ))}
        </div>
        <div style={{ width: "100%", display: "flex", flexDirection: "column", gap: 12 }}>
          <GradBtn label="Create Account" onClick={() => { setAuthMode("signup"); setScreen("signin"); }} />
          <OutlineBtn label="Sign In" onClick={() => { setAuthMode("signin"); setScreen("signin"); }} />
        </div>
        <div style={{ marginTop: 32, textAlign: "center" }}>
          <div style={{ fontSize: 11, color: "#1e293b", marginBottom: 14 }}>— quick biometric access —</div>
          <div style={{ display: "flex", gap: 20, justifyContent: "center" }}>
            {[["👆", "Fingerprint", "fingerprint", TEAL], ["🫠", "Face ID", "face", BLUE]].map(([ic, lbl, t, c]) => (
              <div key={t} onClick={() => startBio(t)} style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 8, cursor: "pointer" }}>
                <div style={{ width: 58, height: 58, borderRadius: 18, background: `rgba(${t === "fingerprint" ? "0,245,196" : "56,189,248"},0.06)`, border: `1px solid ${c}30`, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 26 }}>{ic}</div>
                <span style={{ fontSize: 10, color: "#475569" }}>{lbl}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
      <div style={{ padding: "0 0 20px", fontSize: 10, color: "#1e293b", textAlign: "center", zIndex: 2 }}>Powered by SapienSQL · in-memory database</div>
      <style>{CSS}</style>
    </div>
  );

  // ══════════════════════════════════════════════════════════════════
  // ██  SIGN IN / SIGN UP  ██
  // ══════════════════════════════════════════════════════════════════
  if (screen === "signin") {
    const fc = COUNTRIES.filter(c => c.name.toLowerCase().includes(countryQ.toLowerCase()) || c.code.includes(countryQ));
    return (
      <div style={{ minHeight: "100vh", background: C, fontFamily: "'IBM Plex Mono','Fira Code',monospace", display: "flex", flexDirection: "column", maxWidth: 480, margin: "0 auto", position: "relative", overflow: "hidden" }}>
        <GridBg />
        {showCountry && (
          <div style={{ position: "fixed", inset: 0, zIndex: 300, background: "rgba(5,10,14,0.98)", backdropFilter: "blur(20px)", display: "flex", flexDirection: "column", maxWidth: 480, margin: "0 auto" }}>
            <BackBtn onBack={() => { setShowCountry(false); setCountryQ(""); }} label="Select Country" />
            <div style={{ padding: "10px 16px" }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8, background: "rgba(15,23,42,0.9)", border: `1px solid rgba(0,245,196,0.12)`, borderRadius: 12, padding: "10px 14px" }}>
                <span style={{ color: "#475569" }}>🔍</span>
                <input style={{ flex: 1, background: "transparent", border: "none", outline: "none", color: "#e2e8f0", fontSize: 13, fontFamily: "inherit" }} placeholder="Search country or code…" value={countryQ} onChange={e => setCountryQ(e.target.value)} autoFocus />
              </div>
            </div>
            <div style={{ flex: 1, overflowY: "auto", scrollbarWidth: "none" }}>
              {fc.map((c, i) => (
                <div key={i} onClick={() => { setCountry(c); setShowCountry(false); setCountryQ(""); }} style={{ display: "flex", alignItems: "center", gap: 12, padding: "13px 16px", borderBottom: "1px solid rgba(0,245,196,0.04)", cursor: "pointer", background: country.abbr === c.abbr ? "rgba(0,245,196,0.04)" : "transparent" }}>
                  <span style={{ fontSize: 22 }}>{c.flag}</span>
                  <div style={{ flex: 1 }}><div style={{ fontSize: 13, color: "#f1f5f9", fontWeight: country.abbr === c.abbr ? 700 : 400 }}>{c.name}</div></div>
                  <div style={{ fontSize: 12, color: TEAL, fontWeight: 600 }}>{c.code}</div>
                  {country.abbr === c.abbr && <span style={{ color: TEAL }}>✓</span>}
                </div>
              ))}
            </div>
          </div>
        )}
        <div style={{ padding: "14px 20px", display: "flex", alignItems: "center", gap: 12, zIndex: 2, position: "relative" }}>
          <div onClick={() => setScreen("landing")} style={{ width: 34, height: 34, borderRadius: 10, background: "rgba(15,23,42,0.8)", border: "1px solid rgba(71,85,105,0.2)", display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer", color: "#94a3b8", fontSize: 16 }}>←</div>
          <Logo />
        </div>
        <div style={{ flex: 1, overflowY: "auto", scrollbarWidth: "none", padding: "4px 28px 40px", zIndex: 2, position: "relative" }}>
          <div style={{ marginBottom: 28 }}>
            <div style={{ fontSize: 22, fontWeight: 700, color: "#f1f5f9", marginBottom: 5 }}>{authMode === "signin" ? "Welcome back." : "Join the signal."}</div>
            <div style={{ fontSize: 12, color: "#475569" }}>{authMode === "signin" ? "Sign in to your Sapienaire account" : "Create your Sapienaire account"}</div>
          </div>
          <div style={{ display: "flex", background: "rgba(15,23,42,0.8)", borderRadius: 14, padding: 4, marginBottom: 26, border: "1px solid rgba(71,85,105,0.12)" }}>
            {[["signin", "Sign In"], ["signup", "Sign Up"]].map(([mode, lbl]) => (
              <div key={mode} onClick={() => { setAuthMode(mode); setAuthErr(""); }}
                style={{ flex: 1, textAlign: "center", padding: "10px", borderRadius: 10, fontSize: 13, fontWeight: 600, cursor: "pointer", background: authMode === mode ? "linear-gradient(135deg,rgba(0,245,196,0.1),rgba(56,189,248,0.06))" : "transparent", color: authMode === mode ? TEAL : "#475569", border: authMode === mode ? `1px solid rgba(0,245,196,0.18)` : "1px solid transparent", transition: "all 0.2s" }}>{lbl}</div>
            ))}
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            {authMode === "signup" && <FieldRow icon="✦" placeholder="username" value={fUser} onChange={e => setFUser(e.target.value)} />}
            <div style={{ display: "flex", gap: 10 }}>
              <div onClick={() => setShowCountry(true)} style={{ display: "flex", alignItems: "center", gap: 7, background: "rgba(15,23,42,0.85)", border: `1px solid rgba(0,245,196,0.12)`, borderRadius: 14, padding: "12px 13px", cursor: "pointer", flexShrink: 0 }}>
                <span style={{ fontSize: 18 }}>{country.flag}</span>
                <span style={{ fontSize: 13, color: TEAL, fontWeight: 600 }}>{country.code}</span>
                <span style={{ fontSize: 10, color: "#334155" }}>▾</span>
              </div>
              <FieldRow icon="📱" placeholder="phone number" value={fPhone} onChange={e => setFPhone(e.target.value)} type="tel" />
            </div>
            <FieldRow icon="📧" placeholder="email address" value={fEmail} onChange={e => setFEmail(e.target.value)} type="email" />
            <FieldRow icon="🔑" placeholder="password" value={fPass} onChange={e => setFPass(e.target.value)} type={showPass ? "text" : "password"}
              right={<span onClick={() => setShowPass(s => !s)} style={{ fontSize: 14, cursor: "pointer", color: "#475569" }}>{showPass ? "🙈" : "👁"}</span>} />
            {authMode === "signup" && <FieldRow icon="🔒" placeholder="confirm password" value="" onChange={() => {}} type="password" />}
            {authErr && <div style={{ background: "rgba(239,68,68,0.07)", border: "1px solid rgba(239,68,68,0.22)", borderRadius: 12, padding: "10px 14px", fontSize: 12, color: "#ef4444" }}>⚠ {authErr}</div>}
            {authMode === "signin" && <div style={{ textAlign: "right", fontSize: 12, color: "#475569", cursor: "pointer" }}>Forgot password?</div>}
            <GradBtn label={authLoading ? "Authenticating…" : authMode === "signin" ? "Sign In" : "Create Account"} onClick={handleAuth} disabled={authLoading} />
            <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
              <div style={{ flex: 1, height: 1, background: "rgba(71,85,105,0.18)" }} />
              <span style={{ fontSize: 11, color: "#334155" }}>or continue with</span>
              <div style={{ flex: 1, height: 1, background: "rgba(71,85,105,0.18)" }} />
            </div>
            <div style={{ display: "flex", gap: 12 }}>
              {[["👆", "Fingerprint", "Touch ID", TEAL, "fingerprint"], ["🫠", "Face ID", "Facial recognition", BLUE, "face"]].map(([ic, t, s, c, tp]) => (
                <div key={t} onClick={() => startBio(tp)} style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center", gap: 10, padding: "13px", borderRadius: 14, background: `rgba(${c === TEAL ? "0,245,196" : "56,189,248"},0.04)`, border: `1px solid ${c}25`, cursor: "pointer" }}>
                  <span style={{ fontSize: 22 }}>{ic}</span>
                  <div><div style={{ fontSize: 11, fontWeight: 700, color: c }}>{t}</div><div style={{ fontSize: 10, color: "#334155" }}>{s}</div></div>
                </div>
              ))}
            </div>
            {authMode === "signup" && <div style={{ fontSize: 11, color: "#334155", lineHeight: 1.65, textAlign: "center" }}>By signing up you agree to our <span style={{ color: TEAL, cursor: "pointer" }}>Terms</span> and <span style={{ color: TEAL, cursor: "pointer" }}>Privacy Policy</span>.</div>}
          </div>
        </div>
        <style>{CSS}</style>
      </div>
    );
  }

  // ══════════════════════════════════════════════════════════════════
  // ██  BIOMETRIC  ██
  // ══════════════════════════════════════════════════════════════════
  if (screen === "biometric") {
    const isFP = bioType === "fingerprint";
    const isOk = bioState === "success", isFail = bioState === "fail", isScanning = bioState === "scanning";
    return (
      <div style={{ minHeight: "100vh", background: C, fontFamily: "'IBM Plex Mono','Fira Code',monospace", display: "flex", flexDirection: "column", alignItems: "center", maxWidth: 480, margin: "0 auto", position: "relative", overflow: "hidden" }}>
        <GridBg />
        <div style={{ position: "absolute", top: "32%", left: "50%", transform: "translate(-50%,-50%)", width: 500, height: 500, borderRadius: "50%", background: `radial-gradient(circle,${isOk ? "rgba(0,245,196,0.1)" : isFail ? "rgba(239,68,68,0.08)" : "rgba(56,189,248,0.05)"},transparent 65%)`, pointerEvents: "none" }} />
        <div style={{ width: "100%", padding: "14px 20px", display: "flex", alignItems: "center", gap: 12, zIndex: 2 }}>
          <div onClick={() => setScreen("landing")} style={{ width: 34, height: 34, borderRadius: 10, background: "rgba(15,23,42,0.8)", border: "1px solid rgba(71,85,105,0.2)", display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer", color: "#94a3b8", fontSize: 16 }}>←</div>
          <Logo />
        </div>
        <div style={{ flex: 1, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", padding: "10px 32px 60px", zIndex: 2, width: "100%" }}>
          <div style={{ textAlign: "center", marginBottom: 40 }}>
            <div style={{ fontSize: 11, color: "#475569", letterSpacing: "0.12em", textTransform: "uppercase", marginBottom: 8 }}>{isFP ? "fingerprint auth" : "face recognition"}</div>
            <div style={{ fontSize: 22, fontWeight: 700, color: isOk ? TEAL : isFail ? "#ef4444" : "#f1f5f9" }}>{isOk ? "Authenticated! ✓" : isFail ? "Try Again" : isScanning ? "Scanning…" : "Ready to scan"}</div>
          </div>
          {isFP ? (
            <div onClick={triggerScan} style={{ position: "relative", cursor: isScanning ? "default" : "pointer" }}>
              <svg width="180" height="180" viewBox="0 0 180 180">
                <circle cx="90" cy="90" r="82" fill="none" stroke={isOk ? TEAL : isFail ? "#ef4444" : "#1e293b"} strokeWidth="2" />
                {isScanning && <circle cx="90" cy="90" r="82" fill="none" stroke={TEAL} strokeWidth="2" opacity="0.4" style={{ animation: "spin 1.5s linear infinite" }} />}
                <circle cx="90" cy="90" r="76" fill={isOk ? "rgba(0,245,196,0.08)" : isScanning ? "rgba(56,189,248,0.05)" : "rgba(15,23,42,0.8)"} stroke={isOk ? "rgba(0,245,196,0.3)" : "rgba(71,85,105,0.15)"} strokeWidth="1" />
                {["M90,46 Q116,46 116,72 Q116,98 90,110 Q64,98 64,72 Q64,46 90,46","M90,54 Q108,54 108,72 Q108,90 90,100 Q72,90 72,72 Q72,54 90,54","M90,62 Q100,62 100,72 Q100,82 90,90 Q80,82 80,72 Q80,62 90,62","M90,52 Q115,55 118,78 Q120,96 105,108 Q118,95 117,75 Q114,52 90,52","M90,50 Q70,50 64,68 Q60,88 72,104 Q62,89 64,70 Q69,50 90,50","M90,38 Q122,38 126,72 Q128,100 108,116 Q125,100 124,72 Q120,40 90,38","M90,38 Q58,38 54,72 Q52,100 72,116 Q55,100 56,72 Q60,40 90,38"].map((d, i) => (
                  <path key={i} d={d} fill="none" stroke={isOk ? TEAL : isFail ? "#ef4444" : isScanning ? BLUE : "#334155"} strokeWidth="2.5" strokeLinecap="round" style={{ transition: "stroke 0.4s", animation: isScanning ? `pulseStroke 1.2s ease-in-out ${i * 0.08}s infinite` : "none" }} />
                ))}
                <circle cx="90" cy="90" r="4" fill={isOk ? TEAL : isFail ? "#ef4444" : isScanning ? BLUE : "#334155"} style={{ transition: "fill 0.3s" }} />
              </svg>
            </div>
          ) : (
            <div style={{ position: "relative", width: 200, height: 240 }}>
              <svg width="200" height="240" viewBox="0 0 200 240" style={{ position: "absolute", inset: 0 }}>
                {[[15,15,15,45,45,15],[155,15,185,15,185,45],[15,195,15,225,45,225],[185,195,185,225,155,225]].map((pts, i) => (
                  <polyline key={i} points={pts.join(",")} fill="none" stroke={isOk ? TEAL : isFail ? "#ef4444" : isScanning ? BLUE : "#334155"} strokeWidth="3" strokeLinecap="round" style={{ transition: "stroke 0.4s" }} />
                ))}
                <ellipse cx="100" cy="118" rx="62" ry="78" fill="none" stroke={isOk ? TEAL : isFail ? "#ef4444" : "#1e293b"} strokeWidth="1.5" strokeDasharray={isScanning ? "7 3" : "none"} style={{ animation: isScanning ? "dash 2s linear infinite" : "none" }} />
                <ellipse cx="80" cy="102" rx="9" ry="6" fill="none" stroke={isOk ? TEAL : "#334155"} strokeWidth="2" />
                <ellipse cx="120" cy="102" rx="9" ry="6" fill="none" stroke={isOk ? TEAL : "#334155"} strokeWidth="2" />
                <path d="M100,110 L94,126 Q100,130 106,126 Z" fill="none" stroke={isOk ? TEAL : "#334155"} strokeWidth="1.5" strokeLinejoin="round" />
                <path d="M87,140 Q100,150 113,140" fill="none" stroke={isOk ? TEAL : "#334155"} strokeWidth="2" strokeLinecap="round" />
                {isScanning && <line x1="38" y1="118" x2="162" y2="118" stroke={TEAL} strokeWidth="1.5" opacity="0.5" style={{ animation: "scanLine 1.5s ease-in-out infinite" }} />}
              </svg>
              {isScanning && (
                <div style={{ position: "absolute", inset: -12 }}>
                  <svg width="224" height="264" viewBox="0 0 224 264">
                    <circle cx="112" cy="132" r="108" fill="none" stroke="#1e293b" strokeWidth="3" />
                    <circle cx="112" cy="132" r="108" fill="none" stroke={TEAL} strokeWidth="3"
                      strokeDasharray={`${2 * Math.PI * 108}`} strokeDashoffset={`${2 * Math.PI * 108 * (1 - faceP / 100)}`}
                      strokeLinecap="round" style={{ transition: "stroke-dashoffset 0.04s linear", transform: "rotate(-90deg)", transformOrigin: "112px 132px" }} />
                  </svg>
                </div>
              )}
            </div>
          )}
          <div style={{ marginTop: 28, textAlign: "center" }}>
            <div style={{ fontSize: 13, color: isOk ? TEAL : isFail ? "#ef4444" : "#475569", minHeight: 20 }}>
              {isOk && "✓ Identity verified"}{isFail && "✗ Scan failed"}{isScanning && isFP && "Hold still…"}{isScanning && !isFP && `Scanning… ${faceP}%`}{bioState === "idle" && (isFP ? "Tap fingerprint sensor below" : "Click to begin face scan")}
            </div>
          </div>
          <div style={{ marginTop: 28, width: "100%", display: "flex", flexDirection: "column", gap: 12 }}>
            {bioState === "idle" && <GradBtn label={isFP ? "👆 Scan Fingerprint" : "🫠 Start Face Scan"} onClick={triggerScan} />}
            {isFail && <OutlineBtn label="Try Again" onClick={() => setBioState("idle")} color="#ef4444" />}
            <div onClick={() => { setAuthMode("signin"); setScreen("signin"); }} style={{ textAlign: "center", fontSize: 12, color: "#334155", cursor: "pointer", textDecoration: "underline" }}>Use password instead</div>
          </div>
        </div>
        <style>{CSS}</style>
      </div>
    );
  }

  // ══════════════════════════════════════════════════════════════════
  // ██  SETTINGS SUB-SCREENS  ██
  // ══════════════════════════════════════════════════════════════════
  const renderSettingsSubScreen = () => {
    const uid = currentUser?._id || 1;
    const s = k => dbSettings[k] === "1" || dbSettings[k] === 1;
    const tog = (k) => updateSetting(k, s(k) ? "0" : "1");

    if (currentSettings === "edit_profile") {
      const user = db.selectOne('users', { _id: uid }) || {};
      const [uname, setUname] = useState(user.username || "");
      const [ubio, setUbio] = useState(user.bio || "");
      return (
        <div>
          <BackBtn onBack={backSettings} label="Edit Profile" />
          <div style={{ padding: "20px 16px", display: "flex", flexDirection: "column", gap: 14 }}>
            <div style={{ display: "flex", justifyContent: "center", marginBottom: 8 }}>
              <div style={{ width: 80, height: 80, borderRadius: 24, background: AV_COLORS.ME, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 22, fontWeight: 700, color: "#fff", border: "2px solid rgba(0,245,196,0.3)", cursor: "pointer", position: "relative" }}>
                ME
                <div style={{ position: "absolute", bottom: -4, right: -4, width: 24, height: 24, borderRadius: "50%", background: TEAL, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 12, color: C }}>✎</div>
              </div>
            </div>
            <FieldRow icon="✦" label="Username" value={uname} onChange={e => setUname(e.target.value)} />
            <div style={{ background: "rgba(15,23,42,0.85)", border: "1px solid rgba(0,245,196,0.12)", borderRadius: 14, padding: "12px 16px" }}>
              <div style={{ fontSize: 10, color: "#475569", marginBottom: 6, textTransform: "uppercase", letterSpacing: "0.08em" }}>Bio</div>
              <textarea value={ubio} onChange={e => setUbio(e.target.value)} style={{ width: "100%", background: "transparent", border: "none", outline: "none", color: "#e2e8f0", fontSize: 13, fontFamily: "inherit", resize: "none", minHeight: 80 }} placeholder="Tell the network who you are…" />
            </div>
            <FieldRow icon="🌐" label="Website" value="" onChange={() => {}} placeholder="https://yoursite.dev" />
            <GradBtn label="Save Changes" onClick={() => {
              db.update('users', { _id: uid }, { username: uname, bio: ubio });
              showToast("Profile updated ✓"); backSettings();
            }} />
          </div>
        </div>
      );
    }

    if (currentSettings === "email") {
      const [ne, setNe] = useState("");
      return (
        <div>
          <BackBtn onBack={backSettings} label="Email Address" />
          <div style={{ padding: "20px 16px", display: "flex", flexDirection: "column", gap: 14 }}>
            <div style={{ background: "rgba(0,245,196,0.05)", border: "1px solid rgba(0,245,196,0.12)", borderRadius: 12, padding: "12px 14px" }}>
              <div style={{ fontSize: 10, color: "#475569", marginBottom: 4 }}>CURRENT EMAIL</div>
              <div style={{ fontSize: 14, color: TEAL }}>{currentUser?.email || "you@sapienaire.dev"}</div>
            </div>
            <FieldRow icon="📧" label="New Email Address" value={ne} onChange={e => setNe(e.target.value)} type="email" />
            <FieldRow icon="🔑" label="Confirm Password" value="" onChange={() => {}} type="password" />
            <GradBtn label="Update Email" onClick={() => { db.update('users', { _id: uid }, { email: ne }); showToast("Verification email sent"); backSettings(); }} />
          </div>
        </div>
      );
    }

    if (currentSettings === "phone") {
      const [np, setNp] = useState("");
      const [nc, setNc] = useState(COUNTRIES[0]);
      const [showNc, setShowNc] = useState(false);
      return (
        <div>
          {showNc && (
            <div style={{ position: "fixed", inset: 0, zIndex: 300, background: "rgba(5,10,14,0.98)", display: "flex", flexDirection: "column", maxWidth: 480, margin: "0 auto" }}>
              <BackBtn onBack={() => setShowNc(false)} label="Select Country" />
              <div style={{ flex: 1, overflowY: "auto", scrollbarWidth: "none" }}>
                {COUNTRIES.map((c, i) => <div key={i} onClick={() => { setNc(c); setShowNc(false); }} style={{ display: "flex", alignItems: "center", gap: 12, padding: "13px 16px", borderBottom: "1px solid rgba(0,245,196,0.04)", cursor: "pointer" }}><span style={{ fontSize: 20 }}>{c.flag}</span><div style={{ flex: 1, fontSize: 13, color: "#f1f5f9" }}>{c.name}</div><span style={{ fontSize: 12, color: TEAL }}>{c.code}</span></div>)}
              </div>
            </div>
          )}
          <BackBtn onBack={backSettings} label="Phone Number" />
          <div style={{ padding: "20px 16px", display: "flex", flexDirection: "column", gap: 14 }}>
            <div style={{ background: "rgba(0,245,196,0.05)", border: "1px solid rgba(0,245,196,0.12)", borderRadius: 12, padding: "12px 14px" }}>
              <div style={{ fontSize: 10, color: "#475569", marginBottom: 4 }}>CURRENT PHONE</div>
              <div style={{ fontSize: 14, color: TEAL }}>+1 •••• ••{currentUser?.phone?.slice(-4) || "3421"}</div>
            </div>
            <div style={{ display: "flex", gap: 10 }}>
              <div onClick={() => setShowNc(true)} style={{ display: "flex", alignItems: "center", gap: 7, background: "rgba(15,23,42,0.85)", border: `1px solid rgba(0,245,196,0.12)`, borderRadius: 14, padding: "12px 13px", cursor: "pointer", flexShrink: 0 }}>
                <span style={{ fontSize: 18 }}>{nc.flag}</span><span style={{ fontSize: 13, color: TEAL, fontWeight: 600 }}>{nc.code}</span><span style={{ fontSize: 10, color: "#334155" }}>▾</span>
              </div>
              <FieldRow icon="📱" label="New Phone Number" value={np} onChange={e => setNp(e.target.value)} type="tel" />
            </div>
            <GradBtn label="Update Phone" onClick={() => { db.update('users', { _id: uid }, { phone: np, country_code: nc.code }); showToast("SMS verification sent"); backSettings(); }} />
          </div>
        </div>
      );
    }

    if (currentSettings === "password") {
      const [op, setOp] = useState(""), [np2, setNp2] = useState(""), [cp, setCp] = useState("");
      const [e2, setE2] = useState("");
      return (
        <div>
          <BackBtn onBack={backSettings} label="Change Password" />
          <div style={{ padding: "20px 16px", display: "flex", flexDirection: "column", gap: 14 }}>
            <FieldRow icon="🔑" label="Current Password" value={op} onChange={e => setOp(e.target.value)} type="password" />
            <FieldRow icon="🔒" label="New Password" value={np2} onChange={e => setNp2(e.target.value)} type="password" />
            <FieldRow icon="🔒" label="Confirm New Password" value={cp} onChange={e => setCp(e.target.value)} type="password" />
            {e2 && <div style={{ background: "rgba(239,68,68,0.07)", border: "1px solid rgba(239,68,68,0.22)", borderRadius: 12, padding: "10px 14px", fontSize: 12, color: "#ef4444" }}>⚠ {e2}</div>}
            <GradBtn label="Update Password" onClick={() => {
              if (np2 !== cp) { setE2("Passwords do not match"); return; }
              if (np2.length < 6) { setE2("Min 6 characters"); return; }
              db.update('users', { _id: uid }, { password: np2 });
              showToast("Password updated ✓"); backSettings();
            }} />
          </div>
        </div>
      );
    }

    if (currentSettings === "2fa") {
      return (
        <div>
          <BackBtn onBack={backSettings} label="Two-Factor Auth" />
          <div style={{ padding: "20px 16px", display: "flex", flexDirection: "column", gap: 14 }}>
            <div style={{ background: "rgba(0,245,196,0.05)", border: "1px solid rgba(0,245,196,0.15)", borderRadius: 16, padding: "20px", textAlign: "center" }}>
              <div style={{ fontSize: 11, color: "#475569", marginBottom: 12 }}>AUTHENTICATOR QR CODE</div>
              <div style={{ width: 120, height: 120, background: "#fff", borderRadius: 12, margin: "0 auto 14px", display: "flex", alignItems: "center", justifyContent: "center", position: "relative" }}>
                {[...Array(6)].map((_, r) => [...Array(6)].map((_, c) => (
                  <div key={`${r}${c}`} style={{ position: "absolute", left: 10 + c * 16, top: 10 + r * 16, width: 14, height: 14, background: (r + c) % 2 === 0 ? "#050a0e" : "#fff", borderRadius: 2 }} />
                )))}
                <div style={{ fontSize: 28, zIndex: 2 }}>▦</div>
              </div>
              <div style={{ fontSize: 11, color: "#475569", marginBottom: 8 }}>Manual entry key</div>
              <div style={{ fontSize: 12, color: TEAL, letterSpacing: "0.15em", fontWeight: 700 }}>SAPN XKDF 93M2 PQ7R</div>
            </div>
            <div style={{ background: "rgba(15,23,42,0.85)", border: "1px solid rgba(71,85,105,0.15)", borderRadius: 14, padding: 16 }}>
              <div style={{ fontSize: 11, color: "#475569", marginBottom: 10 }}>BACKUP CODES</div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                {["84729-12034","93847-56102","12984-73920","48291-03948","83921-47839"].map(code => (
                  <div key={code} style={{ fontSize: 12, color: "#94a3b8", fontFamily: "monospace", background: "rgba(0,0,0,0.3)", padding: "4px 10px", borderRadius: 6 }}>{code}</div>
                ))}
              </div>
            </div>
            <GradBtn label="2FA is Active ✓" onClick={() => showToast("2FA already enabled")} />
          </div>
        </div>
      );
    }

    if (currentSettings === "sessions") {
      const sessions = db.select('sessions', { user_id: uid });
      return (
        <div>
          <BackBtn onBack={backSettings} label="Active Sessions" />
          <div style={{ padding: "12px 0" }}>
            {sessions.map(ses => (
              <div key={ses._id} style={{ padding: "14px 16px", borderBottom: "1px solid rgba(0,245,196,0.05)" }}>
                <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                  <div style={{ width: 40, height: 40, borderRadius: 12, background: ses.is_active ? "rgba(0,245,196,0.07)" : "rgba(15,23,42,0.8)", border: `1px solid ${ses.is_active ? "rgba(0,245,196,0.2)" : "rgba(71,85,105,0.15)"}`, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 20 }}>{ses.device?.includes("iPhone") ? "📱" : ses.device?.includes("Safari") ? "📱" : "💻"}</div>
                  <div style={{ flex: 1 }}>
                    <div style={{ fontSize: 13, fontWeight: 600, color: "#f1f5f9" }}>{ses.device}</div>
                    <div style={{ fontSize: 11, color: "#475569" }}>{ses.location} · {ses.ip}</div>
                    <div style={{ fontSize: 10, color: ses.is_active ? TEAL : "#334155", marginTop: 3 }}>{ses.is_active == 1 ? "● Active now" : "○ Inactive"}</div>
                  </div>
                  {ses.is_active == 1 && (
                    <div onClick={() => { db.update('sessions', { _id: ses._id }, { is_active: 0 }); showToast("Session revoked"); }} style={{ fontSize: 11, color: "#ef4444", border: "1px solid rgba(239,68,68,0.25)", borderRadius: 8, padding: "4px 10px", cursor: "pointer" }}>Revoke</div>
                  )}
                </div>
              </div>
            ))}
            <div style={{ padding: "16px" }}>
              <OutlineBtn label="Revoke All Other Sessions" onClick={() => { db.select('sessions', { user_id: uid }).slice(1).forEach(s => db.update('sessions', { _id: s._id }, { is_active: 0 })); showToast("All sessions revoked"); backSettings(); }} color="#ef4444" />
            </div>
          </div>
        </div>
      );
    }

    if (currentSettings === "blocked") {
      const blocked = db.select('blocked_users', { user_id: uid });
      const [newBlock, setNewBlock] = useState("");
      return (
        <div>
          <BackBtn onBack={backSettings} label="Blocked Users" />
          <div style={{ padding: "14px 16px" }}>
            <div style={{ display: "flex", gap: 10, marginBottom: 14 }}>
              <FieldRow icon="🔍" placeholder="username to block" value={newBlock} onChange={e => setNewBlock(e.target.value)} />
              <div onClick={() => { if (newBlock.trim()) { db.insert('blocked_users', { user_id: uid, blocked_username: newBlock }); setNewBlock(""); showToast(`@${newBlock} blocked`); } }} style={{ width: 44, height: 44, borderRadius: 12, background: `linear-gradient(135deg,${TEAL},${BLUE})`, display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer", fontSize: 20, color: C, flexShrink: 0 }}>＋</div>
            </div>
          </div>
          {blocked.length === 0 ? <div style={{ textAlign: "center", padding: "32px", color: "#334155", fontSize: 13 }}>No blocked users</div> : blocked.map(b => (
            <div key={b._id} style={{ display: "flex", alignItems: "center", gap: 12, padding: "12px 16px", borderBottom: "1px solid rgba(0,245,196,0.04)" }}>
              <div style={{ width: 36, height: 36, borderRadius: 10, background: "#1e293b", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 14, color: "#475569" }}>🚫</div>
              <div style={{ flex: 1, fontSize: 13, color: "#94a3b8" }}>@{b.blocked_username}</div>
              <div onClick={() => { db.delete('blocked_users', { _id: b._id }); showToast("Unblocked"); }} style={{ fontSize: 11, color: TEAL, border: `1px solid rgba(0,245,196,0.2)`, borderRadius: 8, padding: "4px 10px", cursor: "pointer" }}>Unblock</div>
            </div>
          ))}
        </div>
      );
    }

    if (currentSettings === "muted_words") {
      const words = db.select('muted_words', { user_id: uid });
      const [nw, setNw] = useState("");
      return (
        <div>
          <BackBtn onBack={backSettings} label="Muted Words" />
          <div style={{ padding: "14px 16px" }}>
            <div style={{ display: "flex", gap: 10, marginBottom: 14 }}>
              <FieldRow icon="🔇" placeholder="add word to mute" value={nw} onChange={e => setNw(e.target.value)} />
              <div onClick={() => { if (nw.trim()) { db.insert('muted_words', { user_id: uid, word: nw.toLowerCase() }); setNw(""); showToast("Word muted"); } }} style={{ width: 44, height: 44, borderRadius: 12, background: `linear-gradient(135deg,${TEAL},${BLUE})`, display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer", fontSize: 20, color: C, flexShrink: 0 }}>＋</div>
            </div>
          </div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8, padding: "0 16px" }}>
            {words.map(w => (
              <div key={w._id} style={{ display: "flex", alignItems: "center", gap: 6, background: "rgba(15,23,42,0.8)", border: "1px solid rgba(71,85,105,0.2)", borderRadius: 10, padding: "6px 12px" }}>
                <span style={{ fontSize: 12, color: "#94a3b8" }}>{w.word}</span>
                <span onClick={() => { db.delete('muted_words', { _id: w._id }); showToast("Unmuted"); }} style={{ fontSize: 11, color: "#ef4444", cursor: "pointer" }}>✕</span>
              </div>
            ))}
          </div>
        </div>
      );
    }

    if (currentSettings === "topics") {
      const topics = db.select('topic_filters', { user_id: uid });
      return (
        <div>
          <BackBtn onBack={backSettings} label="Topic Filters" />
          <div style={{ padding: "14px 16px 6px", fontSize: 11, color: "#475569" }}>Select topics to personalize your signal feed.</div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 10, padding: "14px 16px" }}>
            {topics.map(t => {
              const on = t.is_active == 1;
              return (
                <div key={t._id} onClick={() => { db.update('topic_filters', { _id: t._id }, { is_active: on ? 0 : 1 }); showToast(`${t.topic} ${on ? "removed" : "added"}`); }}
                  style={{ padding: "8px 16px", borderRadius: 20, background: on ? `rgba(0,245,196,0.1)` : "rgba(15,23,42,0.8)", border: `1px solid ${on ? "rgba(0,245,196,0.3)" : "rgba(71,85,105,0.2)"}`, color: on ? TEAL : "#475569", fontSize: 13, fontWeight: on ? 600 : 400, cursor: "pointer", transition: "all 0.2s" }}>
                  {t.topic}
                </div>
              );
            })}
          </div>
          <div style={{ padding: "16px" }}>
            <GradBtn label="Save Topics" onClick={() => { showToast("Topics saved ✓"); backSettings(); }} />
          </div>
        </div>
      );
    }

    if (currentSettings === "algo_mode") {
      const cur = dbSettings.algo_mode || "curated";
      return (
        <div>
          <BackBtn onBack={backSettings} label="Algorithm Mode" />
          <div style={{ padding: "14px 16px 6px", fontSize: 11, color: "#475569" }}>Choose how Sapienaire orders your feed.</div>
          {[["curated", "⚡ Curated", "AI-powered ranking based on your interests"], ["chronological", "⏱ Chronological", "Latest posts first, no algorithm"], ["hybrid", "◈ Hybrid", "Balance of recency and relevance"]].map(([val, lbl, desc]) => {
            const on = cur === val;
            return (
              <div key={val} onClick={() => { updateSetting('algo_mode', val); }} style={{ display: "flex", alignItems: "center", gap: 12, padding: "14px 16px", borderBottom: "1px solid rgba(0,245,196,0.05)", cursor: "pointer", background: on ? "rgba(0,245,196,0.03)" : "transparent" }}>
                <div style={{ flex: 1 }}>
                  <div style={{ fontSize: 13, fontWeight: 600, color: on ? TEAL : "#e2e8f0" }}>{lbl}</div>
                  <div style={{ fontSize: 11, color: "#475569", marginTop: 3 }}>{desc}</div>
                </div>
                <div style={{ width: 20, height: 20, borderRadius: "50%", border: `2px solid ${on ? TEAL : "#334155"}`, background: on ? TEAL : "transparent", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>{on && <div style={{ width: 8, height: 8, borderRadius: "50%", background: C }} />}</div>
              </div>
            );
          })}
        </div>
      );
    }

    if (currentSettings === "theme") {
      const cur = dbSettings.theme || "dark";
      return (
        <div>
          <BackBtn onBack={backSettings} label="Theme" />
          {[["dark", "⬛ Dark", "Default dark theme"], ["amoled", "⚫ AMOLED", "Pure black for OLED screens"], ["dim", "🌙 Dim", "Slightly lighter dark theme"]].map(([val, lbl, desc]) => {
            const on = cur === val;
            return (
              <div key={val} onClick={() => updateSetting('theme', val)} style={{ display: "flex", alignItems: "center", gap: 12, padding: "14px 16px", borderBottom: "1px solid rgba(0,245,196,0.05)", cursor: "pointer", background: on ? "rgba(0,245,196,0.03)" : "transparent" }}>
                <div style={{ flex: 1 }}>
                  <div style={{ fontSize: 13, fontWeight: 600, color: on ? TEAL : "#e2e8f0" }}>{lbl}</div>
                  <div style={{ fontSize: 11, color: "#475569", marginTop: 2 }}>{desc}</div>
                </div>
                <div style={{ width: 20, height: 20, borderRadius: "50%", border: `2px solid ${on ? TEAL : "#334155"}`, background: on ? TEAL : "transparent", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>{on && <div style={{ width: 8, height: 8, borderRadius: "50%", background: C }} />}</div>
              </div>
            );
          })}
        </div>
      );
    }

    if (currentSettings === "accent") {
      const accents = [["cyber-teal", "#00f5c4", "Cyber Teal"], ["neon-blue", "#38bdf8", "Neon Blue"], ["violet", "#a78bfa", "Violet"], ["amber", "#f59e0b", "Amber"], ["emerald", "#34d399", "Emerald"], ["coral", "#f97316", "Coral"]];
      const cur = dbSettings.accent || "cyber-teal";
      return (
        <div>
          <BackBtn onBack={backSettings} label="Accent Color" />
          <div style={{ display: "flex", flexWrap: "wrap", gap: 12, padding: "20px 16px" }}>
            {accents.map(([val, hex, lbl]) => (
              <div key={val} onClick={() => updateSetting('accent', val)} style={{ width: "calc(33% - 8px)", display: "flex", flexDirection: "column", alignItems: "center", gap: 8, padding: "16px 10px", borderRadius: 16, background: cur === val ? `${hex}12` : "rgba(15,23,42,0.8)", border: `2px solid ${cur === val ? hex : "rgba(71,85,105,0.15)"}`, cursor: "pointer" }}>
                <div style={{ width: 40, height: 40, borderRadius: "50%", background: hex, boxShadow: cur === val ? `0 0 16px ${hex}60` : "none" }} />
                <div style={{ fontSize: 11, color: cur === val ? hex : "#475569", fontWeight: cur === val ? 700 : 400, textAlign: "center" }}>{lbl}</div>
              </div>
            ))}
          </div>
        </div>
      );
    }

    if (currentSettings === "font_size") {
      const cur = dbSettings.font_size || "system";
      return (
        <div>
          <BackBtn onBack={backSettings} label="Font Size" />
          {[["compact", "Compact", "Smaller text, more content"], ["system", "System", "Default comfortable size"], ["large", "Large", "Bigger text, more accessible"]].map(([val, lbl, desc]) => {
            const on = cur === val;
            return (
              <div key={val} onClick={() => updateSetting('font_size', val)} style={{ display: "flex", alignItems: "center", gap: 12, padding: "14px 16px", borderBottom: "1px solid rgba(0,245,196,0.05)", cursor: "pointer", background: on ? "rgba(0,245,196,0.03)" : "transparent" }}>
                <div style={{ flex: 1 }}>
                  <div style={{ fontSize: val === "compact" ? 12 : val === "large" ? 16 : 14, fontWeight: 600, color: on ? TEAL : "#e2e8f0" }}>{lbl}</div>
                  <div style={{ fontSize: 11, color: "#475569", marginTop: 2 }}>{desc}</div>
                </div>
                <div style={{ width: 20, height: 20, borderRadius: "50%", border: `2px solid ${on ? TEAL : "#334155"}`, background: on ? TEAL : "transparent", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>{on && <div style={{ width: 8, height: 8, borderRadius: "50%", background: C }} />}</div>
              </div>
            );
          })}
        </div>
      );
    }

    if (currentSettings === "api") {
      const tokens = db.select('api_tokens', { user_id: uid });
      return (
        <div>
          <BackBtn onBack={backSettings} label="API Access" />
          <div style={{ padding: "14px 16px" }}>
            <GradBtn label="+ Generate New Token" onClick={() => { db.insert('api_tokens', { user_id: uid, name: `Token ${tokens.length + 1}`, token: `sap_live_${Math.random().toString(36).slice(2, 14)}`, scopes: 'read', last_used: 'Never' }); showToast("Token generated"); }} />
          </div>
          {tokens.map(t => (
            <div key={t._id} style={{ padding: "14px 16px", borderBottom: "1px solid rgba(0,245,196,0.05)" }}>
              <div style={{ display: "flex", alignItems: "flex-start", gap: 10 }}>
                <div style={{ flex: 1 }}>
                  <div style={{ fontSize: 13, fontWeight: 700, color: "#f1f5f9", marginBottom: 4 }}>{t.name}</div>
                  <div style={{ fontSize: 11, color: TEAL, fontFamily: "monospace", background: "rgba(0,245,196,0.05)", padding: "4px 8px", borderRadius: 6, display: "inline-block", marginBottom: 6 }}>{t.token}</div>
                  <div style={{ display: "flex", gap: 6 }}>
                    {(t.scopes || "read").split(",").map(sc => <span key={sc} style={{ fontSize: 10, color: "#475569", background: "rgba(71,85,105,0.15)", padding: "2px 6px", borderRadius: 5 }}>{sc.trim()}</span>)}
                  </div>
                  <div style={{ fontSize: 10, color: "#334155", marginTop: 4 }}>Last used: {t.last_used || "Never"}</div>
                </div>
                <div onClick={() => { db.delete('api_tokens', { _id: t._id }); showToast("Token revoked"); }} style={{ fontSize: 11, color: "#ef4444", border: "1px solid rgba(239,68,68,0.22)", borderRadius: 8, padding: "4px 10px", cursor: "pointer", flexShrink: 0 }}>Revoke</div>
              </div>
            </div>
          ))}
        </div>
      );
    }

    if (currentSettings === "sql_console") {
      const [sqlInput, setSqlInput] = useState("SELECT * FROM users");
      const [result, setResult] = useState(null);
      const runQuery = () => { const r = db.exec(sqlInput); setResult(r); if (r.ok) showToast(`${r.rows?.length ?? r.affected ?? 0} rows`); };
      return (
        <div style={{ display: "flex", flexDirection: "column", height: "calc(100vh - 116px)" }}>
          <BackBtn onBack={backSettings} label="SapienSQL Console" />
          {/* Schema */}
          <div style={{ padding: "10px 14px", background: "rgba(0,0,0,0.3)", borderBottom: "1px solid rgba(0,245,196,0.06)", fontSize: 10, color: "#334155", overflowX: "auto", whiteSpace: "nowrap", scrollbarWidth: "none" }}>
            {Object.keys(db.tables).map(t => `${t}(${db.tables[t].rows.length})`).join("  ·  ")}
          </div>
          {/* Input */}
          <div style={{ padding: "12px 14px", borderBottom: "1px solid rgba(0,245,196,0.08)" }}>
            <textarea value={sqlInput} onChange={e => setSqlInput(e.target.value)}
              style={{ width: "100%", background: "rgba(0,0,0,0.4)", border: "1px solid rgba(0,245,196,0.15)", borderRadius: 10, padding: "10px 12px", color: TEAL, fontSize: 12, fontFamily: "monospace", resize: "none", outline: "none", minHeight: 70 }} />
            <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
              <button onClick={runQuery} style={{ flex: 1, padding: "10px", borderRadius: 10, background: `linear-gradient(135deg,${TEAL},${BLUE})`, border: "none", color: C, fontWeight: 700, fontSize: 12, cursor: "pointer", fontFamily: "inherit" }}>▶ Execute</button>
              <button onClick={() => { setSqlInput("SHOW TABLES"); }} style={{ padding: "10px 14px", borderRadius: 10, background: "rgba(15,23,42,0.9)", border: "1px solid rgba(0,245,196,0.14)", color: "#94a3b8", fontSize: 12, cursor: "pointer", fontFamily: "inherit" }}>SHOW TABLES</button>
            </div>
          </div>
          {/* Result */}
          {result && (
            <div style={{ padding: "10px 14px", borderBottom: "1px solid rgba(0,245,196,0.06)" }}>
              {result.error ? (
                <div style={{ fontSize: 12, color: "#ef4444", fontFamily: "monospace" }}>✗ {result.error}</div>
              ) : result.rows?.length > 0 ? (
                <div style={{ overflowX: "auto", scrollbarWidth: "none" }}>
                  <table style={{ borderCollapse: "collapse", fontSize: 11, fontFamily: "monospace", color: "#94a3b8", minWidth: "100%" }}>
                    <thead>
                      <tr>{Object.keys(result.rows[0]).map(k => <th key={k} style={{ padding: "4px 10px", textAlign: "left", color: TEAL, borderBottom: "1px solid rgba(0,245,196,0.12)", whiteSpace: "nowrap" }}>{k}</th>)}</tr>
                    </thead>
                    <tbody>
                      {result.rows.slice(0, 10).map((row, i) => (
                        <tr key={i} style={{ borderBottom: "1px solid rgba(71,85,105,0.1)" }}>
                          {Object.values(row).map((v, j) => <td key={j} style={{ padding: "4px 10px", maxWidth: 120, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{String(v ?? "NULL")}</td>)}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {result.rows.length > 10 && <div style={{ fontSize: 10, color: "#334155", padding: "6px 0" }}>… {result.rows.length - 10} more rows</div>}
                </div>
              ) : <div style={{ fontSize: 12, color: TEAL, fontFamily: "monospace" }}>✓ {result.affected ?? 0} rows affected</div>}
            </div>
          )}
          {/* Query log */}
          <div style={{ flex: 1, overflowY: "auto", scrollbarWidth: "none" }}>
            <div style={{ padding: "8px 14px 4px", fontSize: 10, color: "#334155", textTransform: "uppercase", letterSpacing: "0.08em" }}>// query log</div>
            {db.queryLog.slice(0, 30).map(q => (
              <div key={q.id} style={{ padding: "6px 14px", borderBottom: "1px solid rgba(0,0,0,0.2)", cursor: "pointer" }} onClick={() => setSqlInput(q.sql)}>
                <div style={{ fontSize: 10, color: q.error ? "#ef4444" : "#475569", display: "flex", justifyContent: "space-between" }}>
                  <span style={{ fontFamily: "monospace", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", flex: 1, marginRight: 8 }}>{q.sql.slice(0, 60)}{q.sql.length > 60 ? "…" : ""}</span>
                  <span style={{ flexShrink: 0 }}>{q.ts}</span>
                </div>
                {!q.error && <div style={{ fontSize: 9, color: "#334155" }}>{q.rows} rows</div>}
              </div>
            ))}
          </div>
        </div>
      );
    }

    if (currentSettings === "analytics") {
      const posts = db.select('posts', { user_id: uid });
      const barData = [{ label: "Mon", val: 420 }, { label: "Tue", val: 890 }, { label: "Wed", val: 340 }, { label: "Thu", val: 1240 }, { label: "Fri", val: 780 }, { label: "Sat", val: 560 }, { label: "Sun", val: 920 }];
      const maxV = Math.max(...barData.map(d => d.val));
      return (
        <div>
          <BackBtn onBack={backSettings} label="Analytics" />
          <div style={{ padding: "16px" }}>
            <div style={{ display: "flex", gap: 10, marginBottom: 20 }}>
              {[["📈", "1.2K", "Posts"], ["👁", "84K", "Impressions"], ["❤️", "12K", "Reactions"]].map(([ic, n, l]) => (
                <div key={l} style={{ flex: 1, background: "rgba(15,23,42,0.85)", border: "1px solid rgba(0,245,196,0.1)", borderRadius: 14, padding: "14px 12px", textAlign: "center" }}>
                  <div style={{ fontSize: 20, marginBottom: 4 }}>{ic}</div>
                  <div style={{ fontSize: 18, fontWeight: 700, color: TEAL }}>{n}</div>
                  <div style={{ fontSize: 10, color: "#475569" }}>{l}</div>
                </div>
              ))}
            </div>
            <div style={{ fontSize: 11, color: "#475569", marginBottom: 12 }}>// impressions this week</div>
            <div style={{ display: "flex", alignItems: "flex-end", gap: 6, height: 100, background: "rgba(15,23,42,0.6)", borderRadius: 12, padding: "12px 12px 8px", border: "1px solid rgba(0,245,196,0.07)" }}>
              {barData.map(d => (
                <div key={d.label} style={{ flex: 1, display: "flex", flexDirection: "column", alignItems: "center", gap: 4 }}>
                  <div style={{ width: "100%", borderRadius: "4px 4px 0 0", background: `linear-gradient(180deg,${TEAL},rgba(0,245,196,0.3))`, height: `${(d.val / maxV) * 70}px`, minHeight: 4, transition: "height 0.6s ease" }} />
                  <div style={{ fontSize: 9, color: "#334155" }}>{d.label}</div>
                </div>
              ))}
            </div>
          </div>
        </div>
      );
    }

    if (currentSettings === "labs") {
      const labsFeatures = [["🧪", "AI Reply Suggestions", "GPT-powered reply drafts", "ai_replies"], ["🔬", "Code Syntax Highlight", "Highlight code in posts", "code_highlight"], ["📊", "Post Analytics Card", "Show stats under each post", "post_stats"], ["🌐", "Web3 Wallet Link", "Connect your ETH address", "web3"]];
      return (
        <div>
          <BackBtn onBack={backSettings} label="Labs Features" />
          <div style={{ padding: "12px 16px 6px", fontSize: 11, color: "#475569", lineHeight: 1.6 }}>Experimental features. May change or be removed at any time.</div>
          {labsFeatures.map(([ic, title, desc, key]) => (
            <SettingRow key={key} icon={ic} title={title} sub={desc} badge="NEW"
              right={<Tog on={s(key)} onChange={() => tog(key)} />} />
          ))}
        </div>
      );
    }

    return null;
  };

  // ══════════════════════════════════════════════════════════════════
  // ██  SETTINGS MAIN  ██
  // ══════════════════════════════════════════════════════════════════
  const SettingsMain = () => {
    const uid = currentUser?._id || 1;
    const s = k => dbSettings[k] === "1" || dbSettings[k] === 1;
    const tog = k => updateSetting(k, s(k) ? "0" : "1");

    return (
      <div>
        <div style={{ margin: "14px 14px 0", borderRadius: 16, background: "linear-gradient(135deg,rgba(0,245,196,0.06),rgba(56,189,248,0.03))", border: "1px solid rgba(0,245,196,0.12)", padding: "14px 16px", display: "flex", alignItems: "center", gap: 12 }}>
          <Av av="ME" sz={54} r={16} />
          <div style={{ flex: 1 }}>
            <div style={{ fontSize: 14, fontWeight: 700, color: "#f1f5f9" }}>{currentUser?.username || "you"}</div>
            <div style={{ fontSize: 11, color: "#475569" }}>{currentUser?.email}</div>
            <div style={{ display: "flex", gap: 14, marginTop: 6 }}>
              {[["1.2K", "Posts"], ["8.4K", "Followers"], ["342", "Following"]].map(([n, l]) => (
                <div key={l}><div style={{ fontSize: 12, fontWeight: 700, color: "#f1f5f9" }}>{n}</div><div style={{ fontSize: 10, color: "#475569" }}>{l}</div></div>
              ))}
            </div>
          </div>
          <div onClick={() => goSettings("edit_profile")} style={{ fontSize: 11, color: TEAL, border: "1px solid rgba(0,245,196,0.22)", padding: "5px 10px", borderRadius: 8, cursor: "pointer" }}>Edit</div>
        </div>

        <SectionHdr label="// account" />
        <SettingRow icon="👤" title="Edit Profile" sub="username, bio, avatar" onClick={() => goSettings("edit_profile")} />
        <SettingRow icon="📧" title="Email Address" sub={currentUser?.email || "you@sapienaire.dev"} onClick={() => goSettings("email")} />
        <SettingRow icon="📱" title="Phone Number" sub={`${currentUser?.country_code || "+1"} •••• ••${(currentUser?.phone || "3421").slice(-4)}`} onClick={() => goSettings("phone")} />
        <SettingRow icon="🌐" title="Connected Accounts" sub="GitHub, LinkedIn" onClick={() => showToast("Connect accounts coming soon")} />

        <SectionHdr label="// biometrics & security" />
        <SettingRow icon="👆" title="Fingerprint Login" sub="use fingerprint to sign in" highlight="teal" right={<Tog on={s("fingerprint")} onChange={() => tog("fingerprint")} />} />
        <SettingRow icon="🫠" title="Face ID Login" sub="use face recognition to sign in" highlight="blue" right={<Tog on={s("faceid")} onChange={() => tog("faceid")} />} />
        <SettingRow icon="🔑" title="Change Password" sub="update your credentials" onClick={() => goSettings("password")} />
        <SettingRow icon="🛡" title="Two-Factor Auth" sub="TOTP authenticator app" badge="ON" onClick={() => goSettings("2fa")} />
        <SettingRow icon="💻" title="Active Sessions" sub={`${db.select("sessions", { user_id: uid, is_active: 1 }).length} devices signed in`} onClick={() => goSettings("sessions")} />
        <SettingRow icon="🔒" title="Private Account" sub="only followers see your posts" right={<Tog on={s("private")} onChange={() => tog("private")} />} />
        <SettingRow icon="🔍" title="Search Visibility" sub="appear in search results" right={<Tog on={s("searchvis")} onChange={() => tog("searchvis")} />} />
        <SettingRow icon="📋" title="Blocked Users" sub={`${db.select("blocked_users", { user_id: uid }).length} blocked`} onClick={() => goSettings("blocked")} />

        <SectionHdr label="// feed & content" />
        <SettingRow icon="⚡" title="Algorithm Mode" sub={dbSettings.algo_mode || "curated"} onClick={() => goSettings("algo_mode")} />
        <SettingRow icon="🏷" title="Topic Filters" sub={`${db.select("topic_filters", { user_id: uid, is_active: 1 }).length} active topics`} onClick={() => goSettings("topics")} />
        <SettingRow icon="🔇" title="Muted Words" sub={`${db.select("muted_words", { user_id: uid }).length} words muted`} onClick={() => goSettings("muted_words")} />
        <SettingRow icon="📡" title="Signal Boost" sub="amplify posts from your network" right={<Tog on={s("signal")} onChange={() => tog("signal")} />} />

        <SectionHdr label="// notifications" />
        <SettingRow icon="🔔" title="Push Notifications" sub="likes, replies, mentions" right={<Tog on={s("push")} onChange={() => tog("push")} />} />
        <SettingRow icon="📨" title="Email Digest" sub="weekly summary" right={<Tog on={s("email_digest")} onChange={() => tog("email_digest")} />} />
        <SettingRow icon="💬" title="DM Notifications" sub="new messages" right={<Tog on={s("dm")} onChange={() => tog("dm")} />} />
        <SettingRow icon="📢" title="Sapien Alerts" sub="new sapiens from following" right={<Tog on={s("sapien_n")} onChange={() => tog("sapien_n")} />} />

        <SectionHdr label="// appearance" />
        <SettingRow icon="🎨" title="Accent Color" sub={dbSettings.accent || "cyber-teal"} onClick={() => goSettings("accent")} />
        <SettingRow icon="⬛" title="Theme" sub={dbSettings.theme || "dark"} onClick={() => goSettings("theme")} />
        <SettingRow icon="🔤" title="Font Size" sub={dbSettings.font_size || "system"} onClick={() => goSettings("font_size")} />
        <SettingRow icon="✦" title="Reduce Motion" sub="minimal animations" right={<Tog on={s("motion")} onChange={() => tog("motion")} />} />

        <SectionHdr label="// developer" />
        <SettingRow icon="🔌" title="API Access" sub={`${db.select("api_tokens", { user_id: uid }).length} tokens`} badge="BETA" onClick={() => goSettings("api")} />
        <SettingRow icon="🛢" title="SapienSQL Console" sub="run queries · view logs" badge="DEV" onClick={() => goSettings("sql_console")} highlight="teal" />
        <SettingRow icon="📊" title="Analytics" sub="impressions & reach" onClick={() => goSettings("analytics")} />
        <SettingRow icon="🧪" title="Labs Features" sub="experimental toggles" badge="NEW" onClick={() => goSettings("labs")} />

        <SectionHdr label="// about" />
        <SettingRow icon="ℹ️" title="Version" sub="Sapienaire v0.9.1-beta · SapienSQL v1.0" />
        <SettingRow icon="📄" title="Terms of Service" onClick={() => showToast("Opening Terms…")} />
        <SettingRow icon="🔏" title="Privacy Policy" onClick={() => showToast("Opening Privacy…")} />

        {/* Biometric re-enroll */}
        <div style={{ margin: "16px 14px 0", borderRadius: 14, background: "rgba(0,245,196,0.03)", border: "1px solid rgba(0,245,196,0.1)", padding: "14px 16px" }}>
          <div style={{ fontSize: 10, color: "#475569", marginBottom: 12 }}>// re-enroll biometrics</div>
          <div style={{ display: "flex", gap: 10 }}>
            {[["👆", "Fingerprint", TEAL, "fingerprint"], ["🫠", "Face ID", BLUE, "face"]].map(([ic, lbl, c, tp]) => (
              <div key={tp} onClick={() => { startBio(tp); }} style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center", gap: 8, padding: "12px", borderRadius: 12, background: `rgba(${c === TEAL ? "0,245,196" : "56,189,248"},0.05)`, border: `1px solid ${c}20`, cursor: "pointer" }}>
                <span style={{ fontSize: 20 }}>{ic}</span><span style={{ fontSize: 12, color: c, fontWeight: 600 }}>{lbl}</span>
              </div>
            ))}
          </div>
        </div>

        <div onClick={() => { setScreen("landing"); setCurrentUser(null); setDbSettings({}); }} style={{ margin: "12px 14px 8px", borderRadius: 14, background: "rgba(239,68,68,0.04)", border: "1px solid rgba(239,68,68,0.14)", padding: "14px 16px", display: "flex", alignItems: "center", gap: 12, cursor: "pointer" }}>
          <span style={{ fontSize: 20 }}>🚪</span>
          <span style={{ fontSize: 14, fontWeight: 700, color: "#ef4444" }}>Sign Out</span>
        </div>
        <div style={{ textAlign: "center", padding: "14px 0 6px", fontSize: 10, color: "#1e293b" }}>SapienSQL · {Object.keys(db.tables).length} tables · {Object.values(db.tables).reduce((a, t) => a + t.rows.length, 0)} total rows</div>
      </div>
    );
  };

  // ══════════════════════════════════════════════════════════════════
  // ██  MAIN APP SHELL  ██
  // ══════════════════════════════════════════════════════════════════
  const s = SAPIENS[sapienIdx];
  const sLiked = sapienLiked[s.id] || false;

  return (
    <div style={{ minHeight: "100vh", background: C, color: "#e2e8f0", fontFamily: "'IBM Plex Mono','Fira Code',monospace", display: "flex", flexDirection: "column", maxWidth: 480, margin: "0 auto", position: "relative", overflow: "hidden" }}>
      <GridBg />
      {toast && <div style={{ position: "fixed", top: 68, left: "50%", transform: "translateX(-50%)", background: "rgba(0,245,196,0.1)", border: "1px solid rgba(0,245,196,0.25)", backdropFilter: "blur(12px)", borderRadius: 12, padding: "10px 20px", color: TEAL, fontSize: 12, fontWeight: 600, zIndex: 200, whiteSpace: "nowrap" }}>✓ {toast}</div>}

      {/* Story overlay */}
      {activeStory && (
        <div style={{ position: "fixed", inset: 0, zIndex: 100, background: C, display: "flex", flexDirection: "column" }}>
          <div style={{ display: "flex", gap: 4, padding: "12px 12px 0" }}>
            {[{ id: 2, avatar: "KD" }, { id: 3, avatar: "PX" }, { id: 4, avatar: "TG" }, { id: 5, avatar: "NN" }].map(s2 => (
              <div key={s2.id} style={{ flex: 1, height: 3, borderRadius: 2, background: "#1e293b", overflow: "hidden" }}>
                <div style={{ height: "100%", background: TEAL, width: `${s2.id === activeStory.id ? storyPct : s2.id < activeStory.id ? 100 : 0}%`, transition: "width 0.1s linear" }} />
              </div>
            ))}
          </div>
          <div style={{ padding: "12px 16px", display: "flex", alignItems: "center", gap: 10 }}>
            <Av av={activeStory.avatar} sz={36} r={10} />
            <div><div style={{ fontSize: 13, fontWeight: 700, color: "#f1f5f9" }}>{activeStory.user}</div><div style={{ fontSize: 11, color: "#475569" }}>just now</div></div>
          </div>
          <div style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center", flexDirection: "column", gap: 20, padding: 24 }}>
            <div style={{ fontSize: 56 }}>⚡</div>
            <div style={{ fontSize: 15, lineHeight: 1.75, color: "#e2e8f0", textAlign: "center", maxWidth: 300 }}>signal from the network — stay tuned 📡</div>
          </div>
          <div onClick={() => setActiveStory(null)} style={{ position: "absolute", top: 50, right: 16, width: 32, height: 32, borderRadius: "50%", background: "rgba(255,255,255,0.08)", display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer", fontSize: 14, color: "#94a3b8", zIndex: 10 }}>✕</div>
        </div>
      )}

      {/* Compose */}
      {showCompose && (
        <div style={{ position: "fixed", inset: 0, zIndex: 100, background: "rgba(5,10,14,0.97)", backdropFilter: "blur(20px)", display: "flex", flexDirection: "column" }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "16px", borderBottom: "1px solid rgba(0,245,196,0.1)" }}>
            <span onClick={() => setShowCompose(false)} style={{ cursor: "pointer", color: "#475569", fontSize: 16 }}>✕</span>
            <span style={{ fontSize: 15, fontWeight: 700, color: "#f1f5f9" }}>New Post</span>
            <button onClick={() => { if (!composeText.trim()) return; const p = db.insert('posts', { user_id: currentUser?._id || 1, content: composeText, tags: "", likes: 0, comments: 0, reposts: 0, bookmarks: 0 }); setFeedData(f => [{ id: p._id, user: currentUser?.username || "you", handle: `@${currentUser?.username || "you"}`, avatar: "ME", role: "Sapienaire User", time: "just now", verified: false, content: composeText, tags: [], likes: 0, comments: 0, reposts: 0, bookmarks: 0, liked: false, bookmarked: false }, ...f]); setComposeText(""); setShowCompose(false); showToast("Post live 🚀"); }} style={{ background: `linear-gradient(135deg,${TEAL},${BLUE})`, border: "none", borderRadius: 10, padding: "8px 18px", color: C, fontWeight: 700, cursor: "pointer", fontSize: 13, fontFamily: "inherit" }}>Broadcast</button>
          </div>
          <div style={{ flex: 1, padding: 16 }}>
            <div style={{ display: "flex", gap: 12 }}>
              <Av av="ME" />
              <textarea style={{ flex: 1, background: "transparent", border: "none", outline: "none", color: "#e2e8f0", fontSize: 15, fontFamily: "inherit", lineHeight: 1.7, resize: "none", minHeight: 200 }} placeholder="What's on your stack? Signal to the network…" value={composeText} onChange={e => setComposeText(e.target.value)} autoFocus />
            </div>
          </div>
          <div style={{ display: "flex", gap: 16, padding: "12px 16px", borderTop: "1px solid rgba(0,245,196,0.07)" }}>
            {["🖼", "📊", "🔗", "#"].map(a => <span key={a} style={{ fontSize: 20, cursor: "pointer", color: TEAL, opacity: 0.65 }}>{a}</span>)}
            <span style={{ marginLeft: "auto", fontSize: 12, color: composeText.length > 280 ? "#ef4444" : "#334155" }}>{280 - composeText.length}</span>
          </div>
        </div>
      )}

      {/* Top Bar */}
      <div style={{ position: "sticky", top: 0, zIndex: 50, background: "rgba(5,10,14,0.94)", backdropFilter: "blur(20px)", borderBottom: "1px solid rgba(0,245,196,0.09)", padding: "12px 16px", display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        <Logo />
        <div style={{ display: "flex", gap: 8 }}>
          {["🔍", "✦"].map((ic, i) => (
            <div key={ic} onClick={i === 1 ? () => setShowCompose(true) : undefined} style={{ width: 36, height: 36, borderRadius: 10, border: "1px solid rgba(0,245,196,0.13)", background: "rgba(0,245,196,0.04)", display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer", fontSize: 15 }}>{ic}</div>
          ))}
          <div onClick={() => setTab("settings")} style={{ width: 36, height: 36, borderRadius: 10, background: "rgba(0,245,196,0.08)", border: "1px solid rgba(0,245,196,0.24)", display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer" }}>
            <span style={{ fontSize: 11, fontWeight: 700, color: TEAL }}>ME</span>
          </div>
        </div>
      </div>

      {/* FEED */}
      {tab === "sapiens" ? (
        <div style={{ flex: 1, overflow: "hidden" }}>
          <div ref={sapienEl} style={{ height: "calc(100vh - 116px)", overflow: "hidden", position: "relative", touchAction: "none", userSelect: "none" }}
            onTouchStart={e => { touchY0.current = e.touches[0].clientY; }} onTouchEnd={e => { if (!touchY0.current) return; const dy = touchY0.current - e.changedTouches[0].clientY; if (Math.abs(dy) > 45) navSapien(dy > 0 ? 1 : -1); touchY0.current = null; }}>
            <div style={{ position: "absolute", inset: 0, background: s.bg, transition: sapienAnim ? "transform 0.2s cubic-bezier(0.4,0,0.2,1)" : "none", transform: `translateY(${sapienY}%)` }}>
              <div style={{ position: "absolute", inset: 0, backgroundImage: "repeating-linear-gradient(0deg,rgba(0,0,0,0.06) 0,rgba(0,0,0,0.06) 1px,transparent 1px,transparent 4px)", pointerEvents: "none", zIndex: 1 }} />
              <div style={{ position: "absolute", top: "36%", left: "50%", transform: "translate(-50%,-50%)", width: 300, height: 300, borderRadius: "50%", background: `radial-gradient(circle,${s.accent}16,transparent 70%)`, zIndex: 1, pointerEvents: "none" }} />
              <div style={{ position: "absolute", top: "33%", left: "50%", transform: "translate(-50%,-50%)", zIndex: 2, fontSize: 90, opacity: 0.13, pointerEvents: "none" }}>{s.emoji}</div>
              <div style={{ position: "absolute", top: "36%", left: "50%", transform: "translate(-50%,-50%)", width: 78, height: 78, borderRadius: "50%", border: `2px solid ${s.accent}50`, background: `${s.accent}10`, display: "flex", alignItems: "center", justifyContent: "center", zIndex: 3, fontSize: 28, paddingLeft: 4, cursor: "pointer" }}>▶</div>
              {sapienIdx > 0 && <div style={{ position: "absolute", top: 10, left: "50%", transform: "translateX(-50%)", zIndex: 10, textAlign: "center", cursor: "pointer", opacity: 0.45 }} onClick={() => navSapien(-1)}><div style={{ fontSize: 11, color: s.accent }}>▲</div><div style={{ fontSize: 9, color: "#475569" }}>prev</div></div>}
              {sapienIdx < SAPIENS.length - 1 && <div style={{ position: "absolute", bottom: 88, left: "50%", transform: "translateX(-50%)", zIndex: 10, textAlign: "center", cursor: "pointer", opacity: 0.45 }} onClick={() => navSapien(1)}><div style={{ fontSize: 9, color: "#475569" }}>next</div><div style={{ fontSize: 11, color: s.accent }}>▼</div></div>}
              <div style={{ position: "absolute", right: 12, bottom: 130, display: "flex", flexDirection: "column", gap: 18, alignItems: "center", zIndex: 10 }}>
                <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 4, cursor: "pointer" }} onClick={() => setSapienLiked(l => ({ ...l, [s.id]: !l[s.id] }))}>
                  <div style={{ width: 46, height: 46, borderRadius: 14, background: sLiked ? `${s.accent}20` : "rgba(10,20,30,0.75)", border: `1px solid ${sLiked ? s.accent : "rgba(71,85,105,0.35)"}`, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 22 }}>{sLiked ? "♥" : "♡"}</div>
                  <span style={{ fontSize: 10, color: sLiked ? s.accent : "#475569" }}>{fmt(s.likes + (sLiked ? 1 : 0))}</span>
                </div>
                {[["💬", fmt(s.comments)], ["⟳", "share"], ["↗", "send"]].map(([ic, ct]) => (
                  <div key={ic} style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 4, cursor: "pointer" }}>
                    <div style={{ width: 46, height: 46, borderRadius: 14, background: "rgba(10,20,30,0.75)", border: "1px solid rgba(71,85,105,0.3)", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 22 }}>{ic}</div>
                    <span style={{ fontSize: 10, color: "#475569" }}>{ct}</span>
                  </div>
                ))}
              </div>
              <div style={{ position: "absolute", left: 12, top: "50%", transform: "translateY(-50%)", display: "flex", flexDirection: "column", gap: 8, zIndex: 10 }}>
                {SAPIENS.map((_, i) => <div key={i} onClick={() => { if (i !== sapienIdx) navSapien(i > sapienIdx ? 1 : -1); }} style={{ width: 4, height: i === sapienIdx ? 24 : 4, borderRadius: 3, background: i === sapienIdx ? s.accent : "#1e293b", transition: "all 0.3s", cursor: "pointer" }} />)}
              </div>
              <div style={{ position: "absolute", bottom: 0, left: 0, right: 58, zIndex: 5, padding: "80px 14px 16px", background: "linear-gradient(0deg,rgba(0,0,0,0.8),transparent)" }}>
                <div style={{ fontSize: 10, color: s.accent, marginBottom: 6, opacity: 0.8 }}>{s.tag}</div>
                <div style={{ fontSize: 16, fontWeight: 700, color: "#f1f5f9", lineHeight: 1.4, marginBottom: 5 }}>{s.title}</div>
                <div style={{ fontSize: 12, color: "#94a3b8", lineHeight: 1.6, marginBottom: 12 }}>{s.desc}</div>
                <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                  <Av av={s.avatar} sz={34} r={10} />
                  <div><div style={{ fontSize: 12, fontWeight: 700, color: "#f1f5f9" }}>{s.user}</div><div style={{ fontSize: 10, color: "#475569" }}>{s.views} views</div></div>
                  <div style={{ marginLeft: 8, border: `1px solid ${s.accent}55`, borderRadius: 8, padding: "4px 12px", fontSize: 11, color: s.accent, cursor: "pointer" }}>Follow</div>
                </div>
              </div>
              <div style={{ position: "absolute", bottom: 0, left: 0, right: 0, zIndex: 6, textAlign: "center", padding: "5px 0 6px", background: "rgba(0,0,0,0.4)", backdropFilter: "blur(4px)", fontSize: 10, color: "#334155" }}>SCROLL ▲▼ SWIPE · {sapienIdx + 1}/{SAPIENS.length}</div>
            </div>
          </div>
        </div>
      ) : (
        <div style={{ flex: 1, overflowY: "auto", paddingBottom: 100, scrollbarWidth: "none" }}>
          {tab === "feed" && (
            <div>
              <div style={{ display: "flex", gap: 12, padding: "14px 16px 10px", overflowX: "auto", scrollbarWidth: "none" }}>
                {[{ id: 1, user: "You", avatar: "ME", color: TEAL, isMe: true }, { id: 2, user: "0xKaito", avatar: "KD", color: "#7c3aed", unread: true }, { id: 3, user: "Priya.exe", avatar: "PX", color: "#0ea5e9", unread: true }, { id: 4, user: "NeuralNomad", avatar: "NN", color: "#ef4444", unread: true }].map(st => (
                  <div key={st.id} style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 6, cursor: "pointer", flexShrink: 0 }} onClick={() => !st.isMe && setActiveStory(st)}>
                    <div style={{ width: 62, height: 62, borderRadius: "50%", padding: 2, background: st.unread ? `linear-gradient(135deg,${st.color},${BLUE})` : "rgba(71,85,105,0.3)" }}>
                      <div style={{ width: "100%", height: "100%", borderRadius: "50%", border: `2px solid ${C}`, display: "flex", alignItems: "center", justifyContent: "center", background: "#0f172a" }}>
                        {st.isMe ? <span style={{ fontSize: 20, color: TEAL }}>＋</span> : <span style={{ fontSize: 12, fontWeight: 700, color: st.color }}>{st.avatar}</span>}
                      </div>
                    </div>
                    <span style={{ fontSize: 10, color: st.isMe ? TEAL : "#64748b", maxWidth: 56, textAlign: "center", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{st.isMe ? "Your Story" : st.user}</span>
                  </div>
                ))}
              </div>
              <div style={{ height: 1, background: "rgba(0,245,196,0.06)" }} />
              <div style={{ padding: "10px 16px 6px", fontSize: 10, color: "#475569", letterSpacing: "0.1em", textTransform: "uppercase", display: "flex", justifyContent: "space-between" }}>
                <span>// signal feed</span><span style={{ color: TEAL, cursor: "pointer" }}>⚙ curate</span>
              </div>
              {feedData.map(post => (
                <div key={post.id} style={{ padding: "14px 16px", borderBottom: "1px solid rgba(0,245,196,0.06)" }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 10 }}>
                    <Av av={post.avatar} />
                    <div style={{ flex: 1 }}>
                      <div style={{ fontSize: 13, fontWeight: 700, color: "#f1f5f9", display: "flex", alignItems: "center", gap: 4 }}>
                        {post.user}{post.verified && <div style={{ width: 14, height: 14, borderRadius: "50%", background: `linear-gradient(135deg,${TEAL},${BLUE})`, display: "inline-flex", alignItems: "center", justifyContent: "center", fontSize: 8, color: C, fontWeight: 900 }}>✓</div>}
                      </div>
                      <div style={{ fontSize: 11, color: "#475569" }}>{post.handle} · {post.role}</div>
                    </div>
                    <span style={{ fontSize: 11, color: "#334155" }}>{post.time}</span>
                  </div>
                  <div style={{ fontSize: 13, lineHeight: 1.75, color: "#cbd5e1", marginBottom: 10 }}>{post.content}</div>
                  {post.image && <div style={{ borderRadius: 12, height: 130, marginBottom: 10, background: "linear-gradient(135deg,#0f172a,#1e1b4b,#0f172a)", display: "flex", alignItems: "center", justifyContent: "center", border: "1px solid rgba(0,245,196,0.08)" }}><div style={{ textAlign: "center" }}><div style={{ fontSize: 26 }}>🔬</div><div style={{ fontSize: 10, color: "#334155", marginTop: 4 }}>visual attachment</div></div></div>}
                  {post.tags?.length > 0 && <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 8 }}>{post.tags.map(t => <span key={t} style={{ fontSize: 11, color: TEAL, background: "rgba(0,245,196,0.06)", padding: "2px 8px", borderRadius: 6, border: "1px solid rgba(0,245,196,0.13)" }}>{t}</span>)}</div>}
                  <div style={{ display: "flex" }}>
                    {[{ ic: post.liked ? "♥" : "♡", ct: fmt(post.likes), c: "#ef4444", a: post.liked, fn: () => setFeedData(f => f.map(p => p.id === post.id ? { ...p, liked: !p.liked, likes: p.liked ? p.likes - 1 : p.likes + 1 } : p)) },
                    { ic: "💬", ct: fmt(post.comments), c: BLUE, a: false },
                    { ic: "⟳", ct: fmt(post.reposts), c: TEAL, a: false },
                    { ic: post.bookmarked ? "🔖" : "🏷", ct: fmt(post.bookmarks), c: "#a78bfa", a: post.bookmarked, fn: () => { setFeedData(f => f.map(p => p.id === post.id ? { ...p, bookmarked: !p.bookmarked } : p)); showToast("Saved to vault"); } },
                    ].map(({ ic, ct, c, a, fn }, i) => <button key={i} onClick={fn} style={{ display: "flex", alignItems: "center", gap: 5, padding: "6px 10px", borderRadius: 8, background: "transparent", border: "none", cursor: "pointer", color: a ? c : "#475569", fontSize: 11, fontFamily: "inherit" }}><span style={{ fontSize: 15 }}>{ic}</span><span>{ct}</span></button>)}
                    <button style={{ marginLeft: "auto", display: "flex", alignItems: "center", padding: "6px 10px", borderRadius: 8, background: "transparent", border: "none", cursor: "pointer", color: "#475569", fontSize: 15, fontFamily: "inherit" }}>↗</button>
                  </div>
                </div>
              ))}
            </div>
          )}
          {tab === "chats" && (
            activeChat ? (
              <div style={{ display: "flex", flexDirection: "column", height: "calc(100vh - 116px)" }}>
                {(() => { const c = CHATS.find(x => x.id === activeChat); return (<>
                  <div style={{ padding: "12px 16px", display: "flex", alignItems: "center", gap: 10, borderBottom: "1px solid rgba(0,245,196,0.1)" }}>
                    <span style={{ color: TEAL, fontSize: 18, cursor: "pointer" }} onClick={() => setActiveChat(null)}>←</span>
                    <Av av={c.avatar} sz={36} r={10} />
                    <div style={{ flex: 1 }}><div style={{ fontSize: 13, fontWeight: 700, color: "#f1f5f9" }}>{c.user}</div><div style={{ fontSize: 11, color: c.online ? TEAL : "#475569" }}>{c.online ? "● online" : "○ offline"}</div></div>
                    <span style={{ color: "#475569", cursor: "pointer", fontSize: 18 }}>⋯</span>
                  </div>
                  <div style={{ flex: 1, overflowY: "auto", padding: 16, display: "flex", flexDirection: "column", gap: 10, scrollbarWidth: "none" }}>
                    {msgs.map(m => (
                      <div key={m.id} style={{ maxWidth: "75%", alignSelf: m.from === "me" ? "flex-end" : "flex-start", background: m.from === "me" ? "linear-gradient(135deg,rgba(0,245,196,0.12),rgba(56,189,248,0.08))" : "rgba(15,23,42,0.85)", border: m.from === "me" ? "1px solid rgba(0,245,196,0.22)" : "1px solid rgba(71,85,105,0.15)", borderRadius: m.from === "me" ? "16px 16px 4px 16px" : "16px 16px 16px 4px", padding: "10px 14px" }}>
                        <div style={{ fontSize: 13, color: "#cbd5e1", lineHeight: 1.55 }}>{m.text}</div>
                        <div style={{ fontSize: 10, color: "#334155", marginTop: 4, textAlign: "right" }}>{m.time}</div>
                      </div>
                    ))}
                    <div ref={chatEnd} />
                  </div>
                  <div style={{ display: "flex", gap: 8, padding: "12px 16px", borderTop: "1px solid rgba(0,245,196,0.1)" }}>
                    <span style={{ fontSize: 20, color: "#475569", cursor: "pointer", alignSelf: "center" }}>＋</span>
                    <input style={{ flex: 1, background: "rgba(15,23,42,0.8)", border: "1px solid rgba(0,245,196,0.14)", borderRadius: 12, padding: "10px 14px", color: "#e2e8f0", fontSize: 13, fontFamily: "inherit", outline: "none" }} placeholder="send a signal…" value={chatMsg} onChange={e => setChatMsg(e.target.value)} onKeyDown={e => { if (e.key === "Enter" && chatMsg.trim()) { const t = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }); setMsgs(m => [...m, { id: Date.now(), from: "me", text: chatMsg.trim(), time: t }]); setChatMsg(""); setTimeout(() => setMsgs(m => [...m, { id: Date.now() + 1, from: "other", text: "interesting — i'll look into it", time: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) }]), 1400); } }} />
                    <div onClick={() => { if (!chatMsg.trim()) return; const t = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }); setMsgs(m => [...m, { id: Date.now(), from: "me", text: chatMsg.trim(), time: t }]); setChatMsg(""); setTimeout(() => setMsgs(m => [...m, { id: Date.now() + 1, from: "other", text: "interesting — i'll look into it", time: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) }]), 1400); }} style={{ width: 44, height: 44, borderRadius: 12, background: `linear-gradient(135deg,${TEAL},${BLUE})`, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 18, color: C }}>↑</div>
                  </div>
                </>); })()}
              </div>
            ) : (
              <div>
                <div style={{ padding: "12px 16px 0", display: "flex", justifyContent: "space-between", alignItems: "center" }}><div style={{ fontSize: 16, fontWeight: 700, color: "#f1f5f9" }}>Messages</div><div style={{ fontSize: 11, color: TEAL, border: "1px solid rgba(0,245,196,0.2)", padding: "4px 10px", borderRadius: 8, cursor: "pointer" }}>+ new</div></div>
                <div style={{ padding: "12px 16px" }}><div style={{ display: "flex", alignItems: "center", gap: 8, background: "rgba(15,23,42,0.8)", border: "1px solid rgba(0,245,196,0.12)", borderRadius: 12, padding: "10px 14px" }}><span style={{ color: "#475569" }}>🔍</span><input style={{ flex: 1, background: "transparent", border: "none", outline: "none", color: "#e2e8f0", fontSize: 13, fontFamily: "inherit" }} placeholder="search conversations…" /></div></div>
                {CHATS.map(c => (
                  <div key={c.id} onClick={() => setActiveChat(c.id)} style={{ display: "flex", alignItems: "center", gap: 12, padding: "12px 16px", cursor: "pointer", borderBottom: "1px solid rgba(0,245,196,0.04)" }}>
                    <div style={{ position: "relative" }}><Av av={c.avatar} />{c.online && <div style={{ position: "absolute", bottom: 0, right: 0, width: 10, height: 10, borderRadius: "50%", background: TEAL, border: `2px solid ${C}` }} />}</div>
                    <div style={{ flex: 1, minWidth: 0 }}><div style={{ fontSize: 13, fontWeight: 600, color: "#f1f5f9" }}>{c.user}</div><div style={{ fontSize: 12, color: "#475569", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", marginTop: 2 }}>{c.preview}</div></div>
                    <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 5 }}><span style={{ fontSize: 11, color: "#334155" }}>{c.time}</span>{c.unread > 0 && <div style={{ background: TEAL, color: C, borderRadius: "50%", width: 18, height: 18, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 10, fontWeight: 700 }}>{c.unread}</div>}</div>
                  </div>
                ))}
              </div>
            )
          )}
          {tab === "settings" && (
            currentSettings ? (
              <div style={{ minHeight: "calc(100vh - 116px)" }}>
                {renderSettingsSubScreen()}
              </div>
            ) : <SettingsMain />
          )}
        </div>
      )}

      {/* Bottom Nav */}
      <div style={{ position: "fixed", bottom: 0, left: "50%", transform: "translateX(-50%)", width: "100%", maxWidth: 480, background: "rgba(5,10,14,0.96)", backdropFilter: "blur(20px)", borderTop: "1px solid rgba(0,245,196,0.09)", display: "flex", justifyContent: "space-around", padding: "10px 0 20px", zIndex: 50 }}>
        <NavBtn t="feed" icon="⬡" label="FEED" />
        <NavBtn t="sapiens" icon="▶" label="SAPIENS" />
        <div onClick={() => setShowCompose(true)} style={{ width: 48, height: 48, borderRadius: 16, marginTop: -12, background: `linear-gradient(135deg,${TEAL},${BLUE})`, display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer", fontSize: 22, color: C, fontWeight: 700, boxShadow: `0 0 20px rgba(0,245,196,0.3)` }}>✦</div>
        <NavBtn t="chats" icon="◈" label="CHATS" badge={CHATS.reduce((a, c) => a + c.unread, 0)} />
        <NavBtn t="settings" icon="⚙" label="SETTINGS" />
      </div>
      <style>{CSS}</style>
    </div>
  );
}

const CSS = `
  @import url('https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@400;500;600;700&display=swap');
  * { box-sizing: border-box; margin: 0; padding: 0; }
  ::-webkit-scrollbar { display: none; }
  textarea, input { -webkit-tap-highlight-color: transparent; }
  @keyframes spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
  @keyframes dash { from { stroke-dashoffset: 0; } to { stroke-dashoffset: -40; } }
  @keyframes scanLine { 0%,100% { transform: translateY(-60px); opacity: 0; } 20%,80% { opacity: 0.6; } 50% { transform: translateY(60px); } }
  @keyframes pulseStroke { 0%,100% { stroke-opacity: 0.4; } 50% { stroke-opacity: 1; } }
`;
