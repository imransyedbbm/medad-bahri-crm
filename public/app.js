"use strict";
const $ = id => document.getElementById(id);
const STAGES = ["Inquiry","Quotation","PO received","Delivery","Installation","Completed","Invoiced","Payment collected"];
const STAGE_DATE = ["inquiry_date","quote_date","po_date","delivery_date","installation_date","completed_date","invoice_date","payment_date"];
// Edit these three lists to change the suggestions in the form.
const PORTS = ["Jeddah","Dammam","Yanbu","Jubail","Ras Tanura","Jizan","King Abdullah Port"];
const EQUIPMENT = ["GMDSS","Radar","ECDIS","VDR / S-VDR","AIS","Gyro compass","Autopilot","Echo sounder","Satcom","VHF / MF-HF radio","BNWAS","CCTV","Service / survey"];
const REASONS = ["Price","Competitor","Timing","No response","Cancelled by client","Other"];
// name, label, type, width
const FIELDS = {
  "Job": [["sales_code","Sales code","code"],["job_no","Inquiry no."],["inquiry_date","Inquiry date","step"],["value_sar","Value (SAR)","number"],
    ["client","Client *","text","wide"],["vessel","Vessel"],["port","Port","text","",PORTS],
    ["contact_name","Contact name","text","wide"],["contact_phone","Contact phone","text","wide"],
    ["equipment","Equipment","text","",EQUIPMENT],["product","Product / model","text","wide"],["quantity","Quantity","number"]],
  "Quotation and PO": [["quote_no","Quotation no."],["quote_date","Quoted on","step"],["quote_valid_until","Valid until","date"],["follow_up_date","Next follow-up","date"],
    ["po_no","Client PO no."],["po_date","PO received on","step"]],
  "Delivery to payment": [["delivery_date","Delivered on","step"],["installation_date","Installed on","step"],["completed_date","Completed on","step"],["invoice_no","Invoice no."],
    ["invoice_date","Invoiced on","step"],["payment_date","Payment collected on","step"]],
};
const ALL = Object.values(FIELDS).flat();
const LABEL = Object.fromEntries([...ALL.map(f => [f[0], f[1].replace(" *","")]), ["lost","Lost"],["lost_reason","Reason lost"],["notes","Notes"]]);
const COLS = [...ALL.map(f => f[0]), "lost", "lost_reason", "notes"];

let db, me, codes = [], jobs = [], picked = null, loaded = false, loadErr = false;
const esc = v => String(v ?? "").replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const iso = d => `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`;
const today = () => iso(new Date());
const plus = n => { const d = new Date(); d.setDate(d.getDate()+n); return iso(d); };
const MON = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
const nice = s => s ? `${s.slice(8,10)}-${MON[s.slice(5,7)-1]}-${s.slice(0,4)}` : "";
const sar = n => "SAR " + Math.round(n).toLocaleString("en-US");
const total = a => a.reduce((s,j) => s + Number(j.value_sar), 0);
const codeName = c => { const x = codes.find(k => k.code === c); return x ? `${c} ${x.name}` : c; };
const admin = () => me.role === "admin";
const won = j => j.stage >= 2 && !j.lost;
const say = t => { $("banner").textContent = t || ""; };
const friendly = e => {
  const m = e?.message || String(e);
  if (m.includes("quote_needs_number")) return "Enter the quotation no. along with the quotation date.";
  if (m.includes("po_needs_number")) return "Enter the client PO no. along with the PO date.";
  if (m.includes("invoice_needs_number")) return "Enter the invoice no. along with the invoice date.";
  if (m.includes("lost_needs_reason")) return "Choose a reason for losing this job.";
  if (m.includes("row-level security")) return "Your login can only save jobs under your own sales code.";
  if (/fetch|network/i.test(m)) return "Couldn't reach the database. Check your internet connection and try again.";
  return m;
};

function alerts(j) {
  if (j.lost) return [];
  const out = [], t = today();
  if (j.stage < 7 && j.follow_up_date && j.follow_up_date < t) out.push("Follow-up overdue since " + nice(j.follow_up_date));
  if (j.stage === 1 && j.quote_valid_until) {
    if (j.quote_valid_until < t) out.push("Quote expired " + nice(j.quote_valid_until));
    else if (j.quote_valid_until <= plus(14)) out.push("Quote expires " + nice(j.quote_valid_until));
  }
  return out;
}

