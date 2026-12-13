import { createHash } from "node:crypto";
import { getSiteConfig } from "./config-store";
import { GI_PURCHASE_SIZES } from "./sessions";
import { editableColumns, type FormValues, type EditSnapshot } from "./registration-fields";
import { google, type sheets_v4 } from "googleapis";

/**
 * Uses a single Google Sheet (living in your Drive) as the roster
 * "database" — one row per student per session registered. Columns match
 * the HEADERS array below; the header row is written automatically the
 * first time anyone registers, if it isn't there yet.
 *
 * Setup (see README for full click-by-click steps):
 *   1. Create a Google Sheet, e.g. "South Bay Judo Registrations".
 *   2. In Google Cloud Console, create a service account, enable the
 *      Sheets API, and download the service account's JSON key.
 *   3. Share the Sheet with the service account's email address
 *      (looks like xxx@xxx.iam.gserviceaccount.com) as an Editor.
 *   4. Set env vars: GOOGLE_SERVICE_ACCOUNT_KEY (the JSON key, as one
 *      line) and GOOGLE_SHEET_ID (from the Sheet's URL).
 *
 * NOTE on simplification: family-level extras (family USJF membership
 * plan, practice dummy / duffle bag orders) apply once per registration
 * batch, not per student — they're recorded as a single note in the
 * "Family Extras Note" column of the FIRST student's row in that batch,
 * rather than as fully separate line items. Fine for a club this size;
 * worth revisiting if that ever needs to be queried/reported on its own.
 */

const HEADERS = [
  "Timestamp",
  "Session ID",
  "Session Label",
  "Class Time",
  "New Student",
  "Late/Transfer",
  "First Name",
  "Last Name",
  "DOB",
  "Belt Rank",
  "Guardian First",
  "Guardian Last",
  "Guardian Email",
  "Guardian Phone",
  "Guardian 2 First",
  "Guardian 2 Last",
  "Guardian 2 Email",
  "Guardian 2 Phone",
  "Emergency Contact",
  "Emergency Phone",
  "Has Medical Conditions",
  "Medical Notes",
  "Membership Status",
  "Membership Org",
  "Membership ID#",
  "Membership Expires",
  "Photo Consent",
  "Signed By",
  "Auto-Renew", // Legacy column retained for alignment. New registrations always write No.
  "Session Fee Charged",
  "Paid",
  "Family Extras Note",
  "Receipt Number",
  "Payment Status",
  "Stripe Checkout Session ID",
  "Receipt JSON",
  "Receipt Email Sent",
  "Email Opt-In",
];
const LAST_COLUMN = "AL"; // matches HEADERS.length (38 columns, A..AL)
const PAID_COLUMN = "AE"; // index 30 (0-based) — must match "Paid"'s position in HEADERS
const PAYMENT_STATUS_COLUMN = "AH";
const RECEIPT_EMAIL_SENT_COLUMN = "AK";

const GUEST_SHEET_NAME = "Guest Registrations";
const GUEST_HEADERS = [
  "Check-In Date",
  "First Name",
  "Last Name",
  "Home Dojo / Club",
  "Membership Org",
  "Membership ID",
  "One-Month Pass",
  "Emergency Contact",
  "Emergency Phone",
  "Medical Conditions",
  "Medical Notes",
  "Minor",
  "Guardian Relationship",
  "Signed By",
  "Waiver Signed",
];
const GUEST_LAST_COLUMN = "O";

const GEAR_SHEET_NAME = "Gear Orders";
const GEAR_HEADERS = [
  "Order Date",
  "Buyer / Guardian",
  "Student Name",
  "Receipt / Order #",
  "Item",
  "Size",
  "Quantity",
  "Amount",
  "Paid",
  "Approved By",
  "Distributed",
  "Distributed Date",
  "Notes",
];
const GEAR_LAST_COLUMN = "M";

const WELCOME_SENDS_SHEET_NAME = "Welcome Packet Sends";
const WELCOME_SENDS_HEADERS = [
  "Session ID",
  "Guardian Email",
  "Guardian Name",
  "Student Names",
  "Sent At",
  "Scheduled Date / Trigger",
  "Resend Email ID",
];

export interface GearOrderRow {
  orderDate: string;
  buyerName: string;
  studentName: string;
  orderNumber: string;
  item: string;
  size: string;
  quantity: number;
  amount: number;
  paid: boolean;
  approvedBy?: string;
  notes?: string;
}


function getAuth() {
  const keyJson = process.env.GOOGLE_SERVICE_ACCOUNT_KEY;
  if (!keyJson) return null;
  try {
    const key = JSON.parse(keyJson);
    return new google.auth.GoogleAuth({
      credentials: key,
      scopes: ["https://www.googleapis.com/auth/spreadsheets"],
    });
  } catch {
    return null;
  }
}

export function getSheetId() {
  return process.env.GOOGLE_SHEET_ID || null;
}

export function sheetsConfigured() {
  return !!getAuth() && !!getSheetId();
}

export async function getSheetsClient() {
  const auth = getAuth();
  if (!auth) return null;
  return google.sheets({ version: "v4", auth });
}

async function ensureHeaders() {
  const sheets = await getSheetsClient();
  const sheetId = getSheetId();
  if (!sheets || !sheetId) return;

  // Migrate the legacy registration sheet by physically removing the old "Gi Size"
  // column so all existing data stays aligned with the current schema.
  const headerProbe = await sheets.spreadsheets.values.get({ spreadsheetId: sheetId, range: "'Registration Data'!A1:AM1" });
  const existingHeaders = headerProbe.data.values?.[0] || [];
  if (existingHeaders[26] === "Gi Size") {
    const spreadsheet = await sheets.spreadsheets.get({
      spreadsheetId: sheetId,
      fields: "sheets.properties(sheetId,index,title)",
    });
    const firstSheetId = spreadsheet.data.sheets?.find((sheet) => sheet.properties?.title === "Registration Data")?.properties?.sheetId;
    if (typeof firstSheetId === "number") {
      await sheets.spreadsheets.batchUpdate({
        spreadsheetId: sheetId,
        requestBody: {
          requests: [{
            deleteDimension: {
              range: {
                sheetId: firstSheetId,
                dimension: "COLUMNS",
                startIndex: 26,
                endIndex: 27,
              },
            },
          }],
        },
      });
    }
  }

  const res = await sheets.spreadsheets.values.get({ spreadsheetId: sheetId, range: `'Registration Data'!A1:${LAST_COLUMN}1` });
  const currentHeaders = res.data.values?.[0] || [];
  if (HEADERS.some((header, index) => currentHeaders[index] !== header)) {
    await sheets.spreadsheets.values.update({
      spreadsheetId: sheetId,
      range: `'Registration Data'!A1:${LAST_COLUMN}1`,
      valueInputOption: "RAW",
      requestBody: { values: [HEADERS] },
    });
  }
}

