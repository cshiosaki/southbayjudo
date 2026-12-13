import { NextRequest, NextResponse } from "next/server";
import { accountAction, adminIdentity, adminCookie, sessionSeconds } from "@/lib/admin-access";

export async function POST(req:NextRequest){
  const body=await req.json().catch(()=>null);
  const headers={"Cache-Control":"no-store"};
  try{
    if(body?.action==="restore"){
      const user=await adminIdentity("sbj-cookie");
      return NextResponse.json({user},{headers});
    }
    if(body?.action==="verify" && req.headers.get("sec-fetch-site")!=="same-origin")
      return NextResponse.json({error:"Open Admin on this website to sign in."},{status:403,headers});
    const result=body ? await accountAction(body) : null;
    if(result){
      const options={secure:true,httpOnly:true,sameSite:"lax" as const,path:"/"};
      if("token" in result && typeof result.token==="string"){
        const res=NextResponse.json({email:result.email,owner:result.owner,token:"sbj-cookie"},{headers});
        res.cookies.set(adminCookie,result.token,{...options,maxAge:sessionSeconds(body.remember)});
        return res;
      }
      const res=NextResponse.json(result,{headers});
      if(body.action==="logout" && body.password==="sbj-cookie" && req.headers.get("sec-fetch-site")==="same-origin")
        res.cookies.set(adminCookie,"",{...options,maxAge:0});
      return res;
    }
    return NextResponse.json({error:"Check your email and sign-in code or request a new code."},{status:401,headers});
  } catch {
    if(body?.action==="request") return NextResponse.json({ok:true},{headers});
    return NextResponse.json({error:"Admin access is unavailable. Check the Admin Access tab and try again."},{status:503,headers});
  }
}
