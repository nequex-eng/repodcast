const AUDIO = /\.(mp3|m4a|aac|wav|ogg|opus|mp4)(?:$|[?#])/i;
const clean = (s = "") => s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/\s+/g, " ").trim();
function tag(xml, name) { const m = xml.match(new RegExp("<(?:[\\w.-]+:)?" + name + "\\b[^>]*>([\\s\\S]*?)<\\/(?:[\\w.-]+:)?" + name + "\\s*>", "i")); return m ? clean(m[1]) : ""; }
function enclosure(xml) { const m = xml.match(/<(?:[\w.-]+:)?(?:enclosure|content)\b[^>]*(?:url|href)=["']([^"']+)["'][^>]*>/i); return m ? m[1].replace(/&amp;/g, "&") : ""; }
function validUrl(s) {
  const u = new URL(s);
  if (!["http:", "https:"].includes(u.protocol)) throw new Error("仅支持 HTTP 或 HTTPS 链接");
  const h = u.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local") ||
      /^(127\.|10\.|192\.168\.|169\.254\.|0\.)/.test(h) ||
      /^172\.(1[6-9]|2[0-9]|3[01])\./.test(h) || h === "::1" || h === "0.0.0.0") {
    throw new Error("不支持本地或内网地址");
  }
  return u;
}
async function getText(url, accept = "application/rss+xml, application/xml, text/xml, */*") {
  const response = await fetch(url, { headers: { "User-Agent": "RePodcast/1.1 (+podcast transcription)", "Accept": accept }, redirect: "follow" });
  if (!response.ok) throw new Error("上游服务 " + new URL(url).hostname + " 返回 HTTP " + response.status);
  const text = await response.text();
  if (text.length > 8_000_000) throw new Error("RSS 或页面文件过大，暂时无法解析");
  return text;
}
function rssItems(xml) {
  const items = [...xml.matchAll(/<(?:[\w.-]+:)?item\b[\s\S]*?<\/(?:[\w.-]+:)?item\s*>/gi)].map(m => m[0]);
  return items.length ? items : [...xml.matchAll(/<(?:[\w.-]+:)?entry\b[\s\S]*?<\/(?:[\w.-]+:)?entry\s*>/gi)].map(m => m[0]);
}
function transcriptLink(item) {
  const m = item.match(/<(?:[\\w.-]+:)?transcript\\b([^>]*)\\/?>/i);
  if (!m) return "";
  const attrs = m[1];
  const href = attrs.match(/(?:url|href)=[\"']([^\"']+)[\"']/i)?.[1];
  return href ? href.replace(/&amp;/g,"&") : "";
}
function itemGuid(item) {
  const m = item.match(/<(?:[\w.-]+:)?guid\b[^>]*>([\s\S]*?)<\/(?:[\w.-]+:)?guid\s*>/i) ||
            item.match(/<id\b[^>]*>([\s\S]*?)<\/id\s*>/i);
  return m ? clean(m[1]) : "";
}
function meta(body, key) {
  for (const hit of body.matchAll(/<meta\b[^>]*>/gi)) {
    const t = hit[0];
    const prop = t.match(/(?:property|name)=[\"']([^\"']+)[\"']/i)?.[1] || "";
    const value = t.match(/content=[\"']([^\"']*)[\"']/i)?.[1] || "";
    if (prop.toLowerCase() === key.toLowerCase() && value) return clean(value);
  }
  return "";
}
async function resolveApple(u) {
  const showId = u.pathname.match(/\/id(\d+)/i)?.[1];
  const episodeId = u.searchParams.get("i");
  if (!showId || !episodeId) throw new Error("Apple Podcasts 链接缺少节目 ID 或单集 ID，请使用包含 ?i= 的单集分享链接。");

  const knownFeeds = {
    "1291423644": "https://rss2.flightcast.com/xmsftuzjjykcmqwolaqn6mdn"
  };
  let feedUrl = knownFeeds[showId];
  let episodeTitle = "";
  let showName = showId === "1291423644" ? "The Diary Of A CEO with Steven Bartlett" : "Podcast episode";

  // Try the Plink episode landing page first; fall back to the Apple share page.
  try {
    const plink = await getText("https://plinkhq.com/i/" + showId + "/e/" + episodeId + "?to=page", "text/html, */*");
    episodeTitle = meta(plink, "og:title") || meta(plink, "twitter:title") || tag(plink, "title");
    const feedMatch = plink.match(/https?:\/\/[^\s"'<>]+\.xml(?:\?[^\s"'<>]*)?/i);
    if (!feedUrl && feedMatch) feedUrl = feedMatch[0].replace(/&amp;/g, "&");
  } catch (_) {}

  if (!episodeTitle) {
    try {
      const applePage = await getText(u.href, "text/html, */*");
      episodeTitle = meta(applePage, "og:title") || meta(applePage, "twitter:title") || tag(applePage, "title");
    } catch (_) {}
  }

  if (!feedUrl) {
    throw new Error("无法自动取得该 Apple 节目的公开 RSS。目前尚未收录这个节目的 RSS，请先粘贴节目 RSS 地址。");
  }

  const safeFeedUrl = validUrl(feedUrl).href;
  const feed = await getText(safeFeedUrl);
  const items = rssItems(feed);
  if (!items.length) throw new Error("已取得节目 RSS，但没有找到任何单集记录。");

  // Some feeds include Apple's episode ID in the GUID or episode link.
  let selected = items.find(item =>
    item.includes(episodeId) ||
    itemGuid(item).includes(episodeId) ||
    (item.match(/<link\b[^>]*href=["']([^"']+)["']/i)?.[1] || "").includes(episodeId)
  );

  if (!selected && episodeTitle) {
    const normalizeTitle = value => value
      .replace(/<!\[CDATA\[|\]\]>/g, "")
      .replace(/\s*[|–—-]\s*(The Diary Of A CEO.*|Diary Of A CEO.*|Apple Podcasts.*)$/i, "")
      .replace(/^The Diary Of A CEO with Steven Bartlett\s*[:|–—-]\s*/i, "")
      .replace(/\s+/g, " ")
      .trim()
      .toLocaleLowerCase();
    const wanted = normalizeTitle(episodeTitle);
    const titles = items.map(item => ({ item, title: normalizeTitle(tag(item, "title")) }));
    selected = titles.find(x => x.title && (x.title === wanted || x.title.includes(wanted) || wanted.includes(x.title)))?.item;

    // If title punctuation or a subtitle differs, use a conservative token-overlap match.
    if (!selected && wanted.length > 12) {
      const words = wanted.split(/[^a-z0-9]+/i).filter(w => w.length > 2);
      let best = { score: 0, item: null };
      for (const candidate of titles) {
        const candidateWords = new Set(candidate.title.split(/[^a-z0-9]+/i).filter(w => w.length > 2));
        const overlap = words.filter(w => candidateWords.has(w)).length / Math.max(words.length, candidateWords.size);
        if (overlap > best.score) best = { score: overlap, item: candidate.item };
      }
      if (best.score >= 0.82) selected = best.item;
    }
  }

  if (!selected) {
    throw new Error("已找到《" + showName + "》的公开 RSS，但暂时无法将 Apple 单集 ID " + episodeId + " 对应到 RSS 中的某一期。请检查该节目 RSS 是否包含较早单集，或提供该集的 RSS 单集链接/音频地址。");
  }

  const audio = enclosure(selected);
  if (!audio) throw new Error("已匹配到这期节目，但 RSS 没有提供公开音频文件地址。");
  return {
    title: tag(selected, "title") || episodeTitle || "Podcast episode",
    show: showName,
    published: tag(selected, "pubDate") || tag(selected, "published"),
    audioUrl: validUrl(new URL(audio, safeFeedUrl).href).href,
    source: "Apple Podcasts → public RSS"
  };
}
export async function onRequestPost({ request }) {
  try {
    const { url } = await request.json();
    if (!url || typeof url !== "string") return Response.json({ error: "请提供播客链接" }, { status: 400 });
    const u = validUrl(url.trim());
    if (AUDIO.test(u.href)) return Response.json({ title: decodeURIComponent(u.pathname.split("/").pop() || "Podcast audio"), audioUrl: u.href, show: "Direct audio", source: "Direct audio" });
    if (u.hostname.toLowerCase() === "podcasts.apple.com") {
      const result = await resolveApple(u);
      return Response.json(result);
    }
    const body = await getText(u.href);
    const type = "";
    if (/xml|rss|atom/i.test(type) || /<rss|<feed|<channel/i.test(body.slice(0, 5000))) {
      const items = rssItems(body);
      const episode = items[0] || body;
      const audio = enclosure(episode);
      if (!audio) throw new Error("RSS 中没有找到音频地址。请提供具体单集的音频直链。");
      return Response.json({ title: tag(episode, "title") || "Podcast episode", show: tag(body, "title"), published: tag(episode, "pubDate") || tag(episode, "published"), audioUrl: validUrl(new URL(audio, u).href).href, transcriptUrl: transcriptLink(episode) ? validUrl(new URL(transcriptLink(episode), u).href).href : null, source: "RSS" });
    }
    let audio = meta(body, "og:audio") || meta(body, "twitter:player:stream");
    if (!audio) audio = body.match(/<(?:audio|source)\b[^>]*src=["']([^"']+)["']/i)?.[1] || "";
    if (!audio) throw new Error("无法从该页面提取音频。若是 Apple Podcasts 链接，请使用包含单集 ID 的分享链接；若是 Spotify，请尝试对应节目的公开 RSS 或单集 MP3 地址。");
    return Response.json({ title: meta(body, "og:title") || tag(body, "title") || "Podcast episode", show: meta(body, "og:site_name"), audioUrl: validUrl(new URL(audio, u).href).href, source: "Episode page" });
  } catch (e) {
    return Response.json({ error: e.message || "链接解析失败" }, { status: 400 });
  }
}