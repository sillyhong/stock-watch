const test=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),Module=require('module'),path=require('path'),ts=require('typescript');
function load(relative,mocks={}){const f=path.resolve(__dirname,'../..',relative);const js=ts.transpileModule(fs.readFileSync(f,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020,esModuleInterop:true}}).outputText;const m=new Module(f,module);m.filename=f;m.paths=Module._nodeModulePaths(path.dirname(f));m.require=function(r){return Object.hasOwn(mocks,r)?mocks[r]:Module.prototype.require.call(this,r)};m._compile(js,f);return m.exports}
function response(){return{statusCode:200,setHeader(){},status(s){this.statusCode=s;return this},json(x){this.body=x;return this}}}
const industry={NEW_BOARD_CODE:'BK0459',BOARD_NAME:'元件',BOARD_TYPE:'行业',BOARD_LEVEL:'2'};
const regional={NEW_BOARD_CODE:'BK0153',BOARD_NAME:'广东板块',BOARD_TYPE:'板块',BOARD_LEVEL:null};
const concept={BOARD_CODE:'BK1128',BOARD_NAME:'CPO概念',TRADE_DATE:'2026-12-02 00:00:00'};
const stock={NEW_BOARD_CODE:'BK0459',BOARD_NAME:'元件',SECUCODE:'300476.SZ',SECURITY_CODE:'300476',SECURITY_NAME_ABBR:'胜宏科技'};
test('data center fallback preserves categories, levels, and validated stock identity',async()=>{
 const previous=global.fetch;
 try{global.fetch=async url=>{let q=new URL(url).searchParams;let records=q.get('reportName')==='RPT_CONCEPT_FUNDFLOW'?[concept]:q.get('filter').includes('NEW_BOARD_CODE')?[stock]:q.get('filter').includes('行业')?[industry]:[regional];return {ok:true,json:async()=>({success:true,result:{count:records.length,data:records}})}};
 const api=load('src/services/eastmoneyBoardFallback.ts');const boards=await api.loadFallbackBoards();assert.equal(boards.boards.length,3);assert.equal(boards.conceptDate,'2026-12-02');assert.deepEqual(boards.boards.find(x=>x.code==='BK0459').industryLevels,[2]);assert.deepEqual(boards.boards.find(x=>x.code==='BK0153').categories,['地域']);
 const data=await api.loadFallbackBoardStocks('BK0459');assert.equal(data.boardName,'元件');assert.deepEqual(data.stocks,[{code:'300476',market:0,name:'胜宏科技',price:null,changePercent:null}]);await assert.rejects(api.loadFallbackBoardStocks('BK0000"'),/无效板块代码/);
 }finally{global.fetch=previous}
});
test('fallback rejects invalid identities and incomplete paging',async()=>{
 const previous=global.fetch;try{const api=load('src/services/eastmoneyBoardFallback.ts');global.fetch=async()=>({ok:true,json:async()=>({success:true,result:{count:1,data:[{...stock,SECUCODE:'300476.SH',SECURITY_CODE:'wrong'}]}})});await assert.rejects(api.loadFallbackBoardStocks('BK0459'),/不完整/);
 global.fetch=async()=>({ok:true,json:async()=>({success:true,result:{count:2,data:[stock,stock,stock]}})});await assert.rejects(api.loadFallbackBoardStocks('BK0459'),/分页数量异常/)}finally{global.fetch=previous}
});
test('preview can return labeled F10 data; save failure never writes a file',async()=>{
 const previous=global.fetch;let called=0;try{global.fetch=async()=>({ok:false,status:502});const api=load('src/pages/api/eastmoney/board-stocks.api.ts',{'@/services/futuMappingService':{startFutuMappingJob:()=>{throw Error('must not run')}},'@/services/futuStockPoolLocator':{invalidateFutuStockPoolIndex:()=>{}},'@/services/tencentBoardQuotes':{addTencentBoardQuotes:async stocks=>({stocks,quoteCount:0})},'@/services/eastmoneyBoardFallback':{loadFallbackBoardStocks:async()=>{called++;return {stocks:[{code:'300476',market:0,name:'胜宏科技',price:null,changePercent:null}],boardName:'元件'}}},'@/config/eastmoneyMarketBoards':{findMarketBoard:()=>undefined}}).default;
 let a=response();await api({method:'GET',query:{bkCode:'BK0459',preview:'true'}},a);assert.equal(a.statusCode,200);assert.equal(a.body.degraded,true);assert.equal(a.body.source,'eastmoney-f10');assert.equal(a.body.filePath,null);assert.equal(a.body.stocks[0].price,null);
 let b=response();await api({method:'GET',query:{bkCode:'BK0459'}},b);assert.equal(b.statusCode,502);assert.equal(called,1);
 }finally{global.fetch=previous}
});
test('board list uses fallback on upstream 502 and can serve stale cached data',async()=>{
 const previous=global.fetch,now=Date.now;let called=0;try{global.fetch=async()=>({ok:false,status:502});const api=load('src/pages/api/eastmoney/boards.api.ts',{'@/services/eastmoneyBoardCache':{readBoardCache:async()=>undefined,writeBoardCache:async()=>{}},'@/services/eastmoneyBoardFallback':{loadFallbackBoards:async()=>{called++;if(called>1)throw Error('offline');return {boards:[{code:'BK0459',name:'元件',categories:['行业'],industryLevels:[2]}],conceptDate:'2026-12-02'}}},'@/config/eastmoneyMarketBoards':{marketBoards:{HK:[],US:[]}}}).default;
 const a=response();await api({method:'GET',query:{}},a);assert.equal(a.statusCode,200);assert.equal(a.body.source,'datacenter');assert.equal(a.body.count,1);
 const b=response();await api({method:'GET',query:{}},b);assert.equal(called,1);Date.now=()=>now()+16*60*1000;
 const c=response();await api({method:'GET',query:{}},c);assert.equal(c.statusCode,200);assert.equal(c.body.stale,true);assert.equal(c.body.boards[0].code,'BK0459');
 }finally{global.fetch=previous;Date.now=now}
});