export async function appendRegistration(row: string[]) {
  return appendRegistrations([row]);
}

export async function appendRegistrations(rows: string[][]) {
  const sheets = await getSheetsClient();
  const sheetId = getSheetId();
  if (!sheets || !sheetId) throw new Error("Google Sheets isn't connected yet.");
  await ensureHeaders();
  await sheets.spreadsheets.values.append({
    spreadsheetId: sheetId,
    range: "'Registration Data'!A1",
    valueInputOption: "RAW",
    insertDataOption: "INSERT_ROWS",
    requestBody: { values: rows },
  });
}


async function ensureGearHeaders() {
  const sheets = await getSheetsClient();
  const sheetId = getSheetId();
  if (!sheets || !sheetId) return;

  const res = await sheets.spreadsheets.values.get({
    spreadsheetId: sheetId,
    range: `'${GEAR_SHEET_NAME}'!A1:${GEAR_LAST_COLUMN}1`,
  });
  const currentHeaders = res.data.values?.[0] || [];
  if (GEAR_HEADERS.some((header, index) => currentHeaders[index] !== header)) {
    await sheets.spreadsheets.values.update({
      spreadsheetId: sheetId,
      range: `'${GEAR_SHEET_NAME}'!A1:${GEAR_LAST_COLUMN}1`,
      valueInputOption: "RAW",
      requestBody: { values: [GEAR_HEADERS] },
    });
  }
}

/**
 * Writes a paid merchandise order to the Gear Orders tab exactly once.
 * Stripe may retry webhooks, so the order number is checked before appending.
 */
export async function appendPaidGearOrderRowsIfMissing(rows: GearOrderRow[]) {
  if (!rows.length) return { appended: false };

  const sheets = await getSheetsClient();
  const sheetId = getSheetId();
  if (!sheets || !sheetId) throw new Error("Google Sheets isn't connected yet.");

  await ensureGearHeaders();

  const orderNumber = rows[0].orderNumber;
  const existing = await sheets.spreadsheets.values.get({
    spreadsheetId: sheetId,
    range: `'${GEAR_SHEET_NAME}'!D2:D`,
  });
  const alreadyExists = (existing.data.values || []).some((row) => row[0] === orderNumber);
  if (alreadyExists) return { appended: false };

  const values = rows.map((row) => [
    row.orderDate,
    row.buyerName,
    row.studentName,
    row.orderNumber,
    row.item,
    row.size,
    String(row.quantity),
    row.amount.toFixed(2),
    row.paid ? "Yes" : "No",
    row.approvedBy || "",
    "No",
    "",
    row.notes || "",
  ]);

  await sheets.spreadsheets.values.append({
    spreadsheetId: sheetId,
    range: `'${GEAR_SHEET_NAME}'!A1`,
    valueInputOption: "RAW",
    insertDataOption: "INSERT_ROWS",
    requestBody: { values },
  });

  return { appended: true };
}


export async function ensureSheetTabExists(title: string) {
  const sheets = await getSheetsClient();
  const sheetId = getSheetId();
  if (!sheets || !sheetId) throw new Error("Google Sheets isn't connected yet.");

  const spreadsheet = await sheets.spreadsheets.get({
    spreadsheetId: sheetId,
    fields: "sheets.properties.title",
  });
  const exists = (spreadsheet.data.sheets || []).some((sheet) => sheet.properties?.title === title);
  if (!exists) {
    await sheets.spreadsheets.batchUpdate({
      spreadsheetId: sheetId,
      requestBody: {
        requests: [{ addSheet: { properties: { title } } }],
      },
    });
  }
}

async function ensureGuestHeaders() {
  const sheets = await getSheetsClient();
  const sheetId = getSheetId();
  if (!sheets || !sheetId) return;

  await ensureSheetTabExists(GUEST_SHEET_NAME);
  const res = await sheets.spreadsheets.values.get({
    spreadsheetId: sheetId,
    range: `'${GUEST_SHEET_NAME}'!A1:${GUEST_LAST_COLUMN}1`,
  });
  const currentHeaders = res.data.values?.[0] || [];
  if (GUEST_HEADERS.some((header, index) => currentHeaders[index] !== header)) {
    await sheets.spreadsheets.values.update({
      spreadsheetId: sheetId,
      range: `'${GUEST_SHEET_NAME}'!A1:${GUEST_LAST_COLUMN}1`,
      valueInputOption: "RAW",
      requestBody: { values: [GUEST_HEADERS] },
    });
  }
}

export async function appendGuestRegistration(row: {
  checkInDate: string;
  firstName: string;
  lastName: string;
  homeDojo: string;
  membershipOrg: string;
  membershipId: string;
  oneMonthPass: boolean;
  emergencyContact: string;
  emergencyPhone: string;
  hasMedicalConditions: string;
  medicalNotes: string;
  isMinor: boolean;
  guardianRelationship: string;
  signedByName: string;
}) {
  const sheets = await getSheetsClient();
  const sheetId = getSheetId();
  if (!sheets || !sheetId) throw new Error("Google Sheets isn't connected yet.");

  await ensureGuestHeaders();
  await sheets.spreadsheets.values.append({
    spreadsheetId: sheetId,
    range: `'${GUEST_SHEET_NAME}'!A1`,
    valueInputOption: "RAW",
    insertDataOption: "INSERT_ROWS",
    requestBody: {
      values: [[
        row.checkInDate,
        row.firstName,
        row.lastName,
        row.homeDojo,
        row.membershipOrg,
        row.membershipId,
        row.oneMonthPass ? "Yes" : "No",
        row.emergencyContact,
        row.emergencyPhone,
        row.hasMedicalConditions,
        row.medicalNotes,
        row.isMinor ? "Yes" : "No",
        row.guardianRelationship,
        row.signedByName,
        "Yes",
      ]],
    },
  });
}

