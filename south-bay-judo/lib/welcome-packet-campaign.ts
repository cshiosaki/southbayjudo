import { createHash } from "node:crypto";
import { listUnsentWelcomePacketRecipients, markWelcomePacketEmailSent } from "@/lib/sheets";
import { sendWelcomePacketEmail } from "@/lib/email";

export const WINTER_2027_SESSION_ID = "sess_2027_1q";
const SEND_DATES = new Set(["2027-01-05", "2027-01-12", "2027-01-19"]);
const PACIFIC_TIME_ZONE = "America/Los_Angeles";

function pacificDate(date: Date) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: PACIFIC_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

export async function runWelcomePacketCampaign(now = new Date()) {
  const scheduledDate = pacificDate(now);
  if (!SEND_DATES.has(scheduledDate)) {
    return { scheduledDate, sent: 0, skipped: true };
  }

  const recipients = await listUnsentWelcomePacketRecipients(WINTER_2027_SESSION_ID);
  let sent = 0;
  const failures: Array<{ email: string; error: string }> = [];

  for (const recipient of recipients) {
    const normalizedEmail = recipient.email.trim().toLowerCase();
    const emailHash = createHash("sha256").update(normalizedEmail).digest("hex").slice(0, 32);
    const idempotencyKey = `winter-2027-welcome/${emailHash}`;
    try {
      const resendEmailId = await sendWelcomePacketEmail({
        to: recipient.email,
        guardianName: recipient.guardianName,
        studentNames: recipient.studentNames,
        idempotencyKey,
      });
      await markWelcomePacketEmailSent({
        sessionId: WINTER_2027_SESSION_ID,
        recipient,
        sentAt: now.toISOString(),
        scheduledDate,
        resendEmailId,
      });
      sent += 1;
    } catch (error) {
      failures.push({
        email: recipient.email,
        error: error instanceof Error ? error.message : "Unknown email error.",
      });
    }
  }

  return { scheduledDate, eligible: recipients.length, sent, failures };
}
