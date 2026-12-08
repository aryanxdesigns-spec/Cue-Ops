const API_BASE=(window.CUEOPS_API_BASE||"").replace(/\/+$/,"");
const tokenKey="cueops_platform_token";
const $=id=>document.getElementById(id);
let token=sessionStorage.getItem(tokenKey)||"";
const esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
function message(id,text,error=false){$(id).innerHTML=`<div class="msg ${error?"error":""}">${esc(text)}</div>`;}
async function request(path,options={}){
  if(!API_BASE) throw new Error("Set the API URL in admin.js before deploying this portal.");
  const headers={"Content-Type":"application/json",...(options.headers||{})};
  if(token)headers.Authorization=`Bearer ${token}`;
  const response=await fetch(`${API_BASE}${path}`,{...options,headers});
  const body=await response.json().catch(()=>({}));
  if(!response.ok)throw new Error(body.detail||`Request failed (${response.status})`);
  return body;
}
function showDashboard(){ $("login").classList.add("hidden");$("dashboard").classList.remove("hidden");loadClubs();}
function showLogin(){ $("dashboard").classList.add("hidden");$("login").classList.remove("hidden");}
$("loginForm").addEventListener("submit",async e=>{
  e.preventDefault();const btn=e.submitter;btn.disabled=true;
  try{const result=await request("/api/auth/super-admin/login",{method:"POST",body:JSON.stringify({email:$("email").value,password:$("password").value})});token=result.access_token;sessionStorage.setItem(tokenKey,token);message("loginMsg","Signed in.");showDashboard();}
  catch(err){message("loginMsg",err.message,true);}finally{btn.disabled=false;}
});
$("createForm").addEventListener("submit",async e=>{
  e.preventDefault();const btn=e.submitter;btn.disabled=true;
  const body={club_name:$("clubName").value,owner_name:$("ownerName").value,owner_email:$("ownerEmail").value,owner_password:$("ownerPassword").value,trial_days:Number($("trialDays").value),timezone:$("timezone").value};
  try{const result=await request("/api/super-admin/clubs",{method:"POST",body:JSON.stringify(body)});message("createMsg",`Created ${result.club_name}. Club code: ${result.club_code}. Share this code with the owner.`);$("createForm").reset();$("trialDays").value="14";$("timezone").value="Asia/Kolkata";await loadClubs();}
  catch(err){message("createMsg",err.message,true);}finally{btn.disabled=false;}
});
async function loadClubs(){
  $("listMsg").textContent="Loading clubs…";
  try{const rows=await request("/api/super-admin/clubs");$("listMsg").textContent=`${rows.length} club(s)`;$("clubs").innerHTML=rows.map(c=>{
    const active=c.status==="active";const end=c.trial_ends_at?new Date(c.trial_ends_at).toLocaleString():"—";
    return `<tr><td><strong>${esc(c.club_name)}</strong><br><span class="hint">Code: ${esc(c.club_code)}</span><br><span class="hint">${esc(c.club_id)}</span></td><td>${esc(c.owner_name)}<br><span class="hint">${esc(c.owner_email)}</span></td><td><span class="pill ${active?"":"off"}">${esc(c.status)} / ${esc(c.subscription_status)}</span></td><td>${esc(end)}</td><td><div class="actions"><button class="secondary" data-action="extend" data-id="${esc(c.club_id)}">+ 7 days</button><button class="${active?"danger":"secondary"}" data-action="${active?"suspend":"activate"}" data-id="${esc(c.club_id)}">${active?"Suspend":"Activate"}</button></div></td></tr>`;
  }).join("")||'<tr><td colspan="5">No clubs created yet.</td></tr>';}
  catch(err){$("listMsg").textContent=err.message;if(/401|403/.test(err.message)){token="";sessionStorage.removeItem(tokenKey);showLogin();}}
}
$("clubs").addEventListener("click",async e=>{
 const b=e.target.closest("button[data-action]");if(!b)return;b.disabled=true;
 try{if(b.dataset.action==="extend"){await request(`/api/super-admin/clubs/${encodeURIComponent(b.dataset.id)}/extend-trial`,{method:"POST",body:JSON.stringify({additional_days:7})});}
 else{await request(`/api/super-admin/clubs/${encodeURIComponent(b.dataset.id)}/status`,{method:"PATCH",body:JSON.stringify({status:b.dataset.action==="suspend"?"suspended":"active"})});}
 await loadClubs();}catch(err){message("listMsg",err.message,true);}finally{b.disabled=false;}
});
$("reload").addEventListener("click",loadClubs);
$("logout").addEventListener("click",()=>{token="";sessionStorage.removeItem(tokenKey);showLogin();});
if(token)showDashboard();else showLogin();