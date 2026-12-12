import { NextResponse } from "next/server";
import { runWelcomePacketCampaign } from "@/lib/welcome-packet-campaign";

export const runtime = "nodejs";

export async function GET(req: Request) {
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret) {
    return NextResponse.json({ error: "CRON_SECRET is not configured." }, { status: 503 });
  }
  if (req.headers.get("authorization") !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  try {
    const result = await runWelcomePacketCampaign();
    if (result.failures?.length) {
      console.error("Welcome packet email batch had failures", { count: result.failures.length });
      return NextResponse.json({
        scheduledDate: result.scheduledDate,
        eligible: result.eligible,
        sent: result.sent,
        failed: result.failures.length,
      }, { status: 500 });
    }
    return NextResponse.json(result);
  } catch (error) {
    console.error("Welcome packet campaign failed", error);
    return NextResponse.json({ error: "Welcome packet campaign failed." }, { status: 500 });
  }
}
