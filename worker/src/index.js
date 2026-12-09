// TRMNL Marketplace Plugin — Cloudflare Worker entry point.
// Plugin: Bring! Shopping List for TRMNL

import { fetchShoppingList, bringLogin, fetchListsForUser } from "./bring.js";
import { encrypt, decrypt } from "./crypto.js";
import { generateMarkup } from "./markup.js";
import { installPage, listPickerPage, manageLoginPage, manageSettingsPage } from "./pages.js";
import { helpPage } from "./help.js";
import { ref, logEvent, logError, recordHealth, writePostmortem } from "./observability.js";

const TRMNL_TOKEN_URL = "https://trmnl.com/oauth/token";

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function html(body, status = 200) {
  return new Response(body, {
    status,
    headers: { "Content-Type": "text/html;charset=utf-8" },
  });
}

function utcNow() {
  const d = new Date();
  const mon = d.toLocaleString("en-US", { month: "short", timeZone: "UTC" });
  const day = d.getUTCDate().toString().padStart(2, "0");
  const hh = d.getUTCHours().toString().padStart(2, "0");
  const mm = d.getUTCMinutes().toString().padStart(2, "0");
  return `${mon} ${day}, ${hh}:${mm} UTC`;
}

// A Bring! 401 during sign-in is overwhelmingly an account created with Google
// or Apple, which has no password to give us. Naming that case up front saves
// the user guessing at a password that does not exist.
function loginFailureMessage(e) {
  if ((e.status || 0) === 401) {
    return "Bring! rejected that email and password. If you signed up with Google or Apple, "
      + "your account has no password yet — open the Bring! app, go to Profile, add a password, "
      + "then use it here.";
  }
  if ((e.status || 0) >= 500) {
    return "Bring! is not responding right now. This is on their side — please try again shortly.";
  }
  return `Bring! login failed: ${String(e.message).slice(0, 200)}. Check your credentials.`;
}

// ---------------------------------------------------------------------------
// GET /install — show credential form
// ---------------------------------------------------------------------------

async function handleInstallGet(request) {
  const url = new URL(request.url);
  const code = url.searchParams.get("code") || "";
  const callbackUrl = url.searchParams.get("installation_callback_url") || "";
  if (!code || !callbackUrl) {
    return html("<h1>Missing installation parameters.</h1><p>Please install this plugin from your TRMNL dashboard.</p>", 400);
  }
  return html(installPage(code, callbackUrl));
}

// ---------------------------------------------------------------------------
// POST /install — validate creds, show list picker (or skip if only one list)
// ---------------------------------------------------------------------------

async function handleInstallPost(request, env) {
  const form = await request.formData();
  const code = form.get("code") || "";
  const callbackUrl = form.get("callback_url") || "";
  const email = (form.get("email") || "").trim();
  const password = form.get("password") || "";
  const locale = form.get("locale") || "en-US";

  if (!code || !callbackUrl) return html(installPage(code, callbackUrl, "Missing installation parameters."), 400);
  if (!email || !password) return html(installPage(code, callbackUrl, "Email and password are required."), 400);

  const emailRef = await ref(email);
  logEvent("install.attempt", { ref: emailRef, locale });

  // Validate Bring! creds and fetch lists
  let lists, defaultUuid;
  try {
    const result = await fetchListsForUser(email, password);
    lists = result.lists;
    defaultUuid = result.defaultUuid;
  } catch (e) {
    const status = e.status || 0;
    logError("install.login_failed", {
      ref: emailRef, stage: e.stage || "unknown", status,
      message: String(e.message).slice(0, 200),
    });
    return html(installPage(code, callbackUrl, loginFailureMessage(e)), 400);
  }

  logEvent("install.login_ok", { ref: emailRef, lists: lists.length });

  // If only one list, skip the picker
  if (lists.length <= 1) {
    return finishInstall(code, callbackUrl, email, password, defaultUuid, lists[0]?.name || "Shopping List", locale, env);
  }

  // Multiple lists → show picker
  return html(listPickerPage(code, callbackUrl, email, password, lists, defaultUuid, locale));
}