// Clears everything on screen so the next person on this device never sees it.
function wipe() {
  jobs = []; me = null; picked = null; loaded = false; loadErr = false;
  for (const id of ["cards","chart","stats","list","jobForm","who","listTitle","chartTitle","banner"]) $(id).innerHTML = "";
  $("fText").value = "";
}

async function load() {
  const who = me; if (!who) return;
  const rows = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db.from("jobs").select("*").order("inquiry_date", { ascending: false }).order("id").range(from, from + 999);
    if (me !== who) return;
    if (error) { loaded = false; loadErr = true; say(friendly(error)); return; }
    rows.push(...data);
    if (data.length < 1000) break;
  }
  jobs = rows; loaded = true; if (loadErr) { say(""); loadErr = false; } draw();
}

function scope() {
  const c = $("fCode").value, m = $("fMonth").value, b = $("fBasis").value, q = $("fText").value.trim().toLowerCase();
  return jobs.filter(j => (!c || j.sales_code === c) && (!m || (j[b] || "").startsWith(m)) &&
    (!q || [j.client,j.vessel,j.job_no,j.quote_no,j.po_no,j.invoice_no,j.product,j.equipment].some(v => (v||"").toLowerCase().includes(q))));
}
const PICK = { won, lost: j => j.lost, alerts: j => alerts(j).length > 0 };

function draw() {
  const basis = $("fBasis").value, keep = $("fMonth").value;
  const months = [...new Set(jobs.map(j => (j[basis]||"").slice(0,7)).filter(Boolean))].sort().reverse();
  if (keep && !months.includes(keep)) months.unshift(keep);
  $("fMonth").innerHTML = `<option value="">All months</option>` + months.map(m => `<option value="${m}">${MON[m.slice(5)-1]} ${m.slice(0,4)}</option>`).join("");
  $("fMonth").value = keep;

  const set = scope();
  const card = (k, name, list, cls="") => `<button class="card ${cls}" data-pick="${k}" aria-pressed="${picked===String(k)}"><span>${name}</span><b>${list.length}</b><small>${sar(total(list))}</small></button>`;
  $("cards").innerHTML = STAGES.map((s,i) => card(i, s, set.filter(j => j.stage >= i))).join("") +
    card("won","Won",set.filter(won),"won") + card("lost","Lost",set.filter(j => j.lost),"lost");

  const n = set.length, pct = (a,b) => b ? Math.round(a/b*100) + "%" : "–";
  $("chartTitle").textContent = "Jobs reaching each stage, as a share of inquiries" + ($("fCode").value ? ": " + codeName($("fCode").value) : "");
  $("chart").innerHTML = STAGES.slice(1).map((s,i) => { const c = set.filter(j => j.stage >= i+1).length;
    return `<div class="row"><span>${s}</span><div><i style="width:${n ? c/n*100 : 0}%"></i></div><em>${c} (${pct(c,n)})</em></div>`; }).join("");

  const quoted = set.filter(j => j.stage >= 1), w = set.filter(won).length, l = quoted.filter(j => j.lost).length;
  const open = set.filter(j => j.stage === 1 && !j.lost), unpaid = set.filter(j => j.stage === 6 && !j.lost), al = set.filter(PICK.alerts);
  const st = (a,b,c="") => `<div><dt>${a}</dt><dd>${b} <small>${c}</small></dd></div>`;
  $("stats").innerHTML = st("Open quotations", sar(total(open)), `${open.length} jobs`) + st("Win rate", pct(w,w+l), `${w} of ${w+l} decided`) +
    st("Conversion rate", pct(w,quoted.length), `${w} of ${quoted.length} quoted`) + st("Invoiced, not yet paid", sar(total(unpaid)), `${unpaid.length} jobs`) +
    `<div><dt>Needs attention</dt><dd><button data-pick="alerts" aria-pressed="${picked==="alerts"}">${al.length} jobs</button></dd></div>`;

  const list = picked === null ? set : set.filter(PICK[picked] || (j => j.stage >= +picked));
  const title = picked === null ? "All jobs" : { won:"Won jobs", lost:"Lost jobs", alerts:"Jobs needing attention" }[picked] || "Jobs that reached " + STAGES[picked];
  $("listTitle").textContent = `${title} (${list.length})`;
  $("clearBtn").hidden = picked === null;
  $("list").innerHTML = !list.length ? `<p class="empty">${jobs.length ? "No jobs match these filters." : "No jobs yet. Use New inquiry to add the first one."}</p>` :
    `<table><thead><tr><th>Client</th><th>Vessel and port</th><th>Equipment</th><th>Sales code</th><th>Inquiry date</th><th>Stage</th><th class="num">Value</th></tr></thead><tbody>` +
    list.map(j => `<tr><td><button data-job="${j.id}">${esc(j.client)}</button><small>${esc(j.job_no)}</small></td><td>${esc(j.vessel)}<small>${esc(j.port)}</small></td>
      <td>${esc(j.equipment)}<small>${esc(j.product)}${j.quantity ? " × " + esc(j.quantity) : ""}</small></td><td>${esc(codeName(j.sales_code))}</td><td>${nice(j.inquiry_date)}</td>
      <td>${STAGES[j.stage]}${j.lost ? ` <span class="isLost">Lost: ${esc(j.lost_reason)}</span>` : ""}${alerts(j).map(a => `<span class="flag">${a}</span>`).join("")}</td><td class="num">${sar(j.value_sar)}</td></tr>`).join("") + "</tbody></table>";
}

