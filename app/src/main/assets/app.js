'use strict';
const $=id=>document.getElementById(id);
const DB_NAME='AlazziInvoiceDB',DB_VERSION=2;
let db, currentInvoiceId=null, lineSeq=0;
const stores=['invoices','customers','suppliers','products','notes','ledger','stockMovements'];
function openDB(){return new Promise((resolve,reject)=>{const req=indexedDB.open(DB_NAME,DB_VERSION);req.onupgradeneeded=()=>{const d=req.result;for(const name of stores)if(!d.objectStoreNames.contains(name)){const s=d.createObjectStore(name,{keyPath:'id',autoIncrement:true});s.createIndex('date','date',{unique:false});if(name==='ledger'){s.createIndex('partyKey','partyKey',{unique:false});s.createIndex('sourceInvoiceId','sourceInvoiceId',{unique:false})}if(name==='stockMovements'){s.createIndex('productId','productId',{unique:false})}}};req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error)})}
function tx(store,mode='readonly'){return db.transaction(store,mode).objectStore(store)}
function all(store){return new Promise((resolve,reject)=>{const r=tx(store).getAll();r.onsuccess=()=>resolve(r.result||[]);r.onerror=()=>reject(r.error)})}
function put(store,obj){return new Promise((resolve,reject)=>{const r=tx(store,'readwrite').put(obj);r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error)})}
function add(store,obj){return new Promise((resolve,reject)=>{const r=tx(store,'readwrite').add(obj);r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error)})}
function del(store,id){return new Promise((resolve,reject)=>{const r=tx(store,'readwrite').delete(id);r.onsuccess=()=>resolve();r.onerror=()=>reject(r.error)})}
function clear(store){return new Promise((resolve,reject)=>{const r=tx(store,'readwrite').clear();r.onsuccess=()=>resolve();r.onerror=()=>reject(r.error)})}
function safe(s){return String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
function num(n){return new Intl.NumberFormat('en-US',{maximumFractionDigits:2}).format(Number(n)||0)}
function partyKey(kind,name){return kind+':'+String(name||'').trim().toLocaleLowerCase()}
async function partyBalance(kind,name){const a=await all('ledger');return a.filter(x=>x.partyKey===partyKey(kind,name)).reduce((v,x)=>v+(Number(x.debit)||0)-(Number(x.credit)||0),0)}
async function savePayment(kind,nameId,amountId,noteId){const name=$(nameId).value.trim(),amount=Number($(amountId).value);if(!name||!Number.isFinite(amount)||amount<=0)return say('أدخل الاسم والمبلغ الصحيح');await add('ledger',{partyKind:kind,partyName:name,partyKey:partyKey(kind,name),date:today(),debit:kind==='suppliers'?amount:0,credit:kind==='customers'?amount:0,kind:'payment',note:$(noteId).value.trim(),createdAt:Date.now()});$(amountId).value='';$(noteId).value='';await renderParty(kind);say('تم تسجيل السداد في الحساب')}
async function ledgerSummary(kind,name){const a=(await all('ledger')).filter(x=>x.partyKey===partyKey(kind,name)).sort((x,y)=>(y.createdAt||0)-(x.createdAt||0));const debit=a.reduce((v,x)=>v+(Number(x.debit)||0),0),credit=a.reduce((v,x)=>v+(Number(x.credit)||0),0);return {balance:debit-credit,debit,credit,rows:a}}

function say(t){const el=$('toast');el.textContent=t;el.classList.add('show');setTimeout(()=>el.classList.remove('show'),1900)}
function today(){const d=new Date();return new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,10)}
function page(id){document.querySelectorAll('.page').forEach(x=>x.classList.add('hidden'));$(id).classList.remove('hidden');if(id==='invoices')renderInvoices();if(id==='customers')renderParty('customers');if(id==='suppliers')renderParty('suppliers');if(id==='products'){renderProducts();renderStockMovements();}if(id==='notes')renderNotes()}
document.querySelectorAll('[data-page]').forEach(b=>b.addEventListener('click',()=>page(b.dataset.page)));
function makeLine(item={}){const tr=document.createElement('tr');tr.dataset.key=String(++lineSeq);tr.innerHTML='<td><input class="line-name" list="productOptions" placeholder="اسم الصنف"></td><td><input class="line-qty" type="number" min="0" step="any" value="1"></td><td><input class="line-total" type="number" min="0" step="any" value="0"></td><td class="screen-only"><button class="danger line-delete" type="button">×</button></td>';tr.querySelector('.line-name').value=item.name||'';tr.querySelector('.line-qty').value=item.qty??1;tr.querySelector('.line-total').value=item.total??0;tr.querySelectorAll('input').forEach(x=>x.addEventListener('input',calculate));tr.querySelector('.line-delete').onclick=()=>{tr.remove();calculate()};$('invoiceLines').appendChild(tr);calculate()}
function lines(){return [...$('invoiceLines').querySelectorAll('tr')].map(r=>({name:r.querySelector('.line-name').value.trim(),qty:Number(r.querySelector('.line-qty').value)||0,total:Number(r.querySelector('.line-total').value)||0})).filter(x=>x.name||x.total)}
function calculate(){const total=lines().reduce((a,x)=>a+x.total,0);$('total').textContent=num(total);$('due').textContent=num(total-(Number($('paid').value)||0))}
function resetInvoice(){currentInvoiceId=null;$('invoiceNo').value='';$('invoiceDate').value=today();$('invoiceType').value='بيع';$('invoiceParty').value='';$('paid').value='0';$('invoiceNote').value='';$('invoiceLines').innerHTML='';makeLine();nextNumber()}
async function nextNumber(){const a=await all('invoices');$('invoiceNo').value=String(Math.max(0,...a.map(x=>Number(x.number)||0))+1).padStart(4,'0')}

