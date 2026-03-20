import { useState, useEffect, useCallback, useRef } from "react";

// ─── PLATFORM CONFIG ─────────────────────────────────────
const PLATFORMS = {
  linkedin: { name: "LinkedIn", color: "#0A66C2", maxChars: 3000, icon: "in", bestTimes: ["07:30","08:00","09:00","12:00","17:00"], bestDays: [1,2,3,4] },
  twitter: { name: "Twitter/X", color: "#1d9bf0", maxChars: 280, icon: "𝕏", bestTimes: ["08:00","12:00","17:00","21:00"], bestDays: [1,2,3,4,5] },
  instagram: { name: "Instagram", color: "#E4405F", maxChars: 2200, icon: "◎", bestTimes: ["06:00","11:00","14:00","19:00"], bestDays: [1,3,5] },
  facebook: { name: "Facebook", color: "#1877F2", maxChars: 63206, icon: "f", bestTimes: ["09:00","13:00","16:00"], bestDays: [2,3,4,5] },
};

const DEFAULT_PILLARS = [
  { id: "expertise", label: "Expertise", desc: "Deep domain knowledge", emoji: "💡" },
  { id: "trends", label: "Industry Trends", desc: "What's happening in your space", emoji: "📊" },
  { id: "personal", label: "Personal Brand", desc: "Your story and journey", emoji: "🛠" },
  { id: "engagement", label: "Engagement", desc: "Questions, polls, discussions", emoji: "🔥" },
  { id: "value", label: "Value Content", desc: "Tips, frameworks, insights", emoji: "🚀" },
  { id: "opinion", label: "Hot Takes", desc: "Bold opinions and perspectives", emoji: "⚡" },
];

const PALETTES = [
  { id: "midnight", name: "Midnight", colors: ["#0f0c29","#302b63","#24243e"], text: "#ffffff", accent: "#a78bfa" },
  { id: "sunset", name: "Sunset", colors: ["#f12711","#f5af19"], text: "#ffffff", accent: "#fef3c7" },
  { id: "ocean", name: "Ocean", colors: ["#2193b0","#6dd5ed"], text: "#ffffff", accent: "#bfdbfe" },
  { id: "forest", name: "Forest", colors: ["#134e5e","#71b280"], text: "#ffffff", accent: "#d1fae5" },
  { id: "minimal", name: "Minimal", colors: ["#fafafa","#f0f0f0"], text: "#111111", accent: "#6366f1" },
  { id: "noir", name: "Noir", colors: ["#0a0a0a","#1a1a2e"], text: "#ffffff", accent: "#f472b6" },
  { id: "lavender", name: "Lavender", colors: ["#667eea","#764ba2"], text: "#ffffff", accent: "#e9d5ff" },
  { id: "ember", name: "Ember", colors: ["#eb3349","#f45c43"], text: "#ffffff", accent: "#fecaca" },
];

const CREATIVE_TEMPLATES = [
  { id: "quote", name: "Quote Card" }, { id: "stat", name: "Stat Highlight" },
  { id: "hook", name: "Hook Card" }, { id: "insight", name: "Insight" },
];

const CR_SIZES = { square: [1080, 1080], landscape: [1200, 675], portrait: [1080, 1350] };

// ─── HELPERS ─────────────────────────────────────────────
const SK = "social-agent-v5";
const gid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const fd = d => new Date(d).toLocaleDateString("en-IN", { month: "short", day: "numeric" });
const ft = d => new Date(d).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });
const fday = d => new Date(d).toLocaleDateString("en-US", { weekday: "short" });
const pick = arr => arr[Math.floor(Math.random() * arr.length)];

// ─── SUPABASE CLIENT ─────────────────────────────────────
class SupabaseClient {
  constructor(url, key) { this.url = url?.replace(/\/$/, ""); this.key = key; }
  get headers() { return { apikey: this.key, Authorization: `Bearer ${this.key}`, "Content-Type": "application/json", Prefer: "return=representation" }; }
  get connected() { return !!(this.url && this.key); }
  async query(path, opts = {}) {
    if (!this.connected) return null;
    const r = await fetch(`${this.url}/rest/v1/${path}`, { ...opts, headers: { ...this.headers, ...(opts.headers || {}) } });
    if (!r.ok) throw new Error(`Supabase ${r.status}: ${await r.text()}`);
    const text = await r.text(); return text ? JSON.parse(text) : null;
  }
  async initTable() {
    try { await this.query("scheduled_posts?select=id&limit=1"); return true; } catch {}
    try {
      await fetch(`${this.url}/rest/v1/rpc/exec_sql`, { method: "POST", headers: this.headers,
        body: JSON.stringify({ query: `CREATE TABLE IF NOT EXISTS scheduled_posts (id UUID DEFAULT gen_random_uuid() PRIMARY KEY, content TEXT NOT NULL, platform TEXT NOT NULL, pillar TEXT, topic TEXT, status TEXT DEFAULT 'queued', scheduled_for TIMESTAMPTZ NOT NULL, posted_at TIMESTAMPTZ, creative_url TEXT, api_response JSONB, error TEXT, created_at TIMESTAMPTZ DEFAULT now(), updated_at TIMESTAMPTZ DEFAULT now()); CREATE INDEX IF NOT EXISTS idx_due_posts ON scheduled_posts (status, scheduled_for) WHERE status = 'approved';` })
      }); return true;
    } catch { return false; }
  }
  async upsertPost(post) {
    return this.query("scheduled_posts", { method: "POST", headers: { ...this.headers, Prefer: "resolution=merge-duplicates,return=representation" },
      body: JSON.stringify({ id: post.supabaseId || undefined, content: post.content, platform: post.platform || post.platforms?.[0] || "linkedin", pillar: post.pillar || null, topic: post.topic || null, status: post.status || "queued", scheduled_for: new Date(post.scheduledFor).toISOString() })
    });
  }
  async updateStatus(id, status) { return this.query(`scheduled_posts?id=eq.${id}`, { method: "PATCH", body: JSON.stringify({ status, ...(status === "posted" ? { posted_at: new Date().toISOString() } : {}) }) }); }
  async deletePost(id) { return this.query(`scheduled_posts?id=eq.${id}`, { method: "DELETE" }); }
  async fetchAll() { return this.query("scheduled_posts?order=scheduled_for.asc&limit=500"); }
}

// ─── AI (Groq — Llama 3.3 70B) ──────────────────────────
async function callAI(prompt) {
  const body = {
    model: "llama-3.3-70b-versatile",
    messages: [{ role: "user", content: prompt }],
    max_tokens: 4000,
    temperature: 0.7,
  };
  try {
    const r = await fetch("/api/groq/openai/v1/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!r.ok) {
      const errText = await r.text().catch(() => "Unknown error");
      throw new Error(`Groq ${r.status}: ${errText.slice(0, 300)}`);
    }
    const d = await r.json();
    return d.choices?.[0]?.message?.content || "";
  } catch (e) {
    console.error("AI call failed:", e);
    throw e;
  }
}
function parseJ(t) {
  try {
    // Strip markdown code fences if present
    let clean = t.replace(/```json\s*/gi, "").replace(/```\s*/g, "").trim();
    const m = clean.match(/\{[\s\S]*\}/);
    return m ? JSON.parse(m[0]) : null;
  } catch (e) {
    console.error("JSON parse failed:", e.message, "Input:", t.slice(0, 200));
    return null;
  }
}

// ─── CANVAS CREATIVE GENERATOR ───────────────────────────
function wrapText(ctx, text, x, y, maxWidth, lineHeight) {
  const words = text.split(" "); let line = "", lines = [];
  for (const word of words) {
    const test = line + word + " ";
    if (ctx.measureText(test).width > maxWidth && line) { lines.push(line.trim()); line = word + " "; }
    else line = test;
  }
  lines.push(line.trim());
  for (let i = 0; i < lines.length; i++) ctx.fillText(lines[i], x, y + i * lineHeight);
  return lines.length;
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath(); ctx.moveTo(x + r, y); ctx.lineTo(x + w - r, y); ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r); ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h); ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r); ctx.quadraticCurveTo(x, y, x + r, y); ctx.closePath();
}