export interface RosterRow {
  revision: string;
  rowNumber: number; // the Sheet's actual row — needed to target updates like marking paid
  timestamp: string;
  sessionId: string;
  sessionLabel: string;
  classTime: string;
  isNewStudent: boolean;
  isLateOrTransfer: boolean;
  firstName: string;
  lastName: string;
  dateOfBirth: string;
  beltRank: string;
  guardianFirstName: string;
  guardianLastName: string;
  guardianEmail: string;
  guardianPhone: string;
  guardian2FirstName: string;
  guardian2LastName: string;
  guardian2Email: string;
  guardian2Phone: string;
  emergencyContact: string;
  emergencyPhone: string;
  hasMedicalConditions: string;
  medicalNotes: string;
  membershipStatus: string;
  membershipOrg: string;
  membershipIdNumber: string;
  membershipExpires: string;
  photoConsent: string;
  signedByName: string;
  sessionFeeCharged: string;
  paid: boolean;
  familyExtrasNote: string;
  emailOptIn: boolean;
}

export async function readRoster(sessionId?: string): Promise<RosterRow[]> {
  const sheets = await getSheetsClient();
  const sheetId = getSheetId();
  if (!sheets || !sheetId) throw new Error("Google Sheets isn't connected yet.");

  const res = await sheets.spreadsheets.values.get({ spreadsheetId: sheetId, range: `'Registration Data'!A2:${LAST_COLUMN}` });
  const values = res.data.values || [];

  const rows: RosterRow[] = values.map((v, i) => ({
    revision: digest(v),
    rowNumber: i + 2, // +2 to account for the header row and 1-indexing
    timestamp: v[0] || "",
    sessionId: v[1] || "",
    sessionLabel: v[2] || "",
    classTime: v[3] || "",
    isNewStudent: v[4] === "Yes" || v[4] === "TRUE",
    isLateOrTransfer: v[5] === "Yes" || v[5] === "TRUE",
    firstName: v[6] || "",
    lastName: v[7] || "",
    dateOfBirth: v[8] || "",
    beltRank: v[9] || "",
    guardianFirstName: v[10] || "",
    guardianLastName: v[11] || "",
    guardianEmail: v[12] || "",
    guardianPhone: v[13] || "",
    guardian2FirstName: v[14] || "",
    guardian2LastName: v[15] || "",
    guardian2Email: v[16] || "",
    guardian2Phone: v[17] || "",
    emergencyContact: v[18] || "",
    emergencyPhone: v[19] || "",
    hasMedicalConditions: v[20] || "",
    medicalNotes: v[21] || "",
    membershipStatus: v[22] || "",
    membershipOrg: v[23] || "",
    membershipIdNumber: v[24] || "",
    membershipExpires: v[25] || "",
    photoConsent: v[26] || "",
    signedByName: v[27] || "",
    sessionFeeCharged: v[29] || "",
    paid: v[30] === "Yes" || v[30] === "TRUE",
    familyExtrasNote: v[31] || "",
    emailOptIn: v[37] !== "No",
  }));

  return rows.filter(r => r.sessionId && (!sessionId || r.sessionId === sessionId));
}

export interface WelcomePacketRecipient {
  email: string;
  guardianName: string;
  studentNames: string[];
}

async function ensureWelcomePacketSendHeaders() {
  const sheets = await getSheetsClient();
  const sheetId = getSheetId();
  if (!sheets || !sheetId) throw new Error("Google Sheets isn't connected yet.");

  await ensureSheetTabExists(WELCOME_SENDS_SHEET_NAME);
  const res = await sheets.spreadsheets.values.get({
    spreadsheetId: sheetId,
    range: `'${WELCOME_SENDS_SHEET_NAME}'!A1:G1`,
  });
  const currentHeaders = res.data.values?.[0] || [];
  if (WELCOME_SENDS_HEADERS.some((header, index) => currentHeaders[index] !== header)) {
    await sheets.spreadsheets.values.update({
      spreadsheetId: sheetId,
      range: `'${WELCOME_SENDS_SHEET_NAME}'!A1:G1`,
      valueInputOption: "RAW",
      requestBody: { values: [WELCOME_SENDS_HEADERS] },
    });
  }
}

/**
 * Returns paid new-student guardian addresses that have not received the
 * welcome packet for this session. Guardians are tracked individually so a
 * retry or a later scheduled run cannot send a duplicate to the same address.
 */
export async function listUnsentWelcomePacketRecipients(sessionId: string): Promise<WelcomePacketRecipient[]> {
  const sheets = await getSheetsClient();
  const sheetId = getSheetId();
  if (!sheets || !sheetId) throw new Error("Google Sheets isn't connected yet.");

  await ensureWelcomePacketSendHeaders();
  const [roster, sentRes] = await Promise.all([
    readRoster(sessionId),
    sheets.spreadsheets.values.get({
      spreadsheetId: sheetId,
      range: `'${WELCOME_SENDS_SHEET_NAME}'!A2:B`,
    }),
  ]);

  const sent = new Set(
    (sentRes.data.values || [])
      .filter((row) => row[0] === sessionId && row[1])
      .map((row) => String(row[1]).trim().toLowerCase())
  );
  const recipients = new Map<string, WelcomePacketRecipient>();

  for (const row of roster) {
    if (!row.isNewStudent || !row.paid) continue;
    const studentName = `${row.firstName} ${row.lastName}`.trim();
    const guardians = [
      { email: row.guardianEmail, name: `${row.guardianFirstName} ${row.guardianLastName}`.trim() },
      { email: row.guardian2Email, name: `${row.guardian2FirstName} ${row.guardian2LastName}`.trim() },
    ];

    for (const guardian of guardians) {
      const email = guardian.email.trim();
      const key = email.toLowerCase();
      if (!email || sent.has(key)) continue;
      const existing = recipients.get(key);
      if (existing) {
        if (studentName && !existing.studentNames.includes(studentName)) existing.studentNames.push(studentName);
      } else {
        recipients.set(key, {
          email,
          guardianName: guardian.name || "South Bay Judo family",
          studentNames: studentName ? [studentName] : [],
        });
      }
    }
  }

  return Array.from(recipients.values());
}

