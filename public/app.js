"use strict";
const $ = id => document.getElementById(id);
const STAGES = ["Inquiry","Quotation","PO received","Supplier PO","Delivery","Installation","Completed","Invoiced","Payment collected"];
const STAGE_DATE = ["inquiry_date","quote_date","po_date","supplier_po_date","delivery_date","installation_date","completed_date","invoice_date","payment_date"];
// Edit these three lists to change the suggestions in the form.
const PORTS = ["Jeddah","Dammam","Yanbu","Jubail","Ras Tanura","Jizan","King Abdullah Port"];
const EQUIPMENT = ["GMDSS","Radar","ECDIS","VDR / S-VDR","AIS","Gyro compass","Autopilot","Echo sounder","Satcom","VHF / MF-HF radio","BNWAS","CCTV","Service / survey","Others"];
const REASONS = ["Price","Competitor","Timing","No response","Cancelled by client","Other"];
// name, label, type, width
const FIELDS = {
  "Job": [["sales_code","Sales code","code"],["job_no","Inquiry no."],["inquiry_date","Inquiry date","step"],["value_sar","Value (SAR)","number"],
    ["client","Client *","text","wide",() => [...new Map(jobs.map(j => [clientKey(j), j.client.trim()])).values()].sort()],["vessel","Vessel"],["port","Port","text","",PORTS],
    ["contact_name","Contact name","text","wide"],["contact_phone","Contact phone","text","wide"]],
  "Quotation and PO": [["quote_no","Quotation no."],["quote_date","Quoted on","step"],["quote_valid_until","Valid until","date"],["follow_up_date","Next follow-up","date"],
    ["po_no","Client PO no."],["po_date","PO received on","step"]],
  "Supplier PO": [["supplier_po","Supplier PO initiated","yesno"],["supplier_po_no","Supplier PO no."],["supplier_po_date","Supplier PO date","step"]],
  "Delivery to payment": [["delivery_date","Delivered on","step"],["installation_date","Installed on","step"],["completed_date","Completed on","step"],["invoice_no","Invoice no."],
    ["invoice_date","Invoiced on","step"],["invoice_amount","Invoice amount (SAR)","number"],["invoice_due_date","Payment due by","date"],["payment_date","Payment collected on","step"]],
  "Renewals": [["amc_due_date","AMC expiry","date"],["gmdss_due_date","GMDSS radio survey","date"],["vdr_due_date","VDR performance test","date"],["ais_due_date","AIS test","date"]],
};
const ALL = Object.values(FIELDS).flat();
const LABEL = Object.fromEntries([...ALL.map(f => [f[0], f[1].replace(" *","")]), ["lost","Lost"],["lost_reason","Reason lost"],["notes","Notes"]]);
Object.assign(LABEL, { lost_date: "Lost on", job_no: "Inquiry no.", equipment: "Equipment", product: "Product / model", quantity: "Quantity", items: "Items", it_quantity: "Item quantity", it_unit_price: "Unit price" });
const RENEW = FIELDS.Renewals.map(f => f[0]);
const FORM_COLS = [...ALL.map(f => f[0]), "lost", "lost_reason", "notes"];
const COLS = [...FORM_COLS, "equipment", "product", "quantity", "items"];

let db, me, codes = [], jobs = [], box = null, loaded = false, loadErr = false, targets = [], itemsReady = false, refreshReport = null, view = "table";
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
const squash = s => String(s || "").trim().replace(/\s+/g, " ");
const clientKey = j => squash(j.client).toLowerCase();
// A job's items. Jobs saved before items existed show their single equipment as one item.
const itemsOf = j => Array.isArray(j.items) && j.items.length ? j.items : j.equipment || j.product || j.quantity != null ? [{ equipment: j.equipment || "Others", product: j.product, quantity: j.quantity, unit_price: null }] : [];
const equipList = j => [...new Set(itemsOf(j).map(i => i.equipment))].join(", ");
const itemText = i => `${i.equipment}${i.product && squash(i.product).toLowerCase() !== i.equipment.toLowerCase() ? ` ${i.product}` : ""}${i.quantity != null ? ` × ${i.quantity}` : ""}`;
const itemsToCell = a => a.map(i => [i.equipment, i.product, i.quantity, i.unit_price].map(v => squash(v ?? "").replace(/\|/g, "/")).join(" | ")).join("\n");
const itemsTotal = a => a.length && a.every(i => i.unit_price != null && i.quantity != null) ? Math.round(sum(a, i => i.quantity * i.unit_price) * 100) / 100 : null;
function itemsProblem(a) {
  if (a.some(i => !i.equipment)) return "Choose the equipment for every item.";
  if (a.some(i => i.unit_price != null && i.quantity == null)) return "Enter a quantity for every item that has a price.";
  if (a.some(i => i.unit_price != null) && a.some(i => i.unit_price == null)) return "Enter a unit price for every item, or leave all prices blank and type the total value.";
  return a.length > 50 ? "A job can have up to 50 items." : "";
}
const days = (a, b) => Math.round((new Date(b + "T12:00") - new Date(a + "T12:00")) / 864e5);
const count = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
const billed = j => Number(j.invoice_amount ?? j.value_sar);
const sum = (a, f) => a.reduce((s, j) => s + f(j), 0);
const unpaidJob = j => j.stage === 7 && !j.lost;
// A payment is owed once a due date is entered, with or without an invoice date, until it is collected.
const owedJob = j => !j.lost && !j.payment_date && !!j.invoice_due_date;
const lateJob = j => owedJob(j) && j.invoice_due_date < today();
const won = j => j.stage >= 2 && !j.lost;
const say = t => { $("banner").textContent = t || ""; };
const friendly = e => {
  const m = e?.message || String(e);
  if (m.includes("quote_needs_number")) return "Enter the quotation no. along with the quotation date.";
  if (m.includes("po_needs_number")) return "Enter the client PO no. along with the PO date.";
  if (m.includes("invoice_needs_number")) return "Enter the invoice no. along with the invoice date.";
  if (m.includes("lost_needs_reason")) return "Choose a reason for losing this job.";
  if (/column .*schema cache|'\w+' column/i.test(m)) return "A database upgrade hasn't been run yet. Run the newest file from the database folder in Supabase, then refresh.";
  if (m.includes("row-level security")) return "Your login can only save jobs under your own sales code.";
  if (/fetch|network/i.test(m)) return "Couldn't reach the database. Check your internet connection and try again.";
  return m;
};

function alerts(j) {
  if (j.lost) return [];
  const out = [], t = today();
  if (j.stage < 8 && j.follow_up_date && j.follow_up_date < t) out.push("Follow-up overdue since " + nice(j.follow_up_date));
  if (j.stage === 1 && j.quote_valid_until) {
    if (j.quote_valid_until < t) out.push("Quote expired " + nice(j.quote_valid_until));
    else if (j.quote_valid_until <= plus(14)) out.push("Quote expires " + nice(j.quote_valid_until));
  }
  if (owedJob(j)) {
    const late = days(j.invoice_due_date, t);
    if (late > 0) out.push(`Payment ${count(late, "day")} overdue${late >= 90 ? " (90+)" : late >= 60 ? " (60+)" : late >= 30 ? " (30+)" : ""}`);
    else if (late >= -7) out.push("Payment due " + nice(j.invoice_due_date));
  }
  for (const r of RENEW) if (j[r] && j[r] <= plus(60)) out.push(`${LABEL[r]} ${j[r] < t ? "overdue since" : "due"} ${nice(j[r])}`);
  return out;
}