function generateCreativeCanvas(canvas, opts) {
  const { width = 1080, height = 1080, template = "quote", palette, text = "", authorName = "", authorTitle = "", handle = "" } = opts;
  canvas.width = width; canvas.height = height;
  const ctx = canvas.getContext("2d");
  const s = width / 1080; // scale factor
  const pad = 90 * s;

  // Background gradient
  const grad = ctx.createLinearGradient(0, 0, width * 0.4, height);
  palette.colors.forEach((c, i) => grad.addColorStop(i / Math.max(palette.colors.length - 1, 1), c));
  ctx.fillStyle = grad; ctx.fillRect(0, 0, width, height);

  // Subtle noise texture effect
  ctx.globalAlpha = 0.03; ctx.fillStyle = palette.text;
  for (let i = 0; i < 80; i++) {
    const rx = Math.random() * width, ry = Math.random() * height, rs = Math.random() * 120 * s + 20;
    ctx.beginPath(); ctx.arc(rx, ry, rs, 0, Math.PI * 2); ctx.fill();
  }
  ctx.globalAlpha = 1;

  // Accent line at top
  ctx.fillStyle = palette.accent || palette.text;
  ctx.globalAlpha = 0.6;
  ctx.fillRect(pad, pad * 0.6, 50 * s, 4 * s);
  ctx.globalAlpha = 1;

  // Author info at bottom (shared across all templates)
  const drawAuthor = () => {
    const bottomY = height - pad;
    // Divider line
    ctx.fillStyle = palette.text; ctx.globalAlpha = 0.1;
    ctx.fillRect(pad, bottomY - 50 * s, width - pad * 2, 1);
    ctx.globalAlpha = 1;
    // Name
    ctx.fillStyle = palette.text;
    ctx.font = `700 ${22 * s}px "Segoe UI",system-ui,sans-serif`;
    ctx.fillText(authorName, pad, bottomY - 16 * s);
    // Title + handle
    ctx.globalAlpha = 0.5;
    ctx.font = `400 ${16 * s}px "Segoe UI",system-ui,sans-serif`;
    const subtitle = [authorTitle, handle].filter(Boolean).join("  ·  ");
    ctx.fillText(subtitle, pad, bottomY + 10 * s);
    ctx.globalAlpha = 1;
  };

  if (template === "quote") {
    // Large quotation mark
    ctx.fillStyle = palette.accent || palette.text; ctx.globalAlpha = 0.08;
    ctx.font = `bold ${320 * s}px Georgia,serif`;
    ctx.fillText("\u201C", pad - 15 * s, pad + 250 * s);
    ctx.globalAlpha = 1;
    // Quote text
    ctx.fillStyle = palette.text;
    ctx.font = `600 ${38 * s}px "Segoe UI",system-ui,sans-serif`;
    wrapText(ctx, text, pad, height * 0.32, width - pad * 2, 54 * s);
    drawAuthor();

  } else if (template === "stat") {
    const numMatch = text.match(/(\d[\d,.%x×]+)/);
    const bigNum = numMatch ? numMatch[1] : text.split(" ")[0];
    const rest = numMatch ? text.replace(bigNum, "").trim() : text.split(" ").slice(1).join(" ");
    // Big number
    ctx.fillStyle = palette.accent || palette.text;
    ctx.font = `800 ${140 * s}px "Segoe UI",system-ui,sans-serif`;
    ctx.fillText(bigNum, pad, height * 0.42);
    // Context line
    ctx.fillStyle = palette.text; ctx.globalAlpha = 0.85;
    ctx.font = `400 ${28 * s}px "Segoe UI",system-ui,sans-serif`;
    wrapText(ctx, rest, pad, height * 0.5, width - pad * 2, 40 * s);
    ctx.globalAlpha = 1;
    drawAuthor();

  } else if (template === "hook") {
    // Bold centered text
    ctx.fillStyle = palette.text;
    ctx.font = `800 ${48 * s}px "Segoe UI",system-ui,sans-serif`;
    ctx.textAlign = "center";
    const n = wrapText(ctx, text, width / 2, height * 0.28, width - pad * 2.5, 66 * s);
    // Accent bar below text
    const barY = height * 0.28 + n * 66 * s + 30 * s;
    ctx.fillStyle = palette.accent || palette.text;
    ctx.globalAlpha = 0.7;
    roundRect(ctx, width / 2 - 30 * s, barY, 60 * s, 5 * s, 3);
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.textAlign = "left";
    drawAuthor();

  } else { // insight
    // Label pill
    ctx.fillStyle = palette.accent || palette.text;
    ctx.globalAlpha = 0.15;
    roundRect(ctx, pad, pad + 20 * s, 100 * s, 30 * s, 15 * s);
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.fillStyle = palette.accent || palette.text;
    ctx.font = `700 ${13 * s}px "Segoe UI",system-ui,sans-serif`;
    ctx.fillText("INSIGHT", pad + 18 * s, pad + 41 * s);
    // Main text
    ctx.fillStyle = palette.text;
    ctx.font = `500 ${34 * s}px "Segoe UI",system-ui,sans-serif`;
    wrapText(ctx, text, pad, pad + 100 * s, width - pad * 2, 48 * s);
    drawAuthor();
  }
  return canvas.toDataURL("image/png");
}

function CreativeCanvas({ config, profile, handle, style }) {
  const ref = useRef(null);
  useEffect(() => {
    if (!ref.current || !config) return;
    const pal = PALETTES.find(p => p.id === config.palette) || PALETTES[0];
    const [w, h] = CR_SIZES[config.size || "square"];
    generateCreativeCanvas(ref.current, { width: w, height: h, template: config.template, palette: pal, text: config.text || "", authorName: profile?.name || "", authorTitle: profile?.title || "", handle: handle || "" });
  }, [config, profile, handle]);
  return <canvas ref={ref} style={{ width: "100%", borderRadius: 8, display: "block", ...style }} />;
}

