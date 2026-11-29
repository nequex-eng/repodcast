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
    const { transcriptUrl, audioUrl } = await request.json();
    if (transcriptUrl) {
      const u = safeHttpUrl(transcriptUrl);
      const response = await fetch(u.href,{headers:{"User-Agent":"RePodcast/1.2","Accept":"text/vtt, application/x-subrip, text/plain, text/html, */*"},redirect:"follow"});
      if (!response.ok) throw new Error("文字稿来源 "+u.hostname+" 返回 HTTP "+response.status);
      const type = response.headers.get("content-type") || "";
      const raw = await response.text();
      if (raw.length > 12_000_000) throw new Error("文字稿文件过大，暂时无法处理");
      const parsed = parseTranscript(raw,type);
      return Response.json({...parsed,source:"公开文字稿 / 字幕"});
    }
    if (!env.AI || typeof env.AI.run !== "function") {
      return Response.json({error:"该节目没有公开文字稿。Cloudflare Whisper 绑定尚未生效，请在 Pages 的 Workers AI bindings 中添加名为 AI 的绑定，然后即可转录，无需 Deepgram。"}, {status:503});
    }
    if (!audioUrl) return Response.json({error:"没有找到可用的音频地址"},{status:400});
    const audio = safeHttpUrl(audioUrl);
    const response = await fetch(audio.href,{headers:{"User-Agent":"RePodcast/1.2","Accept":"audio/*, */*"},redirect:"follow"});
    if (!response.ok) throw new Error("音频源 "+audio.hostname+" 返回 HTTP "+response.status);
    const declared = Number(response.headers.get("content-length")||0);
    const MAX_AUDIO_BYTES = 40 * 1024 * 1024;
    const CHUNK_BYTES = 1024 * 1024;
    if (declared > MAX_AUDIO_BYTES) {
      return Response.json({error:"音频超过当前可处理上限（40 MB）。系统已支持分段转录，但超大文件需要后台任务模式；请先使用节目公开文字稿或较低码率音频。"}, {status:413});
    }
    const buffer = await response.arrayBuffer();
    if (!buffer.byteLength) throw new Error("音频文件为空");
    if (buffer.byteLength > MAX_AUDIO_BYTES) {
      return Response.json({error:"音频超过当前可处理上限（40 MB）。系统已支持分段转录，但超大文件需要后台任务模式；请先使用节目公开文字稿或较低码率音频。"}, {status:413});
    }

    // Cloudflare's official Whisper large-file pattern: split audio into ~1 MB
    // pieces and submit each piece sequentially to avoid a single oversized request.
    const totalChunks = Math.ceil(buffer.byteLength / CHUNK_BYTES);
    const transcripts = [];
    for (let i = 0; i < totalChunks; i++) {
      const chunk = buffer.slice(i * CHUNK_BYTES, Math.min((i + 1) * CHUNK_BYTES, buffer.byteLength));
      try {
        const result = await env.AI.run("@cf/openai/whisper-large-v3-turbo", {
          audio: toBase64(chunk),
          task: "transcribe"
        });
        const text = result?.text || result?.transcription_info?.text || "";
        if (text.trim()) transcripts.push(text.trim());
      } catch (err) {
        throw new Error("第 " + (i + 1) + "/" + totalChunks + " 段音频转录失败：" + (err?.message || "Whisper 服务错误"));
      }
    }
    const transcript = transcripts.join("\n\n");
    if (!transcript.trim()) throw new Error("Cloudflare Whisper 没有返回可用文字");
    return Response.json({
      transcript,
      utterances: [],
      chunksProcessed: totalChunks,
      source: "Cloudflare Workers AI · Whisper（分段转录）"
    });
  } catch(e) {
    return Response.json({error:e.message||"文字稿提取失败"},{status:500});
  }
}