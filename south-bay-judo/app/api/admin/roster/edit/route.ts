import { adminIdentity } from "@/lib/admin-access";
import { NextRequest, NextResponse } from "next/server";
import { editRegistration, RegistrationEditError } from "@/lib/sheets";

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null);
  const identity=await adminIdentity(body?.password);
  if (!identity)
    return NextResponse.json({ error: "Admin sign-in required." }, { status: 401 });
  if (!Number.isSafeInteger(body.rowNumber) || body.rowNumber < 2 ||
      !["read","save"].includes(body.action)) {
    return NextResponse.json({ error: "Invalid registration request." }, { status: 400 });
  }
  if(body.action==="save" && identity.email==="Shared admin" && !String(body.actor||"").trim()) return NextResponse.json({error:"Enter your name."},{status:400});
  try {
    return NextResponse.json(await editRegistration({...body,actor:identity.email==="Shared admin" ? "Shared admin / "+(typeof body.actor==="string"?body.actor.trim():"") : identity.email}), {headers:{"Cache-Control":"no-store"}});
  } catch (err) {
    return NextResponse.json({ error: err instanceof RegistrationEditError ? err.message :
      "Could not confirm the update. Refresh the roster and check history before retrying." },
      { status: err instanceof RegistrationEditError ? 409 : 500 });
  }
}
