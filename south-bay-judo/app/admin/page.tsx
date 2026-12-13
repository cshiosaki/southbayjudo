"use client";

import RegistrationEditor from "@/components/RegistrationEditor";
import { AccessManager, EmailLogin, access } from "@/components/AdminAccounts";
import { useState, useEffect } from "react";
import type { SessionConfig, ClassTimeConfig } from "@/lib/sessions";
import { GI_SIZES } from "@/lib/sessions";

function isExpired(dateStr: string): boolean {
  if (!dateStr) return false;
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return false;
  return d.getTime() < Date.now();
}

interface RosterRow {
  revision:string;
  rowNumber: number;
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
  giSize: string;
  photoConsent: string;
  signedByName: string;
  sessionFeeCharged: string;
  paid: boolean;
  familyExtrasNote: string;
  emailOptIn: boolean;
}

interface GuestRow {
  rowNumber:number; checkInDate:string; firstName:string; lastName:string; homeDojo:string;
  membershipOrg:string; membershipId:string; oneMonthPass:boolean; emergencyContact:string;
  emergencyPhone:string; hasMedicalConditions:string; medicalNotes:string; isMinor:boolean;
  guardianRelationship:string; signedByName:string; waiverSigned:boolean;
}
interface InstructorRow {
  rowNumber:number; date:string; firstName:string; lastName:string; email:string; phone:string;
  session:string; classes:string; beltRank:string; usjfNumber:string; usjfExpiration:string;
  usaNumber:string; usaExpiration:string; safeSportExpiration:string; concussionExpiration:string;
  backgroundExpiration:string; firstAidExpiration:string; emergencyContact:string; emergencyPhone:string;
  hasMedicalConditions:string; medicalNotes:string; registrationStatus:string; needsAttention:string;
  waiverSignedBy:string; waiverSignedAt:string; photoConsent:string;
}
function filterPeople<T extends {firstName:string;lastName:string}>(rows:T[], query:string) {
  const terms=normalizeName(query).split(" ").filter(Boolean);
  if(!terms.length) return rows;
  return rows.filter(row => {
    const name=normalizeName(row.firstName+" "+row.lastName).replace(/ /g,"");
    return terms.every(term=>name.includes(term));
  });
}

