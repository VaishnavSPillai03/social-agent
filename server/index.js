import "dotenv/config";
import express from "express";
import cors from "cors";
import crypto from "crypto";
import { createClient } from "@supabase/supabase-js";

const app = express();
app.use(cors({ origin: process.env.FRONTEND_URL || "http://localhost:5173", credentials: true }));
app.use(express.json());

// ─── Supabase (optional — uses in-memory store if not configured) ───
let supabase = null;
const memoryStore = new Map(); // fallback token store

if (process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_KEY) {
  supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY);
  console.log("✓ Supabase connected");
} else {
  console.log("⚠ No Supabase configured — using in-memory token storage (tokens lost on restart)");
}

// ─── Helpers ─────────────────────────────────────────────
const FRONTEND = process.env.FRONTEND_URL || "http://localhost:5173";

// PKCE helpers (required for Twitter)
function generatePKCE() {
  const verifier = crypto.randomBytes(32).toString("base64url");
  const challenge = crypto.createHash("sha256").update(verifier).digest("base64url");
  return { verifier, challenge };
}

// In-memory PKCE store (use Redis in production)
const pkceStore = new Map();

// ─── DB: ensure tables exist ─────────────────────────────
async function initDB() {
  if (!supabase) return;
  const { error } = await supabase.rpc("exec_sql", {
    query: `CREATE TABLE IF NOT EXISTS social_tokens (id UUID DEFAULT gen_random_uuid() PRIMARY KEY, user_id TEXT NOT NULL, platform TEXT NOT NULL, access_token TEXT NOT NULL, refresh_token TEXT, token_expires_at TIMESTAMPTZ, platform_user_id TEXT, platform_username TEXT, extra JSONB DEFAULT '{}', created_at TIMESTAMPTZ DEFAULT now(), updated_at TIMESTAMPTZ DEFAULT now(), UNIQUE(user_id, platform));`,
  });
  if (error) console.log("Table init:", error.message);
}
initDB();

// ─── Save / Get tokens (Supabase or in-memory) ──────────
async function saveToken(userId, platform, data) {
  if (supabase) {
    const { error } = await supabase.from("social_tokens").upsert({ user_id: userId, platform, ...data, updated_at: new Date().toISOString() }, { onConflict: "user_id,platform" });
    if (error) throw new Error(`Failed to save token: ${error.message}`);
  } else {
    memoryStore.set(`${userId}:${platform}`, { user_id: userId, platform, ...data });
  }
  console.log(`✓ Token saved: ${userId} → ${platform}`);
}

async function getToken(userId, platform) {
  if (supabase) {
    const { data } = await supabase.from("social_tokens").select("*").eq("user_id", userId).eq("platform", platform).single();
    return data || null;
  }
  return memoryStore.get(`${userId}:${platform}`) || null;
}

async function getConnections(userId) {
  if (supabase) {
    const { data } = await supabase.from("social_tokens").select("platform, platform_username, created_at").eq("user_id", userId);
    return (data || []).map((t) => ({ platform: t.platform, username: t.platform_username, connectedAt: t.created_at }));
  }
  const results = [];
  for (const [key, val] of memoryStore) {
    if (key.startsWith(`${userId}:`)) results.push({ platform: val.platform, username: val.platform_username, connectedAt: new Date().toISOString() });
  }
  return results;
}

// ═════════════════════════════════════════════════════════
// TWITTER OAuth 2.0 + PKCE
// ═════════════════════════════════════════════════════════
app.get("/auth/twitter", (req, res) => {
  const userId = req.query.user_id;
  if (!userId) return res.status(400).json({ error: "user_id required" });

  const { verifier, challenge } = generatePKCE();
  const state = crypto.randomBytes(16).toString("hex");
  pkceStore.set(state, { verifier, userId });

  const params = new URLSearchParams({
    response_type: "code",
    client_id: process.env.TWITTER_CLIENT_ID,
    redirect_uri: process.env.TWITTER_CALLBACK_URL,
    scope: "tweet.read tweet.write users.read offline.access",
    state,
    code_challenge: challenge,
    code_challenge_method: "S256",
  });
  res.redirect(`https://twitter.com/i/oauth2/authorize?${params}`);
});

