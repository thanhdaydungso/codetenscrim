'use strict';
const $ = id => document.getElementById(id);
let teams = [], logos = [], busy = false, uploading = false;
let manualAssignments = [];
let customDefaultLogo = null;
const BORDER_STYLES = [
  {
    "name": "Tr?ng ng?c trai ? T?m Lavender",
    "colors": [
      "#FFFFFF",
      "#DDD0FF",
      "#9673C9"
    ],
    "note": "Tr?ng tinh kh?i chuy?n d?n sang t?m lavender m?m m?i. ??ng b? v?i hi?u ?ng t?m trong logo, t?o c?m gi?c huy?n b?, sang tr?ng v? hi?n ??i.",
    "badge": "?? xu?t s? 1"
  },
  {
    "name": "B?c b?ng ? Tr?ng tuy?t",
    "colors": [
      "#8C9AAC",
      "#D5E0EC",
      "#FFFFFF"
    ],
    "note": "B?c l?nh chuy?n d?n sang tr?ng s?ng. Mang phong c?ch kim lo?i cao c?p, s?ch s?, n?i b?t nh?ng kh?ng g?y r?i m?t.",
    "badge": "?? xu?t s? 2"
  },
  {
    "name": "Tr?ng b?ng ? Xanh lam kh?i",
    "colors": [
      "#FFFFFF",
      "#B4DCF0",
      "#638EB9"
    ],
    "note": "Tr?ng l?nh h?a v?o xanh lam d?u. T?o c?m gi?c l?nh l?ng, s?c b?n v? hi?n ??i, ph? h?p phong c?ch gaming.",
    "badge": ""
  },
  {
    "name": "T?m th?ch anh ? Tr?ng b?c",
    "colors": [
      "#694D9D",
      "#B79DE8",
      "#F4F0FF"
    ],
    "note": "T?m th?ch anh tr?m chuy?n m?m sang tr?ng ?nh b?c. Gi? v? m?nh m?, b? ?n m? kh?ng b? t?i ho?c qu? r?c.",
    "badge": ""
  },
  {
    "name": "Tr?ng ng? ? V?ng Champagne",
    "colors": [
      "#FFFFFF",
      "#F5E7BD",
      "#CEAD72"
    ],
    "note": "Tr?ng s?ng chuy?n sang v?ng champagne thanh l?ch. Cho c?m gi?c huy hi?u cao c?p, nh? nh?ng h?n m?u v?ng kim truy?n th?ng.",
    "badge": ""
  },
  {
    "name": "B?ch kim ? H?ng ?nh t?m",
    "colors": [
      "#F8F7FF",
      "#DCC8EB",
      "#BC83C6"
    ],
    "note": "B?ch kim chuy?n d?n sang h?ng t?m pastel. M?m m?i, ??c ??o, c? ?i?m nh?n nh?ng v?n h?i h?a v?i n?n ?en t?m.",
    "badge": ""
  },
  {
    "name": "Tr?ng s??ng ? Xanh ng?c b?ng",
    "colors": [
      "#FFFFFF",
      "#B4E9E4",
      "#62B9BA"
    ],
    "note": "Tr?ng s??ng h?a v?o xanh ng?c l?nh. T?o s? t??ng ph?n tinh t? v?i m?u t?m, cho logo c?m gi?c t??i v? kh?c bi?t.",
    "badge": ""
  },
  {
    "name": "B?c kh?i ? X?m Titan",
    "colors": [
      "#F4F6FA",
      "#B7BCCB",
      "#747B90"
    ],
    "note": "B?c s?ng m? d?n v? x?m titan. Phong c?ch t?i gi?n, c?ng c?p, tr??ng th?nh, th?ch h?p n?u mu?n vi?n ?t thu h?t s? ch? ?.",
    "badge": ""
  },
  {
    "name": "Cam b?nh minh ? Tr?ng kem",
    "colors": [
      "#FF934F",
      "#FFC48B",
      "#FFF4E8"
    ],
    "note": "Cam t??i s?ng chuy?n d?n sang tr?ng kem. Tr? trung, n?i b?t v? c? n?ng l??ng, nh?ng ph?n tr?ng gi?p vi?n d?u m?t.",
    "badge": "M?nh ?? xu?t"
  },
  {
    "name": "Cam ??o ? H?ng ph?n",
    "colors": [
      "#FF996F",
      "#FFD0B5",
      "#FFE2E9"
    ],
    "note": "Cam ??o chuy?n m?m sang h?ng pastel. ?m ?p, hi?n ??i, t?o s? t??ng ph?n ??p v?i n?n t?m ?en c?a MARCO.",
    "badge": ""
  },
  {
    "name": "V?ng ?nh n?ng ? Tr?ng ng?c",
    "colors": [
      "#FFC857",
      "#FFE5A3",
      "#FFFFFF"
    ],
    "note": "V?ng n?ng chuy?n d?n v? tr?ng tinh. T?o c?m gi?c huy hi?u r?c r?, sang v? s?ng, ph? h?p n?u mu?n vi?n b?t m?t.",
    "badge": ""
  },
  {
    "name": "?? san h? ? Cam champagne",
    "colors": [
      "#F46B65",
      "#FFAD88",
      "#FFE1BE"
    ],
    "note": "?? san h? chuy?n sang cam ?m r?i nh?t d?n v? champagne. M?nh m?, c? t?nh, h?p phong c?ch gaming nh?ng kh?ng qu? g?t.",
    "badge": ""
  }
];
let borderColor = {style:0,colors:[...BORDER_STYLES[0].colors],angle:-.65};
function borderGradient(ctx) {
 const {colors,angle}=borderColor;
 const dx=Math.cos(angle)*SIZE/2,dy=Math.sin(angle)*SIZE/2;
 const g=ctx.createLinearGradient(SIZE/2-dx,SIZE/2-dy,SIZE/2+dx,SIZE/2+dy);
 colors.forEach((c,i)=>g.addColorStop(i/(colors.length-1),c));
 return g;
}
function syncBorderPicker() {
 document.querySelectorAll('[data-border-style]').forEach(button=>{
  button.setAttribute('aria-pressed',String(Number(button.dataset.borderStyle)===borderColor.style));
 });
 const style=BORDER_STYLES[borderColor.style];
 $('borderName').textContent=(borderColor.style+1)+'. '+style.name;
 $('borderBadge').textContent=style.badge;
 $('borderCodes').textContent=style.colors.join(' ? ');
 $('borderDescription').textContent=style.note;
 $('borderPrompt').value='Ch? ch?nh s?a ph?n vi?n tr?n b?n ngo?i logo MARCO. Thay m?u vi?n hi?n t?i b?ng hi?u ?ng gradient chuy?n s?c m??t t? '+style.colors.join(' sang ') +'. C?c m?u h?a quy?n t? nhi?n, kh?ng t?o ranh gi?i r? r?t. B? m?t c? hi?u ?ng satin m?n, ?nh s?ng m?m v? ?? b?ng th?p, mang c?m gi?c cao c?p. Gi? nguy?n ?? d?y, h?nh d?ng v? k?ch th??c vi?n. Lo?i b? c?c d?u c?ng, h?t l?p l?nh v? ?nh s?ng ch?i tr?n vi?n. Gi? nguy?n tuy?t ??i nh?n v?t, ch? MARCO, ONLY HEADSHOT, bi?u t??ng, hi?u ?ng t?m v? m?i chi ti?t b?n trong logo. N?n ngo?i h?nh tr?n trong su?t.';
}
function chooseBorder(style) {
 if(busy||uploading)return;
 updateBorder({style,colors:[...BORDER_STYLES[style].colors],angle:-.65});
 syncBorderPicker();
}
function fallbackLogo() { return customDefaultLogo || flagLogo(); }
function fallbackName() { return customDefaultLogo ? customDefaultLogo.name : 'C\u1edd Vi\u1ec7t Nam m\u1eb7c \u0111\u1ecbnh'; }
const SIZE = 1000;
const AVATAR_ORDER = [
  {name:'Andrew', id:902000006, file:'Andrew'},
  {name:'Kelly', id:902000007, file:'Kelly'},
  {name:'Olivia', id:902000008, file:'Olivia'},
  {name:'Ford', id:902000009, file:'Ford'},
  {name:'Nikita', id:902000010, file:'Nikita'},
  {name:'Misha', id:902000012, file:'Misha'},
  {name:'Maxim', id:902000030, file:'Maxim'},
  {name:'Kla', id:902000062, file:'Kla'},
  {name:'Paloma', id:902000080, file:'Paloma'},
  {name:'Miguel', id:902000081, file:'Miguel'},
  {name:'Caroline', id:902000096, file:'Caroline'},
  {name:'Antonio', id:902000102, file:'Antonio'},
  {name:'Ngộ Không', id:902000110, file:'NgoKhong'},
  {name:'Moco', id:902000119, file:'Moco'},
  {name:'Hayato', id:902000130, file:'Hayato'}
];
function avatarFor(index) { return AVATAR_ORDER[index % AVATAR_ORDER.length]; }
function exportName(index) {
  const filename = avatarFor(index).id + '.png';
  return teams.length > AVATAR_ORDER.length ? 'bang_' + (Math.floor(index / AVATAR_ORDER.length) + 1) + '/' + filename : filename;
}
const normalize = name => name.normalize('NFC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('vi');
function parseRoster(text) {
  return text.split(/\r?\n/).map(line => {
    const parts = line.trim().split('|').map(p => p.trim());
    const name = parts[0].replace(/^\d+\s*[.)\-:]?\s+/, '').trim();
    return { name, person: parts[1] || '', code: parts[2] || '' };
  }).filter(team => team.name);
}
let defaultFlagLogo;
function flagLogo() {
  if (defaultFlagLogo) return defaultFlagLogo;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = SIZE;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#DA251D';
  ctx.fillRect(0, 0, SIZE, SIZE);
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const angle = -Math.PI / 2 + i * Math.PI / 5;
    const radius = i % 2 ? 95 : 250;
    const x = SIZE / 2 + Math.cos(angle) * radius;
    const y = SIZE / 2 + Math.sin(angle) * radius;
    if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.fillStyle = '#FFFF00';
  ctx.fill();
  defaultFlagLogo = {img: canvas, isFallback: true};
  return defaultFlagLogo;
}
function pairs() {
  return teams.map((team, index) => ({team, index, avatar:avatarFor(index), logo:manualAssignments[index] || fallbackLogo()}));
}

