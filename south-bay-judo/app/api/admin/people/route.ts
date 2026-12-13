import { NextRequest, NextResponse } from "next/server";
import { adminIdentity } from "@/lib/admin-access";
import { readAdminGuests, readAdminInstructors } from "@/lib/sheets";

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null);
  const identity = await adminIdentity(body?.password);
  if (!identity) return NextResponse.json({ error: "Admin sign-in required." }, { status: 401 });
  if (!["guests", "instructors"].includes(body?.type)) {
    return NextResponse.json({ error: "Unknown directory." }, { status: 400 });
  }
  try {
    const rows = body.type === "guests" ? await readAdminGuests() : await readAdminInstructors();
    return NextResponse.json({ rows }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ error: "Could not load this directory." }, { status: 500 });
  }
}
