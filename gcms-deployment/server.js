import http from 'node:http';
import {DatabaseSync} from 'node:sqlite';
import {randomBytes,scryptSync,timingSafeEqual,createHash} from 'node:crypto';
import {readFileSync,mkdirSync} from 'node:fs';
import {resolve} from 'node:path';

const dir=process.env.DATA_DIR||'./data';
mkdirSync(dir,{recursive:true});
const db=new DatabaseSync(resolve(dir,'gcms.sqlite'));
db.exec(`PRAGMA journal_mode=WAL;
CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY,name TEXT,email TEXT UNIQUE,password TEXT,country TEXT,specialty TEXT,role TEXT DEFAULT 'member',status TEXT DEFAULT 'pending');
CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY,uid INTEGER,expires INTEGER);
CREATE TABLE IF NOT EXISTS posts(id INTEGER PRIMARY KEY,uid INTEGER,kind TEXT,title TEXT,body TEXT,url TEXT,status TEXT DEFAULT 'pending',created TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS replies(id INTEGER PRIMARY KEY,post INTEGER,uid INTEGER,body TEXT,created TEXT DEFAULT CURRENT_TIMESTAMP);`);
const hash=(p,s=randomBytes(16).toString('hex'))=>s+':'+scryptSync(p,s,64).toString('hex');
const digest=t=>createHash('sha256').update(t).digest('hex');
const safe=u=>({id:u.id,name:u.name,country:u.country,specialty:u.specialty,role:u.role,status:u.status});
if(process.env.ADMIN_EMAIL&&process.env.ADMIN_PASSWORD){
  if(process.env.ADMIN_PASSWORD.length<12)throw Error('Admin password must have at least 12 characters');
  db.prepare("INSERT OR IGNORE INTO users(name,email,password,country,specialty,role,status) VALUES(?,?,?,?,?,'admin','approved')").run('Administrator',process.env.ADMIN_EMAIL.toLowerCase(),hash(process.env.ADMIN_PASSWORD),'','');
}
const kinds=['projects','collaboration','knowledge','gallery','advertisements'];
const limits=new Map();
const fail=(status,message)=>Object.assign(Error(message),{status});
const field=(v,max=200)=>typeof v==='string'?v.trim().slice(0,max):'';
const urlOK=v=>{if(!v)return '';try{const u=new URL(v);if(u.protocol==='https:')return u.href}catch{}throw fail(400,'Use an HTTPS link');};
const server=http.createServer(async(req,res)=>{
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('Referrer-Policy','no-referrer');
  res.setHeader('Content-Security-Policy',"default-src 'self'; img-src 'self' https:; media-src 'self' https:; style-src 'self'; script-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
  const send=(s,x)=>{res.writeHead(s,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(x));};
  try{
    const p=new URL(req.url,'http://localhost').pathname,m=req.method;
    if(!p.startsWith('/api/')){
      const files={'/':'index.html','/app.js':'app.js','/style.css':'style.css','/logo.png':'logo.png'};
      if(!files[p])throw fail(404,'Not found');
      res.setHeader('Content-Type',p.endsWith('.js')?'text/javascript':p.endsWith('.css')?'text/css':p.endsWith('.png')?'image/png':'text/html');
      return res.end(readFileSync(new URL('./public/'+files[p],import.meta.url)));
    }
    if(m!=='GET'&&req.headers.origin&&new URL(req.headers.origin).host!==req.headers.host&&req.headers.origin!==process.env.PUBLIC_ORIGIN)throw fail(403,'Invalid origin');
    let b={};
    if(m!=='GET'){
      let raw='';
      for await(const c of req){raw+=c;if(raw.length>32000)throw fail(413,'Too large');}
      try{b=JSON.parse(raw||'{}')}catch{throw fail(400,'Invalid JSON')}
    }
    const token=(req.headers.cookie||'').match(/(?:^|; )gcms=([a-f0-9]+)/)?.[1];
    const u=token&&db.prepare('SELECT users.* FROM sessions JOIN users ON users.id=sessions.uid WHERE token=? AND expires>?').get(digest(token),Date.now());
    const member=()=>{if(!u||u.status!=='approved')throw fail(403,'Approved membership required');};
    const admin=()=>{member();if(u.role!=='admin')throw fail(403,'Administrator required');};
    if(p==='/api/health')return send(200,{ok:db.prepare('SELECT 1 AS ok').get().ok===1});
    if(p==='/api/me')return send(200,u?safe(u):null);
    if(m==='POST'&&(p==='/api/signup'||p==='/api/login')){
      const key=req.socket.remoteAddress,now=Date.now(),a=limits.get(key)||{n:0,t:now};
      if(now-a.t>600000){a.n=0;a.t=now}
      if(++a.n>30)throw fail(429,'Try again later');
      limits.set(key,a);
      const email=field(b.email).toLowerCase(),pw=field(b.password,256);
      if(p.endsWith('signup')){
        if(!/^\S+@\S+\.\S+$/.test(email)||pw.length<12||!field(b.name))throw fail(400,'Name, email and password of at least 12 characters required');
        try{db.prepare('INSERT INTO users(name,email,password,country,specialty) VALUES(?,?,?,?,?)').run(field(b.name),email,hash(pw),field(b.country),field(b.specialty))}
        catch{throw fail(409,'Unable to register this email')}
        return send(201,{message:'Application submitted for alumni verification.'});
      }
      const user=db.prepare('SELECT * FROM users WHERE email=?').get(email);
      if(!user||!timingSafeEqual(Buffer.from(hash(pw,user.password.split(':')[0])),Buffer.from(user.password)))throw fail(401,'Invalid credentials');
      const t=randomBytes(32).toString('hex');
      db.prepare('INSERT INTO sessions VALUES(?,?,?)').run(digest(t),user.id,now+86400000);
      res.setHeader('Set-Cookie',`gcms=${t}; HttpOnly; SameSite=Lax; Path=/; Max-Age=86400${process.env.NODE_ENV==='production'?'; Secure':''}`);
      return send(200,safe(user));
    }
    if(p==='/api/logout'&&m==='POST'){
      if(token)db.prepare('DELETE FROM sessions WHERE token=?').run(digest(token));
      res.setHeader('Set-Cookie','gcms=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax');
      return send(200,{ok:true});
    }
    if(p==='/api/posts'&&m==='GET')return send(200,db.prepare("SELECT posts.*,users.name FROM posts JOIN users ON users.id=posts.uid WHERE posts.status='approved' AND (posts.kind IN ('gallery','advertisements') OR ?=1) ORDER BY posts.id DESC").all(u?.status==='approved'?1:0));
    if(p==='/api/posts'&&m==='POST'){
      member();
      if(!kinds.includes(b.kind)||!field(b.title)||!field(b.body,5000))throw fail(400,'Complete all required fields');
      db.prepare('INSERT INTO posts(uid,kind,title,body,url) VALUES(?,?,?,?,?)').run(u.id,b.kind,field(b.title),field(b.body,5000),urlOK(b.url));
      return send(201,{message:'Submitted for moderation'});
    }
    if(p==='/api/members'){member();return send(200,db.prepare("SELECT id,name,country,specialty FROM users WHERE status='approved' AND role='member'").all());}
    if(p==='/api/admin'&&m==='GET'){
      admin();
      return send(200,{users:db.prepare('SELECT id,name,email,country,specialty,role,status FROM users').all(),posts:db.prepare('SELECT * FROM posts').all()});
    }
    if(p==='/api/moderate'&&m==='POST'){
      admin();
      if(!['users','posts'].includes(b.table)||!['approved','rejected','pending'].includes(b.status)||!Number.isInteger(b.id))throw fail(400,'Invalid decision');
      db.prepare(`UPDATE ${b.table} SET status=? WHERE id=?${b.table==='users'?" AND role!='admin'":''}`).run(b.status,b.id);
      return send(200,{ok:true});
    }
    if(p==='/api/replies'){
      member();
      if(m==='POST'){
        if(!db.prepare("SELECT id FROM posts WHERE id=? AND status='approved'").get(b.post)||!field(b.body,2000))throw fail(400,'Invalid reply');
        db.prepare('INSERT INTO replies(post,uid,body) VALUES(?,?,?)').run(b.post,u.id,field(b.body,2000));
        return send(201,{ok:true});
      }
      return send(200,db.prepare("SELECT replies.*,users.name FROM replies JOIN users ON users.id=replies.uid JOIN posts ON posts.id=replies.post WHERE posts.status='approved'").all());
    }
    throw fail(404,'Not found');
  }catch(e){if(!e.status)console.error(e.message);send(e.status||500,{message:e.status?e.message:'Server error'});}
});
server.listen(Number(process.env.PORT||5050),'0.0.0.0',()=>console.log('Connect GCMS 2000 running'));
