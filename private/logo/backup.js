'use strict';
(() => {
  let savedBoards=[],working=false,pendingCustom=null,pendingSave=null;
  const status=message=>{$('backupStatus').textContent=message;};
  const current=()=>savedBoards.find(board=>board.id===$('backupBoard').value && (!board.expires_at || Date.parse(board.expires_at)>Date.now()));
  async function api(path,options={}) {
    const response=await fetch('/api/admin/logo-boards'+path,{credentials:'same-origin',cache:'no-store',...options,headers:{'Content-Type':'application/json',...options.headers}});
    const result=await response.json();if(!response.ok)throw Error(result.message||'Không truy cập được backup.');return result.data;
  }
  function update() {
    const board=current();const locked=working||busy||uploading;
    $('saveBoard').disabled=locked||!teams.length;
    ['reloadBoards','backupBoard','backupName'].forEach(id=>$(id).disabled=locked);
    ['restoreBoard','copyBoardLink'].forEach(id=>$(id).disabled=locked||!board);
    $('backupLink').value=board?location.origin+'/logo-submit.html#'+board.token:'';
    $('copyBoardLink').disabled=locked||!board||!board.accepting;
    $('backupDetails').textContent=board?board.missing+'/'+board.teamCount+' đội chờ logo · '+(board.accepting?'Link đang nhận logo':'Đã đủ logo — link đã khóa')+(board.expires_at?' · tự xóa lúc '+new Date(board.expires_at).toLocaleTimeString('vi-VN',{hour:'2-digit',minute:'2-digit'}):''):'';
  }
  async function refresh(id=$('backupBoard').value) {
    savedBoards=await api('');$('backupBoard').replaceChildren(new Option('Chọn bản lưu',''));
    savedBoards.forEach(board=>$('backupBoard').add(new Option(board.name,board.id)));
    $('backupBoard').value=savedBoards.some(board=>board.id===id)?id:(savedBoards[0]?.id||'');update();
  }
  function applyCustom(){
    if(pendingCustom===null)return;
    const select=$('playnameCustom');
    if(pendingCustom && !Array.from(select.options).some(option=>option.value===pendingCustom))return;
    select.value=pendingCustom;pendingCustom=null;select.dispatchEvent(new Event('change'));
  }
  document.addEventListener('logo-customs-loaded',applyCustom);
  function imageData(img) {
    const w=img.naturalWidth||img.width,h=img.naturalHeight||img.height;
    const scale=Math.min(1,1600/Math.max(w,h));const canvas=document.createElement('canvas');
    canvas.width=Math.max(1,Math.round(w*scale));canvas.height=Math.max(1,Math.round(h*scale));canvas.getContext('2d').drawImage(img,0,0,canvas.width,canvas.height);
    const value=canvas.toDataURL('image/png');if(value.length>14_000_000)throw Error('Có ảnh quá lớn để backup. Hãy dùng ảnh nhỏ hơn 10 MB.');return value;
  }
  function pack(logo) {
    const value={name:logo.name||'Logo',image:imageData(logo.img)};
    if(logo.cutout)value.cutout=imageData(logo.cutout);
    if(logo.background)value.background=imageData(logo.background.img);
    ['bgColor','keyColor','scale'].forEach(key=>{if(logo[key]!=null)value[key]=logo[key];});return value;
  }
  async function unpack(value) {
    const decode=async data=>{const img=new Image();img.src=data;await img.decode();return img;};
    const logo={name:value.name,img:await decode(value.image),url:value.image};
    if(value.cutout)logo.cutout=await decode(value.cutout);
    if(value.background)logo.background={img:await decode(value.background),url:value.background};
    ['bgColor','keyColor','scale'].forEach(key=>{if(value[key]!=null)logo[key]=value[key];});return logo;
  }
  async function work(action) {
    if(working||busy||uploading)return;
    working=true;busy=true;render();update();
    try{await action();}catch(error){status(error.message);}finally{working=false;busy=false;render();update();}
  }
  $('saveBoard').onclick=()=>work(async()=>{
    status('Đang lưu ảnh và bảng…');
    const name=$('backupName').value.trim();if(!name)throw Error('Hãy nhập tên bản lưu trước khi lưu backup.');
    const packed=logos.map(pack);
    const fallbackIndex=customDefaultLogo?packed.push(pack(customDefaultLogo))-1:-1;
    // The backup schema still requires the legacy gradient parameters.
    const savedBorder={seed:0,shine:.45,...borderColor};
    const data={version:1,teams,logos:packed,assignments:teams.map((_,i)=>manualAssignments[i]&&!manualAssignments[i].isFallback?logos.indexOf(manualAssignments[i]):fallbackIndex),borderColor:savedBorder,customId:$('playnameCustom').value,defaultLogo:customDefaultLogo?pack(customDefaultLogo):null};
    const serialized=JSON.stringify({name,data});
    if(!pendingSave||pendingSave.serialized!==serialized)pendingSave={serialized,requestId:crypto.randomUUID()};
    const board=await api('',{method:'POST',body:JSON.stringify({name,data,requestId:pendingSave.requestId})});pendingSave=null;
    savedBoards=[board,...savedBoards.filter(item=>item.id!==board.id)];
    $('backupBoard').replaceChildren(new Option('Chọn bản lưu',''));savedBoards.forEach(item=>$('backupBoard').add(new Option(item.name,item.id)));$('backupBoard').value=board.id;update();
    status('Đã lưu thành công “'+board.name+'” trong 2 giờ. Link nhận logo đã sẵn sàng.');
    try{await refresh(board.id);}catch{status('Đã lưu thành công “'+board.name+'”. Danh sách cũ chưa tải lại được, bạn vẫn có thể sao chép link.');}
  });
  $('restoreBoard').onclick=()=>{
    const board=current();if(!board||working||busy||uploading)return;
    if(teams.length&&!confirm('Mở bản backup sẽ thay bảng đang chỉnh sửa. Hãy lưu backup mới nếu muốn giữ các thay đổi hiện tại. Tiếp tục?'))return;
    work(async()=>{
      status('Đang mở bản lưu và nhận logo mới…');const saved=await api('/'+board.id);const data=saved.data;
      const restored=await Promise.all(data.logos.map(unpack));const defaultLogo=data.defaultLogo?await unpack(data.defaultLogo):null;
      if(!BORDER_STYLES[data.borderColor.style])throw Error('Kiểu viền trong backup không được hỗ trợ.');
      logos.forEach(logo=>{URL.revokeObjectURL(logo.url);if(logo.background)URL.revokeObjectURL(logo.background.url);});clearDefaultLogo();
      teams=data.teams;logos=restored;manualAssignments=data.assignments.map(i=>i===-1?null:restored[i]);customDefaultLogo=defaultLogo;
      borderColor=data.borderColor;defaultFlagLogo=null;syncBorderPicker();
      $('teamInput').value=teams.map(team=>[team.name,team.person,team.code].join(' | ')).join('\n');
      pendingCustom=data.customId||'';applyCustom();
      await refresh(board.id);status('Đã mở backup: '+manualAssignments.filter(Boolean).length+'/'+teams.length+' đội có logo.');
    });
  };
  $('reloadBoards').onclick=()=>work(async()=>{await refresh();status('Đã tải danh sách. Mở bản lưu để nhận các logo mới.');});
  $('backupBoard').onchange=update;
  $('copyBoardLink').onclick=async()=>{
    const value=$('backupLink').value;if(!value)return;
    try{await navigator.clipboard.writeText(value);status('Đã sao chép link.');}catch{$('backupLink').focus();$('backupLink').select();status('Hãy sao chép link trong ô phía trên.');}
  };
  document.addEventListener('logo-board-change',update);
  setInterval(update,30_000);
  update();refresh().catch(error=>status(error.message));
})();