function openJob(j) {
  const isNew = !j, newId = crypto.randomUUID(); j = j || { inquiry_date: today(), sales_code: me.sales_code };
  const input = ([name,label,type="text",cls="",list]) => {
    const v = esc(j[name]);
    if (type === "code") return `<label>${label}<select name="${name}" ${admin() ? "" : "disabled"}>${codes.map(c => `<option value="${c.code}" ${c.code===j.sales_code?"selected":""}>${esc(codeName(c.code))}</option>`).join("")}</select></label>`;
    const attr = type === "step" ? `type="date" max="${today()}"` : type === "number" ? `type="number" min="0" step="any"` : `type="${type}"`;
    return `<label class="${cls}">${label}<input name="${name}" ${attr} value="${v}" ${list ? `list="l_${name}"` : ""}>${list ? `<datalist id="l_${name}">${list.map(x => `<option value="${esc(x)}">`).join("")}</datalist>` : ""}</label>`;
  };
  const f = $("jobForm");
  f.innerHTML = `<h2>${isNew ? "New inquiry" : esc(j.client) + ": " + STAGES[j.stage]}</h2>
    <p class="hint">The job moves to a stage when you enter that step's date.</p>` +
    Object.entries(FIELDS).map(([g,fs]) => `<fieldset><legend>${g}</legend>${fs.map(input).join("")}</fieldset>`).join("") +
    `<fieldset><legend>Outcome</legend><label class="check"><input type="checkbox" name="lost" ${j.lost?"checked":""}> Job lost</label>
     <label>Reason lost<select name="lost_reason"><option value=""></option>${[...new Set([...REASONS, j.lost_reason].filter(Boolean))].map(r => `<option ${r===j.lost_reason?"selected":""}>${esc(r)}</option>`).join("")}</select></label>
     <label class="full">Notes<textarea name="notes" rows="2">${esc(j.notes)}</textarea></label></fieldset>
     ${isNew ? "" : `<details id="hist"><summary>Change history</summary><div>Loading…</div></details>`}
     <p class="err" id="jobErr" role="alert"></p>
     <div class="actions">${!isNew && admin() ? `<button type="button" class="danger" id="delBtn">Delete job</button><span class="grow"></span>` : ""}<button type="button" data-close>Cancel</button><button class="primary">Save job</button></div>`;
  f.onsubmit = async e => {
    e.preventDefault();
    const badEl = [...f.elements].find(x => x.validity?.badInput);
    if (badEl) { $("jobErr").textContent = `${LABEL[badEl.name]} is incomplete or not valid.`; badEl.focus(); return; }
    const rec = {};
    for (const c of COLS) { const el = f.elements[c]; rec[c] = c === "lost" ? el.checked : el.value.trim() || null; }
    if (!admin()) delete rec.sales_code;
    if (!rec.lost) rec.lost_reason = null;
    rec.value_sar = rec.value_sar || 0;
    const err = checkRec(rec); if (err) { $("jobErr").textContent = err; return; }
    const btn = f.querySelector(".primary"); btn.disabled = true;
    // Matching updated_at stops one person silently overwriting another's edit.
    const res = isNew ? await db.from("jobs").insert({ id: newId, ...rec }).select() : await db.from("jobs").update(rec).eq("id", j.id).eq("updated_at", j.updated_at).select();
    btn.disabled = false;
    // Same id already saved: an earlier try got through although its reply was lost.
    if (isNew && res.error?.code === "23505") { $("jobDlg").close(); load(); return; }
    if (res.error) { $("jobErr").textContent = friendly(res.error); return; }
    if (!res.data.length) { $("jobErr").textContent = "Someone else changed this job while you had it open. Close it, reopen it and make your change again."; load(); return; }
    $("jobDlg").close(); load();
  };
  if ($("delBtn")) $("delBtn").onclick = async () => {
    if (!confirm(`Delete the job for ${j.client}? This can't be undone.`)) return;
    const { error } = await db.from("jobs").delete().eq("id", j.id);
    if (error) $("jobErr").textContent = friendly(error); else { $("jobDlg").close(); load(); }
  };
  if ($("hist")) $("hist").ontoggle = async () => {
    const { data, error } = await db.from("job_history").select("*").eq("job_id", j.id).order("id", { ascending: false }).limit(100);
    const box = $("hist")?.querySelector("div"); if (!box) return;
    const show = v => v === null || v === "" ? "blank" : esc(v === true ? "yes" : v === false ? "no" : v);
    box.innerHTML = error ? esc(friendly(error)) : data.map(h => `<p><b>${esc(h.changed_by)}</b>, ${esc(new Date(h.changed_at).toLocaleString("en-GB"))}: ${h.action === "insert" ? "created the job" :
      Object.entries(h.changes || {}).map(([k,v]) => k === "stage" ? `Stage ${STAGES[v[0]]} → ${STAGES[v[1]]}` : `${LABEL[k] || esc(k)} ${show(v[0])} → ${show(v[1])}`).join("; ")}</p>`).join("");
  };
  $("jobDlg").showModal();
}

