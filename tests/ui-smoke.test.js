'use strict';
// Real Chromium smoke test using its DevTools protocol; no npm dependencies.
const fs=require('fs'),os=require('os'),path=require('path'),net=require('net');
const {spawn}=require('child_process');
const assert=require('assert/strict');
const root=path.resolve(__dirname,'..');
const blacklistOnly=process.argv.includes('--blacklist-only');
const browserPath=process.env.UI_BROWSER || ['C:/Program Files/Google/Chrome/Application/chrome.exe','C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(p=>fs.existsSync(p));
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function freePort(){return new Promise(resolve=>{const s=net.createServer();s.listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>resolve(p));});});}
(async()=>{
  assert(browserPath,'Set UI_BROWSER to a Chromium executable');
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),'code-web-ui-'));
  const data=path.join(temp,'data');fs.mkdirSync(data);
  fs.writeFileSync(path.join(data,'customs.json'),JSON.stringify([{id:'MP',name:'MP',teamRegion:'SCRIM MP',color:'#30F708',locked:false},{id:'HV',name:'HV',teamRegion:'SCRIM HV',color:'#FFFFFF',locked:false},{id:'YN',name:'YN',teamRegion:'SCRIM YN',color:'#FFFFFF',locked:false}]));
  const port=await freePort(),debug=await freePort(),base='http://127.0.0.1:'+port;
  const server=spawn(process.execPath,['server.js'],{cwd:root,env:{...process.env,PORT:String(port),DATA_DIR:data,DATA_BACKEND:'json',ADMIN_KEY:'ui-test-secret'},stdio:'ignore',windowsHide:true});
  let browser,ws;
  try {
    async function until(fn,label){for(let i=0;i<150;i++){try{const value=await fn();if(value)return value;}catch{}await delay(100);}throw Error('Timed out: '+label);}
    await until(async()=> (await fetch(base+'/api/customs')).ok,'server');
    await fetch(base+'/api/submissions',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({customId:'MP',teamName:'UI TEST',players:[{playerId:'123456789',playerName:'SMOKE.PLAYER'}]})});
    browser=spawn(browserPath,['--headless=new','--no-first-run','--no-default-browser-check','--disable-background-networking','--remote-debugging-port='+debug,'--user-data-dir='+path.join(temp,'browser'),'about:blank'],{stdio:'ignore',windowsHide:true});
    const pages=await until(async()=> (await fetch('http://127.0.0.1:'+debug+'/json')).json(),'browser');
    ws=new WebSocket(pages.find(p=>p.type==='page').webSocketDebuggerUrl);
    await new Promise((resolve,reject)=>{ws.onopen=resolve;ws.onerror=reject;});
    let sequence=0;const pending=new Map(),errors=[];
    ws.onmessage=e=>{const m=JSON.parse(e.data);if(m.id){const p=pending.get(m.id);if(p){pending.delete(m.id);m.error?p.reject(Error(m.error.message)):p.resolve(m.result);}}else if(m.method==='Runtime.exceptionThrown')errors.push(m.params.exceptionDetails.text+': '+(m.params.exceptionDetails.exception?.description||''));};
    function send(method,params={}){return new Promise((resolve,reject)=>{const id=++sequence;pending.set(id,{resolve,reject});ws.send(JSON.stringify({id,method,params}));});}
    async function evaluate(expression){const result=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(result.exceptionDetails)throw Error(result.exceptionDetails.exception?.description||'Evaluation failed');return result.result.value;}
    await send('Runtime.enable');await send('Page.enable');
    async function size(width,height){await send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:width<600});}
    async function go(route,ready){await send('Page.navigate',{url:base+route});await until(()=>evaluate('location.pathname === '+JSON.stringify(route)+' && !!('+ready+')'),'page '+route);await delay(250);}
    async function screenshot(name){await delay(800);const shot=await send('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});fs.writeFileSync(path.join(temp,name+'.png'),Buffer.from(shot.data,'base64'));}
    async function fits(){assert(await evaluate('document.documentElement.scrollWidth <= innerWidth + 1'),'Horizontal overflow at '+await evaluate('location.pathname'));}
    await size(1440,1000);await go('/','document.querySelectorAll(".custom-card").length===3');await fits();await screenshot('home-desktop');
    assert(await evaluate('document.querySelector(".hero h1") === null'),'Removed hero headline is still visible');
    assert.equal(await evaluate('getComputedStyle(document.documentElement).getPropertyValue("--accent").trim()'),'#0071e3');
    assert(await evaluate('!document.querySelector(".hero-guide") && !!document.querySelector("#heroSculpture")'));
    await evaluate('document.querySelector("#customDirectory").scrollIntoView({behavior:"instant"})');await screenshot('directory-desktop');
    await evaluate('scrollTo({top:0,behavior:"instant"})');
    await evaluate('document.querySelector("#customSearch").value="mp";document.querySelector("#customSearch").dispatchEvent(new Event("input"));');assert.equal(await evaluate('document.querySelectorAll(".custom-card").length'),1);
    await evaluate('document.querySelector("[data-status-filter=locked]").click()');assert(await evaluate('document.querySelector(".empty-state").textContent.includes("Không tìm")'));
    await size(390,844);await go('/','document.querySelectorAll(".custom-card").length===3');await fits();await screenshot('home-mobile');
    await go('/custom/MP','document.querySelectorAll(".member-row").length===1');await fits();await screenshot('custom-mobile');
    await evaluate('document.querySelector("#addMember").click()');assert.equal(await evaluate('document.querySelectorAll(".member-row").length'),2);
    await size(1440,1000);await go('/admin','!!document.querySelector("#loginForm")');
    await evaluate('document.querySelector("#adminPassword").value="ui-test-secret";document.querySelector("#loginForm").requestSubmit()');await until(()=>evaluate('!document.querySelector("#dashboard").hidden && document.querySelectorAll(".team-editor").length===1'),'admin login');
    await fits();await screenshot('admin-desktop');
    // Reproduce a long custom directory and send a real browser wheel event.
    await evaluate('(()=>{const list=document.querySelector(".custom-admin-list");for(let i=0;i<10;i++){const card=list.lastElementChild.cloneNode(true);card.dataset.scrollFixture="true";list.append(card);}document.querySelector(".custom-sidebar").scrollIntoView({block:"start",behavior:"instant"});})()');
    const sidebarPoint=await evaluate('(()=>{const r=document.querySelector(".custom-sidebar").getBoundingClientRect();return {x:r.left+r.width/2,y:Math.min(r.bottom,innerHeight)-40};})()');
    await send('Input.dispatchMouseEvent',{type:'mouseWheel',...sidebarPoint,deltaX:0,deltaY:10000});
    await until(()=>evaluate('document.querySelector(".custom-sidebar").scrollTop>0'),'sidebar wheel scrolling');
    assert(await evaluate('(()=>{const side=document.querySelector(".custom-sidebar"),last=side.querySelector(".custom-admin-list").lastElementChild;return last.getBoundingClientRect().bottom<=side.getBoundingClientRect().bottom+1;})()'),'Wheel must reach the last custom in a long sidebar');
    await evaluate('document.querySelectorAll("[data-scroll-fixture]").forEach(el=>el.remove());document.querySelector(".custom-sidebar").scrollTop=0;scrollTo({top:0,behavior:"instant"})');
    await evaluate('document.querySelector("#adminTeamSearch").value="missing";document.querySelector("#adminTeamSearch").dispatchEvent(new Event("input"))');assert.equal(await evaluate('document.querySelectorAll(".team-editor:not([hidden])").length'),0);
    await evaluate('document.querySelector("#adminTeamSearch").value="123456789";document.querySelector("#adminTeamSearch").dispatchEvent(new Event("input"))');assert.equal(await evaluate('document.querySelectorAll(".team-editor:not([hidden])").length'),1);
    assert.equal(await evaluate('document.querySelector("[data-custom-id=MP] [data-field=color]").value'),'#ffffff');
    await size(390,844);await fits();await screenshot('admin-mobile');
    assert(await evaluate('Array.from(document.querySelectorAll("#adminCodeMenu a")).some(a=>a.getAttribute("href")==="/admin/blacklist")'),'Admin navigation needs the Blacklist link');
    await size(1440,1000);await go('/admin/blacklist','!document.querySelector("#blacklistDashboard").hidden');
    await evaluate('document.querySelector("#blacklistUid").value="123456789";document.querySelector("#blacklistReason").value="Kiểm tra giao diện";document.querySelector("#blacklistEntryForm").requestSubmit()');
    await until(()=>evaluate('document.querySelector("#blacklistEntries .status")?.textContent==="Nghi vấn"'),'Blacklist entry');
    await evaluate('document.querySelector("[data-blacklist-action=lock]").click();document.querySelector("#blacklistLockForm").requestSubmit()');
    await until(()=>evaluate('document.querySelector("#blacklistEntries .status.locked") && document.querySelector("#blacklistHistory").textContent.includes("Khóa")'),'Blacklist verification');
    await fits();await screenshot('blacklist-desktop');
    await size(390,844);await fits();
    await evaluate('document.querySelector("#blacklistSearch").value="123456789";document.querySelector("#blacklistSearch").dispatchEvent(new Event("input"));document.querySelector("#blacklistSearch").scrollIntoView({block:"start",behavior:"instant"})');
    await screenshot('blacklist-mobile');
    await evaluate('(()=>{const dt=new DataTransfer();const text=["777777777","777777777"].join(String.fromCharCode(10));dt.items.add(new File([text],"uids.txt",{type:"text/plain"}));document.querySelector("#blacklistFile").files=dt.files;document.querySelector("#blacklistImportReason").value="Thử nhập TXT";document.querySelector("#blacklistImportForm").requestSubmit();})()');
    await until(()=>evaluate('document.querySelector("#blacklistTotal").textContent==="2" && document.querySelector("#blacklistNotice").textContent.includes("1 UID trùng")'),'Blacklist file import');
    await go('/custom/MP','document.querySelectorAll(".member-row").length===1');
    await evaluate('document.querySelector("#editPlayerId").value="123456789";document.querySelector("#loadEdit").click();');
    await until(()=>evaluate('!document.querySelector("#renameLockNotice").hidden && document.querySelector("#submitButton").disabled && document.querySelector("#updateButton").disabled && document.querySelector(".player-name").readOnly'),'locked account UI');
    assert(await evaluate('document.querySelector("#renameLockNotice").textContent.includes("TÀI KHOẢN BỊ KHÓA ĐỔI CODE TÊN")'));
    await evaluate('document.querySelector("#renameLockNotice").scrollIntoView({block:"start",behavior:"instant"})');
    await fits();await screenshot('blacklist-locked-account-mobile');
    assert.equal(await evaluate('fetch("/api/admin/blacklist/123456789/unlock",{method:"POST"}).then(r=>r.status)'),200);
    await evaluate('document.querySelector("#checkRenameLock").click()');
    await until(()=>evaluate('!document.querySelector("#loadEdit").disabled && !document.querySelector("#renameLockNotice").hidden && document.querySelector("#updateButton").disabled && document.querySelector(".player-name").readOnly'),'listed UID remains protected after verification unlock');
    await go('/admin/blacklist','!document.querySelector("#blacklistDashboard").hidden');
    await evaluate('document.querySelector("#blacklistQuickInput").value="123456789 ĐÁ PHÒNG\\n90071992547409931 HACK";document.querySelector("#blacklistQuickForm").requestSubmit();');
    await until(()=>evaluate('document.querySelector("#blacklistNotice").textContent.includes("Đã khóa 1 UID")'),'quick apply confirmation');
    assert(await evaluate('document.querySelector(\'[data-blacklist-uid="123456789"]\').textContent.includes("Kiểm tra giao diện")'));
    await go('/custom/YN','document.querySelectorAll(".member-row").length===1');
    await evaluate('document.querySelector("#editPlayerId").value="123456789";document.querySelector("#loadEdit").click();');
    await until(()=>evaluate('document.querySelector(".player-name").value==="Kiểm tra giao diện" && document.querySelector("#updateButton").disabled && !document.querySelector("#renameLockNotice").hidden'),'quick apply preserves existing reason');
    assert.equal(await evaluate('fetch("/api/admin/blacklist/777777777/lock",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({expiresAt:null})}).then(response=>response.status)'),200);
    await evaluate('document.querySelector("#editPlayerId").value="777777777";document.querySelector("#loadEdit").click();');
    await until(()=>evaluate('document.querySelector(".player-id").value==="777777777" && document.querySelector(".player-name").value==="Thử nhập TXT" && document.querySelector("#updateButton").disabled'),'UID with a default Blacklist code in YN');
    await evaluate('document.querySelector("#checkRenameLock").click()');
    await until(()=>evaluate('!document.querySelector("#loadEdit").disabled && document.querySelector(".player-id").value==="777777777" && document.querySelector(".player-name").readOnly'),'UID-only lookup stays read-only');
    await go('/custom/HV','document.querySelectorAll(".member-row").length===1');
    await evaluate('document.querySelector("#editPlayerId").value="90071992547409931";document.querySelector("#loadEdit").click();');
    await until(()=>evaluate('document.querySelector(".player-name").value==="HACK" && document.querySelector(".player-name").readOnly'),'long UID lookup outside YN');
    assert.equal(await evaluate('fetch("/api/admin/blacklist/90071992547409931",{method:"DELETE"}).then(r=>r.status)'),200);
    await evaluate('document.querySelector("#checkRenameLock").click()');
    await until(()=>evaluate('document.querySelector("#renameLockNotice").hidden && document.querySelector(".player-id").value==="90071992547409931" && document.querySelector(".player-name").value==="" && !document.querySelector(".player-name").readOnly && !document.querySelector("#submitButton").disabled'),'released UID can register');
    await go('/admin/blacklist','document.querySelector(\'[data-blacklist-uid="123456789"]\')?.textContent.includes("Kiểm tra giao diện")');
    await evaluate(`document.querySelector('[data-blacklist-uid="123456789"] [data-blacklist-action="edit"]').click()`);
    await evaluate('document.querySelector("#blacklistReason").value="Lý do đã cập nhật";document.querySelector("#blacklistEntryForm").requestSubmit()');
    await until(()=>evaluate(`(() => {
      const entry = document.querySelector('[data-blacklist-uid="123456789"]');
      return entry?.textContent.includes('Lý do đã cập nhật');
    })()`),'Blacklist reason updated');
    await go('/admin','document.querySelector(\'[data-custom-id="MP"] [data-action="select"]\')');
    await evaluate(`document.querySelector('[data-custom-id="MP"] [data-action="select"]').click()`);
    await until(()=>evaluate(`[...document.querySelectorAll('.admin-player')].some(row=>{
      const id = row.querySelector('.admin-player-id');
      const team = row.closest('.team-editor');
      return id.value === '123456789' && id.readOnly && row.querySelector('.admin-player-name').readOnly && row.querySelector('.admin-player-nation').readOnly
        && row.textContent.includes('BLACKLIST · Lý do đã cập nhật')
        && row.querySelector('.remove-player').disabled && team.querySelector('[data-action="delete-team"]').disabled;
    })`),'Admin edit controls keep the Blacklist UID fixed');
    await evaluate('document.querySelector("#bulkInput").value="Team 00123456789 TEST";document.querySelector("#parseBulk").click()');
    assert(await evaluate(`(() => {
      const row = document.querySelector('#bulkPreview .admin-player');
      return row.textContent.includes('BLACKLIST · Lý do đã cập nhật') && row.querySelector('.admin-player-name').readOnly
        && document.querySelector('#importBulk').disabled && document.querySelector('[data-team-field="playerNation"]').readOnly;
    })()`));
    await evaluate('const id = document.querySelector("#bulkPreview .admin-player-id");id.value="987654321";id.dispatchEvent(new Event("input",{bubbles:true}))');
    assert(await evaluate('!document.querySelector("#importBulk").disabled && !document.querySelector("#bulkPreview .admin-player-name").readOnly'));
    if(blacklistOnly){
      assert.deepEqual(errors,[],'Browser runtime errors');
      console.log('PASS UI Blacklist: shared import, quick apply, reason changes and protected admin rows.');
      console.log('Screenshots: '+temp);
      return;
    }
    await size(1440,1000);await go('/logo/','!!document.querySelector("#resetDefaultLogo")');await fits();
    assert.equal(await evaluate('getComputedStyle(document.querySelector(".logo-main>.panel")).backgroundColor'),'rgb(248, 248, 250)','Studio panels must use the shared soft gray theme');
    assert.equal(await evaluate('getComputedStyle(document.querySelector("#replace")).color'),'rgb(255, 255, 255)','Primary studio buttons must have readable white labels');
    await screenshot('logo-desktop');
    await evaluate('document.querySelector("#teamInput").value="1 UI TEAM";document.querySelector("#replace").click();document.querySelector("#borderPalette button:nth-child(2)").click();');assert.equal(await evaluate('document.querySelectorAll("#roster tr").length'),1);
    assert.equal(await evaluate('document.querySelector("#borderPalette button:nth-child(2)").getAttribute("aria-pressed")'),'true');
    await size(390,844);await fits();await screenshot('logo-mobile');
    await until(()=>evaluate('!!document.querySelector("#saveBoard") && !document.querySelector("#saveBoard").disabled'),'backup UI');
    await evaluate('window.backupFetch=window.fetch;window.fetch=(url,options)=>String(url)==="/api/admin/logo-boards"&&!options?.method?Promise.resolve(new Response(JSON.stringify({message:"Temporary list error"}),{status:503,headers:{"Content-Type":"application/json"}})):window.backupFetch(url,options)');
    await evaluate('document.querySelector("#playnameCustom").value="MP";document.querySelector("#backupName").value="UI BACKUP";document.querySelector("#saveBoard").click();');
    try {
      await until(()=>evaluate('document.querySelector("#backupLink").value.includes("#") && !document.querySelector("#restoreBoard").disabled'),'saved backup');
    } catch (error) {
      throw new Error(error.message + ' · ' + await evaluate('document.querySelector("#backupStatus").textContent'));
    }
    assert.equal(await evaluate('document.querySelector("#backupBoard").selectedOptions[0].textContent'),'UI BACKUP');
    assert(await evaluate('document.querySelector("#backupStatus").textContent.includes("Đã lưu thành công")'),'List refresh failure must not hide successful save');
    assert.equal(await evaluate('!!document.querySelector("#toggleBoardLink")'),false);
    const shareLink=await evaluate('document.querySelector("#backupLink").value');
    await send('Page.navigate',{url:shareLink});
    await until(()=>evaluate('!!document.querySelector("#teamSlot") && document.querySelector("#teamSlot").options.length===2'),'public logo form');
    await fits();await screenshot('logo-submit-mobile');
    await evaluate('(async()=>{const c=document.createElement("canvas");c.width=c.height=32;c.getContext("2d").fillRect(0,0,32,32);const blob=await new Promise(r=>c.toBlob(r,"image/png"));const dt=new DataTransfer();dt.items.add(new File([blob],"team.png",{type:"image/png"}));document.querySelector("#logoFile").files=dt.files;document.querySelector("#logoFile").dispatchEvent(new Event("change"));document.querySelector("#teamSlot").value="0";})()');
    await until(()=>evaluate('!document.querySelector("#logoPreview").hidden'),'logo preview');
    await evaluate('document.querySelector("#logoForm").requestSubmit()');
    await until(()=>evaluate('document.querySelector("#shareStatus").textContent.includes("thành công")'),'public logo saved');
    await go('/logo/','!!document.querySelector("#restoreBoard")');
    await until(()=>evaluate('!document.querySelector("#restoreBoard").disabled'),'backup list');
    await evaluate('document.querySelector("#backupName").value="TÊN MỚI CỦA TÔI";document.querySelector("#restoreBoard").click()');
    await until(()=>evaluate('document.querySelectorAll("#roster tr").length===1 && document.querySelector("#stats").textContent.includes("1 đã ghép")'),'restored public logo');
    await until(()=>evaluate('document.querySelector("#playnameCustom").value==="MP"'),'restored playname custom');
    assert.equal(await evaluate('document.querySelector("#backupName").value'),'TÊN MỚI CỦA TÔI');
    assert.equal(await evaluate('document.querySelector("#copyBoardLink").disabled'),true);
    await fits();await screenshot('logo-backup-restored-mobile');
    await send('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});assert.equal(await evaluate('getComputedStyle(document.querySelector("main")).animationName'),'none');
    await go('/','document.querySelectorAll(".custom-card").length===3');
    const still=await evaluate('document.querySelector("#heroSculpture").toDataURL()');
    await delay(180);
    assert.equal(await evaluate('document.querySelector("#heroSculpture").toDataURL()'),still,'Sculpture moved with reduced motion enabled');
    assert.deepEqual(errors,[],'Browser runtime errors');
    console.log('PASS UI: desktop/mobile home, registration, Admin dashboard, Blacklist import/lock/unlock, logo backup/share/upload/restore, reduced motion.');
    console.log('Screenshots: '+temp);
  }finally{if(ws)ws.close();if(browser)browser.kill();server.kill();}
})().catch(error=>{console.error(error.stack);process.exitCode=1;});