// ---------------------------------------------------------------------------
// POST /install/pick-list — user chose a list from the picker
// ---------------------------------------------------------------------------

async function handlePickList(request, env) {
  const form = await request.formData();
  const code = form.get("code") || "";
  const callbackUrl = form.get("callback_url") || "";
  const email = (form.get("email") || "").trim();
  const password = form.get("password") || "";
  const listUuid = form.get("list_uuid") || "";
  const locale = form.get("locale") || "en-US";

  if (!code || !callbackUrl || !email || !password || !listUuid) {
    return html(installPage(code, callbackUrl, "Missing parameters. Please try again."), 400);
  }

  // Resolve list name
  let listName = "Shopping List";
  try {
    const { lists } = await fetchListsForUser(email, password);
    const picked = lists.find((l) => l.uuid === listUuid);
    if (picked) listName = picked.name;
  } catch {
    // Non-fatal — we'll use the default name
  }

  return finishInstall(code, callbackUrl, email, password, listUuid, listName, locale, env);
}

// ---------------------------------------------------------------------------
// Shared: exchange TRMNL code, encrypt creds, store in KV, redirect
// ---------------------------------------------------------------------------

async function finishInstall(code, callbackUrl, email, password, listUuid, listName, locale, env) {
  // Exchange TRMNL code for access_token
  const tokenRes = await fetch(TRMNL_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ code }),
  });
  const tokenData = await tokenRes.json();
  const emailRef = await ref(email);
  if (tokenData.error) {
    logError("install.trmnl_token_failed", {
      ref: emailRef, status: tokenRes.status,
      error: String(tokenData.error).slice(0, 100),
      message: String(tokenData.message || "").slice(0, 200),
    });
    return html(installPage(code, callbackUrl, `TRMNL authorization failed: ${tokenData.message || "unknown error"}`), 400);
  }
  const accessToken = tokenData.access_token;

  // Encrypt and store
  // installedAt lets a later postmortem say whether this user ever had a working
  // week, or bounced off a broken install on day one.
  const creds = JSON.stringify({ email, password, listUuid, listName, locale, installedAt: new Date().toISOString() });
  const encrypted = await encrypt(creds, env.ENCRYPTION_KEY);
  await env.USERS.put(`token:${accessToken}`, encrypted);
  // Reverse lookup so the management page can find the user by email
  await env.USERS.put(`email:${email.toLowerCase()}`, accessToken);

  logEvent("install.completed", {
    ref: await ref(accessToken), emailRef, locale, listNamed: listName !== "Shopping List",
  });

  return Response.redirect(callbackUrl, 302);
}

// ---------------------------------------------------------------------------
// POST /install/success — TRMNL success webhook
// ---------------------------------------------------------------------------

async function handleInstallSuccess(request, env) {
  const bearer = (request.headers.get("Authorization") || "").replace("Bearer ", "");
  if (!bearer) return json({ error: "missing token" }, 401);

  const body = await request.json().catch(() => ({}));
  if (body.uuid) {
    await env.USERS.put(`uuid:${body.uuid}`, bearer);
  }
  const pluginSettingId = body.user?.plugin_setting_id;
  if (pluginSettingId) {
    await env.USERS.put(`psid:${bearer}`, String(pluginSettingId));
  }
  // No `uuid:` keys exist in KV today, so TRMNL appears never to send body.uuid.
  // Recording both flags confirms that rather than leaving it a guess.
  logEvent("install.success_webhook", {
    ref: await ref(bearer),
    hasUuid: Boolean(body.uuid),
    hasPluginSettingId: Boolean(pluginSettingId),
  });
  return json({ ok: true });
}

// ---------------------------------------------------------------------------
// POST /markup — TRMNL requests screen content
// ---------------------------------------------------------------------------

// Turn a failure into something the owner of the display can actually act on.
// A 401 means their password no longer works; a missing list means the list they
// picked is gone. Both are fixed in plugin settings, so say so.
function errorScreen(stage, status) {
  if (status === 401 || status === 403) {
    return "Bring! login failed — re-enter your password in plugin settings.";
  }
  if (stage === "list_missing" || status === 404) {
    return "That Bring! list is gone — pick another in plugin settings.";
  }
  return "Temporary error — will retry.";
}