function commitInvoice(inv){
 return new Promise((resolve,reject)=>{
  const names=['invoices','products','ledger','stockMovements'];
  const t=db.transaction(names,'readwrite');
  const os=Object.fromEntries(names.map(n=>[n,t.objectStore(n)]));
  let remaining=names.length, snapshots={};
  let resultId=inv.id||null, failure=null;
  const fail=e=>{failure=e;try{t.abort()}catch(_){}};
  t.oncomplete=()=>failure?reject(failure):resolve(resultId);
  t.onerror=()=>reject(failure||t.error||new Error('invoice transaction failed'));
  t.onabort=()=>reject(failure||t.error||new Error('invoice transaction aborted'));
  for(const n of names){const q=os[n].getAll();q.onsuccess=()=>{snapshots[n]=q.result||[];if(--remaining===0)apply()};q.onerror=()=>fail(q.error)}
  function apply(){
   try{
    const old=resultId?snapshots.invoices.find(x=>x.id===resultId):null;
    const stockById=new Map(snapshots.products.map(p=>[p.id,{...p}]));
    const oldMoves=snapshots.stockMovements.filter(m=>m.sourceInvoiceId===resultId&&m.kind==='invoice'&&!m.reversedAt);
    const adjustments=[];
    for(const m of oldMoves){const p=stockById.get(m.productId);if(p){p.stock=(Number(p.stock)||0)-(Number(m.delta)||0);os.stockMovements.put({...m,reversedAt:Date.now()});adjustments.push({...m,id:undefined,delta:-(Number(m.delta)||0),kind:'invoice_reversal',date:inv.date,reversesMovementId:m.id,createdAt:Date.now()})}}
    const type=inv.type==='شراء'?'شراء':'بيع';
    for(const line of inv.lines){
     const p=snapshots.products.find(x=>String(x.name||'').trim().toLocaleLowerCase()===String(line.name||'').trim().toLocaleLowerCase());
     if(!p)continue;
     const live=stockById.get(p.id);const delta=(type==='شراء'?1:-1)*(Number(line.qty)||0);
     live.stock=(Number(live.stock)||0)+delta;
     adjustments.push({productId:p.id,productName:p.name,delta,sourceInvoiceId:resultId,kind:'invoice',date:inv.date,createdAt:Date.now()});
    }
    for(const p of stockById.values())if((Number(p.stock)||0)<0)throw new Error('stock_negative');
    if(old){
     for(const x of snapshots.ledger.filter(x=>x.sourceInvoiceId===resultId&&x.kind==='invoice'&&!x.reversedAt)){
      os.ledger.put({...x,reversedAt:Date.now()});
      os.ledger.add({partyKind:x.partyKind,partyName:x.partyName,partyKey:x.partyKey,date:inv.date,debit:Number(x.credit)||0,credit:Number(x.debit)||0,kind:'invoice_reversal',sourceInvoiceId:resultId,reversesEntryId:x.id,note:'عكس أثر تعديل الفاتورة',createdAt:Date.now()});
     }
    }
    const saveLedger=id=>{
     if(inv.party){
      const kind=type==='شراء'?'suppliers':'customers', key=partyKey(kind,inv.party);
      os.ledger.add({partyKind:kind,partyName:inv.party,partyKey:key,date:inv.date,debit:type==='شراء'?0:inv.total,credit:type==='شراء'?inv.total:0,kind:'invoice',sourceInvoiceId:id,note:type+' رقم '+inv.number,createdAt:Date.now()});
      if(inv.paid>0)os.ledger.add({partyKind:kind,partyName:inv.party,partyKey:key,date:inv.date,debit:type==='شراء'?inv.paid:0,credit:type==='شراء'?0:inv.paid,kind:'invoice',sourceInvoiceId:id,note:'المدفوع في الفاتورة رقم '+inv.number,createdAt:Date.now()});
     }
     for(const m of adjustments){m.sourceInvoiceId=id;os.stockMovements.add(m)}
     for(const p of stockById.values())os.products.put(p);
    };
    if(resultId){os.invoices.put(inv);saveLedger(resultId)}
    else{const q=os.invoices.add(inv);q.onsuccess=()=>{resultId=q.result;saveLedger(resultId)};q.onerror=()=>fail(q.error)}
   }catch(e){fail(e)}
  }
 });
}
function deleteInvoiceWithReversal(id){
 return new Promise((resolve,reject)=>{
  const names=['invoices','products','ledger','stockMovements'],t=db.transaction(names,'readwrite');
  const os=Object.fromEntries(names.map(n=>[n,t.objectStore(n)]));let remaining=names.length,s={},failure=null;
  const fail=e=>{failure=e;try{t.abort()}catch(_){}};
  t.oncomplete=()=>failure?reject(failure):resolve();t.onerror=()=>reject(failure||t.error);t.onabort=()=>reject(failure||t.error);
  for(const n of names){const q=os[n].getAll();q.onsuccess=()=>{s[n]=q.result||[];if(--remaining===0)apply()};q.onerror=()=>fail(q.error)}
  function apply(){try{
   const inv=s.invoices.find(x=>x.id===id);if(!inv)throw new Error('invoice_missing');
   const products=new Map(s.products.map(p=>[p.id,{...p}]));
   for(const m of s.stockMovements.filter(x=>x.sourceInvoiceId===id&&x.kind==='invoice'&&!x.reversedAt)){
    os.stockMovements.put({...m,reversedAt:Date.now()});
    const p=products.get(m.productId);if(p)p.stock=(Number(p.stock)||0)-(Number(m.delta)||0);
    os.stockMovements.add({...m,id:undefined,delta:-(Number(m.delta)||0),kind:'invoice_reversal',date:today(),reversesMovementId:m.id,createdAt:Date.now()});
   }
   for(const p of products.values()){if((Number(p.stock)||0)<0)throw new Error('stock_negative');os.products.put(p)}
   for(const x of s.ledger.filter(x=>x.sourceInvoiceId===id&&x.kind==='invoice'&&!x.reversedAt)){
    os.ledger.put({...x,reversedAt:Date.now()});
    os.ledger.add({partyKind:x.partyKind,partyName:x.partyName,partyKey:x.partyKey,date:today(),debit:Number(x.credit)||0,credit:Number(x.debit)||0,kind:'invoice_reversal',sourceInvoiceId:id,reversesEntryId:x.id,note:'عكس أثر حذف الفاتورة '+inv.number,createdAt:Date.now()});}
   os.invoices.delete(id);
  }catch(e){fail(e)}}
 });
}

