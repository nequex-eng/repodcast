export async function onRequestPost({ request, env }) {
  try {
    if (!env.DEEPGRAM_API_KEY) return Response.json({error:"尚未配置语音识别服务。请在 Cloudflare Pages 设置 DEEPGRAM_API_KEY。"}, {status:503});
    const { audioUrl } = await request.json();
    if (!audioUrl) return Response.json({error:"缺少音频地址"},{status:400});
    const u=new URL(audioUrl);
    if(!["http:","https:"].includes(u.protocol)) return Response.json({error:"音频地址必须是 HTTP 或 HTTPS"},{status:400});
    const endpoint="https://api.deepgram.com/v1/listen?model=nova-3&smart_format=true&punctuate=true&paragraphs=true&utterances=true&diarize=true&detect_language=true";
    const upstream=await fetch(endpoint,{method:"POST",headers:{"Authorization":"Token "+env.DEEPGRAM_API_KEY,"Content-Type":"application/json"},body:JSON.stringify({url:u.href})});
    const data=await upstream.json();
    if(!upstream.ok) return Response.json({error:data.err_msg||data.message||"语音识别服务请求失败（"+upstream.status+"）"},{status:502});
    const channel=data.results?.channels?.[0]?.alternatives?.[0];
    const transcript=channel?.transcript||"";
    const utterances=(data.results?.utterances||[]).map(x=>({start:x.start,end:x.end,text:x.transcript,speaker:x.speaker}));
    return Response.json({transcript,utterances,language:data.results?.channels?.[0]?.detected_language||null,duration:data.metadata?.duration||null});
  } catch(e) { return Response.json({error:e.message||"转录失败"},{status:500}); }
}