async function handleMarkup(request, env, ctx) {
  const bearer = (request.headers.get("Authorization") || "").replace("Bearer ", "");
  if (!bearer) {
    logEvent("markup.unauthorized");
    return json({ error: "unauthorized" }, 401);
  }

  const r = await ref(bearer);

  const encrypted = await env.USERS.get(`token:${bearer}`);
  if (!encrypted) {
    // TRMNL is polling for an installation we no longer hold — normally a stale
    // token after an uninstall, or an install that never finished. A burst of
    // these is the signature of a retry loop rather than a broken integration.
    logEvent("markup.not_installed", { ref: r });
    return json({ error: "not installed" }, 404);
  }

  let creds;
  try {
    const decrypted = await decrypt(encrypted, env.ENCRYPTION_KEY);
    creds = JSON.parse(decrypted);
  } catch (e) {
    logError("markup.decrypt_failed", { ref: r, message: e.message });
    ctx?.waitUntil(recordHealth(env, bearer, r, {
      state: "error", stage: "decrypt", status: 0, message: e.message,
    }));
    return json({ error: "credential decryption failed" }, 500);
  }

  const started = Date.now();
  let result;
  try {
    result = await fetchShoppingList(creds.email, creds.password, creds.listUuid, creds.locale);
  } catch (e) {
    const status = e.status || 0;
    const stage = e.stage || "unknown";
    logError("markup.fetch_failed", {
      ref: r, stage, status, locale: creds.locale, ms: Date.now() - started,
      message: String(e.message).slice(0, 200),
    });
    // Health writes are transition-only, so this is cheap; keep it off the
    // response path anyway so a slow KV write never delays the device.
    ctx?.waitUntil(recordHealth(env, bearer, r, { state: "error", stage, status, message: e.message }));

    const msg = errorScreen(stage, status);
    const errorMarkup = `<div class="layout layout--center"><div class="flex flex--col gap--small"><span class="title">${msg}</span></div></div><div class="title_bar"><span class="title">Shopping List</span><span class="instance">Error</span></div>`;
    return json({
      markup: errorMarkup,
      markup_half_horizontal: errorMarkup,
      markup_half_vertical: errorMarkup,
      markup_quadrant: errorMarkup,
    });
  }

  logEvent("markup.ok", {
    ref: r,
    items: result.purchase.length,
    recently: result.recently.length,
    locale: creds.locale,
    ms: Date.now() - started,
  });
  ctx?.waitUntil(recordHealth(env, bearer, r, { state: "ok" }));

  const markup = generateMarkup(result.purchase, result.recently, utcNow(), creds.listName, creds.showIcons !== false);
  return json(markup);
}

// ---------------------------------------------------------------------------
// GET /manage — show login page (step 1)
// ---------------------------------------------------------------------------

async function handleManageGet(request) {
  const url = new URL(request.url);
  const uuid = url.searchParams.get("uuid") || "";
  return html(manageLoginPage("", uuid));
}

// ---------------------------------------------------------------------------
// POST /manage/login — validate creds, show settings page (step 2)
// ---------------------------------------------------------------------------

async function handleManageLogin(request, env) {
  const form = await request.formData();
  const email = (form.get("email") || "").trim();
  const password = form.get("password") || "";
  const uuid = form.get("uuid") || "";

  if (!email || !password) return html(manageLoginPage("Email and password are required.", uuid), 400);

  // Validate creds and fetch lists
  let lists, defaultUuid;
  try {
    const result = await fetchListsForUser(email, password);
    lists = result.lists;
    defaultUuid = result.defaultUuid;
  } catch (e) {
    logError("manage.login_failed", {
      ref: await ref(email), stage: e.stage || "unknown", status: e.status || 0,
      message: String(e.message).slice(0, 200),
    });
    return html(manageLoginPage(loginFailureMessage(e), uuid), 400);
  }

  // Look up their current settings from KV
  const accessToken = await env.USERS.get(`email:${email.toLowerCase()}`);
  let currentListUuid = defaultUuid;
  let currentLocale = "en-US";
  let currentShowIcons = true;
  if (accessToken) {
    try {
      const encrypted = await env.USERS.get(`token:${accessToken}`);
      if (encrypted) {
        const creds = JSON.parse(await decrypt(encrypted, env.ENCRYPTION_KEY));
        currentListUuid = creds.listUuid || defaultUuid;
        currentLocale = creds.locale || "en-US";
        currentShowIcons = creds.showIcons !== false;
      }
    } catch {
      // Non-fatal — use defaults
    }
  }

  return html(manageSettingsPage(email, password, lists, currentListUuid, currentLocale, "", "", uuid, currentShowIcons));
}

