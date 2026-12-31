// Pure transformations. Never edit objects shared with the Tavern or another extension.
const roles = new Set(['system','user','assistant','tool','developer','function']);
export const role = m => roles.has(m?.role) ? m.role : '其他';
const plain = m => m?.role === 'system' && typeof m.content === 'string' &&
    Object.keys(m).every(k => k === 'role' || k === 'content' || m[k] === undefined);
const constant = e => e.constant === true || e.constant === 1;
const dynamic = e => e.constant === false || e.constant === 0;
const units = s => { let n = 0; for (const _ of s) n++; return n; };
const print = s => String(s).replace(/[\r\n\t]/g,' ').slice(0,52);
export function loreSnapshot(entries) {
    return (Array.isArray(entries) ? entries : []).filter(e => e && typeof e.content === 'string' && e.content.trim()).map(e => ({
        content:e.content, order:Number(e.order), position:Number(e.position), constant:e.constant,
        label:print(e.world || '世界书') + ' #'+print(e.uid ?? '?') + (e.comment ? ' · '+print(e.comment) : ''),
    }));
}
export function injections(prompts) {
    return Object.entries(prompts || {}).filter(([,p])=> typeof p?.value === 'string' && p.value.trim())
        .map(([key,p])=>({key, content:p.value,label:key==='autoSummaryAdv_summary'?'结绳摘要':'扩展 · '+print(key)}));
}
// Reconstruct the exact newline-joined block. ST sorts descending then unshifts,
// which also reverses equal-order entries. Never match a loose substring for edits.
export function plan(messages, entries, ext, mode, moveMemory=false) {
    const output = messages.slice(), pieces = [], notes = [], ranges = [];
    const summary = ext.find(e=>e.key==='autoSummaryAdv_summary');
    const firstUser = messages.findIndex(m=>m.role==='user');
    const lastUser = messages.findLastIndex(m=>m.role==='user');
    const canLate = firstUser>=0 && lastUser>firstUser &&
        !messages.some(m=>m.tool_calls || m.role==='tool' || m.role==='function');
    let sorted=0,moved=0,mem=0,found=0;
    for (const pos of [0,1]) {
        const group=entries.filter(e=>e.position===pos).sort((a,b)=>b.order-a.order).reverse();
        if(!group.length || !group.some(dynamic))continue;
        if(group.some(e=>!Number.isFinite(e.order)||(!constant(e)&&!dynamic(e)))){notes.push('条目信息不全');continue}
        const joined=group.map(e=>e.content).join('\n');
        const hits=[];
        for(const [i,m] of messages.entries()){
            if(typeof m.content!=='string')continue;
            const start=m.content.indexOf(joined);
            if(start<0)continue;
            if(m.content.indexOf(joined,start+1)>=0)hits.push(null);
            hits.push({i,start,end:start+joined.length});
        }
        if(hits.length!==1 || !hits[0]){notes.push('整组缺失、重复或经正则改写');continue}
        const {i,start,end}=hits[0],m=messages[i];
        if(!plain(m)||i>=firstUser || (start&&m.content[start-1]!=='\n') ||
          (end<m.content.length&&m.content[end]!=='\n')){notes.push('非开头系统段或含包装');continue}
        const spans=entries.filter(e=>e.position!==pos && e.content.includes(joined));
        if(spans.length||ext.some(e=>e.content.includes(joined)) ||
          entries.some(e=>e.position!==pos&&joined.includes(e.content)) ||
          ranges.some(r=>i===r.i&&r.start<end&&r.end>start)) {
            notes.push('来源重叠');continue;
        }
        ranges.push({i,start,end,group,joined});
    }
    for(const {i,start,end,group,joined} of ranges.sort((a,b)=>a.i-b.i||a.start-b.start)){
        const fixed=group.filter(constant), live=group.filter(dynamic);
        const text=list=>list.map(e=>e.content).join('\n');
        found+=live.length;
        if(mode==='late'&&canLate&&messages[i].content===joined){
            pieces.push({i,message:{role:'system',content:text(live)}});
            output[i]=fixed.length ? {...messages[i],content:text(fixed)} : null;
            moved+=live.length;
        }else{
            if(mode==='late')notes.push(canLate?'合并系统段仅做组内排序':'无历史或含工具链，仅做组内排序');
            const newer=text([...fixed,...live]);
            if(newer!==joined){
                const s=output[i].content;
                output[i]={...output[i],content:s.slice(0,start)+newer+s.slice(end)};
                sorted+=live.length;
            }
        }
    }
    if(mode==='late'&&moveMemory&&summary&&canLate){
        const locations=messages.flatMap((m,i)=>typeof m.content==='string'&&m.content.includes(summary.content)?[i]:[]);
        const i=locations[0];
        if(locations.length===1&&i<lastUser-1&&plain(messages[i])&&messages[i].content===summary.content&&
            output[i]===messages[i]&&!entries.some(e=>e.content.includes(summary.content))){
            pieces.push({i,message:messages[i]});output[i]=null;mem=1;
        }else notes.push('结绳非独立段、位置已靠后或来源重复，保留');
    }
    if(pieces.length)output.splice(lastUser,0,...pieces.sort((a,b)=>a.i-b.i).map(p=>p.message));
    const result=output.filter(Boolean);
    return {messages:result,sorted,moved,mem,found,changed:sorted+moved+mem>0,notes:[...new Set(notes)]};
}
function asText(content) {
    return typeof content==='string'?content:Array.isArray(content)?content.map(v=>typeof v?.text==='string'?v.text:'').join(''):'';
}
const configKeys = [['model','模型'],['reasoning_effort','推理强度'],['tools','工具列表'],['tool_choice','工具选择'],['json_schema','输出结构'],['enable_web_search','搜索'],['custom_prompt_post_processing','后处理']];
// Never keep raw endpoints, headers, tool arguments, or credentials. Compare structured
// fields via short local checksums. Text diff itself always uses exact strings.
function stamp(x) {
    if(x===undefined)return '-';
    const s=JSON.stringify(x);let h=2166136261;
    for(let i=0;i<s.length;i++)h=Math.imul(h^s.charCodeAt(i),16777619);
    return s.length+'-'+(h>>>0);
}
export function snapshot(body,entries,ext,sources=[],text=false) {
    const messages=body.messages.map(m=>{
        const {content,...rest}=m;
        return {role:role(m),value:asText(content),meta:stamp(rest),parts:typeof content==='string'?null:stamp(content)};
    });
    const cfg=configKeys.map(([k])=>stamp(body[k]));
    cfg.push(stamp([body.custom_url,body.reverse_proxy,body.chat_completion_source]));
    const extra=String(body.custom_include_body||'').replace(/\n?stream_options: *\n +include_usage: true\s*$/,'');
    cfg.push(stamp(extra));
    return {messages,cfg,entries,ext,sources,text};
}
// Labels are diagnostic only. Never feed preset/history matches into plan().
export function diagnosticSources(ctx={},messages=[],text=false,entries=[],ext=[]){
    const sources=[];
    const add=(content,label)=>{
        if(typeof content==='string'&&content.trim())sources.push({content,label});
    };
    const settings=ctx.chatCompletionSettings;
    for(const [key,label] of [['new_chat_prompt','新聊天'],['new_group_chat_prompt','新群聊'],
        ['new_example_chat_prompt','示例开头'],['continue_nudge_prompt','继续生成'],['send_if_empty','空消息替代']]){
        add(settings?.[key],'预设 · '+label);
    }
    const prompts=settings?.prompts;
    if(Array.isArray(prompts))for(const p of prompts){
        if(p&&!p.marker&&p.enabled!==false)add(p.content,'预设 · '+print(p.name||p.identifier||'未命名'));
    }
    const card=ctx.characters?.[ctx.characterId];
    for(const [key,label] of [['description','角色描述'],['personality','角色性格'],['scenario','场景'],['mes_example','对话示例']]){
        add(card?.data?.[key]??card?.[key],'角色卡 · '+label);
    }
    add(ctx.powerUserSettings?.persona_description,'用户设定');
    // Do not re-run Tavern macros: some change state or use randomness.
    for(const e of [...entries,...ext,...sources]){
        if(!/{{(user|char)}}/i.test(e.content))continue;
        const content=e.content.replace(/{{(user|char)}}/gi,(raw,key)=>
            (key.toLowerCase()==='user'?ctx.name1:ctx.name2)??raw);
        if(content!==e.content&&content.trim())sources.push({...e,content});
    }
    // Keep only matching recent messages. Floor numbering follows Tavern (starts at 0).
    const chat=Array.isArray(ctx.chat)?ctx.chat:[];
    const values=text?null:new Set(messages.map(m=>asText(m.content)));
    const start=Math.max(0,chat.length-Math.max(100,2*messages.length));
    for(let i=start;i<chat.length;i++){
        const s=chat[i]?.mes;
        if(typeof s==='string'&&s.trim()&&(text?messages[0]?.content?.includes(s):values.has(s))){
            sources.push({content:s,label:'聊天记录 #'+i,whole:!text});
        }
    }
    return sources;
}
function near(s,p){
    const visible=t=>t.replaceAll('\n','↵').replaceAll('\r','␍').replaceAll('\t','⇥').replaceAll(' ','·');
    return visible(Array.from(s.slice(Math.max(0,p-96),p)).slice(-44).join(''))+
        '【'+visible(Array.from(s.slice(p,p+2))[0]||'结束')+'】'+visible(Array.from(s.slice(p,p+100)).slice(1,45).join(''));
}
const sourceName=e=>(e.position!==undefined?'世界书 · ':'')+e.label+(constant(e)?' · 常驻':dynamic(e)?' · 按需':'');
function describe(hits){
    if(!hits.length)return '';
    const names=[...new Set(hits.map(sourceName))];
    return hits.length===1?names[0]:'多个匹配 · '+names.slice(0,2).join(' / ')+(hits.length>2?' 等 '+hits.length+' 项':'');
}
// Compare UTF-16 offsets against exact content, including within merged system messages.
// At a separator, keep neighbouring entries distinct from a direct match.
function locate(data,i,p){
    const m=data.messages[i];
    if(!m)return {role:'',source:'请求已结束',snippet:'',before:'',after:''};
    const s=m.value,at=[],prev=[],next=[];
    let end=-1,start=Infinity,hitStart=-1;
    for(const e of [...data.entries,...data.ext,...data.sources]){
        const t=e.content;
        if(!t||!e.label||((e.whole||t.length<4)&&t!==s))continue;
        const a=s.lastIndexOf(t,p);
        if(a>=0){
            const b=a+t.length;
            if(b>p){at.push(e);hitStart=a}
            else if(b>=end){
                if(b>end)prev.length=0;
                prev.push(e);end=b;
            }
        }
        const z=s.indexOf(t,p+1);
        if(z>=0&&z<=start){
            if(z<start)next.length=0;
            next.push(e);start=z;
        }
    }
    const before=describe(prev),after=describe(next);
    const direct=describe(at);
    let source=direct;
    if(!source){
        if(!s)source='无可见文字';
        else if(p===s.length)source=before?'段尾 · 在「'+before+'」之后':'本条文字已结束';
        else if(after)source=(p===0?'段首 · 首个匹配为':'未匹配 · 后接')+'「'+after+'」';
        else if(before)source='未匹配 · 在「'+before+'」之后';
        else source='来源未确认 · 展开查看原文';
    }
    const offset=at.length===1?units(s.slice(hitStart,p))+1:null;
    return {offset,role:data.text?'整段提示':m.role,source,snippet:near(s,p),before,after,direct};
}
const equalMessage=(a,b)=>a.meta===b.meta&&a.value===b.value&&a.parts===b.parts;
function shifted(list,msg,i){
    let hit=-1;
    for(let j=i+1;j<list.length;j++)if(equalMessage(list[j],msg)){
        if(hit!==-1)return -1;
        hit=j;
    }
    return hit;
}
function explain(x,y,i,local){
    const a=x[i],b=y[i];
    if(!a)return '原有消息全部相同，本轮末尾多了 '+(y.length-i)+' 条。';
    if(!b)return '本轮在这里结束，末尾少了 '+(x.length-i)+' 条。';
    if(a.value===b.value&&a.parts===b.parts)return a.role!==b.role?
        '这条正文相同，角色从 '+a.role+' 变为 '+b.role+'。请检查消息角色和注入位置。':
        '这条正文相同，请检查名称、工具调用等附加字段。';
    const j=shifted(y,a,i),k=shifted(x,b,i);
    if(j>=0&&k>=0)return '两条消息都还在，顺序发生变化。上轮这条在本轮第 '+(j+1)+' 条，本轮这条在上轮第 '+(k+1)+' 条。';
    if(j>=0)return '上轮这条在本轮第 '+(j+1)+' 条再次出现，前面可能插入了 '+(j-i)+' 条。';
    if(k>=0)return '本轮这条对应上轮第 '+(k+1)+' 条，前面可能移除了 '+(k-i)+' 条。请检查历史裁剪和动态注入。';
    if(a.value===b.value)return '可见文字相同，请检查图片或内容分块。';
    if(a.role!==b.role)return '角色与内容同时变化，请检查历史裁剪、预设顺序和动态注入。';
    const [l,r]=local;
    if(l.direct&&l.direct===r.direct&&l.offset&&r.offset){
        if(l.offset===r.offset)return '两轮匹配到同一来源，文字从该段第 '+l.offset.toLocaleString('zh-CN')+' 个字符开始变化。';
        return '两轮匹配到同一来源，但它在消息里的起始位置变了。';
    }
    if(l.direct&&r.direct&&l.direct!==r.direct&&![l.direct,r.direct].some(t=>t.startsWith('多个匹配'))){
        if(l.direct===r.after)return '上轮条目在本轮紧随其后，可能在它前面插入了新条目。';
        if(r.direct===l.after)return '本轮条目在上轮紧随其后，可能移除了前面的条目。';
    }
    return '';
}
export function compare(a,b,details=true){
    if(!a)return null;
    const keys=[...configKeys.map(k=>k[1]),'连接设置','附加请求参数'];
    const changes=keys.filter((_,i)=>a.cfg[i]!==b.cfg[i]);
    const x=a.messages,y=b.messages;
    let count=0,chars=0,p=0;
    while(count<Math.min(x.length,y.length)&&equalMessage(x[count],y[count])){
        chars+=units(x[count].value);count++;
    }
    const l=x[count],r=y[count];
    if(!l&&!r)return {changes,count,chars,kind:'相同',local:null};
    let kind=b.text?'整段提示':'第 '+(count+1)+' 条';
    if(!l||!r)kind+=!l?' · 仅在末尾新增消息':' · 末尾消息减少';
    else if(l.meta!==r.meta)kind+=l.role!==r.role?' · 消息角色变动':' · 消息附加字段变动';
    else if(l.value!==r.value){
        while(p<l.value.length&&l.value[p]===r.value[p])p++;
        if(p&&/[\uD800-\uDBFF]/.test(l.value[p-1]))p--;
        const same=units(l.value.slice(0,p));
        chars+=same;
        kind+=' · 第 '+(same+1).toLocaleString('zh-CN')+' 个字符';
    }else kind+=' · 多模态或内容结构变动';
    if(!details)return {changes,count,chars,kind};
    const local=[locate(a,count,p),locate(b,count,p)];
    let previous=local[0].before&&local[0].before===local[1].before?'同段 · '+local[0].before:'';
    if(!previous&&count){
        const prev=x[count-1];
        const last=locate(a,count-1,prev.value.length);
        previous='第 '+count+' 条 · '+prev.role+(last.before?' · '+last.before:'');
    }
    return {changes,count,chars,kind,local,previous,reason:explain(x,y,count,local)};
}
const valid=n=>Number.isSafeInteger(n)&&n>=0;
const amount=n=>typeof n==='number'&&Number.isFinite(n)&&n>=0;
const count=n=>valid(n)?n:null;
const fields=o=>o?.usage??o?.usageMetadata??o?.usage_metadata??o?.message?.usage??o?.response?.usage??o?.data?.usage;
export function parseUsage(obj){
    const u=fields(obj);
    if(!u)return null;
    const details=u.prompt_tokens_details??u.input_tokens_details??{};
    const split=u.cache_creation;
    const splitWrite=split&&[split.ephemeral_1h_input_tokens,split.ephemeral_5m_input_tokens].some(valid)
        ?(split.ephemeral_1h_input_tokens??0)+(split.ephemeral_5m_input_tokens??0):undefined;
    const nativeClaude=u.prompt_tokens==null&&valid(u.input_tokens)&&!u.input_tokens_details&&
        (u.cache_read_input_tokens!=null||u.cache_creation_input_tokens!=null||split!=null);
    // Anthropic excludes reads and writes from input_tokens. OpenAI-compatible
    // prompt_tokens already contains them, including on translated Claude responses.
    let input=u.prompt_tokens??u.promptTokenCount??u.prompt_token_count??u.input_tokens;
    let read=details.cached_tokens??u.prompt_cache_hit_tokens??u.cache_read_input_tokens??
        u.cachedContentTokenCount??u.cached_content_token_count??u.cached_tokens??u.cache_read_tokens;
    const write=details.cache_write_tokens??u.cache_creation_input_tokens??splitWrite??u.cache_write_tokens;
    if(nativeClaude)input+=(read??0)+(write??0);
    if(input==null&&valid(u.prompt_cache_miss_tokens)&&valid(read))input=read+u.prompt_cache_miss_tokens;
    if(!valid(input)||!input)return null;
    const candidates=u.candidatesTokenCount??u.candidates_token_count;
    const output=u.completion_tokens??u.output_tokens??(valid(candidates)?candidates+(u.thoughtsTokenCount??u.thoughts_token_count??0):null);
    if(!valid(read)||read>input||valid(write)&&write+read>input)read=null;
    if(write!=null&&(!valid(write)||write>input))read=null;
    const result={input,read,output:count(output)};
    if(valid(write)&&write<=input)result.write=write;
    if(amount(u.cost)){
        result.reported=u.cost;
        if(['USD','CNY'].includes(u.currency))result.currency=u.currency;
    }
    return result;
}
export function cost(u,rates){
    if(!u||!rates||!amount(rates.input)||!valid(u.read)||u.read>u.input)return null;
    const write=u.write??0;
    if((u.read&&!amount(rates.read))||(write&&!amount(rates.write))||write+u.read>u.input)return null;
    const prompt=(u.input-u.read-write)*rates.input+u.read*(rates.read??0)+write*(rates.write??0);
    const saved=(u.input*rates.input-prompt)/1e6;
    const total=!valid(u.output)||!amount(rates.output)?null:(prompt+u.output*rates.output)/1e6;
    return {saved,total};
}
// Normalize the public route identity. Keep only a fingerprint, never persist URLs,
// headers, query values, provider names or model identifiers in the rate table.
export function route(body,providerId=''){
    const text=typeof body.prompt==='string'&&!Array.isArray(body.messages);
    const source=String(text?body.api_type||'text':body.chat_completion_source||'chat');
    const model=String(body.model||body.azure_deployment_name||'').trim();
    const url=text?body.api_server:body.custom_url||body.reverse_proxy||body.azure_base_url;
    let endpoint='',host='',safe=true;
    if(url){
        try{
            const u=new URL(url);
            if(!/^https?:$/.test(u.protocol))throw Error();
            host=u.host;
            endpoint=u.origin+u.pathname.replace(/\/+$/,'');
        }catch{safe=false}
    }
    const data=JSON.stringify([text,source,providerId,endpoint,model,body.azure_deployment_name,
        body.vertexai_region,body.vertexai_express_project_id,body.provider,body.nanogpt_provider,
        body.zai_endpoint,body.siliconflow_endpoint,body.minimax_endpoint,body.pollinations_endpoint]);
    const key='lh-'+stamp(data)+'-'+stamp(Array.from(data).reverse().join(''));
    return {key,source,model,host,text,custom:!text&&source==='custom',
        canPrice:safe&&!!model&&(source!=='custom'||!!endpoint||!!providerId)};
}
export function usageOption(body,enabled){
    if(!enabled||!body.stream||body.chat_completion_source!=='custom')return '';
    if(body.stream_options!=null||String(body.custom_include_body??'').trim()||
        /stream_options|include_usage/.test(String(body.custom_exclude_body??'')))return '保留自定义参数，未追加统计。';
    body.custom_include_body='stream_options:\n  include_usage: true';
    return '已请求流式统计。';
}
export async function watchUsage(response,onUsage,stats){
    if(!response.ok||!response.body)return;
    const reader=response.clone().body.getReader(),decoder=new TextDecoder();
    let buf='',stream=null,done=false,bytes=0,merged={};
    const collect=o=>{
        if(Array.isArray(o)){for(const part of o)collect(part);return}
        if(stats)observePart(stats,o,stream);
        const u=fields(o);
        if(!u||typeof u!=='object')return;
        // Cumulative usage can arrive in separate message_start and message_delta
        // events. Merge by field, never add successive snapshots.
        for(const [key,v] of Object.entries(u)){
            if(v==null||['__proto__','constructor','prototype'].includes(key))continue;
            merged[key]=typeof v==='object'?{...merged[key],...v}:v;
        }
    };
    const consume=line=>{
        const s=line.replace(/^data:\s*/,'').trim();
        if(s==='[DONE]'){done=true;return}
        if(!stats&&!s.includes('usage'))return;
        try{collect(JSON.parse(s))}catch{}
    };
    try{
        while(!done){
            const r=await reader.read();
            if(r.done)break;
            bytes+=r.value.byteLength;
            if(bytes>16*1024*1024)throw Error("size");
            buf+=decoder.decode(r.value,{stream:true});
            if(stream===null&&buf.trimStart())stream=!/^[{\[]/.test(buf.trimStart());
            if(!stream)continue;
            const lines=buf.split('\n');buf=lines.pop();
            for(const line of lines)consume(line.trimStart());
        }
        buf+=decoder.decode();
        if(stream){if(buf)consume(buf.trimStart())}
        else if(buf.trim()){
            try{collect(JSON.parse(buf))}catch{for(const l of buf.split('\n'))consume(l)}
        }
        if(stats)finishStats(stats,merged);
        const usage=parseUsage({usage:merged});if(usage)onUsage(usage);
    }finally{
        reader.cancel().catch(()=>{});
    }
}

// Keep timing and counts only. Server-side buffering is visible as client latency.
export function observePart(s,o,stream,now=performance.now()){
    if(!o || typeof o!=='object')return;
    const model=o.modelVersion??o.model_version??o.response?.model??o.message?.model??o.model;
    if(typeof model==='string'&&model.trim())s.model=model.trim().slice(0,160);
    if(o.error||o.type==='error')s.error=true;
    const choice=o.choices?.[0], delta=choice?.delta??choice?.message;
    const parts=o.candidates?.[0]?.content?.parts;
    const value=delta?.content??choice?.text??(o.type==='response.output_text.delta'?o.delta:
        o.delta?.type==='text_delta'?o.delta.text:o.content_block?.text);
    const visible=v=>typeof v==='string'&&v.length>0;
    const hasText=visible(value)||[parts,value,o.content].some(a=>Array.isArray(a)&&
        a.some(p=>!p?.thought&&(!p?.type||['text','output_text'].includes(p.type))&&visible(p?.text)));
    if(!hasText)return;
    s.text=true;
    if(stream){
        s.first??=now-s.start;
        s.last=now-s.start;
    }
}
export function finishStats(s,u,now=performance.now()){
    s.total=now-s.start;
    const reasoning=u.thoughtsTokenCount??u.thoughts_token_count??
        u.completion_tokens_details?.reasoning_tokens??u.output_tokens_details?.reasoning_tokens??u.reasoning_tokens;
    const candidates=u.candidatesTokenCount??u.candidates_token_count;
    const output=u.completion_tokens??u.output_tokens;
    if(valid(reasoning))s.reason=reasoning;
    if(valid(candidates))s.body=candidates;
    else if(valid(output)){
        if(valid(reasoning)&&reasoning<=output)s.body=output-reasoning;
        else s.combined=output;
    }
    if(s.last>s.first&&s.body>0)s.rate=s.body*1000/(s.last-s.first);
}
const seconds=n=>(n/1000).toFixed(1)+' 秒';
export function monitor(row,older=[]){
    const s=row?.stats;
    if(!s)return '等待本次聊天的下一轮生成';
    const lines=['请求 '+(row.link.model||'未指定')+' → 回报 '+(s.model||'未返回')];
    if(s.total==null)return [...lines,row.status].join('\n');
    lines.push('总耗时 '+seconds(s.total)+' · 首字 '+(s.first==null?'不可测':seconds(s.first)),
        '思考 '+(s.reason??'未返回')+' · 正文 '+(s.body??'未拆分')+
        (s.combined!=null?' · 输出合计 '+s.combined:'')+' Token',
        '正文速度 '+(s.rate? '约 '+s.rate.toFixed(1)+' Token/s':'不可测'));
    if(s.model&&row.link.model&&s.model!==row.link.model)lines.push('回报名称不同，可能是别名或版本差异');
    if(s.text&&!s.error){
        const times=older.filter(r=>r.link.key===row.link.key&&r.stats?.stream===s.stream&&
            r.stats.text&&!r.stats.error&&r.status==='已完成'&&r.stats.total>0)
            .slice(0,10).map(r=>r.stats.total).sort((a,b)=>a-b);
        const n=times.length;
        if(n>=3){
            const median=(times[Math.floor((n-1)/2)]+times[Math.floor(n/2)])/2;
            lines.push('此前 '+n+' 轮中位 '+seconds(median)+' · 本轮为中位数的 '+Math.round(100*s.total/median)+'%'+
                (s.total<=median/2?' · 明显偏快':''));
        }else lines.push('同接口、请求模型和流式设置满 3 轮有效记录后对比');
    }
    return lines.join('\n');
}
