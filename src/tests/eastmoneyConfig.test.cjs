const test=require('node:test'), assert=require('node:assert/strict'), fs=require('node:fs'), Module=require('node:module'), path=require('node:path'), ts=require('typescript');
function loadTs(relative,mocks={}){const file=path.resolve(__dirname,'../..',relative);const js=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText;const m=new Module(file,module);m.filename=file;m.paths=Module._nodeModulePaths(path.dirname(file));m.require=function(r){return Object.hasOwn(mocks,r)?mocks[r]:Module.prototype.require.call(this,r)};m._compile(js,file);return m.exports}
const schema=loadTs('src/config/eastmoneySettings.ts');
const defaults={idleMs:15000,pageConcurrency:1,queueTimeoutMs:300000,stockBatchSize:8};
const updated={idleMs:0,pageConcurrency:2,queueTimeoutMs:6000,stockBatchSize:5};
test('settings validate bounds, integers and complete object',()=>{
 assert.deepEqual(schema.EASTMONEY_SETTINGS_DEFAULTS,defaults);assert.deepEqual(schema.validateEastmoneySettings(updated),updated);
 for(const invalid of [{...updated,idleMs:-1},{...updated,pageConcurrency:9},{...updated,queueTimeoutMs:999},{...updated,stockBatchSize:0},{...updated,stockBatchSize:1.2},{...updated,extra:0},{idleMs:0}]) assert.equal(schema.validateEastmoneySettings(invalid),null);
});
test('DB settings refresh, save, protect against stale reads and fall back when unavailable',async()=>{
 delete global.__stockWatchEastmoneySettings; let row=null,fail=false,reads=0,delayRead=false,resolveRead;const originalWarn=console.warn;console.warn=()=>{};
 const db={getPlatformConfigValue:async()=>{reads++;if(fail)throw Error('DB down');if(delayRead)return new Promise(r=>{resolveRead=r});return row},setPlatformConfigValue:async(_p,_k,v)=>{row=v}};
 const c=loadTs('src/services/eastmoneyConfig.ts',{'@/config/eastmoneySettings':schema,'@/services/platformConfigService':db});
 try {
  assert.deepEqual(await c.readEastmoneySettings(),{settings:defaults,configured:false});
  assert.deepEqual(await c.refreshEastmoneySettings(),defaults); assert.equal(c.getEastmoneyStockBatchSize(),8);
  await c.saveEastmoneySettings(updated); assert.deepEqual((await c.readEastmoneySettings()).settings,updated); assert.equal(c.getEastmoneyStockBatchSize(),5);
  const state=global.__stockWatchEastmoneySettings; state.checkedAt=0; fail=true; assert.deepEqual(await c.refreshEastmoneySettings(),updated);
  fail=false;state.checkedAt=0; delayRead=true;const pending=c.refreshEastmoneySettings();await c.saveEastmoneySettings(defaults);resolveRead(JSON.stringify(updated));assert.deepEqual(await pending,defaults);assert.deepEqual(c.getEastmoneyBrowserSettings(),defaults);
 }finally{console.warn=originalWarn;delete global.__stockWatchEastmoneySettings}
});
test('settings endpoint requires admin authentication, validates and persists a complete object',async()=>{
 const auth={ok:false,status:401,message:'Unauthorized.'};let data={settings:defaults,configured:false},writes=0;
 const endpoint=loadTs('src/pages/api/eastmoney-settings/index.api.ts',{'@/config/eastmoneySettings':schema,'@/services/adminAuthorization':{checkAdminAuthorization:()=>auth},'@/services/eastmoneyConfig':{readEastmoneySettings:async()=>data,saveEastmoneySettings:async v=>{writes++;data={settings:v,configured:true}}}}).default;
 async function call(method,body){const result={};const res={setHeader(){},status(c){result.status=c;return this},json(x){result.body=x;return this}};await endpoint({method,body,headers:{}},res);return result}
 assert.equal((await call('GET')).status,401);auth.ok=true;
 assert.equal((await call('PUT',{...updated,stockBatchSize:99})).status,400);assert.equal(writes,0);
 assert.equal((await call('PUT',updated)).status,200);assert.deepEqual((await call('GET')).body,{settings:updated,configured:true});assert.equal(writes,1);
});
