function safeHttpUrl(value) {
  const u = new URL(value);
  if (!["http:", "https:"].includes(u.protocol)) throw new Error("文字稿地址必须是 HTTP 或 HTTPS");
  const h = u.hostname.toLowerCase();
  if (h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local") ||
      /^(127\\.|10\\.|192\\.168\\.|169\\.254\\.|0\\.)/.test(h) ||
      /^172\\.(1[6-9]|2[0-9]|3[01])\\./.test(h) || h === "::1" || h === "0.0.0.0") {
    throw new Error("不支持本地或内网地址");
  }
  return u;
}
function decodeEntities(s) {
  return s.replace(/&amp;/g,"&").replace(/&quot;/g,'"').replace(/&#39;/g,"'")
    .replace(/&lt;/g,"<").replace(/&gt;/g,">").replace(/&#(\\d+);/g,(_,n)=>String.fromCodePoint(Number(n)));
}
function parseTranscript(raw, contentType = "") {
  let text = raw.replace(/^\\uFEFF/, "").replace(/\\r/g, "");
  const isVtt = /^WEBVTT/m.test(text) || /vtt/i.test(contentType);
  const isSrt = /^\\s*\\d+\\s*\\n\\d{2}:\\d{2}:\\d{2}/m.test(text);
  const utterances = [];
  if (isVtt || isSrt) {
    const blocks = text.split(/\\n\\s*\\n/);
    for (const block of blocks) {
      const lines = block.split("\\n").map(x=>x.trim()).filter(Boolean);
      const ti = lines.findIndex(x=>x.includes("-->"));
      if (ti < 0) continue;
      const time = lines[ti].match(/(\\d{2}:)?(\\d{2}):(\\d{2})[.,](\\d{3})/);
      const start = time ? Number(time[1] ? time[1].slice(0,2) : 0)*3600 + Number(time[2])*60 + Number(time[3]) + Number(time[4])/1000 : 0;
      const body = lines.slice(ti+1).filter(x=>!/^<\\/?(c|v|i|b)\\b/i.test(x)).join(" ").replace(/<[^>]+>/g,"").trim();
      if (body) utterances.push({start,end:null,text:decodeEntities(body)});
    }
  }
  if (!utterances.length) {
    text = text.replace(/<script[\\s\\S]*?<\\/script>/gi," ").replace(/<style[\\s\\S]*?<\\/style>/gi," ")
      .replace(/<br\\s*\\/?\s*>/gi,"\\n").replace(/<\\/(p|div|li|h[1-6])>/gi,"\\n")
      .replace(/<[^>]+>/g," ").replace(/&nbsp;/g," ").replace(/\\n{3,}/g,"\\n\\n");
    text = decodeEntities(text).split("\\n").map(x=>x.replace(/\\s+/g," ").trim()).filter(Boolean).join("\\n");
    if (text.length < 80) throw new Error("找到的文字稿内容太短，无法作为完整逐字稿。");
    return { transcript:text, utterances:[] };
  }
  return { transcript:utterances.map(x=>x.text).join("\\n"), utterances };
}
export async function onRequestPost({ request }) {
  try {
    const { transcriptUrl, transcriptText } = await request.json();
    if (transcriptText && typeof transcriptText === "string") {
      const parsed = parseTranscript(transcriptText);
      return Response.json({...parsed, source:"公开文字稿"});
    }
    if (!transcriptUrl) {
      return Response.json({error:"这个节目没有提供可直接提取的公开文字稿或字幕。当前版本不再调用 Deepgram；请提供该集的 transcript/VTT/SRT 文字稿链接。"}, {status:422});
    }
    const u = safeHttpUrl(transcriptUrl);
    const upstream = await fetch(u.href,{headers:{"User-Agent":"RePodcast/1.2","Accept":"text/vtt, application/x-subrip, text/plain, text/html, */*"},redirect:"follow"});
    if (!upstream.ok) return Response.json({error:"文字稿来源 "+u.hostname+" 返回 HTTP "+upstream.status},{status:502});
    const contentType = upstream.headers.get("content-type") || "";
    const raw = await upstream.text();
    if (raw.length > 12_000_000) return Response.json({error:"文字稿文件过大，暂时无法处理"},{status:413});
    const parsed = parseTranscript(raw,contentType);
    return Response.json({...parsed,source:"公开文字稿 / 字幕"});
  } catch(e) {
    return Response.json({error:e.message||"文字稿提取失败"},{status:500});
  }
}