app.get("/auth/twitter/callback", async (req, res) => {
  const { code, state } = req.query;
  const stored = pkceStore.get(state);
  if (!stored) return res.status(400).send("Invalid state");
  pkceStore.delete(state);

  try {
    // Exchange code for token
    const basic = Buffer.from(`${process.env.TWITTER_CLIENT_ID}:${process.env.TWITTER_CLIENT_SECRET}`).toString("base64");
    const tokenRes = await fetch("https://api.twitter.com/2/oauth2/token", {
      method: "POST",
      headers: { Authorization: `Basic ${basic}`, "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ code, grant_type: "authorization_code", redirect_uri: process.env.TWITTER_CALLBACK_URL, code_verifier: stored.verifier }),
    });
    const tokens = await tokenRes.json();
    if (!tokens.access_token) throw new Error(JSON.stringify(tokens));

    // Get user info
    const meRes = await fetch("https://api.twitter.com/2/users/me", { headers: { Authorization: `Bearer ${tokens.access_token}` } });
    const me = await meRes.json();

    await saveToken(stored.userId, "twitter", {
      access_token: tokens.access_token,
      refresh_token: tokens.refresh_token || null,
      token_expires_at: tokens.expires_in ? new Date(Date.now() + tokens.expires_in * 1000).toISOString() : null,
      platform_user_id: me.data?.id,
      platform_username: `@${me.data?.username}`,
    });

    res.redirect(`${FRONTEND}?connected=twitter`);
  } catch (e) {
    console.error("Twitter OAuth error:", e);
    res.redirect(`${FRONTEND}?error=twitter_auth_failed`);
  }
});

// ═════════════════════════════════════════════════════════
// LINKEDIN OAuth 2.0
// ═════════════════════════════════════════════════════════
app.get("/auth/linkedin", (req, res) => {
  const userId = req.query.user_id;
  if (!userId) return res.status(400).json({ error: "user_id required" });

  const state = crypto.randomBytes(16).toString("hex");
  pkceStore.set(state, { userId });

  const params = new URLSearchParams({
    response_type: "code",
    client_id: process.env.LINKEDIN_CLIENT_ID,
    redirect_uri: process.env.LINKEDIN_CALLBACK_URL,
    scope: "openid profile w_member_social",
    state,
  });
  res.redirect(`https://www.linkedin.com/oauth/v2/authorization?${params}`);
});

app.get("/auth/linkedin/callback", async (req, res) => {
  const { code, state } = req.query;
  const stored = pkceStore.get(state);
  if (!stored) return res.status(400).send("Invalid state");
  pkceStore.delete(state);

  try {
    const tokenRes = await fetch("https://www.linkedin.com/oauth/v2/accessToken", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: process.env.LINKEDIN_CALLBACK_URL, client_id: process.env.LINKEDIN_CLIENT_ID, client_secret: process.env.LINKEDIN_CLIENT_SECRET }),
    });
    const tokens = await tokenRes.json();
    if (!tokens.access_token) throw new Error(JSON.stringify(tokens));

    // Get user info
    const meRes = await fetch("https://api.linkedin.com/v2/userinfo", { headers: { Authorization: `Bearer ${tokens.access_token}` } });
    const me = await meRes.json();

    await saveToken(stored.userId, "linkedin", {
      access_token: tokens.access_token,
      refresh_token: tokens.refresh_token || null,
      token_expires_at: tokens.expires_in ? new Date(Date.now() + tokens.expires_in * 1000).toISOString() : null,
      platform_user_id: me.sub,
      platform_username: me.name || me.email,
      extra: { author_urn: `urn:li:person:${me.sub}` },
    });

    res.redirect(`${FRONTEND}?connected=linkedin`);
  } catch (e) {
    console.error("LinkedIn OAuth error:", e);
    res.redirect(`${FRONTEND}?error=linkedin_auth_failed`);
  }
});

