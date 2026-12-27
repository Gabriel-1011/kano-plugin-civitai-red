import { defineComponent, ref, shallowRef, reactive, computed, h, nextTick, onMounted, onBeforeUnmount } from "vue";

//#region kano-plugin-civitai-red v1.3.0
const SITE = "https://civitai.red";
const API = `${SITE}/api/v1`;
const ALLOWED_ORIGINS = new Set(["https://civitai.red", "https://civitai.com"]);

const LIST_CACHE_MAX = 20;
const LIST_CACHE_TTL_MS = 5 * 60 * 1000;
const MODEL_CACHE_MAX = 24;
const MODEL_CACHE_TTL_MS = 10 * 60 * 1000;
const VERSION_CACHE_MAX = 32;
const VERSION_CACHE_TTL_MS = 10 * 60 * 1000;

function createLruCache(maxEntries, ttlMs) {
  const store = new Map();
  return {
    get(key) {
      if (!store.has(key)) return undefined;
      const entry = store.get(key);
      if (Date.now() - entry.ts > ttlMs) {
        store.delete(key);
        return undefined;
      }
      store.delete(key);
      store.set(key, entry);
      return entry.value;
    },
    set(key, value) {
      if (store.has(key)) store.delete(key);
      store.set(key, { value, ts: Date.now() });
      while (store.size > maxEntries) {
        const oldestKey = store.keys().next().value;
        store.delete(oldestKey);
      }
    },
    delete(key) {
      store.delete(key);
    },
    clear() {
      store.clear();
    },
    get size() {
      return store.size;
    },
  };
}

const sessionCaches = {
  list: createLruCache(LIST_CACHE_MAX, LIST_CACHE_TTL_MS),
  model: createLruCache(MODEL_CACHE_MAX, MODEL_CACHE_TTL_MS),
  versionToModel: createLruCache(VERSION_CACHE_MAX, VERSION_CACHE_TTL_MS),
};

function clearSessionCaches() {
  sessionCaches.list.clear();
  sessionCaches.model.clear();
  sessionCaches.versionToModel.clear();
}

const TYPE_MAP = {
  checkpoint: "Checkpoint",
  lora: "LORA",
  lycoris: "LoCon",
  vae: "VAE",
  embedding: "TextualInversion",
  hypernetwork: "Hypernetwork",
  controlnet: "Controlnet",
  upscaler: "Upscaler",
};

const TYPE_LABELS = {
  "": "全部",
  lora: "LoRA",
  checkpoint: "Checkpoint",
  lycoris: "LoCon",
  vae: "VAE",
  embedding: "Embedding",
  controlnet: "ControlNet",
  upscaler: "Upscaler",
};

const BASE_MODELS =
  "MOSS Image,Anima,Anima Turbo,Krea 2,Krea 2 Turbo,Illustrious,NoobAI,Pony,Pony V7,ZImageTurbo,ZImageBase,Qwen,Qwen 2,Qwen 2.1,Qwen 2.1 Turbo,MiniMax H3,MiniMax H3 Image,Flux.2 D,Flux.2 Klein 4B,Flux.2 Klein 9B,Flux.3 Klein,Flux.1 D,Flux.1 S,Flux.1 Krea,Flux.1 Kontext,SDXL 1.0,SDXL Lightning,SDXL Turbo,SD 1.5,SD 2.1,SD 3.5 Medium,SD 3.5 Large,SD 3.5 Large Turbo,HiDream,Chroma,Hunyuan Video,Wan Video,Wan Video 1.3B t2v,Wan Video 14B t2v,Wan Video 14B i2v 480p,Wan Video 14B i2v 720p,Wan Video 2.2 T2V-A14B,Wan Video 2.2 I2V-A14B,Wan Video 2.2 TI2V-5B".split(
    ",",
  );

const SORTS = [
  { label: "下载最多", value: "Most Downloaded" },
  { label: "最新发布", value: "Newest" },
  { label: "评分最高", value: "Highest Rated" },
];

const PERIODS = [
  { label: "全部时间", value: "AllTime" },
  { label: "本月", value: "Month" },
  { label: "本周", value: "Week" },
  { label: "今天", value: "Day" },
];

function asObj(v) {
  return v && typeof v === "object" && !Array.isArray(v) ? v : {};
}
function asArr(v) {
  return Array.isArray(v) ? v : [];
}
function asStr(v) {
  return typeof v === "string" ? v : "";
}
function asNum(v) {
  return typeof v === "number" && Number.isFinite(v) ? Math.max(0, v) : 0;
}
function asId(v) {
  const s = typeof v === "number" ? String(v) : asStr(v);
  if (!/^\d+$/.test(s)) throw Error("Civitai 返回了无效的模型标识");
  return s;
}
function strArr(v) {
  return asArr(v).filter((x) => typeof x === "string");
}
function escapeHtml(s) {
  return asStr(s)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function stripHtml(raw) {
  return asStr(raw)
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, "")
    .replace(/<br\s*\/?\s*>|<\/(?:p|div|h[1-6]|li)>/gi, "\n")
    .replace(/<[^>]*>/g, "")
    .replace(/&(?:amp|lt|gt|quot|apos|nbsp);/gi, (m) => {
      return (
        {
          "&amp;": "&",
          "&lt;": "<",
          "&gt;": ">",
          "&quot;": '"',
          "&apos;": "'",
          "&nbsp;": " ",
        }[m] || m
      );
    })
    .replace(/&#(x[0-9a-f]+|\d+);/gi, (_m, n) => {
      const code = n.toLowerCase().startsWith("x")
        ? parseInt(n.slice(1), 16)
        : Number(n);
      return code > 0 && code <= 1114111 ? String.fromCodePoint(code) : "";
    })
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function keepHtml(raw) {
  const cleaned = asStr(raw)
    .replace(/<(script|style|iframe|object|embed)\b[^>]*>[\s\S]*?<\/\1>/gi, "")
    .trim();
  if (cleaned && /<[a-z][\s\S]*>/i.test(cleaned)) return cleaned;
  return undefined;
}

function sanitizeRichHtml(raw) {
  const html = asStr(raw).trim();
  if (!html) return "";
  if (typeof DOMParser === "undefined") {
    return escapeHtml(stripHtml(html)).replace(/\n/g, "<br>");
  }
  const allowedTags = new Set([
    "p",
    "br",
    "strong",
    "b",
    "em",
    "i",
    "u",
    "s",
    "del",
    "code",
    "pre",
    "blockquote",
    "ul",
    "ol",
    "li",
    "h1",
    "h2",
    "h3",
    "h4",
    "h5",
    "h6",
    "a",
    "hr",
    "table",
    "thead",
    "tbody",
    "tr",
    "th",
    "td",
    "details",
    "summary",
    "span",
    "div",
    "img",
  ]);
  const allowedAttrs = {
    a: new Set(["href", "title"]),
    img: new Set(["src", "alt", "title"]),
    th: new Set(["colspan", "rowspan"]),
    td: new Set(["colspan", "rowspan"]),
  };
  const doc = new DOMParser().parseFromString(html, "text/html");
  const cleanNode = (node) => {
    for (const child of [...node.childNodes]) {
      if (child.nodeType === 1) {
        const tag = child.tagName.toLowerCase();
        if (["script", "style", "iframe", "object", "embed", "svg", "math"].includes(tag)) {
          child.remove();
          continue;
        }
        if (!allowedTags.has(tag)) {
          cleanNode(child);
          const frag = doc.createDocumentFragment();
          while (child.firstChild) frag.appendChild(child.firstChild);
          child.replaceWith(frag);
          continue;
        }
        const allowSet = allowedAttrs[tag] || new Set();
        for (const attr of [...child.attributes]) {
          const name = attr.name.toLowerCase();
          if (!allowSet.has(name) || name.startsWith("on")) {
            child.removeAttribute(attr.name);
            continue;
          }
          if (name === "href" || name === "src") {
            try {
              const u = new URL(attr.value, SITE);
              if (u.protocol !== "https:" && u.protocol !== "http:") {
                child.removeAttribute(attr.name);
              } else {
                child.setAttribute(attr.name, u.href);
              }
            } catch {
              child.removeAttribute(attr.name);
            }
          }
        }
        if (tag === "a") {
          child.setAttribute("rel", "noopener noreferrer");
        }
        cleanNode(child);
      } else if (child.nodeType === 8) {
        child.remove();
      }
    }
  };
  cleanNode(doc.body);
  return doc.body.innerHTML;
}

