const prompts = {
 article: (style, language, title) => `你是一位严谨的资深编辑。请基于用户提供的播客转录稿，创作一篇有独立表达的原创文章。\n节目标题：${title||"未提供"}\n文章风格：${style||"深度长文"}\n输出语言：${language||"中文"}\n要求：保留原始事实、数据、观点归属和重要限定；重新设计文章结构与叙事逻辑，避免逐句替换或伪装成原作者；区分嘉宾观点与可核实事实，不补造信息；必要时注明这是基于播客内容整理的二次创作。使用清晰标题、小标题和自然段。只输出文章正文。`,
 summary: (style, language, title) => `你是研究型编辑。请用${language||"中文"}总结播客《${title||"未命名节目"}》。输出：1. 一句话概述 2. 核心观点（分条）3. 关键论据与例子 4. 值得追问的问题 5. 重要事实/数字及其语境。忠实于原稿，不编造，明确区分事实与嘉宾观点。只输出整理结果。`,
 translation: (style, language) => `请将以下播客转录稿准确翻译为${language||"中文"}。保留说话人区分、时间戳、专有名词和原意；语言自然，不擅自删减或添加内容。只输出译文。`
};
export async function onRequestPost({ request, env }) {
  try {
    if (!env.MINIMAX_API_KEY) return Response.json({error:"尚未配置 MiniMax。请在 Cloudflare Pages 设置 MINIMAX_API_KEY。"}, {status:503});
    const { transcript, title, mode="article", style="深度长文", language="中文" } = await request.json();
    if (!transcript || typeof transcript!=="string") return Response.json({error:"请先完成播客转录"},{status:400});
    if(transcript.length>180000) return Response.json({error:"当前文本超过单次处理上限，请先分段处理。"},{status:413});
    const prompt=(prompts[mode]||prompts.article)(style,language,title);
    const base=(env.MINIMAX_BASE_URL||"https://api.minimaxi.com/v1").replace(/\/$/,"");
    const upstream=await fetch(base+"/chat/completions",{method:"POST",headers:{"Authorization":"Bearer "+env.MINIMAX_API_KEY,"Content-Type":"application/json"},body:JSON.stringify({model:env.MINIMAX_MODEL||"MiniMax-M3.1-Flash",temperature:1,top_p:0.95,reasoning_effort:"low",max_tokens:12288,messages:[{role:"system",content:prompt},{role:"user",content:transcript}]})});
    const data=await upstream.json();
    if(!upstream.ok) return Response.json({error:data.base_resp?.status_msg||data.error?.message||"MiniMax 请求失败（"+upstream.status+"）"},{status:502});
    const choice=data.choices?.[0];
    const message=choice?.message||{};
    let content=message.content??"";
    if(Array.isArray(content)) content=content.map(part=>typeof part==="string"?part:(part?.text||part?.content||"")).join("\\n");
    if(typeof content!=="string") content=String(content||"");
    content=content.trim();
    if(!content) {
      const finish=choice?.finish_reason||"unknown";
      const usage=data.usage||{};
      const reason=message.reasoning_content||message.reasoning||"";
      const detail=finish==="length"
        ?"模型输出额度被推理过程耗尽（finish_reason=length）。已降低推理强度并增加输出额度，请重试。"
        :finish==="content_filter"
        ?"模型因内容安全策略未生成正文。请调整输入后重试。"
        :reason
        ?"模型只返回了推理过程，没有生成最终正文。请重试；系统已降低推理强度。"
        :data.base_resp?.status_msg||"模型返回了空正文";
      throw new Error("AI 未生成正文："+detail+"（finish_reason="+finish+"；completion_tokens="+(usage.completion_tokens??"未知")+"）");
    }
    return Response.json({content,usage:data.usage||null,model:data.model||env.MINIMAX_MODEL||"MiniMax-M3.1-Flash"});
  } catch(e) { return Response.json({error:e.message||"AI 生成失败"},{status:500}); }
}