// ═════════════════════════════════════════════════════════
// FACEBOOK + INSTAGRAM OAuth 2.0
// ═════════════════════════════════════════════════════════
app.get("/auth/facebook", (req, res) => {
  const userId = req.query.user_id;
  const includeInstagram = req.query.instagram === "true";
  if (!userId) return res.status(400).json({ error: "user_id required" });

  const state = crypto.randomBytes(16).toString("hex");
  pkceStore.set(state, { userId, includeInstagram });

  const scopes = ["pages_manage_posts", "pages_read_engagement", "pages_show_list"];
  if (includeInstagram) scopes.push("instagram_basic", "instagram_content_publish");

  const params = new URLSearchParams({
    client_id: process.env.FACEBOOK_APP_ID,
    redirect_uri: process.env.FACEBOOK_CALLBACK_URL,
    scope: scopes.join(","),
    state,
    response_type: "code",
  });
  res.redirect(`https://www.facebook.com/v19.0/dialog/oauth?${params}`);
});

app.get("/auth/facebook/callback", async (req, res) => {
  const { code, state } = req.query;
  const stored = pkceStore.get(state);
  if (!stored) return res.status(400).send("Invalid state");
  pkceStore.delete(state);

  try {
    // Get short-lived token
    const tokenRes = await fetch(`https://graph.facebook.com/v19.0/oauth/access_token?client_id=${process.env.FACEBOOK_APP_ID}&client_secret=${process.env.FACEBOOK_APP_SECRET}&redirect_uri=${encodeURIComponent(process.env.FACEBOOK_CALLBACK_URL)}&code=${code}`);
    const tokens = await tokenRes.json();
    if (!tokens.access_token) throw new Error(JSON.stringify(tokens));

    // Exchange for long-lived token
    const longRes = await fetch(`https://graph.facebook.com/v19.0/oauth/access_token?grant_type=fb_exchange_token&client_id=${process.env.FACEBOOK_APP_ID}&client_secret=${process.env.FACEBOOK_APP_SECRET}&fb_exchange_token=${tokens.access_token}`);
    const longToken = await longRes.json();
    const accessToken = longToken.access_token || tokens.access_token;

    // Get user's pages
    const pagesRes = await fetch(`https://graph.facebook.com/v19.0/me/accounts?access_token=${accessToken}`);
    const pages = await pagesRes.json();
    const page = pages.data?.[0]; // Use first page

    if (page) {
      await saveToken(stored.userId, "facebook", {
        access_token: page.access_token, // Page token
        platform_user_id: page.id,
        platform_username: page.name,
        extra: { page_id: page.id, user_token: accessToken },
      });
    }

    // If Instagram was requested, get IG business account
    if (stored.includeInstagram && page) {
      const igRes = await fetch(`https://graph.facebook.com/v19.0/${page.id}?fields=instagram_business_account&access_token=${page.access_token}`);
      const igData = await igRes.json();
      const igId = igData.instagram_business_account?.id;

      if (igId) {
        const igInfoRes = await fetch(`https://graph.facebook.com/v19.0/${igId}?fields=username&access_token=${page.access_token}`);
        const igInfo = await igInfoRes.json();

        await saveToken(stored.userId, "instagram", {
          access_token: page.access_token,
          platform_user_id: igId,
          platform_username: `@${igInfo.username || "instagram"}`,
          extra: { page_id: page.id },
        });
      }
    }

    res.redirect(`${FRONTEND}?connected=facebook${stored.includeInstagram ? ",instagram" : ""}`);
  } catch (e) {
    console.error("Facebook OAuth error:", e);
    res.redirect(`${FRONTEND}?error=facebook_auth_failed`);
  }
});

