import { compare, cost, injections, loreSnapshot, plan, snapshot, watchUsage } from './core.js';

const context = () => window.SillyTavern?.getContext?.();
const KEY='st_liuhen_v1';
const DEFAULT={enabled:true,mode:'read',memory:false,usage:false,input:4,read:0.2,output:20};
const names={read:'仅诊断',sort:'固定条目优先',late:'动态条目后移'};
const $$=q=>root.querySelector(q);
let root,opts,previous,simulated,latest,log=[],active='',world=[],queue=[],epoch=0;
let ready=new WeakMap();
const number=n=>n.toLocaleString('zh-CN');
const usd=n=>n==null?'—':'$'+n.toFixed(4);
const pct=u=>u?.read==null?'—':(100*u.read/u.input).toFixed(1)+'%';
const chat=()=>{const c=context();return JSON.stringify([c.groupId,c.characterId,c.chatId??c.getCurrentChatId?.()])};
const title=(s)=>String(s??'').slice(0,76);
const mode=()=>opts.enabled?opts.mode:'read';
const selected=()=>mode()==='read'?'late':mode();
const put=(k,s)=>{const e=$$('[data-id="'+k+'"]');if(e)e.textContent=s};
function clear(){
    epoch++;previous=simulated=latest=null;world=[];ready=new WeakMap();queue=[];log=[];active=chat();
    if(root){put('notice','');render();}
}
function details(p){
    const a=[];
    if(p.sorted)a.push('组内排序 '+p.sorted+' 条');
    if(p.moved)a.push('后移 '+p.moved+' 条');
    if(p.mem)a.push('后移结绳摘要');
    if(!a.length)a.push(p.found?'本轮无需换序':'没有可调整的独立条目');
    return [...a,...p.notes].join(' · ');
}
function plainSummary(){
    const r=latest;
    if(!r)return '当前聊天暂无记录';
    const d=r.diff,u=r.usage;
    return ['留痕 1.0 · '+names[r.mode], '状态 '+r.status,
        '消息 '+r.size+' 条 · 常驻 '+r.fixed+' · 按需 '+r.live,
        d?'已比较的配置变化 '+(d.changes.join('、')||'无'):'首轮基线',
        d?'消息差异 '+d.kind+' · 相同可见前缀 '+d.chars+' 字符':'',
        r.preview?'模拟后相同可见前缀 '+r.preview.chars+' 字符':'',
        '方案 '+details(r.plan),
        u?'输入 '+u.input+' · 缓存读取 '+(u.read??'未返回')+' · 输出 '+(u.output??'未返回'):'用量未返回',
        r.extra].filter(Boolean).join('\n');
}
function render(){
    const r=latest,d=r?.diff,u=r?.usage,p=r?.plan,c=r?.bill;
    root.dataset.disabled=String(!opts.enabled);
    put('status',opts.enabled?names[mode()]:'已暂停');
    put('hint',!opts.enabled?'暂停期间不分析、不修改请求。':({
        read:'保持原请求。下方模拟动态条目后移，连续两轮后可对比。',
        sort:'仅在原位置把常驻条目排在按需条目前，不跨消息。',
        late:'把独立系统段中的按需条目移到最后一条用户消息之前。可能改变回复风格，合并段退回组内排序。'
    })[mode()]);
    $$('[data-id="memrow"]').hidden=mode()!=='late';
    for(const el of root.querySelectorAll('[data-setting]')){
        el.disabled=el.dataset.setting!=='enabled'&&!opts.enabled;
    }
    put('pct',pct(u));put('saved',usd(c?.saved));put('paid',usd(c?.total));
    put('stats',u?'输入 '+number(u.input)+' · 读取 '+(u.read==null?'未返回':number(u.read))+' · 输出 '+(u.output==null?'未返回':number(u.output)):'未取得 Token 用量');
    put('model',!opts.enabled?'已暂停':r?r.model+' · '+r.status:'等待当前聊天的第一条回复');
    put('why',!r?'在同一聊天里正常发送两次即可，不需要额外请求。':
        [r.extra,u&&u.read==null?'缺少缓存字段，不能判断命中率。':'',
            r.status==='已完成'&&!u?'上游没返回可读用量，请以请求日志为准。':'',
            !r.rates?'当前模型没有匹配 Argon 费率，费用留空。':''].filter(Boolean).join(' '));
    put('same',d?number(d.chars):'—');
    put('sim',r?.preview?number(r.preview.chars):'—');
    put('simtitle',r?.mode==='read'?'模拟后移':'原排列');
    put('change',d?d.kind:'需要同一聊天的两条请求');
    put('conf',d?.changes.length?'配置变化 · '+d.changes.join('、'):'');
    put('world',r?'常驻 '+r.fixed+' · 按需 '+r.live+(r.knotted?' · 检测到结绳注入配置':''):'尚未读取世界书');
    put('action',r?(r.mode==='read'?'模拟 · ':'本次 · ')+details(p):'');
    put('interpret',d?(d.changes.length?'模型、工具或参数变化可能影响缓存，请先核对配置。':
        d.kind.includes('system')?'先看下方差异。若按需条目在较早位置变化，可对比模拟结果。':
        u?.read===0?'可见文字的相似度不等于实际命中。也请核对上游供应商、请求间隔和转换后的请求。':'字符统计不包含上游转换、工具声明和隐藏参数。'):'');
    const priv=$$('[data-id="private"]');priv.hidden=!d?.local;
    if(!priv.open||!d?.local){put('snippet','')}else showSnippet();
    $$('[data-act="copy"]').disabled=!r;
    const list=$$('[data-id="history"]');list.replaceChildren();
    const billed=log.filter(t=>t.bill!=null);
    put('sum','最近 '+log.length+' 次 · 有费率和读取量 '+billed.length+' 次 · 估省 '+(billed.length?usd(billed.reduce((s,t)=>s+t.bill.saved,0)):'—'));
    for(const row of log){
        const line=document.createElement('div');line.className='lh-row';
        line.textContent=[row.time,names[row.mode],row.status,pct(row.usage),usd(row.bill?.saved)].join('  ·  ');
        list.append(line);
    }
}
function showSnippet(){
    const local=latest?.diff?.local;
    put('snippet',local?local.map((s,i)=>(i?'本轮':'上轮')+' · '+s.source+'\n'+s.snippet).join('\n\n'):'');
}
function createPanel(){
    const host=document.querySelector('#extensions_settings2')||document.querySelector('#extensions_settings');
    if(!host)return false;
    root=document.createElement('div');root.id='st-liuhen';root.className='inline-drawer';
    root.innerHTML=`
    <div class="inline-drawer-toggle inline-drawer-header"><b>留痕 · 缓存诊断</b><span class="lh-pill" data-id="status"></span><div class="inline-drawer-icon fa-solid fa-circle-chevron-down down"></div></div>
    <div class="inline-drawer-content">
    <div class="lh-body">
    <div class="lh-line"><b>当前聊天</b><label><input type="checkbox" data-setting="enabled">启用留痕</label></div>
    <div class="lh-line"><select data-setting="mode" aria-label="处理模式"><option value="read">仅诊断 · 原样发送</option><option value="sort">优化 · 固定条目优先</option><option value="late">优化 · 动态条目后移</option></select></div>
    <label data-id="memrow" hidden><input type="checkbox" data-setting="memory">同时后移独立的结绳系统摘要</label>
    <p data-id="hint"></p>
    <div class="lh-card"><div data-id="model"></div>
    <div class="lh-metrics"><div>缓存命中率<strong data-id="pct"></strong></div><div>估算费用<strong data-id="paid"></strong></div><div>估计节省<strong data-id="saved"></strong></div></div>
    <p data-id="stats"></p><p data-id="why"></p></div>
    <div class="lh-card"><b>开头相同的可见文字</b>
    <div class="lh-metrics"><div>本轮排列 · 字符<strong data-id="same"></strong></div><div><span data-id="simtitle"></span> · 字符<strong data-id="sim"></strong></div></div>
    <b data-id="change"></b><p data-id="conf"></p><p data-id="world"></p><p data-id="action"></p><p data-id="interpret"></p>
    <details data-id="private" hidden><summary>本机查看差异 · 含聊天原文</summary><pre data-id="snippet"></pre></details>
    </div>
    <details><summary>用量回传与费率</summary>
    <label><input type="checkbox" data-setting="usage">为 ZenMux 自定义流式请求添加用量统计</label>
    <p>仅在自定义请求体为空时加 include_usage。它只请求统计，无法强制命中。若报参数错误请关闭。</p>
    <p>Gemini 4 Argon · 美元 / 百万 Token</p>
    <div class="lh-rates">${[['input','输入'],['read','缓存读'],['output','输出']].map(([k,v])=>'<label>'+v+'<input type="number" min="0" step="any" data-setting="'+k+'"></label>').join('')}</div>
    <p>按当前填入的单价估算后续调用。仅算输入、输出和缓存读取。实际扣费与订阅额度以平台为准。</p></details>
    <details><summary>本次会话 · 最近 20 次</summary><p data-id="sum"></p><div data-id="history"></div></details>
    <div class="lh-line"><button type="button" data-act="copy">复制脱敏摘要</button><button type="button" data-act="clear">清空记录</button></div>
    <p data-id="notice" role="status"></p>
    <p>只在本页内存中对比。切换聊天或刷新即清空。系统段后移会改变提示顺序，请用副本试验。切回仅诊断即可恢复原排列。</p>
    </div></div>`;
    host.append(root);
    for(const el of root.querySelectorAll('[data-setting]')){
        const k=el.dataset.setting;
        if(el.type==='checkbox')el.checked=opts[k];else el.value=opts[k];
        el.addEventListener('change',()=>{
            if(el.type==='number'&&(!el.value||!el.validity.valid||!Number.isFinite(el.valueAsNumber))){
                el.value=opts[k];put('notice','请输入有效的非负单价。');return
            }
            opts[k]=el.type==='checkbox'?el.checked:el.type==='number'?el.valueAsNumber:el.value;
            const ctx=context();
            if(ctx?.extensionSettings){ctx.extensionSettings[KEY]={...opts};ctx.saveSettingsDebounced?.()}
            if(k==='enabled'||k==='mode'||k==='memory')clear();else render();
            put('notice','设置已更新。'+(k==='mode'?'下一条作为新基线。':''));
        });
    }
    const priv=$$('[data-id="private"]');
    priv.addEventListener('toggle',()=>priv.open?showSnippet():put('snippet',''));
    $$('[data-act="clear"]').onclick=()=>{clear();put('notice','本页记录已清空。')};
    $$('[data-act="copy"]').onclick=async()=>{
        const txt=plainSummary();let ok=false;
        try{await navigator.clipboard.writeText(txt);ok=true}catch{
            const box=document.createElement('textarea');box.value=txt;root.append(box);box.select();
            try{ok=document.execCommand('copy')}catch{}
            box.remove();
        }
        put('notice',ok?'已复制，不含正文、世界书名和角色名。':txt);
    };
    clear();return true;
}
function attach(ctx){
    const events=ctx.eventTypes||ctx.event_types;
    const on=(name,fn)=>{if(events[name])ctx.eventSource.on(events[name],(...args)=>{
        try{fn(...args)}catch{world=[]}
    })};
    on('CHAT_CHANGED',clear);
    on('GENERATION_STARTED',(type,params,dry)=>{if(!dry){world=[]}});
    on('WORLD_INFO_ACTIVATED',entries=>{if(opts.enabled)world=loreSnapshot(entries)});
    on('CHAT_COMPLETION_PROMPT_READY',data=>{
        if(data?.dryRun||!opts.enabled||!data?.chat?.length)return;
        const draft={world,ext:injections(context().extensionPrompts),chat:chat(),epoch};
        world=[];
        for(const m of data.chat)if(m&&typeof m==='object')ready.set(m,draft);
    });
    on('CHAT_COMPLETION_SETTINGS_READY',data=>{
        if(!opts.enabled||!Array.isArray(data?.messages)||!data.messages.length)return;
        if(!['normal','regenerate','swipe','continue','group_chat',''].includes(data.type??''))return;
        if(!['custom','openai'].includes(data.chat_completion_source))return;
        const key=chat();if(active!==key)clear();
        const linked=ready.get(data.messages[0]);
        const match=linked&&linked.chat===key&&linked.epoch===epoch&&data.messages.every(m=>ready.get(m)===linked);
        const meta=match?linked:{world:[],ext:[],chat:key,epoch};
        queue=queue.filter(e=>Date.now()-e.stamp<12000).slice(-3);
        const ticket={stamp:Date.now(),meta,match,model:data.model,type:data.type,messages:data.messages};
        queue.push(ticket);
        setTimeout(()=>{queue=queue.filter(t=>Date.now()-t.stamp<12000)},12010);
    });
}
function prepare(body,ticket){
    const {world:entries,ext}=ticket.meta;
    const selectedMode=mode();
    const raw=snapshot(body,entries,ext);
    const optsMode=selected();
    const p=plan(body.messages,entries,ext,optsMode,optsMode==='late'&&opts.memory);
    const custom=body.chat_completion_source==='custom';
    let zen=false;try{zen=new URL(body.custom_url).hostname==='zenmux.ai'}catch{}
    const extras=[];
    if(!ticket.match)extras.push('未关联到主提示事件，跳过重排。');
    if(entries.length&&!entries.some(e=>e.position===0||e.position===1))extras.push('当前世界书位于深度或其他插入位，原位保留。');
    if(body.custom_prompt_post_processing)extras.push('酒馆后处理可能改变实际顺序。');
    const conflict=/\b(messages|prompt)\b/i.test(String(body.custom_include_body||''));
    if(conflict){extras.push('自定义参数可能覆盖消息，跳过重排。');p.changed=false;p.sorted=p.moved=p.mem=0;p.messages=body.messages}
    const streamFlag=opts.usage&&body.stream&&custom&&zen&&!String(body.custom_include_body||'').trim()&&!String(body.custom_exclude_body||'').includes('stream_options');
    if(opts.usage&&body.stream)extras.push(streamFlag?'已请求流式统计。':'保留原接口和自定义参数，未追加统计。');
    const alternate=p.changed?snapshot({...body,messages:p.messages},entries,ext):raw;
    const real=selectedMode==='read'?raw:alternate;
    const other=selectedMode==='read'?alternate:raw;
    const diff=compare(previous,real),preview=compare(simulated,other);
    const changed=selectedMode!=='read'&&p.changed;
    if(changed)body.messages=p.messages;
    if(streamFlag)body.custom_include_body='stream_options:\n  include_usage: true';
    const isArgon=/^(?:google\/)?gemini-4-argon(?::[^\s]+)?$/i.test(body.model);
    const rates=isArgon?{input:opts.input,read:opts.read,output:opts.output}:null;
    const {messages:discard,...summary}=p;
    const r={mode:selectedMode,model:title(body.model),status:'生成中',diff,preview:preview?{chars:preview.chars}:null,
        plan:summary,size:body.messages.length,extra:extras.join(' '),rates,
        fixed:entries.filter(e=>e.constant).length,live:entries.filter(e=>!e.constant).length,
        knotted:ext.some(e=>e.key==='autoSummaryAdv_summary'),
        time:new Date().toLocaleTimeString('zh-CN',{hour12:false})};
    return {r,real,other,rewrite:changed||streamFlag};
}
function observe(){
    const next=window.fetch;
    window.fetch=function(input,init){
        let task=null;
        try{
            if(opts.enabled&&queue.length&&typeof init?.body==='string'&&init.method?.toUpperCase()==='POST'){
                const url=new URL(typeof input==='string'?input:input?.url||input,location.href);
                if(url.origin===location.origin&&url.pathname.endsWith('/api/backends/chat-completions/generate')){
                    const body=JSON.parse(init.body);
                    const j=queue.findLastIndex(t=>t.type===body.type&&t.model===body.model&&t.meta.chat===chat()&&
                        t.meta.epoch===epoch&&Date.now()-t.stamp<12000&&JSON.stringify(t.messages)===JSON.stringify(body.messages));
                    if(j>=0){
                        const ticket=queue.splice(j,1)[0];
                        const entry=prepare(body,ticket);
                        const patched=entry.rewrite?{...init,body:JSON.stringify(body)}:init;
                        previous=entry.real;simulated=entry.other;latest=entry.r;
                        log.unshift(latest);if(log.length>20)log.pop();
                        if(log[1]){log[1].diff=null;log[1].preview=null}
                        task={row:latest,id:epoch,init:patched};
                        $$('[data-id="private"]').open=false;put('notice','');render();
                    }
                }
            }
        }catch{if(root)put('notice','分析异常，未完成的处理会跳过。')}
        // Return the original promise and never retry or consume the original body.
        if(!task)return next.apply(this,arguments);
        const promise=next.call(this,input,task.init);
        {
            const {row,id}=task;
            const update=()=>{if(epoch===id)render()};
            Promise.resolve(promise).then(async response=>{
                if(!response.ok){row.status='HTTP '+response.status;update();return}
                row.status='读取中';
                try{
                    await watchUsage(response,u=>{row.usage=u;row.bill=cost(u,row.rates)});
                    row.status='已完成';
                }catch{row.status='统计中断'}
                update();
            },()=>{row.status='请求中止';update()}).catch(()=>{});
        }
        return promise;
    };
}
function boot(){
    const ctx=context();
    if(!ctx?.eventSource||!(ctx.eventTypes||ctx.event_types))return false;
    if(document.getElementById('st-liuhen'))return true;
    const stored=ctx.extensionSettings?.[KEY]||{};
    opts={...DEFAULT};
    for(const k of Object.keys(opts))if(typeof stored[k]===typeof opts[k])opts[k]=stored[k];
    if(!Object.hasOwn(names,opts.mode))opts.mode='read';
    if(!createPanel())return false;
    attach(ctx);observe();return true;
}
let tries=0;
function start(){if(!boot()&&++tries<120)setTimeout(start,250)}
start();