function safeHttpsUrl(v) {
  try {
    const u = new URL(asStr(v));
    return u.protocol === "https:" && !u.username && !u.password ? u.href : "";
  } catch {
    return "";
  }
}

function toThumbUrl(v, width = 450) {
  const href = safeHttpsUrl(v);
  if (!href) return "";
  const u = new URL(href);
  if (u.hostname === "image.civitai.com" || u.hostname === "image.civitai.red") {
    const parts = u.pathname.split("/").filter(Boolean);
    if (parts.length >= 4) {
      u.pathname = `/${parts[0]}/${parts[1]}/anim=false,width=${width},optimized=true/preview.jpeg`;
    }
  }
  return u.href;
}

function mapThumbnails(images) {
  return [
    ...new Set(
      asArr(images)
        .filter((im) => {
          const o = asObj(im);
          return o.type !== "video" && !/\.(mp4|webm)(\?|$)/i.test(asStr(o.url));
        })
        .map((im) => toThumbUrl(asObj(im).url))
        .filter(Boolean),
    ),
  ];
}

function mapGalleryImages(images) {
  return asArr(images)
    .filter((im) => {
      const o = asObj(im);
      return o.type !== "video" && !/\.(mp4|webm)(\?|$)/i.test(asStr(o.url));
    })
    .map((im) => {
      const o = asObj(im);
      const rawUrl = safeHttpsUrl(o.url);
      if (!rawUrl) return null;
      return {
        thumb: toThumbUrl(rawUrl, 240),
        preview: toThumbUrl(rawUrl, 1024),
        raw: rawUrl,
        nsfwLevel: asNum(o.nsfwLevel),
        meta: o.meta && typeof o.meta === "object" ? o.meta : null,
      };
    })
    .filter(Boolean);
}

/**
 * Smart parser for Civitai Red/Com URLs, download URLs, bare model IDs, author URLs, @author handles.
 */
