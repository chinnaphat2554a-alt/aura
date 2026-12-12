const http=require('http'),fs=require('fs'),path=require('path'),crypto=require('crypto');
const PORT=process.env.PORT||3000,PASS=process.env.ADMIN_PASSWORD;
const SECRET=process.env.SESSION_SECRET||crypto.randomBytes(32).toString('hex');
if(!PASS||PASS.length<8){console.error('ต้องตั้ง ADMIN_PASSWORD (อย่างน้อย 8 ตัวอักษร) ก่อนเริ่มเซิร์ฟเวอร์');process.exit(1)}
const FILE=process.env.DATA_FILE||path.join(__dirname,'data.json');
let db={bookings:[],chat:[],seq:0};try{db=JSON.parse(fs.readFileSync(FILE,'utf8'))}catch{}
const save=()=>{fs.writeFileSync(FILE+'.tmp',JSON.stringify(db));fs.renameSync(FILE+'.tmp',FILE)};
const TIMES=['10:00','11:00','12:00','13:00','14:00','15:00','16:00','17:00','18:00'];
const SERVICES=['ปรึกษาปัญหาผิวหน้า','รักษาสิว / หลุมสิว','ฝ้า กระ','หน้าใส','ริ้วรอย','อื่น ๆ'];
const GRACE=30*60000,slotMs=b=>Date.parse(b.date+'T'+b.time+':00+07:00');
function sweep(){let ch=0;const n=Date.now();for(const b of db.bookings)if(!b.status&&n>slotMs(b)+GRACE){b.status='noshow';ch=1}
 const k=db.bookings.filter(b=>n-slotMs(b)<60*864e5);if(k.length!==db.bookings.length){db.bookings=k;ch=1}if(ch)save()}
