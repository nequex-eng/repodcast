const AUDIO = /\.(mp3|m4a|aac|wav|ogg|opus|mp4)(?:$|[?#])/i;
const clean = (s = "") => s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/\s+/g, " ").trim();
function tag(xml, name) { const m = xml.match(new RegExp("<(?:[\\w.-]+:)?"+name+"\\b[^>]*>([\\s\\S]*?)<\\/(?:[\\w.-]+:)?"+name+"\\s*>", "i")); return m ? clean(m[1]) : ""; }
function enclosure(xml) { const m = xml.match(/<(?:[\w.-]+:)?(?:enclosure|content)\b[^>]*(?:url|href)=["']([^"']+)["'][^>]*>/i); return m ? m[1].replace(/&amp;/g,"&") : ""; }
function validUrl(s) { const u = new URL(s); if (!["http:","https:"].includes(u.protocol)) throw new Error("仅支持 HTTP 或 HTTPS 链接"); const h=u.hostname.toLowerCase(); if(h==="localhost"||h.endsWith(".localhost")||h.endsWith(".local")||/^(127\\.|10\\.|192\\.168\\.|169\\.254\\.|0\\.)/.test(h)||/^172\\.(1[6-9]|2[0-9]|3[01])\\./.test(h)||h==="::1") throw new Error("不支持本地或内网地址"); return u; }
export async function onRequestPost({ request }) {
  try {
    const { url } = await request.json();
    if (!url || typeof url !== "string") return Response.json({error:"请提供播客链接"},{status:400});
    const u = validUrl(url.trim());
    if (AUDIO.test(u.href)) return Response.json({title:decodeURIComponent(u.pathname.split("/").pop()||"Podcast audio"),audioUrl:u.href,show:"Direct audio"});
    const res = await fetch(u.href,{headers:{"User-Agent":"RePodcast/1.0 (+podcast transcription)","Accept":"application/rss+xml, application/xml, text/xml, text/html, */*"},redirect:"follow"});
    if (!res.ok) throw new Error("无法访问该链接（HTTP "+res.status+"）。请尝试节目 RSS 或音频直链。");
    const type=res.headers.get("content-type")||"";
    const body=await res.text();
    if (body.length>5_000_000) throw new Error("页面或 RSS 文件过大，暂时无法解析。");
    if (/xml|rss|atom/i.test(type)||/<rss|<feed|<channel/i.test(body.slice(0,5000))) {
      const items=[...body.matchAll(/<item\b[\s\S]*?<\/item>/gi)];
      const episodes=items.length?items:[...body.matchAll(/<entry\b[\s\S]*?<\/entry>/gi)];
      const episode=episodes[0]?.[0]||body;
      const audio=enclosure(episode);
      if(!audio) throw new Error("RSS 中没有找到音频地址。请提供具体单集的音频直链。");
      return Response.json({title:tag(episode,"title")||"Podcast episode",show:tag(body,"title"),published:tag(episode,"pubDate")||tag(episode,"published"),audioUrl:validUrl(new URL(audio,u).href).href,source:"RSS"});
    }
    const og=(key)=>{for(const hit of body.matchAll(/<meta\b[^>]*>/gi)){const tag=hit[0];const prop=tag.match(/(?:property|name)=["']([^"']+)["']/i)?.[1]||"";const value=tag.match(/content=["']([^"']*)["']/i)?.[1]||"";if(prop.toLowerCase()===key.toLowerCase()&&value)return clean(value)}return ""};
    let audio=og("og:audio")||og("twitter:player:stream");
    if(!audio){const m=body.match(/<(?:audio|source)\b[^>]*src=["']([^"']+)["']/i);audio=m?.[1]||""}
    if(!audio) throw new Error("无法从该页面提取音频。Spotify / Apple Podcasts 分享页通常需要对应节目的公开 RSS 或单集 MP3 地址。");
    return Response.json({title:og("og:title")||tag(body,"title")||"Podcast episode",show:og("og:site_name"),audioUrl:validUrl(new URL(audio,u).href).href,source:"Episode page"});
  } catch(e) { return Response.json({error:e.message||"链接解析失败"},{status:400}); }
}