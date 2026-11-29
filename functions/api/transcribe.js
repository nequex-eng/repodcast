function safeHttpUrl(value) {
  const u = new URL(value);
  if (!["http:", "https:"].includes(u.protocol)) throw new Error("音频地址必须是 HTTP 或 HTTPS");
  const h = u.hostname.toLowerCase();
  if (h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local") ||
      /^(127\.|10\.|192\.168\.|169\.254\.|0\.)/.test(h) ||
      /^172\.(1[6-9]|2[0-9]|3[01])\./.test(h) || h === "::1" || h === "0.0.0.0") {
    throw new Error("不支持本地或内网地址");
  }
  return u;
}
function decodeEntities(s) {
  return s.replace(/&amp;/g,"&").replace(/&quot;/g,'"').replace(/&#39;/g,"'")
    .replace(/&lt;/g,"<").replace(/&gt;/g,">").replace(/&#(\d+);/g,(_,n)=>String.fromCodePoint(Number(n)));
}
function parseTranscript(raw, contentType = "") {
  let text = raw.replace(/^\uFEFF/, "").replace(/\r/g, "");
  const isTimed = /^WEBVTT/m.test(text) || /vtt|subrip/i.test(contentType) ||
    /^\s*\d+\s*\n\d{2}:\d{2}:\d{2}/m.test(text);
  const utterances = [];
  if (isTimed) {
    for (const block of text.split(/\n\s*\n/)) {
      const lines = block.split("\n").map(x=>x.trim()).filter(Boolean);
      const ti = lines.findIndex(x=>x.includes("-->"));
      if (ti < 0) continue;
      const m = lines[ti].match(/(?:(\d{2}):)?(\d{2}):(\d{2})[.,](\d{3})/);
      const start = m ? Number(m[1]||0)*3600 + Number(m[2])*60 + Number(m[3]) + Number(m[4])/1000 : 0;
      const body = lines.slice(ti+1).join(" ").replace(/<[^>]+>/g,"").trim();
      if (body) utterances.push({start,end:null,text:decodeEntities(body)});
    }
  }
  if (utterances.length) return {transcript:utterances.map(x=>x.text).join("\n"),utterances};
  text = text.replace(/<script[\s\S]*?<\/script>/gi," ").replace(/<style[\s\S]*?<\/style>/gi," ")
    .replace(/<br\s*\/?\s*>/gi,"\n").replace(/<\/(p|div|li|h[1-6])>/gi,"\n")
    .replace(/<[^>]+>/g," ").replace(/&nbsp;/g," ").replace(/\n{3,}/g,"\n\n");
  text = decodeEntities(text).split("\n").map(x=>x.replace(/\s+/g," ").trim()).filter(Boolean).join("\n");
  if (text.length < 80) throw new Error("找到的文字稿内容太短，无法作为完整逐字稿。");
  return {transcript:text,utterances:[]};
}
function toBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const step = 0x8000;
  for (let i=0;i<bytes.length;i+=step) binary += String.fromCharCode(...bytes.subarray(i,Math.min(i+step,bytes.length)));
  return btoa(binary);
}
export async function onRequestPost({ request, env }) {
  try {
    const { transcriptUrl, audioUrl, chunkIndex = 0, chunkSize = 1024 * 1024, totalBytes } = await request.json();
    if (transcriptUrl && chunkIndex === 0) {
      const u = safeHttpUrl(transcriptUrl);
      const response = await fetch(u.href,{headers:{"User-Agent":"RePodcast/1.3","Accept":"text/vtt, application/x-subrip, text/plain, text/html, */*"},redirect:"follow"});
      if (response.ok) {
        const type = response.headers.get("content-type") || "";
        const raw = await response.text();
        if (raw.length > 12_000_000) throw new Error("文字稿文件过大，暂时无法处理");
        try {
          const parsed = parseTranscript(raw,type);
          return Response.json({...parsed,source:"公开文字稿 / 字幕",done:true,totalChunks:1});
        } catch (_) { /* Try audio transcription when the feed transcript is not usable. */ }
      }
    }
    if (!env.AI || typeof env.AI.run !== "function") {
      return Response.json({error:"Cloudflare Workers AI 绑定尚未生效。请在 Pages 的 Workers AI bindings 中添加名为 AI 的绑定。"}, {status:503});
    }
    if (!audioUrl) return Response.json({error:"没有找到可用的音频地址"},{status:400});
    const audio = safeHttpUrl(audioUrl);
    const size = Math.min(Math.max(Number(chunkSize)||1024*1024,256*1024),2*1024*1024);
    const start = Number(chunkIndex) * size;
    if (!Number.isSafeInteger(start) || start < 0) throw new Error("无效的音频分段编号");
    const end = start + size - 1;
    const headers = {"User-Agent":"RePodcast/1.3","Accept":"audio/*, */*","Range":`bytes=${start}-${end}`};
    const response = await fetch(audio.href,{headers,redirect:"follow"});
    if (response.status !== 206 && !(response.status === 200 && chunkIndex === 0)) {
      throw new Error("音频源不支持分段读取（HTTP Range）。请使用公开文字稿或支持分段下载的音频地址。");
    }
    if (!response.ok) throw new Error("音频源 "+audio.hostname+" 返回 HTTP "+response.status);
    let buffer;
    let bytesTotal = Number(totalBytes)||0;
    if (response.status === 206) {
      const cr = response.headers.get("content-range") || "";
      const match = cr.match(/^bytes\s+(\d+)-(\d+)\/(\d+)$/i);
      if (!match) throw new Error("音频源返回了无效的 Content-Range，无法安全继续分段");
      if (Number(match[1]) !== start) throw new Error("音频源返回了错误的音频分段位置");
      bytesTotal = Number(match[3]);
      buffer = await response.arrayBuffer();
    } else {
      const declared = Number(response.headers.get("content-length")||0);
      if (declared > size) {
        try { await response.body?.cancel(); } catch (_) {}
        throw new Error("音频源不支持 HTTP Range 分段下载，无法处理超大音频。请使用公开文字稿或支持分段的音频源。");
      }
      const reader = response.body?.getReader();
      if (!reader) throw new Error("音频源不支持流式读取");
      const pieces = [];
      let received = 0;
      while (true) {
        const part = await reader.read();
        if (part.done) break;
        received += part.value.byteLength;
        if (received > size) {
          try { await reader.cancel(); } catch (_) {}
          throw new Error("音频源不支持 HTTP Range 分段下载，已停止读取超大响应。请使用支持分段下载的音频地址。");
        }
        pieces.push(part.value);
      }
      const joined = new Uint8Array(received);
      let offset = 0;
      for (const piece of pieces) { joined.set(piece, offset); offset += piece.byteLength; }
      buffer = joined.buffer;
      bytesTotal = buffer.byteLength;
    }
    if (!buffer.byteLength) throw new Error("音频文件为空或分段内容为空");
    if (buffer.byteLength > size + 64*1024) throw new Error("音频源忽略了分段请求，已停止下载以避免内存溢出");
    const totalChunks = Math.ceil(bytesTotal / size);
    const result = await env.AI.run("@cf/openai/whisper-large-v3-turbo", {
      audio:toBase64(buffer),
      task:"transcribe"
    });
    const transcript = result?.text || result?.transcription_info?.text || "";
    return Response.json({
      transcript:transcript.trim(),
      utterances:[],
      chunkIndex:Number(chunkIndex),
      totalChunks,
      totalBytes:bytesTotal,
      chunkSize:size,
      done:Number(chunkIndex)+1>=totalChunks,
      source:"Cloudflare Workers AI · Whisper（逐段转录）"
    });
  } catch(e) {
    return Response.json({error:e.message||"文字稿提取失败"},{status:500});
  }
}