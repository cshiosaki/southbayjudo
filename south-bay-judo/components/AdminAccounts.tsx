"use client";
import {useState} from "react";
export async function access(payload:object){
  const res=await fetch("/api/admin/access",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(payload)});
  const data=await res.json();
  if(!res.ok) throw new Error(data.error||"Sign-in failed.");
  return data;
}
const button="px-4 py-2 bg-ink text-white font-display disabled:opacity-50";
export function EmailLogin({login}:{login:(token:string,email:string,owner:boolean)=>Promise<void>}){
  const [remember,setRemember]=useState(false);
  const [email,setEmail]=useState(""),[code,setCode]=useState(""),[sent,setSent]=useState(false);
  const [busy,setBusy]=useState(false),[error,setError]=useState("");
  async function submit(){
    setBusy(true);setError("");
    try{
      const data=await access({email,code,remember,action:sent?"verify":"request"});
      if(sent) await login(data.token,data.email,!!data.owner);
      else setSent(true);
    }catch(e){setError(e instanceof Error?e.message:"Please try again.");}
    finally{setBusy(false);}
  }
  return <form onSubmit={e=>{e.preventDefault();submit();}} className="space-y-4 mb-6">
    <label className="block text-sm">Admin email<input className="block w-full mt-1" type="email" autoComplete="email" value={email} required readOnly={sent} onChange={e=>setEmail(e.target.value)}/></label>
    <label className="flex gap-2 items-start text-sm">
      <input type="checkbox" className="mt-1" checked={remember} onChange={e=>setRemember(e.target.checked)}/>
      <span>Stay signed in for 7 days on this device
        <span className="block text-xs text-ink/70">Use only on a private device. Standard sign-in lasts 4 hours.</span>
      </span>
    </label>
    {sent && <>
      <p className="text-sm">If this address has access, check your email for a code. It expires in 10 minutes.</p>
      <label className="block text-sm">Sign-in code<input className="block w-full mt-1" autoComplete="one-time-code" required value={code} onChange={e=>setCode(e.target.value)}/></label>
      <button type="button" className="underline text-sm" onClick={()=>{setSent(false);setCode("");setError("");}}>Change email or request another code</button>
    </>}
    {error && <p role="alert" className="text-belt">{error}</p>}
    <button className={button+" w-full"} disabled={busy}>{busy?"Please wait…":sent?"Sign in":"Email me a code"}</button>
  </form>;
}
export function AccessManager({password}:{password:string}){
  const [list,setList]=useState<{email:string;enabled:boolean;role:string}[]>([]);
  const [email,setEmail]=useState(""),[msg,setMsg]=useState(""),[busy,setBusy]=useState(false);
  const [role,setRole]=useState("Roster");
  async function run(action:string,address="",grant=role){
    setBusy(true);setMsg("");
    try{
      if(action!=="list")await access({action,email:address,password,role:grant});
      setList((await access({action:"list",password})).accounts);
      setEmail("");
      if(action!=="list")setMsg(action==="enable"?"Access enabled. The admin can now request a sign-in code.":"Access disabled.");
    }catch{setMsg("Could not verify access. Reload the list before trying again.");}
    finally{setBusy(false);}
  }
  return <details className="my-4 border border-ink/20 bg-card p-4" onToggle={e=>{if(e.currentTarget.open)run("list");}}>
    <summary className="cursor-pointer font-display text-xl">Admin users</summary>
    <p className="text-sm my-3">Roster admins can view and edit registrations, record payments and send membership reminders. Only owners can manage access or change site settings. Adding an email does not send an invitation.</p>
    <form className="flex gap-2 flex-wrap" onSubmit={e=>{e.preventDefault();if(confirm("Give "+role+" access to "+email+"?"))run("enable",email);}}>
      <input type="email" aria-label="New admin email" placeholder="Admin email address" required className="flex-1 min-w-0" value={email} onChange={e=>setEmail(e.target.value)}/>
      <select aria-label="Access level" value={role} onChange={e=>setRole(e.target.value)}><option value="Roster">Roster admin</option><option value="Owner">Owner</option></select>
      <button className={button} disabled={busy}>Grant access</button>
    </form>
    <p role="status" className="my-2 text-sm">{busy?"Updating…":msg}</p>
    {list.map(u=><div key={u.email} className="flex items-center justify-between gap-3 py-2 border-t text-sm flex-wrap">
      <span>{u.email} · {u.enabled?u.role:"Disabled"}</span>
      <button className="text-belt underline" disabled={busy} onClick={()=>{if(confirm((u.enabled?"Disable":"Enable as roster admin")+" access for "+u.email+"?"))run(u.enabled?"disable":"enable",u.email,"Roster");}}>{u.enabled?"Disable":"Enable as roster admin"}</button>
    </div>)}
  </details>;
}
