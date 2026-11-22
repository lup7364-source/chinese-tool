// Supabase Edge Function: fetch-article
// Receives { url }, downloads the page and returns ONLY the article text:
//   { title, paragraphs: string[], source, chars }
// Only a logged-in user (your admin account) can call it.

import { createClient } from "npm:@supabase/supabase-js@2";
import { parseHTML } from "npm:linkedom@0.18.5";
import { Readability } from "npm:@mozilla/readability@0.5.0";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (obj: unknown, status = 200) =>
  new Response(JSON.stringify(obj), { status, headers: { ...CORS, "Content-Type": "application/json" } });

// Never fetch local / private addresses
const BAD_HOST =
  /^(localhost|.*\.local|.*\.internal|127\..*|10\..*|192\.168\..*|169\.254\..*|172\.(1[6-9]|2\d|3[01])\..*|0\..*|\[.*\]|.*:.*)$/i;

const hasZh = (s: string) => /[\u4e00-\u9fff]/.test(s);
const squash = (s: string) => s.replace(/\s+/g, " ").trim();

// "Title – DW – 2026/11/22"  ->  "Title"
const cleanTitle = (t: string) =>
  squash(t).replace(/\s*[–—|-]\s*(DW|德国之声|德國之聲).*$/i, "").trim();

// Lines that are page furniture, not article text
const BOILER_LABEL = /^(编辑|編輯|责编|責編|责任编辑|責任編輯|作者|来源|來源|图片来源|圖片來源|摄影|攝影)\s*[:：]/;
const BOILER_SHORT = /^(相关内容|相关报道|相关新闻|相關內容|相關報導|延伸阅读|延伸閱讀|广告|廣告|分享|打印|转发|订阅|訂閱)/;
const isBoiler = (t: string) =>
  t.startsWith("©") || (t.length < 60 && (BOILER_LABEL.test(t) || BOILER_SHORT.test(t)));

// Headings, paragraphs and list items that contain Chinese, in page order
function textsFrom(root: any): string[] {
  const out: string[] = [];
  root.querySelectorAll("h2, h3, h4, p, li").forEach((el: any) => {
    const tag = String(el.tagName).toLowerCase();
    if (tag === "li" && el.querySelector("p")) return;   // its <p> is counted on its own
    const t = squash(el.textContent || "");
    if (!t || !hasZh(t) || isBoiler(t)) return;
    out.push(/^h[2-4]$/.test(tag) ? `**${t}**` : t);     // headings are shown in bold
  });
  return out.filter((t, i) => t !== out[i - 1]);
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  try {
    // 1. Only a logged-in user may use this
    const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
    const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!);
    const { data: auth, error: authErr } = await sb.auth.getUser(token);
    if (authErr || !auth.user) return json({ error: "請先登入管理員帳號。" }, 401);

    // 2. Validate the URL
    const body = await req.json().catch(() => ({}));
    let u: URL;
    try { u = new URL(String(body.url ?? "").trim()); }
    catch { return json({ error: "網址格式不正確。" }, 400); }
    if (!/^https?:$/.test(u.protocol) || BAD_HOST.test(u.hostname)) {
      return json({ error: "不支援這個網址。" }, 400);
    }

    // 3. Download the page
    const res = await fetch(u.toString(), {
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36",
        "Accept": "text/html,application/xhtml+xml",
        "Accept-Language": "zh-TW,zh;q=0.9,en;q=0.8",
      },
      redirect: "follow",
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) return json({ error: `網站回應錯誤（HTTP ${res.status}）。` }, 502);
    const finalUrl = new URL(res.url);
    if (BAD_HOST.test(finalUrl.hostname)) return json({ error: "不支援這個網址。" }, 400);
    if (!/html/i.test(res.headers.get("content-type") ?? "")) {
      return json({ error: "這個網址不是一般網頁。" }, 400);
    }
    const html = (await res.text()).slice(0, 3_000_000);

    // 4. Extract the article
    const { document } = parseHTML(html);
    const meta = (sel: string) => document.querySelector(sel)?.getAttribute("content") ?? "";
    let title = cleanTitle(meta('meta[property="og:title"]') || document.querySelector("title")?.textContent || "");

    // Remove everything that is never article text (video, images, menus, forms...)
    document.querySelectorAll(
      "script,style,noscript,iframe,video,audio,form,nav,footer,aside,figure,figcaption,button,svg,picture",
    ).forEach((n: any) => n.remove());

    let paragraphs: string[] = [];
    try {
      const art = new Readability(document as any).parse();
      if (art?.content) paragraphs = textsFrom(parseHTML(`<div>${art.content}</div>`).document);
      if (!title && art?.title) title = cleanTitle(art.title);
    } catch { /* use the fallback below */ }

    // Fallback: paragraphs of <article> / <main>
    if (paragraphs.join("").length < 150) {
      const root = document.querySelector("article") || document.querySelector("main") || document.body;
      paragraphs = textsFrom(root);
    }

    const chars = (paragraphs.join("").match(/[\u4e00-\u9fff]/g) ?? []).length;
    if (chars < 60) {
      return json({ error: "沒有找到文章內文（網站可能需要登入，或內容是用 JavaScript 載入的）。" }, 422);
    }

    return json({ title, paragraphs, source: finalUrl.toString(), chars });
  } catch (err) {
    const msg = err instanceof Error && err.name === "TimeoutError" ? "連線逾時，請稍後再試。" : "擷取失敗：" + String(err);
    return json({ error: msg }, 500);
  }
});