// Clears everything on screen so the next person on this device never sees it.
function wipe() {
  jobs = []; targets = []; me = null; box = null; refreshReport = null; loaded = false; loadErr = false;
  for (const id of ["cards","chart","stats","list","jobForm","who","listTitle","chartTitle","banner","targets","boxHead","boxTabs","boxBody","repBody","printArea","repTools","tgtRows"]) $(id).innerHTML = "";
  $("fText").value = "";
}

async function load() {
  const who = me; if (!who) return;
  if (!itemsReady) { const p = await db.from("jobs").select("items").limit(1); if (me !== who) return; itemsReady = !p.error; }
  const rows = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db.from("jobs").select("*").order("inquiry_date", { ascending: false }).order("id").range(from, from + 999);
    if (me !== who) return;
    if (error) { loaded = false; loadErr = true; say(friendly(error)); return; }
    rows.push(...data);
    if (data.length < 1000) break;
  }
  const tg = await db.from("targets").select("*");
  if (me !== who) return;
  targets = tg.data || []; jobs = rows; loaded = true; if (loadErr) { say(""); loadErr = false; } draw();
  if (tg.error) { loadErr = true; say(/fetch|network/i.test(tg.error.message) ? friendly(tg.error) : "The database upgrade hasn't been run yet. Run 4-upgrade-reports.sql in Supabase, then refresh."); }
  else if (!itemsReady && admin()) { loadErr = true; say("To add several items to one job, run 5-upgrade-items.sql in Supabase, then refresh. Everything else works as before."); }
}

function scope() {
  const c = $("fCode").value, m = $("fMonth").value, b = $("fBasis").value, q = $("fText").value.trim().toLowerCase();
  return jobs.filter(j => (!c || j.sales_code === c) && (!m || (j[b] || "").startsWith(m)) &&
    (!q || [j.client,j.vessel,j.job_no,j.quote_no,j.po_no,j.invoice_no,...itemsOf(j).flatMap(i => [i.product, i.equipment])].some(v => (v||"").toLowerCase().includes(q))));
}
const PICK = { won, lost: j => j.lost };
const PIE = ["#d99a16","#2f7fd1","#6b7f12","#8a5cc6","#d9604a","#239560","#c23f7c","#0f9fa8"];   // one colour per stage after inquiry

function draw() {
  const basis = $("fBasis").value, keep = $("fMonth").value;
  const months = [...new Set(jobs.map(j => (j[basis]||"").slice(0,7)).filter(Boolean))].sort().reverse();
  if (keep && !months.includes(keep)) months.unshift(keep);
  $("fMonth").innerHTML = `<option value="">All months</option>` + months.map(m => `<option value="${m}">${MON[m.slice(5)-1]} ${m.slice(0,4)}</option>`).join("");
  $("fMonth").value = keep;

  const set = scope();
  const card = (k, name, list, cls="") => `<button class="card ${cls}" data-pick="${k}" aria-haspopup="dialog"><span>${name}</span><b>${list.length}</b><small>${sar(total(list))}</small></button>`;
  $("cards").innerHTML = STAGES.map((s,i) => card(i, s, set.filter(j => j.stage >= i))).join("") +
    card("won","Won",set.filter(won),"won") + card("lost","Lost",set.filter(j => j.lost),"lost");
  drawTargets();

  const n = set.length, pct = (a,b) => b ? Math.round(a/b*100) + "%" : "–";
  drawTasks(set);
  $("chartTitle").textContent = "Stages reached after inquiry" + ($("fCode").value ? ": " + codeName($("fCode").value) : "");
  const reached = STAGES.slice(1).map((s, i) => set.filter(j => j.stage >= i + 1).length), slices = reached.reduce((a, b) => a + b, 0);
  let turn = 0;
  $("chart").innerHTML = `<svg viewBox="0 0 100 100" role="img" aria-label="Pie chart of stages reached"><circle cx="50" cy="50" r="50" fill="#dfe6eb"/>${reached.map((c, i) => { if (!c) return ""; const a = turn, b = turn += c / slices * 2 * Math.PI;
      if (c === slices) return `<circle cx="50" cy="50" r="50" fill="${PIE[i]}"/>`;
      const at = x => `${(50 + 50 * Math.sin(x)).toFixed(3)} ${(50 - 50 * Math.cos(x)).toFixed(3)}`;
      return `<path d="M50 50L${at(a)}A50 50 0 ${b - a > Math.PI ? 1 : 0} 1 ${at(b)}Z" fill="${PIE[i]}"/>`; }).join("")}</svg>
    <div><ul>${reached.map((c, i) => `<li><i style="background:${PIE[i]}"></i>${STAGES[i + 1]}: ${c} (${pct(c, n)} of inquiries)</li>`).join("")}</ul><p class="hint">A job counts in every stage it has reached, so the percentages don't add up to 100%.</p></div>`;

  const quoted = set.filter(j => j.stage >= 1), w = set.filter(won).length, l = quoted.filter(j => j.lost).length;
  const open = set.filter(j => j.stage === 1 && !j.lost), unpaid = set.filter(unpaidJob), late = set.filter(lateJob);
  const st = (a,b,c="") => `<div><dt>${a}</dt><dd>${b} <small>${c}</small></dd></div>`;
  $("stats").innerHTML = st("Open quotations", sar(total(open)), count(open.length, "job")) + st("Win rate", pct(w,w+l), `${w} of ${w+l} decided`) +
    st("Conversion rate", pct(w,quoted.length), `${w} of ${quoted.length} quoted`) + st("Unpaid invoices", sar(sum(unpaid, billed)), count(unpaid.length, "job")) + st("Overdue payments", sar(sum(late, billed)), count(late.length, "job"));

  if ($("boxDlg").open) drawBox();
  if ($("repDlg").open && refreshReport) refreshReport();
  const list = set;
  $("listTitle").textContent = `All jobs (${list.length})`;
  for (const b of document.querySelectorAll("[data-view]")) b.setAttribute("aria-pressed", b.dataset.view === view);
  $("list").innerHTML = !list.length ? `<p class="empty">${jobs.length ? "No jobs match these filters." : "No jobs yet. Use New inquiry to add the first one."}</p>` : view === "steps" ? list.map(stepCard).join("") :
    `<table><thead><tr><th>Client</th><th>Vessel and port</th><th>Equipment</th><th>Sales code</th><th>Inquiry date</th><th>Stage</th><th class="num">Value</th></tr></thead><tbody>` +
    list.map(j => `<tr><td><button data-job="${j.id}">${esc(j.client)}</button><small>${esc(j.job_no)}</small></td><td>${esc(j.vessel)}<small>${esc(j.port)}</small></td>
      <td>${itemsOf(j).slice(0, 3).map(i => `${esc(i.equipment)}<small>${esc(i.product)}${i.quantity != null ? " × " + esc(i.quantity) : ""}</small>`).join("")}${itemsOf(j).length > 3 ? `<small>and ${itemsOf(j).length - 3} more</small>` : ""}</td><td>${assignCell(j)}</td><td>${nice(j.inquiry_date)}</td>
      <td>${STAGES[j.stage]}${j.lost ? ` <span class="isLost">Lost: ${esc(j.lost_reason)}</span>` : ""}${alerts(j).map(a => `<span class="flag">${a}</span>`).join("")}</td><td class="num">${sar(j.value_sar)}</td></tr>`).join("") + "</tbody></table>";
}

