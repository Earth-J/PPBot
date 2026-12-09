import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

import { GAMETA_BASE_URL } from "../constants.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
export const PANEL_CACHE_DIR = resolve(__dirname, "../../data/wiki-panels-cache");

const MAX_RAM_ITEMS = 80;
const PAGE_TIMEOUT_MS = 18_000;
const PANEL_CACHE_SCHEMA_VERSION = 2;
export const PANEL_CACHE_TTL_MS =
  Math.max(1, Number(process.env.WIKI_PANEL_TTL_HOURS || 24)) * 60 * 60 * 1000;

function isPanelCacheExpired(cachedAt) {
  return !Number.isFinite(cachedAt) || Date.now() - cachedAt >= PANEL_CACHE_TTL_MS;
}

const ramCache = new Map();
const inFlightCaptures = new Map();

let browserPromise = null;
let sharedContext = null;

function findSystemBrowserExecutable() {
  if (process.env.BROWSER_PATH && existsSync(process.env.BROWSER_PATH)) {
    return process.env.BROWSER_PATH;
  }
  const candidates = [
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  ];
  for (const p of candidates) {
    if (existsSync(p)) return p;
  }
  return null;
}

async function getBrowserContext() {
  if (sharedContext) {
    try {
      // Verify browser is still connected
      if (sharedContext.browser()?.isConnected()) return sharedContext;
    } catch {
      sharedContext = null;
    }
  }

  if (!browserPromise) {
    const executablePath = findSystemBrowserExecutable();
    if (!executablePath) {
      throw new Error("ไม่พบ Chrome หรือ Edge บนเครื่องสำหรับจับภาพหน้าเว็บ");
    }

    browserPromise = chromium
      .launch({
        executablePath,
        headless: true,
        args: [
          "--disable-gpu",
          "--disable-dev-shm-usage",
          "--no-first-run",
          "--no-default-browser-check",
          "--disable-extensions",
          "--disable-background-networking",
        ],
      })
      .then(async (browser) => {
        browser.on("disconnected", () => {
          browserPromise = null;
          sharedContext = null;
        });
        sharedContext = await browser.newContext({
          viewport: { width: 960, height: 1800 },
          deviceScaleFactor: 2,
          locale: "th-TH",
        });

        // Block third-party analytics/ads for fast page loads while allowing all gameta.gg assets & fonts
        await sharedContext.route("**/*", (route) => {
          const url = route.request().url();
          if (
            url.includes("google-analytics") ||
            url.includes("googletagmanager") ||
            url.includes("doubleclick") ||
            url.includes("cloudflareinsights") ||
            url.includes("pagead") ||
            url.includes("adservice")
          ) {
            return route.abort();
          }
          return route.continue();
        });

        return sharedContext;
      })
      .catch((err) => {
        browserPromise = null;
        sharedContext = null;
        throw err;
      });
  }

  return browserPromise;
}

export async function warmWebCaptureBrowser() {
  try {
    await getBrowserContext();
  } catch {
    // Graceful fallback handled per capture
  }
}

export async function closeWebCaptureBrowser() {
  const ctx = sharedContext;
  sharedContext = null;
  browserPromise = null;
  try {
    await ctx?.browser()?.close();
  } catch {
    // Ignore close errors
  }
}

function getRam(key) {
  if (!ramCache.has(key)) return null;
  const val = ramCache.get(key);
  ramCache.delete(key);
  ramCache.set(key, val);
  return val;
}

function setRam(key, val) {
  if (ramCache.has(key)) ramCache.delete(key);
  ramCache.set(key, val);
  if (ramCache.size > MAX_RAM_ITEMS) {
    const oldest = ramCache.keys().next().value;
    ramCache.delete(oldest);
  }
  return val;
}

