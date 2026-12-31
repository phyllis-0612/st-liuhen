const path=require('path'),fs=require('fs'),assert=require('assert/strict'),pw=require('playwright-core');
(async()=>{
const browser=await pw.chromium.launch({args:['--disable-gpu','--no-sandbox'],executablePath:process.env.CHROMIUM_PATH || undefined,headless:true});
try{
const p=await browser.newPage({viewport:{width:375,height:820}});
p.setDefaultTimeout(2500);let errors=[],sent=[],external=[];
p.on('pageerror',e=>errors.push(e.message));
const html=`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><style>body{margin:12px;font-family:sans-serif;background:#20282d;color:#ecebe2}.inline-drawer-header{display:flex;padding:12px;background:#36474b;border-radius:12px}#extensions_settings2{max-width:390px}span{align-self:center}</style><link rel="stylesheet" href="/style.css"><div id="extensions_settings2"></div><script>
const events={};const eventSource={on:(name,f)=>(events[name]??=[]).push(f),emit:async(name,...args)=>{for(const f of events[name]||[])await f(...args)}};
const ctx={chatId:'一个',eventSource,eventTypes:new Proxy({},{get:(_,k)=>k}),extensionSettings:{st_liuhen_v1:{input:4,read:0.2,output:20,usage:false}},extensionPrompts:{autoSummaryAdv_summary:{value:'结绳测试摘要'}},saveSettingsDebounced(){}};
window.SillyTavern={getContext:()=>ctx};
window.emit=eventSource.emit;window.ctx=ctx;
window.go=async (i=0,opts={})=>{
 const e=(uid,content,constant)=>({uid,content,comment:'私密标题'+uid,constant,position:0,order:uid,world:'私密书名'});
 const entries=[e(1,'<常驻>城市雨季</常驻>',true),e(2,i%2?'<街道>西湖</街道>':'<天气>下雨</天气>',false),e(3,'<日记>春天</日记>',true)];
 const sys=content=>({role:'system',content});
 const chat=[sys('不变的设定'.repeat(3500)),sys(entries.map(x=>x.content).join('\\n')),sys('结绳测试摘要'),{role:'user',content:'你好'},{role:'assistant',content:'私密回复'},{role:'user',content:'第'+i+'轮'}];
 if(opts.repro){
   const intro='甲'.repeat(15322);
   ctx.chat=[{mes:'一条私密的聊天记录'}];
   entries.splice(0,entries.length,...Array.from({length:20},(_,i)=>e(i,'<设定>'+i+'</设定>',true)));
   chat.splice(0,chat.length,sys(intro),...(opts.repro===1?[]:[sys(entries[16].content)]),{role:'user',content:ctx.chat[0].mes});
   delete opts.repro;
 }
 if(!opts.noevents){
 await emit('GENERATION_STARTED','normal',{},false);
 await emit('WORLD_INFO_ACTIVATED', entries);
 await emit('CHAT_COMPLETION_PROMPT_READY',{chat,dryRun:false});
 }
 const data={type:'normal',model:'google/gemini-4-argon',messages:chat.filter(Boolean),stream:true,custom_url:'https://zenmux.ai/api/v1',chat_completion_source:'custom',custom_include_body:'',...opts};
 const body=JSON.stringify(data);
 await emit('CHAT_COMPLETION_SETTINGS_READY',data);
 const r=await fetch('/api/backends/chat-completions/generate',{method:'POST',body:JSON.stringify(data)});
 if(JSON.stringify(data)!==body)throw Error('mutated input');
 return {body,text:await r.text()};
};
</script><script type="module" src="/index.js"></script></html>`;
await p.route('**/*',async route=>{
const r=route.request(),u=new URL(r.url());
if(u.origin!=='http://localhost:9123'){external.push(u.origin);return route.abort()}
if(u.pathname==='/')return route.fulfill({contentType:'text/html',body:html});
if(['/core.js','/index.js','/style.css'].includes(u.pathname))return route.fulfill({contentType:u.pathname.endsWith('css')?'text/css':'text/javascript',body:fs.readFileSync(path.resolve(__dirname,'..','.'+u.pathname))});
if(u.pathname.endsWith('/generate')){
 sent.push(r.postData());
 const d=JSON.parse(r.postData());
 if(d.fail)return route.fulfill({status:429,body:'rate limit'});
 const usage={prompt_tokens:51382,completion_tokens:14391};
 if(!d.missing)usage.prompt_tokens_details={cached_tokens:d.hit??0};
 const data=d.reply??{choices:[],usage};
 return route.fulfill({contentType:d.stream?'text/event-stream':'application/json',body:d.stream?'data: '+JSON.stringify(data)+'\n\ndata: [DONE]\n\n':JSON.stringify(data)});
}
return route.fulfill({status:404,body:''});
});
await p.goto('http://localhost:9123/');
const id=k=>p.locator('[data-id="'+k+'"]'),opt=k=>p.locator('[data-setting="'+k+'"]');
const turn=async(i,opts={})=>{let r=await p.evaluate(([i,o])=>go(i,o),[i,opts]);await p.waitForTimeout(75);return r}
await p.waitForSelector('#st-liuhen',{timeout:2500});
let r=await turn(0);
assert.equal(sent[0],r.body);assert.ok(r.text.includes('[DONE]'));
r=await turn(1);assert.equal(sent[1],r.body);assert.equal(await id('pct').textContent(),'0.0%');assert.equal(await id('paid').textContent(),'$0.4933');
assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth),375);
if(process.env.LIUHEN_SCREENSHOT)await p.screenshot({path:process.env.LIUHEN_SCREENSHOT,fullPage:true});
await id('private').locator('summary').click();
await p.waitForFunction(()=>document.querySelector('[data-id=snippet]').textContent.length>0);
assert.match(await id('snippet').textContent(),/私密书名/);
await p.evaluate(()=>Object.defineProperty(navigator,'clipboard',{value:{writeText:async t=>window.clip=t}}));
await p.locator('[data-act=copy]').click();assert.doesNotMatch(await p.evaluate(()=>clip),/私密|结绳测试|西湖|街道/);
await opt('mode').selectOption('late');
await turn(2,{hit:40000});let sentJson=JSON.parse(sent.at(-1));assert.match(sentJson.messages.at(-2).content,/天气/);assert.equal(sentJson.messages[2].content,'结绳测试摘要');assert.equal(await id('saved').textContent(),'$0.1520');
await opt('memory').check();await turn(3,{stream:false,missing:true});assert.equal(await id('pct').textContent(),'—');
assert.equal(JSON.parse(sent.at(-1)).messages.at(-2).content,'结绳测试摘要');
await p.getByText('用量回传与费率').click();await opt('usage').check();await turn(4);assert.match(JSON.parse(sent.at(-1)).custom_include_body,/include_usage: true/);
await turn(5,{custom_include_body:'foo: 4'});assert.equal(JSON.parse(sent.at(-1)).custom_include_body,'foo: 4');
await turn(6,{fail:true});assert.match(await id('model').textContent(),/429/);
await opt('usage').uncheck();
r=await turn(7,{type:'quiet'});assert.equal(sent.at(-1),r.body);
r=await turn(8,{noevents:true});assert.equal(sent.at(-1),r.body);
await opt('enabled').uncheck();r=await turn(9);assert.equal(sent.at(-1),r.body);
await opt('enabled').check();await turn(10);await p.evaluate(async()=>{ctx.chatId='另一个';await emit('CHAT_CHANGED')});assert.equal(await id('history').innerText(),'');
assert.equal(sent.length,11);
const other={model:'any-model:v3',custom_url:'https://example.org/chat/v2?key=privateKey'};
await opt('mode').selectOption('read');
r=await turn(11,other);
assert.equal(sent.at(-1),r.body);assert.equal(await id('paid').textContent(),'—');
const rate=k=>p.locator('[data-rate="'+k+'"]');
await rate('input').fill('1');await rate('read').fill('0.1');await rate('output').fill('5');
await id('unit').selectOption('CNY');
await p.locator('[data-act=saveRates]').click();
assert.equal(await id('paid').textContent(),'¥0.1233');
await opt('usage').check();await turn(12,{...other,hit:10000});
assert.match(JSON.parse(sent.at(-1)).custom_include_body,/include_usage/);
assert.equal(await id('saved').textContent(),'¥0.0090');
await turn(13,{...other,custom_url:'https://example.org/another'});
assert.equal(await id('paid').textContent(),'—');assert.equal(await id('same').textContent(),'—');
assert.equal(JSON.parse(sent.at(-1)).custom_include_body,'');
await turn(14,{...other,model:'different'});assert.equal(await rate('input').inputValue(),'');
await turn(15,{...other,custom_url:'https://example.org/chat/v2/'});
assert.equal(await rate('input').inputValue(),'1');
assert.equal(await opt('usage').isChecked(),true);
assert.doesNotMatch(await p.evaluate(()=>JSON.stringify(ctx.extensionSettings)),/privateKey|example.org|any-model/);
await turn(16,{chat_completion_source:'claude',custom_url:'',model:'future',reply:{usage:{input_tokens:100,cache_read_input_tokens:300,output_tokens:10}}});
assert.equal(await id('pct').textContent(),'75.0%');assert.equal(await opt('usage').isVisible(),false);
await turn(17,{chat_completion_source:'makersuite',custom_url:'',model:'gemini',reply:{modelVersion:'gemini-test',usageMetadata:{promptTokenCount:500,cachedContentTokenCount:200,thoughtsTokenCount:30,candidatesTokenCount:10}}});
assert.equal(await id('pct').textContent(),'40.0%');
assert.match(await id('monitor').textContent(),/gemini-test[\s\S]*思考 30 · 正文 10/);
await turn(18,{chat_completion_source:'another-source',model:'ds',reply:{usage:{prompt_tokens:600,prompt_cache_hit_tokens:300,completion_tokens:50}}});
assert.equal(await id('pct').textContent(),'50.0%');
await opt('mode').selectOption('late');
const txt=await p.evaluate(async()=>{
 const d={prompt:'原样发送',api_type:'generic',api_server:'http://localhost:1234',model:'example',stream:false};
 await emit('GENERATION_STARTED','normal',{},false);
 await emit('GENERATE_AFTER_DATA',d,false);
 await (await fetch('/api/backends/text-completions/generate',{method:'POST',body:JSON.stringify(d)})).json();return JSON.stringify(d);
});
await p.waitForFunction(()=>document.querySelector('[data-id=model]').textContent.includes('example'));
assert.equal(sent.at(-1),txt);assert.match(await id('action').textContent(),/文本补全/);
await turn(20,other);await p.locator('[data-act=resetRates]').click();assert.equal(await id('paid').textContent(),'—');
await opt("usage").uncheck();
await turn(21,{...other,repro:1});
r=await turn(22,{...other,repro:2});
assert.equal(sent.at(-1),r.body);
assert.equal(await id('same').textContent(),'15,322');
assert.match(await id('world').textContent(),/常驻 20 · 按需 0/);
assert.match(await id('change').textContent(),/第 2 条 · 消息角色变动/);
assert.equal(await id('oldRole').textContent(),'用户 · user');
assert.equal(await id('newRole').textContent(),'系统 · system');
assert.match(await id('oldSource').textContent(),/聊天记录 #0/);
assert.match(await id('newSource').textContent(),/私密书名 #16 · 私密标题16 · 常驻/);
assert.match(await id('reason').textContent(),/本轮第 3 条/);
assert.equal(await id('snippet').textContent(),'');
assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth),375);
if(process.env.LIUHEN_SCREENSHOT)await id('change').locator('..').screenshot({path:process.env.LIUHEN_SCREENSHOT+'.role.png'});
await id('private').locator('summary').click();
await p.waitForFunction(()=>document.querySelector('[data-id=snippet]').textContent.includes('【一】'));
assert.match(await id('snippet').textContent(),/【<】设定/);
await p.locator('[data-act=copy]').click();
assert.match(await p.evaluate(()=>clip),/消息角色变动/);
assert.doesNotMatch(await p.evaluate(()=>clip+JSON.stringify(ctx.extensionSettings)),/私密|设定>|聊天记录 #0/);
await p.locator('[data-act=clear]').click();
assert.equal(await id('location').isVisible(),false);
assert.doesNotMatch(await p.locator('#st-liuhen').textContent(),/私密/);
assert.equal(sent.length,23);assert.deepEqual(external,[]);assert.deepEqual(errors,[]);
console.log('PASS browser · 375px · 23 requests, no retries, 0 external · modes, usage, 429, privacy, reset');
}finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