// Management can hand a job to any sales code straight from a list.
function assignCell(j, short) {
  if (!admin()) return esc(short ? j.sales_code : codeName(j.sales_code));
  return `<select class="assign" data-assign="${j.id}" aria-label="Assign ${esc(j.client)} to">${codes.map(c => `<option value="${esc(c.code)}" ${c.code === j.sales_code ? "selected" : ""}>${esc(short ? c.code + " " + c.name : codeName(c.code))}</option>`).join("")}</select>`;
}
async function assign(sel) {
  const j = jobs.find(x => x.id === sel.dataset.assign); if (!j || sel.value === j.sales_code) return;
  if (!confirm(`Assign ${j.client} to ${codeName(sel.value)}? ${codeName(j.sales_code)} will no longer see it unless they are Management.`)) { sel.value = j.sales_code; return; }
  sel.disabled = true;
  const { data, error } = await db.from("jobs").update({ sales_code: sel.value }).eq("id", j.id).eq("updated_at", j.updated_at).select();
  if (error) say(friendly(error)); else if (!data.length) say("Someone else changed that job just now, so it wasn't reassigned. Try again."); else say("");
  await load();
}

// One job as a line of steps
const STEP_REF = [ "job_no", "quote_no", "po_no", "supplier_po_no", , , , "invoice_no" ];
function stepCard(j) {
  return `<article class="job"><div class="jobhead"><div><button class="link" data-job="${j.id}">${esc(j.client)}</button>${j.vessel ? ", " + esc(j.vessel) : ""}<p class="hint">${esc([itemsOf(j).map(itemText).join(", "), j.port].filter(Boolean).join(". "))}${itemsOf(j).length || j.port ? ". " : ""}${sar(j.value_sar)}. Sales: ${esc(codeName(j.sales_code))}</p></div>${j.lost ? `<span class="isLost">Lost: ${esc(j.lost_reason)}</span>` : ""}</div>
    <ol class="steps">${STAGES.map((s, i) => `<li class="${j.stage >= i ? "done" : ""}"><b>${s}</b><span>${j[STAGE_DATE[i]] ? nice(j[STAGE_DATE[i]]) : j.stage >= i ? "No date" : ""}</span><span>${esc(STEP_REF[i] ? j[STEP_REF[i]] : "")}</span>${i === 3 && j.stage === 2 ? (j.supplier_po === false ? `<span>Not needed</span>` : `<span class="flag">Not raised yet</span>`) : ""}</li>`).join("")}</ol>
    <p class="next">${alerts(j).map(a => `<span class="flag">${a}</span>`).join("") || (j.follow_up_date && j.stage < 8 && !j.lost ? "Next follow-up " + nice(j.follow_up_date) : `<span class="hint">Nothing due</span>`)}</p></article>`;
}

// ---------- Overdue and reminders ----------
const REMIND = { quote: 14, pay: 7, follow: 7, renew: 60 };   // how many days ahead each reminder appears
function tasks(set) {
  const t = today(), live = set.filter(j => !j.lost);
  const quote = live.filter(j => j.stage === 1 && j.quote_valid_until).map(j => ({ j, what: `Quotation ${j.quote_no || ""}`, date: j.quote_valid_until, amount: Number(j.value_sar) }));
  const pay = live.filter(owedJob).map(j => ({ j, what: j.invoice_date ? `Invoice ${j.invoice_no || ""}` : "Payment, not invoiced yet", date: j.invoice_due_date, amount: billed(j) }));
  const follow = live.filter(j => j.stage < 8 && j.follow_up_date).map(j => ({ j, what: `Follow-up, at ${STAGES[j.stage]}`, date: j.follow_up_date, amount: Number(j.value_sar) }));
  const addDays = (d, n) => { const x = new Date(d + "T12:00"); x.setDate(x.getDate() + n); return iso(x); };
  const supp = live.filter(j => j.stage === 2 && j.po_date && j.supplier_po == null).map(j => ({ j, what: `Supplier PO not raised (client PO ${j.po_no || ""})`, date: addDays(j.po_date, 3), amount: Number(j.value_sar) }));
  const renew = live.flatMap(j => RENEW.filter(r => j[r]).map(r => ({ j, what: LABEL[r], date: j[r], amount: null })));
  const late = a => a.filter(x => x.date < t).sort((a, b) => a.date.localeCompare(b.date)), soon = (a, d) => a.filter(x => x.date >= t && x.date <= plus(d)).sort((a, b) => a.date.localeCompare(b.date));
  return {
    overdue: [["Quotations", late(quote), "No quotations are past their validity date."], ["Payments", late(pay), "No payments are overdue."], ["Supplier POs", late(supp), "No supplier PO is pending. Jobs marked No, and jobs already delivered, are not listed."], ["Follow-ups", late(follow), "No follow-ups are overdue."], ["Renewals", late(renew), "No renewals are overdue."]],
    remind: [["Renewals", soon(renew, REMIND.renew), `No renewals are due in the next ${REMIND.renew} days. Enter the dates in the Renewals section of each job.`], ["Quotations expiring", soon(quote, REMIND.quote), `No quotations expire in the next ${REMIND.quote} days.`], ["Payments due", soon(pay, REMIND.pay), `No payments are due in the next ${REMIND.pay} days.`], ["Follow-ups", soon(follow, REMIND.follow), `No follow-ups are due in the next ${REMIND.follow} days.`],
      // Listed for planning, but not counted as a reminder yet
      ["Later renewals", renew.filter(x => x.date > plus(REMIND.renew)).sort((a, b) => a.date.localeCompare(b.date)), `No renewals are entered beyond the next ${REMIND.renew} days.`, true]],
  };
}
function drawTasks(set) {
  const all = tasks(set);
  for (const k of ["overdue", "remind"]) { const now = all[k].filter(s => !s[3]), later = all[k].find(s => s[3])?.[1].length || 0, n = sum(now, s => s[1].length); $(k + "Btn").classList.toggle("on", n > 0);
    $(k + "Btn").innerHTML = `<b>${k === "overdue" ? "Overdue" : "Reminders"}: ${n}</b><small>${now.filter(s => s[1].length).map(s => `${s[0]} ${s[1].length}`).join(", ") || "Nothing due"}${later ? `. ${count(later, "renewal")} later` : ""}</small>`; }
}
function openTasks(k) { const s = tasks(scope())[k], first = s.findIndex(x => x[1].length); box = { k, tab: Math.max(0, first) }; drawBox(); if (!$("boxDlg").open) $("boxDlg").showModal(); $("boxDlg").scrollTop = 0; }
function drawTaskBox() {
  const t = today(), secs = tasks(scope())[box.k], [name, list, none] = secs[box.tab], od = box.k === "overdue", money = list.some(x => x.amount !== null);
  $("boxHead").innerHTML = `<h2>${od ? "Overdue" : "Reminders"}: ${name.toLowerCase()}, ${list.length}${money ? ", " + sar(sum(list, x => x.amount || 0)) : ""}</h2>` + filterNote();
  $("boxTabs").innerHTML = secs.map((s, i) => `<button data-tab="${i}" aria-pressed="${i === box.tab}">${s[0]} (${s[1].length})</button>`).join("");
  $("boxBody").innerHTML = !list.length ? `<p class="empty">${none}</p>` : `<table><thead><tr><th>Client</th><th>Vessel</th><th>Sales</th><th>Contact</th><th>What</th>${money ? `<th class="num">Amount</th>` : ""}<th>Due</th><th>${od ? "Overdue by" : "Due in"}</th></tr></thead><tbody>` + list.map(x => { const d = Math.abs(days(x.date, t));
    return `<tr><td><button data-job="${x.j.id}">${esc(x.j.client)}</button></td>` + [["Vessel", esc(x.j.vessel)], ["Sales", assignCell(x.j, true)], ["Contact", esc([x.j.contact_name, x.j.contact_phone].filter(Boolean).join(", "))], ["What", esc(x.what)], ...(money ? [["Amount", sar(x.amount || 0)]] : []), ["Due", `<span class="nowrap">${nice(x.date)}</span>`],
      [od ? "Overdue by" : "Due in", `<span class="nowrap${od ? d >= 30 ? " isLost" : " flag" : ""}">${!od && !d ? "Today" : count(d, "day")}${od && d >= 30 ? ` (${d >= 90 ? 90 : d >= 60 ? 60 : 30}+)` : ""}</span>`]].map(([l, v]) => `<td data-l="${l}"${l === "Amount" ? ' class="num"' : ""}>${v}</td>`).join("") + "</tr>"; }).join("") + "</tbody></table>";
}
function filterNote() {
  const f = [$("fCode").value && codeName($("fCode").value), $("fMonth").value && `${monthName($("fMonth").value)} ${$("fBasis").selectedOptions[0].textContent}`, $("fText").value.trim() && `search "${$("fText").value.trim()}"`].filter(Boolean);
  return f.length ? `<p class="hint">Filtered by ${esc(f.join(", "))}</p>` : "";
}

