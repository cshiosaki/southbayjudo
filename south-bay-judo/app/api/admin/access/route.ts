import { NextRequest, NextResponse } from "next/server";
import { accountAction } from "@/lib/admin-access";

export async function POST(req:NextRequest){
  const body=await req.json().catch(()=>null);
  const headers={"Cache-Control":"no-store"};
  try{
    const result=body && await accountAction(body);
    if(result) return NextResponse.json(result,{headers});
    return NextResponse.json({error:"Check your email and sign-in code or request a new code."},{status:401,headers});
  } catch {
    if(body?.action==="request") return NextResponse.json({ok:true},{headers});
    return NextResponse.json({error:"Admin access is unavailable. Check the Admin Access tab and try again."},{status:503,headers});
  }
}