export async function markWelcomePacketEmailSent(input: {
  sessionId: string;
  recipient: WelcomePacketRecipient;
  sentAt: string;
  scheduledDate: string;
  resendEmailId?: string;
}) {
  const sheets = await getSheetsClient();
  const sheetId = getSheetId();
  if (!sheets || !sheetId) throw new Error("Google Sheets isn't connected yet.");

  await ensureWelcomePacketSendHeaders();
  const emailKey = input.recipient.email.trim().toLowerCase();
  const existing = await sheets.spreadsheets.values.get({
    spreadsheetId: sheetId,
    range: `'${WELCOME_SENDS_SHEET_NAME}'!A2:B`,
  });
  const alreadySent = (existing.data.values || []).some(
    (row) => row[0] === input.sessionId && String(row[1] || "").trim().toLowerCase() === emailKey
  );
  if (alreadySent) return { alreadySent: true };

  await sheets.spreadsheets.values.append({
    spreadsheetId: sheetId,
    range: `'${WELCOME_SENDS_SHEET_NAME}'!A1`,
    valueInputOption: "RAW",
    insertDataOption: "INSERT_ROWS",
    requestBody: {
      values: [[
        input.sessionId,
        input.recipient.email,
        input.recipient.guardianName,
        input.recipient.studentNames.join(", "),
        input.sentAt,
        input.scheduledDate,
        input.resendEmailId || "",
      ]],
    },
  });
  return { alreadySent: false };
}

export async function setPaid(rowNumber: number, paid: boolean) {
  const sheets = await getSheetsClient();
  const sheetId = getSheetId();
  if (!sheets || !sheetId) throw new Error("Google Sheets isn't connected yet.");
  await sheets.spreadsheets.values.update({
    spreadsheetId: sheetId,
    range: `'Registration Data'!${PAID_COLUMN}${rowNumber}`,
    valueInputOption: "RAW",
    requestBody: { values: [[paid ? "Yes" : "No"]] },
  });
}

export interface StoredRegistrationOrder {
  guardianName: string;
  recipients: string[];
  receipt: {
    receiptNumber: string;
    registeredAt: string;
    paymentStatus: "Payment pending" | "Payment processing" | "Payment failed" | "Paid";
    students: Array<{
      name: string;
      registrationStatus?: "NEW" | "RET";
      session: string;
      classTime: string;
      sessionFee: number;
      giLabel?: string;
      giPrice?: number;
      membershipStatus: string;
      needsUsjfMembership?: boolean;
    }>;
    gearItems: Array<{ label: string; price: number }>;
    total: number;
  };
}

/**
 * Updates every roster row that belongs to one checkout. Returns the stored
 * order payload so the Stripe webhook can send the paid receipt exactly once.
 */
export async function updateRegistrationPayment(
  receiptNumber: string,
  paymentStatus: StoredRegistrationOrder["receipt"]["paymentStatus"],
  paid: boolean
) {
  const sheets = await getSheetsClient();
  const sheetId = getSheetId();
  if (!sheets || !sheetId) throw new Error("Google Sheets isn't connected yet.");

  await ensureHeaders();
  const res = await sheets.spreadsheets.values.get({
    spreadsheetId: sheetId,
    range: `'Registration Data'!A2:${LAST_COLUMN}`,
  });
  const values = res.data.values || [];
  const matchingRows = values
    .map((row, index) => ({ row, rowNumber: index + 2 }))
    .filter(({ row }) => row[32] === receiptNumber);

  if (matchingRows.length === 0) {
    throw new Error(`Registration ${receiptNumber} was not found.`);
  }

  const receiptEmailAlreadySent = matchingRows.every(({ row }) => row[36] === "Yes" || row[36] === "TRUE");
  await sheets.spreadsheets.values.batchUpdate({
    spreadsheetId: sheetId,
    requestBody: {
      valueInputOption: "RAW",
      data: matchingRows.flatMap(({ rowNumber }) => [
        { range: `'Registration Data'!${PAID_COLUMN}${rowNumber}`, values: [[paid ? "Yes" : "No"]] },
        { range: `'Registration Data'!${PAYMENT_STATUS_COLUMN}${rowNumber}`, values: [[paymentStatus]] },
      ]),
    },
  });

  const storedJson = matchingRows[0].row[35];
  if (!storedJson) throw new Error(`Registration ${receiptNumber} is missing its receipt data.`);
  const order = JSON.parse(storedJson) as StoredRegistrationOrder;
  order.receipt.paymentStatus = paymentStatus;

  return { order, receiptEmailAlreadySent };
}

export async function markRegistrationReceiptEmailSent(receiptNumber: string) {
  const sheets = await getSheetsClient();
  const sheetId = getSheetId();
  if (!sheets || !sheetId) throw new Error("Google Sheets isn't connected yet.");

  const res = await sheets.spreadsheets.values.get({
    spreadsheetId: sheetId,
    range: `'Registration Data'!A2:${LAST_COLUMN}`,
  });
  const rowNumbers = (res.data.values || [])
    .map((row, index) => ({ row, rowNumber: index + 2 }))
    .filter(({ row }) => row[32] === receiptNumber)
    .map(({ rowNumber }) => rowNumber);

  if (rowNumbers.length === 0) throw new Error(`Registration ${receiptNumber} was not found.`);

  await sheets.spreadsheets.values.batchUpdate({
    spreadsheetId: sheetId,
    requestBody: {
      valueInputOption: "RAW",
      data: rowNumbers.map((rowNumber) => ({
        range: `'Registration Data'!${RECEIPT_EMAIL_SENT_COLUMN}${rowNumber}`,
        values: [["Yes"]],
      })),
    },
  });
}


/**
 * Match a historical South Bay Judo student using the stable 2026 master
 * roster. This is a READ-ONLY identity check. It never exposes historical
 * contact details or modifies old roster sheets.
 *
 * The 2026 master stores name in D, birth month/day/year in G/H/I, and
 * the contact record in DZ:EF (emails ED and EF). Require name, DOB,
 * and one prior contact email to match before confirming a returning
 * student, including when the new checkout is still pending.
 */