// ---------- Pop-up list behind each box ----------
const BOX_TITLE = ["Inquiries received","Quotations submitted","POs received","Supplier POs raised","Jobs delivered","Jobs installed","Jobs completed","Jobs invoiced","Payments collected"];
const BOX_DATE = ["Inquiry date","Quoted on","PO date","Supplier PO date","Delivered on","Installed on","Completed on","Invoiced on","Paid on"];
function openBox(k) { box = { k, now: false }; drawBox(); if (!$("boxDlg").open) $("boxDlg").showModal(); $("boxDlg").scrollTop = 0; }
function drawBox() {
  if (box.k === "overdue" || box.k === "remind") return drawTaskBox();
  const { k, now } = box, n = PICK[k] ? -1 : +k, set = scope();
  const all = set.filter(PICK[k] || (j => j.stage >= n)), here = set.filter(j => j.stage === n && !j.lost), list = now ? here : all;
  const title = { won: "Orders won", lost: "Jobs lost" }[k] || (now ? `Now at ${STAGES[n]}` : BOX_TITLE[n]);
  const key = { won: "po_date", lost: "lost_date" }[k] || STAGE_DATE[n], head = { won: "PO date", lost: "Lost on" }[k] || BOX_DATE[n];
  $("boxHead").innerHTML = `<h2>${title}: ${count(list.length, "job")}, ${sar(total(list))}</h2>` + filterNote();
  $("boxTabs").innerHTML = n < 0 ? "" : `<button data-now="" aria-pressed="${!now}">All that reached this stage (${all.length})</button><button data-now="1" aria-pressed="${now}">At this stage now (${here.length})</button>`;
  $("boxBody").innerHTML = !list.length ? `<p class="empty">No jobs to show.</p>` :
    `<table><thead><tr><th>Client</th><th>Vessel</th><th>Sales</th><th>Port</th><th>Equipment</th><th class="num">Value</th><th>Current stage</th><th>${head}</th></tr></thead><tbody>` + list.map(j =>
    `<tr><td><button data-job="${j.id}">${esc(j.client)}</button></td>` + [["Vessel", esc(j.vessel)], ["Sales", assignCell(j, true)], ["Port", esc(j.port)], ["Equipment", esc(equipList(j))], ["Value", sar(j.value_sar)],
      ["Current stage", STAGES[j.stage] + (j.lost ? ` <span class="isLost">(Lost: ${esc(j.lost_reason)})</span>` : "")], [head, `<span class="nowrap">${nice(j[key])}</span>`]]
      .map(([l, v]) => `<td data-l="${l}"${l === "Value" ? ' class="num"' : ""}>${v}</td>`).join("") + "</tr>").join("") + "</tbody></table>";
}

// ---------- Monthly targets ----------
function drawTargets() {
  const m = $("fMonth").value || today().slice(0,7), c = $("fCode").value;
  const who = codes.filter(k => admin() ? !c || k.code === c : k.code === me.sales_code);
  const rows = who.map(k => { const t = targets.find(x => x.sales_code === k.code); return { k, goal: t ? Number(t.monthly_sar) : 0, got: total(jobs.filter(j => won(j) && j.sales_code === k.code && (j.po_date || "").startsWith(m))) }; });
  $("targets").innerHTML = `<h2>Orders won against monthly target: ${monthName(m)}, by PO date</h2>` + rows.map(r =>
    `<div class="goal"><span>${esc(codeName(r.k.code))}</span><div class="track"><i style="width:${r.goal ? Math.min(100, r.got/r.goal*100) : 0}%"></i></div><em>${sar(r.got)}${r.goal ? ` of ${sar(r.goal)} (${Math.round(r.got/r.goal*100)}%)` : ", no target set"}</em></div>`).join("") + quarterTable(who, m.slice(0,4));
}
// Calendar quarters (Q1 = Jan to Mar). Each quarter appears once it has started; its target is 3 x the monthly target.
function quarterTable(who, year) {
  const now = today(), upTo = year < now.slice(0,4) ? 4 : year > now.slice(0,4) ? 0 : Math.ceil(now.slice(5,7) / 3);
  if (!upTo) return "";
  const qs = Array.from({ length: upTo }, (_, i) => i + 1), running = year === now.slice(0,4);
  const qOf = j => won(j) && (j.po_date || "").startsWith(year) ? Math.ceil(j.po_date.slice(5,7) / 3) : 0;
  const rows = who.map(k => ({ name: codeName(k.code), goal: Number(targets.find(t => t.sales_code === k.code)?.monthly_sar || 0) * 3, got: qs.map(q => total(jobs.filter(j => j.sales_code === k.code && qOf(j) === q))) }));
  if (rows.length > 1) rows.push({ name: "All sales codes", all: true, goal: sum(rows, r => r.goal), got: qs.map((_, i) => sum(rows, r => r.got[i])) });
  const span = upTo > 1 ? `Q1 to Q${upTo} total` : "", head = [...qs.map(q => `Q${q}${running && q === upTo ? ", so far" : ""}`), ...(span ? [span] : [])];
  const cell = (label, got, goal) => `<td data-l="${label}"><div class="track"><i style="width:${goal ? Math.min(100, got / goal * 100) : 0}%"></i></div>${sar(got)}<small>${goal ? `of ${sar(goal)} (${Math.round(got / goal * 100)}%)` : "no target set"}</small></td>`;
  return `<h2 class="quarters">Orders won against quarterly target: ${year}, by PO date</h2><div class="scroll"><table><thead><tr><th>Sales code</th>${head.map(h => `<th>${h}</th>`).join("")}</tr></thead><tbody>` +
    rows.map(r => `<tr${r.all ? ' class="sum"' : ""}><td><b>${esc(r.name)}</b></td>${r.got.map((g, i) => cell(head[i], g, r.goal)).join("")}${span ? cell(span, sum(r.got, x => x), r.goal * upTo) : ""}</tr>`).join("") + `</tbody></table></div>`;
}
const monthName = m => `${MON[m.slice(5,7)-1]} ${m.slice(0,4)}`;
function openTargets() {
  $("tgtErr").textContent = "";
  $("tgtRows").innerHTML = codes.map(k => `<label>${esc(codeName(k.code))}<input type="number" min="0" step="any" name="${esc(k.code)}" value="${esc(targets.find(t => t.sales_code === k.code)?.monthly_sar ?? "")}"></label>`).join("");
  $("tgtDlg").showModal();
}
async function saveTargets(e) {
  e.preventDefault();
  const els = [...$("tgtRows").querySelectorAll("input")];
  if (els.some(x => !x.validity.valid)) { $("tgtErr").textContent = "Enter each target as a number, 0 or more."; return; }
  const rows = els.filter(x => x.value !== "" || targets.some(t => t.sales_code === x.name)).map(x => ({ company_id: me.company_id, sales_code: x.name, monthly_sar: Number(x.value || 0) }));
  if (rows.length) { const { error } = await db.from("targets").upsert(rows, { onConflict: "company_id,sales_code" }); if (error) { $("tgtErr").textContent = friendly(error); return; } }
  $("tgtDlg").close(); load();
}