function parseCivitaiInput(raw) {
  const text = asStr(raw).trim();
  if (!text) return { kind: "search", text: "" };

  // Model page URL (supports civitai.red and civitai.com)
  const modelUrlMatch = text.match(
    /^https?:\/\/(?:www\.)?civitai\.(?:red|com)\/models\/(\d+)(?:[^\s]*)?$/i,
  );
  if (modelUrlMatch) {
    let versionId;
    try {
      const u = new URL(text);
      const mv = u.searchParams.get("modelVersionId");
      if (mv && /^\d+$/.test(mv)) versionId = mv;
    } catch {}
    return versionId
      ? { kind: "model", modelId: modelUrlMatch[1], versionId }
      : { kind: "model", modelId: modelUrlMatch[1] };
  }

  // Version / download API URL
  const versionUrlMatch = text.match(
    /^https?:\/\/(?:www\.)?civitai\.(?:red|com)\/(?:api\/download\/models|api\/v1\/model-versions)\/(\d+)(?:[^\s]*)?$/i,
  );
  if (versionUrlMatch) {
    return { kind: "version", versionId: versionUrlMatch[1] };
  }

  // Author URL
  const authorUrlMatch = text.match(
    /^https?:\/\/(?:www\.)?civitai\.(?:red|com)\/user\/([^/?#\s]+)(?:[/?#][^\s]*)?$/i,
  );
  if (authorUrlMatch) {
    let username = authorUrlMatch[1];
    try {
      username = decodeURIComponent(username);
    } catch {}
    return { kind: "author", username };
  }

  // Bare / short model ID (e.g. "3089099", "#3089099", "models/3089099")
  const bareIdMatch = text.match(/^(?:models?\/|#)?(\d{4,9})$/i);
  if (bareIdMatch) {
    return { kind: "model", modelId: bareIdMatch[1] };
  }

  // Short author handle (e.g. "@bag3l", "user/bag3l")
  const handleMatch = text.match(/^(?:@|user\/)([^\s/?#]+)$/i);
  if (handleMatch) {
    let username = handleMatch[1];
    try {
      username = decodeURIComponent(username);
    } catch {}
    return { kind: "author", username };
  }

  return { kind: "search", text };
}

function mapFile(rawFile) {
  const f = asObj(rawFile);
  return {
    id: asId(f.id),
    name: asStr(f.name),
    size: asNum(f.sizeKB ?? f.sizeKb) * 1024,
    format: asStr(asObj(f.metadata).format) || asStr(f.type) || "未知格式",
    primary: f.primary === true,
    downloadable: !!safeHttpsUrl(f.downloadUrl),
    sha256: asStr(asObj(f.hashes).SHA256) || undefined,
    metadata: asObj(f.metadata),
  };
}

function mapVersion(rawVer) {
  const v = asObj(rawVer);
  const changelogHtml = keepHtml(v.description);
  const paid = asObj(v.paidAccess);
  const paidEndsAt = asStr(paid.endsAt);
  const paidActive =
    paid.permanent === true ||
    (paidEndsAt && new Date(paidEndsAt).getTime() > Date.now());
  return {
    id: asId(v.id),
    name: asStr(v.name) || "未命名版本",
    baseModel: asStr(v.baseModel),
    createdAt: asStr(v.publishedAt) || asStr(v.createdAt),
    changelog: stripHtml(v.description),
    ...(changelogHtml ? { changelogHtml } : {}),
    triggerWords: strArr(v.trainedWords),
    thumbnails: mapThumbnails(v.images),
    gallery: mapGalleryImages(v.images),
    paidAccessEndsAt: paidActive ? paidEndsAt || "permanent" : "",
    files: asArr(v.files)
      .map(mapFile)
      .sort((a, b) => Number(!!b.primary) - Number(!!a.primary) || a.name.localeCompare(b.name)),
  };
}

function mapModel(rawModel, preferVersionId) {
  const m = asObj(rawModel);
  const id = asId(m.id);
  let versions = asArr(m.modelVersions).map(mapVersion);
  if (preferVersionId) {
    const idx = versions.findIndex((v) => v.id === String(preferVersionId));
    if (idx > 0) {
      const [picked] = versions.splice(idx, 1);
      versions = [picked, ...versions];
    }
  }
  const typeKey = Object.entries(TYPE_MAP).find(
    ([, apiType]) => apiType.toLowerCase() === asStr(m.type).toLowerCase(),
  )?.[0];
  const stats = asObj(m.stats);
  const creator = asObj(m.creator);
  const author = asStr(creator.username) || "未知作者";
  const authorImage = safeHttpsUrl(creator.image);
  const pageUrl = `${SITE}/models/${id}`;
  const authorUrl = author !== "未知作者" ? `${SITE}/user/${encodeURIComponent(author)}` : "";
  const rawHtml = keepHtml(m.description);
  const linkHeader = authorUrl
    ? `<p><strong>作者主页：</strong><a href="${authorUrl}">${escapeHtml(author)} (civitai.red)</a> ｜ <strong>模型原页：</strong><a href="${pageUrl}">civitai.red/models/${id}</a></p>`
    : `<p><strong>模型原页：</strong><a href="${pageUrl}">civitai.red/models/${id}</a></p>`;
  const descriptionHtml = rawHtml
    ? `${linkHeader}${rawHtml}`
    : `${linkHeader}${m.description ? `<p>${escapeHtml(stripHtml(m.description))}</p>` : ""}`;
  return {
    id,
    name: asStr(m.name) || "未命名模型",
    author,
    authorImage,
    authorUrl,
    description: stripHtml(m.description),
    descriptionHtml,
    descriptionFormat: "html",
    type: typeKey ?? "other",
    baseModel: versions[0]?.baseModel || "未标注",
    tags: strArr(m.tags),
    thumbnails: [...new Set(versions.flatMap((v) => v.thumbnails || []))].slice(0, 12),
    downloadCount: asNum(stats.downloadCount),
    thumbsUpCount: asNum(stats.thumbsUpCount),
    rating: asNum(stats.rating),
    createdAt: asStr(m.createdAt) || versions.at(-1)?.createdAt || "",
    updatedAt: asStr(m.updatedAt) || versions[0]?.createdAt || "",
    pageUrl,
    availability:
      m.mode === "Archived"
        ? "此模型已归档，暂不提供下载"
        : m.mode === "TakenDown"
          ? "此模型已下架"
          : undefined,
    versions,
  };
}

function buildSearchUrl(params, override) {
  const u = new URL(`${API}/models`);
  u.searchParams.set("limit", String(Math.min(100, Math.max(1, params.limit || 24))));
  u.searchParams.set("nsfw", "true");
  u.searchParams.set("primaryFileOnly", "true");

  if (override?.username) {
    u.searchParams.set("username", override.username);
  } else if (override?.tag) {
    u.searchParams.set("tag", override.tag);
  } else if (asStr(params.search).trim()) {
    const key = { name: "query", author: "username", tag: "tag" }[params.searchBy] || "query";
    u.searchParams.set(key, params.search.trim());
  }

  for (const t of asArr(params.types)) {
    if (TYPE_MAP[t]) u.searchParams.append("types", TYPE_MAP[t]);
  }
  for (const bm of asArr(params.baseModels)) {
    if (bm) u.searchParams.append("baseModels", bm);
  }
  if (params.sort) u.searchParams.set("sort", params.sort);
  if (params.period) u.searchParams.set("period", params.period);
  if (params.cursor?.startsWith("cursor:")) {
    u.searchParams.set("cursor", params.cursor.slice(7));
  } else if (params.cursor?.startsWith("page:")) {
    u.searchParams.set("page", params.cursor.slice(5));
  }
  return u.href;
}

function parseNextCursor(meta) {
  if (meta.nextCursor !== undefined && meta.nextCursor !== null && meta.nextCursor !== "") {
    return `cursor:${String(meta.nextCursor)}`;
  }
  if (!meta.nextPage) return undefined;
  const u = new URL(asStr(meta.nextPage), SITE);
  if (!ALLOWED_ORIGINS.has(u.origin) || u.pathname !== "/api/v1/models") {
    throw Error("Civitai 返回了无效的分页地址");
  }
  const c = u.searchParams.get("cursor");
  if (c) return `cursor:${c}`;
  const p = u.searchParams.get("page");
  return p && /^\d+$/.test(p) ? `page:${p}` : undefined;
}

function formatBytes(bytes) {
  if (!bytes) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  let val = bytes;
  let i = 0;
  while (val >= 1024 && i < units.length - 1) {
    val /= 1024;
    i++;
  }
  return `${val.toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

function formatCount(n) {
  if (n >= 10000) return `${(n / 10000).toFixed(1)}w`;
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return String(n || 0);
}

function formatDateShort(iso) {
  if (!iso) return "";
  return asStr(iso).slice(0, 10);
}

function copyText(text, toast, label = "已复制") {
  const val = asStr(text);
  if (!val) return;
  const done = () => toast?.success?.(label);
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    navigator.clipboard.writeText(val).then(done).catch(() => fallbackCopy(val, done));
  } else {
    fallbackCopy(val, done);
  }
}

function fallbackCopy(val, done) {
  try {
    const el = document.createElement("textarea");
    el.value = val;
    el.style.position = "fixed";
    el.style.opacity = "0";
    document.body.appendChild(el);
    el.select();
    document.execCommand("copy");
    el.remove();
    done?.();
  } catch {}
}

function withPreferredVersion(model, preferVersionId) {
  if (!model || !preferVersionId) {
    return model ? { ...model, versions: model.versions.slice() } : model;
  }
  const target = String(preferVersionId);
  const versions = model.versions.slice();
  const idx = versions.findIndex((v) => v.id === target);
  if (idx > 0) {
    const [picked] = versions.splice(idx, 1);
    versions.unshift(picked);
  }
  return {
    ...model,
    baseModel: versions[0]?.baseModel || model.baseModel,
    versions,
  };
}

async function fetchModelCached(fetcher, modelId, preferVersionId, forceRefresh = false) {
  const id = asId(modelId);
  if (!forceRefresh) {
    const cached = sessionCaches.model.get(id);
    if (cached) return withPreferredVersion(cached, preferVersionId);
  }
  const data = await fetcher(`${API}/models/${id}`);
  const canonical = mapModel(data);
  sessionCaches.model.set(id, canonical);
  return withPreferredVersion(canonical, preferVersionId);
}

async function fetchVersionModelIdCached(fetcher, versionId, forceRefresh = false) {
  const vid = asId(versionId);
  if (!forceRefresh) {
    const cached = sessionCaches.versionToModel.get(vid);
    if (cached) return cached;
  }
  const ver = asObj(await fetcher(`${API}/model-versions/${vid}`));
  const mid = asId(ver.modelId);
  sessionCaches.versionToModel.set(vid, mid);
  return mid;
}

async function fetchListCached(fetcher, url, forceRefresh = false) {
  if (!forceRefresh) {
    const cached = sessionCaches.list.get(url);
    if (cached) {
      return {
        items: cached.items.slice(),
        nextCursor: cached.nextCursor,
        total: cached.total,
      };
    }
  }
  const data = asObj(await fetcher(url));
  if (!Array.isArray(data.items)) throw Error("Civitai 返回了无效的模型列表");
  const meta = asObj(data.metadata);
  const result = {
    items: data.items.map((x) => mapModel(x)),
    nextCursor: parseNextCursor(meta),
    total: typeof meta.totalItems === "number" ? meta.totalItems : undefined,
  };
  sessionCaches.list.set(url, result);
  return {
    items: result.items.slice(),
    nextCursor: result.nextCursor,
    total: result.total,
  };
}

function createBrowserSession(api) {
  const omnibar = ref("");
  const view = ref("explore"); // explore | model | author
  const history = ref([]);
  const historyIndex = ref(-1);

  const loading = ref(false);
  const loadingMore = ref(false);
  const errorMsg = ref("");

  // Explore / Search state
  const exploreQuery = reactive({
    search: "",
    searchBy: "name",
    type: "",
    baseModel: "",
    sort: "Most Downloaded",
    period: "AllTime",
  });
  const exploreItems = shallowRef([]);
  const exploreNext = ref(undefined);
  const exploreTotal = ref(undefined);

  // Author state
  const authorName = ref("");
  const authorAvatar = ref("");
  const authorFilter = reactive({
    type: "",
    baseModel: "",
    sort: "Newest",
  });
  const authorItems = shallowRef([]);
  const authorNext = ref(undefined);
  const authorTotal = ref(undefined);

  // Model Detail state
  const currentModel = shallowRef(null);
  const activeVersionId = ref("");
  const activeImageIdx = ref(0);
  const showGenMeta = ref(false);

  // Persisted state via api.storage (only small user preferences)
  const savedAuthors = ref([]);
  const recentModels = ref([]);
  const saveDir = ref("");

  let exploreLoadedKey = "";
  let authorLoadedKey = "";
  const scrollByView = { explore: 0, author: 0, model: 0 };
  let lastModelTarget = null;
  let initialized = false;
  let disposed = false;
  let navSeq = 0;
  let scrollRestorer = null;

  const activeVersion = computed(() => {
    if (!currentModel.value) return null;
    return (
      currentModel.value.versions.find((v) => v.id === activeVersionId.value) ||
      currentModel.value.versions[0] ||
      null
    );
  });

  const activeGallery = computed(() => activeVersion.value?.gallery || []);
  const activeImage = computed(
    () => activeGallery.value[activeImageIdx.value] || activeGallery.value[0] || null,
  );

  const isAuthorSaved = computed(() =>
    savedAuthors.value.some((a) => a.username.toLowerCase() === authorName.value.toLowerCase()),
  );

  const canBack = computed(() => historyIndex.value > 0);
  const canForward = computed(() => historyIndex.value < history.value.length - 1);

  function exploreKey() {
    return JSON.stringify([
      exploreQuery.search,
      exploreQuery.searchBy,
      exploreQuery.type,
      exploreQuery.baseModel,
      exploreQuery.sort,
      exploreQuery.period,
    ]);
  }

  function authorKey() {
    return JSON.stringify([
      authorName.value.toLowerCase(),
      authorFilter.type,
      authorFilter.baseModel,
      authorFilter.sort,
    ]);
  }

  function setScrollRestorer(fn) {
    scrollRestorer = fn;
  }

  function requestScrollRestore() {
    scrollRestorer?.();
  }

  async function loadPersisted() {
    try {
      const [authors, recents, dir] = await Promise.all([
        api.storage.get("savedAuthors"),
        api.storage.get("recentModels"),
        api.storage.get("saveDir"),
      ]);
      if (disposed) return;
      if (Array.isArray(authors)) savedAuthors.value = authors;
      if (Array.isArray(recents)) recentModels.value = recents;
      if (typeof dir === "string") saveDir.value = dir;
    } catch {}
  }

  async function persistRecent(model) {
    if (disposed || !model) return;
    try {
      const entry = {
        id: model.id,
        name: model.name,
        author: model.author,
        versionId: activeVersionId.value || model.versions[0]?.id || "",
      };
      const list = [entry, ...recentModels.value.filter((x) => x.id !== model.id)].slice(0, 12);
      recentModels.value = list;
      await api.storage.set("recentModels", list);
    } catch {}
  }

  async function toggleSaveAuthor(username, avatar) {
    const u = asStr(username).trim();
    if (!u || u === "未知作者") return;
    const exists = savedAuthors.value.some((a) => a.username.toLowerCase() === u.toLowerCase());
    const next = exists
      ? savedAuthors.value.filter((a) => a.username.toLowerCase() !== u.toLowerCase())
      : [{ username: u, avatar: avatar || "" }, ...savedAuthors.value].slice(0, 24);
    savedAuthors.value = next;
    try {
      await api.storage.set("savedAuthors", next);
      api.ui.toast?.success?.(exists ? `已取消收藏作者 ${u}` : `已收藏作者 ${u}`);
    } catch {}
  }

  async function chooseSaveDir() {
    try {
      const picked = await api.ui.openDirectory({ title: "选择模型下载目录" });
      if (picked && !disposed) {
        saveDir.value = picked;
        await api.storage.set("saveDir", picked);
        api.ui.toast?.success?.("已更新默认下载目录");
      }
      return picked || "";
    } catch (e) {
      api.ui.toast?.error?.(`选择目录失败：${e?.message || e}`);
      return "";
    }
  }

  function pushHistory(entry) {
    const sliced = history.value.slice(0, historyIndex.value + 1);
    const last = sliced[sliced.length - 1];
    if (last && JSON.stringify(last) === JSON.stringify(entry)) return;
    sliced.push(entry);
    history.value = sliced.slice(-40);
    historyIndex.value = history.value.length - 1;
  }

  async function ensureInitialized() {
    if (initialized || disposed) return;
    initialized = true;
    await loadPersisted();
    if (disposed) return;
    await navigateEntry({ kind: "explore", search: "", searchBy: "name" }, true);
  }

  async function navigateEntry(entry, recordHistory = true) {
    if (disposed) return;
    errorMsg.value = "";
    if (recordHistory) pushHistory(entry);
    if (entry.kind === "explore") {
      view.value = "explore";
      if (entry.search !== undefined) exploreQuery.search = entry.search;
      if (entry.searchBy !== undefined) exploreQuery.searchBy = entry.searchBy;
      if (entry.type !== undefined) exploreQuery.type = entry.type;
      if (entry.baseModel !== undefined) exploreQuery.baseModel = entry.baseModel;
      omnibar.value = exploreQuery.search;
      const sameLoaded = exploreItems.value.length > 0 && exploreLoadedKey === exploreKey();
      if (recordHistory && !sameLoaded) scrollByView.explore = 0;
      await runExplore(false, false);
      requestScrollRestore();
    } else if (entry.kind === "model") {
      view.value = "model";
      const sameLoaded =
        currentModel.value?.id === String(entry.modelId) &&
        (!entry.versionId || activeVersionId.value === String(entry.versionId));
      omnibar.value = `${SITE}/models/${entry.modelId}${entry.versionId ? `?modelVersionId=${entry.versionId}` : ""}`;
      if (recordHistory && !sameLoaded) scrollByView.model = 0;
      await loadModel(entry.modelId, entry.versionId, false);
      requestScrollRestore();
    } else if (entry.kind === "author") {
      view.value = "author";
      authorName.value = entry.username;
      if (entry.avatar !== undefined) authorAvatar.value = entry.avatar || "";
      else if (authorLoadedKey && JSON.parse(authorLoadedKey)[0] !== entry.username.toLowerCase()) {
        authorAvatar.value = "";
      }
      omnibar.value = `${SITE}/user/${encodeURIComponent(entry.username)}`;
      const sameLoaded = authorItems.value.length > 0 && authorLoadedKey === authorKey();
      if (recordHistory && !sameLoaded) scrollByView.author = 0;
      await runAuthor(false, false);
      requestScrollRestore();
    }
  }

  async function goBack() {
    if (!canBack.value) return;
    historyIndex.value--;
    await navigateEntry(history.value[historyIndex.value], false);
  }

  async function goForward() {
    if (!canForward.value) return;
    historyIndex.value++;
    await navigateEntry(history.value[historyIndex.value], false);
  }

  async function submitOmnibar(rawInput) {
    if (disposed) return;
    const input = rawInput !== undefined ? asStr(rawInput) : omnibar.value;
    const parsed = parseCivitaiInput(input);
    if (parsed.kind === "model") {
      await navigateEntry({ kind: "model", modelId: parsed.modelId, versionId: parsed.versionId });
    } else if (parsed.kind === "version") {
      const seq = ++navSeq;
      loading.value = true;
      errorMsg.value = "";
      try {
        const mid = await fetchVersionModelIdCached((u) => api.http.getJson(u), parsed.versionId, false);
        if (disposed || seq !== navSeq) return;
        await navigateEntry({ kind: "model", modelId: mid, versionId: parsed.versionId });
      } catch (e) {
        if (disposed || seq !== navSeq) return;
        errorMsg.value = `无法解析版本链接：${e?.message || e}`;
        loading.value = false;
      }
    } else if (parsed.kind === "author") {
      await navigateEntry({ kind: "author", username: parsed.username });
    } else {
      exploreQuery.search = parsed.text;
      exploreQuery.searchBy = "name";
      await navigateEntry({ kind: "explore", search: parsed.text, searchBy: "name" });
    }
  }

  async function runExplore(more = false, forceRefresh = false) {
    if (disposed) return;
    const key = exploreKey();
    if (!more && !forceRefresh && exploreItems.value.length > 0 && exploreLoadedKey === key && !errorMsg.value) {
      return;
    }
    if (more && !exploreNext.value) return;
    const seq = ++navSeq;
    if (more) loadingMore.value = true;
    else loading.value = true;
    errorMsg.value = "";
    try {
      const url = buildSearchUrl({
        search: exploreQuery.search,
        searchBy: exploreQuery.searchBy,
        types: exploreQuery.type ? [exploreQuery.type] : [],
        baseModels: exploreQuery.baseModel ? [exploreQuery.baseModel] : [],
        sort: exploreQuery.sort,
        period: exploreQuery.period,
        limit: 24,
        cursor: more ? exploreNext.value : undefined,
      });
      const result = await fetchListCached((u) => api.http.getJson(u), url, forceRefresh);
      if (disposed || seq !== navSeq) return;
      exploreItems.value = more ? [...exploreItems.value, ...result.items] : result.items;
      exploreNext.value = result.nextCursor;
      exploreTotal.value = result.total;
      exploreLoadedKey = key;
    } catch (e) {
      if (disposed || seq !== navSeq) return;
      errorMsg.value = `加载模型列表失败：${e?.message || e}`;
    } finally {
      if (!disposed && seq === navSeq) {
        loading.value = false;
        loadingMore.value = false;
      }
    }
  }

  async function runAuthor(more = false, forceRefresh = false) {
    if (disposed || !authorName.value) return;
    const key = authorKey();
    if (!more && !forceRefresh && authorItems.value.length > 0 && authorLoadedKey === key && !errorMsg.value) {
      return;
    }
    if (more && !authorNext.value) return;
    const seq = ++navSeq;
    if (more) loadingMore.value = true;
    else loading.value = true;
    errorMsg.value = "";
    try {
      const url = buildSearchUrl(
        {
          types: authorFilter.type ? [authorFilter.type] : [],
          baseModels: authorFilter.baseModel ? [authorFilter.baseModel] : [],
          sort: authorFilter.sort,
          period: "AllTime",
          limit: 24,
          cursor: more ? authorNext.value : undefined,
        },
        { username: authorName.value },
      );
      const result = await fetchListCached((u) => api.http.getJson(u), url, forceRefresh);
      if (disposed || seq !== navSeq) return;
      if (!authorAvatar.value && result.items[0]?.authorImage) {
        authorAvatar.value = result.items[0].authorImage;
      }
      authorItems.value = more ? [...authorItems.value, ...result.items] : result.items;
      authorNext.value = result.nextCursor;
      authorTotal.value = result.total;
      authorLoadedKey = key;
    } catch (e) {
      if (disposed || seq !== navSeq) return;
      errorMsg.value = `加载作者作品失败：${e?.message || e}`;
    } finally {
      if (!disposed && seq === navSeq) {
        loading.value = false;
        loadingMore.value = false;
      }
    }
  }

  function applyModel(model, preferVersionId) {
    currentModel.value = model;
    const nextVid =
      preferVersionId && model.versions.some((v) => v.id === String(preferVersionId))
        ? String(preferVersionId)
        : model.versions[0]?.id || "";
    activeVersionId.value = nextVid;
    activeImageIdx.value = 0;
    showGenMeta.value = false;
    lastModelTarget = { modelId: model.id, versionId: nextVid };
    persistRecent(model);
  }

  async function loadModel(modelId, preferVersionId, forceRefresh = false) {
    if (disposed) return;
    const id = asId(modelId);
    lastModelTarget = { modelId: id, versionId: preferVersionId ? String(preferVersionId) : "" };

    if (!forceRefresh && currentModel.value?.id === id && !errorMsg.value) {
      if (preferVersionId && currentModel.value.versions.some((v) => v.id === String(preferVersionId))) {
        const nextVid = String(preferVersionId);
        if (activeVersionId.value !== nextVid) {
          activeVersionId.value = nextVid;
          activeImageIdx.value = 0;
          showGenMeta.value = false;
          persistRecent(currentModel.value);
        }
      }
      return;
    }

    if (!forceRefresh) {
      const cached = sessionCaches.model.get(id);
      if (cached) {
        applyModel(withPreferredVersion(cached, preferVersionId), preferVersionId);
        loading.value = false;
        errorMsg.value = "";
        return;
      }
    }

    const seq = ++navSeq;
    loading.value = true;
    errorMsg.value = "";
    if (!forceRefresh || currentModel.value?.id !== id) {
      currentModel.value = null;
      activeImageIdx.value = 0;
      showGenMeta.value = false;
    }
    try {
      const model = await fetchModelCached((u) => api.http.getJson(u), id, preferVersionId, forceRefresh);
      if (disposed || seq !== navSeq) return;
      applyModel(model, preferVersionId);
    } catch (e) {
      if (disposed || seq !== navSeq) return;
      errorMsg.value = `加载模型详情失败：${e?.message || e}`;
    } finally {
      if (!disposed && seq === navSeq) {
        loading.value = false;
      }
    }
  }

  async function refreshCurrent() {
    if (disposed) return;
    if (view.value === "explore") {
      await runExplore(false, true);
    } else if (view.value === "author") {
      await runAuthor(false, true);
    } else if (view.value === "model") {
      const targetId = currentModel.value?.id || lastModelTarget?.modelId;
      const targetVerId = activeVersionId.value || lastModelTarget?.versionId;
      if (targetId) await loadModel(targetId, targetVerId, true);
    }
    requestScrollRestore();
  }

  async function directDownload(file) {
    const ver = activeVersion.value;
    if (!ver) return;
    let dir = saveDir.value;
    if (!dir) {
      dir = await chooseSaveDir();
      if (!dir) return;
    }
    try {
      await api.downloads.enqueue({
        url: `${SITE}/api/download/models/${ver.id}?fileId=${file.id}`,
        filename: file.name,
        directory: dir,
        platformSource: "Civitai Red",
      });
      api.ui.toast?.success?.(`已加入下载队列：${file.name}`);
    } catch (e) {
      api.ui.toast?.error?.(`加入下载失败：${e?.message || e}`);
    }
  }

  function openInMarket(queryText) {
    if (typeof api.models?.openMarket === "function") {
      api.models.openMarket(queryText);
    } else {
      api.ui.toast?.warning?.("当前环境不支持直接打开模型市场");
    }
  }

  function openExternal(url) {
    const safe = safeHttpsUrl(url);
    if (!safe) return;
    api.shell.openExternal(safe).catch((e) => {
      api.ui.toast?.error?.(`打开链接失败：${e?.message || e}`);
    });
  }

  function onRichTextClick(ev) {
    const a = ev.target?.closest?.("a");
    if (!a || !a.href) return;
    ev.preventDefault();
    const parsed = parseCivitaiInput(a.href);
    if (parsed.kind === "model") {
      navigateEntry({ kind: "model", modelId: parsed.modelId, versionId: parsed.versionId });
    } else if (parsed.kind === "version") {
      submitOmnibar(a.href);
    } else if (parsed.kind === "author") {
      navigateEntry({ kind: "author", username: parsed.username });
    } else {
      openExternal(a.href);
    }
  }

  function selectVersion(vid) {
    activeVersionId.value = vid;
    activeImageIdx.value = 0;
    showGenMeta.value = false;
    if (currentModel.value) {
      lastModelTarget = { modelId: currentModel.value.id, versionId: vid };
      omnibar.value = `${SITE}/models/${currentModel.value.id}?modelVersionId=${vid}`;
      persistRecent(currentModel.value);
    }
  }

  function dispose() {
    disposed = true;
    navSeq++;
    scrollRestorer = null;
    exploreItems.value = [];
    authorItems.value = [];
    currentModel.value = null;
    history.value = [];
    historyIndex.value = -1;
    exploreLoadedKey = "";
    authorLoadedKey = "";
    lastModelTarget = null;
    initialized = false;
    scrollByView.explore = 0;
    scrollByView.author = 0;
    scrollByView.model = 0;
    clearSessionCaches();
  }

  return {
    omnibar,
    view,
    loading,
    loadingMore,
    errorMsg,
    exploreQuery,
    exploreItems,
    exploreNext,
    exploreTotal,
    authorName,
    authorAvatar,
    authorFilter,
    authorItems,
    authorNext,
    authorTotal,
    currentModel,
    activeVersionId,
    activeImageIdx,
    showGenMeta,
    savedAuthors,
    recentModels,
    saveDir,
    scrollByView,
    activeVersion,
    activeGallery,
    activeImage,
    isAuthorSaved,
    canBack,
    canForward,
    setScrollRestorer,
    ensureInitialized,
    navigateEntry,
    goBack,
    goForward,
    submitOmnibar,
    runExplore,
    runAuthor,
    loadModel,
    refreshCurrent,
    toggleSaveAuthor,
    chooseSaveDir,
    directDownload,
    openInMarket,
    openExternal,
    onRichTextClick,
    selectVersion,
    dispose,
  };
}

function createBrowserComponent(api, session) {
  return defineComponent({
    name: "CivitaiRedBrowser",
    setup() {
      const bodyRef = ref(null);
      const {
        omnibar,
        view,
        loading,
        loadingMore,
        errorMsg,
        exploreQuery,
        exploreItems,
        exploreNext,
        authorName,
        authorAvatar,
        authorFilter,
        authorItems,
        authorNext,
        authorTotal,
        currentModel,
        activeImageIdx,
        showGenMeta,
        savedAuthors,
        recentModels,
        saveDir,
        scrollByView,
        activeVersion,
        activeGallery,
        activeImage,
        isAuthorSaved,
        canBack,
        canForward,
        navigateEntry,
        goBack,
        goForward,
        submitOmnibar,
        runExplore,
        runAuthor,
        refreshCurrent,
        toggleSaveAuthor,
        chooseSaveDir,
        directDownload,
        openInMarket,
        openExternal,
        onRichTextClick,
        selectVersion,
      } = session;

      function restoreScroll() {
        nextTick(() => {
          const el = bodyRef.value;
          if (!el) return;
          el.scrollTop = scrollByView[view.value] || 0;
        });
      }

      function onBodyScroll(ev) {
        const el = ev?.target || bodyRef.value;
        if (!el) return;
        scrollByView[view.value] = el.scrollTop || 0;
      }

      function renderCard(item) {
        const cover = item.thumbnails[0];
        return h("div", { class: "cr-card", key: item.id }, [
          h(
            "div",
            {
              class: "cr-card-cover",
              onClick: () =>
                navigateEntry({
                  kind: "model",
                  modelId: item.id,
                  versionId: item.versions[0]?.id,
                }),
            },
            [
              cover
                ? h("img", { src: cover, alt: item.name, loading: "lazy" })
                : h("div", { class: "cr-card-placeholder" }, "暂无封面"),
              h("div", { class: "cr-card-badges" }, [
                h("span", { class: "cr-badge" }, TYPE_LABELS[item.type] || item.type),
                item.baseModel ? h("span", { class: "cr-badge" }, item.baseModel) : null,
              ]),
            ],
          ),
          h("div", { class: "cr-card-info" }, [
            h(
              "div",
              {
                class: "cr-card-title",
                title: item.name,
                onClick: () =>
                  navigateEntry({
                    kind: "model",
                    modelId: item.id,
                    versionId: item.versions[0]?.id,
                  }),
              },
              item.name,
            ),
            h("div", { class: "cr-card-meta" }, [
              h(
                "button",
                {
                  class: "cr-author-link",
                  title: `查看作者 ${item.author} 的主页`,
                  onClick: (ev) => {
                    ev.stopPropagation();
                    navigateEntry({
                      kind: "author",
                      username: item.author,
                      avatar: item.authorImage,
                    });
                  },
                },
                [
                  item.authorImage
                    ? h("img", { src: item.authorImage, class: "cr-avatar", alt: item.author })
                    : null,
                  h("span", `@${item.author}`),
                ],
              ),
              h("span", `↓${formatCount(item.downloadCount)}  ♥${formatCount(item.thumbsUpCount)}`),
            ]),
          ]),
        ]);
      }

      onMounted(async () => {
        session.setScrollRestorer(restoreScroll);
        await session.ensureInitialized();
        restoreScroll();
      });

      onBeforeUnmount(() => {
        if (bodyRef.value) {
          scrollByView[view.value] = bodyRef.value.scrollTop || 0;
        }
        session.setScrollRestorer(null);
      });

      return () => {
        const typeButtons = (currentType, onPick) =>
          Object.entries(TYPE_LABELS).map(([k, lbl]) =>
            h(
              "button",
              {
                class: ["cr-chip", currentType === k ? "cr-chip-active" : ""],
                onClick: () => onPick(k),
              },
              lbl,
            ),
          );

        const topbar = h("header", { class: "cr-topbar" }, [
          h("div", { class: "cr-nav-group" }, [
            h(
              "button",
              {
                class: "cr-btn cr-btn-icon",
                disabled: !canBack.value,
                title: "后退",
                onClick: goBack,
              },
              "←",
            ),
            h(
              "button",
              {
                class: "cr-btn cr-btn-icon",
                disabled: !canForward.value,
                title: "前进",
                onClick: goForward,
              },
              "→",
            ),
            h(
              "button",
              {
                class: "cr-btn cr-btn-icon",
                disabled: loading.value,
                title: "刷新当前页（跳过本次会话内存缓存）",
                onClick: () => refreshCurrent(),
              },
              "↻",
            ),
            h(
              "button",
              {
                class: ["cr-btn", view.value === "explore" ? "cr-btn-active" : ""],
                onClick: () =>
                  navigateEntry({
                    kind: "explore",
                    search: "",
                    searchBy: "name",
                  }),
              },
              "探索",
            ),
          ]),
          h(
            "form",
            {
              class: "cr-omnibar",
              onSubmit: (ev) => {
                ev.preventDefault();
                submitOmnibar();
              },
            },
            [
              h("input", {
                class: "cr-input",
                type: "text",
                value: omnibar.value,
                placeholder: "粘贴模型链接 / 模型ID / 作者链接 / @作者名，或输入关键词搜索…",
                onInput: (ev) => {
                  omnibar.value = ev.target.value;
                },
              }),
              h("button", { class: "cr-btn cr-btn-primary", type: "submit" }, "直达 / 搜索"),
            ],
          ),
          h(
            "button",
            {
              class: "cr-btn",
              title: "打开原生模型市场",
              onClick: () => openInMarket(omnibar.value.trim()),
            },
            "市场联动 ↗",
          ),
        ]);

        const shelf =
          savedAuthors.value.length || recentModels.value.length
            ? h("div", { class: "cr-shelf" }, [
                savedAuthors.value.length
                  ? h("div", { class: "cr-shelf-group" }, [
                      h("span", { class: "cr-shelf-label" }, "收藏作者:"),
                      ...savedAuthors.value.slice(0, 6).map((a) =>
                        h(
                          "button",
                          {
                            class: "cr-chip",
                            title: `打开作者 ${a.username} 主页`,
                            onClick: () =>
                              navigateEntry({
                                kind: "author",
                                username: a.username,
                                avatar: a.avatar,
                              }),
                          },
                          `@${a.username}`,
                        ),
                      ),
                    ])
                  : null,
                recentModels.value.length
                  ? h("div", { class: "cr-shelf-group" }, [
                      h("span", { class: "cr-shelf-label" }, "最近浏览:"),
                      ...recentModels.value.slice(0, 5).map((m) =>
                        h(
                          "button",
                          {
                            class: "cr-chip",
                            title: `${m.name} (@${m.author})`,
                            onClick: () =>
                              navigateEntry({
                                kind: "model",
                                modelId: m.id,
                                versionId: m.versionId,
                              }),
                          },
                          m.name,
                        ),
                      ),
                    ])
                  : null,
              ])
            : null;

        let bodyContent = null;

        if (view.value === "explore") {
          bodyContent = h("div", null, [
            h("div", { class: "cr-filters" }, [
              h(
                "div",
                { class: "cr-filter-types" },
                typeButtons(exploreQuery.type, (k) => {
                  exploreQuery.type = k;
                  runExplore(false);
                }),
              ),
              h("div", { class: "cr-filter-right" }, [
                h(
                  "select",
                  {
                    class: "cr-select",
                    value: exploreQuery.baseModel,
                    onChange: (ev) => {
                      exploreQuery.baseModel = ev.target.value;
                      runExplore(false);
                    },
                  },
                  [
                    h("option", { value: "" }, "全部基模"),
                    ...BASE_MODELS.map((bm) => h("option", { value: bm }, bm)),
                  ],
                ),
                h(
                  "select",
                  {
                    class: "cr-select",
                    value: exploreQuery.sort,
                    onChange: (ev) => {
                      exploreQuery.sort = ev.target.value;
                      runExplore(false);
                    },
                  },
                  SORTS.map((s) => h("option", { value: s.value }, s.label)),
                ),
                h(
                  "select",
                  {
                    class: "cr-select",
                    value: exploreQuery.period,
                    onChange: (ev) => {
                      exploreQuery.period = ev.target.value;
                      runExplore(false);
                    },
                  },
                  PERIODS.map((p) => h("option", { value: p.value }, p.label)),
                ),
              ]),
            ]),
            loading.value
              ? h("div", { class: "cr-status" }, "正在加载 Civitai Red 模型列表…")
              : exploreItems.value.length
                ? h("div", null, [
                    h("div", { class: "cr-grid" }, exploreItems.value.map(renderCard)),
                    exploreNext.value
                      ? h("div", { class: "cr-load-more" }, [
                          h(
                            "button",
                            {
                              class: "cr-btn",
                              disabled: loadingMore.value,
                              onClick: () => runExplore(true),
                            },
                            loadingMore.value ? "加载中…" : "加载更多",
                          ),
                        ])
                      : null,
                  ])
                : h("div", { class: "cr-status" }, "没有找到匹配的模型"),
          ]);
        } else if (view.value === "author") {
          const initial = (authorName.value || "?").slice(0, 1).toUpperCase();
          bodyContent = h("div", null, [
            h("div", { class: "cr-author-header" }, [
              authorAvatar.value
                ? h("img", { src: authorAvatar.value, class: "cr-avatar-lg", alt: authorName.value })
                : h("div", { class: "cr-avatar-lg cr-avatar-fallback" }, initial),
              h("div", null, [
                h("h2", { class: "cr-author-title" }, `@${authorName.value}`),
                h(
                  "div",
                  { class: "cr-author-sub" },
                  authorTotal.value !== undefined
                    ? `共 ${authorTotal.value} 个模型 · 已加载 ${authorItems.value.length} 个`
                    : `已加载 ${authorItems.value.length} 个模型`,
                ),
              ]),
              h("div", { class: "cr-author-actions" }, [
                h(
                  "button",
                  {
                    class: ["cr-btn", isAuthorSaved.value ? "cr-btn-active" : ""],
                    onClick: () => toggleSaveAuthor(authorName.value, authorAvatar.value),
                  },
                  isAuthorSaved.value ? "已收藏作者" : "收藏作者",
                ),
                h(
                  "button",
                  {
                    class: "cr-btn",
                    onClick: () => openInMarket(`@${authorName.value}`),
                  },
                  "去模型市场看该作者",
                ),
                h(
                  "button",
                  {
                    class: "cr-btn",
                    onClick: () => openExternal(`${SITE}/user/${encodeURIComponent(authorName.value)}`),
                  },
                  "原站主页 ↗",
                ),
              ]),
            ]),
            h("div", { class: "cr-filters" }, [
              h(
                "div",
                { class: "cr-filter-types" },
                typeButtons(authorFilter.type, (k) => {
                  authorFilter.type = k;
                  runAuthor(false);
                }),
              ),
              h("div", { class: "cr-filter-right" }, [
                h(
                  "select",
                  {
                    class: "cr-select",
                    value: authorFilter.baseModel,
                    onChange: (ev) => {
                      authorFilter.baseModel = ev.target.value;
                      runAuthor(false);
                    },
                  },
                  [
                    h("option", { value: "" }, "全部基模"),
                    ...BASE_MODELS.map((bm) => h("option", { value: bm }, bm)),
                  ],
                ),
                h(
                  "select",
                  {
                    class: "cr-select",
                    value: authorFilter.sort,
                    onChange: (ev) => {
                      authorFilter.sort = ev.target.value;
                      runAuthor(false);
                    },
                  },
                  SORTS.map((s) => h("option", { value: s.value }, s.label)),
                ),
              ]),
            ]),
            loading.value
              ? h("div", { class: "cr-status" }, `正在加载 @${authorName.value} 的全部作品…`)
              : authorItems.value.length
                ? h("div", null, [
                    h("div", { class: "cr-grid" }, authorItems.value.map(renderCard)),
                    authorNext.value
                      ? h("div", { class: "cr-load-more" }, [
                          h(
                            "button",
                            {
                              class: "cr-btn",
                              disabled: loadingMore.value,
                              onClick: () => runAuthor(true),
                            },
                            loadingMore.value ? "加载中…" : "加载更多",
                          ),
                        ])
                      : null,
                  ])
                : h("div", { class: "cr-status" }, "当前筛选下该作者暂无公开模型"),
          ]);
        } else if (view.value === "model") {
          const m = currentModel.value;
          const ver = activeVersion.value;
          if (loading.value && !m) {
            bodyContent = h("div", { class: "cr-status" }, "正在加载模型详情…");
          } else if (m) {
            const genMeta = activeImage.value?.meta || null;
            const marketLink = `${SITE}/models/${m.id}${ver ? `?modelVersionId=${ver.id}` : ""}`;
            bodyContent = h("div", null, [
              h("div", { class: "cr-detail-header" }, [
                h("div", { style: { minWidth: 0, flex: "1 1 320px" } }, [
                  h("h2", { class: "cr-detail-title" }, m.name),
                  h("div", { class: "cr-detail-meta" }, [
                    h(
                      "button",
                      {
                        class: "cr-btn cr-btn-sm",
                        title: `进入作者 @${m.author} 的主页`,
                        onClick: () =>
                          navigateEntry({
                            kind: "author",
                            username: m.author,
                            avatar: m.authorImage,
                          }),
                      },
                      [
                        m.authorImage
                          ? h("img", { src: m.authorImage, class: "cr-avatar", style: { width: "18px", height: "18px" } })
                          : null,
                        h("span", `@${m.author}（作者主页）`),
                      ],
                    ),
                    h("span", { class: "cr-badge cr-badge-soft" }, TYPE_LABELS[m.type] || m.type),
                    ver?.baseModel ? h("span", { class: "cr-badge cr-badge-soft" }, ver.baseModel) : null,
                    h("span", `↓ ${formatCount(m.downloadCount)}`),
                    h("span", `♥ ${formatCount(m.thumbsUpCount)}`),
                    m.updatedAt ? h("span", `更新于 ${formatDateShort(m.updatedAt)}`) : null,
                  ]),
                ]),
                h("div", { class: "cr-detail-actions" }, [
                  h(
                    "button",
                    {
                      class: "cr-btn cr-btn-primary",
                      onClick: () => openInMarket(marketLink),
                    },
                    "在模型市场打开 / 下载",
                  ),
                  h(
                    "button",
                    {
                      class: "cr-btn",
                      onClick: () => copyText(marketLink, api.ui.toast, "已复制模型链接"),
                    },
                    "复制链接",
                  ),
                  h(
                    "button",
                    {
                      class: "cr-btn",
                      onClick: () => openExternal(marketLink),
                    },
                    "原站打开 ↗",
                  ),
                ]),
              ]),
              h("div", { class: "cr-detail-grid" }, [
                // Left column: Gallery + Description + Changelog + Tags
                h("div", null, [
                  h("div", { class: "cr-panel" }, [
                    activeImage.value
                      ? h("div", null, [
                          h("div", { class: "cr-stage" }, [
                            h("img", {
                              src: activeImage.value.preview || activeImage.value.raw,
                              alt: m.name,
                            }),
                            activeGallery.value.length > 1
                              ? h(
                                  "button",
                                  {
                                    class: "cr-stage-btn cr-stage-prev",
                                    onClick: () => {
                                      activeImageIdx.value =
                                        (activeImageIdx.value - 1 + activeGallery.value.length) %
                                        activeGallery.value.length;
                                    },
                                  },
                                  "‹",
                                )
                              : null,
                            activeGallery.value.length > 1
                              ? h(
                                  "button",
                                  {
                                    class: "cr-stage-btn cr-stage-next",
                                    onClick: () => {
                                      activeImageIdx.value =
                                        (activeImageIdx.value + 1) % activeGallery.value.length;
                                    },
                                  },
                                  "›",
                                )
                              : null,
                            h(
                              "span",
                              { class: "cr-stage-counter" },
                              `${activeImageIdx.value + 1} / ${activeGallery.value.length}`,
                            ),
                          ]),
                          activeGallery.value.length > 1
                            ? h(
                                "div",
                                { class: "cr-thumbs" },
                                activeGallery.value.map((im, idx) =>
                                  h(
                                    "div",
                                    {
                                      class: [
                                        "cr-thumb",
                                        idx === activeImageIdx.value ? "cr-thumb-active" : "",
                                      ],
                                      onClick: () => {
                                        activeImageIdx.value = idx;
                                      },
                                    },
                                    [h("img", { src: im.thumb || im.preview, alt: `预览 ${idx + 1}` })],
                                  ),
                                ),
                              )
                            : null,
                          genMeta
                            ? h("div", { class: "cr-gen-meta" }, [
                                h("div", { class: "cr-panel-title", style: { marginBottom: "6px" } }, [
                                  h("span", "例图生成参数"),
                                  h("div", { style: { display: "flex", gap: "6px" } }, [
                                    genMeta.prompt
                                      ? h(
                                          "button",
                                          {
                                            class: "cr-btn cr-btn-sm",
                                            onClick: () =>
                                              copyText(genMeta.prompt, api.ui.toast, "已复制正面提示词"),
                                          },
                                          "复制 Prompt",
                                        )
                                      : null,
                                    h(
                                      "button",
                                      {
                                        class: "cr-btn cr-btn-sm",
                                        onClick: () => {
                                          showGenMeta.value = !showGenMeta.value;
                                        },
                                      },
                                      showGenMeta.value ? "收起" : "展开",
                                    ),
                                  ]),
                                ]),
                                showGenMeta.value
                                  ? h("div", null, [
                                      genMeta.prompt
                                        ? h("div", { class: "cr-prompt-box" }, String(genMeta.prompt))
                                        : null,
                                      genMeta.negativePrompt
                                        ? h("div", null, [
                                            h("div", { class: "cr-author-sub" }, "负面提示词："),
                                            h(
                                              "div",
                                              { class: "cr-prompt-box" },
                                              String(genMeta.negativePrompt),
                                            ),
                                          ])
                                        : null,
                                      h("div", { class: "cr-kv-row" }, [
                                        genMeta.Model ? h("span", `底模：${genMeta.Model}`) : null,
                                        genMeta.sampler ? h("span", `采样器：${genMeta.sampler}`) : null,
                                        genMeta.steps ? h("span", `步数：${genMeta.steps}`) : null,
                                        genMeta.cfgScale ? h("span", `CFG：${genMeta.cfgScale}`) : null,
                                        genMeta.seed !== undefined ? h("span", `Seed：${genMeta.seed}`) : null,
                                      ]),
                                    ])
                                  : null,
                              ])
                            : null,
                        ])
                      : h("div", { class: "cr-status" }, "当前版本暂无静态预览图"),
                  ]),
                  h("div", { class: "cr-panel" }, [
                    h("div", { class: "cr-panel-title" }, "模型介绍"),
                    h("div", {
                      class: "cr-richtext",
                      innerHTML: sanitizeRichHtml(m.descriptionHtml || m.description),
                      onClick: onRichTextClick,
                    }),
                    m.tags.length
                      ? h(
                          "div",
                          { class: "cr-chips-wrap", style: { marginTop: "12px" } },
                          m.tags.map((tag) =>
                            h(
                              "button",
                              {
                                class: "cr-chip",
                                title: `按标签搜索：${tag}`,
                                onClick: () =>
                                  navigateEntry({
                                    kind: "explore",
                                    search: tag,
                                    searchBy: "tag",
                                  }),
                              },
                              `#${tag}`,
                            ),
                          ),
                        )
                      : null,
                  ]),
                  ver?.changelogHtml || ver?.changelog
                    ? h("div", { class: "cr-panel" }, [
                        h("div", { class: "cr-panel-title" }, `${ver.name} · 版本说明`),
                        h("div", {
                          class: "cr-richtext",
                          innerHTML: sanitizeRichHtml(ver.changelogHtml || ver.changelog),
                          onClick: onRichTextClick,
                        }),
                      ])
                    : null,
                ]),
                // Right column: Versions + Trigger Words + Files/Download
                h("div", null, [
                  h("div", { class: "cr-panel" }, [
                    h("div", { class: "cr-panel-title" }, `版本切换（共 ${m.versions.length} 个）`),
                    h(
                      "div",
                      { class: "cr-versions" },
                      m.versions.map((v) =>
                        h(
                          "button",
                          {
                            class: ["cr-btn cr-btn-sm", v.id === ver?.id ? "cr-btn-active" : ""],
                            onClick: () => selectVersion(v.id),
                          },
                          v.name,
                        ),
                      ),
                    ),
                    ver
                      ? h("div", { class: "cr-ver-meta" }, [
                          ver.baseModel ? h("span", { class: "cr-badge cr-badge-accent" }, ver.baseModel) : null,
                          ver.createdAt ? h("span", `发布于 ${formatDateShort(ver.createdAt)}`) : null,
                          ver.paidAccessEndsAt
                            ? h(
                                "span",
                                { class: "cr-badge cr-badge-warn" },
                                ver.paidAccessEndsAt === "permanent"
                                  ? "需付费解锁"
                                  : `抢先体验至 ${formatDateShort(ver.paidAccessEndsAt)}`,
                              )
                            : null,
                        ])
                      : null,
                  ]),
                  ver?.triggerWords?.length
                    ? h("div", { class: "cr-panel" }, [
                        h("div", { class: "cr-panel-title" }, [
                          h("span", "触发词"),
                          h(
                            "button",
                            {
                              class: "cr-btn cr-btn-sm",
                              onClick: () =>
                                copyText(ver.triggerWords.join(", "), api.ui.toast, "已复制全部触发词"),
                            },
                            "复制全部",
                          ),
                        ]),
                        h(
                          "div",
                          { class: "cr-chips-wrap" },
                          ver.triggerWords.map((w) =>
                            h(
                              "button",
                              {
                                class: "cr-chip cr-chip-copy",
                                title: `点击复制：${w}`,
                                onClick: () => copyText(w, api.ui.toast, `已复制：${w}`),
                              },
                              w,
                            ),
                          ),
                        ),
                      ])
                    : null,
                  h("div", { class: "cr-panel" }, [
                    h("div", { class: "cr-panel-title" }, "文件与下载"),
                    h("div", { class: "cr-dir-bar" }, [
                      h(
                        "span",
                        { class: "cr-dir-path", title: saveDir.value || "尚未设置" },
                        saveDir.value ? `保存至：${saveDir.value}` : "直下目录：点击右侧选择",
                      ),
                      h(
                        "button",
                        { class: "cr-btn cr-btn-sm", onClick: chooseSaveDir },
                        "选择目录",
                      ),
                    ]),
                    ...(ver?.files || []).map((f) =>
                      h("div", { class: "cr-file-card", key: f.id }, [
                        h("div", { class: "cr-file-name" }, f.name),
                        h("div", { class: "cr-file-meta" }, [
                          h("span", formatBytes(f.size)),
                          h("span", f.format),
                          f.primary ? h("span", { class: "cr-badge cr-badge-accent" }, "主文件") : null,
                          f.sha256 ? h("span", `SHA256: ${f.sha256.slice(0, 10)}…`) : null,
                        ]),
                        h("div", { class: "cr-file-actions" }, [
                          h(
                            "button",
                            {
                              class: "cr-btn cr-btn-primary cr-btn-sm",
                              disabled: !f.downloadable,
                              onClick: () => directDownload(f),
                            },
                            "直下",
                          ),
                          h(
                            "button",
                            {
                              class: "cr-btn cr-btn-sm",
                              onClick: () => openInMarket(marketLink),
                            },
                            "市场下载",
                          ),
                          h(
                            "button",
                            {
                              class: "cr-btn cr-btn-sm",
                              onClick: () =>
                                copyText(
                                  `${SITE}/api/download/models/${ver.id}?fileId=${f.id}`,
                                  api.ui.toast,
                                  "已复制下载链接",
                                ),
                            },
                            "复制直链",
                          ),
                        ]),
                      ]),
                    ),
                  ]),
                ]),
              ]),
            ]);
          }
        }

        return h("div", { class: "cr-root" }, [
          topbar,
          shelf,
          h("main", { class: "cr-body", ref: bodyRef, onScroll: onBodyScroll }, [
            errorMsg.value ? h("div", { class: "cr-error" }, errorMsg.value) : null,
            bodyContent,
          ]),
        ]);
      };
    },
  });
}