export async function matchesHistoricalStudent(
  firstName: string,
  lastName: string,
  dob: string,
  guardianEmail: string
): Promise<boolean> {
  const sheets = await getSheetsClient();
  const sheetId = getSheetId();
  if (!sheets || !sheetId) throw new Error("Google Sheets isn't connected yet.");

  const normalize = (value: unknown) =>
    String(value ?? "").normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
  const [year, month, day] = dob.split("-");
  if (!year || !month || !day) return false;

  const { data } = await sheets.spreadsheets.values.batchGet({
    spreadsheetId: sheetId,
    ranges: [
      "'5Q-2026-M-ROSTER'!D3:I",
      "'5Q-2026-M-ROSTER'!DZ3:EF",
    ],
  });
  const identityRows = data.valueRanges?.[0]?.values || [];
  const contactRows = data.valueRanges?.[1]?.values || [];
  const expectedName = normalize(lastName + ", " + firstName);
  const expectedEmail = normalize(guardianEmail);

  return identityRows.some((row, i) => {
    const rosterName = normalize(row[0]);
    if (rosterName !== expectedName) return false;
    const rowMonth = Number(row[3]);
    const rowDay = Number(row[4]);
    const rowYear = Number(row[5]);
    if (
      rowYear !== Number(year) ||
      rowMonth !== Number(month) ||
      rowDay !== Number(day)
    ) return false;
    const contactRow = contactRows[i] || [];
    // Also verify that the contact row belongs to the same person, since
    // batchGet ranges may have sparse trailing cells.
    if (normalize(contactRow[0]) !== expectedName) return false;
    const previousEmails = [contactRow[4], contactRow[6]];
    return previousEmails.some((value) =>
      String(value ?? "")
        .split(/[;,]/)
        .some((email) => normalize(email) === expectedEmail)
    );
  });
}


/**
 * Data for an email-verified returning-student prefill. Never expose this
 * function directly as a public API: the caller must first verify that the
 * recipient controls an email already associated with the prior student.
 */
export interface ReturningStudentCandidate {
  family?: ReturningStudentCandidate["student"][];
  verifiedEmails: string[];
  student: {
    firstName: string;
    lastName: string;
    dateOfBirth: string;
    beltRank: string;
    emergencyContact: string;
    emergencyPhone: string;
  };
  historicalContacts: Array<{ email: string; phone: string }>;
  registrationRows: RosterRow[];
}

/** Read only the student/contact columns needed to find a verified family. */
export async function findReturningStudentCandidate(
  firstName: string,
  lastName: string,
  dateOfBirth: string,
  verifiedRecipient?: string
): Promise<ReturningStudentCandidate | null> {
  const sheets = await getSheetsClient();
  const sheetId = getSheetId();
  if (!sheets || !sheetId) throw new Error("Google Sheets isn't connected yet.");

  const norm = (v: unknown) =>
    String(v ?? "").normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
  const normEmail = (v: unknown) => norm(v);
  const emailParts = (v: unknown) =>
    String(v ?? "").split(/[,;\s]+/).map(normEmail).filter((e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e));
  const [year, month, day] = dateOfBirth.split("-");
  const expectedName = norm(lastName + ", " + firstName);

  const [allRows, historical] = await Promise.all([
    readRoster(),
    sheets.spreadsheets.values.batchGet({
      spreadsheetId: sheetId,
      ranges: [
        "'5Q-2026-M-ROSTER'!D3:I",
        "'5Q-2026-M-ROSTER'!DZ3:EF",
      ],
    }),
  ]);

  const registrationRows = allRows
    .filter((r) =>
      norm(r.firstName) === norm(firstName) &&
      norm(r.lastName) === norm(lastName) &&
      r.dateOfBirth.trim() === dateOfBirth)
    .sort((a, b) => b.rowNumber - a.rowNumber);

  const identityRows = historical.data.valueRanges?.[0]?.values || [];
  const contactRows = historical.data.valueRanges?.[1]?.values || [];
  const historicalContacts: Array<{ email: string; phone: string }> = [];
  for (let i = 0; i < identityRows.length; i += 1) {
    const row = identityRows[i];
    const contact = contactRows[i] || [];
    if (
      norm(row[0]) !== expectedName ||
      Number(row[3]) !== Number(month) ||
      Number(row[4]) !== Number(day) ||
      Number(row[5]) !== Number(year) ||
      norm(contact[0]) !== expectedName
    ) continue;
    for (const e of emailParts(contact[4])) historicalContacts.push({ email: e, phone: String(contact[3] || "").trim() });
    for (const e of emailParts(contact[6])) historicalContacts.push({ email: e, phone: String(contact[5] || "").trim() });
  }

  // Never trust an email supplied by an abandoned checkout unless the child
  // also exists in the historical roster. Only PAID online registrations
  // independently establish returning-student status.
  const paidRows = registrationRows.filter((r) => r.paid);
  const verifiedEmails = Array.from(new Set([
    ...historicalContacts.map((c) => c.email),
    ...paidRows.flatMap((r) => [...emailParts(r.guardianEmail), ...emailParts(r.guardian2Email)]),
  ]));

  if (!verifiedEmails.length) return null;

  const recipient = normEmail(verifiedRecipient);
  if (recipient && !verifiedEmails.includes(recipient)) return null;
  const owns = (r: RosterRow) => [r.guardianEmail,r.guardian2Email].some(e=>emailParts(e).includes(recipient));
  const eligible = recipient ? paidRows.filter(owns) : paidRows;
  const student = {
    firstName, lastName, dateOfBirth,
    beltRank: eligible[0]?.beltRank || "",
    emergencyContact: eligible[0]?.emergencyContact || "",
    emergencyPhone: eligible[0]?.emergencyPhone || "",
  };
  const family = new Map<string,typeof student>();
  function include(child:typeof student) {
    const dob = child.dateOfBirth;
    if (!child.firstName.trim() || !child.lastName.trim() || !/^\d{4}-\d\d-\d\d$/.test(dob)
      || !Number.isFinite(Date.parse(dob)) || new Date(dob).toISOString().slice(0,10)!==dob) return;
    const key = JSON.stringify([norm(child.firstName),norm(child.lastName),dob]);
    if (!family.has(key)) family.set(key,child);
  }
  if (recipient) {
    include(student);
    for (const r of allRows.slice().reverse()) {
      if (!r.paid || !owns(r)) continue;
      include({firstName:r.firstName,lastName:r.lastName,dateOfBirth:r.dateOfBirth.trim(),
        beltRank:r.beltRank,emergencyContact:r.emergencyContact,emergencyPhone:r.emergencyPhone});
    }
    identityRows.forEach((v,i)=>{
      const contact = contactRows[i];
      if (!contact || norm(v[0])!==norm(contact[0]) ||
          ![contact[4],contact[6]].some(e=>emailParts(e).includes(recipient))) return;
      const parts=String(v[0]||"").split(",").map(p=>p.trim());
      if(parts.length!==2) return;
      const dob=[v[5],v[3],v[4]].map(x=>String(x||"").trim().padStart(2,"0")).join("-");
      include({firstName:parts[1],lastName:parts[0],dateOfBirth:dob,beltRank:"",emergencyContact:"",emergencyPhone:""});
    });
  }
  return { verifiedEmails, historicalContacts, registrationRows:eligible, student,
    family:recipient ? Array.from(family.values()) : undefined };
}