function assignManual(teamIndex, logoIndex) {
  if (busy || uploading || !teams[teamIndex]) return;
  if (logoIndex !== -1 && !logos[logoIndex]) return;
  const logo = logoIndex === -1 ? null : logos[logoIndex];
  if (logo) manualAssignments = manualAssignments.map(item => item === logo ? null : item);
  manualAssignments[teamIndex] = logo;
  render();
  tell(teams[teamIndex].name + ': ' + (logo ? 'Logo ' + (logos.indexOf(logo) + 1) : fallbackName()));
}
function enableLogoDrop(cell, teamIndex) {
  cell.classList.add('logo-target');
  cell.addEventListener('dragover', event => {
    if (busy || uploading || !Array.from(event.dataTransfer.types).includes('application/x-team-logo')) return;
    event.preventDefault(); event.dataTransfer.dropEffect = 'move'; cell.classList.add('drag-over');
  });
  cell.addEventListener('dragleave', () => cell.classList.remove('drag-over'));
  cell.addEventListener('drop', event => {
    event.preventDefault(); event.stopPropagation(); cell.classList.remove('drag-over');
    const raw = event.dataTransfer.getData('application/x-team-logo');
    if (!/^\d+$/.test(raw)) return;
    assignManual(teamIndex, Number(raw));
  });
}
function renderManualStudio() {
  $('manualStudio').hidden = false;
  $('logoTray').replaceChildren();
  const assigned = new Set(manualAssignments.filter(Boolean));
  logos.forEach((logo, index) => {
    if (assigned.has(logo)) return;
    const card = document.createElement('div'); card.className = 'logo-card'; card.draggable = !busy && !uploading;
    const image = document.createElement('img'); image.src = logo.avatarPreview || logo.url; image.alt = 'Logo ' + (index + 1);
    const name = document.createElement('span'); name.textContent = 'Logo ' + (index + 1);
    card.append(image, name);
    card.addEventListener('dragstart', event => {
      if (busy || uploading) { event.preventDefault(); return; }
      event.dataTransfer.setData('application/x-team-logo', String(index)); event.dataTransfer.effectAllowed = 'move';
    });
    $('logoTray').append(card);
  });
}

