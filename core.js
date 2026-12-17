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
export function snapshot(body,entries,ext) {
    const messages=body.messages.map(m=>{
        const {content,...rest}=m;
        return {role:role(m),value:asText(content),meta:stamp(rest),parts:typeof content==='string'?null:stamp(content)};
    });
    const cfg=configKeys.map(([k])=>stamp(body[k]));
    cfg.push(stamp([body.custom_url,body.reverse_proxy,body.chat_completion_source]));
    const extra=String(body.custom_include_body||'').replace(/\n?stream_options: *\n +include_usage: true\s*$/,'');
    cfg.push(stamp(extra));
    return {messages,cfg,entries,ext};
}
function near(s,p) {
    return Array.from(s.slice(Math.max(0,p-96),p)).slice(-44).join('')+
        '【'+(Array.from(s.slice(p,p+2))[0]||'结束')+'】'+Array.from(s.slice(p,p+100)).slice(1,45).join('');
}
function labelAt(s,p,data){
    const hits=[];
    for(const e of [...data.entries,...data.ext]){
        if(e.content.length<4)continue;
        const offset=s.lastIndexOf(e.content,p);
        if(offset>=0&&offset+e.content.length>p)hits.push(e.label);
    }
    return hits.length===1 ? hits[0] : hits.length ? '多个来源重叠' : '未定位';
}
export function compare(a,b) {
    if(!a)return null;
    const keys=[...configKeys.map(k=>k[1]),'连接设置','附加请求参数'];
    const changes=keys.filter((_,i)=>a.cfg[i]!==b.cfg[i]);
    const x=a.messages,y=b.messages;let count=0,chars=0;
    const diff={changes,count,chars,kind:'相同',local:null};
    for(let i=0;i<Math.min(x.length,y.length);i++){
        const l=x[i],r=y[i];
        if(l.meta!==r.meta){diff.kind=l.role!==r.role?'消息角色变动':'消息附加字段变动';break}
        if(l.value!==r.value){
            let p=0;
            while(p<l.value.length&&l.value[p]===r.value[p])p++;
            if(p&&/[\uD800-\uDBFF]/.test(l.value[p-1]))p--;
            const same=units(l.value.slice(0,p));
            chars+=same;
            diff.kind='第 '+(i+1)+' 条 '+l.role+' · 第 '+(same+1).toLocaleString()+' 字符';
            diff.local=[{source:labelAt(l.value,p,a),snippet:near(l.value,p)},{source:labelAt(r.value,p,b),snippet:near(r.value,p)}];
            break;
        }
        if(l.parts!==r.parts){diff.kind='多模态或内容结构变动';break}
        count++;chars+=units(l.value);
    }
    if(count===Math.min(x.length,y.length)&&x.length!==y.length)diff.kind=x.length<y.length?'仅在末尾新增消息':'末尾消息减少';
    return {...diff,count,chars};
}
const valid=n=>Number.isSafeInteger(n)&&n>=0;
export function parseUsage(obj){
    const u=obj?.usage??obj?.usageMetadata??obj?.response?.usage;
    if(!u)return null;
    const input=u.prompt_tokens??u.promptTokenCount??u.input_tokens;
    const read=u.prompt_tokens_details?.cached_tokens??u.input_tokens_details?.cached_tokens??u.cachedContentTokenCount??u.cached_tokens;
    const output=u.completion_tokens??u.output_tokens??(valid(u.candidatesTokenCount)?u.candidatesTokenCount+(u.thoughtsTokenCount||0):undefined);
    if(!valid(input)||!input)return null;
    return {input,read:valid(read)&&read<=input?read:null,output:valid(output)?output:null};
}
export function cost(u,rates){
    if(!u||u.read===null||!rates)return null;
    const saved=u.read*(rates.input-rates.read)/1e6;
    const total=u.output===null?null:((u.input-u.read)*rates.input+u.read*rates.read+u.output*rates.output)/1e6;
    return {saved,total};
}
export async function watchUsage(response,onUsage){
    if(!response.ok||!response.body)return;
    const copy=response.clone(),reader=copy.body.getReader(),decoder=new TextDecoder();
    let buf='',sse=false,done=false,bytes=0;
    const consume=line=>{
        if(!line.startsWith('data:'))return;
        sse=true;
        const s=line.slice(5).trim();
        if(s==='[DONE]'){done=true;return}
        if(!s.includes('usage'))return;
        try{const usage=parseUsage(JSON.parse(s));if(usage)onUsage(usage)}catch{}
    };
    try{
        while(!done){
            const r=await reader.read();
            if(r.done)break;
            bytes+=r.value.byteLength;
            if(bytes>16*1024*1024)return;
            buf+=decoder.decode(r.value,{stream:true});
            if(!sse&&buf.trimStart().startsWith('{'))continue;
            const lines=buf.split('\n');buf=lines.pop();
            for(const line of lines)consume(line.trimStart());
        }
        buf+=decoder.decode();
        if(!sse&&buf.trimStart().startsWith('{')){
            const u=parseUsage(JSON.parse(buf));if(u)onUsage(u);
        }else if(buf)consume(buf.trimStart());
    }finally{
        reader.cancel().catch(()=>{});
    }
}