/**
 * Produce family fields only AFTER the short-lived email token has been
 * decrypted. The verified recipient's own contact details take priority;
 * do not reveal a separate guardian's email or phone to that recipient.
 */
export function returningPrefillForEmail(
  candidate: ReturningStudentCandidate,
  verifiedEmail: string
) {
  const email = verifiedEmail.trim().toLowerCase();
  if (!candidate.verifiedEmails.includes(email)) return null;

  const ownRow = candidate.registrationRows.find((r) =>
    r.guardianEmail.toLowerCase().trim() === email ||
    r.guardian2Email.toLowerCase().trim() === email
  );
  const secondary = ownRow && ownRow.guardian2Email.toLowerCase().trim() === email &&
    ownRow.guardianEmail.toLowerCase().trim() !== email;
  const historic = candidate.historicalContacts.find((r) => r.email === email);
  return {
    guardian: {
      firstName: ownRow ? (secondary ? ownRow.guardian2FirstName : ownRow.guardianFirstName) : "",
      lastName: ownRow ? (secondary ? ownRow.guardian2LastName : ownRow.guardianLastName) : "",
      email,
      phone: (ownRow ? (secondary ? ownRow.guardian2Phone : ownRow.guardianPhone) : "") || historic?.phone || "",
      emailOptIn: ownRow?.emailOptIn ?? true,
    },
    student: candidate.student,
  };
}


// The Instructors tab remains the master source for the instructor rows in
// the quarter's grouped registration roster. A single instructor/session
// registration is updated in place if submitted again.
const INSTRUCTOR_HEADERS = [
  "Date","First Name","Last Name","Email","Phone","Session","Class","Belt Rank",
  "USJF Membership #","USJF Exp","USJF Auto-Renew","USA Membership #","USA Exp",
  "USA Coach Cert","USA Coach Exp","SafeSport Exp","CDC Exp","Background Exp",
  "First Aid / CPR / AED Expiration","Emergency Contact","Emergency Phone",
  "Medical","Med Notes","Reg Status","Needs Attention","Waiver Signed By","Waiver Signed At","Photo/Video Consent",
];

async function verifyInstructorHeader() {
  const sheets = await getSheetsClient();
  const spreadsheetId = getSheetId();
  if (!sheets || !spreadsheetId) throw new Error("Google Sheets is unavailable.");
  const res = await sheets.spreadsheets.values.get({
    spreadsheetId, range: "'Instructors'!A1:AB1",
  });
  const headers = res.data.values?.[0] || [];
  if (INSTRUCTOR_HEADERS.some((expected, i) => headers[i] !== expected)) {
    throw new Error("Instructors sheet headers do not match the registration form. No data was saved.");
  }
  return { sheets, spreadsheetId };
}


export interface AdminGuestRow {
  rowNumber: number;
  checkInDate: string;
  firstName: string;
  lastName: string;
  homeDojo: string;
  membershipOrg: string;
  membershipId: string;
  oneMonthPass: boolean;
  emergencyContact: string;
  emergencyPhone: string;
  hasMedicalConditions: string;
  medicalNotes: string;
  isMinor: boolean;
  guardianRelationship: string;
  signedByName: string;
  waiverSigned: boolean;
}

export async function readAdminGuests(): Promise<AdminGuestRow[]> {
  const sheets = await getSheetsClient();
  const spreadsheetId = getSheetId();
  if (!sheets || !spreadsheetId) throw new Error("Google Sheets is unavailable.");
  const res = await sheets.spreadsheets.values.get({
    spreadsheetId, range: "'Guest Registrations'!A1:O",
  });
  const values = res.data.values || [];
  if (GUEST_HEADERS.some((header, index) => values[0]?.[index] !== header)) {
    throw new Error("Guest Registrations headers do not match.");
  }
  return values.slice(1).map((v, index) => ({
    rowNumber: index + 2,
    checkInDate: v[0] || "",
    firstName: v[1] || "",
    lastName: v[2] || "",
    homeDojo: v[3] || "",
    membershipOrg: v[4] || "",
    membershipId: v[5] || "",
    oneMonthPass: /^(yes|true)$/i.test(v[6] || ""),
    emergencyContact: v[7] || "",
    emergencyPhone: v[8] || "",
    hasMedicalConditions: v[9] || "",
    medicalNotes: v[10] || "",
    isMinor: /^(yes|true)$/i.test(v[11] || ""),
    guardianRelationship: v[12] || "",
    signedByName: v[13] || "",
    waiverSigned: /^(yes|true)$/i.test(v[14] || ""),
  })).filter(row => row.firstName || row.lastName);
}

export interface AdminInstructorRow {
  rowNumber: number;
  date: string;
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  session: string;
  classes: string;
  beltRank: string;
  usjfNumber: string;
  usjfExpiration: string;
  usaNumber: string;
  usaExpiration: string;
  safeSportExpiration: string;
  concussionExpiration: string;
  backgroundExpiration: string;
  firstAidExpiration: string;
  emergencyContact: string;
  emergencyPhone: string;
  hasMedicalConditions: string;
  medicalNotes: string;
  registrationStatus: string;
  needsAttention: string;
  waiverSignedBy: string;
  waiverSignedAt: string;
  photoConsent: string;
}

export async function readAdminInstructors(): Promise<AdminInstructorRow[]> {
  const { sheets, spreadsheetId } = await verifyInstructorHeader();
  const res = await sheets.spreadsheets.values.get({
    spreadsheetId, range: "'Instructors'!A2:AB",
  });
  return (res.data.values || []).map((v, index) => ({
    rowNumber: index + 2,
    date: v[0] || "",
    firstName: v[1] || "",
    lastName: v[2] || "",
    email: v[3] || "",
    phone: v[4] || "",
    session: v[5] || "",
    classes: v[6] || "",
    beltRank: v[7] || "",
    usjfNumber: v[8] || "",
    usjfExpiration: v[9] || "",
    usaNumber: v[11] || "",
    usaExpiration: v[12] || "",
    safeSportExpiration: v[15] || "",
    concussionExpiration: v[16] || "",
    backgroundExpiration: v[17] || "",
    firstAidExpiration: v[18] || "",
    emergencyContact: v[19] || "",
    emergencyPhone: v[20] || "",
    hasMedicalConditions: v[21] || "",
    medicalNotes: v[22] || "",
    registrationStatus: v[23] || "",
    needsAttention: v[24] || "",
    waiverSignedBy: v[25] || "",
    waiverSignedAt: v[26] || "",
    photoConsent: v[27] || "",
  })).filter(row => row.firstName || row.lastName);
}