async function saveInvoice(){try{const rows=lines();if(!rows.length){say('أدخل صنفاً واحداً على الأقل');return}if(rows.some(x=>!x.name||!Number.isFinite(x.qty)||x.qty<=0||!Number.isFinite(x.total)||x.total<0)){say('تحقق من اسم الصنف والكمية والإجمالي');return}const total=rows.reduce((a,x)=>a+x.total,0),paid=Number($('paid').value)||0;if(paid<0||paid>total){say('المبلغ المدفوع يجب ألا يتجاوز إجمالي الفاتورة');return}const inv={id:currentInvoiceId||undefined,number:$('invoiceNo').value,date:$('invoiceDate').value,type:$('invoiceType').value,party:$('invoiceParty').value.trim(),paid,note:$('invoiceNote').value,lines:rows,total,updatedAt:Date.now()};if(!currentInvoiceId)inv.createdAt=Date.now();currentInvoiceId=await commitInvoice(inv);say('تم حفظ الفاتورة وترحيل أثرها المالي والمخزني');}catch(e){say(e&&e.message==='stock_negative'?'لا يمكن حفظ الفاتورة: رصيد أحد الأصناف سيصبح سالباً': 'تعذر حفظ الفاتورة؛ لم تُعتمد التغييرات')}}
async function renderInvoices(){const q=$('invoiceSearch').value.trim().toLowerCase();const a=(await all('invoices')).sort((x,y)=>(y.createdAt||0)-(x.createdAt||0)).filter(x=>(x.number+' '+x.party).toLowerCase().includes(q));$('invoiceList').innerHTML=a.map(x=>'<div class="record"><div><b>'+safe(x.type)+' #'+safe(x.number)+'</b><small>'+safe(x.date)+' · '+safe(x.party||'بدون اسم')+' · '+num(x.total)+'</small></div><div class="record-actions"><button data-open="'+x.id+'">فتح</button><button class="danger" data-delete="'+x.id+'">حذف</button></div></div>').join('')||'<p>لا توجد فواتير محفوظة.</p>'; $('invoiceList').querySelectorAll('[data-open]').forEach(b=>b.onclick=()=>loadInvoice(Number(b.dataset.open)));$('invoiceList').querySelectorAll('[data-delete]').forEach(b=>b.onclick=async()=>{if(confirm('حذف هذه الفاتورة وعكس أثرها المالي والمخزني؟')){try{await deleteInvoiceWithReversal(Number(b.dataset.delete));renderInvoices();say('تم حذف الفاتورة وعكس أثرها')}catch(e){say(e&&e.message==='stock_negative'?'تعذر الحذف بسبب تعارض رصيد المخزون':'تعذر حذف الفاتورة؛ لم تُعتمد التغييرات')}}})}
async function loadInvoice(id){const a=await all('invoices'),x=a.find(v=>v.id===id);if(!x)return;currentInvoiceId=x.id;$('invoiceNo').value=x.number;$('invoiceDate').value=x.date;$('invoiceType').value=x.type;$('invoiceParty').value=x.party;$('paid').value=x.paid;$('invoiceNote').value=x.note||'';$('invoiceLines').innerHTML='';x.lines.forEach(makeLine);page('invoice')}
async function saveParty(kind,nameId,phoneId){const name=$(nameId).value.trim();if(!name)return say('اكتب الاسم أولاً');await add(kind,{name,phone:$(phoneId).value.trim(),createdAt:Date.now()});$(nameId).value='';$(phoneId).value='';renderParty(kind);await partyOptions();say('تم الحفظ')}
async function renderParty(kind){const id=kind==='customers'?'customerList':'supplierList';const a=(await all(kind)).sort((x,y)=>y.id-x.id);const rows=await Promise.all(a.map(async x=>{const s=await ledgerSummary(kind,x.name);return '<div class="record"><span>'+safe(x.name)+'<small>'+safe(x.phone||'')+' · إجمالي المدين '+num(s.debit)+' · المسدد '+num(s.credit)+' · الرصيد '+num(s.balance)+'</small></span><div class="record-actions"><button data-statement="'+x.id+'">كشف</button><button class="danger" data-del="'+x.id+'">حذف</button></div></div>'}));$(id).innerHTML=rows.join('')||'<p>لا توجد بيانات.</p>';$(id).querySelectorAll('[data-statement]').forEach(b=>b.onclick=async()=>{const p=a.find(x=>x.id===Number(b.dataset.statement));const s=await ledgerSummary(kind,p.name);alert('كشف حساب: '+p.name+'\\nإجمالي المدين: '+num(s.debit)+'\\nالمسدد: '+num(s.credit)+'\\nالرصيد: '+num(s.balance)+'\\n\\n'+s.rows.map(x=>x.date+' | '+(x.kind||'حركة')+' | مدين '+num(x.debit)+' | دائن '+num(x.credit)+' | '+(x.note||'')).join('\\n'))});$(id).querySelectorAll('[data-del]').forEach(b=>b.onclick=async()=>{if(confirm('حذف السجل؟ لن تُحذف حركاته المالية')){await del(kind,Number(b.dataset.del));renderParty(kind);partyOptions()}})}
async function partyOptions(){const a=[...(await all('customers')),...(await all('suppliers'))];$('parties').innerHTML=a.map(x=>'<option value="'+safe(x.name)+'"></option>').join('')}
async function saveProduct(){const name=$('productName').value.trim();if(!name)return say('اكتب اسم الصنف');await add('products',{name,barcode:$('productBarcode').value.trim(),price:Number($('productPrice').value)||0,stock:Number($('productStock').value)||0});['productName','productBarcode','productPrice','productStock'].forEach(id=>$(id).value='');renderProducts();productOptions();say('تم حفظ الصنف')}
async function productOptions(){const a=await all('products');let dl=$('productOptions');if(!dl){dl=document.createElement('datalist');dl.id='productOptions';document.body.appendChild(dl)}dl.innerHTML=a.map(x=>'<option value="'+safe(x.name)+'"></option>').join('')}
async function renderProducts(){const a=await all('products');$('productList').innerHTML=a.map(x=>'<div class="record"><span>'+safe(x.name)+'<small>باركود: '+safe(x.barcode||'—')+' · السعر: '+num(x.price)+' · الرصيد: '+num(x.stock)+'</small></span><div class="record-actions"><button data-edit="'+x.id+'">تعديل</button><button class="danger" data-del="'+x.id+'">حذف</button></div></div>').join('')||'<p>لا توجد أصناف.</p>'; $('productList').querySelectorAll('[data-edit]').forEach(b=>b.onclick=async()=>{const p=(await all('products')).find(x=>x.id===Number(b.dataset.edit));if(!p)return;const name=prompt('اسم الصنف',p.name);if(name===null)return;const price=prompt('السعر',p.price);if(price===null)return;await put('products',{...p,name:name.trim(),price:Number(price)||0});renderProducts();productOptions()});$('productList').querySelectorAll('[data-del]').forEach(b=>b.onclick=async()=>{if(confirm('حذف الصنف؟')){await del('products',Number(b.dataset.del));renderProducts();productOptions()}})}

