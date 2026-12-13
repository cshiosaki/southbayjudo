"use client";
import { useEffect, useRef, useState } from "react";
import { GI_PURCHASE_SIZES, type SessionConfig, type ClassTimeConfig } from "@/lib/sessions";
import { contactGroups, type EditSnapshot, type FormValues } from "@/lib/registration-fields";

type Props = {
  row: { rowNumber:number; revision:string; firstName:string; lastName:string; sessionFeeCharged:string; familyExtrasNote:string };
  identity:string; password:string; sessions:SessionConfig[]; classes:ClassTimeConfig[];
  close:()=>void; saved:(session:string)=>void;
};

async function request(payload:object) {
  const res=await fetch("/api/admin/roster/edit",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(payload)});
  const data=await res.json();
  if(!res.ok) throw new Error(data.error||"Refresh the roster and try again.");
  return data;
}

export default function RegistrationEditor({row,password,sessions,classes,close,saved,identity}:Props) {
  const dialog=useRef<HTMLDialogElement>(null);
  const [data,setData]=useState<EditSnapshot|null>(null);
  const [fields,setFields]=useState<FormValues>({});
  const [gi,setGi]=useState(""), [gearPaid,setGearPaid]=useState("No");
  const [actor,setActor]=useState(identity),[reason,setReason]=useState(""),[adjustment,setAdjustment]=useState("");
  const [busy,setBusy]=useState(false),[error,setError]=useState("");
  const {rowNumber,revision}=row;
  useEffect(()=>{
    const el=dialog.current!;
    el.showModal();
    let active=true;
    request({password,rowNumber,revision,action:"read"}).then((d:EditSnapshot)=>{
      if(!active) return;
      setFields(d.fields); setGi(d.gi); setGearPaid(d.gearPaid); setData(d);
    }).catch(e=>{if(active) setError(e.message);});
    return ()=>{ active=false; el.close(); };
  },[password,rowNumber,revision]);
  const transfer=!!data && fields[1]!==data.fields[1];
  const ordered=!!data?.gi && data.gi!=="owned";
  const selected=GI_PURCHASE_SIZES.find(g=>g.id===gi);
  const changes=data ? Object.keys(fields).filter(k=>fields[k]!==data.fields[k]).map(k=>data.labels[Number(k)]) : [];
  if(data && gi!==data.gi) changes.push("Gi");
  if(data && gearPaid!==data.gearPaid) changes.push("Gi payment");
  if(adjustment) changes.push("Payment adjustment");
  const input="block w-full mt-1 rounded border border-ink/25 bg-white p-2 text-base text-ink";
  const section="border-t border-ink/15 py-4 grid gap-3 sm:grid-cols-2";
  const title="sm:col-span-2 font-display text-xl";
  function choice(i:number,label:string,options:string[][]) {
    return <label key={i}>{label}
      <select className={input} value={fields[i]} disabled={i===5 && transfer}
        onChange={e=>{
          const v=e.target.value;
          setFields({...fields,[i]:v,...(i===1?{5:v===data?.fields[1]?data.fields[5]:"Yes"}:{})});
        }}>
        {!options.some(([v])=>v===fields[i]) && <option value={fields[i]}>{fields[i]||"Unspecified"}</option>}
        {options.map(([v,label])=><option value={v} key={v}>{label}</option>)}
      </select>
    </label>;
  }
  async function save(){
    if(!data || busy) return;
    setBusy(true); setError("");
    try {
      await request({password,rowNumber,revision,action:"save",version:data.version,fields,actor,reason,adjustment,gi,gearPaid});
      saved(fields[1]);
    } catch(e) {
      setError(e instanceof Error?e.message:"Check the roster before retrying."); setBusy(false);
    }
  }
  return <dialog ref={dialog} aria-labelledby="edit-title" className="m-auto w-[94vw] max-w-2xl max-h-[90dvh] overflow-y-auto bg-canvas text-ink shadow-xl backdrop:bg-black/60"
     onCancel={e=>{e.preventDefault(); if(!busy) close();}}>
    <header className="sticky top-0 z-10 bg-ink text-canvas p-4 flex justify-between gap-3 items-center">
      <div><p className="uppercase text-xs tracking-widest text-gold">Edit registration</p>
        <h2 id="edit-title" className="font-display text-2xl">{row.firstName} {row.lastName}</h2></div>
      <button type="button" disabled={busy} className="underline text-sm p-2" onClick={close}>Cancel</button>
    </header>
    {!data ? <p className="p-5" role="status">{error||"Loading registration…"}</p> :
    <form className="text-sm" onSubmit={e=>{e.preventDefault(); save();}}>
      <fieldset disabled={busy} className="px-5 min-w-0">
        <p className="py-4">Changes apply to this student only. Saving won’t charge a card, issue a refund or send an email.</p>
        <div className={section}>
          <h3 className={title}>Enrollment</h3>
          {choice(1,"Session",sessions.map(s=>[s.id,s.label]))}
          {choice(3,"Class",classes.map(c=>[c.label,c.label+" · "+c.time]))}
          {choice(4,"Student type",[["Yes","New"],["No","Returning"]])}
          {choice(5,"Late or transfer",[["Yes","Yes"],["No","No"]])}
          {transfer && <p className="sm:col-span-2 bg-gold/20 p-3">Transfer the existing registration to the selected session. The original tuition and receipt stay on file.</p>}
          {fields[4]==="Yes" && <p className="sm:col-span-2">Paid new students may qualify for the next scheduled welcome packet.</p>}
        </div>
        {contactGroups.map(([group,indices])=><div key={group} className={section}>
          <h3 className={title}>{group}</h3>
          {indices.map(i=>i===22?choice(22,"Membership status",[["current","Current"],["none","Not confirmed"]]):
            <label key={i}>{data.labels[i]}{i===25?" (YYYY-MM-DD)":""}
              <input className={input} type={i===12||i===16?"email":"text"} maxLength={160}
                value={fields[i]} onChange={e=>setFields({...fields,[i]:e.target.value})}/>
            </label>)}
        </div>)}
        <div className={section}>
          <h3 className={title}>Judo gi</h3>
          {data.gearInfo && <p className="sm:col-span-2">Orders on this receipt · {data.gearInfo}</p>}
          {row.familyExtrasNote && <p className="sm:col-span-2 break-words">{row.familyExtrasNote}</p>}
          {data.gearLocked ? <p className="sm:col-span-2">Review this order in Gear Orders. Distributed, ambiguous and unlinked orders are protected.</p> : <>
            <label>Student’s gi
              <select className={input} value={gi} onChange={e=>{setGi(e.target.value);if(!ordered)setGearPaid("No");}}>
                {!ordered && <><option value="" disabled={data.gi==="owned"}>Unconfirmed</option><option value="owned">Already owns a South Bay Judo gi</option></>}
                {data.gi==="legacy" && <option value="legacy">Existing size</option>}
                {GI_PURCHASE_SIZES.map(g=><option key={g.id} value={g.id}>{g.label}{ordered?"":" · $"+g.price}</option>)}
              </select>
            </label>
            {(selected||ordered) && <label>Gi payment
              <select className={input} value={gearPaid} onChange={e=>setGearPaid(e.target.value)}>
                <option value="No">Unpaid</option><option value="Yes">Paid</option>
              </select>
            </label>}
            <p className="sm:col-span-2">{ordered?"Size changes preserve the original amount.":"Selecting a size adds a separate Gear Orders entry. Check family orders first to avoid duplicates."}</p>
          </>}
        </div>
        <div className={section}>
          <h3 className={title}>Tuition and payments</h3>
          <p className="sm:col-span-2">Original tuition ${row.sessionFeeCharged||"0"} · {data.payment} · {data.receipt||"No receipt"}</p>
          {choice(30,"Registration payment",[["Yes","Paid"],["No","Unpaid"]])}
          <label>Adjustment ($, optional)<input type="number" step="0.01" className={input} value={adjustment} onChange={e=>setAdjustment(e.target.value)}/></label>
          <p className="sm:col-span-2">Record money received as positive and money returned as negative. This entry goes in history only. Change the paid status separately if needed.</p>
        </div>
        <details className="border-t border-ink/15 py-4">
          <summary className="font-display text-xl cursor-pointer">Change history ({data.history.length})</summary>
          {!data.history.length && <p className="pt-2">No changes recorded in this editor yet.</p>}
          {data.history.map(([time,who,why,what],i)=><div key={i} className="my-2 p-3 bg-white break-words">
            <strong>{who} · {new Date(time).toLocaleString()}</strong><p>{why}</p><p className="whitespace-pre-line mt-2">{what}</p>
          </div>)}
        </details>
        <div className={section}>
          <h3 className={title}>Record this change</h3>
          <label>Your name<input className={input} required maxLength={160} readOnly={!!identity} value={actor} onChange={e=>setActor(e.target.value)}/></label>
          <label>Reason<input className={input} required maxLength={300} value={reason} onChange={e=>setReason(e.target.value)}/></label>
          <p className="sm:col-span-2">{changes.length?"Changing "+changes.join(", "):"No changes yet"}</p>
        </div>
      </fieldset>
      <div className="sticky bottom-0 bg-white border-t border-ink/15 p-4">
        {error && <p role="alert" className="text-belt mb-2">{error}</p>}
        <button disabled={busy||!changes.length} className="w-full bg-belt text-white font-display text-lg py-3 disabled:opacity-50">{busy?"Saving…":transfer?"Save transfer":"Save changes"}</button>
      </div>
    </form>}
  </dialog>;
}
