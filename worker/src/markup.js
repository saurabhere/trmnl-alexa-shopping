// Generate TRMNL markup for all 4 layout sizes.
// Uses Smart Columns (overflow engine) for automatic column distribution.

const WITTY_EMPTY = [
  "Cart's empty. Fridge is judging you.",
  "Nothing to buy. Nothing to forget.",
  "List: zero. Willpower: hero.",
  "The fridge called. You hung up.",
  "All shopped out. Go take a nap.",
  "Nothing here. Suspicious, isn't it?",
  "Your list is on vacation.",
  "Achievement unlocked: empty list.",
  "Plot twist: you have everything.",
  "The grocery aisle misses you.",
  "List status: blissfully blank.",
  "Bring! has nothing to bring.",
];

const FOOTER_TAGLINES = [
  "Don't forget the snacks.",
  "Your fridge believes in you.",
  "Shop smart. Shop e-ink.",
  "Alexa probably reminded you already.",
  "Pro tip: buy chocolate.",
  "You've got this, aisle by aisle.",
  "Remember: samples are free.",
  "The list is short. The lines won't be.",
  "Powered by Bring!, displayed by TRMNL.",
  "One does not simply skip the dairy aisle.",
];

function pick(arr, seed) { return arr[(seed || 0) % arr.length]; }