async function scanInvoiceBarcode(){
 const code=$('invoiceBarcode').value.trim();$('invoiceBarcode').value='';
 if(!code)return;
 const p=(await all('products')).find(x=>String(x.barcode||'').trim()===code);
 if(!p)return say('الباركود غير مسجل؛ أضف الصنف والباركود أولاً');
 let row=[...$('invoiceLines').querySelectorAll('tr')].find(r=>!r.querySelector('.line-name').value.trim());
 if(!row){makeLine();row=$('invoiceLines').lastElementChild}
 row.querySelector('.line-name').value=p.name;
 row.querySelector('.line-qty').value=1;
 row.querySelector('.line-total').value=Number(p.price)||0;
 calculate();say('تمت إضافة '+p.name);
}
async function renderStockMovements(){
 const el=$('stockMovementList');if(!el)return;
 const a=(await all('stockMovements')).sort((x,y)=>(y.createdAt||0)-(x.createdAt||0));
 el.innerHTML=a.map(x=>'<div class="record"><span>'+safe(x.productName||'صنف')+'<small>'+safe(x.date||'')+' · '+(Number(x.delta)>0?'وارد':'صادر')+' · '+num(Math.abs(Number(x.delta)||0))+' · '+safe(x.kind||'')+'</small></span><b>'+((Number(x.delta)>0?'+':'')+num(x.delta))+'</b></div>').join('')||'<p>لا توجد حركات مخزون مسجلة.</p>';
}