function checkRec(r) {
  if (!r.client) return "Enter the client name.";
  if (!r.inquiry_date) return "Enter the inquiry date.";
  for (const c of STAGE_DATE) if (r[c] && r[c] > today()) return `${LABEL[c]} can't be in the future. Enter it once the step has happened.`;
  if (r.quote_date && !r.quote_no) return "Enter the quotation no. along with the quotation date.";
  if (r.po_date && !r.po_no) return "Enter the client PO no. along with the PO date.";
  if (r.invoice_date && !r.invoice_no) return "Enter the invoice no. along with the invoice date.";
  if (r.lost && !r.lost_reason) return "Choose a reason for losing this job.";
  return "";
}

function exportCsv() {
  if (!loaded) { say("Jobs haven't loaded, so nothing was exported. Refresh the page and try again."); return; }
  const n = scope().length;
  if (n !== jobs.length && !confirm(`Filters are on: this exports only ${n} of ${jobs.length} jobs. Continue?`)) return;
  const cell = v => { v = v === true ? "Yes" : v === false ? "No" : String(v ?? ""); if (/^[=+\-@\t\r]/.test(v)) v = "'" + v; return /[",\n\r]/.test(v) ? `"${v.replace(/"/g,'""')}"` : v; };
  const csv = "﻿" + [[...COLS.map(c => LABEL[c]), "Stage"], ...scope().map(j => [...COLS.map(c => j[c]), STAGES[j.stage]])].map(r => r.map(cell).join(",")).join("\r\n");
  const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
  a.download = `medad-bahri-jobs-${today()}.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

function parseCsv(t) {
  const rows = []; let row = [], cur = "", q = false; t = t.replace(/^﻿/, "");
  for (let i = 0; i < t.length; i++) { const c = t[i];
    if (q) { if (c === '"') { if (t[i+1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
    else if (c === '"' && cur === "") q = true; else if (c === ",") { row.push(cur); cur = ""; }
    else if (c === "\n") { row.push(cur); rows.push(row); row = []; cur = ""; } else if (c !== "\r") cur += c; }
  if (q) throw new Error("A quotation mark in the file is never closed.");
  if (cur || row.length) { row.push(cur); rows.push(row); }
  return rows.filter(r => r.some(x => x.trim()));
}
const norm = s => s.toLowerCase().replace(/\(.*?\)/g,"").replace(/[^a-z]/g,"");
const ALIAS = { salescode:"sales_code", salespersoncode:"sales_code", code:"sales_code", jobno:"job_no", inquiryno:"job_no", reference:"job_no", ref:"job_no", customer:"client", clientname:"client", vesselname:"vessel", location:"port",
  value:"value_sar", amount:"value_sar", valuesar:"value_sar", qty:"quantity", model:"product", productmodel:"product", quoteno:"quote_no", quotationno:"quote_no", quotedate:"quote_date", quotationdate:"quote_date", validuntil:"quote_valid_until", quotevaliduntil:"quote_valid_until",
  pono:"po_no", ponumber:"po_no", podate:"po_date", deliverydate:"delivery_date", installationdate:"installation_date", completiondate:"completed_date", completeddate:"completed_date", invoicedate:"invoice_date", paymentdate:"payment_date", followup:"follow_up_date", followupdate:"follow_up_date", nextfollowup:"follow_up_date", outcome:"lost", lostreason:"lost_reason", reasonforlosing:"lost_reason" };
for (const c of COLS) { ALIAS[norm(LABEL[c])] ??= c; ALIAS[norm(c)] ??= c; }
function readDate(s) {
  let m, y, mo, d;
  if ((m = s.match(/^(\d{4})-(\d\d?)-(\d\d?)/))) [,y,mo,d] = m;
  else if ((m = s.match(/^(\d\d?)[-\s]([A-Za-z]{3})[a-z]*[-\s](\d{4})$/))) { [,d,mo,y] = m; mo = MON.findIndex(x => x.toLowerCase() === mo.toLowerCase()) + 1; }
  else if ((m = s.match(/^(\d\d?)[\/.-](\d\d?)[\/.-](\d{4})$/))) [,d,mo,y] = m;   // day first
  else return undefined;
  const x = new Date(+y, mo-1, +d); return x.getMonth() === mo-1 && x.getDate() === +d ? iso(x) : undefined;
}
async function importCsv(file) {
  say("");
  if (!loaded) { say("Jobs haven't loaded yet. Refresh the page before importing."); return; }
  const text = await file.text();
  if (text.includes("\ufffd")) { say("Some letters in that file can't be read. In Excel, save it as CSV UTF-8 and try again."); return; }
  let parsed; try { parsed = parseCsv(text); } catch (e) { say("Nothing was imported. " + e.message); return; }
  const [head, ...rows] = parsed, stageCol = (head || []).findIndex(h => norm(h) === "stage"); let mismatch = 0;
  const map = (head || []).map(h => ALIAS[norm(h)]);
  if (!map.includes("client")) { say("That file has no Client column, so nothing was imported."); return; }
  const recs = [], bad = [];
  rows.forEach((r, i) => {
    const rec = Object.fromEntries(COLS.map(c => [c, null])); let err = "";
    map.forEach((c, k) => { let v = (r[k] || "").trim().replace(/^'(?=[=+\-@])/, ""); if (!c || !v) return;
      if (c.endsWith("_date") || c === "quote_valid_until") { const d = readDate(v); if (!d) err = `can't read the date "${v}"`; v = d; }
      else if (c === "value_sar" || c === "quantity") { v = Number(v.replace(/SAR|[,\s]/gi,"")); if (!(v >= 0)) err = `${LABEL[c]} isn't a number`; }
      else if (c === "lost") { if (/^(lost|yes|y|true|1)$/i.test(v)) v = true; else if (/^(no|n|false|0|won|open|pending|active)$/i.test(v)) v = false; else err = `can't read the outcome "${v}"`; }
      else if (c === "sales_code") { v = v.slice(0,4).toUpperCase(); if (!codes.some(x => x.code === v)) err = `unknown sales code "${v}"`; }
      rec[c] = v; });
    rec.lost = !!rec.lost; rec.value_sar ??= 0; if (!rec.sales_code) err ||= "no sales code";
    err ||= checkRec(rec); if (err) bad.push(`Row ${i+2}: ${err}`); else {
      rec.id = crypto.randomUUID(); recs.push(rec);
      const was = stageCol < 0 ? "" : (r[stageCol] || "").trim(), at = STAGE_DATE.reduce((a, c, k) => rec[c] ? k : a, 0);
      if (was && was.toLowerCase() !== STAGES[at].toLowerCase() && !/^lost$/i.test(was)) mismatch++;
    }
  });
  if (bad.length) { say(`Nothing was imported. Fix these rows first. ${bad.slice(0,5).join(" ")}${bad.length > 5 ? ` And ${bad.length-5} more.` : ""}`); return; }
  const skipped = head.filter((h,k) => !map[k] && norm(h) !== "stage" && h.trim());
  const key = j => [j.client, j.inquiry_date, j.job_no || ""].join("|").toLowerCase(), have = new Set(jobs.map(key));
  const dup = recs.filter(x => have.has(key(x))).length;
  if (!recs.length || !confirm(`Add ${recs.length} jobs from this file?` + (dup ? `\n\n${dup} look like jobs already in the tracker and would be added again.` : "") +
    (mismatch ? `\n\n${mismatch} will show a different stage from the file, because the stage follows the step dates.` : "") + (skipped.length ? `\n\nThese columns will be ignored: ${skipped.join(", ")}` : ""))) return;
  const { error } = await db.from("jobs").insert(recs);
  if (!error) load(); else if (/fetch|network/i.test(error.message)) say("The connection dropped. Refresh and check whether the jobs are there before importing again."); else say("Nothing was imported. " + friendly(error));
}

async function start(session) {
  $("login").hidden = !!session; $("app").hidden = true; wipe();
  if (!session) return;
  const [m, c] = await Promise.all([db.from("members").select("*").eq("user_id", session.user.id).maybeSingle(), db.from("sales_codes").select("*").order("code")]);
  if (m.error || c.error || !m.data || !m.data.active) {
    $("loginErr").textContent = m.error || c.error ? friendly(m.error || c.error) : "This login isn't set up for the tracker yet. Ask Management to add it.";
    $("login").hidden = false; await db.auth.signOut({ scope: "local" }); return;
  }
  me = m.data; codes = c.data; $("loginErr").textContent = "";
  $("who").textContent = codeName(me.sales_code) + (admin() ? ", sees all jobs" : ", sees own jobs only");
  $("fCode").hidden = $("importBtn").hidden = !admin();
  $("fCode").innerHTML = `<option value="">All sales codes</option>` + codes.map(x => `<option value="${x.code}">${esc(codeName(x.code))}</option>`).join("");
  $("fText").value = ""; $("fMonth").innerHTML = "";
  $("fBasis").innerHTML = STAGE_DATE.map((d,i) => `<option value="${d}">by ${["inquiry","quotation","PO","delivery","installation","completion","invoice","payment"][i]} date</option>`).join("");
  $("app").hidden = false; await load();
}

function init() {
  const cfg = window.CRM_CONFIG;
  if (!cfg || cfg.url.includes("YOUR-PROJECT")) { $("login").hidden = false; $("loginErr").textContent = "Setup isn't finished: add your Supabase address and key to config.js."; $("loginForm").querySelector("button").disabled = true; return; }
  db = supabase.createClient(cfg.url, cfg.key);
  db.auth.onAuthStateChange((ev, s) => { if (ev === "SIGNED_OUT") { $("login").hidden = false; $("app").hidden = true; wipe(); document.querySelectorAll("dialog[open]").forEach(d => d.close()); } });
  db.auth.getSession().then(({ data }) => start(data.session));
  $("loginForm").onsubmit = async e => { e.preventDefault(); const f = e.target, b = f.querySelector("button"); b.disabled = true; $("loginErr").textContent = "";
    const { data, error } = await db.auth.signInWithPassword({ email: f.email.value.trim(), password: f.password.value }); b.disabled = false;
    if (error) $("loginErr").textContent = /invalid/i.test(error.message) ? "That email and password don't match." : friendly(error); else { f.password.value = ""; start(data.session); } };
  $("outBtn").onclick = () => db.auth.signOut({ scope: "local" });
  $("pwBtn").onclick = () => { $("pwForm").reset(); $("pwErr").textContent = ""; $("pwDlg").showModal(); };
  $("pwForm").onsubmit = async e => { e.preventDefault(); const { error } = await db.auth.updateUser({ password: e.target.pw.value }); if (error) $("pwErr").textContent = friendly(error); else $("pwDlg").close(); };
  $("newBtn").onclick = () => openJob();
  $("exportBtn").onclick = exportCsv; $("importBtn").onclick = () => $("file").click();
  $("file").onchange = async e => { const f = e.target.files[0]; if (f) await importCsv(f); e.target.value = ""; };
  for (const id of ["fCode","fMonth"]) $(id).onchange = draw;
  $("fBasis").onchange = () => { $("fMonth").value = ""; draw(); };
  $("fText").oninput = draw; $("clearBtn").onclick = () => { picked = null; draw(); };
  document.addEventListener("click", e => {
    const p = e.target.closest("[data-pick]"), j = e.target.closest("[data-job]");
    if (p) { const k = p.dataset.pick; picked = picked === k ? null : k; draw(); document.querySelector(`[data-pick="${k}"]`)?.focus(); }
    if (j) openJob(jobs.find(x => x.id === j.dataset.job));
    if (e.target.closest("[data-close]")) e.target.closest("dialog").close();
  });
  document.addEventListener("visibilitychange", () => { if (!document.hidden && me && !$("app").hidden) load(); });
}
init();