function makeShortTabTitle(heading, index) {
  if (index === 0) return "ภาพรวม";
  const h = String(heading ?? "").trim();
  if (h.includes("ที่อยู่และราคา")) return "ที่อยู่และราคา";
  if (h.includes("ภารกิจแกลลอรีโอมนิ")) return "ภารกิจแกลลอรีโอมนิ";
  if (h.includes("วัตถุดิบ")) return "วัตถุดิบ";
  if (h.includes("คุณภาพการทำอาหาร")) return "คุณภาพการทำอาหาร";
  if (h.includes("วิธีได้รับสูตร") || h.includes("วิธีได้รับ")) return "วิธีได้รับ";
  if (h.includes("วิธีปลูก")) return "วิธีปลูก";
  if (h.includes("ผลผลิตและราคา")) return "ผลผลิตและราคา";
  if (h.includes("ราชาพืชผล")) return "ราชาประกายแสง";
  if (h.includes("สีของ")) return "สีของดอกไม้";
  if (h.includes("ย้อมผม")) return "ย้อมผม";
  if (h.includes("วิธีผสมพันธุ์")) return "วิธีผสมพันธุ์";
  if (h.includes("ชิ้นส่วนชุด")) return "ชิ้นส่วนชุด";
  if (h.includes("เรื่องราว")) return "เรื่องราว";
  return h.slice(0, 22) || `หน้า ${index + 1}`;
}

function cacheKeyForEntry(entry) {
  // Flowers share a species page (/flowers/lily/) — reuse species cache across color variants!
  if (entry.cat === "flowers" && entry.slug) {
    return `flowers_${entry.slug}`.replace(/[^a-zA-Z0-9_-]/g, "_");
  }
  return String(entry.uid).replace(/[^a-zA-Z0-9_-]/g, "_");
}

async function readDiskPanelCache(cacheKey) {
  const dir = resolve(PANEL_CACHE_DIR, cacheKey);
  try {
    const meta = JSON.parse(await readFile(resolve(dir, "meta.json"), "utf8"));
    if (meta?.version !== PANEL_CACHE_SCHEMA_VERSION) return null;
    if (!Array.isArray(meta?.pages) || meta.pages.length === 0) return null;
    const pages = await Promise.all(
      meta.pages.map(async (p, idx) => ({
        tabTitle: p.tabTitle,
        title: p.title,
        imageBuffer: await readFile(resolve(dir, `p${idx}.jpg`)),
      })),
    );
    return { source: "web-capture-cache", cachedAt: Number(meta.cachedAt) || 0, pages };
  } catch {
    return null;
  }
}

async function writeDiskPanelCache(cacheKey, pages, cachedAt = Date.now()) {
  const dir = resolve(PANEL_CACHE_DIR, cacheKey);
  await mkdir(dir, { recursive: true });
  await Promise.all([
    writeFile(
      resolve(dir, "meta.json"),
      JSON.stringify({
        version: PANEL_CACHE_SCHEMA_VERSION,
        cachedAt,
        pages: pages.map((p) => ({ tabTitle: p.tabTitle, title: p.title })),
      }),
      "utf8",
    ),
    ...pages.map((p, idx) => writeFile(resolve(dir, `p${idx}.jpg`), p.imageBuffer)),
  ]);
}

async function waitForSectionImages(page, selector) {
  await page.evaluate(async (sel) => {
    const root = document.querySelector(sel) || document.querySelector("main") || document.body;
    const imgs = [...root.querySelectorAll("img")];
    for (const img of imgs) {
      if (img.loading === "lazy") img.loading = "eager";
    }
    await Promise.all(
      imgs.map(
        (img) =>
          new Promise((resolveImg) => {
            if (img.complete && img.naturalWidth > 0) return resolveImg();
            const timer = setTimeout(resolveImg, 4000);
            img.addEventListener("load", () => {
              clearTimeout(timer);
              resolveImg();
            }, { once: true });
            img.addEventListener("error", () => {
              clearTimeout(timer);
              resolveImg();
            }, { once: true });
          }),
      ),
    );
    if (document.fonts?.ready) {
      await document.fonts.ready;
    }
  }, selector);
}