// ---------------------------------------------------------------------------
// POST /manage/save — save updated settings to KV
// ---------------------------------------------------------------------------

async function handleManageSave(request, env) {
  const form = await request.formData();
  const email = (form.get("email") || "").trim();
  const password = form.get("password") || "";
  const listUuid = form.get("list_uuid") || "";
  const locale = form.get("locale") || "en-US";
  const uuid = form.get("uuid") || "";
  const showIcons = form.get("show_icons") !== "no";

  if (!email || !password) return html(manageLoginPage("Session expired. Please sign in again.", uuid), 400);

  // Re-validate creds
  let lists;
  try {
    const result = await fetchListsForUser(email, password);
    lists = result.lists;
  } catch (e) {
    logError("manage.save_login_failed", {
      ref: await ref(email), stage: e.stage || "unknown", status: e.status || 0,
      message: String(e.message).slice(0, 200),
    });
    return html(manageLoginPage(loginFailureMessage(e), uuid), 400);
  }

  // Resolve list name
  const picked = lists.find((l) => l.uuid === listUuid);
  const listName = picked ? picked.name : "Shopping List";

  // Find their access token from KV
  const accessToken = await env.USERS.get(`email:${email.toLowerCase()}`);
  if (!accessToken) {
    return html(manageLoginPage("No plugin installation found for this email. Please install the plugin first from your TRMNL dashboard.", uuid), 400);
  }

  // Preserve installedAt across a settings save, so postmortems keep a true age.
  let installedAt = null;
  try {
    const existing = await env.USERS.get(`token:${accessToken}`);
    if (existing) installedAt = JSON.parse(await decrypt(existing, env.ENCRYPTION_KEY)).installedAt || null;
  } catch { /* non-fatal — we just lose the original install date */ }

  // Update their stored credentials
  const creds = JSON.stringify({ email, password, listUuid, listName, locale, showIcons, installedAt });
  const encrypted = await encrypt(creds, env.ENCRYPTION_KEY);
  await env.USERS.put(`token:${accessToken}`, encrypted);

  // A save is very often a user repairing a broken plugin — clearing the health
  // record means the next refresh logs a fresh transition rather than staying
  // silently "broken" because the state never changed.
  await env.USERS.delete(`health:${accessToken}`);
  logEvent("manage.saved", {
    ref: await ref(accessToken), locale, showIcons, hadInstallDate: Boolean(installedAt),
  });

  // Redirect back to TRMNL with forced screen refresh
  const pluginSettingId = await env.USERS.get(`psid:${accessToken}`);
  if (pluginSettingId) {
    return Response.redirect(`https://trmnl.com/plugin_settings/${pluginSettingId}/edit?force_refresh=true`, 302);
  }

  return html(manageSettingsPage(email, password, lists, listUuid, locale, "", `Settings saved! Your TRMNL will show "${listName}" on the next refresh.`, "", showIcons));
}

// ---------------------------------------------------------------------------
// POST /uninstall
// ---------------------------------------------------------------------------