async function addNote(){const name=$('noteName').value.trim(),body=$('noteBody').value.trim();if(!name&&!body)return say('اكتب الملاحظة');await add('notes',{qty:$('noteQty').value,item:name,body,date:today(),createdAt:Date.now()});['noteQty','noteName','noteBody'].forEach(id=>$(id).value='');renderNotes()}
async function renderNotes(){const a=(await all('notes')).sort((x,y)=>y.id-x.id);$('noteList').innerHTML=a.map(x=>'<div class="record"><span>'+safe(x.qty)+' · '+safe(x.item)+'<small>'+safe(x.date)+' '+safe(x.body||'')+'</small></span><button class="danger" data-del="'+x.id+'">حذف</button></div>').join('')||'<p>الدفتر فارغ.</p>';$('noteList').querySelectorAll('[data-del]').forEach(b=>b.onclick=async()=>{if(confirm('حذف الملاحظة؟')){await del('notes',Number(b.dataset.del));renderNotes()}})}
async function exportBackup(){const data={schema:1,exportedAt:new Date().toISOString()};for(const s of stores)data[s]=await all(s);const blob=new Blob([JSON.stringify(data,null,2)],{type:'application/json'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='alazzi-backup-'+today()+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)}
async function restoreBackup(file){
 if(!file)return;
 try{
  const d=JSON.parse(await file.text());
  if(!d||d.schema!==1||!['invoices','customers','suppliers','products','notes'].every(s=>Array.isArray(d[s])))throw Error('invalid backup');
  for(const s of stores)if(!Array.isArray(d[s]))d[s]=[];
  for(const s of stores)for(const item of d[s]){
   if(!item||typeof item!=='object'||Array.isArray(item))throw Error('invalid record');
   if(item.id!==undefined&&(!Number.isInteger(Number(item.id))||Number(item.id)<1))throw Error('invalid id');
  }
  await new Promise((resolve,reject)=>{
   const t=db.transaction(stores,'readwrite');
   t.oncomplete=resolve;t.onerror=()=>reject(t.error);t.onabort=()=>reject(t.error||new Error('restore aborted'));
   for(const s of stores){const os=t.objectStore(s);os.clear();for(const item of d[s])os.put(item)}
  });
  await partyOptions();await productOptions();await renderInvoices();await renderParty('customers');await renderParty('suppliers');await renderProducts();await renderNotes();
  say('تمت الاستعادة بأمان');
 }catch(e){say('لم تتم الاستعادة؛ بيانات الجهاز لم تُستبدل. تحقق من ملف النسخة')}
}
async function clearAll(){if(!confirm('سيتم حذف جميع بيانات التطبيق نهائياً. هل تريد المتابعة؟'))return;for(const s of stores)await clear(s);resetInvoice();say('تم حذف جميع البيانات')}
$('addLine').onclick=()=>makeLine();$('saveInvoice').onclick=saveInvoice;$('printInvoice').onclick=()=>{if(window.AlazziNative&&typeof window.AlazziNative.printInvoice==='function')window.AlazziNative.printInvoice();else window.print()};$('resetInvoice').onclick=resetInvoice;$('paid').oninput=calculate;$('invoiceSearch').oninput=renderInvoices;
$('addCustomer').onclick=()=>saveParty('customers','customerName','customerPhone');$('addSupplier').onclick=()=>saveParty('suppliers','supplierName','supplierPhone');$('customerPayment').onclick=()=>savePayment('customers','customerPaymentName','customerPaymentAmount','customerPaymentNote');$('supplierPayment').onclick=()=>savePayment('suppliers','supplierPaymentName','supplierPaymentAmount','supplierPaymentNote');$('addProduct').onclick=saveProduct;$('addNote').onclick=addNote;$('invoiceBarcode').addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();scanInvoiceBarcode()}});
$('exportBackup').onclick=exportBackup;$('chooseRestore').onclick=()=>$('restoreInput').click();$('restoreInput').onchange=e=>restoreBackup(e.target.files[0]);$('clearData').onclick=clearAll;
document.addEventListener('keydown',e=>{if(e.key==='Enter'&&e.target.matches('#invoice input')){const a=[...document.querySelectorAll('#invoice input')],i=a.indexOf(e.target);if(i>=0&&a[i+1]){e.preventDefault();a[i+1].focus()}}});
(async()=>{try{db=await openDB();resetInvoice();await partyOptions();await productOptions()}catch(e){say('تعذر فتح قاعدة البيانات المحلية')}})();
