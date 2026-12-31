import test from 'node:test';
import assert from 'node:assert/strict';
import {cost,compare,diagnosticSources,plan,snapshot,loreSnapshot,injections,parseUsage,watchUsage,route,usageOption} from '../core.js';
const sys=content=>({role:'system',content}),user=content=>({role:'user',content});
const A='<常驻>天气</常驻>',B='<变化>下雨</变化>',C='<常驻>画室</常驻>',D='<变化>落雪</变化>';
const helper=(content,constant,order,uid,position=0)=>({content,constant,order,uid,world:'test',position});
const fixed=helper(A,true,1,1),live=helper(B,false,2,2),tail=helper(C,true,3,3);
const entries=loreSnapshot([live,fixed,tail]);
const base=[sys([A,B,C].join('\n')),user('一'),{role:'assistant',content:'二'},user('三')];
test('重排不修改原请求、世界书或其余消息',()=>{
 const before=structuredClone(base),lore=structuredClone(entries);
 const s=plan(base,entries,[],'sort'),l=plan(base,entries,[],'late');
 assert.equal(s.messages[0].content,[A,C,B].join('\n'));
 assert.deepEqual(l.messages,[sys(A+'\n'+C),...base.slice(1,3),sys(B),base.at(-1)]);
 assert.deepEqual(base,before);assert.deepEqual(entries,lore);
 assert.equal(l.messages[1],base[1]);
});
test('同序号按酒馆 unshift 的实际顺序组合',()=>{
 const e=loreSnapshot([tail,{...live,order:1},fixed]);
 assert.equal(plan(base,e,[],'late').moved,1);
});
test('合并系统段保留上下文，只在段内排序',()=>{
 const msg=[sys('前\n'+base[0].content+'\n后'),...base.slice(1)];
 const p=plan(msg,entries,[],'late');
 assert.equal(p.moved,0);assert.equal(p.messages[0].content,['前',A,C,B,'后'].join('\n'));
});
test('模糊匹配、包装、角色不符、深度注入、无关内容均跳过',()=>{
 for(const msg of [[base[0],...base],[sys('外框'+base[0].content),...base.slice(1)],[sys(base[0].content+'!'),...base.slice(1)],[user(base[0].content),...base.slice(1)],[user('x'),...base],[sys('x'),...base.slice(1)]]){
 assert.deepEqual(plan(msg,entries,[],'late').messages,msg)}
 assert.equal(plan(base,entries.map(e=>({...e,position:4})),[],'late').changed,false);
});
test('重复条目冲突或附带署名时保留',()=>{
 assert.equal(plan(base,[...entries,{...live,position:1}],[],'late').moved,0);
 assert.equal(plan([{...base[0],name:'x'},...base.slice(1)],entries,[],'late').changed,false);
});
test('多组全动态和常驻混合同时后移，按实际出现顺序',()=>{
 const e=[...entries,helper(D,false,3,5,1)];
 const p=plan([sys(D),...base],e,[],'late');
 assert.deepEqual(p.messages,[sys(A+'\n'+C),...base.slice(1,3),sys(D),sys(B),base.at(-1)]);
});
test('有工具调用或缺历史时不跨消息',()=>{
 assert.equal(plan([...base,{role:'tool',content:'x'}],entries,[],'late').moved,0);
 assert.equal(plan([base[0],user('x')],entries,[],'late').moved,0);
});
test('结绳仅在明确开启且独立系统段时后移',()=>{
 const e=injections({autoSummaryAdv_summary:{value:'这是摘要'}}),msg=[sys('这是摘要'),...base];
 assert.equal(plan(msg,entries,e,'late').mem,0);
 assert.equal(plan(msg,entries,e,'late',true).mem,1);
 assert.equal(plan([sys('前 这是摘要'),...base],entries,e,'late',true).mem,0);
 assert.equal(plan(msg,entries,e,'sort',true).mem,0);
});
const snap=(messages,e=entries,extra={})=>snapshot({messages,...extra},e,[]);
test('按 Unicode 字符定位 17,753，识别世界书来源及配置变化',()=>{
 const prefix='🐟'.repeat(17751)+'\n';
 const a=snap([sys(prefix+B)]),b=snap([sys(prefix+D)],[helper(D,false,1,7)],{tools:[{}]});
 const diff=compare(a,b);
 assert.equal(diff.chars,17752+Array.from('<变化>').length);
 assert.match(diff.local[0].source,/test #2/);assert.deepEqual(diff.changes,['工具列表']);
 assert.equal(compare(snap([sys(prefix+'甲')]),snap([sys(prefix+'乙')])).chars,17752);
});
test('同一轮模拟两种排列，公共开头延伸至历史之后',()=>{
 const e2=loreSnapshot([fixed,tail]);const b=[sys(A+'\n'+C),...base.slice(1),sys('上一轮回复'),user('四')];
 const raw=compare(snap(base),snap(b,e2));
 const alt=compare(snap(plan(base,entries,[],'late').messages),snap(plan(b,e2,[],'late').messages,e2));
 assert.ok(alt.chars>raw.chars);assert.equal(alt.count,3);
});
test('没有用量、缓存零及异常读数分开处理',()=>{
 assert.equal(parseUsage({}),null);
 assert.equal(parseUsage({usage:{prompt_tokens:50}}).read,null);
 assert.equal(parseUsage({usage:{prompt_tokens:50,cached_tokens:51}}).read,null);
 assert.equal(parseUsage({usage:{prompt_tokens:50,cached_tokens:0}}).read,0);
 assert.equal(parseUsage({usageMetadata:{promptTokenCount:500,cachedContentTokenCount:250}}).read,250);
 assert.equal(cost({input:500,read:null},{}),null);
});
test('按截图首轮及缓存价格估算，推理 Token 不重复相加',()=>{
 const rates={input:4,read:0.2,output:20};
 const u=parseUsage({usage:{prompt_tokens:51382,prompt_tokens_details:{cached_tokens:0},completion_tokens:14391,completion_tokens_details:{reasoning_tokens:1000}}});
 assert.equal(cost(u,rates).total,0.493348);
 assert.equal(cost({...u,read:40000},rates).saved,0.152);
});
test('跨分块 SSE、CRLF、空 choices 和 DONE，原响应可照常读取',async()=>{
 const raw='data: {"choices":[{"delta":{"content":"你好"}}]}\r\n\r\ndata: {"choices":[],"usage":{"prompt_tokens":600,"prompt_tokens_details":{"cached_tokens":350},"completion_tokens":456}}\n\ndata: [DONE]\n\n';
 const bytes=new TextEncoder().encode(raw);
 const res=new Response(new ReadableStream({start(c){for(let i=0;i<bytes.length;i+=7)c.enqueue(bytes.slice(i,i+7));c.close()}}));
 let usage;const [_,text]=await Promise.all([watchUsage(res,x=>usage=x),res.text()]);
 assert.equal(text,raw);assert.equal(usage.read,350);
});
test('普通 JSON、多行、缺字段和异常响应',async()=>{
 const res=Response.json({usage:{prompt_tokens:20,completion_tokens:30}});
 let u;await watchUsage(res,x=>u=x);assert.equal(u.read,null);assert.equal(u.output,30);
 await watchUsage(new Response('not json',{status:500}),()=>assert.fail());
 assert.equal((await res.json()).usage.prompt_tokens,20);
});

test('自定义地址和模型独立，忽略凭据与查询参数',()=>{
 const a={chat_completion_source:'custom',custom_url:'https://a.example/v1',model:'unlisted'};
 const k=route(a).key;
 assert.equal(k,route({...a,custom_url:'https://user:pwd@a.example/v1/?token=abc',proxy_password:'test'}).key);
 for(const o of [{custom_url:'https://b.example/v1'},{custom_url:'https://a.example/v2'},{model:'other'},{chat_completion_source:'openai'}])assert.notEqual(k,route({...a,...o}).key);
 assert.notEqual(k,route(a,'ext-provider').key);
 assert.equal(route({...a,model:''}).canPrice,false);
 assert.equal(route({...a,custom_url:'not a URL'}).canPrice,false);
 assert.doesNotMatch(k,/a\.example|unlisted/);
});
test('任意兼容站可选流式统计，既有字段优先',()=>{
 const b={chat_completion_source:'custom',stream:true,model:'independent',custom_url:'https://any.example/v1'};
 for(const extra of [{custom_include_body:'foo: 3'},{custom_exclude_body:'stream_options'},{stream_options:{}},{stream:false},{chat_completion_source:'claude'}]){
  const x={...b,...extra};usageOption(x,true);assert.deepEqual(x,{...b,...extra});
 }
 usageOption(b,false);assert.equal(b.custom_include_body,undefined);
 usageOption(b,true);assert.match(b.custom_include_body,/include_usage: true/);
});
test('DeepSeek 命中和未命中分别上报',()=>{
 const usage={prompt_cache_hit_tokens:300,prompt_cache_miss_tokens:500,completion_tokens:60};
 assert.deepEqual(parseUsage({usage}),{input:800,read:300,output:60});
 assert.equal(parseUsage({usage:{...usage,prompt_tokens:800}}).input,800);
});
test('OpenAI Responses 的 input_tokens 已含缓存',()=>{
 assert.deepEqual(parseUsage({response:{usage:{input_tokens:600,input_tokens_details:{cached_tokens:500},output_tokens:60}}}),{input:600,read:500,output:60});
});
test('Claude 读写拆分，兼容格式不重复计入',()=>{
 const usage={input_tokens:100,cache_read_input_tokens:750,cache_creation_input_tokens:150,output_tokens:2};
 assert.deepEqual(parseUsage({usage}),{input:1000,read:750,write:150,output:2});
 assert.equal(parseUsage({usage:{...usage,prompt_tokens:1000}}).input,1000);
 assert.equal(parseUsage({usage:{...usage,cache_creation_input_tokens:undefined,cache_creation:{ephemeral_1h_input_tokens:20,ephemeral_5m_input_tokens:130}}}).write,150);
});
test('Claude SSE 合并消息开始和末段用量，累计输出不相加',async()=>{
 const parts=[{message:{usage:{input_tokens:100,cache_read_input_tokens:300,cache_creation_input_tokens:100,output_tokens:1}}},{usage:{output_tokens:5}},{usage:{output_tokens:20}}];
 const raw=parts.map(o=>'event: message\ndata: '+JSON.stringify(o)+'\n\n').join('');
 const rows=[];await watchUsage(new Response(raw),u=>rows.push(u));
 assert.deepEqual(rows,[{input:500,read:300,write:100,output:20}]);
});
test('Gemini JSON 数组和 NDJSON 支持分段累计，思考 Token 计入一次',async()=>{
 const parts=[{usageMetadata:{promptTokenCount:400,cachedContentTokenCount:0}},{usageMetadata:{candidatesTokenCount:123,thoughtsTokenCount:20}}];
 for(const raw of [JSON.stringify(parts),parts.map(o=>JSON.stringify(o)).join('\n')]){
  let usage;await watchUsage(new Response(raw),u=>usage=u);assert.deepEqual(usage,{input:400,read:0,output:143});
 }
});
test('OpenRouter 回传费用与本地估算分列，缓存写入溢价纳入净节省',()=>{
 const u=parseUsage({usage:{prompt_tokens:1000,prompt_tokens_details:{cached_tokens:500,cache_write_tokens:200},completion_tokens:10,cost:0.03}});
 const r={input:2,output:10,read:0.2,write:3};
 assert.equal(u.reported,0.03);assert.equal(cost(u,r).total,0.0014);assert.equal(cost(u,r).saved,0.0007);
 assert.equal(cost(u,{...r,write:undefined}),null);
 assert.equal(cost(u,{...r,read:undefined}),null);
 assert.equal(cost({...u,read:0,write:0},{input:0,output:0}).total,0);
 assert.equal(cost({...u,read:0,write:200},r).saved,-0.0002);
});

test('角色先变，仍然给出消息序号、两轮条目与段首，保留相同字符数',()=>{
 const prefix=sys('🐟'.repeat(15322));
 const d=compare(snap([prefix,sys(A)]),snap([prefix,user(A)]));
 assert.equal(d.chars,15322);assert.equal(d.count,1);
 assert.match(d.kind,/第 2 条 · 消息角色变动/);
 assert.deepEqual(d.local.map(s=>s.role),['system','user']);
 assert.ok(d.local.every(s=>s.source.includes('test #1 · 常驻')&&s.snippet.startsWith('【<】')));
 assert.match(d.reason,/正文相同/);assert.match(d.previous,/第 1 条/);
 assert.doesNotMatch(d.kind,/test|天气/);
});
test('消息插入、裁剪、换序和重复的区分',()=>{
 const x=snap([sys(A),user('聊天'),sys(C)]);
 const y=snap([sys(A),sys(B),user('聊天'),sys(C)]);
 const ins=compare(x,y);
 assert.match(ins.local[1].source,/test #2 · 按需/);
 assert.match(ins.previous,/test #1/);
 assert.match(ins.reason,/第 3 条.*插入/);
 assert.match(compare(y,x).reason,/第 3 条.*移除/);
 assert.match(compare(x,snap([user('聊天'),sys(A),sys(C)])).reason,/顺序发生变化/);
 assert.doesNotMatch(compare(x,snap([sys(A),sys(B),user('聊天'),user('聊天')])).reason,/插入/);
});
test('合并系统消息内的前后条目、插入移除和分隔符',()=>{
 const x=snap([sys(A+'\n'+C)],loreSnapshot([fixed,tail]));
 const y=snap([sys(A+'\n'+B+'\n'+C)]);
 const d=compare(x,y);
 assert.match(d.previous,/test #1/);assert.match(d.local[0].source,/test #3/);
 assert.match(d.local[1].source,/test #2/);assert.match(d.local[1].after,/test #3/);
 assert.match(d.reason,/插入/);assert.match(compare(y,x).reason,/移除/);
 const br=compare(x,snap([sys(A+' '+C)]));
 assert.match(br.local[0].source,/后接.*test #3/);assert.match(br.local[0].snippet,/【↵】/);
 assert.match(br.local[1].snippet,/【·】/);
});
test('末尾增减和额外字段变动都能打开详情，未改变的消息不生成虚假差异',()=>{
 const x=snap([sys(A)]),y=snap([sys(A),sys(B)]);
 assert.equal(compare(x,x).local,null);
 assert.equal(compare(x,y).local[0].source,'请求已结束');
 assert.match(compare(y,x).local[0].source,/test #2/);
 assert.match(compare(x,snap([{...sys(A),name:'secret'}])).kind,/附加字段/);
 const mm=t=>snap([{role:'user',content:[{text:A},{type:'image_url',image_url:{url:t}}]}]);
 const d=compare(mm('secret-url'),mm('secret-url-2'));
 assert.match(d.kind,/结构变动/);assert.doesNotMatch(JSON.stringify(d),/secret-url/);
 assert.match(d.local[0].source,/test #1/);
});
test('扩展、预设、角色卡和最近聊天按本轮内容单独匹配',()=>{
 const ctx={chatCompletionSettings:{prompts:[{content:'固定预设',name:'文风'}]},characters:[{data:{description:'人物描述'}}],characterId:0,chat:[{mes:'不应记住'},{mes:'你好'}]};
 const build=content=>{
    const messages=[sys(content)];
    const sources=diagnosticSources(ctx,messages);
    assert.doesNotMatch(JSON.stringify(sources),/不应记住/);
    return snapshot({messages},[],injections({autoSummaryAdv_summary:{value:'动态摘要'}}),sources);
 };
 const d=compare(build('固定预设'),build('你好'));
 assert.equal(d.local[0].source,'预设 · 文风');assert.equal(d.local[1].source,'聊天记录 #1');
 const e=compare(build('动态摘要'),build('人物描述'));
 assert.equal(e.local[0].source,'结绳摘要');assert.match(e.local[1].source,/角色描述/);
});
test('未知和重复条目不强行归因，纯文本补全能定位内嵌世界书',()=>{
 const e=loreSnapshot([fixed,{...fixed,uid:8}]);
 const x=snapshot({messages:[user('开头'+A)]},e,[],[],true);
 const y=snapshot({messages:[user('开头其他内容')]},[],[],[],true);
 const d=compare(x,y);
 assert.match(d.kind,/整段提示/);assert.match(d.local[0].source,/多个匹配.*#1.*#8/);
 assert.match(d.local[1].source,/来源未确认/);
 assert.equal(compare(x,y,false).chars,d.chars);
});
test('识别新聊天预设和简单名字替换，保留原始世界书',()=>{
 const items=loreSnapshot([{...fixed,content:'{{char}}和{{user}}的设定'}]);
 const ctx={name1:'甲',name2:'乙',chatCompletionSettings:{new_chat_prompt:'开启新聊天'}};
 const sources=diagnosticSources(ctx,[],false,items,[]);
 const build=s=>snapshot({messages:[sys(s)]},items,[],sources);
 const d=compare(build('开启新聊天'),build('乙和甲的设定'));
 assert.equal(d.local[0].source,'预设 · 新聊天');assert.match(d.local[1].source,/世界书 · test #1/);
 assert.match(items[0].content,/{{char}}/);
});
test('同一条目内的首处变化按字符计数，跳过外层包装',()=>{
 const build=value=>{
    const content='🐟天气'+value;
    return snap([sys('外层包装\n'+content)],loreSnapshot([{...fixed,content}]));
 };
 const d=compare(build('晴'),build('雨'));
 assert.equal(d.chars,8);assert.match(d.reason,/第 4 个字符/);
});

import {observePart,finishStats,monitor} from '../core.js';
test('Gemini 思考不触发首字，正文独立测速',()=>{
 const s={start:100};
 const chunk=thought=>({modelVersion:'neon',candidates:[{content:{parts:[{text:'secret',thought}]}}]});
 observePart(s,chunk(true),true,110);
 assert.equal(s.first,undefined);
 observePart(s,chunk(false),true,20100);
 observePart(s,chunk(false),true,40100);
 finishStats(s,{candidatesTokenCount:400,thoughtsTokenCount:200},40200);
 assert.equal(s.first,20000);assert.equal(s.rate,20);assert.equal(s.reason,200);
 assert.equal(s.model,'neon');assert.doesNotMatch(JSON.stringify(s),/secret/);
});
test('兼容流式事件不消费原回包，分离推理和输出',async()=>{
 const raw=[{choices:[{delta:{reasoning_content:'thinking'}}]},{model:'alt',choices:[{delta:{content:'正文'}}]},
 {usage:{completion_tokens:300,completion_tokens_details:{reasoning_tokens:100}}}].map(o=>'data: '+JSON.stringify(o)+'\n\n').join('')+'data: [DONE]\n';
 const res=new Response(raw),s={start:performance.now()};
 await watchUsage(res,()=>{},s);
 assert.equal(await res.text(),raw);assert.equal(s.model,'alt');assert.equal(s.body,200);assert.equal(s.reason,100);
 assert.ok(s.first>=0);assert.equal(s.rate,undefined);
});
test('非流式不推测首字或缺失的思考量',async()=>{
 const s={start:performance.now()};
 await watchUsage(new Response(JSON.stringify({choices:[{message:{content:'hi'}}],usage:{completion_tokens:99}})),()=>{},s);
 assert.equal(s.first,undefined);assert.equal(s.reason,undefined);assert.equal(s.combined,99);
});
test('120 秒到 40 秒，对比排除其他线路、中止和非流式',()=>{
 const row=(total,key='a',stream=true,status='已完成')=>({link:{key},stats:{text:true,total,stream},status});
 const old=[row(1,'b'),row(1,'a',false),row(1,'a',true,'统计中断'),row(110000),row(120000)];
 assert.doesNotMatch(monitor(row(40000),old),/明显偏快/);
 assert.match(monitor(row(40000),[...old,row(130000)]),/120.0 秒.*33%.*明显偏快/);
});