export async function readInstructorRegistration(email: string) {
  const { sheets, spreadsheetId } = await verifyInstructorHeader();
  const res = await sheets.spreadsheets.values.get({
    spreadsheetId, range: "'Instructors'!A2:AB",
  });
  const match = (res.data.values || []).filter((row) =>
    String(row[3] || "").trim().toLowerCase() === email.trim().toLowerCase()
  );
  if (!match.length) return null;
  return match[match.length - 1];
}

export async function saveInstructorRegistration(row: string[]) {
  if (row.length !== INSTRUCTOR_HEADERS.length) {
    throw new Error("Instructor form contains an unexpected number of fields.");
  }
  const { sheets, spreadsheetId } = await verifyInstructorHeader();
  const existing = await sheets.spreadsheets.values.get({
    spreadsheetId, range: "'Instructors'!D2:F",
  });
  const matchIndex = (existing.data.values || []).findIndex((r) =>
    String(r[0] || "").trim().toLowerCase() === row[3].trim().toLowerCase() &&
    String(r[2] || "").trim() === row[5].trim()
  );
  if (matchIndex >= 0) {
    await sheets.spreadsheets.values.update({
      spreadsheetId,
      range: "'Instructors'!A" + (matchIndex + 2) + ":AB" + (matchIndex + 2),
      valueInputOption: "RAW",
      requestBody: { values: [row] },
    });
    return "updated";
  }
  await sheets.spreadsheets.values.append({
    spreadsheetId,
    range: "'Instructors'!A1:AB",
    valueInputOption: "RAW",
    insertDataOption: "INSERT_ROWS",
    requestBody: { values: [row] },
  });
  return "registered";
}

// Registration and gear updates share one atomic Sheets batch with the audit entry.
export class RegistrationEditError extends Error {}
const digest = (v: unknown) => createHash("sha256").update(JSON.stringify(v)).digest("hex");
const LOG = "Registration History";
const logHeaders = ["Time (UTC)", "Registration key", "Receipt", "Student", "Admin (entered)", "Reason", "Changes", "Adjustment USD"];
const marker = "Admin gi: ";
const clean = (v: unknown, limit = 160) => {
  if (typeof v !== "string" || v.length > limit || /[\r\n\0]/.test(v))
    throw new RegistrationEditError("Check your entry length and remove any line breaks.");
  return v.trim();
};
const cells = (items: string[]) => ({values: items.map(stringValue => ({userEnteredValue:{stringValue}}))});
const yes = (s:string) => /^(true|yes)$/i.test(s);
const stale = "This record changed. Close the editor and refresh the roster before editing.";