// ---------- Weekly, monthly and stock reports ----------
let repName = "";
const table = (heads, rows, none) => !rows.length ? `<p class="hint">${none}</p>` :
  `<table><thead><tr>${heads.map(h => `<th class="${h[0] === "#" ? "num" : ""}">${h.replace("#","")}</th>`).join("")}</tr></thead><tbody>` +
  rows.map(r => `<tr>${r.map((v,i) => `<td class="${heads[i][0] === "#" ? "num" : ""}" data-l="${heads[i].replace("#","")}">${v?.html ?? esc(v)}</td>`).join("")}</tr>`).join("") + "</tbody></table>";
const repJobs = () => { const c = admin() ? $("fCode").value : me.sales_code; return jobs.filter(j => !c || j.sales_code === c); };
const repWho = () => { const c = admin() ? $("fCode").value : me.sales_code; return c ? codeName(c) : "All sales codes"; };

function openReport(kind, pick = "") {
  if (!loaded) { say("Jobs haven't loaded yet. Refresh the page and try again."); return; }
  const months = [...new Set([today().slice(0,7), ...jobs.flatMap(j => [...STAGE_DATE, "lost_date"].map(d => (j[d] || "").slice(0,7))).filter(Boolean)])].sort().reverse();
  $("repTools").innerHTML = kind === "weekly" ? `<label>Week ending<input type="date" id="repPick" max="${today()}" value="${today()}"></label>` :
    kind === "monthly" ? `<label>Month<select id="repPick">${months.map(m => `<option value="${m}">${monthName(m)}</option>`).join("")}</select></label>` :
    kind === "clients" ? `<label>Client<select id="repPick"><option value="">All clients</option>${clientList().map(c => `<option value="${esc(c.key)}">${esc(c.name)}</option>`).join("")}</select></label>` :
    `<label>Months of stock to hold<select id="repPick">${[1,2,3,4,6].map(n => `<option ${n === 3 ? "selected" : ""}>${n}</option>`).join("")}</select></label>`;
  if (kind === "monthly") $("repPick").value = today().slice(0,7);
  if (kind === "clients") $("repPick").value = pick;
  const show = () => { const v = $("repPick").value; if (kind === "clients") $("repBody").innerHTML = v ? clientReport(v) : clientsReport(); else if (v) $("repBody").innerHTML = kind === "stock" ? stockReport(+v) : periodReport(kind, v); };
  $("repPick").onchange = () => { show(); $("repDlg").scrollTop = 0; }; refreshReport = show; show();
  if (!$("repDlg").open) $("repDlg").showModal(); $("repDlg").scrollTop = 0;
}

function periodReport(kind, v) {
  const t = today(); let from, to;
  if (kind === "weekly") { const d = new Date(v + "T12:00"); d.setDate(d.getDate() - 6); from = iso(d); to = v; }
  else { from = v + "-01"; to = iso(new Date(+v.slice(0,4), +v.slice(5,7), 0)); if (to > t) to = t; }
  const set = repJobs(), inP = k => j => j[k] && j[k] >= from && j[k] <= to, word = kind === "weekly" ? "This week" : "This month";
  repName = `Medad-Bahri-${kind}-summary-${kind === "weekly" ? to : v}`;
  const line = (name, all, key, val = j => Number(j.value_sar)) => { const p = all.filter(inP(key)); const upto = all.filter(j => j[key] && j[key] <= to); return [name, p.length, sar(sum(p, val)), upto.length, sar(sum(upto, val))]; };
  const live = set.filter(j => !j.lost), lost = set.filter(j => j.lost), wonIn = live.filter(inP("po_date"));
  const due = live.filter(j => owedJob(j) && j.invoice_due_date <= plus(7)).sort((a,b) => a.invoice_due_date.localeCompare(b.invoice_due_date));
  const quotes = live.filter(j => j.stage === 1 && j.quote_valid_until && j.quote_valid_until <= plus(14)).sort((a,b) => a.quote_valid_until.localeCompare(b.quote_valid_until));
  const renew = live.flatMap(j => RENEW.filter(r => j[r] && j[r] <= plus(60)).map(r => [j, r])).sort((a,b) => a[0][a[1]].localeCompare(b[0][b[1]]));
  const when = d => d < t ? `${nice(d)}, ${count(days(d, t), "day")} late` : nice(d);
  let h = `<h2>${kind === "weekly" ? "Weekly" : "Monthly"} summary: ${nice(from)} to ${nice(to)}</h2><p class="hint">Medad Bahri. ${esc(repWho())}. Prepared ${nice(t)}.</p>` +
    table(["Activity", "#" + word, "#Value", "#Total to date", "#Value to date"], [line("Inquiries received", set, "inquiry_date"), line("Quotations submitted", set, "quote_date"), line("Orders won", live, "po_date"),
      line("Invoices sent", set, "invoice_date", billed), line("Payments collected", set, "payment_date", billed), line("Jobs lost", lost, "lost_date")]);
  if (kind === "monthly") {
    const c = admin() ? $("fCode").value : me.sales_code;
    h += "<h3>By sales code</h3>" + table(["Sales code","#Inquiries","#Quotations","#Orders won","#Order value","#Target","#Achieved"], codes.filter(k => !c || k.code === c).map(k => {
      const mine = j => j.sales_code === k.code, w = total(wonIn.filter(mine)), g = Number(targets.find(x => x.sales_code === k.code)?.monthly_sar || 0);
      return [codeName(k.code), set.filter(mine).filter(inP("inquiry_date")).length, set.filter(mine).filter(inP("quote_date")).length, wonIn.filter(mine).length, sar(w), g ? sar(g) : "Not set", g ? Math.round(w/g*100) + "%" : "–"]; }));
  }
  h += `<h3>Orders won</h3>` + table(["Client","Vessel","Items","PO date","#Value"], wonIn.map(j => [j.client, j.vessel, itemsOf(j).map(itemText).join(", "), nice(j.po_date), sar(j.value_sar)]), "No orders won in this period.");
  if (kind === "monthly") h += `<h3>Jobs lost</h3>` + table(["Client","Vessel","Reason","Lost on","#Value"], lost.filter(inP("lost_date")).map(j => [j.client, j.vessel, j.lost_reason, nice(j.lost_date), sar(j.value_sar)]), "No jobs lost in this period.");
  return h + `<h2 class="asof">To act on, as of ${nice(t)}</h2>
    <h3>Payments overdue or due within 7 days</h3>` + table(["Client","Invoice no.","Due","#Amount"], due.map(j => [j.client, j.invoice_no || "Not invoiced yet", when(j.invoice_due_date), sar(billed(j))]), "None.") +
    `<h3>Quotations expired or expiring within 14 days</h3>` + table(["Client","Quotation no.","Valid until","#Value"], quotes.map(j => [j.client, j.quote_no, when(j.quote_valid_until), sar(j.value_sar)]), "None.") +
    `<h3>Renewals overdue or due within 60 days</h3>` + table(["Client","Vessel","Renewal","Due"], renew.map(([j, r]) => [j.client, j.vessel, LABEL[r], when(j[r])]), "None.");
}

// ---------- Clients ----------
function clientList() {
  const m = new Map();
  for (const j of repJobs()) { const k = clientKey(j); (m.get(k) || m.set(k, { key: k, name: squash(j.client), jobs: [] }).get(k)).jobs.push(j); }
  return [...m.values()].sort((a, b) => a.name.localeCompare(b.name));
}
const latest = (a, k) => a.map(j => j[k]).filter(Boolean).sort().pop() || "";
const renewalsOf = a => a.filter(j => !j.lost).flatMap(j => RENEW.filter(r => j[r]).map(r => [j, r])).sort((a, b) => a[0][a[1]].localeCompare(b[0][b[1]]));
const dueText = d => d < today() ? `${nice(d)}, ${count(days(d, today()), "day")} late` : nice(d);
function clientsReport() {
  repName = "Medad-Bahri-clients-" + today();
  const list = clientList().map(c => ({ ...c, won: total(c.jobs.filter(won)) })).sort((a, b) => b.won - a.won || a.name.localeCompare(b.name));
  return `<h2>Clients</h2><p class="hint">Medad Bahri. ${esc(repWho())}. Prepared ${nice(today())}. Most business first. Choose a client for the full picture.</p>` +
    table(["Client","#Jobs","#Orders won","#Open quotations","#Unpaid invoices","Last quoted","Next renewal"], list.map(c => { const r = renewalsOf(c.jobs)[0];
      return [{ html: `<button data-client="${esc(c.key)}">${esc(c.name)}</button>` }, c.jobs.length, sar(c.won), sar(total(c.jobs.filter(j => j.stage === 1 && !j.lost))), sar(sum(c.jobs.filter(unpaidJob), billed)), nice(latest(c.jobs, "quote_date")) || "Never", r ? `${LABEL[r[1]]}, ${dueText(r[0][r[1]])}` : "None"]; }), "No clients yet.");
}
function clientReport(key) {
  const c = clientList().find(x => x.key === key); if (!c) return `<p class="empty">This client has no jobs under the current sales code.</p>`;
  repName = "Medad-Bahri-client-" + c.name.replace(/[^\p{L}\p{N}]+/gu, "-");
  const a = [...c.jobs].sort((x, y) => y.inquiry_date.localeCompare(x.inquiry_date)), w = a.filter(won), lost = a.filter(j => j.lost), quoted = a.filter(j => j.stage >= 1), lostQ = quoted.filter(j => j.lost).length;
  const open = a.filter(j => j.stage === 1 && !j.lost), unpaid = a.filter(unpaidJob), late = a.filter(lateJob);
  const people = [...new Map(a.filter(j => j.contact_name || j.contact_phone).map(j => [squash(`${j.contact_name || ""} ${j.contact_phone || ""}`).toLowerCase(), [j.contact_name, j.contact_phone]])).values()];
  const ships = new Map(); for (const j of a) { const k = squash(j.vessel).toLowerCase(); (ships.get(k) || ships.set(k, { name: squash(j.vessel) || "No vessel entered", jobs: [] }).get(k)).jobs.push(j); }
  const fact = (l, v, s = "") => `<div><dt>${l}</dt><dd>${v} <small>${s}</small></dd></div>`;
  return `<h2>${esc(c.name)}</h2><p class="hint">Medad Bahri. ${esc(repWho())}. Prepared ${nice(today())}. Client since ${nice(a[a.length - 1].inquiry_date)}.</p>
    <dl class="facts">${fact("Orders won", sar(total(w)), count(w.length, "job"))}${fact("Open quotations", sar(total(open)), count(open.length, "job"))}${fact("Unpaid invoices", sar(sum(unpaid, billed)), late.length ? `${sar(sum(late, billed))} overdue` : "none overdue")}
    ${fact("Win rate", w.length + lostQ ? Math.round(w.length / (w.length + lostQ) * 100) + "%" : "–", `${w.length} of ${w.length + lostQ} decided`)}${fact("Last quoted", nice(latest(a, "quote_date")) || "Never")}${fact("Last order", nice(latest(w, "po_date")) || "None")}</dl>` +
    (people.length ? "<h3>Contacts</h3>" + table(["Name","Phone"], people) : "") +
    "<h3>Vessels</h3>" + table(["Vessel","#Jobs","#Orders won","Equipment supplied or serviced"], [...ships.values()].map(s => [s.name, s.jobs.length, sar(total(s.jobs.filter(won))), [...new Set(s.jobs.filter(won).flatMap(j => itemsOf(j).map(i => i.equipment)))].join(", ") || "None yet"])) +
    "<h3>Renewals</h3>" + table(["Vessel","Renewal","Due"], renewalsOf(a).map(([j, r]) => [j.vessel, LABEL[r], dueText(j[r])]), "No renewal dates entered.") +
    "<h3>All jobs</h3>" + table(["Job","Vessel","Items","Stage","#Value"], a.map(j => [{ html: `<button data-job="${j.id}">${esc(j.job_no || nice(j.inquiry_date))}</button>` }, j.vessel, itemsOf(j).map(itemText).join(", "), STAGES[j.stage] + (j.lost ? ` (Lost: ${j.lost_reason})` : ""), sar(j.value_sar)]));
}

function stockReport(cover) {
  const t = today(), d = new Date(); d.setFullYear(d.getFullYear() - 1); const from = iso(d);
  repName = "Medad-Bahri-stock-analysis-" + t;
  const goods = repJobs().filter(j => !j.lost), sold = goods.filter(won);
  const isGoods = i => i.equipment !== "Service / survey", usable = i => Number(i.quantity) > 0;
  // Stock is grouped by Equipment. "Others" is split by product, since it covers unrelated items.
  const item = i => { const e = i.equipment.trim(), p = (i.product || "").trim(); return (/^others?$/i.test(e) ? "Others" + (p ? ": " + p : "") : e).replace(/\s+/g, " "); };
  const dateWon = j => j.po_date || j.delivery_date || j.installation_date || j.completed_date || j.invoice_date || j.payment_date;
  const first = sold.map(dateWon).sort()[0], months = first ? Math.max(1, Math.min(12, days(first, t) / 30.4)) : 0;
  const by = new Map();
  for (const j of goods) for (const i of itemsOf(j).filter(x => isGoods(x) && usable(x))) {
    const name = item(i), k = name.toLowerCase(), q = Number(i.quantity);
    const p = by.get(k) || by.set(k, { name, sold: 0, orders: new Set(), installed: 0, owed: 0, quoted: 0 }).get(k);
    if (won(j)) { if (dateWon(j) >= from) { p.sold += q; p.orders.add(j.id); } if (j.installation_date && j.installation_date >= from) p.installed += q; if (j.stage === 2 || j.stage === 3) p.owed += q; }
    else if (j.stage === 1) p.quoted += q;
  }
  const num = n => String(Math.round(n * 10) / 10);
  const rows = [...by.values()].filter(p => p.sold || p.owed || p.quoted).map(p => { const rate = months ? p.sold / months : 0;
    return { ...p, rate, hold: p.owed + Math.ceil(rate * cover - 1e-9), sure: p.orders.size >= 6 && months >= 6 ? "High" : p.orders.size >= 3 && months >= 3 ? "Medium" : "Low" }; }).sort((a,b) => b.hold - a.hold || b.sold - a.sold || a.name.localeCompare(b.name));
  const missing = sold.filter(j => !itemsOf(j).length || itemsOf(j).some(i => isGoods(i) && !usable(i))).length;
  return `<h2>Stock analysis</h2><p class="hint">Medad Bahri. ${esc(repWho())}. Prepared ${nice(t)}. Orders from the last 12 months${months && months < 12 ? `, with ${num(months)} ${num(months) === "1" ? "month" : "months"} of orders so far` : ""}.</p>` +
    (missing ? `<p class="flag">${count(missing, "won job")} with Equipment or Quantity left blank. Those items are not counted here.</p>` : "") +
    table(["Equipment","#Sold","#Installed","#Still to deliver","#In open quotations","#Average per month","#Suggested stock","Confidence"], rows.map(p => [p.name, num(p.sold), num(p.installed), num(p.owed), num(p.quoted), num(p.rate), num(p.hold), p.sure]), "Nothing to show yet. Choose the Equipment and enter the Quantity on each job.") +
    `<p class="hint">Suggested stock is what you still have to deliver plus ${count(cover, "month")} of average sales, rounded up. It doesn't know what is already on your shelves, so subtract that before ordering. Open quotations are shown but not added.</p>
     <p class="hint">Confidence is Low until an item has 3 orders over 3 months, and High from 6 orders over 6 months. Service and survey jobs are left out. Others is listed by its Product / model name.</p>`;
}

function printReport() {
  // Printed from a plain copy, because browsers cut off long pop-ups.
  $("printArea").innerHTML = $("repBody").innerHTML;
  const old = document.title; document.title = repName;   // becomes the suggested PDF file name
  window.addEventListener("afterprint", () => { document.title = old; $("printArea").innerHTML = ""; }, { once: true });
  window.print();
}

function openJob(j) {
  const isNew = !j, newId = crypto.randomUUID(); j = j || { inquiry_date: today(), sales_code: me.sales_code };
  const input = ([name,label,type="text",cls="",list]) => {
    const v = esc(j[name]);
    if (type === "code") return `<label>${label}<select name="${name}" ${admin() ? "" : "disabled"}>${codes.map(c => `<option value="${c.code}" ${c.code===j.sales_code?"selected":""}>${esc(codeName(c.code))}</option>`).join("")}</select></label>`;
    if (typeof list === "function") list = list();
    if (type === "yesno") return `<label>${label}<select name="${name}"><option value=""></option>${[["true","Yes"],["false","No"]].map(([v,t]) => `<option value="${v}" ${String(j[name]) === v ? "selected" : ""}>${t}</option>`).join("")}</select></label>`;
    const attr = type === "step" ? `type="date" max="${today()}"` : type === "number" ? `type="number" min="0" step="any"` : `type="${type}"`;
    return `<label class="${cls}">${label}<input name="${name}" ${attr} value="${v}" ${list ? `list="l_${name}"` : ""}>${list ? `<datalist id="l_${name}">${list.map(x => `<option value="${esc(x)}">`).join("")}</datalist>` : ""}</label>`;
  };
  const itemRow = (i = {}) => `<div class="item"><label>Equipment<select name="it_equipment"><option value="">Choose</option>${[...new Set([...EQUIPMENT, i.equipment].filter(Boolean))].map(x => `<option value="${esc(x)}" ${x === i.equipment ? "selected" : ""}>${esc(x)}</option>`).join("")}</select></label>
    <label>Product / model<input name="it_product" value="${esc(i.product)}"></label><label>Quantity<input name="it_quantity" type="number" min="0" step="any" value="${esc(i.quantity)}"></label>
    ${itemsReady ? `<label>Unit price (SAR)<input name="it_unit_price" type="number" min="0" step="any" value="${esc(i.unit_price)}"></label><button type="button" data-remove aria-label="Remove this item">Remove</button>` : ""}</div>`;
  const f = $("jobForm"); let dirty = false;
  f.innerHTML = `<h2>${isNew ? "New inquiry" : esc(j.client) + ": " + STAGES[j.stage]}</h2>
    ${isNew || $("repDlg").open ? "" : `<button type="button" id="clientBtn">See all business with this client</button>`}
    <p class="hint">The job moves to a stage when you enter that step's date.</p>` +
    Object.entries(FIELDS).map(([g,fs]) => `<fieldset><legend>${g}</legend>${fs.map(input).join("")}${g === "Renewals" ? `<p class="hint full">Each one appears under Reminders ${REMIND.renew} days before its date. Until then it is listed under Later renewals.</p>` : g === "Delivery to payment" ? `<p class="hint full">A reminder appears ${REMIND.pay} days before Payment due by, until you enter the payment date. If you leave it blank, it is set to 30 days after the invoice date.</p>` : ""}</fieldset>` + (g !== "Job" ? "" :
      `<fieldset class="items"><legend>Items</legend><div id="itemRows">${(itemsOf(j).length ? itemsOf(j) : [{}]).map(itemRow).join("")}</div>${itemsReady ? `<div class="itemfoot"><button type="button" id="addItem">Add another item</button><span id="itemSum"></span></div>` : ""}</fieldset>`)).join("") +
    `<fieldset><legend>Outcome</legend><label class="check"><input type="checkbox" name="lost" ${j.lost?"checked":""}> Job lost</label>
     <label>Reason lost<select name="lost_reason"><option value=""></option>${[...new Set([...REASONS, j.lost_reason].filter(Boolean))].map(r => `<option ${r===j.lost_reason?"selected":""}>${esc(r)}</option>`).join("")}</select></label>
     <label class="full">Notes<textarea name="notes" rows="2">${esc(j.notes)}</textarea></label></fieldset>
     ${isNew ? "" : `<details id="hist"><summary>Change history</summary><div>Loading…</div></details>`}
     <p class="err" id="jobErr" role="alert"></p>
     <div class="actions">${!isNew && admin() ? `<button type="button" class="danger" id="delBtn">Delete job</button><span class="grow"></span>` : ""}<button type="button" data-close>Cancel</button><button class="primary">Save job</button></div>`;
  const readItems = () => [...$("itemRows").children].map(r => { const g = n => r.querySelector(`[name=it_${n}]`)?.value.trim() || null, num = n => g(n) === null ? null : Number(g(n));
    return { equipment: g("equipment"), product: g("product"), quantity: num("quantity"), unit_price: num("unit_price") }; }).filter(i => i.equipment || i.product || i.quantity !== null || i.unit_price !== null);
  // With a price on every item, the job value is their total and can't be typed over.
  const addUp = () => { if (!itemsReady) return; const t = itemsTotal(readItems()), v = f.elements.value_sar; v.readOnly = t !== null; if (t !== null) v.value = t;
    $("itemSum").textContent = t !== null ? `Total ${sar(t)}. This sets the job value.` : "Add a unit price to every item to have the job value worked out for you."; };
  f.oninput = () => { dirty = true; addUp(); }; addUp();
  if ($("addItem")) $("addItem").onclick = () => { $("itemRows").insertAdjacentHTML("beforeend", itemRow()); dirty = true; addUp(); $("itemRows").lastElementChild.querySelector("select").focus(); };
  $("itemRows").onclick = e => { const b = e.target.closest("[data-remove]"); if (!b) return; b.parentElement.remove(); if (!$("itemRows").children.length) $("itemRows").innerHTML = itemRow(); dirty = true; addUp(); ($("addItem")).focus(); };
  if ($("clientBtn")) $("clientBtn").onclick = () => { if (dirty) { $("jobErr").textContent = "Save or cancel your changes first."; return; } $("jobDlg").close(); openReport("clients", clientKey(j)); };
  f.onsubmit = async e => {
    e.preventDefault();
    const badEl = [...f.elements].find(x => x.validity?.badInput);
    if (badEl) { $("jobErr").textContent = `${LABEL[badEl.name]} is incomplete or not valid.`; badEl.focus(); return; }
    const rec = {};
    for (const c of FORM_COLS) { const el = f.elements[c]; rec[c] = c === "lost" ? el.checked : el.value.trim() || null; }
    // No always wins. Otherwise a number or date means the supplier PO has been raised.
    if (rec.supplier_po === "false") Object.assign(rec, { supplier_po: false, supplier_po_no: null, supplier_po_date: null });
    else rec.supplier_po = rec.supplier_po === "true" || !!(rec.supplier_po_no || rec.supplier_po_date) ? true : null;
    if (!admin()) delete rec.sales_code;
    if (!rec.lost) rec.lost_reason = null;
    rec.value_sar = rec.value_sar || 0;
    const items = readItems();
    if (itemsReady) rec.items = items; else Object.assign(rec, { equipment: items[0]?.equipment || null, product: items[0]?.product || null, quantity: items[0]?.quantity ?? null });
    const err = checkRec(rec) || itemsProblem(items); if (err) { $("jobErr").textContent = err; return; }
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
    const show = v => v === null || v === "" || Array.isArray(v) && !v.length ? "blank" : Array.isArray(v) ? esc(v.map(i => itemText(i) + (i.unit_price != null ? ` at ${sar(i.unit_price)}` : "")).join(", ")) : esc(v === true ? "yes" : v === false ? "no" : v);
    box.innerHTML = error ? esc(friendly(error)) : data.map(h => `<p><b>${esc(h.changed_by)}</b>, ${esc(new Date(h.changed_at).toLocaleString("en-GB"))}: ${h.action === "insert" ? "created the job" :
      Object.entries(h.changes || {}).filter(([k]) => !(h.changes.items && ["equipment","product","quantity"].includes(k))).map(([k,v]) => k === "stage" ? `Stage ${STAGES[v[0]]} → ${STAGES[v[1]]}` : `${LABEL[k] || esc(k)} ${show(v[0])} → ${show(v[1])}`).join("; ")}</p>`).join("");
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
  const csv = "﻿" + [[...COLS.map(c => LABEL[c]), "Stage"], ...scope().map(j => [...COLS.map(c => c === "items" ? itemsToCell(itemsOf(j)) : j[c]), STAGES[j.stage]])].map(r => r.map(cell).join(",")).join("\r\n");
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
      else if (c === "value_sar" || c === "quantity" || c === "invoice_amount") { v = Number(v.replace(/SAR|[,\s]/gi,"")); if (!(v >= 0)) err = `${LABEL[c]} isn't a number`; }
      else if (c === "supplier_po") { if (/^(yes|y|true|1)$/i.test(v)) v = true; else if (/^(no|n|false|0)$/i.test(v)) v = false; else err = `can't read Supplier PO initiated "${v}"`; }
      else if (c === "lost") { if (/^(lost|yes|y|true|1)$/i.test(v)) v = true; else if (/^(no|n|false|0|won|open|pending|active)$/i.test(v)) v = false; else err = `can't read the outcome "${v}"`; }
      else if (c === "sales_code") { v = v.slice(0,4).toUpperCase(); if (!codes.some(x => x.code === v)) err = `unknown sales code "${v}"`; }
      else if (c === "items") { v = v.split("\n").filter(l => l.trim()).map(l => { const [equipment, product, q, p] = l.split("|").map(x => x.trim()), n = x => x ? Number(x.replace(/SAR|[,\s]/gi, "")) : null;
        if ([n(q), n(p)].some(x => x !== null && !(x >= 0))) err = `can't read the item "${l}"`; return { equipment, product: product || null, quantity: n(q), unit_price: n(p) }; }); err ||= itemsProblem(v); }
      rec[c] = v; });
    const list = rec.items || (rec.equipment || rec.product || rec.quantity != null ? [{ equipment: rec.equipment || "Others", product: rec.product, quantity: rec.quantity, unit_price: null }] : []);
    if (itemsReady) { rec.items = list; delete rec.equipment; delete rec.product; delete rec.quantity; }
    else { delete rec.items; if (list.length > 1) err ||= "has several items, so run 5-upgrade-items.sql in Supabase first"; }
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
  $("fCode").hidden = $("importBtn").hidden = $("tgtBtn").hidden = !admin();
  $("fCode").innerHTML = `<option value="">All sales codes</option>` + codes.map(x => `<option value="${x.code}">${esc(codeName(x.code))}</option>`).join("");
  $("fText").value = ""; $("fMonth").innerHTML = "";
  $("fBasis").innerHTML = STAGE_DATE.map((d,i) => `<option value="${d}">by ${["inquiry","quotation","PO","supplier PO","delivery","installation","completion","invoice","payment"][i]} date</option>`).join("");
  $("app").hidden = false; await load();
}