setInterval(sweep,60000);sweep();
const bkk=()=>new Date(Date.now()+7*36e5).toISOString(); // เวลาไทย
const send=(res,code,obj,h={})=>{res.writeHead(code,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store',...h});res.end(JSON.stringify(obj))};
const readBody=req=>new Promise((ok,no)=>{let b='';req.on('data',c=>{b+=c;if(b.length>10000){no(new Error('big'));req.destroy()}});req.on('end',()=>{try{ok(JSON.parse(b||'{}'))}catch{no(new Error('bad'))}})});
const hits=new Map();
function limited(ip,key,max,ms){const k=ip+key,n=Date.now(),a=(hits.get(k)||[]).filter(t=>n-t<ms);a.push(n);hits.set(k,a);return a.length>max}
const sign=v=>crypto.createHmac('sha256',SECRET).update(v).digest('hex');
const sha=s=>crypto.createHash('sha256').update(s).digest();
function isAdmin(req){const m=/(?:^|; )adm=(\d+)\.([a-f0-9]{64})/.exec(req.headers.cookie||'');if(!m||+m[1]<Date.now())return false;
 return crypto.timingSafeEqual(Buffer.from(sign(m[1])),Buffer.from(m[2]))}
const clean=(s,n)=>String(s||'').replace(/[\u0000-\u001f]/g,' ').trim().slice(0,n);
const mime={'.html':'text/html; charset=utf-8','.css':'text/css','.js':'text/javascript','.jpg':'image/jpeg','.png':'image/png','.svg':'image/svg+xml'};
http.createServer(async(req,res)=>{
 const ip=req.headers['x-forwarded-for']?.split(',')[0].trim()||req.socket.remoteAddress,u=new URL(req.url,'http://x'),p=u.pathname;
 try{
 if(p.startsWith('/api/')){
  if(req.method==='POST'&&limited(ip,'post',30,60000))return send(res,429,{error:'ส่งถี่เกินไป ลองใหม่อีกครั้ง'});
  if(p==='/api/slots'){const d=u.searchParams.get('date');return send(res,200,{taken:db.bookings.filter(b=>b.date===d&&b.status!=='noshow').map(b=>b.time)})}
  if(p==='/api/book'&&req.method==='POST'){
   const b=await readBody(req),name=clean(b.name,60),phone=clean(b.phone,15),note=clean(b.note,300);
   if(!name||!/^[0-9+\-\s]{9,15}$/.test(phone)||!SERVICES.includes(b.service)||!TIMES.includes(b.time)||!/^\d{4}-\d\d-\d\d$/.test(b.date)||isNaN(Date.parse(b.date)))return send(res,400,{error:'ข้อมูลไม่ถูกต้อง'});
   const now=bkk(),today=now.slice(0,10);
   if(b.date<today||(b.date===today&&+b.time.slice(0,2)<=+now.slice(11,13)))return send(res,400,{error:'เลือกเวลาที่ผ่านมาแล้วไม่ได้'});
   if(db.bookings.some(x=>x.date===b.date&&x.time===b.time&&x.status!=='noshow'))return send(res,409,{error:'ช่วงเวลานี้ถูกจองแล้ว'});
   if(db.bookings.filter(x=>x.phone===phone&&x.date>=today&&!x.status).length>=3)return send(res,400,{error:'จองล่วงหน้าได้ไม่เกิน 3 คิวต่อเบอร์'});
   const code=crypto.randomBytes(3).toString('hex').toUpperCase();
   db.bookings.push({id:++db.seq,name,phone,service:b.service,date:b.date,time:b.time,note,code,created:Date.now()});save();
   return send(res,200,{code})}
  if(p==='/api/cancel'&&req.method==='POST'){
   const b=await readBody(req),i=db.bookings.findIndex(x=>x.code===clean(b.code,10).toUpperCase()&&x.phone===clean(b.phone,15));
   if(i<0)return send(res,404,{error:'ไม่พบการจอง ตรวจสอบเบอร์โทรและรหัสจองอีกครั้ง'});
   db.bookings.splice(i,1);save();return send(res,200,{ok:1})}
  if(p==='/api/chat'&&req.method==='GET')return send(res,200,{messages:db.chat.slice(-100)});
  if(p==='/api/chat'&&req.method==='POST'){
   const b=await readBody(req),text=clean(b.text,400);if(!text)return send(res,400,{error:'ข้อความว่าง'});
   if(limited(ip,'chat',8,30000))return send(res,429,{error:'ส่งข้อความถี่เกินไป'});
   db.chat.push({id:++db.seq,name:clean(b.name,30)||'ลูกค้า',text,owner:isAdmin(req),t:Date.now()});if(db.chat.length>500)db.chat.shift();save();return send(res,200,{ok:1})}
  if(p==='/api/admin/login'&&req.method==='POST'){
   if(limited(ip,'login',5,10*60000))return send(res,429,{error:'ลองผิดหลายครั้ง รอ 10 นาที'});
   const b=await readBody(req);if(!crypto.timingSafeEqual(sha(String(b.password||'')),sha(PASS)))return send(res,401,{error:'รหัสผ่านไม่ถูกต้อง'});
   const exp=String(Date.now()+12*36e5),sec=req.headers['x-forwarded-proto']==='https'?'; Secure':'';
   return send(res,200,{ok:1},{'Set-Cookie':`adm=${exp}.${sign(exp)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=43200${sec}`})}
  if(p.startsWith('/api/admin/')){
   if(!isAdmin(req))return send(res,401,{error:'ต้องเข้าสู่ระบบแอดมิน'});
   if(p==='/api/admin/logout')return send(res,200,{ok:1},{'Set-Cookie':'adm=; HttpOnly; Path=/; Max-Age=0'});
   if(p==='/api/admin/bookings')return send(res,200,{bookings:[...db.bookings].sort((a,b)=>(a.date+a.time).localeCompare(b.date+b.time))});
   const b=await readBody(req);
   if(p==='/api/admin/arrived'){const x=db.bookings.find(y=>y.id===b.id);if(x&&!x.status){x.status='arrived';save()}return send(res,200,{ok:1})}
   if(p==='/api/admin/cancel'){db.bookings=db.bookings.filter(x=>x.id!==b.id);save();return send(res,200,{ok:1})}
   if(p==='/api/admin/chat-delete'){db.chat=db.chat.filter(x=>x.id!==b.id);save();return send(res,200,{ok:1})}}
  return send(res,404,{error:'not found'})}
 let f=p==='/'?'/index.html':p==='/admin'?'/admin.html':p;
 const full=path.join(__dirname,'public',path.normalize(f));
 if(!full.startsWith(path.join(__dirname,'public')))return send(res,403,{});
 fs.readFile(full,(e,d)=>{if(e)return send(res,404,{error:'not found'});res.writeHead(200,{'Content-Type':mime[path.extname(full)]||'application/octet-stream','X-Content-Type-Options':'nosniff'});res.end(d)})
 }catch(e){send(res,400,{error:'คำขอไม่ถูกต้อง'})}
}).listen(PORT,()=>console.log('เปิดที่ http://localhost:'+PORT));
