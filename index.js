import { monitor, compare, cost, diagnosticSources, injections, loreSnapshot, plan, snapshot, watchUsage, route, usageOption } from './core.js?v=1.3.0';

const context = () => window.SillyTavern?.getContext?.();
const KEY='st_liuhen_v1';
const DEFAULT={enabled:true,mode:'read',memory:false,profiles:{}};
const names={read:'仅诊断',sort:'固定条目优先',late:'动态条目后移'};
const $$=q=>root.querySelector(q);
let root,opts,previous,simulated,latest,log=[],active='',world=[],queue=[],epoch=0;
let ready=new WeakMap(),textGeneration=false;
const number=n=>n.toLocaleString('zh-CN');
const money=(n,unit)=>n==null?'—':(unit==='CNY'?'¥':unit==='USD'?'$':'')+n.toFixed(n!==0&&Math.abs(n)<0.0001?8:4);
const rateKeys=['input','read','write','output'];
const profile=link=>opts.profiles[link.key]??{};
let editorKey=null;
function persist(){
    const ctx=context();
    if(ctx?.extensionSettings){ctx.extensionSettings[KEY]={...opts};ctx.saveSettingsDebounced?.()}
}
function syncEditor(link,force=false){
    if(!force&&editorKey===link?.key)return;
    editorKey=link?.key;
    const config=link?profile(link):{};
    put('profile',link?link.label+' · 编号 '+link.key.slice(-5)+' · '+(config.rates?'已保存':'未设置价格'):'先发一条正常消息，自动识别来源与模型。');
    $$('[data-id="editor"]').hidden=!link;
    $$('[data-id="streamRow"]').hidden=!link?.custom||!link?.canPrice;
    $$('[data-setting="usage"]').checked=!!config.usage;
    $$('[data-id="rateForm"]').hidden=!link?.canPrice;
    $$('[data-id="unit"]').value=config.rates?.unit||'USD';
    for(const k of rateKeys)$$('[data-rate="'+k+'"]').value=config.rates?.[k]??'';
    put('rateNote',link&&!link.canPrice?'接口地址或模型标识不完整，暂不绑定单价。':'');
}
function saveRates(remove=false){
    const link=latest?.link;
    if(!link?.canPrice||link.key!==editorKey||!opts.enabled)return;
    const config={...profile(link)};
    if(remove)delete config.rates;
    else{
        const rates={unit:$$('[data-id="unit"]').value};
        for(const k of rateKeys){
            const input=$$('[data-rate="'+k+'"]');
            if(input.validity.badInput||!input.validity.valid||(!input.value&&['input','output'].includes(k))){
                put('rateNote','输入和输出必填。所有单价应为非负数字，免费可填 0。');return;
            }
            if(input.value)rates[k]=input.valueAsNumber;
        }
        config.rates=rates;
    }
    opts.profiles[link.key]=config;
    for(const r of log)if(r.link.key===link.key){r.rates=config.rates;r.bill=cost(r.usage,r.rates)}
    persist();syncEditor(link,true);render();put('rateNote',remove?'已清除该组合的单价。':'已保存，当前页面同组合的记录已重算。');
}
const pct=u=>u?.read==null?'—':(100*u.read/u.input).toFixed(1)+'%';
const chat=()=>{const c=context();return JSON.stringify([c.groupId,c.characterId,c.chatId??c.getCurrentChatId?.()])};
const title=(s)=>String(s??'').slice(0,76);
const mode=()=>opts.enabled?opts.mode:'read';
const selected=()=>mode()==='read'?'late':mode();
const put=(k,s)=>{const e=$$('[data-id="'+k+'"]');if(e)e.textContent=s};
function clear(){
    epoch++;previous=simulated=latest=null;world=[];ready=new WeakMap();textGeneration=false;queue=[];log=[];active=chat();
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
    return ['留痕 1.3 · '+names[r.mode], '状态 '+r.status,
        '消息 '+r.size+' 条 · 常驻 '+r.fixed+' · 按需 '+r.live,
        d?'已比较的配置变化 '+(d.changes.join('、')||'无'):'首轮基线',
        d?'消息差异 '+d.kind+' · 相同可见前缀 '+d.chars+' 字符':'',
        r.preview?(r.mode==='read'?'模拟后相同可见前缀 ':'原排列相同可见前缀 ')+r.preview.chars+' 字符':'',
        '方案 '+details(r.plan),
        u?'输入 '+u.input+' · 缓存读取 '+(u.read??'未返回')+(u.write!=null?' · 缓存写入 '+u.write:'')+' · 输出 '+(u.output??'未返回'):'用量未返回',
        r.extra].filter(Boolean).join('\n');
}
function render(){
    const r=latest,d=r?.diff,u=r?.usage,p=r?.plan,c=r?.bill;
    syncEditor(r?.link);
    root.dataset.disabled=String(!opts.enabled);
    put('status',opts.enabled?names[mode()]:'已暂停');
    put('hint',r?.link.text?'当前为文本补全，仅比较整段提示。排列选项只用于聊天补全。':!opts.enabled?'暂停期间不分析、不修改请求。':({
        read:'保持原请求。下方模拟动态条目后移，连续两轮后可对比。',
        sort:'仅在原位置把常驻条目排在按需条目前，不跨消息。',
        late:'把独立系统段中的按需条目移到最后一条用户消息之前。可能改变回复风格，合并段退回组内排序。'
    })[mode()]);
    $$('[data-id="memrow"]').hidden=mode()!=='late';
    for(const el of root.querySelectorAll('[data-setting]')){
        el.disabled=el.dataset.setting!=='enabled'&&!opts.enabled;
    }
    put('pct',pct(u));put('saved',money(c?.saved,r?.rates?.unit));put('paid',money(c?.total,r?.rates?.unit));
    put('reported',u?.reported==null?'':'接口回报费用 '+money(u.reported,u.currency)+(u.currency?'':'（原值，单位以服务商为准）'));
    put('stats',u?'输入 '+number(u.input)+' · 读取 '+(u.read==null?'未返回':number(u.read))+(u.write!=null?' · 写入 '+number(u.write):'')+' · 输出 '+(u.output==null?'未返回':number(u.output)):'未取得 Token 用量');
    put('model',!opts.enabled?'已暂停':r?r.link.label+' · '+r.status:'等待当前聊天的第一条回复');
    put('why',!r?'在同一聊天里正常发送两次即可，不需要额外请求。':
        [r.extra,u&&u.read==null?'缺少缓存字段，不能判断命中率。':'',
            r.status==='已完成'&&!u?'上游没返回可读用量，请以请求日志为准。':'',
            !r.rates?'可在下方设置此接口和模型的单价。':u?.read!=null&&!c?'请补齐本轮用到的缓存读写单价。':''].filter(Boolean).join(' '));
    put('same',d?number(d.chars):'—');
    put('sim',r?.preview?number(r.preview.chars):'—');
    put('simtitle',r?.mode==='read'?'模拟后移':'原排列');
    put('change',!d?'需要同一聊天的两条请求':d.local?'首处变化 · '+d.kind:'两轮消息相同');
    $$('[data-id="location"]').hidden=!d?.local;
    put('previous',d?.previous?'上一个相同位置 · '+d.previous:'');
    for(const [i,key] of ['old','new'].entries()){
        const side=d?.local?.[i];
        const role=side?.role;
        const name={system:'系统',user:'用户',assistant:'助手',developer:'开发者',tool:'工具',function:'函数'}[role];
        put(key+'Role',name?name+' · '+role:role||'');
        put(key+'Source',side?.source||'');
    }
    put('reason',d?.reason||'');
    put('conf',d?.changes.length?'配置变化 · '+d.changes.join('、'):'');
    put('world',r?'常驻 '+r.fixed+' · 按需 '+r.live+(r.knotted?' · 检测到结绳注入配置':''):'尚未读取世界书');
    put('action',r?.link.text?'文本补全 · 仅诊断':r?(r.mode==='read'?'模拟 · ':'本次 · ')+details(p):'');
    put('interpret',d?(d.changes.length?'配置也有变化，可能先于消息影响缓存。 ':'')+
        (d.local?'这里标出两轮请求的首处差异。':'')+
        (u?.read===0?'本轮回报读取 0 Token，请一并核对上游路由和请求间隔。':'实际缓存位置无法从字符数确定。'):'');
    const priv=$$('[data-id="private"]');priv.hidden=!d?.local;
    if(!priv.open||!d?.local){put('snippet','')}else showSnippet();
    $$('[data-act="copy"]').disabled=!r;
    put("monitor",monitor(r,log.slice(1)));
    const list=$$('[data-id="history"]');list.replaceChildren();
    const billed=log.filter(t=>t.bill!=null);
    const savings=['USD','CNY'].map(unit=>{
        const rows=billed.filter(t=>t.rates.unit===unit);
        return rows.length?money(rows.reduce((s,t)=>s+t.bill.saved,0),unit):'';
    }).filter(Boolean);
    put('sum','最近 '+log.length+' 次 · 可估算 '+billed.length+' 次 · 估省 '+(savings.join(' / ')||'—'));
    for(const [i,row] of log.entries()){
        const line=document.createElement('div');line.className='lh-row';
        line.textContent=[row.time,row.link.label,names[row.mode],row.status,pct(row.usage),money(row.bill?.saved,row.rates?.unit)].join('  ·  ');
        const info=document.createElement("div");info.style.cssText="white-space:pre-line;overflow-wrap:anywhere";
        info.textContent=monitor(row,log.slice(i+1));line.append(info);
        list.append(line);
    }
}
function showSnippet(){
    const local=latest?.diff?.local;
    put('snippet',local?local.map((s,i)=>[(i?'本轮':'上轮')+(s.role?' · '+s.role:'')+' · '+s.source,
        s.snippet,s.direct&&s.after?'后接 · '+s.after:''].filter(Boolean).join('\n')).join('\n\n'):'');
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
    <p data-id="stats"></p><p data-id="reported"></p><p data-id="why"></p></div>
    <div class="lh-card"><b>开头相同的可见文字</b>
    <div class="lh-metrics"><div>本轮排列 · 字符<strong data-id="same"></strong></div><div><span data-id="simtitle"></span> · 字符<strong data-id="sim"></strong></div></div>
    <p data-id="conf"></p><b data-id="change"></b>
    <div data-id="location" hidden>
    <p data-id="previous"></p>
    <div class="lh-source"><b>上轮</b><span data-id="oldRole"></span><strong data-id="oldSource"></strong></div>
    <div class="lh-source"><b>本轮</b><span data-id="newRole"></span><strong data-id="newSource"></strong></div>
    <p data-id="reason"></p>
    <details data-id="private" hidden><summary>本机查看差异 · 含聊天原文</summary>
    <p>【】标出首个不同字符。角色或结构变化时从段首展示。↵ 换行，· 空格。</p><pre data-id="snippet"></pre></details>
    </div>
    <p data-id="interpret"></p><p data-id="world"></p><p data-id="action"></p>
    </div>
    <details><summary>用量回传与费率</summary>
    <p data-id="profile"></p>
    <div data-id="editor">
    <div data-id="streamRow">
    <label><input type="checkbox" data-setting="usage">为此接口和模型请求流式用量</label>
    <p>仅适用于自定义 OpenAI 兼容接口。保留已有附加参数。如报错请关闭，不会强制命中缓存。</p>
    </div>
    <div data-id="rateForm">
    <div class="lh-line"><select data-id="unit" aria-label="计价货币"><option value="USD">美元 / 百万 Token</option><option value="CNY">人民币 / 百万 Token</option></select></div>
    <div class="lh-rates">${[['input','普通输入'],['output','输出'],['read','缓存读取'],['write','缓存写入']].map(([k,v])=>'<label>'+v+'<input type="number" min="0" step="any" inputmode="decimal" placeholder="'+(['input','output'].includes(k)?'必填':'按需填写')+'" data-rate="'+k+'"></label>').join('')}</div>
    <div class="lh-line"><button type="button" data-act="saveRates">保存并重算</button><button type="button" data-act="resetRates">清除单价</button></div>
    <p>按最后一次请求绑定，切站或换模型后请先发一条消息。缓存读写单价为完整单价。缺少必要数据时不估价。</p>
    </div><p data-id="rateNote" role="status"></p></div></details>
    <details open><summary>生成监测</summary><div data-id="monitor" style="white-space:pre-line;overflow-wrap:anywhere"></div><p>首字从发送到首段正文，速度按首末正文包估算。非流式或缓冲会限制测速。耗时受篇幅影响，回报名称和速度均不能证明换模。</p></details>
    <details><summary>本次会话 · 最近 20 次</summary><p data-id="sum"></p><div data-id="history"></div></details>
    <div class="lh-line"><button type="button" data-act="copy">复制脱敏摘要</button><button type="button" data-act="clear">清空记录</button></div>
    <p data-id="notice" role="status"></p>
    <p>只在本页内存中对比。切换聊天或刷新即清空。系统段后移会改变提示顺序，请用副本试验。切回仅诊断即可恢复原排列。</p>
    </div></div>`;
    host.append(root);
    $$('[data-act="saveRates"]').onclick=()=>saveRates();
    $$('[data-act="resetRates"]').onclick=()=>saveRates(true);
    for(const el of root.querySelectorAll('[data-setting]')){
        const k=el.dataset.setting;
        if(el.type==='checkbox')el.checked=!!opts[k];else el.value=opts[k];
        el.addEventListener('change',()=>{
            if(k==='usage'){
                if(!latest?.link.custom||editorKey!==latest.link.key)return;
                opts.profiles[editorKey]={...profile(latest.link),usage:el.checked};
            }else opts[k]=el.type==='checkbox'?el.checked:el.value;
            persist();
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
    const main=type=>['normal','regenerate','swipe','continue','group_chat',''].includes(type??'');
    const enqueue=ticket=>{
        queue=queue.filter(e=>Date.now()-e.stamp<12000).slice(-3);
        queue.push(ticket);
        setTimeout(()=>{queue=queue.filter(t=>Date.now()-t.stamp<12000)},12010);
    };
    on('GENERATION_STARTED',(type,params,dry)=>{if(!dry){world=[];textGeneration=main(type)}});
    on('GENERATE_AFTER_DATA',(data,dry)=>{
        if(dry||!opts.enabled||!textGeneration||typeof data?.prompt!=='string'||!data.api_type)return;
        textGeneration=false;
        const key=chat();if(active!==key)clear();
        enqueue({text:true,stamp:Date.now(),model:data.model,prompt:data.prompt,api:data.api_type,
            meta:{world,ext:injections(context().extensionPrompts),chat:key,epoch}});
        world=[];
    });
    on('WORLD_INFO_ACTIVATED',entries=>{if(opts.enabled)world=loreSnapshot(entries)});
    on('CHAT_COMPLETION_PROMPT_READY',data=>{
        if(data?.dryRun||!opts.enabled||!data?.chat?.length)return;
        const draft={world,ext:injections(context().extensionPrompts),chat:chat(),epoch};
        world=[];
        for(const m of data.chat)if(m&&typeof m==='object')ready.set(m,draft);
    });
    on('CHAT_COMPLETION_SETTINGS_READY',(data,info)=>{
        if(!opts.enabled||!Array.isArray(data?.messages)||!data.messages.length)return;
        if(!main(data.type))return;
        const key=chat();if(active!==key)clear();
        const linked=ready.get(data.messages[0]);
        const match=linked&&linked.chat===key&&linked.epoch===epoch&&data.messages.every(m=>ready.get(m)===linked);
        const meta=match?linked:{world:[],ext:[],chat:key,epoch};
        enqueue({text:false,stamp:Date.now(),meta,match,model:data.model,type:data.type,
            providerId:info?.customProviderId??'',source:data.chat_completion_source,messages:data.messages});
    });
}
function prepare(body,ticket){
    const {world:entries,ext}=ticket.meta;
    const link=route(body,ticket.providerId);
    const site=link.host||link.source;
    link.label=title(site)+' · '+title(link.model||'未指定模型');
    const settings=profile(link),selectedMode=link.text?'read':mode(),optsMode=link.text?'read':selected();
    const payload=link.text?{model:body.model,messages:[{role:'user',content:body.prompt}]}:body;
    const sources=diagnosticSources(context(),payload.messages,link.text,entries,ext);
    const raw=snapshot(payload,entries,ext,sources,link.text);
    const extras=[];
    const conflict=/\b(messages|prompt)\b/i.test(String(body.custom_include_body||''));
    const allow=!link.text&&ticket.match&&!conflict;
    const p=allow?plan(body.messages,entries,ext,optsMode,optsMode==='late'&&opts.memory):
        {messages:payload.messages,sorted:0,moved:0,mem:0,found:0,changed:false,notes:[]};
    if(!link.text&&!ticket.match)extras.push('未关联到主提示事件，跳过重排。');
    if(conflict)extras.push('自定义参数可能覆盖消息，跳过重排。');
    if(entries.length&&!entries.some(e=>e.position===0||e.position===1))extras.push('深度或其他插入位原位保留。');
    if(body.custom_prompt_post_processing)extras.push('酒馆后处理可能改变实际顺序。');
    const alternate=p.changed?snapshot({...body,messages:p.messages},entries,ext,sources):raw;
    const real=selectedMode==='read'?raw:alternate;
    const other=selectedMode==='read'?alternate:raw;
    const same=latest?.link.key===link.key;
    if(latest&&!same)extras.push('接口或模型已切换，重新建立对比基线。');
    const diff=same?compare(previous,real):null,preview=same&&allow?compare(simulated,other,false):null;
    const changed=selectedMode!=='read'&&p.changed;
    if(changed)body.messages=p.messages;
    const before=body.custom_include_body;
    const note=link.custom&&link.canPrice?usageOption(body,settings.usage):'';
    if(note)extras.push(note);
    const {messages:discard,...summary}=p;
    const r={mode:selectedMode,link,status:'生成中',diff,preview:preview?{chars:preview.chars}:null,
        plan:summary,size:payload.messages.length,extra:extras.join(' '),rates:settings.rates,
        fixed:entries.filter(e=>e.constant).length,live:entries.filter(e=>!e.constant).length,
        knotted:ext.some(e=>e.key==='autoSummaryAdv_summary'),
        time:new Date().toLocaleTimeString('zh-CN',{hour12:false})};
    return {r,real,other,rewrite:changed||before!==body.custom_include_body};
}
function observe(){
    const next=window.fetch;
    window.fetch=function(input,init){
        let task=null;
        try{
            if(opts.enabled&&queue.length&&typeof init?.body==='string'&&init.method?.toUpperCase()==='POST'){
                const url=new URL(typeof input==='string'?input:input?.url||input,location.href);
                const isText=url.pathname.endsWith('/api/backends/text-completions/generate');
                if(url.origin===location.origin&&(isText||url.pathname.endsWith('/api/backends/chat-completions/generate'))){
                    const body=JSON.parse(init.body);
                    const j=queue.findLastIndex(t=>t.text===isText&&t.model===body.model&&t.meta.chat===chat()&&
                        t.meta.epoch===epoch&&Date.now()-t.stamp<12000&&(isText?
                            t.api===body.api_type&&t.prompt===body.prompt:
                            t.type===body.type&&t.source===body.chat_completion_source&&JSON.stringify(t.messages)===JSON.stringify(body.messages)));
                    if(j>=0){
                        const ticket=queue.splice(j,1)[0];
                        const entry=prepare(body,ticket);
                        const patched=entry.rewrite?{...init,body:JSON.stringify(body)}:init;
                        previous=entry.real;simulated=entry.other;latest=entry.r;
                        log.unshift(latest);if(log.length>20)log.pop();
                        if(log[1]){log[1].diff=null;log[1].preview=null}
                        latest.stats={stream:!!body.stream};
                        task={row:latest,id:epoch,init:patched};
                        $$('[data-id="private"]').open=false;put('notice','');render();
                    }
                }
            }
        }catch{if(root)put('notice','分析异常，未完成的处理会跳过。')}
        // Return the original promise and never retry or consume the original body.
        if(!task)return next.apply(this,arguments);
        task.row.stats.start=performance.now();
        const promise=next.call(this,input,task.init);
        {
            const {row,id}=task;
            const update=()=>{if(epoch===id)render()};
            Promise.resolve(promise).then(async response=>{
                if(!response.ok){row.status='HTTP '+response.status;update();return}
                row.status='读取中';
                try{
                    await watchUsage(response,u=>{row.usage=u;row.bill=cost(u,row.rates)},row.stats);
                    row.status=row.stats.error?"回包错误":"已完成";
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
    opts={...DEFAULT,profiles:{}};
    for(const k of ['mode','enabled','memory'])if(typeof stored[k]===typeof opts[k])opts[k]=stored[k];
    if(stored.profiles&&typeof stored.profiles==='object')opts.profiles={...stored.profiles};
    // Legacy v1.0 settings were only applicable to one pair. Do not enable
    // usage injection on unrelated providers when upgrading.
    else if([stored.input,stored.read,stored.output].every(n=>Number.isFinite(n)&&n>=0)){
        const legacy=route({chat_completion_source:'custom',custom_url:'https://zenmux.ai/api/v1',model:'google/gemini-4-argon'});
        opts.profiles[legacy.key]={usage:stored.usage===true,rates:{unit:'USD',input:stored.input,read:stored.read,output:stored.output}};
    }
    if(!Object.hasOwn(names,opts.mode))opts.mode='read';
    if(!createPanel())return false;
    attach(ctx);observe();return true;
}
let tries=0;
function start(){if(!boot()&&++tries<120)setTimeout(start,250)}
start();