function tell(message) { $('status').textContent = message; }
function render() {
  const matched = pairs();
  const assignedLogos = new Set(manualAssignments.filter(Boolean));
  $('roster').replaceChildren();
  matched.forEach(({team, logo, avatar, index}, i) => {
    const row = document.createElement('tr');
    const num = document.createElement('td'); num.textContent = i + 1;
    const info = document.createElement('td');
    const name = document.createElement('strong'); name.textContent = team.name; info.append(name);
    const logoCell = document.createElement('td');
    if (!logo.avatarPreview) {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = SIZE;
      draw(canvas, logo);
      logo.avatarPreview = canvas.toDataURL('image/png');
    }
    const logoImage = document.createElement('img');
    logoImage.src = logo.avatarPreview;
    logoImage.alt = team.name;
    logoImage.className = 'character-avatar assigned-logo';
    logoCell.append(logoImage);
    const avatarCell = document.createElement('td');
    const avatarImage = document.createElement('img');
    avatarImage.src = 'data:image/png;base64,' + AVATAR_B64[avatar.file];
    avatarImage.alt = avatar.name;
    avatarImage.className = 'character-avatar';
    avatarCell.append(avatarImage);
    {
      enableLogoDrop(logoCell, index); enableLogoDrop(avatarCell, index);
      const select = document.createElement('select');
      select.className = 'manual-logo-select'; select.setAttribute('aria-label', 'Logo: ' + team.name);
      const fallback = document.createElement('option'); fallback.value = '-1'; fallback.textContent = fallbackName(); select.append(fallback);
      logos.forEach((item, logoIndex) => {
        if (assignedLogos.has(item) && item !== logo) return;
        const option = document.createElement('option'); option.value = String(logoIndex); option.textContent = 'Logo ' + (logoIndex + 1); select.append(option);
      });
      select.value = manualAssignments[index] ? String(logos.indexOf(logo)) : '-1'; select.disabled = busy || uploading;
      select.onchange = () => assignManual(index, Number(select.value));
      const controls = document.createElement('div'); controls.className = 'logo-controls';
      const remove = document.createElement('button'); remove.type = 'button'; remove.textContent = 'Gỡ';
      remove.className = 'remove-logo'; remove.setAttribute('aria-label', 'Gỡ logo: ' + team.name);
      remove.disabled = !manualAssignments[index] || busy || uploading;
      remove.onclick = () => assignManual(index, -1);
      controls.append(select, remove); logoCell.append(controls);
    }
    const character = document.createElement('td');
    const characterName = document.createElement('strong'); characterName.textContent = avatar.name;
    character.append(characterName);
    row.append(num, info, logoCell, avatarCell, character); $('roster').append(row);
  });
  $('empty').hidden = teams.length > 0;
  const count = matched.filter(p => manualAssignments[p.index]).length;
  $('stats').textContent = `${teams.length} team · ${logos.length} logo · ${count} đã ghép`;
  $('download').disabled = !teams.length || !$('playnameCustom').value || busy || uploading;
  $('playnameCustom').disabled = busy || uploading;
  $('pickCustom').disabled = busy || uploading;
  document.querySelectorAll('[data-border-style]').forEach(button => button.disabled = busy || uploading);
  $('copyTable').disabled = !teams.length || busy || uploading;
  ['replace','append','reset','files'].forEach(id => $(id).disabled = busy || (id === 'files' && uploading));

  const warnings = [];
  if (count < teams.length) warnings.push(`${teams.length - count} team ${"sử dụng " + fallbackName()}.`);
  if (logos.length) {

    const used = new Set(matched.map(p => p.logo).filter(logo => logos.includes(logo)));
    if (used.size < logos.length) warnings.push(`${logos.length - used.size} logo không được sử dụng.`);
  }
  $('matchWarning').textContent = warnings.join(' ');
  ['uploadDefaultLogo','resetDefaultLogo','defaultLogoFile'].forEach(id => $(id).disabled = busy || uploading);
  const selected = $('previewSelect').value;
  $('previewSelect').replaceChildren();
  logos.forEach((logo, i) => { const option = document.createElement('option'); option.value = String(i); option.textContent = 'Logo ' + (i + 1); $('previewSelect').append(option); });
  if (!logos.length) { const option = document.createElement('option'); option.textContent = 'Chưa có logo'; option.value = ''; $('previewSelect').append(option); }
  else $('previewSelect').value = selected !== '' && logos[Number(selected)] ? selected : '0';
  preview();
  syncEditor();
  renderManualStudio();
  document.dispatchEvent(new Event('logo-board-change'));
}
function drawImageFit(ctx, img, x, y, width, height, cover) {
  const imageWidth = img.naturalWidth || img.width;
  const imageHeight = img.naturalHeight || img.height;
  const scale = (cover ? Math.max : Math.min)(width / imageWidth, height / imageHeight);
  const w = imageWidth * scale, h = imageHeight * scale;
  ctx.drawImage(img, x + (width - w) / 2, y + (height - h) / 2, w, h);
}
function draw(canvas, logo, square = false) {
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, SIZE, SIZE);
  if (!logo) return;
  const center = SIZE / 2;
  const borderWidth = 50;
  const radius = (SIZE - borderWidth) / 2;
  const outline = r => {
    ctx.beginPath();
    if (square) ctx.rect(center - r, center - r, r * 2, r * 2);
    else ctx.arc(center, center, r, 0, Math.PI * 2);
  };
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.save();
  outline(radius);
  ctx.clip();
  const edited = !logo.isFallback && (logo.cutout || logo.background || logo.bgColor);
  if (!logo.isFallback && logo.background) drawImageFit(ctx, logo.background.img, 25, 25, 950, 950, true);
  else if (!logo.isFallback && logo.bgColor) { ctx.fillStyle = logo.bgColor; ctx.fillRect(25,25,950,950); }
  const side = edited ? 950 * (logo.scale || .8) : 950;
  drawImageFit(ctx, logo.cutout || logo.img, (SIZE-side)/2, (SIZE-side)/2, side, side, !edited);
  ctx.restore();
  outline(radius);
  ctx.strokeStyle = borderGradient(ctx);
  ctx.lineWidth = borderWidth;
  ctx.stroke();

}
function preview() { const logo = logos[Number($('previewSelect').value)] || (teams.length ? flagLogo() : null); draw($('preview'),logo); $('previewName').textContent = logo ? (logo.isFallback ? 'Cờ Việt Nam mặc định' : 'Logo ' + (logos.indexOf(logo) + 1)) : 'Chưa có logo'; }
async function upload(files) {
  if (busy || uploading) return;
  uploading = true; render(); let failed = 0, added = 0;
  for (const file of files) {
    if (!/\.(png|jpe?g|webp)$/i.test(file.name) || (file.type && !/^image\/(png|jpeg|webp)$/.test(file.type))) { failed++; continue; }
    const url = URL.createObjectURL(file), img = new Image();
    try { img.src = url; await img.decode(); logos.push({file,url,img,name:file.name.replace(/\.[^.]+$/,'')}); added++; }
    catch { URL.revokeObjectURL(url); failed++; }
  }
  uploading = false; $('files').value = ''; render(); tell(`Đã thêm ${added} logo.${failed ? ` Bỏ qua ${failed} file không hợp lệ hoặc không đọc được.` : ''}`);
}
// ZIP store: PNG is already compressed. UTF-8 filenames and CRC32 require no external library.
const crcTable = Uint32Array.from({length:256}, (_,n) => { let c=n; for(let k=0;k<8;k++)c=c&1 ? 0xedb88320^(c>>>1) : c>>>1; return c>>>0; });
function crc32(bytes) { let crc=0xffffffff; for(const byte of bytes)crc=crcTable[(crc^byte)&255]^(crc>>>8); return (crc^0xffffffff)>>>0; }
function zipHeader(length) { const bytes=new Uint8Array(length); return {bytes,view:new DataView(bytes.buffer)}; }
function makeZip(entries) {
  const local=[],central=[]; let offset=0,centralSize=0;
  for(const entry of entries) {
    const name=new TextEncoder().encode(entry.name), data=entry.data, crc=crc32(data);
    const a=zipHeader(30); a.view.setUint32(0,0x04034b50,true); a.view.setUint16(4,20,true);a.view.setUint16(6,0x800,true);a.view.setUint16(12,33,true);a.view.setUint32(14,crc,true);a.view.setUint32(18,data.length,true);a.view.setUint32(22,data.length,true);a.view.setUint16(26,name.length,true);
    const b=zipHeader(46);b.view.setUint32(0,0x02014b50,true);b.view.setUint16(4,20,true);b.view.setUint16(6,20,true);b.view.setUint16(8,0x800,true);b.view.setUint16(14,33,true);b.view.setUint32(16,crc,true);b.view.setUint32(20,data.length,true);b.view.setUint32(24,data.length,true);b.view.setUint16(28,name.length,true);b.view.setUint32(42,offset,true);
    local.push(a.bytes,name,data);central.push(b.bytes,name);offset+=30+name.length+data.length;centralSize+=46+name.length;
    if(offset+centralSize>0xffffffff)throw new Error('ZIP quá lớn. Hãy xuất từng nhóm nhỏ hơn.');
  }
  const end=zipHeader(22);end.view.setUint32(0,0x06054b50,true);end.view.setUint16(8,entries.length,true);end.view.setUint16(10,entries.length,true);end.view.setUint32(12,centralSize,true);end.view.setUint32(16,offset,true);
  return new Blob([...local,...central,end.bytes],{type:'application/zip'});
}
async function download() {
  const matched=pairs(); if(!matched.length || busy || uploading)return;
  if(matched.length * 3 + 1 > 65535){tell('Tối đa 65535 ảnh mỗi ZIP. Hãy chia danh sách thành nhóm nhỏ hơn.');return;}
  busy=true;render();const entries=[],canvas=document.createElement('canvas');canvas.width=canvas.height=SIZE;
  try {
    const customId = $('playnameCustom').value;
    if (!customId) throw new Error('Chọn custom playname trước khi xuất.');
    const response = await fetch('/api/admin/export/' + encodeURIComponent(customId), { credentials: 'same-origin', cache: 'no-store' });
    if (!response.ok) {
      const error = await response.json();
      throw new Error(error.message || 'Không lấy được playname.');
    }
    const disposition = response.headers.get('content-disposition') || '';
    const encodedName = disposition.match(/filename\*=UTF-8''([^;]+)/i);
    const playname = { name: encodedName ? decodeURIComponent(encodedName[1]) : 'PlayerNameOverwrite.json', data: new Uint8Array(await response.arrayBuffer()) };
    for(let i=0;i<matched.length;i++) {
      const {logo,index}=matched[i];tell(`Đang tạo ảnh ${i+1}/${matched.length}…`);draw(canvas,logo);
      const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));if(!blob)throw new Error('Không tạo được ảnh PNG.');
      const name = exportName(index);
      entries.push({name,data:new Uint8Array(await blob.arrayBuffer())});
    }
    const url=URL.createObjectURL(makeZip(buildLogoBundle(entries, playname))),link=document.createElement('a');link.href=url;link.download='SCRIM ' + customId + ' - logo.zip';document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);
    tell('ZIP gồm 3 thư mục logo và ' + playname.name + '.');
  }catch(error){tell(`Xuất thất bại: ${error.message}`);}finally{busy=false;render();}
}

