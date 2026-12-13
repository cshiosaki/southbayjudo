import { cookies, headers as requestHeaders } from "next/headers";
export const adminCookie = "__Host-sbj-admin";
export const sessionSeconds = (remember:unknown) => remember===true ? 7*86400 : 4*3600;
import { createHmac, randomBytes } from "node:crypto";
import { Resend } from "resend";
import { getSheetsClient, getSheetId, ensureSheetTabExists } from "./sheets";

const tab = "Admin Access";
const headers = ["Admin email","Access","Account ID","Signature","Code digest","Code issued","Session digest","Session expires"];
const hash = (...parts:string[]) => {
  const secret=process.env.SBJ_ADMIN_SIGNING_KEY;
  if(!secret) throw new Error("Admin access unavailable");
  return createHmac("sha256",secret).update(JSON.stringify(["sbj-admin-v1",getSheetId(),...parts])).digest("hex");
};
const random = (n:number) => randomBytes(n).toString("hex");
export const legacyOwner = (password:unknown) => !!process.env.ADMIN_PASSWORD && password===process.env.ADMIN_PASSWORD;

async function directory(create=false){
  const sheets=await getSheetsClient(), spreadsheetId=getSheetId() || '';
  if(!sheets || !spreadsheetId) throw new Error("Unavailable");
  if(create) await ensureSheetTabExists(tab);
  const res=await sheets.spreadsheets.values.get({spreadsheetId,range:"'Admin Access'!A1:H"});
  const rows:string[][]=res.data.values || [];
  if(rows.length && headers.some((h,i)=>rows[0][i]!==h)) throw new Error("Unexpected headers");
  const accounts=rows.slice(1).map((r,i)=>({r,n:i+2})).filter(({r})=>r[0] && r[2] && r[3]===hash("grant",r[0],r[1],r[2]));
  async function write(n:number,col:string,values:string[]){
    await sheets!.spreadsheets.values.update({spreadsheetId,range:"'Admin Access'!"+col+n+":H"+n,valueInputOption:"RAW",requestBody:{values:[values]}});
  }
  async function add(values:string[]){
    await sheets!.spreadsheets.values.append({spreadsheetId,range:"'Admin Access'!A1:H",valueInputOption:"RAW",insertDataOption:"INSERT_ROWS",requestBody:{values:rows.length?[values]:[headers,values]}});
  }
  return {accounts,write,add};
}

export async function adminIdentity(password:unknown, logout=false):Promise<{email:string;owner:boolean}|null>{
  if(password==="sbj-cookie"){
    const h=requestHeaders();
    if(h.get("sec-fetch-site")!=="same-origin" || !h.get("content-type")?.startsWith("application/json")) return null;
    password=cookies().get(adminCookie)?.value;
    if(typeof password!=="string" || !password.startsWith("sbj1.")) return null;
  }
  if(legacyOwner(password)) return {email:"Shared admin",owner:true};
  if(typeof password!=="string" || !/^sbj1\.[a-f0-9]{64}$/.test(password)) return null;
  try{
    const db=await directory();
    const user=db.accounts.find(({r})=>["Owner","Roster"].includes(r[1]) && Number(r[7])>Date.now() && r[6]===hash("session",r[0],r[2],r[7],password));
    if(!user) return null;
    if(logout) await db.write(user.n,"G",["",""]);
    return {email:user.r[0],owner:user.r[1]==="Owner"};
  } catch {return null;}
}

export async function accountAction(body:{action:string;password?:string;email?:string;code?:string;role?:string;remember?:boolean}){
  const action=body.action;
  if(action==="logout") return {ok:!!await adminIdentity(body.password,true)};
  const manage=["list","enable","disable"].includes(action);
  const manager=manage?await adminIdentity(body.password):null;
  if(manage && !manager?.owner) return null;
  if(!manage && !["request","verify"].includes(action)) return null;
  const email=typeof body.email==="string"?body.email.trim().toLowerCase():"";
  if(action!=="list" && (email.length>160 || !/^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(email))) return null;
  const db=await directory(manage);
  const user=db.accounts.find(({r})=>r[0]===email);
  if(action==="list") return {accounts:db.accounts.map(({r})=>({email:r[0],enabled:r[1]!=="Disabled",role:r[1]}))};
  if(manage){
    if(manager?.email===email) return null;
    const state=action==="enable"?(body.role==="Owner"?"Owner":"Roster"):"Disabled", id=random(16);
    const values=[email,state,id,hash("grant",email,state,id),"","","",""];
    if(user) await db.write(user.n,"A",values);
    else if(action==="enable") await db.add(values);
    return {ok:true};
  }
  if(!user || !["Owner","Roster"].includes(user.r[1])) return action==="request"?{ok:true}:null;
  const {r,n}=user;
  const age=Date.now()-Number(r[5]||0);
  if(action==="request"){
    if(age<60000) return {ok:true};
    const code=random(6).toUpperCase(), issued=String(Date.now());
    await db.write(n,"E",[hash("code",email,r[2],issued,code),issued,r[6]||"",r[7]||""]);
    const sent=await new Resend(process.env.RESEND_API_KEY).emails.send({
      from:process.env.EMAIL_FROM || "South Bay Judo <info@southbayjudo.com>",to:[email],
      subject:"South Bay Judo admin sign-in",
      text:"Enter this code on the South Bay Judo admin page within 10 minutes.\n\n"+code+"\n\nDo not share this code. If you did not request it, ignore this email."
    });
    if(sent.error) throw new Error("Email unavailable");
    return {ok:true};
  }
  const code=typeof body.code==="string"?body.code.trim().toUpperCase():"";
  if(!code || age<0 || age>=600000 || !r[4] || r[4]!==hash("code",email,r[2],r[5],code)) return null;
  const token="sbj1."+random(32), expires=String(Date.now()+sessionSeconds(body.remember)*1000);
  await db.write(n,"E",["","",hash("session",email,r[2],expires,token),expires]);
  return {token,email,owner:r[1]==="Owner"};
}
