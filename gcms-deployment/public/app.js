
const main=document.querySelector('#main'), nav=document.querySelector('#nav');
let me=null;
const labels={home:'Home',projects:'Projects',collaboration:'Collaborate',knowledge:'Knowledge hub',members:'Members',gallery:'Gallery',advertisements:'Medical adverts',login:'Sign in',signup:'Join',admin:'Admin',account:'My account'};
const descriptions={projects:'Share ideas for community health, equipment support, outreach and education in Ethiopia.',collaboration:'Find colleagues for mentorship, clinical education, research and professional partnerships.',knowledge:'Exchange learning resources, professional experience and educational opportunities. Never share identifiable patient information.',gallery:'Preserve our shared history through reunion photographs, project updates and videos.',advertisements:'A moderated space for relevant medical companies and professional opportunities. Advertising is not an endorsement.'};
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const api=async(p,b)=>{const r=await fetch('/api/'+p,b===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(b)});const d=await r.json();if(!r.ok)throw Error(d.message);return d};
const link=k=>`<a href="#${k}">${labels[k]}</a>`;
const input=(n,l,t='text',required=true)=>`<label>${l}<input name="${n}" type="${t}" ${required?'required':''}></label>`;
const approved=()=>me?.status==='approved';
const form=(id,fields,button)=>`<form id="${id}">${fields}<button>${button}</button><p role="status"></p></form>`;
function bind(id,fn){const f=document.getElementById(id);if(!f)return;f.onsubmit=async e=>{e.preventDefault();const msg=f.querySelector('[role=status]');try{const d=await fn(Object.fromEntries(new FormData(f)));if(msg)msg.textContent=d?.message||'Saved';}catch(e){if(msg)msg.textContent=e.message;}}}
function menu(){nav.innerHTML=['home','projects','collaboration','knowledge','members','gallery','advertisements',...(me?['account']:['login','signup']),...(me?.role==='admin'?['admin']:[])].map(link).join('')+(me?'<button id="logout">Sign out</button>':'');document.querySelector('#logout')?.addEventListener('click',async()=>{await api('logout',{});me=null;location.hash='home';render()});}
const social={Facebook:'',X:'',Instagram:'',LinkedIn:'',YouTube:''};
document.querySelector('#social').innerHTML=Object.entries(social).map(([k,v])=>v?`<a href="${esc(v)}" rel="noopener noreferrer">${k}</a>`:esc(k)+' (coming soon)').join(' · ');
async function render(){
menu();const page=location.hash.slice(1)||'home';main.innerHTML='<p>Loading…</p>';
try{
if(page==='home'){main.innerHTML=`<section class="hero"><span class="eyebrow">Gondar • Ethiopia • Worldwide</span><h1>Reconnect. Collaborate. Give back.</h1><p>A home for the medical graduates of GCMS 2000, wherever life and medicine have taken us.</p><a class="button" href="#${me?'projects':'signup'}">${me?'Explore projects':'Join the alumni network'}</a></section><h2>Our shared purpose</h2><div class="grid">${Object.entries(descriptions).map(([k,v])=>`<article class="card"><h3>${link(k)}</h3><p>${v}</p></article>`).join('')}</div>`;return}
if(page==='privacy'){main.innerHTML='<h1>Privacy & community standards</h1><p>Membership details are used to verify alumni and facilitate collaboration. Approved members can see names, countries and specialties. Administrators can see registration emails. Gallery and approved advertisements are public. Do not post patient identifiers or images without permission. Contact the network administrator for access or deletion requests.</p><p class="notice">Draft notice: the operator must add contact details, retention policy and applicable legal information before launch.</p>';return}
if(page==='login'||page==='signup'){
main.innerHTML=`<h1>${labels[page]}</h1>${form('auth',(page==='signup'?input('name','Full name')+input('country','Country')+input('specialty','Specialty'):'')+input('email','Email','email')+input('password','Password (at least 12 characters)','password'),labels[page])}`;
bind('auth',async b=>{const d=await api(page,b);if(page==='login'){me=d;location.hash='home';render()}return d});return;
}
if(page==='account'){
if(!me){location.hash='login';return}
main.innerHTML='<h1>My account</h1><p>Signed in as '+esc(me.name)+' · '+esc(me.role)+' · '+esc(me.status)+'</p><h2>Change password</h2>'+form('password',input('currentPassword','Current password','password')+input('newPassword','New password (at least 12 characters)','password'),'Change password');
bind('password',async b=>{const r=await api('change-password',b);me=null;menu();location.hash='login';return r});
return;
}
if(page==='members'){main.innerHTML='<h1>Alumni directory</h1>';if(!approved()){main.innerHTML+='<p>Approved members only.</p>';return}const members=await api('members');main.innerHTML+=`<div class="grid">${members.map(u=>`<article class="card"><h3>${esc(u.name)}</h3><p>${esc(u.specialty)} · ${esc(u.country)}</p></article>`).join('')||'No members yet.'}</div>`;return}
if(page==='admin'){
const d=await api('admin');
main.innerHTML='<h1>Administration</h1><p>Verify alumni and moderate submissions.</p>'+['users','posts'].map(k=>`<h2>${k==='users'?'Membership':'Content'}</h2><div class="grid">${d[k].map(x=>`<article class="card"><h3>${esc(x.name||x.title)}</h3><p>${esc(x.email||x.body)}</p><p>${esc(x.country||x.kind)} · ${esc(x.specialty||'')} · ${esc(x.status)}</p>${x.role==='admin'?'':`<div class="actions">${['approved','rejected','pending'].map(s=>`<button data-table="${k}" data-id="${x.id}" data-status="${s}">${s}</button>`).join('')}</div>`}</article>`).join('')}</div>`).join('');
main.querySelectorAll('button[data-id]').forEach(b=>b.onclick=async()=>{try{await api('moderate',{table:b.dataset.table,id:Number(b.dataset.id),status:b.dataset.status});render()}catch(e){alert(e.message)}});return;
}
if(descriptions[page]){
const posts=(await api('posts')).filter(p=>p.kind===page),replies=approved()?await api('replies'):[];
main.innerHTML=`<h1>${labels[page]}</h1><p>${descriptions[page]}</p>${approved()?form('post',input('title','Title')+'<label>Description<textarea name="body" required></textarea></label>'+input('url','Optional HTTPS resource or media link','url',false),'Submit for review'):'<p class="notice">'+(me?'Your membership is awaiting approval.':'Join or sign in to participate.')+'</p>'}<div class="grid">${posts.map(p=>`<article class="card"><h3>${esc(p.title)}</h3><p class="muted">${esc(p.name)}</p><p>${esc(p.body)}</p>${p.url?(page==='gallery'&&/\.(png|jpe?g|webp)(\?|$)/i.test(p.url)?`<img loading="lazy" src="${esc(p.url)}" alt="${esc(p.title)}">`:page==='gallery'&&/\.mp4(\?|$)/i.test(p.url)?`<video controls preload="none" src="${esc(p.url)}"></video>`:`<a href="${esc(p.url)}" rel="noopener noreferrer">View resource</a>`):''}${approved()?replies.filter(r=>r.post===p.id).map(r=>`<p><strong>${esc(r.name)}</strong>: ${esc(r.body)}</p>`).join('')+form('reply'+p.id,input('body','Reply'),'Send'):''}</article>`).join('')||'<p>No published entries yet.</p>'}</div>`;
bind('post',b=>api('posts',{...b,kind:page}));posts.forEach(p=>bind('reply'+p.id,async b=>{await api('replies',{...b,post:p.id});render()}));return;
}
main.innerHTML='<h1>Page not found</h1>';
}catch(e){main.textContent=e.message;}
}
window.addEventListener('hashchange',render);
api('me').then(u=>{me=u;render()}).catch(e=>main.textContent=e.message);