function escapeHtml(s) {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function greeting(utcHour) {
  if (utcHour < 6) return "Late night shop?";
  if (utcHour < 12) return "Good morning!";
  if (utcHour < 17) return "Afternoon run";
  if (utcHour < 21) return "Evening shop";
  return "Late night list";
}

function titleBar(title, instance) {
  return `<div class="title_bar"><span class="title">${escapeHtml(title)}</span><span class="instance">${escapeHtml(instance)}</span></div>`;
}

function emptyState(seed) {
  const phrase = pick(WITTY_EMPTY, seed);
  return `<div class="layout layout--col layout--center text--center"><span class="title title--large lg:title--xlarge">${escapeHtml(phrase)}</span></div>`;
}

function titleSizeClass(count, layout) {
  if (layout === "quadrant") {
    if (count <= 2) return "title title--base lg:title--large";
    return "title title--small lg:title--base";
  }
  if (layout === "half") {
    if (count === 1) return "title title--xlarge lg:title--xxlarge";
    if (count <= 3) return "title title--large lg:title--xlarge";
    if (count <= 5) return "title title--base lg:title--large";
    return "title title--small lg:title--base";
  }
  // Full: thresholds doubled — 2 columns split items, so each column is half
  if (count === 1) return "title title--xxlarge";
  if (count <= 8) return "title title--xlarge lg:title--xxlarge";
  if (count <= 16) return "title title--large lg:title--xlarge";
  if (count <= 28) return "title title--base lg:title--large";
  return "title title--small lg:title--base";
}

// Icon edge as a framework size step (1 step = 4px, scaled per device).
function iconSize(count, layout) {
  if (layout === "quadrant") return count <= 2 ? 6 : 5;
  if (layout === "half") {
    if (count === 1) return 10;
    if (count <= 3) return 9;
    if (count <= 5) return 7;
    return 6;
  }
  // Full: doubled thresholds to match 2-column text sizing
  if (count === 1) return 12;
  if (count <= 8) return 10;
  if (count <= 16) return 9;
  if (count <= 28) return 7;
  return 6;
}

const GENERIC_ICON = `data:image/svg+xml;base64,${btoa('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48" fill="none" stroke="black" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"><path d="M6 20h36l-4 20H10z"/><path d="M16 20l8-14 8 14"/><line x1="24" y1="26" x2="24" y2="36"/><line x1="16" y1="26" x2="17" y2="36"/><line x1="32" y1="26" x2="31" y2="36"/></svg>')}`;

// Catalog icons are drawn as solid black silhouettes so they stay crisp on
// 1-bit panels; a user's own photo keeps its tones.
function iconHtml(item, showIcons, size) {
  if (!showIcons) return `<div class="meta"></div>`;
  const src = item.iconUrl ? escapeHtml(item.iconUrl) : GENERIC_ICON;
  const onerror = item.iconUrl ? ` onerror="this.src='${GENERIC_ICON}'"` : "";
  const silhouette = item.isCustomImage ? "" : ` style="filter:brightness(0)"`;
  return `<div class="icon"><img class="image image--contain w--${size} h--${size}" alt="" src="${src}"${silhouette}${onerror} /></div>`;
}

function assignedBadge(item) {
  if (!item.assignedTo) return "";
  return ` <span class="label label--small label--outline">${escapeHtml(item.assignedTo)}</span>`;
}

// Render a flat list of item divs
function renderItems(items, layout, totalCount, opts = {}) {
  const cls = titleSizeClass(totalCount, layout);
  const icoSize = iconSize(totalCount, layout);
  return items.map((item) => {
    const spec = opts.showSpec && item.specification
      ? `<span class="description">${escapeHtml(item.specification)}</span>` : "";
    const badge = assignedBadge(item);
    const icon = iconHtml(item, opts.showIcons, icoSize);
    return `<div class="item">${icon}<div class="content"><span class="${cls}">${escapeHtml(item.name)}${badge}</span>${spec}</div></div>`;
  }).join("\n");
}

// Use Smart Columns — let the overflow engine distribute items across columns.
function columnsHtml(items, layout, maxCols, opts = {}) {
  const count = items.length;
  if (count === 0) return "";

  const itemsHtml = renderItems(items, layout, count, opts);
  const lgCols = Math.min(maxCols + 1, 4);

  return `<div class="columns stretch-y" data-overflow-max-cols="${maxCols}" data-overflow-max-cols-lg="${lgCols}" data-overflow-counter="true"><div class="column">${itemsHtml}</div></div>`;
}

function greetingHeader(count, utcHour) {
  const greet = greeting(utcHour);
  const suffix = count === 1 ? "1 item to grab" : `${count} items to grab`;
  return `<div class="flex flex--row flex--between flex--center-y w--full bg--gray-70 rounded--medium px--3 py--2"><span class="label font--bold">${greet}</span><span class="label label--small">${suffix}</span></div>`;
}

function completionPct(purchaseCount, recentCount) {
  const total = purchaseCount + recentCount;
  if (total === 0) return "";
  const pct = Math.round((recentCount / total) * 100);
  return `${pct}% completed`;
}

function footerStrip(recentItems, seed) {
  const parts = [];
  if (recentItems.length) {
    const names = recentItems.map((i) => escapeHtml(i.name)).join(" · ");
    parts.push(`<div class="divider"></div><span class="description" data-clamp="1">Got: ${names}</span>`);
  }
  parts.push(`<span class="description text--center">${escapeHtml(pick(FOOTER_TAGLINES, seed + 3))}</span>`);
  return parts.join("");
}

export function generateMarkup(purchase, recently, updatedAt, listName, showIcons = true) {
  const count = purchase.length;
  const countLabel = `${count} item${count !== 1 ? "s" : ""}`;
  const displayName = listName || "Shopping List";
  const utcHour = new Date().getUTCHours();
  const seed = utcHour;

  const fullInstance = displayName !== "Shopping List"
    ? `${displayName} · ${countLabel} · ${updatedAt}`
    : `${countLabel} · ${updatedAt}`;
  const shortInstance = displayName !== "Shopping List"
    ? `${displayName} · ${countLabel}`
    : countLabel;

  const recentlySlice = recently.slice(0, 5);
  const pctLabel = completionPct(count, recentlySlice.length);
  const fullInst = pctLabel ? `${fullInstance} · ${pctLabel}` : fullInstance;
  const shortInst = pctLabel ? `${shortInstance} · ${pctLabel}` : shortInstance;

  // -- Full --
  let fullContent;
  if (count === 0) {
    fullContent = emptyState(seed);
  } else {
    const header = greetingHeader(count, utcHour);
    const cols = columnsHtml(purchase, "full", 2, { showSpec: true, showIcons });
    const footer = footerStrip(recentlySlice, seed);
    fullContent = `<div class="layout layout--col gap--small">${header}${cols}${footer}</div>`;
  }
  const full = `${fullContent}${titleBar("Shopping List", fullInst)}`;

  // -- Half Horizontal --
  let halfHContent;
  if (count === 0) {
    halfHContent = emptyState(seed);
  } else {
    const cols = columnsHtml(purchase, "half", 2, { showIcons });
    const footer = footerStrip(recentlySlice.slice(0, 3), seed);
    halfHContent = `<div class="layout layout--col gap--small">${cols}${footer}</div>`;
  }
  const halfH = `${halfHContent}${titleBar("Shopping List", shortInst)}`;

  // -- Half Vertical --
  let halfVContent;
  if (count === 0) {
    halfVContent = emptyState(seed);
  } else {
    const cols = columnsHtml(purchase, "half", 1, { showSpec: true, showIcons });
    const footer = footerStrip(recentlySlice.slice(0, 3), seed);
    halfVContent = `<div class="layout layout--col gap--small">${cols}${footer}</div>`;
  }
  const halfV = `${halfVContent}${titleBar("Shopping List", shortInst)}`;

  // -- Quadrant --
  let quadContent;
  if (count === 0) {
    quadContent = emptyState(seed);
  } else {
    const cols = columnsHtml(purchase, "quadrant", 2, { showIcons });
    quadContent = `<div class="layout layout--col gap">${cols}</div>`;
  }
  const quadrant = `${quadContent}${titleBar("Shopping", shortInst)}`;

  return {
    markup: full,
    markup_half_horizontal: halfH,
    markup_half_vertical: halfV,
    markup_quadrant: quadrant,
  };
}

// ---------------------------------------------------------------------------
// Error screens
// ---------------------------------------------------------------------------

// Where an owner repairs their install. Short enough to type off an e-ink panel.
const MANAGE_URL = "trmnl-bring-shopping.monkapproves.com/manage";

// Each failure says what broke, why, and the exact repair steps — the display is
// often the only place a broken install is ever noticed. Transient failures say
// "nothing to do" so nobody reinstalls over a Bring! outage. A step's `url` is
// set as its own outlined label so it can be typed straight off the panel.
const ERRORS = {
  password: {
    heading: "Can't sign in to Bring!",
    why: "Your password changed, or the account uses Google or Apple sign-in.",
    steps: [
      { text: "Set a password in the Bring! app, under Profile." },
      { text: "Then sign in again at", url: MANAGE_URL },
    ],
    instance: "Needs your attention",
  },
  list: {
    heading: "Your Bring! list is gone",
    why: "It was deleted, or you were removed from it.",
    steps: [{ text: "Pick another list at", url: MANAGE_URL }],
    instance: "Needs your attention",
  },
  temporary: {
    heading: "Bring! isn't answering",
    why: "This is on Bring!'s side. Your list comes back on its own — nothing to do.",
    steps: [],
    instance: "Retrying",
  },
};

export function errorKind(stage, status) {
  if (stage === "login" && (status === 401 || status === 403)) return "password";
  if (stage === "list_missing" || status === 404 || (stage !== "login" && status === 403)) return "list";
  return "temporary";
}

// Type scale per view: the full screen is read from across a kitchen, the
// quadrant only up close.
const ERROR_TYPE = {
  large: { heading: "title title--xlarge lg:title--xxlarge", text: "description description--large", url: "label label--outline lg:label--large" },
  medium: { heading: "title lg:title--large", text: "description", url: "label label--small label--outline lg:label--base" },
  small: { heading: "title title--small lg:title--base", text: "description", url: "label label--small label--outline" },
};

function errorBody(e, { steps, size }) {
  const t = ERROR_TYPE[size];
  const step = (s, i) => {
    const n = steps.length > 1 ? `${i + 1}. ` : "";
    const url = s.url ? `<span class="${t.url}">${escapeHtml(s.url)}</span>` : "";
    return `<div class="flex flex--col gap--xsmall"><span class="${t.text}">${n}${escapeHtml(s.text)}</span>${url}</div>`;
  };
  return `<div class="layout layout--col layout--center gap--medium text--center"><div class="flex flex--col gap--xsmall"><span class="${t.heading}">${escapeHtml(e.heading)}</span><span class="${t.text}">${escapeHtml(e.why)}</span></div>${steps.map(step).join("")}</div>`;
}

export function generateErrorMarkup(kind) {
  const e = ERRORS[kind] || ERRORS.temporary;
  // Short views can't fit every step; they keep the one that matters — the URL.
  const short = e.steps.length ? [e.steps[e.steps.length - 1]] : [];
  return {
    markup: `${errorBody(e, { steps: e.steps, size: "large" })}${titleBar("Shopping List", e.instance)}`,
    markup_half_horizontal: `${errorBody(e, { steps: short, size: "medium" })}${titleBar("Shopping List", e.instance)}`,
    markup_half_vertical: `${errorBody(e, { steps: e.steps, size: "medium" })}${titleBar("Shopping List", e.instance)}`,
    markup_quadrant: `${errorBody(e, { steps: short, size: "small" })}${titleBar("Shopping", e.instance)}`,
  };
}
