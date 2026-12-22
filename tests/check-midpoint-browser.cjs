const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {chromium}=require('playwright');
const {RedisModel}=require('./redis-model.cjs');
const root=path.join(__dirname,'..');
const base='https://iiou.test.invalid';
process.env.UPSTASH_REDIS_REST_URL='https://redis.test.invalid';
process.env.UPSTASH_REDIS_REST_TOKEN='dummy-test-token';
const accounts=Object.fromEntries(['Alice','Bob','Carol','Diana','Eve'].map(username=>[username,{username,uid:username.toLowerCase()}]));
(async()=>{
 const db=new RedisModel(),restore=db.install(),redisFetch=global.fetch;
 global.fetch=async(url,opt)=>String(url)==='https://api.minepi.com/v2/me'?{ok:true,json:async()=>accounts[opt.headers.Authorization.slice(7)]}:redisFetch(url,opt);
 let browser;
 try{
  browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',headless:true,args:['--no-sandbox']});
  const store=await import('../lib/store.js');for(const u of Object.values(accounts))await store.rememberUser(u);
  async function make(who,entry='/'){
   const page=await browser.newPage({viewport:{width:393,height:873},isMobile:true,hasTouch:true});
   const errors=[];page.on('pageerror',e=>errors.push(String(e)));const dialogs=[];page.on('dialog',async d=>{dialogs.push(d.message());await d.accept()});
   await page.route('**/*',async route=>{
    const u=new URL(route.request().url()),p=u.pathname;
    if(u.hostname==='sdk.minepi.com')return route.fulfill({contentType:'application/javascript',body:'window.Pi={init(){},authenticate:async()=>({accessToken:'+JSON.stringify(who)+'})}'});
    if(u.origin!==base)return route.abort();
    if(p==='/api/a2u')return route.fulfill({json:{eligible:false}});
    if(p.startsWith('/api/')){
     const {default:h}=await import('../api/'+p.slice(5)+'.js');const r={statusCode:200,setHeader(){},status(n){this.statusCode=n;return this},json(d){this.data=d;return this}};
     await h({method:route.request().method(),headers:route.request().headers(),body:route.request().postDataJSON()||{},query:Object.fromEntries(u.searchParams)},r);
     return route.fulfill({status:r.statusCode,json:r.data});
    }
    const filename=path.join(root,p==='/'?'index.html':p.slice(1));return fs.existsSync(filename)?route.fulfill({path:filename,contentType:p.endsWith('.js')?'application/javascript':'text/html'}):route.abort();
   });
   await page.goto(base+entry);await page.locator(entry==='/'?'#loginBtn':'#login').click();return {page,errors,dialogs};
  }
  const a=await make('Alice');await a.page.locator('#splitBtn').click();
  await a.page.locator('#splitTitle').fill('Sample bill');await a.page.locator('#equalTotal').fill('10');await a.page.locator('#splitRows').fill('Bob\nCarol\nDiana');await a.page.locator('#splitDueDate').fill('2027-01-31');await a.page.locator('#splitFrequency').selectOption('monthly');
  await a.page.locator('#splitForm button[type=submit]').click();await a.page.locator('#message').getByText(/3\.3333334/).waitFor();
  const accountsList=await store.listIousFor('alice');const id=accountsList.find(i=>i.counterpartyUsername==='Bob').id;
  const b=await make('Bob','/details.html?id='+id);await b.page.getByRole('heading',{name:'Disagree with this share?'}).waitFor();
  assert.ok(!(await b.page.locator('#detail').innerText()).includes('Carol'));
  await b.page.locator('#disputeText').fill('Please check');await b.page.getByRole('button',{name:'Dispute share'}).click();await b.page.getByRole('heading',{name:'Share disputed'}).waitFor();
  await b.page.getByRole('button',{name:'Accept IOU'}).click();await b.page.getByRole('button',{name:'Agree to private reminders'}).waitFor();
  await b.page.getByRole('button',{name:'Agree to private reminders'}).click();await b.page.getByRole('button',{name:'Withdraw reminder consent'}).waitFor();
  const owner=await make('Alice','/details.html?id='+id);await owner.page.getByRole('button',{name:'Agree to private reminders'}).click();await owner.page.getByText('Both participants have agreed.',{exact:false}).first().waitFor();
  await b.page.locator('#partialAmount').fill('1');await b.page.getByRole('button',{name:'Claim partial payment'}).click();assert.ok(b.dialogs.some(x=>x.includes('does not transfer funds')));
  await owner.page.reload();await owner.page.locator('#login').click();await owner.page.getByRole('heading',{name:'Review partial payment'}).waitFor();await owner.page.getByRole('button',{name:'Confirm received'}).click();await owner.page.getByText('2.3333334 π',{exact:true}).waitFor();assert.ok(owner.dialogs.some(x=>x.includes('does not transfer funds')));
  for(const x of [a,b,owner])assert.deepEqual(x.errors,[]);
  console.log('Mobile Chromium, mock Pi and isolated Redis Lua: group creation + exact rounding, private recipient dispute/acceptance, both consents, partial repayment confirmations with explicit no-transfer prompts.');
 }finally{if(browser)await browser.close();restore()}
})().catch(e=>{console.error(e);process.exitCode=1});
