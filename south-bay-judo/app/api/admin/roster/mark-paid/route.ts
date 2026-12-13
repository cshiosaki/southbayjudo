import { NextResponse } from "next/server";
export async function POST() {
  return NextResponse.json({error:"Refresh Admin and use Edit Registration to record a payment change."},{status:410});
}
