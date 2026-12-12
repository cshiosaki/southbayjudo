import { Resend } from "resend";

/**
 * Sends transactional registration and USJF reminder emails via Resend. Set up:
 *   1. Create a Resend account, verify the southbayjudo.com domain (adds a
 *      few DNS records — see README).
 *   2. Generate an API key.
 *   3. Set env vars: RESEND_API_KEY, and optionally EMAIL_FROM if you want
 *      a different "from" address than the default below.
 *
 * Registration receipts are sent after Stripe confirms payment. Pending
 * statuses remain available for asynchronous bank payments.
 */

function getResend() {
  const key = process.env.RESEND_API_KEY;
  if (!key) return null;
  return new Resend(key);
}

export function emailConfigured() {
  return !!process.env.RESEND_API_KEY;
}

const FROM_ADDRESS = process.env.EMAIL_FROM || "South Bay Judo <info@southbayjudo.com>";
const ORDER_BCC = ["registration@southbayjudo.com", "merchandise@southbayjudo.com", "info@southbayjudo.com"];


export interface RegistrationReceiptStudent {
  name: string;
  registrationStatus?: "NEW" | "RET";
  session: string;
  classTime: string;
  sessionFee: number;
  giLabel?: string;
  giPrice?: number;
  membershipStatus: string;
  needsUsjfMembership?: boolean;
  autoRenew?: boolean;
}

export interface RegistrationReceiptItem {
  label: string;
  price: number;
}

export interface RegistrationReceipt {
  receiptNumber: string;
  registeredAt: string;
  paymentStatus: "Payment pending" | "Payment processing" | "Payment failed" | "Paid";
  students: RegistrationReceiptStudent[];
  gearItems: RegistrationReceiptItem[];
  total: number;
}