// Show or hide button on every password box (sign-in and change password)
const EYE = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M1 12s4-7 11-7 11 7 11 7-4 7-11 7S1 12 1 12z"/><circle cx="12" cy="12" r="3"/></svg>';
const EYE_OFF = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M3 3l18 18M10.6 5.1A11 11 0 0 1 12 5c7 0 11 7 11 7a18 18 0 0 1-3.2 4M6.1 6.1A18 18 0 0 0 1 12s4 7 11 7a10.9 10.9 0 0 0 5.9-1.9M9.9 9.9a3 3 0 0 0 4.2 4.2"/></svg>';
function addEyes() {
  for (const box of document.querySelectorAll('input[type=password]')) {
    const wrap = document.createElement("span"); wrap.className = "pwwrap"; box.before(wrap); wrap.append(box);
    const b = document.createElement("button"); b.type = "button"; b.className = "eye"; b.innerHTML = EYE; b.setAttribute("aria-label", "Show password"); b.setAttribute("aria-pressed", "false");
    b.onclick = e => { e.preventDefault(); const show = box.type === "password"; box.type = show ? "text" : "password"; b.innerHTML = show ? EYE_OFF : EYE;
      b.setAttribute("aria-label", show ? "Hide password" : "Show password"); b.setAttribute("aria-pressed", String(show)); box.focus(); };
    box.form?.addEventListener("submit", () => { box.type = "password"; b.innerHTML = EYE; b.setAttribute("aria-pressed", "false"); }, true);
    box.form?.addEventListener("reset", () => { box.type = "password"; b.innerHTML = EYE; b.setAttribute("aria-pressed", "false"); });
    wrap.append(b);
  }
}