// ═════════════════════════════════════════════════════════
// GET /connections — list connected platforms for a user
// ═════════════════════════════════════════════════════════
app.get("/connections/:userId", async (req, res) => {
  try {
    const connections = await getConnections(req.params.userId);
    res.json({ connections });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// ═════════════════════════════════════════════════════════
// POST /publish — publish a post to connected platforms
// ═════════════════════════════════════════════════════════
app.post("/publish", async (req, res) => {
  const { user_id, content, platforms, image_url } = req.body;
  if (!user_id || !content || !platforms?.length) {
    return res.status(400).json({ error: "user_id, content, and platforms[] required" });
  }

  const results = [];

  for (const platform of platforms) {
    const token = await getToken(user_id, platform);
    if (!token) {
      results.push({ platform, success: false, error: "Not connected" });
      continue;
    }

    try {
      if (platform === "twitter") {
        // Refresh token if expired
        let accessToken = token.access_token;
        if (token.token_expires_at && new Date(token.token_expires_at) < new Date() && token.refresh_token) {
          const basic = Buffer.from(`${process.env.TWITTER_CLIENT_ID}:${process.env.TWITTER_CLIENT_SECRET}`).toString("base64");
          const refreshRes = await fetch("https://api.twitter.com/2/oauth2/token", {
            method: "POST",
            headers: { Authorization: `Basic ${basic}`, "Content-Type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: token.refresh_token }),
          });
          const newTokens = await refreshRes.json();
          if (newTokens.access_token) {
            accessToken = newTokens.access_token;
            await saveToken(user_id, "twitter", { access_token: accessToken, refresh_token: newTokens.refresh_token || token.refresh_token, token_expires_at: new Date(Date.now() + (newTokens.expires_in || 7200) * 1000).toISOString() });
          }
        }
        const r = await fetch("https://api.twitter.com/2/tweets", { method: "POST", headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" }, body: JSON.stringify({ text: content }) });
        if (!r.ok) throw new Error(`Twitter ${r.status}: ${await r.text()}`);
        results.push({ platform, success: true, data: await r.json() });

      } else if (platform === "linkedin") {
        const authorUrn = token.extra?.author_urn;
        if (!authorUrn) throw new Error("Missing LinkedIn author URN");
        const r = await fetch("https://api.linkedin.com/v2/ugcPosts", {
          method: "POST",
          headers: { Authorization: `Bearer ${token.access_token}`, "Content-Type": "application/json", "X-Restli-Protocol-Version": "2.0.0" },
          body: JSON.stringify({ author: authorUrn, lifecycleState: "PUBLISHED", specificContent: { "com.linkedin.ugc.ShareContent": { shareCommentary: { text: content }, shareMediaCategory: "NONE" } }, visibility: { "com.linkedin.ugc.MemberNetworkVisibility": "PUBLIC" } }),
        });
        if (!r.ok) throw new Error(`LinkedIn ${r.status}: ${await r.text()}`);
        results.push({ platform, success: true, data: await r.json() });

      } else if (platform === "facebook") {
        const pageId = token.extra?.page_id || token.platform_user_id;
        const r = await fetch(`https://graph.facebook.com/v19.0/${pageId}/feed`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ message: content, access_token: token.access_token }) });
        if (!r.ok) throw new Error(`Facebook ${r.status}: ${await r.text()}`);
        results.push({ platform, success: true, data: await r.json() });

      } else if (platform === "instagram") {
        if (!image_url) throw new Error("Instagram requires image_url");
        const igId = token.platform_user_id;
        // Step 1: Create media container
        const createRes = await fetch(`https://graph.facebook.com/v19.0/${igId}/media`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ caption: content, image_url, access_token: token.access_token }) });
        if (!createRes.ok) throw new Error(`IG media: ${await createRes.text()}`);
        const { id: mediaId } = await createRes.json();
        // Step 2: Publish
        const pubRes = await fetch(`https://graph.facebook.com/v19.0/${igId}/media_publish`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ creation_id: mediaId, access_token: token.access_token }) });
        if (!pubRes.ok) throw new Error(`IG publish: ${await pubRes.text()}`);
        results.push({ platform, success: true, data: await pubRes.json() });
      }
    } catch (e) {
      console.error(`Publish to ${platform} failed:`, e.message);
      results.push({ platform, success: false, error: e.message });
    }
  }

  res.json({ results });
});

// ─── Disconnect ──────────────────────────────────────────
app.delete("/connections/:userId/:platform", async (req, res) => {
  const { userId, platform } = req.params;
  if (supabase) await supabase.from("social_tokens").delete().eq("user_id", userId).eq("platform", platform);
  else memoryStore.delete(`${userId}:${platform}`);
  res.json({ ok: true });
});

// ─── Health check ────────────────────────────────────────
app.get("/health", (req, res) => res.json({ status: "ok" }));

const PORT = process.env.PORT || 3001;
app.listen(PORT, () => console.log(`Server running on http://localhost:${PORT}`));