function tableTextLines(ctx, text, maxWidth) {
  const lines = []; let line = '';
  for (const char of String(text)) {
    if (line && ctx.measureText(line + char).width > maxWidth) {
      lines.push(line); line = char;
    } else line += char;
  }
  if (line) lines.push(line);
  return lines;
}
async function tableImageBlob() {
  const rows = pairs();
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  const widths = [70, 450, 150, 150, 380];
  const edges = [0]; widths.forEach(width => edges.push(edges[edges.length - 1] + width));
  const headerHeight = 80;
  ctx.font = 'bold 26px "Segoe UI", Arial, sans-serif';
  const layout = rows.map(row => {
    const lines = tableTextLines(ctx, row.team.name, widths[1] - 32);
    return {row, lines, height: Math.max(110, lines.length * 34 + 28)};
  });
  canvas.width = edges[5];
  canvas.height = headerHeight + layout.reduce((height, item) => height + item.height, 0);
  if (canvas.height > 32760) throw new Error('Bảng quá dài. Hãy chia danh sách thành các nhóm nhỏ hơn.');
  ctx.fillStyle = '#FFFFFF'; ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#F0F3F8'; ctx.fillRect(0, 0, canvas.width, headerHeight);
  ctx.fillStyle = '#141820'; ctx.font = 'bold 24px "Segoe UI", Arial, sans-serif';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  const headers = ['NO.', 'TÊN TEAM', 'LOGO', 'AVATAR', 'TÊN NHÂN VẬT'];
  headers.forEach((text, i) => ctx.fillText(text, edges[i] + widths[i] / 2, headerHeight / 2));
  const characterImages = new Map();
  await Promise.all([...new Set(rows.map(row => row.avatar.file))].map(async file => {
    const image = new Image();
    image.src = 'data:image/png;base64,' + AVATAR_B64[file];
    await image.decode(); characterImages.set(file, image);
  }));
  const boundaries = [0, headerHeight]; let y = headerHeight;
  const logoCanvas = document.createElement('canvas'); logoCanvas.width = logoCanvas.height = SIZE;
  layout.forEach(({row, lines, height}, index) => {
    ctx.fillStyle = '#141820'; ctx.font = '26px "Segoe UI", Arial, sans-serif';
    ctx.textAlign = 'center'; ctx.fillText(String(index + 1), widths[0] / 2, y + height / 2);
    ctx.font = 'bold 26px "Segoe UI", Arial, sans-serif'; ctx.textAlign = 'left';
    lines.forEach((text, line) => ctx.fillText(text, edges[1] + 16, y + height / 2 + (line - (lines.length - 1) / 2) * 34));
    draw(logoCanvas, row.logo);
    ctx.drawImage(logoCanvas, edges[2] + (widths[2] - 84) / 2, y + (height - 84) / 2, 84, 84);
    ctx.drawImage(characterImages.get(row.avatar.file), edges[3] + (widths[3] - 84) / 2, y + (height - 84) / 2, 84, 84);
    ctx.textAlign = 'center'; ctx.fillText(row.avatar.name, edges[4] + widths[4] / 2, y + height / 2);
    y += height; boundaries.push(y);
  });
  ctx.strokeStyle = '#687080'; ctx.lineWidth = 1; ctx.beginPath();
  edges.forEach(x => { const px = Math.min(Math.max(x, 0.5), canvas.width - 0.5); ctx.moveTo(px, 0); ctx.lineTo(px, canvas.height); });
  boundaries.forEach(y => { const py = Math.min(Math.max(y, 0.5), canvas.height - 0.5); ctx.moveTo(0, py); ctx.lineTo(canvas.width, py); });
  ctx.stroke();
  return new Promise((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('PNG failed')), 'image/png'));
}
async function copyTableImage() {
  if (!teams.length || busy || uploading) return;
  busy = true; render(); tell('Đang tạo ảnh bảng…');
  try {
    const blobPromise = tableImageBlob();
    if (window.isSecureContext && navigator.clipboard && navigator.clipboard.write && typeof ClipboardItem !== 'undefined') {
      try {
        await navigator.clipboard.write([new ClipboardItem({'image/png': blobPromise})]);
        tell('Đã copy ảnh bảng. Dùng Ctrl + V để dán.');
        return;
      } catch (error) {
        // If clipboard access is denied, keep the generated image available as a download.
      }
    }
    const blob = await blobPromise;
    const url = URL.createObjectURL(blob), link = document.createElement('a');
    link.href = url; link.download = 'bang-team.png'; document.body.append(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    tell('Trình duyệt không cho phép copy ảnh. Đã tải bang-team.png.');
  } catch (error) { tell('Không tạo được ảnh bảng: ' + error.message); }
  finally { busy = false; render(); }
}

$('replace').onclick=()=>{if(busy)return;const parsed=parseRoster($('teamInput').value);if(!parsed.length){tell('Hãy nhập ít nhất một team.');return;}teams=parsed;manualAssignments=[];render();tell(`Đã nhập ${teams.length} team.`);};
$('append').onclick=()=>{if(busy)return;const parsed=parseRoster($('teamInput').value);teams.push(...parsed);render();tell(`Đã thêm ${parsed.length} team.`);};
$('reset').onclick=()=>{if(busy||uploading)return;logos.forEach(l=>{URL.revokeObjectURL(l.url);if(l.background)URL.revokeObjectURL(l.background.url);});teams=[];logos=[];manualAssignments=[];clearDefaultLogo();$('teamInput').value='';render();tell('Đã xóa bảng và logo.');};
$('files').onchange=e=>upload(Array.from(e.target.files));
['dragenter','dragover'].forEach(event=>$('dropZone').addEventListener(event,e=>{e.preventDefault();$('dropZone').classList.add('over');}));
['dragleave','drop'].forEach(event=>$('dropZone').addEventListener(event,e=>{e.preventDefault();$('dropZone').classList.remove('over');if(event==='drop')upload(Array.from(e.dataTransfer.files));}));
window.addEventListener('dragover',e=>e.preventDefault());window.addEventListener('drop',e=>e.preventDefault());
function updateBorder(color) {
  if (busy || uploading) return;
  borderColor = color;
  logos.forEach(logo => delete logo.avatarPreview);
  if (defaultFlagLogo) delete defaultFlagLogo.avatarPreview;
  if (customDefaultLogo) delete customDefaultLogo.avatarPreview;
  render();
}
BORDER_STYLES.forEach((style,index)=>{
 const button=document.createElement('button');
 button.type='button';button.dataset.borderStyle=index;
 button.style.background='linear-gradient(135deg,'+style.colors.join(',')+')';
 button.textContent=index+1;button.title=style.name+' ? '+style.note;
 button.setAttribute('aria-label',(index+1)+'. '+style.name);
 button.onclick=()=>chooseBorder(index);
 $('borderPalette').appendChild(button);
});
$('copyBorderPrompt').onclick=async()=>{
 try { await navigator.clipboard.writeText($('borderPrompt').value); $('borderCopyStatus').textContent='?? sao ch?p prompt.'; }
 catch { $('borderCopyStatus').textContent='H?y ch?n v? sao ch?p prompt trong ? b?n d??i.'; }
};
syncBorderPicker();
function clearDefaultLogo() {
  if (customDefaultLogo) URL.revokeObjectURL(customDefaultLogo.url);
  customDefaultLogo = null;
}
$('uploadDefaultLogo').onclick=()=>{if(!busy&&!uploading)$('defaultLogoFile').click();};
$('resetDefaultLogo').onclick=()=>{if(busy||uploading)return;clearDefaultLogo();$('defaultLogoFile').value='';render();};
$('defaultLogoFile').onchange=async e=>{
  const file=e.target.files[0];if(!file||busy||uploading)return;
  uploading=true;render();let url;
  try {
    if(!['image/png','image/jpeg','image/webp'].includes(file.type))throw new Error('Invalid image format.');
    url=URL.createObjectURL(file);const img=new Image();img.src=url;await img.decode();
    clearDefaultLogo();customDefaultLogo={url,img,name:file.name};url=null;
  } catch(error) {tell(error.message);}
  finally {if(url)URL.revokeObjectURL(url);uploading=false;e.target.value='';render();}
};
$('previewSelect').onchange=preview;
document.addEventListener('logo-custom-change', render);
$('download').onclick=download;$('copyTable').onclick=copyTableImage;render();




function removeEdgeBackground(data, width, height, color, tolerance) {
  const seen = new Uint8Array(width*height), queue = new Uint32Array(width*height);
  let head=0, tail=0;
  function add(p) {
    if(seen[p]) return; seen[p]=1;
    const i=p*4, distance=Math.max(...color.map((c,k)=>Math.abs(data[i+k]-c)));
    if(!data[i+3] || distance<=tolerance) queue[tail++]=p;
  }
  for(let x=0;x<width;x++){add(x);add((height-1)*width+x);}
  for(let y=0;y<height;y++){add(y*width);add(y*width+width-1);}
  while(head<tail){
    const p=queue[head++],x=p%width; data[p*4+3]=0;
    if(x) add(p-1); if(x<width-1) add(p+1);
    if(p>=width) add(p-width); if(p<width*(height-1)) add(p+width);
  }
  return data;
}
function selectedLogo(){return logos[Number($('previewSelect').value)];}
function syncEditor(){
  const logo=selectedLogo(), editor=$('editor'); if(!editor)return;
  editor.disabled=!logo||busy||uploading;
  if(!logo)return;
  $('scaleLogo').value=Math.round((logo.scale||.8)*100);
  $('bgColor').value=logo.bgColor||'#ffffff';
  if(!logo.keyColor){
    const c=document.createElement('canvas');c.width=c.height=1;
    const ctx=c.getContext('2d');ctx.drawImage(logo.img,0,0);
    logo.keyColor='#'+Array.from(ctx.getImageData(0,0,1,1).data.slice(0,3),n=>n.toString(16).padStart(2,'0')).join('');
  }
  $('keyColor').value=logo.keyColor;
}
function refreshLogo(logo){delete logo.avatarPreview;render();}
$('previewSelect').onchange=()=>{preview();syncEditor();};
if ($('editor')) {
$('keyColor').oninput=()=>{const l=selectedLogo();if(l)l.keyColor=$('keyColor').value;};
$('cut').onclick=()=>{
  const l=selectedLogo();if(!l||busy||uploading)return;
  try {
    const c=document.createElement('canvas'), factor=Math.min(1,1600/Math.max(l.img.naturalWidth,l.img.naturalHeight));
    c.width=Math.max(1,Math.round(l.img.naturalWidth*factor));c.height=Math.max(1,Math.round(l.img.naturalHeight*factor));
    const ctx=c.getContext('2d');ctx.drawImage(l.img,0,0,c.width,c.height);
    const pixels=ctx.getImageData(0,0,c.width,c.height),hex=$('keyColor').value;
    removeEdgeBackground(pixels.data,c.width,c.height,[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16)),Number($('tolerance').value));
    ctx.putImageData(pixels,0,0);l.cutout=c;refreshLogo(l);tell('Đã tách nền. Có thể chỉnh màu và độ nhạy rồi tách lại từ ảnh gốc.');
  }catch(e){tell('Không tách được nền: '+e.message);}
};
$('restore').onclick=()=>{const l=selectedLogo();if(l){delete l.cutout;refreshLogo(l);}};
$('bgFile').onchange=async e=>{
  const l=selectedLogo(),file=e.target.files[0];if(!l||!file||busy||uploading)return;
  uploading=true;render();let url;
  try{
    if(!/^image\/(png|jpeg|webp)$/.test(file.type))throw Error('Chọn PNG, JPG hoặc WebP.');
    url=URL.createObjectURL(file);const img=new Image();img.src=url;await img.decode();
    if(l.background)URL.revokeObjectURL(l.background.url);
    l.background={img,url};delete l.bgColor;delete l.avatarPreview;tell('Đã thêm background.');
  }catch(error){if(url)URL.revokeObjectURL(url);tell(error.message);}
  finally{uploading=false;e.target.value='';render();}
};
$('colorBg').onclick=()=>{const l=selectedLogo();if(!l)return;if(l.background)URL.revokeObjectURL(l.background.url);delete l.background;l.bgColor=$('bgColor').value;refreshLogo(l);};
$('clearBg').onclick=()=>{const l=selectedLogo();if(!l)return;if(l.background)URL.revokeObjectURL(l.background.url);delete l.background;delete l.bgColor;refreshLogo(l);};
$('scaleLogo').oninput=()=>{const l=selectedLogo();if(l){l.scale=Number($('scaleLogo').value)/100;refreshLogo(l);}};
$('savePng').onclick=()=>{
  const l=selectedLogo();if(!l||busy||uploading)return;
  $('preview').toBlob(blob=>{
    if(!blob){tell('Không tạo được PNG.');return;}
    const url=URL.createObjectURL(blob),a=document.createElement('a');
    a.href=url;a.download=l.name+'-edited.png';document.body.append(a);a.click();a.remove();
    setTimeout(()=>URL.revokeObjectURL(url),60000);
  },'image/png');
};
syncEditor();
}