test('disk cache survives restart and ignores corrupted data',async()=>{
 const os=require('os'),previous=process.cwd(),dir=fs.mkdtempSync(path.join(os.tmpdir(),'stock-board-cache-'));
 try{process.chdir(dir);const c=load('src/services/eastmoneyBoardCache.ts');const data={boards:[{code:'BK0459',name:'元件',categories:['行业'],industryLevels:[2]}],fetchedAt:Date.now(),source:'datacenter',conceptDate:'2026-12-02'};
 await c.writeBoardCache(data);assert.deepEqual(await c.readBoardCache(),data);const file=path.join(dir,'var/eastmoney-boards-cache.json');fs.writeFileSync(file,'{"boards":"not-valid"}');assert.equal(await c.readBoardCache(),undefined);
 }finally{process.chdir(previous);fs.rmSync(dir,{recursive:true,force:true})}
});

test('stale restored cache returns immediately while the directory refreshes',async()=>{
 let resolveRefresh,started=false;const old=Date.now()-30*60*1000;const restored={boards:[{code:'BK0459',name:'元件',categories:['行业'],industryLevels:[2]}],fetchedAt:old,source:'datacenter',conceptDate:'2026-12-02'};
 const prev=global.fetch;try{global.fetch=async()=>({ok:false,status:502});const api=load('src/pages/api/eastmoney/boards.api.ts',{'@/services/eastmoneyBoardCache':{readBoardCache:async()=>restored,writeBoardCache:async()=>{}},'@/services/eastmoneyBoardFallback':{loadFallbackBoards:async()=>{started=true;return new Promise(resolve=>{resolveRefresh=resolve})}},'@/config/eastmoneyMarketBoards':{marketBoards:{HK:[],US:[]}}}).default;
 const a=response();await api({method:'GET',query:{}},a);assert.equal(a.statusCode,200);assert.equal(a.body.stale,true);await new Promise(r=>setImmediate(r));assert.equal(started,true);resolveRefresh({boards:restored.boards,conceptDate:'2026-12-02'});await new Promise(r=>setImmediate(r));const b=response();await api({method:'GET',query:{}},b);assert.equal(b.body.stale,false);
 }finally{global.fetch=prev}
});

test('Tencent quote fallback validates stock identity and tolerates missing batches',async()=>{
 const previous=global.fetch;const data=[{code:'300476',market:0,name:'胜宏科技',price:null,changePercent:null},{code:'600519',market:1,name:'贵州茅台',price:null,changePercent:null},{code:'430047',market:0,name:'北交所股票',price:null,changePercent:null}];
 function row(symbol,code,price,change){const f=Array(33).fill('');f[2]=code;f[3]=price;f[30]='20261202161445';f[32]=change;return `v_${symbol}="${f.join('~')}";`}
 try{global.fetch=async url=>{const requested=new URL(url).pathname.slice(3);assert.match(requested,/sz300476/);assert.match(requested,/sh600519/);assert.match(requested,/bj430047/);const body=row('sz300476','300476','142.14','3.15')+row('sh600519','WRONG','99','1')+row('bj430047','430047','0','0');return{ok:true,arrayBuffer:async()=>new TextEncoder().encode(body).buffer}};
 const quotes=load('src/services/tencentBoardQuotes.ts');const result=await quotes.addTencentBoardQuotes(data);assert.equal(result.quoteCount,1);assert.equal(result.stocks[0].price,142.14);assert.equal(result.stocks[0].changePercent,3.15);assert.equal(result.stocks[0].quoteTime,'20261202161445');assert.equal(result.stocks[1].price,null);assert.equal(result.stocks[2].price,null);
 global.fetch=async()=>{throw Error('offline')};const unavailable=await quotes.addTencentBoardQuotes(data);assert.equal(unavailable.quoteCount,0);assert.equal(unavailable.stocks[0].price,null);
 }finally{global.fetch=previous}
});