function init() {
  addEyes();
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
  $("tgtBtn").onclick = openTargets; $("tgtForm").onsubmit = saveTargets;
  $("overdueBtn").onclick = () => openTasks("overdue"); $("remindBtn").onclick = () => openTasks("remind");
  $("printBtn").onclick = printReport;
  for (const b of document.querySelectorAll("[data-report]")) b.onclick = () => openReport(b.dataset.report);
  $("exportBtn").onclick = exportCsv; $("importBtn").onclick = () => $("file").click();
  $("file").onchange = async e => { const f = e.target.files[0]; if (f) await importCsv(f); e.target.value = ""; };
  for (const id of ["fCode","fMonth"]) $(id).onchange = draw;
  $("fBasis").onchange = () => { $("fMonth").value = ""; draw(); };
  $("fText").oninput = draw;
  document.addEventListener("change", e => { const a = e.target.closest("[data-assign]"); if (a) assign(a); });
  document.addEventListener("click", e => {
    const p = e.target.closest("[data-pick]"), j = e.target.closest("[data-job]");
    const tab = e.target.closest("[data-now]"), cl = e.target.closest("[data-client]");
    const tb = e.target.closest("[data-tab]"), vw = e.target.closest("[data-view]");
    if (tb) { box.tab = +tb.dataset.tab; drawBox(); document.querySelector(`[data-tab="${box.tab}"]`).focus(); }
    if (vw) { view = vw.dataset.view; draw(); }
    if (cl) { $("repPick").value = cl.dataset.client; $("repPick").onchange(); }
    if (p) openBox(p.dataset.pick);
    if (tab) { box.now = !!tab.dataset.now; drawBox(); document.querySelector(`[data-now="${tab.dataset.now}"]`).focus(); }
    if (j) openJob(jobs.find(x => x.id === j.dataset.job));
    if (e.target.closest("[data-close]")) e.target.closest("dialog").close();
  });
  document.addEventListener("visibilitychange", () => { if (!document.hidden && me && !$("app").hidden) load(); });
}
init();