function normalizeName(value: string) {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
    .replace(/['’.-]/g, "").replace(/[\s,]+/g, " ").trim();
}

function filterRoster(rows: RosterRow[], query: string) {
  const search = normalizeName(query);
  if (!search) return rows;
  const terms = search.split(" ");
  return rows.filter(r => [
    [r.firstName, r.lastName],
    [r.guardianFirstName, r.guardianLastName],
    [r.guardian2FirstName, r.guardian2LastName],
  ].some(parts => {
    const name = normalizeName(parts.join(" ")).replace(/ /g, "");
    return terms.every(term => name.includes(term));
  }));
}

export default function AdminPage() {
  const [password, setPassword] = useState("");
  const [unlocked, setUnlocked] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const [tab, setTab] = useState<"roster" | "guests" | "instructors" | "events" | "settings">("roster");
  const [sessions, setSessions] = useState<SessionConfig[]>([]);
  const [classTimes, setClassTimes] = useState<ClassTimeConfig[]>([]);
  const [membershipFee, setMembershipFee] = useState(0);

  const [rosterSessionId, setRosterSessionId] = useState("");
  const [roster, setRoster] = useState<RosterRow[]>([]);
  const [nameQuery, setNameQuery] = useState("");
  const matches = filterRoster(roster, nameQuery);
  const [rosterLoading, setRosterLoading] = useState(false);
  const [rosterError, setRosterError] = useState("");

  const [guests,setGuests]=useState<GuestRow[]>([]);
  const [instructors,setInstructors]=useState<InstructorRow[]>([]);
  const [guestQuery,setGuestQuery]=useState("");
  const [instructorQuery,setInstructorQuery]=useState("");
  const [directoryLoading,setDirectoryLoading]=useState(false);
  const [directoryError,setDirectoryError]=useState("");
  const guestMatches=filterPeople(guests,guestQuery);
  const instructorMatches=filterPeople(instructors,instructorQuery);

  async function openDirectory(type:"guests"|"instructors") {
    setTab(type); setDirectoryError("");
    if ((type==="guests" && guests.length) || (type==="instructors" && instructors.length)) return;
    setDirectoryLoading(true);
    try {
      const res=await fetch("/api/admin/people",{method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({password,type})});
      const data=await res.json();
      if(!res.ok) throw new Error(data.error||"Could not load this directory.");
      if(type==="guests") setGuests(data.rows); else setInstructors(data.rows);
    } catch(e) {
      setDirectoryError(e instanceof Error?e.message:"Could not load this directory.");
    } finally { setDirectoryLoading(false); }
  }


  const [editing,setEditing]=useState<RosterRow|null>(null);
  const [identity,setIdentity]=useState("");
  const [owner,setOwner]=useState(true);
  const [notice,setNotice]=useState("");
  async function loadRoster(sessionId: string, credential=password) {
    setRosterSessionId(sessionId);
    setRosterLoading(true);
    setRosterError("");
    try {
      const res = await fetch("/api/admin/roster", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password:credential, sessionId }),
      });
      const data = await res.json();
      if (!res.ok) {
        setRosterError(data.error || "Couldn't load roster.");
        setRoster([]);
        return;
      }
      setRoster(data.rows);
    } catch { setRosterError("Could not refresh the roster."); setRoster([]); } finally {
      setRosterLoading(false);
    }
  }

  async function emailLogin(token:string,email:string,isOwner:boolean) {
    const config=await (await fetch("/api/site-config")).json();
    setSessions(config.sessions); setClassTimes(config.classTimes); setMembershipFee(config.membershipFee);
    setPassword(token); setIdentity(email); setOwner(isOwner); setUnlocked(true);
    loadRoster(config.sessions?.find((s:SessionConfig)=>s.registrationOpen)?.id || "sess_2027_1q",token);
  }

  const [reminderState, setReminderState] = useState<Record<number, "sending" | "sent" | string>>({});

  async function sendReminder(row: RosterRow) {
    const isExpiredNow = row.membershipStatus === "current" && row.membershipIdNumber && isExpired(row.membershipExpires);
    const reason = isExpiredNow ? "expired" : row.membershipStatus === "current" ? "incomplete" : "missing";
    setReminderState({ ...reminderState, [row.rowNumber]: "sending" });
    const res = await fetch("/api/admin/remind-usjf", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        password,
        guardianEmail: row.guardianEmail,
        guardianName: row.guardianFirstName,
        studentName: `${row.firstName} ${row.lastName}`,
        reason,
        expiresDate: row.membershipExpires,
      }),
    });
    const data = await res.json().catch(() => ({}));
    setReminderState({ ...reminderState, [row.rowNumber]: res.ok ? "sent" : data.error || "Failed to send." });
  }

  async function unlock() {
    setLoading(true);
    setError("");
    try {
      const verifyRes = await fetch("/api/admin/config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password, action: "verify" }),
      });
      if (!verifyRes.ok) {
        const data = await verifyRes.json().catch(() => ({}));
        setError(data.error || "Incorrect password.");
        return;
      }
      const configRes = await fetch("/api/site-config");
      const config = await configRes.json();
      setSessions(config.sessions);
      setClassTimes(config.classTimes);
      setMembershipFee(config.membershipFee);
      setUnlocked(true);
      if (config.sessions?.[0]?.id) loadRoster(config.sessions[0].id);
    } finally {
      setLoading(false);
    }
  }

  async function save() {
    setLoading(true);
    setError("");
    setSaved(false);
    try {
      const res = await fetch("/api/admin/config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          password,
          action: "save",
          config: { sessions, classTimes, membershipFee },
        }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setError(data.error || "Save failed.");
        return;
      }
      setSaved(true);
    } finally {
      setLoading(false);
    }
  }

  function updateSession(i: number, patch: Partial<SessionConfig>) {
    setSessions(sessions.map((s, idx) => (idx === i ? { ...s, ...patch } : s)));
  }
  function updateClassTime(i: number, patch: Partial<ClassTimeConfig>) {
    setClassTimes(classTimes.map((c, idx) => (idx === i ? { ...c, ...patch } : c)));
  }

  const [restoring,setRestoring]=useState(true);
  useEffect(()=>{
    let active=true;
    access({action:"restore"}).then(async data=>{
      if(active && data.user) await emailLogin("sbj-cookie",data.user.email,data.user.owner);
    }).catch(()=>{if(active) setError("Could not restore your session. Refresh or sign in again.");})
      .finally(()=>{if(active)setRestoring(false);});
    return ()=>{active=false;};
  },[]);
  if(restoring) return <main className="max-w-sm mx-auto px-6 py-24" role="status">Checking admin sign-in…</main>;
  if (!unlocked) {
    return (
      <main className="max-w-sm mx-auto px-6 py-24">
        <h1 className="font-display text-4xl mb-6">Admin</h1>
        <EmailLogin login={emailLogin}/>
        <details className="border-t border-ink/20 pt-4"><summary className="cursor-pointer mb-4 text-sm">Use admin password</summary>
        <input
          type="password"
          placeholder="Admin password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && unlock()}
          className="mb-4"
        />
        {error && <p className="text-belt text-sm mb-4">{error}</p>}
        <button
          disabled={!password || loading}
          onClick={unlock}
          className="bg-belt text-card px-6 py-3 font-display text-lg tracking-wide disabled:opacity-30"
        >
          {loading ? "Checking..." : "Unlock"}
        </button></details>
      </main>
    );
  }

  return (
    <main className="max-w-4xl mx-auto px-6 py-16">
      <div className="flex justify-between items-center gap-3 flex-wrap mb-5">
        <h1 className="font-display text-5xl">Admin</h1>
        <div className="text-sm">{identity || "Shared admin"} · {owner?"Owner":"Roster admin"} <button className="underline ml-3" onClick={async()=>{try{if(identity) await access({action:"logout",password});}finally{window.location.replace("/admin");}}}>Sign out</button></div>
      </div>
      {owner && <AccessManager password={password}/>}
      {editing && <RegistrationEditor row={editing} password={password} sessions={sessions} classes={classTimes}
        identity={identity} close={()=>setEditing(null)} saved={id=>{
          setNotice("Saved changes for "+editing.firstName+" "+editing.lastName+".");
          setEditing(null); loadRoster(rosterSessionId ? id : "");
        }}/>}
      {owner && <>
      <a
        href="/test-register"
        className="mb-8 inline-block border border-belt bg-belt/5 px-5 py-3 font-display text-lg text-belt"
      >
        Test January 2027 registration (no payment)
      </a></>}

      <div className="flex flex-wrap gap-2 mb-10 border-b border-ink/15">
        <button
          onClick={() => setTab("roster")}
          className={`font-display text-lg px-4 py-2 -mb-px border-b-2 ${
            tab === "roster" ? "border-belt text-belt" : "border-transparent text-ink/50"
          }`}
        >
          Roster
        </button>

        <button onClick={() => openDirectory("guests")}
          className={"font-display text-lg px-4 py-2 -mb-px border-b-2 "+(tab==="guests"?"border-belt text-belt":"border-transparent text-ink/50")}>
          Guests
        </button>
        <button onClick={() => openDirectory("instructors")}
          className={"font-display text-lg px-4 py-2 -mb-px border-b-2 "+(tab==="instructors"?"border-belt text-belt":"border-transparent text-ink/50")}>
          Instructors
        </button>

        {owner && <><button
          onClick={() => setTab("events")}
          className={`font-display text-lg px-4 py-2 -mb-px border-b-2 ${
            tab === "events" ? "border-belt text-belt" : "border-transparent text-ink/50"
          }`}
        >
          Newsletters
        </button>
        <button
          onClick={() => setTab("settings")}
          className={`font-display text-lg px-4 py-2 -mb-px border-b-2 ${
            tab === "settings" ? "border-belt text-belt" : "border-transparent text-ink/50"
          }`}
        >
          Site Settings
        </button></>}
      </div>

      {tab === "roster" && (
        <section>
          <div className="flex gap-2 flex-wrap mb-6">
            {sessions.map((s) => (
              <button
                key={s.id}
                onClick={() => loadRoster(s.id)}
                className={`text-sm px-3 py-1.5 border ${
                  rosterSessionId === s.id ? "bg-ink text-canvas border-ink" : "border-ink/25 text-ink/70"
                }`}
              >
                {s.label}
              </button>
            ))}
            <button
              onClick={() => loadRoster("")}
              className={`text-sm px-3 py-1.5 border ${
                rosterSessionId === "" ? "bg-ink text-canvas border-ink" : "border-ink/25 text-ink/70"
              }`}
            >
              All sessions
            </button>
          </div>

          <div className="mb-5">
            <label htmlFor="roster-name" className="block font-display text-xl mb-1">Search by name</label>
            <div className="flex items-center gap-3">
              <input id="roster-name" type="search" autoComplete="off" spellCheck={false}
                className="min-w-0 flex-1 border border-ink/30 bg-white px-3 py-2 text-base"
                placeholder="Student or guardian name"
                value={nameQuery} onChange={e => setNameQuery(e.target.value)} />
              {nameQuery && <button type="button" className="underline text-sm py-2"
                onClick={() => setNameQuery("")}>Clear</button>}
            </div>
            {!rosterLoading && !rosterError && <div role="status" className="mt-2 text-sm text-ink/70">
              {matches.length === 0 && normalizeName(nameQuery) ? "No matching registrations" :
                `Showing ${matches.length} of ${roster.length} registrations`}
              {rosterSessionId && normalizeName(nameQuery) && <button type="button"
                className="ml-3 underline text-belt" onClick={() => loadRoster("")}>Search all sessions</button>}
            </div>}
          </div>
          {notice && <p className="mb-3" role="status">{notice}</p>}
          {rosterLoading && <p className="text-ink/50 text-sm">Loading…</p>}
          {rosterError && <p className="text-belt text-sm mb-4">{rosterError}</p>}

          {!rosterLoading && !rosterError && roster.length === 0 && !normalizeName(nameQuery) && (
            <p className="text-ink/50 text-sm">No registrations for this session yet.</p>
          )}

          {!rosterLoading && matches.length > 0 && (() => {
            const expiredCount = matches.filter((r) => r.membershipStatus === "current" && r.membershipIdNumber && isExpired(r.membershipExpires)).length;
            const missingCount = matches.filter((r) => r.membershipStatus !== "current" || !r.membershipIdNumber).length;
            return (expiredCount > 0 || missingCount > 0) ? (
              <div className="bg-belt/10 border border-belt p-4 mb-6">
                <p className="font-display text-lg text-belt mb-1">Insurance alert{normalizeName(nameQuery) ? " · Search results" : ""}</p>
                <p className="text-sm text-belt">
                  {expiredCount > 0 && `${expiredCount} membership${expiredCount !== 1 ? "s" : ""} expired`}
                  {expiredCount > 0 && missingCount > 0 && " · "}
                  {missingCount > 0 && `${missingCount} with no membership confirmed`}
                </p>
              </div>
            ) : null;
          })()}

          {!rosterLoading && matches.length > 0 && (
            <div className="space-y-3">
              {matches.map((r) => {
                const hasInsuranceIssue =
                  r.membershipStatus !== "current" ||
                  !r.membershipIdNumber ||
                  (r.membershipExpires && isExpired(r.membershipExpires));
                const giPrice = GI_SIZES.find((gi) => gi.label === r.giSize)?.price;
                return (
                <div key={r.rowNumber} className={`border p-4 ${hasInsuranceIssue ? "bg-belt/10 border-belt/30" : "bg-card border-ink/15"}`}>
                  <div className="flex justify-between items-start gap-4 mb-3">
                    <div>
                      <p className="font-display text-lg leading-tight">
                        {r.firstName} {r.lastName}{" "}
                        <span className="text-xs text-ink/50 font-body">
                          {r.isNewStudent ? "· new" : r.isLateOrTransfer ? "· returning, late/transfer" : "· returning"}
                          {r.beltRank && ` · ${r.beltRank}`}
                        </span>
                      </p>
                      <p className="text-xs text-ink/60">
                        DOB {r.dateOfBirth} · {r.classTime} · {r.sessionLabel} · ${r.sessionFeeCharged || "0"} charged
                      </p>
                    </div>
                    <div className="flex flex-wrap justify-end gap-2 items-center">
                      <span className="text-xs font-semibold">{r.paid?"Paid ✓":"Unpaid"}</span>
                      <button onClick={()=>{setNotice("");setEditing(r);}} className="bg-ink text-canvas px-3 py-2 font-display text-sm">Edit Registration</button>
                    </div>
                  </div>
                  <div className="grid sm:grid-cols-2 gap-x-6 gap-y-1 text-sm text-ink/80 mb-2">
                    <p>
                      <span className="text-ink/50">Guardian:</span> {r.guardianFirstName} {r.guardianLastName} ·{" "}
                      {r.guardianEmail} · {r.guardianPhone}
                    </p>
                    {r.guardian2FirstName && (
                      <p>
                        <span className="text-ink/50">Guardian 2:</span> {r.guardian2FirstName} {r.guardian2LastName}
                        {r.guardian2Email && ` · ${r.guardian2Email}`}
                        {r.guardian2Phone && ` · ${r.guardian2Phone}`}
                      </p>
                    )}
                    <p>
                      <span className="text-ink/50">Emergency:</span> {r.emergencyContact} · {r.emergencyPhone}
                    </p>
                    <p>
                      <span className="text-ink/50">Insurance:</span>{" "}
                      {r.membershipStatus === "current" && r.membershipIdNumber ? (
                        r.membershipExpires && isExpired(r.membershipExpires) ? (
                          <span className="text-belt font-display">
                            EXPIRED {r.membershipExpires} — {r.membershipOrg || "USJF"} #{r.membershipIdNumber}
                          </span>
                        ) : (
                          `${r.membershipOrg || "on file"} #${r.membershipIdNumber}${
                            r.membershipExpires ? " · expires " + r.membershipExpires : " (needs verification)"
                          }`
                        )
                      ) : r.membershipStatus === "current" ? (
                        <span className="text-belt font-display">Incomplete — missing USJF # on file</span>
                      ) : (
                        <span className="text-belt font-display">Not confirmed — insurance gap</span>
                      )}
                      {hasInsuranceIssue && (
                        <button
                          onClick={() => sendReminder(r)}
                          disabled={reminderState[r.rowNumber] === "sending" || reminderState[r.rowNumber] === "sent"}
                          className="ml-3 text-xs underline text-belt disabled:opacity-50"
                        >
                          {reminderState[r.rowNumber] === "sending"
                            ? "Sending…"
                            : reminderState[r.rowNumber] === "sent"
                            ? "Reminder sent ✓"
                            : reminderState[r.rowNumber]
                            ? `Failed: ${reminderState[r.rowNumber]}`
                            : "Send reminder"}
                        </button>
                      )}
                    </p>
                    <p>
                      <span className="text-ink/50">Waiver signed by:</span> {r.signedByName}
                      {r.timestamp && ` on ${new Date(r.timestamp).toLocaleDateString()}`}
                    </p>
                    <p>
                      <span className="text-ink/50">Photo consent:</span>{" "}
                      {r.photoConsent === "yes" ? "Yes" : r.photoConsent === "no" ? "No" : "Not recorded"}
                    </p>
                    <p>
                      <span className="text-ink/50">Email updates:</span> {r.emailOptIn ? "Opted in" : "Opted out"}
                    </p>
                  </div>
                  {(r.giSize || r.familyExtrasNote) && (
                    <div className="bg-gold/20 border border-gold/40 p-3 mt-3">
                      <p className="font-display text-lg mb-1">Purchases</p>
                      {r.giSize && (
                        <p className="text-sm">
                          <strong>Gi:</strong> {r.giSize}{typeof giPrice === "number" ? ` — $${giPrice}` : ""}
                        </p>
                      )}
                      {r.familyExtrasNote && (
                        <p className="text-sm">
                          <strong>Family items:</strong> {r.familyExtrasNote}
                        </p>
                      )}
                    </div>
                  )}
                  {r.hasMedicalConditions === "Yes" && r.medicalNotes && (
                    <p className="text-sm bg-belt/10 border border-belt/30 p-2 mt-2">
                      <span className="text-belt">Medical notes:</span> {r.medicalNotes}
                    </p>
                  )}
                  {r.hasMedicalConditions === "No" && (
                    <p className="text-xs text-mat mt-2">No medical conditions reported</p>
                  )}
                  {!r.hasMedicalConditions && (
                    <p className="text-xs text-ink/40 mt-2">Medical question not answered (registered before this was added)</p>
                  )}
                </div>
                );
              })}
            </div>
          )}
        </section>
      )}


      {tab === "guests" && (
        <section>
          <h2 className="font-display text-3xl mb-1">Guest Registrations</h2>
          <p className="text-sm text-ink/60 mb-5">Visitor check-ins and waivers from the Guest Registrations sheet.</p>
          <label htmlFor="guest-name" className="block font-display text-xl mb-1">Search guests by name</label>
          <input id="guest-name" type="search" autoComplete="off" className="w-full border border-ink/30 bg-white px-3 py-2 mb-2"
            placeholder="Guest first or last name" value={guestQuery} onChange={e=>setGuestQuery(e.target.value)}/>
          <p role="status" className="text-sm text-ink/60 mb-5">Showing {guestMatches.length} of {guests.length} guests</p>
          {directoryLoading && <p>Loading guests…</p>}
          {directoryError && <p className="text-belt">{directoryError}</p>}
          {!directoryLoading && !directoryError && guestMatches.length===0 && <p>No matching guest registrations.</p>}
          <div className="space-y-3">
            {guestMatches.map(g=><article key={g.rowNumber} className="border border-ink/15 bg-card p-4">
              <div className="flex justify-between gap-3 flex-wrap">
                <h3 className="font-display text-xl">{g.firstName} {g.lastName}{g.isMinor?" · Minor":""}</h3>
                <span className="text-sm">{g.checkInDate}</span>
              </div>
              <div className="grid sm:grid-cols-2 gap-1 mt-2 text-sm">
                <p><span className="text-ink/50">Dojo:</span> {g.homeDojo||"Not listed"}</p>
                <p><span className="text-ink/50">Membership:</span> {g.membershipOrg||"Not listed"} {g.membershipId && "#"+g.membershipId}{g.oneMonthPass?" · One-month pass":""}</p>
                <p><span className="text-ink/50">Emergency:</span> {g.emergencyContact} · {g.emergencyPhone}</p>
                <p><span className="text-ink/50">Waiver:</span> {g.waiverSigned?"Signed by "+g.signedByName:"Not signed"}</p>
                {g.guardianRelationship && <p><span className="text-ink/50">Guardian:</span> {g.guardianRelationship}</p>}
              </div>
              {g.hasMedicalConditions==="Yes" && <p className="mt-3 border border-belt/30 bg-belt/10 p-2 text-sm"><span className="text-belt">Medical:</span> {g.medicalNotes||"Condition reported"}</p>}
            </article>)}
          </div>
        </section>
      )}

      {tab === "instructors" && (
        <section>
          <h2 className="font-display text-3xl mb-1">Instructors & Volunteers</h2>
          <p className="text-sm text-ink/60 mb-5">Instructor registrations and current compliance information.</p>
          <label htmlFor="instructor-name" className="block font-display text-xl mb-1">Search instructors by name</label>
          <input id="instructor-name" type="search" autoComplete="off" className="w-full border border-ink/30 bg-white px-3 py-2 mb-2"
            placeholder="Instructor first or last name" value={instructorQuery} onChange={e=>setInstructorQuery(e.target.value)}/>
          <p role="status" className="text-sm text-ink/60 mb-5">Showing {instructorMatches.length} of {instructors.length} instructors</p>
          {directoryLoading && <p>Loading instructors…</p>}
          {directoryError && <p className="text-belt">{directoryError}</p>}
          {!directoryLoading && !directoryError && instructorMatches.length===0 && <p>No matching instructor registrations.</p>}
          <div className="space-y-3">
            {instructorMatches.map(i=><article key={i.rowNumber} className={"border p-4 "+(i.needsAttention && i.needsAttention!=="None"?"border-belt/40 bg-belt/10":"border-ink/15 bg-card")}>
              <div className="flex justify-between gap-3 flex-wrap">
                <div><h3 className="font-display text-xl">{i.firstName} {i.lastName} {i.beltRank && "· "+i.beltRank}</h3>
                  <p className="text-sm">{i.email} · {i.phone}</p></div>
                <span className="text-sm">{i.registrationStatus||"Status not recorded"}</span>
              </div>
              <div className="grid sm:grid-cols-2 gap-1 mt-3 text-sm">
                <p><span className="text-ink/50">Session:</span> {sessions.find(s=>s.id===i.session)?.label||i.session||"Not listed"}</p>
                <p><span className="text-ink/50">Classes:</span> {i.classes||"Not listed"}</p>
                <p><span className="text-ink/50">USJF:</span> {i.usjfNumber||"Missing"}{i.usjfExpiration&&" · exp. "+i.usjfExpiration}</p>
                <p><span className="text-ink/50">USA Judo:</span> {i.usaNumber||"Missing"}{i.usaExpiration&&" · exp. "+i.usaExpiration}</p>
                <p><span className="text-ink/50">SafeSport:</span> {i.safeSportExpiration||"Missing"}</p>
                <p><span className="text-ink/50">Concussion:</span> {i.concussionExpiration||"Missing"}</p>
                <p><span className="text-ink/50">Background:</span> {i.backgroundExpiration||"Missing"}</p>
                <p><span className="text-ink/50">First Aid/CPR/AED:</span> {i.firstAidExpiration||"Missing"}</p>
                <p><span className="text-ink/50">Emergency:</span> {i.emergencyContact} · {i.emergencyPhone}</p>
                <p><span className="text-ink/50">Photo/video permission</span> <strong className={i.photoConsent==="No"?"text-belt":""}>{i.photoConsent || "Not recorded"}</strong></p>
                <p><span className="text-ink/50">Waiver:</span> {i.waiverSignedBy?"Signed by "+i.waiverSignedBy:"Not signed"}</p>
              </div>
              {i.needsAttention && i.needsAttention!=="None" && <p className="mt-3 border border-belt/30 bg-white/60 p-2 text-sm text-belt"><strong>Needs attention:</strong> {i.needsAttention}</p>}
              {i.hasMedicalConditions==="Yes" && <p className="mt-2 border border-belt/30 bg-white/60 p-2 text-sm"><span className="text-belt">Medical:</span> {i.medicalNotes||"Condition reported"}</p>}
            </article>)}
          </div>
        </section>
      )}


      {tab === "events" && (
        <section className="max-w-2xl">
          <h2 className="mb-3 font-display text-3xl">Newsletters</h2>
          <p className="mb-6 leading-relaxed text-ink/60">
            Upload the latest newsletter PDF to the Current Newsletter folder. Move the previous issue
            into Historical Newsletters. The Events page links to these folders, so the current issue
            and archive stay up to date without uploading the PDF here.
          </p>
          <div className="flex flex-wrap gap-3">
            <a
              href="https://drive.google.com/drive/folders/1EwojE2KomShDWrzSYWHHMYtUp1vyaIJa"
              target="_blank"
              rel="noreferrer"
              className="bg-belt px-5 py-2.5 font-display text-lg text-card"
            >
              Open Current Newsletter
            </a>
            <a
              href="https://drive.google.com/drive/folders/12UTntGH4RQmtXr-ifpfVrG0upVngR7Ur"
              target="_blank"
              rel="noreferrer"
              className="border border-ink/30 px-5 py-2.5 font-display text-lg"
            >
              Open Historical Newsletters
            </a>
          </div>
        </section>
      )}

      {tab === "settings" && (
      <section>
      <p className="text-ink/60 mb-10">
        Edit dates, prices, and class times below, then save. Changes go live on the site within
        a few seconds — no code, no redeploy needed.
      </p>

      <h2 className="font-display text-2xl mb-4">Sessions</h2>
      <div className="space-y-6 mb-12">
        {sessions.map((s, i) => (
          <div key={s.id} className="bg-card border border-ink/15 p-5 grid sm:grid-cols-2 gap-4">
            <label className="text-xs text-ink/60 sm:col-span-2">
              Label
              <input value={s.label} onChange={(e) => updateSession(i, { label: e.target.value })} />
            </label>
            <label className="text-xs text-ink/60">
              Dates
              <input value={s.dates} onChange={(e) => updateSession(i, { dates: e.target.value })} />
            </label>
            <label className="text-xs text-ink/60">
              Pricing type
              <select
                value={s.pricingMode}
                onChange={(e) => updateSession(i, { pricingMode: e.target.value as "family_tier" | "flat" })}
              >
                <option value="family_tier">Family-tiered (1st/2nd/3rd+ child)</option>
                <option value="flat">Flat rate</option>
              </select>
            </label>
            {s.pricingMode === "flat" ? (
              <label className="text-xs text-ink/60 sm:col-span-2">
                Flat price ($)
                <input
                  type="number"
                  value={s.flatPrice ?? 0}
                  onChange={(e) => updateSession(i, { flatPrice: Number(e.target.value) })}
                />
              </label>
            ) : (
              <>
                <label className="text-xs text-ink/60">
                  1st student ($)
                  <input
                    type="number"
                    value={s.familyTierFirst ?? 0}
                    onChange={(e) => updateSession(i, { familyTierFirst: Number(e.target.value) })}
                  />
                </label>
                <label className="text-xs text-ink/60">
                  2nd student ($)
                  <input
                    type="number"
                    value={s.familyTierSecond ?? 0}
                    onChange={(e) => updateSession(i, { familyTierSecond: Number(e.target.value) })}
                  />
                </label>
                <label className="text-xs text-ink/60">
                  3rd+ student ($)
                  <input
                    type="number"
                    value={s.familyTierThirdPlus ?? 0}
                    onChange={(e) => updateSession(i, { familyTierThirdPlus: Number(e.target.value) })}
                  />
                </label>
              </>
            )}
            <label className="text-xs text-ink/60 sm:col-span-2">
              Registration window
              <input value={s.regWindow} onChange={(e) => updateSession(i, { regWindow: e.target.value })} />
            </label>
            <label className="text-xs text-ink/60 sm:col-span-2">
              Note (breaks, closures — optional)
              <input value={s.note ?? ""} onChange={(e) => updateSession(i, { note: e.target.value })} />
            </label>
            <label className="flex items-center gap-2 text-sm sm:col-span-2 mt-1">
              <input
                type="checkbox"
                checked={s.registrationOpen !== false}
                onChange={(e) => updateSession(i, { registrationOpen: e.target.checked })}
                disabled={!!s.registrationStart && !!s.registrationEnd}
              />
              Registration open {s.registrationStart && s.registrationEnd ? "(automatically controlled by dates)" : ""}
            </label>
            <label className="flex items-center gap-2 text-sm sm:col-span-2 mt-1">
              <input
                type="checkbox"
                checked={s.allowNew}
                onChange={(e) => updateSession(i, { allowNew: e.target.checked })}
              />
              New students allowed
            </label>
          </div>
        ))}
      </div>

      <h2 className="font-display text-2xl mb-4">Class Times</h2>
      <div className="space-y-4 mb-12">
        {classTimes.map((c, i) => (
          <div key={c.id} className="bg-card border border-ink/15 p-5 grid sm:grid-cols-3 gap-4">
            <label className="text-xs text-ink/60">
              Label
              <input value={c.label} onChange={(e) => updateClassTime(i, { label: e.target.value })} />
            </label>
            <label className="text-xs text-ink/60">
              Age range
              <input value={c.age} onChange={(e) => updateClassTime(i, { age: e.target.value })} />
            </label>
            <label className="text-xs text-ink/60">
              Time
              <input value={c.time} onChange={(e) => updateClassTime(i, { time: e.target.value })} />
            </label>
          </div>
        ))}
      </div>

      <label className="block text-xs text-ink/60 max-w-xs mb-8">
        Annual USJF membership fee ($)
        <input
          type="number"
          value={membershipFee}
          onChange={(e) => setMembershipFee(Number(e.target.value))}
        />
      </label>

      {error && <p className="text-belt text-sm mb-4">{error}</p>}
      {saved && <p className="text-mat text-sm mb-4">Saved — the site is now updated.</p>}

      <button
        disabled={loading}
        onClick={save}
        className="bg-belt text-card px-6 py-3 font-display text-lg tracking-wide disabled:opacity-30"
      >
        {loading ? "Saving..." : "Save changes"}
      </button>
      </section>
      )}
    </main>
  );
}