const civitaiPlugin = {
  modelMarkets: [
    {
      id: "civitai",
      name: "Civitai Red",
      homepage: SITE,
      apiOrigins: ["https://civitai.red", "https://civitai.com"],
      capabilities: {
        types: Object.keys(TYPE_MAP),
        baseModels: BASE_MODELS,
        searchBy: ["name", "author", "tag"],
        sorts: SORTS,
        periods: PERIODS,
        apiKey: {
          label: "Civitai API Key",
          helpUrl: `${SITE}/user/account`,
        },
      },
      async search(params, ctx) {
        const parsed = parseCivitaiInput(params.search);
        if (parsed.kind === "model") {
          if (params.cursor) return { items: [], total: 1 };
          const model = await fetchModelCached((u) => ctx.http.getJson(u), parsed.modelId, parsed.versionId, false);
          return { items: [model], total: 1 };
        }
        if (parsed.kind === "version") {
          if (params.cursor) return { items: [], total: 1 };
          const mid = await fetchVersionModelIdCached((u) => ctx.http.getJson(u), parsed.versionId, false);
          const model = await fetchModelCached((u) => ctx.http.getJson(u), mid, parsed.versionId, false);
          return { items: [model], total: 1 };
        }
        const url =
          parsed.kind === "author"
            ? buildSearchUrl(params, { username: parsed.username })
            : buildSearchUrl(params);
        return fetchListCached((u) => ctx.http.getJson(u), url, false);
      },
      async getDetail(id, ctx) {
        return fetchModelCached((u) => ctx.http.getJson(u), id, undefined, false);
      },
      async resolveDownload(req, ctx) {
        const ver = asObj(await ctx.http.getJson(`${API}/model-versions/${asId(req.versionId)}`));
        if (asId(ver.modelId) !== req.modelId) throw Error("文件所属模型已变更，请刷新详情");
        const rawFile = asArr(ver.files).find((f) => asId(asObj(f).id) === req.fileId);
        if (!rawFile || !safeHttpsUrl(asObj(rawFile).downloadUrl)) {
          throw Error("此文件已不可下载，请刷新详情或查看原站");
        }
        const file = mapFile(rawFile);
        const u = new URL(safeHttpsUrl(asObj(rawFile).downloadUrl));
        if (!ALLOWED_ORIGINS.has(u.origin) || !u.pathname.startsWith("/api/download/models/")) {
          throw Error("Civitai 返回了无效的文件下载地址");
        }
        u.searchParams.set("fileId", file.id);
        return {
          url: await ctx.http.resolveDownload(u.href),
          filename: file.name,
          size: file.size,
        };
      },
    },
  ],
  activate(api) {
    const session = createBrowserSession(api);
    const BrowserComp = createBrowserComponent(api, session);
    if (typeof api.onDispose === "function") {
      api.onDispose(() => session.dispose());
    }
    if (typeof api.contribute?.page === "function") {
      api.contribute.page({
        id: "browser",
        label: "Civitai Red",
        icon: "i-lucide-flame",
        entry: "sidebar",
        component: BrowserComp,
      });
    }
    if (typeof api.contribute?.command === "function") {
      api.contribute.command({
        id: "open-browser",
        label: "打开 Civitai Red（模型链接直达 / 作者主页）",
        icon: "i-lucide-flame",
        keywords: ["civitai", "red", "lora", "url", "author", "作者", "模型"],
        run: () => api.ui.openPage("browser"),
      });
    }
  },
};

export { civitaiPlugin, civitaiPlugin as default };