/**
 * Captures pixel-exact screenshots of EVERY `<section class="panel">` from the live gameta.gg page!
 * - Identical 1:1 visual fidelity to the website (icons, neighbor avatars, tables, day/night badges, quests, lore)
 * - Skips only trailing "เพิ่มเติม" / "อื่น ๆ" related-item blocks
 * - Cached in RAM + disk (`data/wiki-panels-cache/`) so subsequent flips take <1ms!
 */
export async function captureWikiDetailPanels(entry, { forceRefresh = false } = {}) {
  const cacheKey = cacheKeyForEntry(entry);

  if (!forceRefresh) {
    const memHit = getRam(cacheKey);
    if (memHit) {
      if (isPanelCacheExpired(memHit.cachedAt)) {
        void captureWikiDetailPanels(entry, { forceRefresh: true }).catch(() => {});
      }
      return memHit;
    }

    const diskHit = await readDiskPanelCache(cacheKey);
    if (diskHit) {
      setRam(cacheKey, diskHit);
      if (isPanelCacheExpired(diskHit.cachedAt)) {
        void captureWikiDetailPanels(entry, { forceRefresh: true }).catch(() => {});
      }
      return diskHit;
    }
  }

  if (inFlightCaptures.has(cacheKey)) {
    return inFlightCaptures.get(cacheKey);
  }

  const task = (async () => {
    const context = await getBrowserContext();
    const page = await context.newPage();

    try {
      const targetUrl =
        entry.cat === "materials"
          ? `${GAMETA_BASE_URL}/th/materials/`
          : entry.webUrl;

      if (!targetUrl) {
        throw new Error("ไม่มี URL หน้าเว็บสำหรับรายการนี้");
      }

      await page.goto(targetUrl, {
        waitUntil: "domcontentloaded",
        timeout: PAGE_TIMEOUT_MS,
      });

      // Wait for main content to mount
      await page.waitForSelector("main", { timeout: 8000 });

      // Compact Discord-friendly card framing: eliminate wasted right-hand desktop whitespace
      // while preserving 100% of gameta.gg's fonts, icons, badges, tables, and colors.
      await page.addStyleTag({
        content: `
          html, body { background: #F4F2E1 !important; }
          header, nav.top, footer, .cookie, [class*="consent"], [class*="banner-ad"] { display: none !important; }
          main { max-width: 880px !important; margin: 0 auto !important; padding: 12px !important; }
          main section.panel { margin: 18px auto !important; box-sizing: border-box !important; }
          main section.panel[data-discord-panel="hero"] { max-width: 840px !important; width: 840px !important; }
          main section.panel[data-discord-panel="wide"] { max-width: 740px !important; width: 740px !important; }
          main section.panel[data-discord-panel="compact"] { max-width: 600px !important; width: 600px !important; }
          main article[id] { max-width: 640px !important; width: 640px !important; box-sizing: border-box !important; }
        `,
      });

      const pages = [];

      if (entry.cat === "materials") {
        const loc = page.locator(`article[id="${entry.slug}"]`).first();
        await loc.waitFor({ state: "visible", timeout: 8000 });
        await waitForSectionImages(page, `article[id="${entry.slug}"]`);
        const docBox = await page.evaluate((slug) => {
          const el = document.querySelector(`article[id="${slug}"]`);
          if (!el) return null;
          const r = el.getBoundingClientRect();
          return {
            x: r.left + window.scrollX,
            y: r.top + window.scrollY,
            width: r.width,
            height: r.height,
            docW: document.documentElement.scrollWidth,
            docH: document.documentElement.scrollHeight,
          };
        }, entry.slug);
        if (docBox && docBox.width > 10 && docBox.height > 10) {
          const pad = 12;
          const clipX = Math.max(0, docBox.x - pad);
          const clipY = Math.max(0, docBox.y - pad);
          const imgBuf = await page.screenshot({
            type: "jpeg",
            quality: 92,
            fullPage: true,
            clip: {
              x: clipX,
              y: clipY,
              width: Math.min(docBox.docW - clipX, docBox.width + pad * 2),
              height: Math.min(docBox.docH - clipY, docBox.height + pad * 2),
            },
          });
          pages.push({
            tabTitle: "ข้อมูลวัสดุ",
            title: entry.nameTh,
            imageBuffer: imgBuf,
          });
        }
      } else {
        await waitForSectionImages(page, "main");

        // Classify each panel (hero / wide / compact) so narrow panels shrink to 600px
        // for crisp large text in Discord instead of stretching into wide empty ribbons!
        const sectionInfos = await page.evaluate(() => {
          const secs = [...document.querySelectorAll("main > section.panel, main section.panel")];
          const topSecs = secs.filter((el) => !secs.some((other) => other !== el && other.contains(el)));

          topSecs.forEach((el, index) => {
            if (index === 0) {
              el.setAttribute("data-discord-panel", "hero");
              return;
            }
            const hasWideTable = [...el.querySelectorAll("tr")].some((tr) => tr.children.length >= 3);
            const hasWideGrid = [...el.querySelectorAll("*")].some((child) => {
              const cs = getComputedStyle(child);
              if (cs.display !== "grid") return false;
              const cols = cs.gridTemplateColumns.split(" ").filter(Boolean).length;
              return cols >= 3 && child.children.length >= 3;
            });
            el.setAttribute(
              "data-discord-panel",
              hasWideTable || hasWideGrid ? "wide" : "compact",
            );
          });

          // Force layout reflow after tagging panel widths, then measure exact document coordinates
          void document.body.offsetHeight;
          const docW = document.documentElement.scrollWidth;
          const docH = document.documentElement.scrollHeight;
          return topSecs.map((el, index) => {
            const h1 = el.querySelector("h1")?.textContent?.replace(/\s+/g, " ").trim() ?? "";
            const h2 = el.querySelector("h2")?.textContent?.replace(/\s+/g, " ").trim() ?? "";
            const heading = index === 0 ? h1 || h2 : h2 || h1;
            const r = el.getBoundingClientRect();
            return {
              index,
              heading,
              x: r.left + window.scrollX,
              y: r.top + window.scrollY,
              width: r.width,
              height: r.height,
              docW,
              docH,
            };
          });
        });

        const selected = sectionInfos.filter((s, idx) => {
          if (s.width < 100 || s.height < 40) return false;
          if (idx === 0) return true;
          if (!s.heading) return false;
          if (s.heading.includes("เพิ่มเติม") || s.heading.includes("อื่น ๆ")) return false;
          return true;
        });

        for (let i = 0; i < selected.length; i += 1) {
          const s = selected[i];
          const pad = 12;
          const clipX = Math.max(0, s.x - pad);
          const clipY = Math.max(0, s.y - pad);
          const clipW = Math.min(s.docW - clipX, s.width + pad * 2);
          const clipH = Math.min(s.docH - clipY, s.height + pad * 2);

          const imgBuf = await page.screenshot({
            type: "jpeg",
            quality: 92,
            fullPage: true,
            clip: { x: clipX, y: clipY, width: clipW, height: clipH },
          });

          pages.push({
            tabTitle: makeShortTabTitle(s.heading, i),
            title: s.heading || entry.nameTh,
            imageBuffer: imgBuf,
          });
        }
      }

      if (pages.length === 0) {
        throw new Error("ไม่พบส่วนเนื้อหาบนหน้าเว็บ");
      }

      const cachedAt = Date.now();
      const result = { source: "web-capture-live", cachedAt, pages };
      setRam(cacheKey, result);
      await writeDiskPanelCache(cacheKey, pages, cachedAt).catch(() => {});
      return result;
    } finally {
      await page.close().catch(() => {});
      inFlightCaptures.delete(cacheKey);
    }
  })();

  inFlightCaptures.set(cacheKey, task);
  return task;
}