export async function editRegistration(body: {
  rowNumber:number; action:"read"|"save"; revision:string; version:string;
  actor:string; reason:string; fields:FormValues; adjustment:string; gi:string; gearPaid:string;
}) {
  const sheets = await getSheetsClient();
  const spreadsheetId = getSheetId();
  if (!sheets || !spreadsheetId) throw new RegistrationEditError("Google Sheets is unavailable.");
  const meta = await sheets.spreadsheets.get({spreadsheetId, fields:"sheets(properties(sheetId,title))"});
  const idFor = (title:string) => meta.data.sheets?.find(s => s.properties?.title === title)?.properties?.sheetId;
  const rid = idFor("Registration Data"), gid = idFor(GEAR_SHEET_NAME);
  let lid = idFor(LOG);
  if (rid == null || gid == null) throw new RegistrationEditError("Registration Data or Gear Orders is missing.");
  const ranges = ["'Registration Data'!A1:AL", "'Gear Orders'!A1:M"];
  if (lid != null) ranges.push("'Registration History'!A1:H");
  const res = await sheets.spreadsheets.values.batchGet({spreadsheetId,ranges});
  const rows = (i:number):string[][] => res.data.valueRanges?.[i]?.values || [];
  const reg = rows(0), gear = rows(1), log = rows(2);
  if (HEADERS.some((h,i)=>reg[0]?.[i]!==h) || GEAR_HEADERS.some((h,i)=>gear[0]?.[i]!==h) ||
    (lid!=null && logHeaders.some((h,i)=>log[0]?.[i]!==h)))
    throw new RegistrationEditError("A sheet header has changed. Check the column layout before editing.");
  const n = body.rowNumber - 1, row = reg[n];
  if (!row?.[1] || !row[6] || !row[7] || digest(row)!==body.revision) throw new RegistrationEditError(stale);
  const name = row[6]+" "+row[7], receipt = row[32] || "";
  const key = digest([receipt,row[0],name,row[8]]);
  const linked = gear.map((g,i)=>({g,i})).filter(({g})=>
    !!receipt && g[3]===receipt && /^(Judo Gi|Gi|White Judo Gi)$/i.test(g[4]) );
  const mine = linked.filter(({g})=>g[2]?.trim().toLowerCase()===name.toLowerCase());
  const existing = mine[0];
  const locked = mine.length>1 || !!existing && (yes(existing.g[10]) || existing.g[11] || Number(existing.g[6])!==1);
  const extra = row[31] || "";
  const note = extra.split(" | ").find(s=>s.startsWith(marker))?.slice(marker.length);
  const gi = existing ? GI_PURCHASE_SIZES.find(s=>s.label===existing.g[5])?.id || "legacy" :
    (note==="Owned" || (!note && extra.startsWith("Already owns a South Bay Judo gi"))) ? "owned" : "";
  const gearPaid = existing && yes(existing.g[8]) ? "Yes" : "No";
  const history = log.filter(h=>h[1]===key).reverse();
  const fields:FormValues = {};
  for (const i of editableColumns) fields[i] = [4,5,30].includes(i) ? (yes(row[i])?"Yes":"No") : row[i] || "";
  const snapshot:EditSnapshot = {
    version:digest([row,linked,history.length]),fields,labels:HEADERS,receipt,payment:row[33]||"",
    gi,gearPaid,gearLocked:!!locked || !receipt,
    gearInfo:linked.map(({g})=>[g[2]||"Family",g[5],"Qty "+g[6],yes(g[8])?"Paid":"Unpaid",yes(g[10])?"Distributed":""].filter(Boolean).join(" · ")).join("; "),
    history:history.map(h=>[h[0],h[4],h[5],h[6],h[7]||""])
  };
  if (body.action==="read") return snapshot;
  if (body.version!==snapshot.version) throw new RegistrationEditError(stale);
  const actor = clean(body.actor,200), reason=clean(body.reason,300);
  if (!actor || !reason) throw new RegistrationEditError("Enter your name and the reason for the change.");
  const next = [...row], changes:string[]=[];
  const set = (i:number,value:string) => {
    if ((row[i]||"")===value) return;
    next[i]=value;
    if (i!==31) changes.push(HEADERS[i]+" · "+(row[i]||"—")+" → "+(value||"—"));
  };
  for (const i of editableColumns) {
    if (body.fields?.[i]===fields[i]) continue;
    const value=clean(body.fields?.[i]);
    if ([4,5,30].includes(i) && !["Yes","No"].includes(value)) throw new RegistrationEditError("Invalid status.");
    if ([12,16].includes(i) && (value || i===12) && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value))
      throw new RegistrationEditError("Enter a valid guardian email.");
    if ([10,11,13,18,19].includes(i) && !value) throw new RegistrationEditError(HEADERS[i]+" cannot be cleared.");
    if (i===22 && !["none","current"].includes(value)) throw new RegistrationEditError("Invalid membership status.");
    if (i===25 && value && (!/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0,10)!==value))
      throw new RegistrationEditError("Enter membership expiration as YYYY-MM-DD.");
    set(i,value);
  }
  if (next[22]==="current" && (!next[24]||!next[23]) && [22,23,24].some(i=>row[i]!==next[i]))
    throw new RegistrationEditError("Enter the membership organization and number.");
  if (next[1]!==row[1] || next[3]!==row[3] || next[4]!==row[4]) {
    const config=await getSiteConfig();
    const session=config.sessions.find(s=>s.id===next[1]), cls=config.classTimes.find(c=>c.label===next[3]);
    if (!session || !cls || (["sess_5q","sess_2027_5q"].includes(next[1]) && !["ct1","ct2"].includes(cls.id)))
      throw new RegistrationEditError("Select a valid session and class.");
    if (!session.allowNew && yes(next[4])) throw new RegistrationEditError("This session is for returning students only.");
    if (next[1]!==row[1]) {
      if (reg.some((v,i)=>i!==n && v[1]===next[1] && v[6]===row[6] && v[7]===row[7] && v[8]===row[8]))
        throw new RegistrationEditError("This student already has a record in the destination session.");
      set(2,session.label); set(5,"Yes");
    }
  }
  if (next[30]!==row[30]) set(33,yes(next[30])?"Paid (manual)":"Unpaid (manual)");
  const amount=clean(body.adjustment,14);
  if (amount && (!/^-?\d{1,8}(\.\d{1,2})?$/.test(amount)||!Number(amount)))
    throw new RegistrationEditError("Enter a nonzero adjustment in dollars with up to two decimal places.");
  if (amount) changes.push("Manual payment adjustment $"+Number(amount).toFixed(2));
  const requests:sheets_v4.Schema$Request[]=[];
  const write = (sheetId:number,rowIndex:number,columnIndex:number,values:string[]) =>
    requests.push({updateCells:{start:{sheetId,rowIndex,columnIndex},rows:[cells(values)],fields:"userEnteredValue"}});
  const append = (sheetId:number,values:string[]) =>
    requests.push({appendCells:{sheetId,rows:[cells(values)],fields:"userEnteredValue"}});
  if (body.gi!==gi || body.gearPaid!==gearPaid) {
    if (snapshot.gearLocked) throw new RegistrationEditError("Check distributed, shared or unlinked orders in Gear Orders.");
    const size=GI_PURCHASE_SIZES.find(g=>g.id===body.gi);
    if (!["Yes","No"].includes(body.gearPaid) || (!size && body.gi!=="owned") || (existing && !size))
      throw new RegistrationEditError("Choose a valid gi size. An existing order cannot be erased.");
    if (size) {
      if (existing) {
        const {g,i}=existing;
        if (size.id!==gi) {
          write(gid,i,5,[size.label]);
          changes.push("Gi size · "+g[5]+" → "+size.label+" (original amount preserved)");
        }
        if (gearPaid!==body.gearPaid) {
          write(gid,i,8,[body.gearPaid]);
          changes.push("Gi paid · "+gearPaid+" → "+body.gearPaid);
        }
      } else {
        if (!yes(next[30]) && /pending/i.test(row[33]||"")) throw new RegistrationEditError("Wait for checkout to finish before adding a gi order.");
        append(gid,[new Date().toISOString().slice(0,10),[next[10],next[11]].join(" "),name,receipt,"Judo Gi",size.label,"1",size.price.toFixed(2),body.gearPaid,actor,"No","","Manual registration order"]);
        changes.push("Added gi · "+size.label+" · $"+size.price+" · paid "+body.gearPaid);
      }
    } else changes.push("Confirmed existing South Bay Judo gi");
    const other=extra.split(" | ").filter(s=>s && !s.startsWith(marker) && s!=="Already owns a South Bay Judo gi" && !/^Gi — Size [0-7]+$/.test(s));
    set(31,[marker+(size?.label || "Owned"),...other].join(" | "));
  }
  if (!changes.length) throw new RegistrationEditError("There are no changes to save.");
  next.forEach((v,i)=>{if(v!==row[i]) write(rid,n,i,[v]);});
  if (lid==null) {
    lid=179904017;
    requests.push({addSheet:{properties:{sheetId:lid,title:LOG,gridProperties:{frozenRowCount:1,columnCount:8}}}});
    write(lid,0,0,logHeaders);
  }
  append(lid,[new Date().toISOString(),key,receipt,name,actor,reason,changes.join("\n"),amount?Number(amount).toFixed(2):""]);
  await sheets.spreadsheets.batchUpdate({spreadsheetId,requestBody:{requests}});
  return {ok:true};
}