async function handleUninstall(request, env) {
  const bearer = (request.headers.get("Authorization") || "").replace("Bearer ", "");
  if (!bearer) {
    logEvent("uninstall.no_token");
    return json({ ok: true });
  }

  const r = await ref(bearer);

  // Read the credentials before deleting them: we need the email to clear the
  // reverse-lookup key, and the locale/install date for the postmortem.
  let creds = null;
  const encrypted = await env.USERS.get(`token:${bearer}`);
  if (encrypted) {
    try {
      creds = JSON.parse(await decrypt(encrypted, env.ENCRYPTION_KEY));
    } catch (e) {
      logError("uninstall.decrypt_failed", { ref: r, message: e.message });
    }
  }

  // Snapshot why they left while the health record still exists. No PII: the
  // postmortem stores the failure state, not the person.
  const installedAt = creds?.installedAt || null;
  await writePostmortem(env, bearer, r, {
    locale: creds?.locale || null,
    hadCredentials: Boolean(encrypted),
    installedAt,
    installedDays: installedAt
      ? Math.round((Date.now() - Date.parse(installedAt)) / 86400000)
      : null,
  });

  // Clear every key this user owns. Previously only `token:` was deleted, which
  // left `psid:` and — against the promise on the help page — their email address
  // behind in KV forever.
  await env.USERS.delete(`token:${bearer}`);
  await env.USERS.delete(`psid:${bearer}`);
  if (creds?.email) await env.USERS.delete(`email:${creds.email.toLowerCase()}`);

  logEvent("uninstall.completed", { ref: r, clearedEmailKey: Boolean(creds?.email) });
  return json({ ok: true });
}

// ---------------------------------------------------------------------------
// Rate limit on the forms that take a Bring! password
// ---------------------------------------------------------------------------

// Each of these POSTs tries a Bring! login, so without a ceiling the Worker is
// a free proxy for testing stolen Bring! passwords. A real install or settings
// change is one or two posts; 10 a minute per IP never touches a person.
// /markup is TRMNL's poll and is deliberately not limited.
const PASSWORD_POSTS = new Set(["/install", "/install/pick-list", "/manage/login", "/manage/save"]);

async function overLoginLimit(request, env, path) {
  if (request.method !== "POST" || !PASSWORD_POSTS.has(path) || !env.LOGIN_LIMIT) return false;
  const ip = request.headers.get("cf-connecting-ip") || "unknown";
  try {
    const { success } = await env.LOGIN_LIMIT.limit({ key: ip });
    if (!success) logEvent("login.rate_limited", { path, country: request.headers.get("cf-ipcountry") || null });
    return !success;
  } catch {
    return false; // the limiter failing must never lock a user out
  }
}

// ---------------------------------------------------------------------------
// Router
// ---------------------------------------------------------------------------

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const path = url.pathname;
    const method = request.method;

    try {
      if (await overLoginLimit(request, env, path)) {
        return html("<h1>Too many attempts</h1><p>Please wait a minute and try again.</p>", 429);
      }
      if (path === "/install" && method === "GET") return handleInstallGet(request);
      if (path === "/install" && method === "POST") return handleInstallPost(request, env);
      if (path === "/install/pick-list" && method === "POST") return handlePickList(request, env);
      if (path === "/install/success" && method === "POST") return handleInstallSuccess(request, env);
      if (path === "/markup" && method === "POST") return handleMarkup(request, env, ctx);
      if (path === "/manage" && method === "GET") return handleManageGet(request);
      if (path === "/manage/login" && method === "POST") return handleManageLogin(request, env);
      if (path === "/manage/save" && method === "POST") return handleManageSave(request, env);
      if (path === "/uninstall" && method === "POST") return handleUninstall(request, env);

      // Knowledge base / help page
      if (path === "/help" || path === "/kb") return html(helpPage());

      if (path === "/" || path === "/health") {
        return json({ status: "ok", plugin: "Bring! Shopping List for TRMNL" });
      }

      // Unrouted traffic. Bursts of this — thousands in an hour, making no
      // outbound calls — are what request-count spikes look like from the
      // outside; logging path and source tells us scanner from retry loop.
      logEvent("route.not_found", {
        path: path.slice(0, 100),
        method,
        country: request.headers.get("cf-ipcountry") || null,
        ua: (request.headers.get("user-agent") || "").slice(0, 80),
      });
      return json({ error: "not found" }, 404);
    } catch (e) {
      logError("unhandled_error", {
        path: path.slice(0, 100),
        method,
        message: String(e && e.message).slice(0, 300),
        stack: String((e && e.stack) || "").slice(0, 600),
      });
      return json({ error: "internal error" }, 500);
    }
  },
};