function escapeHtml(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function money(value: number) {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(value);
}

export async function sendRegistrationConfirmationEmail(opts: {
  to: string[];
  guardianName: string;
  receipt: RegistrationReceipt;
  idempotencyKey?: string;
}) {
  const resend = getResend();
  if (!resend) throw new Error("Email isn't connected yet — set RESEND_API_KEY.");

  const studentRows = opts.receipt.students
    .map(
      (student) => {
        const needsUsjf = student.needsUsjfMembership ?? student.membershipStatus === "none";
        return `
        <tr>
          <td style="padding:12px 0;border-bottom:1px solid #e6e1d8;vertical-align:top">
            <strong>${escapeHtml(student.name)}</strong>
            ${student.registrationStatus ? `<span style="display:inline-block;margin-left:7px;padding:3px 6px;background:#eee9df;color:#4f473d;font-size:10px;font-weight:bold;letter-spacing:.4px">${student.registrationStatus}</span>` : ""}
            ${needsUsjf ? `<span style="display:inline-block;margin-left:7px;padding:3px 6px;background:#9c2f1b;color:#fff;font-size:10px;font-weight:bold;letter-spacing:.4px;text-transform:uppercase;vertical-align:1px">USJF membership needed</span>` : ""}<br />
            <span style="color:#5f5a52;font-size:13px">${escapeHtml(student.session)} · ${escapeHtml(student.classTime)}</span>
            ${student.autoRenew ? `<br /><span style="color:#9c2f1b;font-size:12px">Auto-renew selected</span>` : ""}
          </td>
          <td style="padding:12px 0;border-bottom:1px solid #e6e1d8;text-align:right;vertical-align:top">${money(student.sessionFee)}</td>
        </tr>
        ${student.giLabel ? `<tr><td style="padding:8px 0 8px 18px;border-bottom:1px solid #e6e1d8;color:#5f5a52">Gi — ${escapeHtml(student.giLabel)}</td><td style="padding:8px 0;border-bottom:1px solid #e6e1d8;text-align:right">${money(student.giPrice || 0)}</td></tr>` : ""}`
      }
    )
    .join("");

  const gearRows = opts.receipt.gearItems
    .map(
      (item) => `<tr><td style="padding:8px 0;border-bottom:1px solid #e6e1d8;color:#5f5a52">${escapeHtml(item.label)}</td><td style="padding:8px 0;border-bottom:1px solid #e6e1d8;text-align:right">${money(item.price)}</td></tr>`
    )
    .join("");

  const needsMembership = opts.receipt.students.some(
    (student) => student.needsUsjfMembership ?? student.membershipStatus === "none"
  );
  const hasNewWinter2027Student = opts.receipt.students.some(
    (student) => student.registrationStatus === "NEW" && student.session.includes("Winter 2027")
  );
  const welcomePacketNotice = hasNewWinter2027Student
    ? `<div style="margin:24px 0;padding:18px;background:#f7f3eb;border:1px solid #e6e1d8"><strong>Welcome to South Bay Judo</strong><br /><span style="font-size:14px">The Winter 2027 session begins Tuesday, January 12. Classes meet Tuesdays and Thursdays. Please review these materials before your first class:</span><br /><a href="https://drive.google.com/file/d/1FUsR1wjemszM6gdDZcdRlCqJ44y_-MaT/view?usp=sharing" style="display:inline-block;margin:12px 8px 0 0;padding:9px 13px;background:#9c2f1b;color:#fff;text-decoration:none;font-weight:bold">Welcome Packet Part 1 (Pages 1–4)</a><a href="https://drive.google.com/file/d/16wdlV4D6d7tS-p7Ruwc8a1AG0qNHFIvN/view?usp=sharing" style="display:inline-block;margin:12px 0 0;padding:9px 13px;background:#16191d;color:#fff;text-decoration:none;font-weight:bold">Entrance map</a></div>`
    : "";
  const membershipNotice = needsMembership
    ? `<div style="margin:24px 0;padding:14px 16px;background:#fff4ee;border-left:4px solid #9c2f1b;color:#612014"><strong>Action required: Verify USJF membership</strong><br /><span style="font-size:14px">The participant is enrolled with South Bay Judo. Proof of current USJF membership must be provided before the first class. If membership still needs to be obtained or renewed, use the official USJF website below.</span><br /><a href="https://www.usjf.com/membership-program/" style="display:inline-block;margin-top:12px;padding:9px 13px;background:#9c2f1b;color:#fff;text-decoration:none;font-weight:bold">Go to the USJF membership page</a></div>`
    : "";

  const isPaid = opts.receipt.paymentStatus === "Paid";
  const heading = isPaid ? "Registration and payment confirmed" : "Registration confirmed";
  const statusDetail = isPaid
    ? "Your payment was received successfully."
    : "This receipt confirms registration details and the amount due. It is not proof of payment.";

  const html = `<!doctype html>
  <html><body style="margin:0;background:#f3f0e9;font-family:Arial,sans-serif;color:#171717">
    <div style="display:none;max-height:0;overflow:hidden">${heading} — receipt ${escapeHtml(opts.receipt.receiptNumber)}</div>
    <div style="max-width:620px;margin:0 auto;padding:28px 16px">
      <div style="background:#16191d;color:#fff;padding:28px">
        <div style="font-size:13px;letter-spacing:1.5px;text-transform:uppercase;color:#d8b45a">South Bay Judo</div>
        <h1 style="margin:8px 0 0;font-size:30px;line-height:1.1">${heading}</h1>
      </div>
      <div style="background:#fff;padding:28px">
        <p style="margin-top:0">Hi ${escapeHtml(opts.guardianName)},</p>
        <p>We received your registration. This email includes your registration receipt and class selections.</p>
        <div style="margin:24px 0;padding:14px 16px;background:#fff8df;border:1px solid #e8cf7b">
          <strong>${opts.receipt.paymentStatus}</strong><br />
          <span style="font-size:13px;color:#5f5a52">${statusDetail}</span>
        </div>
        <table style="width:100%;border-collapse:collapse;font-size:14px">
          <tr><td style="padding:0 0 10px;color:#5f5a52">Receipt</td><td style="padding:0 0 10px;text-align:right">${escapeHtml(opts.receipt.receiptNumber)}</td></tr>
          <tr><td style="padding:0 0 18px;color:#5f5a52">Registered</td><td style="padding:0 0 18px;text-align:right">${escapeHtml(opts.receipt.registeredAt)}</td></tr>
          ${studentRows}
          ${gearRows}
          <tr><td style="padding:18px 0 0;font-size:18px"><strong>${isPaid ? "Total paid" : "Total due"}</strong></td><td style="padding:18px 0 0;text-align:right;font-size:22px"><strong>${money(opts.receipt.total)}</strong></td></tr>
        </table>
        ${welcomePacketNotice}
        ${membershipNotice}
        <p style="margin:26px 0 0;font-size:14px;color:#5f5a52">Questions? Reply to this email or contact South Bay Judo at (424) 392-4732.</p>
      </div>
      <p style="text-align:center;color:#777;font-size:12px;margin:18px 0">Wilson Park · Dee Hardison Sports Center · 2400 Jefferson St, Torrance, CA 90501</p>
    </div>
  </body></html>`;

  const studentLines = opts.receipt.students.flatMap((student) => [
    `${student.name}${student.registrationStatus ? ` [${student.registrationStatus}]` : ""}${(student.needsUsjfMembership ?? student.membershipStatus === "none") ? " [USJF membership needed]" : ""} — ${student.session} — ${student.classTime}: ${money(student.sessionFee)}${student.autoRenew ? " [Auto-renew selected]" : ""}`,
    ...(student.giLabel ? [`  Gi — ${student.giLabel}: ${money(student.giPrice || 0)}`] : []),
  ]);
  const gearLines = opts.receipt.gearItems.map((item) => `${item.label}: ${money(item.price)}`);
  const membershipText = needsMembership
    ? "\n\nACTION REQUIRED: The participant is enrolled with South Bay Judo. Proof of current USJF membership must be provided before the first class. If membership still needs to be obtained or renewed, visit: https://www.usjf.com/membership-program/"
    : "";
  const welcomePacketText = hasNewWinter2027Student
    ? "\n\nWELCOME TO SOUTH BAY JUDO\nThe Winter 2027 session begins Tuesday, January 12. Classes meet Tuesdays and Thursdays. Please review these materials before your first class:\nWelcome Packet Part 1 (Pages 1–4): https://drive.google.com/file/d/1FUsR1wjemszM6gdDZcdRlCqJ44y_-MaT/view?usp=sharing\nEntrance map: https://drive.google.com/file/d/16wdlV4D6d7tS-p7Ruwc8a1AG0qNHFIvN/view?usp=sharing"
    : "";
  const text = `Hi ${opts.guardianName},\n\nWe received your South Bay Judo registration${isPaid ? " and payment" : ""}.\n\nReceipt: ${opts.receipt.receiptNumber}\nRegistered: ${opts.receipt.registeredAt}\nStatus: ${opts.receipt.paymentStatus}\n\n${[...studentLines, ...gearLines].join("\n")}\n\nTotal: ${money(opts.receipt.total)}\n\n${statusDetail}${welcomePacketText}${membershipText}\n\nQuestions? Reply to this email or call (424) 392-4732.\n\nSouth Bay Judo`;

  const { error } = await resend.emails.send(
    {
      from: FROM_ADDRESS,
      to: opts.to,
      bcc: ORDER_BCC,
      replyTo: "info@southbayjudo.com",
      subject: `South Bay Judo ${isPaid ? "payment" : "registration"} confirmed — ${opts.receipt.receiptNumber}`,
      html,
      text,
    },
    opts.idempotencyKey ? { idempotencyKey: opts.idempotencyKey } : undefined
  );

  if (error) throw new Error(error.message || "Failed to send registration confirmation.");
}

export async function sendWelcomePacketEmail(opts: {
  to: string;
  guardianName: string;
  studentNames: string[];
  idempotencyKey: string;
}) {
  const resend = getResend();
  if (!resend) throw new Error("Email isn't connected yet — set RESEND_API_KEY.");

  const packetUrl = "https://drive.google.com/file/d/1FUsR1wjemszM6gdDZcdRlCqJ44y_-MaT/view?usp=sharing";
  const mapUrl = "https://drive.google.com/file/d/16wdlV4D6d7tS-p7Ruwc8a1AG0qNHFIvN/view?usp=sharing";
  const studentList = opts.studentNames.length
    ? `<p><strong>New student${opts.studentNames.length > 1 ? "s" : ""}:</strong> ${opts.studentNames.map(escapeHtml).join(", ")}</p>`
    : "";
  const html = `<!doctype html>
  <html><body style="margin:0;background:#f3f0e9;font-family:Arial,sans-serif;color:#171717">
    <div style="max-width:620px;margin:0 auto;padding:28px 16px">
      <div style="background:#16191d;color:#fff;padding:28px">
        <div style="font-size:13px;letter-spacing:1.5px;text-transform:uppercase;color:#d8b45a">South Bay Judo</div>
        <h1 style="margin:8px 0 0;font-size:28px;line-height:1.2">Welcome to South Bay Judo</h1>
      </div>
      <div style="background:#fff;padding:28px">
        <p style="margin-top:0">Hi ${escapeHtml(opts.guardianName)},</p>
        <p>We’re excited to welcome your family to South Bay Judo. The Winter 2027 session begins Tuesday, January 12. Classes meet Tuesdays and Thursdays.</p>
        ${studentList}
        <p>Please review these materials before your first class:</p>
        <p><a href="${packetUrl}" style="display:inline-block;margin:4px 8px 4px 0;padding:11px 15px;background:#9c2f1b;color:#fff;text-decoration:none;font-weight:bold">Welcome Packet Part 1 (Pages 1–4)</a>
        <a href="${mapUrl}" style="display:inline-block;margin:4px 0;padding:11px 15px;background:#16191d;color:#fff;text-decoration:none;font-weight:bold">Open the entrance map</a></p>
        <p>Your registration receipt has your selected class time. On the first day, check in with the registration chair and bring proof of current USJF membership.</p>
        <p>Questions? Contact <a href="mailto:registration@southbayjudo.com">registration@southbayjudo.com</a> or call (424) 392-4732.</p>
        <p>We look forward to seeing you on the mat.</p>
        <p>South Bay Judo</p>
      </div>
      <p style="text-align:center;color:#777;font-size:12px;margin:18px 0">Wilson Park · Dee Hardison Sports Center · 2400 Jefferson St, Torrance, CA 90501</p>
    </div>
  </body></html>`;

  const text = `Hi ${opts.guardianName},

We’re excited to welcome your family to South Bay Judo. The Winter 2027 session begins Tuesday, January 12. Classes meet Tuesdays and Thursdays.
${opts.studentNames.length ? `\nNew student${opts.studentNames.length > 1 ? "s" : ""}: ${opts.studentNames.join(", ")}\n` : ""}
Please review these materials before your first class:
Welcome Packet Part 1 (Pages 1–4): ${packetUrl}
Entrance map: ${mapUrl}

Your registration receipt has your selected class time. On the first day, check in with the registration chair and bring proof of current USJF membership.

Questions? Contact registration@southbayjudo.com or call (424) 392-4732.

We look forward to seeing you on the mat.

South Bay Judo`;

  const { data, error } = await resend.emails.send({
    from: FROM_ADDRESS,
    to: opts.to,
    replyTo: "registration@southbayjudo.com",
    subject: "Welcome to South Bay Judo — Winter 2027 New Student Information",
    html,
    text,
  }, { idempotencyKey: opts.idempotencyKey });

  if (error) throw new Error(error.message || "Failed to send the welcome packet email.");
  return data?.id || "";
}


export async function sendGearOrderConfirmationEmail(opts: {
  to: string;
  buyerName: string;
  orderNumber: string;
  studentName?: string;
  items: Array<{ label: string; quantity: number; amount: number }>;
  total: number;
  idempotencyKey?: string;
}) {
  const resend = getResend();
  if (!resend) throw new Error("Email isn't connected yet — set RESEND_API_KEY.");

  const itemRows = opts.items
    .map(
      (item) => `
        <tr>
          <td style="padding:10px 0;border-bottom:1px solid #e6e1d8">
            ${escapeHtml(item.label)}${item.quantity > 1 ? ` × ${item.quantity}` : ""}
          </td>
          <td style="padding:10px 0;border-bottom:1px solid #e6e1d8;text-align:right">
            ${money(item.amount)}
          </td>
        </tr>`
    )
    .join("");

  const html = `<!doctype html>
  <html><body style="margin:0;background:#f3f0e9;font-family:Arial,sans-serif;color:#171717">
    <div style="display:none;max-height:0;overflow:hidden">South Bay Judo gear order confirmed — ${escapeHtml(opts.orderNumber)}</div>
    <div style="max-width:620px;margin:0 auto;padding:28px 16px">
      <div style="background:#16191d;color:#fff;padding:28px">
        <div style="font-size:13px;letter-spacing:1.5px;text-transform:uppercase;color:#d8b45a">South Bay Judo</div>
        <h1 style="margin:8px 0 0;font-size:30px;line-height:1.1">Gear order and payment confirmed</h1>
      </div>
      <div style="background:#fff;padding:28px">
        <p style="margin-top:0">Hi ${escapeHtml(opts.buyerName)},</p>
        <p>We received your South Bay Judo merchandise order and payment.</p>
        <div style="margin:24px 0;padding:14px 16px;background:#fff8df;border:1px solid #e8cf7b">
          <strong>Paid</strong><br />
          <span style="font-size:13px;color:#5f5a52">Your payment was received successfully.</span>
        </div>
        <table style="width:100%;border-collapse:collapse;font-size:14px">
          <tr><td style="padding:0 0 10px;color:#5f5a52">Order</td><td style="padding:0 0 10px;text-align:right">${escapeHtml(opts.orderNumber)}</td></tr>
          ${opts.studentName ? `<tr><td style="padding:0 0 18px;color:#5f5a52">Student</td><td style="padding:0 0 18px;text-align:right">${escapeHtml(opts.studentName)}</td></tr>` : ""}
          ${itemRows}
          <tr><td style="padding:18px 0 0;font-size:18px"><strong>Total paid</strong></td><td style="padding:18px 0 0;text-align:right;font-size:22px"><strong>${money(opts.total)}</strong></td></tr>
        </table>
        <p style="margin:26px 0 0;font-size:14px;color:#5f5a52">Questions? Reply to this email or contact South Bay Judo at (424) 392-4732.</p>
      </div>
      <p style="text-align:center;color:#777;font-size:12px;margin:18px 0">Wilson Park · Dee Hardison Sports Center · 2400 Jefferson St, Torrance, CA 90501</p>
    </div>
  </body></html>`;

  const itemLines = opts.items.map(
    (item) => `${item.label}${item.quantity > 1 ? ` × ${item.quantity}` : ""}: ${money(item.amount)}`
  );
  const text = `Hi ${opts.buyerName},

We received your South Bay Judo merchandise order and payment.

Order: ${opts.orderNumber}
${opts.studentName ? `Student: ${opts.studentName}\n` : ""}
${itemLines.join("\n")}

Total paid: ${money(opts.total)}

Questions? Reply to this email or call (424) 392-4732.

South Bay Judo`;

  const { error } = await resend.emails.send(
    {
      from: FROM_ADDRESS,
      to: opts.to,
      bcc: ORDER_BCC,
      replyTo: "info@southbayjudo.com",
      subject: `South Bay Judo gear order confirmed — ${opts.orderNumber}`,
      html,
      text,
    },
    opts.idempotencyKey ? { idempotencyKey: opts.idempotencyKey } : undefined
  );

  if (error) throw new Error(error.message || "Failed to send gear order confirmation.");
}

export type UsjfReminderReason = "missing" | "incomplete" | "expired";

export async function sendUsjfReminderEmail(opts: {
  to: string;
  guardianName: string;
  studentName: string;
  reason: UsjfReminderReason;
  expiresDate?: string;
  idempotencyKey?: string;
}) {
  const resend = getResend();
  if (!resend) throw new Error("Email isn't connected yet — set RESEND_API_KEY.");

  const reasonText =
    opts.reason === "expired"
      ? `${opts.studentName}'s USJF membership expired on ${opts.expiresDate}.`
      : opts.reason === "incomplete"
      ? `We have ${opts.studentName} marked as having USJF membership, but the membership information is incomplete.`
      : `We don't have a current USJF membership on file for ${opts.studentName}.`;

  const html = `<!doctype html>
  <html><body style="margin:0;background:#f3f0e9;font-family:Arial,sans-serif;color:#171717">
    <div style="max-width:620px;margin:0 auto;padding:28px 16px">
      <div style="background:#16191d;color:#fff;padding:28px">
        <div style="font-size:13px;letter-spacing:1.5px;text-transform:uppercase;color:#d8b45a">South Bay Judo</div>
        <h1 style="margin:8px 0 0;font-size:30px;line-height:1.1">USJF membership follow-up</h1>
      </div>
      <div style="background:#fff;padding:28px">
        <p style="margin-top:0">Hi ${escapeHtml(opts.guardianName)},</p>
        <p>${escapeHtml(reasonText)}</p>
        <p>USJF membership is required before ${escapeHtml(opts.studentName)} can participate in class.</p>
        <p><strong>How to complete membership:</strong></p>
        <ol style="padding-left:22px;line-height:1.6">
          <li>Open the official USJF membership page.</li>
          <li>Select the yearly USJF membership.</li>
          <li>Complete the USJF registration and payment directly with USJF.</li>
          <li>Keep the membership number and expiration date for your records.</li>
          <li>Send the participant's USJF membership information to <strong>registration@southbayjudo.com</strong> so we can update our records.</li>
        </ol>
        <a href="https://www.usjf.com/membership-program/" style="display:inline-block;margin-top:10px;padding:10px 14px;background:#9c2f1b;color:#fff;text-decoration:none;font-weight:bold">Open USJF Membership</a>
      </div>
      <p style="text-align:center;color:#777;font-size:12px;margin:18px 0">South Bay Judo · Wilson Park · Torrance, California</p>
    </div>
  </body></html>`;

  const body = `Hi ${opts.guardianName},

${reasonText}

USJF membership is required before ${opts.studentName} can participate in class.

How to complete membership:
1. Go to the official USJF membership page:
   https://www.usjf.com/membership-program/
2. Select the yearly USJF membership.
3. Complete the registration and payment directly with USJF.
4. Keep the membership number and expiration date.
5. Send the participant's USJF membership information to registration@southbayjudo.com so we can update our records.


Thank you,
South Bay Judo`;

  const { error } = await resend.emails.send(
    {
      from: FROM_ADDRESS,
      to: opts.to,
      replyTo: "info@southbayjudo.com",
      subject: `Action needed: USJF membership for ${opts.studentName}`,
      html,
      text: body,
    },
    opts.idempotencyKey ? { idempotencyKey: opts.idempotencyKey } : undefined
  );

  if (error) throw new Error(error.message || "Failed to send USJF follow-up email.");
}


export async function sendGuestRegistrationNotificationEmail(opts: {
  checkInDate: string;
  firstName: string;
  lastName: string;
  homeDojo: string;
  membershipOrg: string;
}) {
  const resend = getResend();
  if (!resend) throw new Error("Email isn't connected yet — set RESEND_API_KEY.");

  const recipients = [
    "registration@southbayjudo.com",
    "info@southbayjudo.com",
  ];

  const guestName = `${opts.firstName} ${opts.lastName}`;
  const html = `<!doctype html>
  <html><body style="margin:0;background:#f3f0e9;font-family:Arial,sans-serif;color:#171717">
    <div style="max-width:620px;margin:0 auto;padding:28px 16px">
      <div style="background:#16191d;color:#fff;padding:28px">
        <div style="font-size:13px;letter-spacing:1.5px;text-transform:uppercase;color:#d8b45a">South Bay Judo</div>
        <h1 style="margin:8px 0 0;font-size:30px;line-height:1.1">Guest registration received</h1>
      </div>
      <div style="background:#fff;padding:28px">
        <p><strong>Guest:</strong> ${escapeHtml(guestName)}</p>
        <p><strong>Check-in date:</strong> ${escapeHtml(opts.checkInDate)}</p>
        <p><strong>Home dojo / club:</strong> ${escapeHtml(opts.homeDojo)}</p>
        <p><strong>Membership organization:</strong> ${escapeHtml(opts.membershipOrg)}</p>
        <p style="color:#5f5a52;font-size:14px">Full guest registration details are saved in the Guest Registrations sheet.</p>
      </div>
    </div>
  </body></html>`;

  const text = `Guest registration received

Guest: ${guestName}
Check-in date: ${opts.checkInDate}
Home dojo / club: ${opts.homeDojo}
Membership organization: ${opts.membershipOrg}

Full guest registration details are saved in the Guest Registrations sheet.

South Bay Judo`;

  const { error } = await resend.emails.send({
    from: FROM_ADDRESS,
    to: recipients,
    replyTo: "registration@southbayjudo.com",
    subject: `Guest registration: ${guestName}`,
    html,
    text,
  });

  if (error) throw new Error(error.message || "Failed to send guest registration notification.");
}


/**
 * Access recovery for an existing student's registration. Never BCC the
 * club or add registration data to this message: the one-time email link
 * is the proof of control over the prior guardian contact address.
 */
export async function sendReturningStudentLink(opts: {
  to: string;
  url: string;
  idempotencyKey: string;
}) {
  const resend = getResend();
  if (!resend) throw new Error("Returning-student email is not configured.");

  const { error } = await resend.emails.send({
    from: FROM_ADDRESS,
    to: opts.to,
    replyTo: "info@southbayjudo.com",
    subject: "South Bay Judo — Continue your returning-student registration",
    html: [
      "<p>A request was made to resume registration for a returning South Bay Judo student.</p>",
      "<p>Use the secure link below to load the responsible adult's information already on file:</p>",
      '<p><a href="' + escapeHtml(opts.url) + '">Continue registration</a></p>',
      "<p>This link expires in 20 minutes. If you didn't request it, you can ignore this email.</p>",
      "<p>South Bay Judo</p>",
    ].join(""),
    text: "Someone requested to resume a South Bay Judo returning-student registration.\n\n" +
      "Use this link to verify your contact email and continue:\n" +
      opts.url + "\n\nThis link expires in 20 minutes. If you did not request it, ignore this message.",
  }, { idempotencyKey: opts.idempotencyKey });

  // The same family may click Send again within the 15-minute
  // idempotency window. Resend rejects a different newly generated link
  // with the same key; the FIRST valid email has already been queued.
  if (error && /idempoten/i.test(error.message || "")) return;
  if (error) throw new Error(error.message || "Could not send returning-student verification link.");
}


/** Confirm control of the email before saving an instructor registration. */
export async function sendInstructorVerificationEmail(opts: {
  to: string;
  link: string;
  idempotencyKey: string;
}) {
  const resend = getResend();
  if (!resend) throw new Error("Instructor email verification is not configured.");
  const { error } = await resend.emails.send({
    from: FROM_ADDRESS,
    to: opts.to,
    replyTo: "info@southbayjudo.com",
    subject: "South Bay Judo instructor registration — verify your email",
    html: "<p>Verify this email address to register as a South Bay Judo instructor or volunteer.</p>" +
      '<p><a href="' + escapeHtml(opts.link) + '">Continue instructor registration</a></p>' +
      "<p>This link expires within 30 minutes. Ignore this message if you did not request it.</p>",
    text: "Verify your email to continue South Bay Judo instructor registration:\n\n" +
      opts.link + "\n\nThis link expires within 30 minutes. Ignore this message if you did not request it.",
  }, { idempotencyKey: opts.idempotencyKey });
  if (error && /idempoten/i.test(error.message || "")) return;
  if (error) throw new Error(error.message || "Could not send instructor verification email.");
}
