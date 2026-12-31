import {createHash,timingSafeEqual} from 'node:crypto';

const textField=(v,max=200)=>typeof v==='string'?v.trim().slice(0,max):'';
const positiveId=v=>Number.isSafeInteger(v)&&v>0;
const allowedKinds=['projects','collaboration','knowledge','gallery','advertisements'];
const statuses=['pending','approved','rejected'];
const settingsKeys=['home_title','home_intro','announcement','facebook_url','instagram_url','linkedin_url','x_url','youtube_url'];
const defaults={
  home_title:'Reconnect. Collaborate. Give back.',
  home_intro:'A home for the medical graduates of GCMS 2000, wherever life and medicine have taken us.',
  announcement:'',
  facebook_url:'',instagram_url:'',linkedin_url:'',x_url:'',youtube_url:''
};
const string={type:'string'};
const idSchema={type:'integer',minimum:1};
const confirmSchema={type:'boolean',const:true,description:'Explicitly confirm this access or publication change.'};
const obj=(properties,required=[])=>({type:'object',properties,required,additionalProperties:false});
const tool=(name,description,inputSchema,readOnlyHint=false)=>({name,description,inputSchema,annotations:{readOnlyHint,destructiveHint:!readOnlyHint,openWorldHint:false}});
export const mcpTools=[
  tool('site_overview','Read counts of pending members, pending posts and published posts, plus current site content.',obj({}),true),
  tool('list_members','List alumni registration records for the sole website administrator; includes personal details. Limit 100.',obj({status:{type:'string',enum:statuses},limit:{type:'integer',minimum:1,maximum:100}}),true),
  tool('review_member','Approve or reject an alumni registration by numeric ID. Never applies to administrator accounts.',obj({member_id:idSchema,decision:{type:'string',enum:['approved','rejected']},confirm:confirmSchema},['member_id','decision','confirm'])),
  tool('list_content','List submissions, projects, collaboration, knowledge, gallery and adverts, including pending and rejected entries.',obj({status:{type:'string',enum:statuses},kind:{type:'string',enum:allowedKinds},limit:{type:'integer',minimum:1,maximum:100}}),true),
  tool('create_content','Create a new post in one of the five sections. Always creates a pending draft; publication is a separate confirmed action.',obj({kind:{type:'string',enum:allowedKinds},title:string,body:string,url:string},['kind','title','body'])),
  tool('edit_content','Edit title, body or HTTPS media/resource link of an existing post without changing publication status. Edits to approved posts become pending again for review.',obj({post_id:idSchema,title:string,body:string,url:string},['post_id'])),
  tool('review_content','Approve, reject or return a post to pending. Approved content is visible to the relevant audience.',obj({post_id:idSchema,decision:{type:'string',enum:statuses},confirm:confirmSchema},['post_id','decision','confirm'])),
  tool('get_site_settings','Read editable homepage wording and social-media links.',obj({}),true),
  tool('update_site_settings','Edit homepage title, introduction, announcement or social links. Confirm before applying changes to public site copy.',obj({changes:{type:'object',properties:Object.fromEntries(settingsKeys.map(k=>[k,string])),minProperties:1,additionalProperties:false},confirm:confirmSchema},['changes','confirm'])),
  tool('list_replies','Review member comments and replies, optionally filtered to one post.',obj({post_id:idSchema,limit:{type:'integer',minimum:1,maximum:100}}),true),
  tool('delete_reply','Remove a reply that breaches the community rules; requires confirmation and is permanent.',obj({reply_id:idSchema,confirm:confirmSchema},['reply_id','confirm']))
];
const reject=message=>{throw Error(message)};
const audit=async(sql,action,target,details={})=>{await sql('INSERT INTO mcp_audit(action,target,details) VALUES($1,$2,$3)',[action,String(target),JSON.stringify(details)])};
const validUrl=v=>{
 if(v==='')return '';
 try{const u=new URL(v);if(u.protocol==='https:')return u.href}catch{}
 return reject('URL must be HTTPS');
};
const resultContent=x=>({content:[{type:'text',text:JSON.stringify(x)}],isError:false});
export async function executeMcpTool(name,a,sql){
 if(!a||typeof a!=='object'||Array.isArray(a))reject('Tool arguments must be an object');
 const needConfirm=()=>{if(a.confirm!==true)reject('Explicit confirm:true is required')};
 const limit=Number.isSafeInteger(a.limit)?Math.min(Math.max(a.limit,1),100):50;
 switch(name){
 case 'site_overview':{
  const [members,posts,settings]=await Promise.all([
   sql("SELECT status,count(*)::int AS count FROM users WHERE role='member' GROUP BY status"),
   sql('SELECT status,kind,count(*)::int AS count FROM posts GROUP BY status,kind'),
   getSettings(sql)]);
  return {members,posts,settings};
 }
 case 'list_members':{
  if(a.status&&!statuses.includes(a.status))reject('Unknown member status');
  return await sql('SELECT id,name,email,country,specialty,status FROM users WHERE role=$1 AND ($2::text IS NULL OR status=$2) ORDER BY id DESC LIMIT $3',['member',a.status||null,limit]);
 }
 case 'review_member':{
  needConfirm();if(!positiveId(a.member_id)||!['approved','rejected'].includes(a.decision))reject('Invalid review request');
  const rows=await sql("UPDATE users SET status=$1 WHERE id=$2 AND role='member' RETURNING id,name,status",[a.decision,a.member_id]);
  if(!rows.length)reject('Member not found or protected administrator record');
  await audit(sql,'review_member',a.member_id,{status:a.decision});
  return rows[0];
 }
 case 'list_content':{
  if(a.status&&!statuses.includes(a.status))reject('Unknown content status');
  if(a.kind&&!allowedKinds.includes(a.kind))reject('Unknown content type');
  return await sql('SELECT posts.id,posts.kind,posts.title,posts.body,posts.url,posts.status,posts.created,users.name AS author FROM posts JOIN users ON users.id=posts.uid WHERE ($1::text IS NULL OR posts.status=$1) AND ($2::text IS NULL OR posts.kind=$2) ORDER BY posts.id DESC LIMIT $3',[a.status||null,a.kind||null,limit]);
 }
 case 'create_content':{
  if(!allowedKinds.includes(a.kind)||!textField(a.title)||!textField(a.body))reject('Choose a valid section, title and body');
  if((a.title||'').length>200||(a.body||'').length>5000)reject('Title or body too long');
  const author=(await sql("SELECT id FROM users WHERE email=$1 AND role='admin' AND status='approved' LIMIT 1",[process.env.ADMIN_EMAIL?.toLowerCase()]))[0];
  if(!author)reject('Configured administrator account not found');
  const rows=await sql("INSERT INTO posts(uid,kind,title,body,url,status) VALUES($1,$2,$3,$4,$5,'pending') RETURNING id,kind,title,status",[author.id,a.kind,textField(a.title),textField(a.body,5000),validUrl(textField(a.url,2000))]);
  await audit(sql,'create_content',rows[0].id,{kind:a.kind});
  return rows[0];
 }
 case 'edit_content':{
  if(!positiveId(a.post_id))reject('Invalid post ID');
  const current=(await sql('SELECT id,title,body,url,status FROM posts WHERE id=$1',[a.post_id]))[0];
  if(!current)reject('Post not found');
  if(a.title===undefined&&a.body===undefined&&a.url===undefined)reject('Provide a field to edit');
  const title=a.title===undefined?current.title:textField(a.title,200);
  const body=a.body===undefined?current.body:textField(a.body,5000);
  const url=a.url===undefined?current.url:validUrl(textField(a.url,2000));
  if(!title||!body||(a.title||'').length>200||(a.body||'').length>5000)reject('Invalid title or body');
  const rows=await sql("UPDATE posts SET title=$1,body=$2,url=$3,status='pending' WHERE id=$4 RETURNING id,title,status",[title,body,url,a.post_id]);
  await audit(sql,'edit_content',a.post_id);
  return {...rows[0],message:'Edited content returned to pending review; use review_content to publish.'};
 }
 case 'review_content':{
  needConfirm();if(!positiveId(a.post_id)||!statuses.includes(a.decision))reject('Invalid review request');
  const rows=await sql('UPDATE posts SET status=$1 WHERE id=$2 RETURNING id,kind,title,status',[a.decision,a.post_id]);
  if(!rows.length)reject('Post not found');
  await audit(sql,'review_content',a.post_id,{status:a.decision});
  return rows[0];
 }
 case 'get_site_settings':return await getSettings(sql);
 case 'update_site_settings':{
  needConfirm();if(!a.changes||typeof a.changes!=='object'||Array.isArray(a.changes))reject('Provide changes object');
  const updates=Object.entries(a.changes);
  if(!updates.length||updates.some(([k,v])=>!settingsKeys.includes(k)||typeof v!=='string'))reject('Invalid site setting');
  for(const [k,v] of updates){
    if(v.length>1500)reject('Setting too long');
    const value=k.endsWith('_url')?validUrl(v.trim()):v.trim();
    await sql('INSERT INTO site_settings(key,value) VALUES($1,$2) ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value',[k,value]);
  }
  await audit(sql,'update_site_settings','home',{keys:updates.map(x=>x[0])});
  return await getSettings(sql);
 }
 case 'list_replies':{
  if(a.post_id!==undefined&&!positiveId(a.post_id))reject('Invalid post ID');
  return await sql('SELECT replies.id,replies.post,replies.body,replies.created,users.name AS author FROM replies JOIN users ON users.id=replies.uid WHERE ($1::bigint IS NULL OR replies.post=$1) ORDER BY replies.id DESC LIMIT $2',[a.post_id||null,limit]);
 }
 case 'delete_reply':{
  needConfirm();if(!positiveId(a.reply_id))reject('Invalid reply ID');
  const rows=await sql('DELETE FROM replies WHERE id=$1 RETURNING id',[a.reply_id]);
  if(!rows.length)reject('Reply not found');
  await audit(sql,'delete_reply',a.reply_id);
  return {deleted:true,id:a.reply_id};
 }
 default:reject('Unknown tool');
 }
}
export async function getSettings(sql){
 const stored=await sql('SELECT key,value FROM site_settings');
 return {...defaults,...Object.fromEntries(stored.filter(r=>settingsKeys.includes(r.key)).map(r=>[r.key,r.value]))};
}
export function checkMcpKey(authorization){
 const key=process.env.MCP_API_KEY;
 if(!key||key.length<32)return false;
 const supplied=/^Bearer ([A-Za-z0-9._~+/-]+={0,2})$/i.exec(authorization||'')?.[1];
 if(!supplied)return false;
 return timingSafeEqual(createHash('sha256').update(supplied).digest(),createHash('sha256').update(key).digest());
}
export async function handleMcp(req,res,b,sql){
 res.setHeader('Access-Control-Allow-Origin','null');
 res.setHeader('Cache-Control','no-store');
 if(!checkMcpKey(req.headers.authorization)){
   res.writeHead(process.env.MCP_API_KEY?401:503,{'WWW-Authenticate':'Bearer realm="GCMS2000"','Content-Type':'application/json'});
   res.end(JSON.stringify({error:'MCP administrator authorization required'}));
   return;
 }
 if(req.method!=='POST'){res.writeHead(405,{'Allow':'POST'});res.end();return}
 if(b?.jsonrpc!=='2.0'||typeof b.method!=='string'){
   res.writeHead(400,{'Content-Type':'application/json'});
   res.end(JSON.stringify({jsonrpc:'2.0',id:b?.id??null,error:{code:-32600,message:'Invalid MCP request'}}));return;
 }
 if(!Object.prototype.hasOwnProperty.call(b,'id')){res.writeHead(202);res.end();return}
 const answer={jsonrpc:'2.0',id:b.id};
 try{
   if(b.method==='initialize'){
     answer.result={protocolVersion:'2025-11-25',capabilities:{tools:{listChanged:false}},serverInfo:{name:'connect-gcms-2000-admin',version:'1.0.0'}};
   }else if(b.method==='ping'){
     answer.result={};
   }else if(b.method==='tools/list'){
     answer.result={tools:mcpTools};
   }else if(b.method==='tools/call'){
     const name=b.params?.name;
     if(!mcpTools.some(t=>t.name===name))reject('Unknown tool');
     try{answer.result=resultContent(await executeMcpTool(name,b.params?.arguments??{},sql));}
     catch(e){answer.result={content:[{type:'text',text:e.message}],isError:true};}
   }else{
     answer.error={code:-32601,message:'Method not found'};
   }
 }catch(e){answer.error={code:-32603,message:'Server error'};console.error('MCP request failed:',e.message)}
 res.writeHead(200,{'Content-Type':'application/json'});
 res.end(JSON.stringify(answer));
}