// ─── MAIN APP ────────────────────────────────────────────
export default function SocialAgent() {
  const [profile, setProfile] = useState({ name: "", title: "", company: "", industry: "", brandVoice: "", topics: "", pillars: DEFAULT_PILLARS });
  const [profileReady, setProfileReady] = useState(false);
  const [connections, setConnections] = useState({
    twitter: { token: "", handle: "", connected: false },
    linkedin: { token: "", handle: "", authorUrn: "", connected: false },
    instagram: { token: "", handle: "", userId: "", connected: false },
    facebook: { token: "", handle: "", pageId: "", connected: false },
  });
  const [view, setView] = useState("command");
  const [queue, setQueue] = useState([]);
  const [posted, setPosted] = useState([]);
  const [drafts, setDrafts] = useState([]);
  const [research, setResearch] = useState([]);
  const [creatives, setCreatives] = useState([]);
  const [generating, setGenerating] = useState(false);
  const [researching, setResearching] = useState(false);
  const [autopilotRunning, setAutopilotRunning] = useState(false);
  const [publishing, setPublishing] = useState(null);
  const [progress, setProgress] = useState({ step: "", pct: 0, detail: "" });
  const [notif, setNotif] = useState(null);
  const [activePlats, setActivePlats] = useState(["linkedin","twitter","instagram","facebook"]);
  const [editItem, setEditItem] = useState(null);
  const [editContent, setEditContent] = useState("");
  const [calWeek, setCalWeek] = useState(0);
  const [creativeModal, setCreativeModal] = useState(null);
  const [errorMsg, setErrorMsg] = useState(null);
  const [sbUrl, setSbUrl] = useState("");
  const [sbKey, setSbKey] = useState("");
  const [sbStatus, setSbStatus] = useState("disconnected");
  const [sbClient, setSbClient] = useState(null);
  const [syncing, setSyncing] = useState(false);
  const [crTemplate, setCrTemplate] = useState("quote");
  const [crPalette, setCrPalette] = useState("midnight");
  const [crText, setCrText] = useState("");
  const [crSize, setCrSize] = useState("square");

  const stateRef = useRef({});
  useEffect(() => { stateRef.current = { profile, connections, sbUrl, sbKey }; }, [profile, connections, sbUrl, sbKey]);
  const getHandle = (platform) => connections[platform]?.handle || Object.values(connections).find(c => c.handle)?.handle || "";

  // ─── PERSISTENCE ─────────────────────────────────────
  useEffect(() => {
    (async () => {
      try {
        const d = await window.storage.get(SK);
        if (d?.value) {
          const p = JSON.parse(d.value);
          if (p.profile?.name) { setProfile(p.profile); setProfileReady(true); }
          if (p.connections) setConnections(prev => ({ ...prev, ...p.connections }));
          setQueue(p.queue || []); setPosted(p.posted || []); setDrafts(p.drafts || []);
          setResearch(p.research || []); setCreatives(p.creatives || []);
          if (p.sbUrl) setSbUrl(p.sbUrl); if (p.sbKey) setSbKey(p.sbKey);
          if (p.sbUrl && p.sbKey) { setSbClient(new SupabaseClient(p.sbUrl, p.sbKey)); setSbStatus("connected"); }
        }
      } catch {}

      // Check URL params for OAuth redirect
      const params = new URLSearchParams(window.location.search);
      const connected = params.get("connected");
      const error = params.get("error");
      if (connected) {
        const platforms = connected.split(",");
        setConnections(prev => {
          const updated = { ...prev };
          platforms.forEach(p => { if (updated[p]) updated[p] = { ...updated[p], connected: true }; });
          return updated;
        });
        setView("connections");
        setNotif({ msg: `${platforms.map(p => PLATFORMS[p]?.name || p).join(", ")} connected!`, type: "success" });
        setTimeout(() => setNotif(null), 4000);
        // Clean URL
        window.history.replaceState({}, "", window.location.pathname);
      }
      if (error) {
        setNotif({ msg: `Connection failed: ${error}`, type: "error" });
        setTimeout(() => setNotif(null), 4000);
        setView("connections");
        window.history.replaceState({}, "", window.location.pathname);
      }

      // Fetch connections from backend
      try {
        const server = window.location.hostname === "localhost" ? "http://localhost:3001" : "https://social-agent-u75j.onrender.com";
        const stored = await window.storage.get(SK);
        const uid = stored?.value ? JSON.parse(stored.value).profile?.name?.toLowerCase().replace(/\s+/g, "_") : "default";
        const res = await fetch(`${server}/connections/${uid}`);
        if (res.ok) {
          const { connections: serverConns } = await res.json();
          if (serverConns?.length) {
            setConnections(prev => {
              const updated = { ...prev };
              serverConns.forEach(c => { if (updated[c.platform]) updated[c.platform] = { ...updated[c.platform], connected: true, handle: c.username || "" }; });
              return updated;
            });
          }
        }
      } catch {}
    })();
  }, []);

  const save = useCallback(async (q, p, d, r, c, extra = {}) => {
    try { await window.storage.set(SK, JSON.stringify({ ...stateRef.current, queue: q, posted: p, drafts: d, research: r, creatives: c, ...extra })); } catch {}
  }, []);

  const saveProfile = async (prof) => {
    setProfile(prof); setProfileReady(true);
    stateRef.current = { ...stateRef.current, profile: prof };
    try { await window.storage.set(SK, JSON.stringify({ ...stateRef.current, queue, posted, drafts, research, creatives })); } catch {}
  };

  const saveConnections = async (conn) => {
    setConnections(conn);
    stateRef.current = { ...stateRef.current, connections: conn };
    try { await window.storage.set(SK, JSON.stringify({ ...stateRef.current, queue, posted, drafts, research, creatives })); } catch {}
  };

  const notify = (msg, type = "success") => { setNotif({ msg, type }); setTimeout(() => setNotif(null), 4000); };
  const togglePlat = p => setActivePlats(prev => prev.includes(p) ? (prev.length > 1 ? prev.filter(x => x !== p) : prev) : [...prev, p]);

  // ─── SUPABASE ──────────────────────────────────────────
  const connectSupabase = async () => {
    if (!sbUrl || !sbKey) return;
    setSbStatus("connecting");
    try {
      const c = new SupabaseClient(sbUrl, sbKey); await c.initTable();
      setSbClient(c); setSbStatus("connected");
      stateRef.current = { ...stateRef.current, sbUrl, sbKey };
      save(queue, posted, drafts, research, creatives); notify("Supabase connected");
    } catch (e) { setSbStatus("error"); notify("Connection failed: " + e.message, "error"); }
  };

  const syncToSupabase = async (items) => {
    if (!sbClient?.connected) return 0; setSyncing(true); let count = 0;
    for (const item of items) {
      try { const result = await sbClient.upsertPost(item); if (result?.[0]?.id) { item.supabaseId = result[0].id; count++; } } catch {}
    }
    setSyncing(false); if (count > 0) notify(`Synced ${count} posts`); return count;
  };

  const pullFromSupabase = async () => {
    if (!sbClient?.connected) return; setSyncing(true);
    try {
      const rows = await sbClient.fetchAll();
      if (rows?.length) {
        const nq = rows.filter(r => r.status === "queued" || r.status === "approved").map(r => ({ id: gid(), supabaseId: r.id, content: r.content, platform: r.platform, platforms: [r.platform], pillar: r.pillar, topic: r.topic, status: r.status, scheduledFor: new Date(r.scheduled_for).getTime(), createdAt: new Date(r.created_at).getTime() }));
        const np = rows.filter(r => r.status === "posted").map(r => ({ id: gid(), supabaseId: r.id, content: r.content, platform: r.platform, platforms: [r.platform], status: "posted", scheduledFor: new Date(r.scheduled_for).getTime(), postedAt: r.posted_at ? new Date(r.posted_at).getTime() : Date.now(), createdAt: new Date(r.created_at).getTime() }));
        setQueue(nq); setPosted(np); save(nq, np, drafts, research, creatives); notify(`Pulled ${rows.length} posts`);
      }
    } catch (e) { notify("Pull failed: " + e.message, "error"); }
    setSyncing(false);
  };

  // ─── CONNECT SOCIAL (save-based, no CORS test) ────────
  const connectPlatform = (key) => {
    const conn = connections[key];
    if (!conn?.token) { notify("Enter a token first", "error"); return; }
    const nc = { ...connections, [key]: { ...conn, connected: true } };
    saveConnections(nc);
    notify(`${PLATFORMS[key].name} connected`);
  };

  const disconnectPlatform = (key) => {
    const nc = { ...connections, [key]: { ...connections[key], token: "", connected: false } };
    saveConnections(nc);
    notify(`${PLATFORMS[key].name} disconnected`);
  };

  // ─── RESEARCH ──────────────────────────────────────────
  const runResearch = async () => {
    setResearching(true); setErrorMsg(null);
    const topicList = (profile.topics || "industry trends").split(",").map(t => t.trim()).filter(Boolean);
    const topicsPerTopic = Math.max(1, Math.floor(8 / topicList.length));
    const topicBreakdown = topicList.map(t => `- "${t}": generate ${topicsPerTopic} trend(s) specifically about this`).join("\n");
    setProgress({ step: "Researching", pct: 10, detail: `Deep-scanning ${topicList.length} topic areas...` });
    try {
      const raw = await callAI(
        `You are a viral content researcher. Find scroll-stopping post ideas.

CREATOR: ${profile.name || "a creator"}, ${profile.title || "professional"} ${profile.company ? "at " + profile.company : ""} in ${profile.industry || "tech"}

THEIR TOPICS — generate trends spread EQUALLY across ALL of these:
${topicBreakdown}

Total: exactly ${Math.min(topicList.length * topicsPerTopic, 8)} trends, evenly distributed.

FOR EACH TOPIC, find angles like:
- A surprising statistic that challenges common assumptions
- A contrarian opinion backed by evidence
- A real story about a person or company that illustrates a bigger lesson
- A practical framework or mental model people can apply immediately
- A prediction about where things are heading and why
- A myth that most people believe but is actually wrong

QUALITY BAR — each trend must pass this test: "Would someone screenshot this and send it to a friend?" If no, it's not good enough.

The hook must be written as the EXACT first line of a real post — specific, bold, curiosity-inducing. Not a headline.
The data_point must contain an actual number or specific claim.
The creative_text must be a standalone statement powerful enough to put on a poster.

Respond ONLY in valid JSON. No markdown, no backticks, nothing outside the JSON:
{"trends":[{"topic":"specific trend title directly tied to one of the creator's topics above","angle":"unique spin from ${profile.name || "the creator"}'s perspective and expertise","hook":"EXACT first line of a viral post — bold, specific, makes you stop scrolling","data_point":"specific stat with a real number","source":"where this is trending","relevance":"why their audience will save and share this","virality_score":8,"creative_text":"bold quotable statement for a visual card, under 80 chars"}]}`);

      setProgress({ step: "Researching", pct: 80, detail: "Parsing results..." });
      const parsed = parseJ(raw);
      if (parsed?.trends?.length) {
        const sorted = parsed.trends.sort((a, b) => (b.virality_score || 5) - (a.virality_score || 5));
        setResearch(sorted); save(queue, posted, drafts, sorted, creatives);
        notify(`Found ${sorted.length} trending topics`);
      } else {
        setErrorMsg("AI returned unexpected format. Raw response: " + raw.slice(0, 300));
        notify("Research returned unexpected format", "error");
      }
    } catch (e) {
      setErrorMsg("Research failed: " + e.message);
      notify("Research failed — check the error below", "error");
    }
    setResearching(false); setProgress({ step: "", pct: 0, detail: "" });
  };

  // ─── GENERATE POST ────────────────────────────────────
  const generatePost = async (topic, platforms, pillar) => {
    const names = platforms.map(p => PLATFORMS[p].name).join(", ");
    const raw = await callAI(
      `Write a social media post that will go VIRAL. Not a decent post. A VIRAL one. The kind that gets saved, shared, and screenshotted.

WHO IS POSTING: ${profile.name || "a creator"}, ${profile.title || "professional"} ${profile.company ? "at " + profile.company : ""} in ${profile.industry || "tech"}
THEIR VOICE: ${profile.brandVoice || "Direct, opinionated, writes from experience not theory. Short punchy paragraphs. Never corporate."}

TOPIC: ${topic.topic || topic}
ANGLE: ${topic.angle || "unique contrarian take"}
HOOK TO BUILD ON: ${topic.hook || ""}
DATA TO WEAVE IN: ${topic.data_point || ""}

WRITE FOR: ${names}

WHAT MAKES A POST VIRAL (follow these patterns):
1. PATTERN INTERRUPT OPENING — The first line must make someone stop mid-scroll. Use: a bold claim, a surprising number, a "wrong" statement you then correct, or a micro-story opening ("Last Tuesday, I got a DM that changed how I think about...")
2. TENSION AND PAYOFF — Create curiosity in the first 2 lines that only gets resolved later. Make them click "see more."
3. SPECIFICITY — Replace every vague word with a specific one. Not "a lot of companies" but "73% of YC batch S24 startups". Not "recently" but "last Wednesday at 2am."
4. PERSONAL STAKE — The reader should feel ${profile.name || "the creator"} has skin in the game. Include a first-person moment, a mistake made, a lesson learned the hard way.
5. ONE BIG IDEA — Each post drives exactly ONE insight. Not a list. Not "5 tips." One clear, memorable takeaway that changes how someone thinks.
6. STICKY ENDING — End with a question that people genuinely want to answer from their own experience. Or a one-liner so good people screenshot it.

VOICE: Write like a sharp founder texting a smart friend — not like a marketer writing copy. Raw, real, opinionated. Every sentence should feel like ${profile.name || "the creator"} actually typed it at midnight because they couldn't stop thinking about it.

FORMAT:
- LinkedIn: 1500-2200 chars. Short paragraphs (1-2 sentences each), separated by blank lines. NO hashtags in the body — put 3-5 at the very end after a blank line.
- Twitter/X: Under 280 chars. Every single word must earn its place. Razor sharp.
- Instagram: 800-1500 chars. Warm but punchy. Emojis as dividers not decoration. End with strong CTA + 5-8 hashtags.
- Facebook: 500-1200 chars. Conversational. Open with a question. Make it shareable.

Respond ONLY in valid JSON. No markdown, no backticks, nothing outside the JSON:
{"posts":[{"platform":"platform_name","content":"the full post exactly as it should be published, with \\n for line breaks","hashtags":["tag1","tag2"],"creative_text":"THE single most screenshot-worthy line from this post — bold, quotable, under 80 chars"}]}`);
    return parseJ(raw);
  };

  // ─── CREATIVE GENERATION ───────────────────────────────
  const makeCreative = (postId, text, platform) => ({
    id: gid(), postId, template: pick(CREATIVE_TEMPLATES).id, palette: pick(PALETTES).id,
    text: (text || "").replace(/^["'\u201C\u201D]|["'\u201C\u201D]$/g, "").slice(0, 120),
    size: platform === "instagram" ? "square" : "landscape",
  });

  const downloadCreative = (config) => {
    const canvas = document.createElement("canvas");
    const pal = PALETTES.find(p => p.id === config.palette) || PALETTES[0];
    const [w, h] = CR_SIZES[config.size || "square"];
    const post = [...queue, ...drafts, ...posted].find(p => p.id === config.postId);
    const dataUrl = generateCreativeCanvas(canvas, { width: w, height: h, template: config.template, palette: pal, text: config.text || "", authorName: profile.name, authorTitle: profile.title, handle: getHandle(post?.platform || "linkedin") });
    const link = document.createElement("a"); link.download = `creative-${config.id}.png`; link.href = dataUrl; link.click();
  };

  // ─── AUTOPILOT ─────────────────────────────────────────
  const runAutopilot = async () => {
    setAutopilotRunning(true); setErrorMsg(null);
    try {
      // Step 1: Research
      setProgress({ step: "Researching trends", pct: 10, detail: `Scanning ${profile.industry || "your"} landscape...` });
      let currentResearch = research;
      if (research.length === 0) { await runResearch(); try { const d = await window.storage.get(SK); if (d?.value) currentResearch = JSON.parse(d.value).research || []; } catch {} }
      if (currentResearch.length === 0) { notify("No research data — try running research first", "error"); setAutopilotRunning(false); setProgress({ step: "", pct: 0, detail: "" }); return; }

      // Step 2: Pick the top trend and generate 1 post per active platform
      const topTrend = currentResearch[0]; // highest virality score (already sorted)
      const plats = activePlats;
      setProgress({ step: "Writing posts", pct: 40, detail: `"${(topTrend.topic || "").slice(0, 50)}..."` });

      const newQueue = [...queue]; const newCreatives = [...creatives];
      const now = new Date(); const tmrw = new Date(now); tmrw.setDate(now.getDate() + 1); tmrw.setHours(9, 0, 0, 0);

      const result = await generatePost(topTrend, plats, (profile.pillars || DEFAULT_PILLARS)[0]?.label || "Expertise");
      if (!result?.posts) {
        setErrorMsg("Post generation returned empty. The AI may have wrapped its response in markdown. Try again.");
        notify("Post generation failed — try again", "error");
      }
      if (result?.posts) {
        for (let i = 0; i < result.posts.length; i++) {
          const post = result.posts[i];
          const pk = Object.keys(PLATFORMS).find(k => PLATFORMS[k].name.toLowerCase().includes(post.platform?.toLowerCase())) || plats[i] || plats[0];
          // Skip if we already have a post for this platform from this batch
          if (newQueue.some(q => q.platform === pk && q.topic === topTrend.topic)) continue;
          const postId = gid();
          const best = PLATFORMS[pk].bestTimes[Math.floor(Math.random() * PLATFORMS[pk].bestTimes.length)];
          const [h, m] = best.split(":").map(Number);
          const schedDate = new Date(tmrw); schedDate.setHours(h, m, 0, 0);
          newQueue.push({ id: postId, content: post.content + (post.hashtags?.length ? "\n\n" + post.hashtags.map(t => `#${t}`).join(" ") : ""), platform: pk, platforms: [pk], pillar: (profile.pillars || DEFAULT_PILLARS)[0]?.id, topic: topTrend.topic, scheduledFor: schedDate.getTime() + (i * 3600000), status: "queued", createdAt: Date.now() });
          newCreatives.push(makeCreative(postId, post.creative_text || topTrend.creative_text || post.content.split("\n")[0].slice(0, 120), pk));
        }
      }

      setProgress({ step: "Saving", pct: 85, detail: "Finalizing..." });
      setQueue(newQueue); setCreatives(newCreatives); save(newQueue, posted, drafts, currentResearch, newCreatives);

      if (sbClient?.connected) { setProgress({ step: "Syncing to Supabase", pct: 92, detail: "Pushing to database..." }); await syncToSupabase(newQueue.filter(q => !q.supabaseId)); save(newQueue, posted, drafts, currentResearch, newCreatives); }

      const newCount = newQueue.length - queue.length;
      setProgress({ step: "Done", pct: 100, detail: `${newCount} posts ready for review` });
      notify(`${newCount} posts generated — 1 per platform`);
      setTimeout(() => setProgress({ step: "", pct: 0, detail: "" }), 3000);
    } catch (e) { notify("Autopilot error: " + e.message, "error"); setErrorMsg(e.message); }
    setAutopilotRunning(false);
  };

  const genFromTopic = async (topic) => {
    setGenerating(true); setErrorMsg(null);
    try {
      const result = await generatePost(topic, activePlats, "thought_leadership");
      if (result?.posts) {
        const nd = [...drafts]; const nc = [...creatives];
        for (const p of result.posts) {
          const pk = Object.keys(PLATFORMS).find(k => PLATFORMS[k].name.toLowerCase().includes(p.platform?.toLowerCase())) || "linkedin";
          const postId = gid();
          nd.push({ id: postId, content: p.content + (p.hashtags?.length ? "\n\n" + p.hashtags.map(h => `#${h}`).join(" ") : ""), platform: pk, platforms: [pk], topic: topic.topic || "Manual", createdAt: Date.now(), updatedAt: Date.now() });
          nc.push(makeCreative(postId, p.creative_text || topic.creative_text || p.content.split("\n")[0].slice(0, 120), pk));
        }
        setDrafts(nd); setCreatives(nc); save(queue, posted, nd, research, nc); notify(`Generated ${result.posts.length} drafts`);
      }
    } catch (e) { notify("Generation failed: " + e.message, "error"); setErrorMsg(e.message); }
    setGenerating(false);
  };

  // ─── QUEUE ACTIONS ─────────────────────────────────────
  const approve = async (id) => { const nq = queue.map(q => q.id === id ? { ...q, status: "approved" } : q); setQueue(nq); save(nq, posted, drafts, research, creatives); notify("Approved"); };
  const approveAll = async () => { const nq = queue.map(q => q.status === "queued" ? { ...q, status: "approved" } : q); setQueue(nq); save(nq, posted, drafts, research, creatives); notify(`Approved ${nq.filter(q => q.status === "approved").length} posts`); };
  const reject = async (id) => { const nq = queue.filter(q => q.id !== id); const nc = creatives.filter(c => c.postId !== id); setQueue(nq); setCreatives(nc); save(nq, posted, drafts, research, nc); notify("Removed"); };
  const markPosted = async (id) => { const item = queue.find(q => q.id === id); if (!item) return; const np = [...posted, { ...item, status: "posted", postedAt: Date.now() }]; const nq = queue.filter(q => q.id !== id); setQueue(nq); setPosted(np); save(nq, np, drafts, research, creatives); notify("Marked as posted"); };
  const editPost = (item) => { setEditItem(item); setEditContent(item.content); };
  const saveEdit = () => { if (!editItem) return; const nq = queue.map(q => q.id === editItem.id ? { ...q, content: editContent } : q); const nd = drafts.map(d => d.id === editItem.id ? { ...d, content: editContent, updatedAt: Date.now() } : d); setQueue(nq); setDrafts(nd); save(nq, posted, nd, research, creatives); setEditItem(null); notify("Updated"); };
  const draftToQueue = (draft) => { const best = PLATFORMS[draft.platform || "linkedin"].bestTimes[0]; const tmrw = new Date(); tmrw.setDate(tmrw.getDate() + 1); const [h, m] = best.split(":").map(Number); tmrw.setHours(h, m, 0, 0); const nq = [...queue, { ...draft, scheduledFor: tmrw.getTime(), status: "queued" }]; const nd = drafts.filter(d => d.id !== draft.id); setQueue(nq); setDrafts(nd); save(nq, posted, nd, research, creatives); notify("Moved to queue"); };
  const clearAll = () => { setQueue([]); setPosted([]); setDrafts([]); setResearch([]); setCreatives([]); save([], [], [], [], []); notify("Cleared"); };

  // ─── CALENDAR ──────────────────────────────────────────
  const weekDays = (() => { const now = new Date(); const s = new Date(now); s.setDate(s.getDate() - s.getDay() + 1 + calWeek * 7); return Array.from({ length: 7 }, (_, i) => { const d = new Date(s); d.setDate(d.getDate() + i); return d; }); })();
  const dayItems = (date) => { const s = new Date(date).setHours(0, 0, 0, 0), e = new Date(date).setHours(23, 59, 59, 999); return [...queue, ...posted].filter(p => p.scheduledFor >= s && p.scheduledFor <= e); };
  const stats = { queued: queue.filter(q => q.status === "queued").length, approved: queue.filter(q => q.status === "approved").length, posted: posted.length, drafts: drafts.length, creatives: creatives.length };
  const connectedCount = Object.values(connections).filter(c => c.connected).length;

  // ─── STYLES ────────────────────────────────────────────
  const btn = { display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 6, padding: "8px 16px", borderRadius: 8, fontSize: 13, fontWeight: 600, cursor: "pointer", transition: "all .15s", border: "1px solid transparent", fontFamily: "inherit", color: "var(--tx-1)" };
  const S = {
    btnPrimary: { ...btn, background: "linear-gradient(135deg,#7c5cfc,#6366f1)", color: "#fff", border: "none", boxShadow: "0 2px 8px rgba(124,92,252,.3)" },
    btnSec: { ...btn, background: "var(--bg-2)", border: "1px solid var(--border)" },
    btnDanger: { ...btn, background: "rgba(239,68,68,.1)", color: "#f87171", border: "1px solid rgba(239,68,68,.2)" },
    btnSuccess: { ...btn, background: "rgba(34,197,94,.1)", color: "#4ade80", border: "1px solid rgba(34,197,94,.2)" },
    card: { background: "var(--bg-1)", borderRadius: 12, border: "1px solid var(--border)", padding: "16px 20px" },
    label: { fontSize: 10, fontWeight: 700, textTransform: "uppercase", letterSpacing: 1.2, color: "var(--tx-3)", marginBottom: 8 },
    input: { width: "100%", padding: "10px 14px", borderRadius: 8, border: "1px solid var(--border)", background: "var(--bg-2)", color: "var(--tx-1)", fontSize: 13, fontFamily: "inherit", outline: "none", boxSizing: "border-box" },
    textarea: { width: "100%", padding: "12px 14px", borderRadius: 8, border: "1px solid var(--border)", background: "var(--bg-2)", color: "var(--tx-1)", fontSize: 13, fontFamily: "inherit", outline: "none", resize: "vertical", minHeight: 100, lineHeight: 1.6, boxSizing: "border-box" },
  };
  const Btn = ({ children, variant = "sec", style: st, ...p }) => {
    const map = { primary: S.btnPrimary, sec: S.btnSec, danger: S.btnDanger, success: S.btnSuccess };
    return <button style={{ ...(map[variant] || S.btnSec), ...st }} {...p}>{children}</button>;
  };
  const Card = ({ children, style: st, ...p }) => <div style={{ ...S.card, ...st }} {...p}>{children}</div>;
  const Ptag = ({ platform }) => <span style={{ display: "inline-flex", alignItems: "center", gap: 4, padding: "3px 10px", borderRadius: 20, fontSize: 10, fontWeight: 700, color: "#fff", background: PLATFORMS[platform]?.color }}>{PLATFORMS[platform]?.icon} {PLATFORMS[platform]?.name}</span>;
  const StatusDot = ({ status }) => {
    const colors = { queued: "var(--amber)", approved: "var(--blue)", posted: "var(--green)", failed: "var(--red)" };
    return <span style={{ display: "inline-flex", alignItems: "center", gap: 5, fontSize: 11, fontWeight: 600, color: colors[status] || "var(--tx-3)" }}><span style={{ width: 7, height: 7, borderRadius: "50%", background: colors[status] || "var(--tx-3)" }} />{status}</span>;
  };

  const API_SERVER = typeof window !== "undefined" && window.location.hostname !== "localhost"
    ? "https://social-agent-u75j.onrender.com" : "http://localhost:3001";
  const userId = profile.name ? profile.name.toLowerCase().replace(/\s+/g, "_") : "default";

  function ConnectCards({ profile, connections, disconnectPlatform, S }) {
    return Object.entries(PLATFORMS).map(([key, plat]) => {
      const conn = connections[key];
      const link = key === "instagram"
        ? `${API_SERVER}/auth/facebook?user_id=${userId}&instagram=true`
        : `${API_SERVER}/auth/${key}?user_id=${userId}`;
      return <Card key={key} style={{ marginBottom: 12, borderLeft: `3px solid ${conn?.connected ? "var(--green)" : plat.color}` }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <Ptag platform={key} />
            {conn?.connected
              ? <span style={{ fontSize: 12, fontWeight: 600, color: "#4ade80" }}>● {conn.handle || "Connected"}</span>
              : <span style={{ fontSize: 12, color: "var(--tx-3)" }}>Not connected</span>}
          </div>
          {conn?.connected
            ? <Btn variant="danger" onClick={() => disconnectPlatform(key)} style={{ fontSize: 11, padding: "5px 14px" }}>Disconnect</Btn>
            : null}
        </div>
        {!conn?.connected && <a href={link} rel="noopener" style={{ display: "block", marginTop: 12, padding: "10px 0", textAlign: "center", background: plat.color, color: "#fff", fontWeight: 700, fontSize: 13, borderRadius: 8, textDecoration: "none", fontFamily: "inherit" }}>
          Connect {plat.name} →
        </a>}
        {key === "instagram" && !conn?.connected && <div style={{ fontSize: 11, color: "var(--tx-3)", marginTop: 6 }}>Connects via your Facebook Page</div>}
      </Card>;
    });
  }

  // ─── RENDER ────────────────────────────────────────────
  return (
    <div style={{ fontFamily: "'Inter','Segoe UI',system-ui,sans-serif", minHeight: "100vh", display: "flex", background: "var(--bg-0)" }}>
      <style>{`@import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500&display=swap');
.sn{padding:10px 12px;border-radius:8px;cursor:pointer;font-size:13px;font-weight:500;border:none;text-align:left;width:100%;font-family:inherit;display:flex;align-items:center;gap:10px;transition:all .15s;color:var(--tx-3);background:transparent}
.sn:hover{color:var(--tx-2);background:var(--bg-2)}
.sn.on{color:var(--tx-1);background:var(--bg-2);font-weight:600}
.bar{height:4px;border-radius:2px;background:var(--bg-3);overflow:hidden;margin:8px 0}
.bar-fill{height:100%;border-radius:2px;background:linear-gradient(90deg,#7c5cfc,#a78bfa);transition:width .5s}
@keyframes fadeIn{from{opacity:0;transform:translateY(-8px)}to{opacity:1;transform:translateY(0)}}
@keyframes pulse{0%,100%{opacity:.3}50%{opacity:.6}}
.skel{height:14px;background:var(--bg-3);border-radius:6px;animation:pulse 1.2s infinite}
input:focus,textarea:focus{border-color:var(--accent)!important;box-shadow:0 0 0 2px rgba(124,92,252,.15)!important}`}</style>

      {notif && <div style={{ position: "fixed", top: 16, right: 16, padding: "10px 18px", borderRadius: 10, fontSize: 13, fontWeight: 600, zIndex: 1000, animation: "fadeIn .2s", background: notif.type === "error" ? "rgba(239,68,68,.15)" : "rgba(34,197,94,.15)", color: notif.type === "error" ? "#fca5a5" : "#86efac", border: `1px solid ${notif.type === "error" ? "rgba(239,68,68,.3)" : "rgba(34,197,94,.3)"}`, backdropFilter: "blur(12px)" }}>{notif.msg}</div>}

      {editItem && <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,.6)", backdropFilter: "blur(4px)", zIndex: 999, display: "flex", alignItems: "center", justifyContent: "center", padding: 20 }} onClick={() => setEditItem(null)}>
        <div style={{ background: "var(--bg-1)", borderRadius: 14, padding: 24, maxWidth: 600, width: "100%", border: "1px solid var(--border)" }} onClick={e => e.stopPropagation()}>
          <h3 style={{ margin: "0 0 14px", fontSize: 16, fontWeight: 700, color: "var(--tx-1)" }}>Edit post</h3>
          <div style={{ display: "flex", gap: 6, marginBottom: 12 }}>{(editItem.platforms || [editItem.platform]).map(p => <Ptag key={p} platform={p} />)}</div>
          <textarea style={{ ...S.textarea, minHeight: 200 }} value={editContent} onChange={e => setEditContent(e.target.value)} />
          <div style={{ display: "flex", gap: 8, marginTop: 14 }}><Btn variant="primary" onClick={saveEdit}>Save</Btn><Btn onClick={() => setEditItem(null)}>Cancel</Btn></div>
        </div>
      </div>}

      {creativeModal && <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,.6)", backdropFilter: "blur(4px)", zIndex: 999, display: "flex", alignItems: "center", justifyContent: "center", padding: 20 }} onClick={() => setCreativeModal(null)}>
        <div style={{ background: "var(--bg-1)", borderRadius: 14, padding: 24, maxWidth: 520, width: "100%", border: "1px solid var(--border)" }} onClick={e => e.stopPropagation()}>
          <h3 style={{ margin: "0 0 14px", fontSize: 16, fontWeight: 700, color: "var(--tx-1)" }}>Creative</h3>
          <CreativeCanvas config={creativeModal} profile={profile} handle={getHandle([...queue, ...drafts, ...posted].find(p => p.id === creativeModal?.postId)?.platform)} />
          <div style={{ display: "flex", gap: 8, marginTop: 12, flexWrap: "wrap" }}>
            <Btn variant="primary" onClick={() => downloadCreative(creativeModal)}>Download PNG</Btn>
            <select value={creativeModal.template} onChange={e => setCreativeModal({ ...creativeModal, template: e.target.value })} style={{ ...S.input, width: "auto" }}>{CREATIVE_TEMPLATES.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}</select>
            <select value={creativeModal.palette} onChange={e => setCreativeModal({ ...creativeModal, palette: e.target.value })} style={{ ...S.input, width: "auto" }}>{PALETTES.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
            <Btn onClick={() => setCreativeModal(null)}>Close</Btn>
          </div>
          <input style={{ ...S.input, marginTop: 10 }} value={creativeModal.text} onChange={e => setCreativeModal({ ...creativeModal, text: e.target.value })} placeholder="Edit text..." />
        </div>
      </div>}

      {/* ONBOARDING */}
      {!profileReady && <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,.7)", backdropFilter: "blur(8px)", zIndex: 1001, display: "flex", alignItems: "center", justifyContent: "center", padding: 20 }}>
        <div style={{ background: "var(--bg-1)", borderRadius: 16, padding: "36px 32px", maxWidth: 480, width: "100%", border: "1px solid var(--border)", boxShadow: "var(--shadow-lg)", animation: "fadeIn .3s" }}>
          <div style={{ textAlign: "center", marginBottom: 24 }}>
            <div style={{ width: 48, height: 48, borderRadius: 12, background: "linear-gradient(135deg,#7c5cfc,#6366f1)", color: "#fff", display: "inline-flex", alignItems: "center", justifyContent: "center", fontWeight: 700, fontSize: 16, fontFamily: "'JetBrains Mono',monospace", marginBottom: 12 }}>SA</div>
            <h2 style={{ fontSize: 22, fontWeight: 700, margin: "0 0 6px", color: "var(--tx-1)" }}>Welcome to Social Agent</h2>
            <p style={{ fontSize: 13, color: "var(--tx-3)", margin: 0, lineHeight: 1.6 }}>Personalized trending content + creatives for your social media.</p>
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <div><div style={S.label}>Your name *</div><input style={S.input} value={profile.name} onChange={e => setProfile({ ...profile, name: e.target.value })} placeholder="Alex Chen" /></div>
            <div style={{ display: "flex", gap: 10 }}>
              <div style={{ flex: 1 }}><div style={S.label}>Title / Role</div><input style={S.input} value={profile.title} onChange={e => setProfile({ ...profile, title: e.target.value })} placeholder="Founder, Marketing Lead" /></div>
              <div style={{ flex: 1 }}><div style={S.label}>Company</div><input style={S.input} value={profile.company} onChange={e => setProfile({ ...profile, company: e.target.value })} placeholder="Optional" /></div>
            </div>
            <div><div style={S.label}>Industry / Niche *</div><input style={S.input} value={profile.industry} onChange={e => setProfile({ ...profile, industry: e.target.value })} placeholder="AI, SaaS, Fintech, Health" /></div>
            <div><div style={S.label}>Topics *</div><input style={S.input} value={profile.topics} onChange={e => setProfile({ ...profile, topics: e.target.value })} placeholder="AI trends, startup growth, design thinking..." /></div>
            <div><div style={S.label}>Brand voice</div><textarea style={{ ...S.textarea, minHeight: 70 }} value={profile.brandVoice} onChange={e => setProfile({ ...profile, brandVoice: e.target.value })} placeholder="Direct, data-backed, no fluff. Short punchy sentences." /></div>
            <Btn variant="primary" onClick={() => { if (profile.name && profile.industry && profile.topics) saveProfile(profile); else notify("Fill in name, industry, and topics", "error"); }} style={{ width: "100%", padding: 12, fontSize: 14, marginTop: 4 }}>Get started</Btn>
          </div>
        </div>
      </div>}

      {/* SIDEBAR */}
      <div style={{ width: 200, minWidth: 200, background: "var(--bg-1)", padding: "16px 10px", display: "flex", flexDirection: "column", gap: 2, borderRight: "1px solid var(--border)" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "4px 8px", marginBottom: 20 }}>
          <div style={{ width: 32, height: 32, borderRadius: 8, background: "linear-gradient(135deg,#7c5cfc,#6366f1)", color: "#fff", display: "flex", alignItems: "center", justifyContent: "center", fontWeight: 700, fontSize: 12, fontFamily: "'JetBrains Mono',monospace" }}>SA</div>
          <div>
            <div style={{ fontWeight: 700, fontSize: 13, color: "var(--tx-1)", lineHeight: 1.2 }}>Social Agent</div>
            <div style={{ fontSize: 10, color: "var(--tx-3)" }}>{connectedCount > 0 ? `${connectedCount} linked` : "No accounts"}</div>
          </div>
        </div>
        {[
          { id: "command", label: "Dashboard", icon: "⌘" },
          { id: "research", label: "Research", icon: "◉", count: research.length },
          { id: "queue", label: "Queue", icon: "▸", count: stats.queued + stats.approved },
          { id: "creatives", label: "Creatives", icon: "◆", count: stats.creatives },
          { id: "calendar", label: "Calendar", icon: "▦" },
          { id: "drafts", label: "Drafts", icon: "◇", count: stats.drafts },
          { id: "history", label: "Posted", icon: "✓", count: stats.posted },
          { id: "connections", label: "Accounts", icon: "⚡", count: connectedCount },
          { id: "settings", label: "Settings", icon: "⚙" },
        ].map(item => (
          <button key={item.id} onClick={() => setView(item.id)} className={`sn ${view === item.id ? "on" : ""}`}>
            <span style={{ fontSize: 13, width: 18, textAlign: "center", opacity: .7 }}>{item.icon}</span>
            <span style={{ flex: 1 }}>{item.label}</span>
            {item.count > 0 && <span style={{ fontSize: 10, background: "var(--bg-3)", padding: "2px 7px", borderRadius: 8, color: "var(--tx-2)", fontFamily: "'JetBrains Mono',monospace" }}>{item.count}</span>}
          </button>
        ))}
      </div>

      {/* MAIN */}
      <div style={{ flex: 1, padding: "24px 32px", overflowY: "auto", minWidth: 0 }}>

        {/* DASHBOARD */}
        {view === "command" && <div style={{ maxWidth: 880, margin: "0 auto" }}>
          <h2 style={{ fontSize: 22, fontWeight: 700, margin: "0 0 4px", color: "var(--tx-1)" }}>Hey{profile.name ? `, ${profile.name.split(" ")[0]}` : ""}</h2>
          <p style={{ fontSize: 13, color: "var(--tx-3)", margin: "0 0 24px" }}>Research trends → generate posts + creatives → publish everywhere.</p>

          <div style={{ display: "grid", gridTemplateColumns: "repeat(5,1fr)", gap: 10, marginBottom: 24 }}>
            {[{ n: stats.queued, l: "Queued", c: "#a78bfa" }, { n: stats.approved, l: "Approved", c: "#60a5fa" }, { n: stats.posted, l: "Posted", c: "#4ade80" }, { n: stats.drafts, l: "Drafts", c: "#c084fc" }, { n: stats.creatives, l: "Creatives", c: "#fbbf24" }].map((m, i) =>
              <div key={i} style={{ background: "var(--bg-1)", borderRadius: 10, padding: "16px 16px 14px", border: "1px solid var(--border)" }}>
                <div style={{ fontSize: 30, fontWeight: 700, color: m.c, fontFamily: "'JetBrains Mono',monospace", lineHeight: 1 }}>{m.n}</div>
                <div style={{ fontSize: 11, color: "var(--tx-3)", marginTop: 6, fontWeight: 600 }}>{m.l}</div>
              </div>
            )}
          </div>

          <Card style={{ marginBottom: 20, borderLeft: "3px solid var(--accent)" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 16, marginBottom: 12 }}>
              <div>
                <div style={{ fontWeight: 700, fontSize: 16, color: "var(--tx-1)", marginBottom: 4 }}>Autopilot</div>
                <div style={{ fontSize: 12, color: "var(--tx-3)", lineHeight: 1.5 }}>Research → AI content + creatives → scheduling → publish</div>
              </div>
              <Btn variant="primary" onClick={runAutopilot} disabled={autopilotRunning} style={{ whiteSpace: "nowrap", padding: "10px 22px", fontSize: 14, opacity: autopilotRunning ? .6 : 1 }}>
                {autopilotRunning ? "Running..." : "Launch autopilot"}
              </Btn>
            </div>
            {(autopilotRunning || progress.pct > 0) && <div>
              <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 4 }}>
                <span style={{ fontSize: 12, fontWeight: 600, color: "var(--tx-2)" }}>{progress.step}</span>
                <span style={{ fontSize: 11, color: "var(--tx-3)", fontFamily: "'JetBrains Mono',monospace" }}>{progress.pct}%</span>
              </div>
              <div className="bar"><div className="bar-fill" style={{ width: `${progress.pct}%` }} /></div>
              <div style={{ fontSize: 11, color: "var(--tx-3)", marginTop: 4 }}>{progress.detail}</div>
            </div>}
            <div style={{ display: "flex", gap: 6, marginTop: 12, flexWrap: "wrap" }}>
              {Object.entries(PLATFORMS).map(([k, p]) => (
                <button key={k} onClick={() => togglePlat(k)} style={{ padding: "5px 12px", borderRadius: 20, fontSize: 11, fontWeight: 600, cursor: "pointer", border: "none", fontFamily: "inherit", transition: "all .15s", background: activePlats.includes(k) ? p.color : "var(--bg-3)", color: activePlats.includes(k) ? "#fff" : "var(--tx-3)" }}>{p.icon} {p.name}</button>
              ))}
            </div>
          </Card>

          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 10, marginBottom: 24 }}>
            {[{ v: "research", t: "Research", d: "Find trending topics", c: research.length ? `${research.length} found` : null, cc: "#a78bfa" },
              { v: "creatives", t: "Creatives", d: "Visual cards for posts", c: creatives.length ? `${creatives.length} created` : null, cc: "#fbbf24" },
              { v: "connections", t: "Accounts", d: "Link social platforms", c: connectedCount ? `${connectedCount} linked` : "Not linked", cc: connectedCount ? "#4ade80" : "var(--tx-3)" }
            ].map((item, i) => (
              <Card key={i} style={{ cursor: "pointer", transition: "border-color .15s" }} onClick={() => setView(item.v)}>
                <div style={{ fontWeight: 600, fontSize: 14, color: "var(--tx-1)", marginBottom: 4 }}>{item.t}</div>
                <div style={{ fontSize: 12, color: "var(--tx-3)" }}>{item.d}</div>
                {item.c && <div style={{ marginTop: 8, fontSize: 11, color: item.cc, fontWeight: 600 }}>{item.c}</div>}
              </Card>
            ))}
          </div>

          <div style={S.label}>Content pillars</div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill,minmax(150px,1fr))", gap: 8 }}>
            {(profile.pillars || DEFAULT_PILLARS).map(p => (
              <Card key={p.id} style={{ padding: "12px 14px" }}>
                <div style={{ fontWeight: 600, fontSize: 13, color: "var(--tx-1)", marginBottom: 2 }}>{p.emoji} {p.label}</div>
                <div style={{ fontSize: 11, color: "var(--tx-3)" }}>{p.desc}</div>
              </Card>
            ))}
          </div>
        </div>}

        {/* RESEARCH */}
        {view === "research" && <div style={{ maxWidth: 760, margin: "0 auto" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 24 }}>
            <div><h2 style={{ fontSize: 20, fontWeight: 700, color: "var(--tx-1)", margin: "0 0 4px" }}>Trend Research</h2>
              <p style={{ fontSize: 13, color: "var(--tx-3)", margin: 0 }}>AI-powered trend scanning for {profile.industry || "your niche"}</p></div>
            <Btn variant="primary" onClick={runResearch} disabled={researching}>{researching ? "Scanning..." : "Run research"}</Btn>
          </div>

          {errorMsg && <div style={{ background: "rgba(239,68,68,.1)", border: "1px solid rgba(239,68,68,.2)", borderRadius: 8, padding: "12px 16px", marginBottom: 16, fontSize: 12, color: "#fca5a5", lineHeight: 1.5, wordBreak: "break-word" }}>
            <strong>Error:</strong> {errorMsg}
            <button onClick={() => setErrorMsg(null)} style={{ float: "right", background: "none", border: "none", color: "#fca5a5", cursor: "pointer", fontSize: 14 }}>×</button>
          </div>}

          {researching && <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>{[90, 75, 60, 45].map((w, i) => <div key={i} className="skel" style={{ width: `${w}%`, animationDelay: `${i * .15}s` }} />)}</div>}
          {!researching && research.length === 0 && !errorMsg && <Card style={{ textAlign: "center", padding: 40, color: "var(--tx-3)" }}><div style={{ fontSize: 24, marginBottom: 8, opacity: .5 }}>◉</div><p style={{ margin: 0 }}>Hit "Run research" to discover trending topics</p></Card>}

          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            {research.map((t, i) => (
              <Card key={i} style={{ borderLeft: `3px solid ${t.virality_score >= 7 ? "var(--green)" : t.virality_score >= 4 ? "var(--amber)" : "var(--border)"}` }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 6 }}>
                  <div style={{ fontWeight: 600, fontSize: 14, color: "var(--tx-1)", flex: 1 }}>{t.topic}</div>
                  <span style={{ fontSize: 11, fontWeight: 700, padding: "2px 8px", borderRadius: 8, marginLeft: 8, fontFamily: "'JetBrains Mono',monospace", background: t.virality_score >= 7 ? "rgba(34,197,94,.15)" : "rgba(245,158,11,.15)", color: t.virality_score >= 7 ? "#4ade80" : "#fbbf24" }}>{t.virality_score}/10</span>
                </div>
                <div style={{ fontSize: 12, color: "var(--tx-2)", marginBottom: 6, lineHeight: 1.5 }}>{t.angle}</div>
                {t.hook && <div style={{ fontSize: 12, fontStyle: "italic", color: "var(--tx-2)", marginBottom: 6 }}>"{t.hook}"</div>}
                {t.data_point && <div style={{ fontSize: 11, color: "var(--accent-light)", marginBottom: 8, background: "var(--accent-dim)", padding: "4px 10px", borderRadius: 6, display: "inline-block" }}>{t.data_point}</div>}
                <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                  <Btn onClick={() => genFromTopic(t)} disabled={generating} style={{ fontSize: 11, padding: "5px 12px" }}>{generating ? "Generating..." : "Generate posts"}</Btn>
                  {t.source && <span style={{ fontSize: 10, color: "var(--tx-3)" }}>via {t.source}</span>}
                </div>
              </Card>
            ))}
          </div>
        </div>}

        {/* QUEUE */}
        {view === "queue" && <div style={{ maxWidth: 760, margin: "0 auto" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 24 }}>
            <div><h2 style={{ fontSize: 20, fontWeight: 700, color: "var(--tx-1)", margin: "0 0 4px" }}>Content Queue</h2>
              <p style={{ fontSize: 13, color: "var(--tx-3)", margin: 0 }}>Review, approve, and publish</p></div>
            <div style={{ display: "flex", gap: 8 }}>
              {sbClient?.connected && <Btn onClick={pullFromSupabase} disabled={syncing} style={{ fontSize: 11 }}>{syncing ? "Syncing..." : "Pull DB"}</Btn>}
              {stats.queued > 0 && <Btn variant="primary" onClick={approveAll} style={{ fontSize: 12 }}>Approve all ({stats.queued})</Btn>}
            </div>
          </div>
          {queue.length === 0 ? <Card style={{ textAlign: "center", padding: 40, color: "var(--tx-3)" }}><p style={{ margin: 0 }}>Queue empty — run autopilot to fill it</p></Card> :
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              {queue.sort((a, b) => a.scheduledFor - b.scheduledFor).map(item => {
                const cr = creatives.find(c => c.postId === item.id);
                return <Card key={item.id}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 8 }}>
                    <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
                      {(item.platforms || [item.platform]).map(p => <Ptag key={p} platform={p} />)} <StatusDot status={item.status} />
                    </div>
                    <span style={{ fontSize: 11, color: "var(--tx-3)", flexShrink: 0 }}>{fday(item.scheduledFor)} {fd(item.scheduledFor)} {ft(item.scheduledFor)}</span>
                  </div>
                  <div style={{ display: "flex", gap: 14 }}>
                    <div style={{ flex: 1 }}>
                      {item.topic && <div style={{ fontSize: 11, color: "var(--accent-light)", marginBottom: 6 }}>{item.topic}</div>}
                      <p style={{ fontSize: 13, lineHeight: 1.6, margin: "0 0 10px", color: "var(--tx-2)", whiteSpace: "pre-wrap", overflow: "hidden", textOverflow: "ellipsis", display: "-webkit-box", WebkitLineClamp: 4, WebkitBoxOrient: "vertical" }}>{item.content}</p>
                    </div>
                    {cr && <div style={{ width: 110, flexShrink: 0, cursor: "pointer" }} onClick={() => setCreativeModal(cr)}>
                      <CreativeCanvas config={cr} profile={profile} handle={getHandle(item.platform)} style={{ borderRadius: 6 }} />
                    </div>}
                  </div>
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                    {item.status === "queued" && <Btn variant="success" onClick={() => approve(item.id)} style={{ fontSize: 11, padding: "5px 12px" }}>Approve</Btn>}
                    <Btn onClick={() => editPost(item)} style={{ fontSize: 11, padding: "5px 12px" }}>Edit</Btn>
                    {item.status === "approved" && <Btn variant="primary" onClick={() => markPosted(item.id)} style={{ fontSize: 11, padding: "5px 12px" }}>Mark posted</Btn>}
                    <Btn variant="danger" onClick={() => reject(item.id)} style={{ fontSize: 11, padding: "5px 12px" }}>Remove</Btn>
                  </div>
                </Card>;
              })}
            </div>}
        </div>}

        {/* CREATIVES */}
        {view === "creatives" && <div style={{ maxWidth: 880, margin: "0 auto" }}>
          <h2 style={{ fontSize: 20, fontWeight: 700, color: "var(--tx-1)", margin: "0 0 4px" }}>Creatives Studio</h2>
          <p style={{ fontSize: 13, color: "var(--tx-3)", margin: "0 0 24px" }}>Visual cards auto-generated for every post. Click to customize.</p>
          <Card style={{ marginBottom: 20, borderLeft: "3px solid var(--amber)" }}>
            <div style={{ fontWeight: 600, fontSize: 14, color: "var(--tx-1)", marginBottom: 10 }}>Create custom creative</div>
            <div style={{ display: "flex", gap: 14 }}>
              <div style={{ flex: 1 }}>
                <input style={{ ...S.input, marginBottom: 8 }} value={crText} onChange={e => setCrText(e.target.value)} placeholder="Your headline or quote..." />
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                  <select value={crTemplate} onChange={e => setCrTemplate(e.target.value)} style={{ ...S.input, width: "auto" }}>{CREATIVE_TEMPLATES.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}</select>
                  <select value={crPalette} onChange={e => setCrPalette(e.target.value)} style={{ ...S.input, width: "auto" }}>{PALETTES.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
                  <select value={crSize} onChange={e => setCrSize(e.target.value)} style={{ ...S.input, width: "auto" }}><option value="square">Square</option><option value="landscape">Landscape</option><option value="portrait">Portrait</option></select>
                  <Btn variant="primary" onClick={() => { if (!crText) return; const nc = [...creatives, { id: gid(), postId: null, template: crTemplate, palette: crPalette, text: crText, size: crSize }]; setCreatives(nc); save(queue, posted, drafts, research, nc); setCrText(""); notify("Created"); }}>Create</Btn>
                </div>
              </div>
              {crText && <div style={{ width: 150, flexShrink: 0 }}><CreativeCanvas config={{ template: crTemplate, palette: crPalette, text: crText, size: crSize }} profile={profile} handle={getHandle("linkedin")} /></div>}
            </div>
          </Card>
          {creatives.length === 0 ? <Card style={{ textAlign: "center", padding: 40, color: "var(--tx-3)" }}><p style={{ margin: 0 }}>Run autopilot to auto-generate creatives</p></Card> :
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill,minmax(200px,1fr))", gap: 10 }}>
              {creatives.map(cr => {
                const lp = [...queue, ...drafts, ...posted].find(p => p.id === cr.postId);
                return <Card key={cr.id} style={{ padding: 8, cursor: "pointer" }} onClick={() => setCreativeModal(cr)}>
                  <CreativeCanvas config={cr} profile={profile} handle={getHandle(lp?.platform)} style={{ marginBottom: 6 }} />
                  <div style={{ fontSize: 11, color: "var(--tx-2)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{cr.text}</div>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 4 }}>
                    <span style={{ fontSize: 9, color: "var(--tx-3)", textTransform: "uppercase" }}>{cr.template}</span>
                    <Btn variant="danger" onClick={(e) => { e.stopPropagation(); const nc = creatives.filter(c => c.id !== cr.id); setCreatives(nc); save(queue, posted, drafts, research, nc); }} style={{ fontSize: 9, padding: "2px 6px" }}>×</Btn>
                  </div>
                </Card>;
              })}
            </div>}
        </div>}

        {/* CALENDAR */}
        {view === "calendar" && <div style={{ maxWidth: 920, margin: "0 auto" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 24 }}>
            <h2 style={{ fontSize: 20, fontWeight: 700, color: "var(--tx-1)", margin: 0 }}>Calendar</h2>
            <div style={{ display: "flex", gap: 6 }}><Btn onClick={() => setCalWeek(w => w - 1)}>←</Btn><Btn onClick={() => setCalWeek(0)}>Today</Btn><Btn onClick={() => setCalWeek(w => w + 1)}>→</Btn></div>
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(7,minmax(0,1fr))", gap: 6 }}>
            {weekDays.map((day, i) => {
              const items = dayItems(day); const today = new Date().toDateString() === day.toDateString();
              return <div key={i} style={{ minHeight: 160 }}>
                <div style={{ textAlign: "center", padding: "6px 0", marginBottom: 6 }}>
                  <div style={{ fontSize: 10, color: "var(--tx-3)", fontWeight: 600, textTransform: "uppercase" }}>{day.toLocaleDateString("en-US", { weekday: "short" })}</div>
                  <div style={{ fontSize: 16, fontWeight: 700, color: today ? "var(--accent)" : "var(--tx-1)", background: today ? "var(--accent-dim)" : "transparent", width: 28, height: 28, borderRadius: "50%", display: "inline-flex", alignItems: "center", justifyContent: "center" }}>{day.getDate()}</div>
                </div>
                <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                  {items.map(item => (
                    <Card key={item.id} style={{ padding: "6px 8px", cursor: "pointer" }} onClick={() => editPost(item)}>
                      <div style={{ display: "flex", gap: 3, marginBottom: 3 }}>{(item.platforms || [item.platform]).map(p => <span key={p} style={{ fontSize: 8, padding: "1px 4px", borderRadius: 4, background: PLATFORMS[p]?.color, color: "#fff", fontWeight: 700 }}>{PLATFORMS[p]?.icon}</span>)}</div>
                      <p style={{ fontSize: 9, lineHeight: 1.3, color: "var(--tx-3)", margin: 0, overflow: "hidden", textOverflow: "ellipsis", display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical" }}>{item.content}</p>
                    </Card>
                  ))}
                </div>
              </div>;
            })}
          </div>
        </div>}

        {/* DRAFTS */}
        {view === "drafts" && <div style={{ maxWidth: 700, margin: "0 auto" }}>
          <h2 style={{ fontSize: 20, fontWeight: 700, color: "var(--tx-1)", margin: "0 0 24px" }}>Drafts ({drafts.length})</h2>
          {drafts.length === 0 ? <Card style={{ textAlign: "center", padding: 40, color: "var(--tx-3)" }}><p style={{ margin: 0 }}>Generate posts from research to create drafts</p></Card> :
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              {drafts.sort((a, b) => b.updatedAt - a.updatedAt).map(d => (
                <Card key={d.id}>
                  <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 8 }}>
                    <div style={{ display: "flex", gap: 6 }}>{(d.platforms || [d.platform]).map(p => <Ptag key={p} platform={p} />)}</div>
                    <span style={{ fontSize: 11, color: "var(--tx-3)" }}>{fd(d.updatedAt)}</span>
                  </div>
                  <p style={{ fontSize: 13, lineHeight: 1.6, margin: "0 0 10px", color: "var(--tx-2)", whiteSpace: "pre-wrap", overflow: "hidden", textOverflow: "ellipsis", display: "-webkit-box", WebkitLineClamp: 3, WebkitBoxOrient: "vertical" }}>{d.content}</p>
                  <div style={{ display: "flex", gap: 6 }}>
                    <Btn variant="primary" onClick={() => draftToQueue(d)} style={{ fontSize: 11, padding: "5px 12px" }}>To queue</Btn>
                    <Btn onClick={() => editPost(d)} style={{ fontSize: 11, padding: "5px 12px" }}>Edit</Btn>
                    <Btn variant="danger" onClick={() => { const nd = drafts.filter(x => x.id !== d.id); setDrafts(nd); save(queue, posted, nd, research, creatives); }} style={{ fontSize: 11, padding: "5px 12px" }}>Delete</Btn>
                  </div>
                </Card>
              ))}
            </div>}
        </div>}

        {/* POSTED */}
        {view === "history" && <div style={{ maxWidth: 700, margin: "0 auto" }}>
          <h2 style={{ fontSize: 20, fontWeight: 700, color: "var(--tx-1)", margin: "0 0 24px" }}>Posted ({posted.length})</h2>
          {posted.length === 0 ? <Card style={{ textAlign: "center", padding: 40, color: "var(--tx-3)" }}><p style={{ margin: 0 }}>Published posts appear here</p></Card> :
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              {posted.sort((a, b) => (b.postedAt || b.scheduledFor) - (a.postedAt || a.scheduledFor)).map(p => (
                <Card key={p.id}>
                  <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 8 }}>
                    <div style={{ display: "flex", gap: 6 }}>{(p.platforms || [p.platform]).map(pk => <Ptag key={pk} platform={pk} />)}</div>
                    <span style={{ fontSize: 11, color: "var(--tx-3)" }}>{fd(p.postedAt || p.scheduledFor)}</span>
                  </div>
                  <p style={{ fontSize: 13, lineHeight: 1.6, margin: 0, color: "var(--tx-2)", whiteSpace: "pre-wrap", overflow: "hidden", textOverflow: "ellipsis", display: "-webkit-box", WebkitLineClamp: 3, WebkitBoxOrient: "vertical" }}>{p.content}</p>
                </Card>
              ))}
            </div>}
        </div>}

        {/* CONNECTIONS */}
        {view === "connections" && <div style={{ maxWidth: 660, margin: "0 auto" }}>
          <h2 style={{ fontSize: 20, fontWeight: 700, color: "var(--tx-1)", margin: "0 0 4px" }}>Social Accounts</h2>
          <p style={{ fontSize: 13, color: "var(--tx-3)", margin: "0 0 24px" }}>Connect your accounts with one click. We'll handle the rest.</p>

          <ConnectCards profile={profile} connections={connections} disconnectPlatform={disconnectPlatform} S={S} />

          <Card style={{ marginTop: 20, padding: "14px 18px", background: "var(--bg-2)" }}>
            <div style={{ fontSize: 12, color: "var(--tx-3)", lineHeight: 1.6 }}>
              <strong style={{ color: "var(--tx-2)" }}>How it works:</strong> Click "Connect" → login to your social account → grant permission → done. Tokens are securely stored in your database.
            </div>
          </Card>
        </div>}

        {/* SETTINGS */}
        {view === "settings" && <div style={{ maxWidth: 660, margin: "0 auto" }}>
          <h2 style={{ fontSize: 20, fontWeight: 700, color: "var(--tx-1)", margin: "0 0 24px" }}>Settings</h2>

          <Card style={{ marginBottom: 14, borderLeft: `3px solid ${sbStatus === "connected" ? "var(--green)" : "var(--amber)"}` }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 10 }}>
              <span style={{ width: 8, height: 8, borderRadius: "50%", background: sbStatus === "connected" ? "var(--green)" : "var(--amber)" }} />
              <span style={{ fontWeight: 600, fontSize: 14, color: "var(--tx-1)" }}>Supabase</span>
              <span style={{ fontSize: 11, color: "var(--tx-3)", marginLeft: "auto" }}>{sbStatus}</span>
            </div>
            <div style={{ display: "flex", gap: 8, marginBottom: 10, flexWrap: "wrap" }}>
              <input style={{ ...S.input, flex: "1 1 200px" }} placeholder="https://project.supabase.co" value={sbUrl} onChange={e => setSbUrl(e.target.value)} />
              <input style={{ ...S.input, flex: "1 1 200px" }} placeholder="Anon key" type="password" value={sbKey} onChange={e => setSbKey(e.target.value)} />
            </div>
            <div style={{ display: "flex", gap: 6 }}>
              <Btn variant="primary" onClick={connectSupabase} disabled={sbStatus === "connecting"} style={{ opacity: (!sbUrl || !sbKey) ? .4 : 1 }}>{sbStatus === "connecting" ? "Connecting..." : "Connect"}</Btn>
              {sbStatus === "connected" && <Btn onClick={pullFromSupabase} disabled={syncing}>{syncing ? "Syncing..." : "Pull from DB"}</Btn>}
            </div>
          </Card>

          <Card style={{ marginBottom: 14 }}>
            <div style={S.label}>Profile</div>
            <div style={{ display: "flex", gap: 8, marginBottom: 8 }}>
              <input style={{ ...S.input, flex: 1 }} value={profile.name} onChange={e => setProfile({ ...profile, name: e.target.value })} placeholder="Name" />
              <input style={{ ...S.input, flex: 1 }} value={profile.title} onChange={e => setProfile({ ...profile, title: e.target.value })} placeholder="Title" />
            </div>
            <div style={{ display: "flex", gap: 8 }}>
              <input style={{ ...S.input, flex: 1 }} value={profile.company} onChange={e => setProfile({ ...profile, company: e.target.value })} placeholder="Company" />
              <input style={{ ...S.input, flex: 1 }} value={profile.industry} onChange={e => setProfile({ ...profile, industry: e.target.value })} placeholder="Industry" />
            </div>
          </Card>

          <Card style={{ marginBottom: 14 }}>
            <div style={S.label}>Brand voice</div>
            <textarea style={S.textarea} value={profile.brandVoice} onChange={e => setProfile({ ...profile, brandVoice: e.target.value })} placeholder="How should your posts sound?" />
          </Card>

          <Card style={{ marginBottom: 14 }}>
            <div style={S.label}>Research topics</div>
            <textarea style={{ ...S.textarea, minHeight: 70 }} value={profile.topics} onChange={e => setProfile({ ...profile, topics: e.target.value })} placeholder="Comma-separated topics..." />
          </Card>

          <div style={{ display: "flex", gap: 8 }}>
            <Btn variant="primary" onClick={() => { saveProfile(profile); notify("Saved"); }}>Save settings</Btn>
            <Btn variant="danger" onClick={clearAll}>Reset all data</Btn>
          </div>
        </div>}
      </div>
    </div>
  );
}
