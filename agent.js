/* ============================================================
   FlowForge — AI Workflow Automation Agent (demo engine)
   Pipeline: Map -> Detect -> Score -> Spec -> Project ROI
   Deterministic in-browser engine; in production each stage is
   an LLM call with evals + guardrails behind the same contract.
   ============================================================ */
'use strict';

/* ---------------- sample workflows (modelled on real work) ---------------- */
const SAMPLES = {
  support: {
    label: 'Customer support tickets',
    runs: 120, team: 4, cost: 55,
    text: [
      'Agent receives a support ticket in Zendesk and reads it (~2 min)',
      'Looks up the customer\'s orders and subscription in Shopify and Stripe (~8 min)',
      'Searches the help center and past tickets for a similar issue (~10 min)',
      'Drafts a reply and personalizes it for the customer (~12 min)',
      'Waits for a team lead to approve any refund over $100 (wait ~4 hrs)',
      'Sends the reply and sets the ticket status (~2 min)',
      'Copies the resolution summary into Salesforce notes (~5 min)',
      'Tags the ticket and logs the issue category in a spreadsheet (~4 min)'
    ].join('\n')
  },
  sales: {
    label: 'Sales lead follow-up',
    runs: 60, team: 3, cost: 70,
    text: [
      'New lead arrives from the website form into HubSpot (~1 min)',
      'Rep researches the company on LinkedIn and their website (~12 min)',
      'Rep checks whether the company is already a customer in Salesforce (~5 min)',
      'Rep writes a personalized first outreach email (~15 min)',
      'Rep waits for a reply and checks the inbox twice a day (wait ~2 days)',
      'Rep logs the call notes into HubSpot after the discovery call (~8 min)',
      'Rep copies the notes into a forecast spreadsheet (~6 min)',
      'Manager reviews the pipeline spreadsheet and asks for updates in Slack (~10 min)'
    ].join('\n')
  },
  finance: {
    label: 'Invoice processing',
    runs: 200, team: 2, cost: 50,
    text: [
      'Vendor invoice arrives by email as a PDF attachment (~1 min)',
      'AP clerk downloads the PDF and renames it to the filing convention (~3 min)',
      'Clerk manually types vendor, amount, date and PO number into NetSuite (~9 min)',
      'Clerk checks the PO in a spreadsheet to confirm the amount matches (~6 min)',
      'Clerk emails the budget owner for approval (wait ~1 day)',
      'Clerk re-checks NetSuite for the approval and schedules payment (~4 min)',
      'Clerk files the PDF in the shared drive folder (~3 min)',
      'At month end, clerk exports a report and reconciles totals in Excel (~35 min)'
    ].join('\n')
  },
  onboarding: {
    label: 'Employee onboarding',
    runs: 8, team: 2, cost: 60,
    text: [
      'HR receives the signed offer and starts a tracker spreadsheet row (~6 min)',
      'HR emails IT to request laptop and accounts (wait ~1 day)',
      'IT creates accounts in Google Workspace, Slack and Okta one by one (~25 min)',
      'HR copies new-hire details into the HRIS by hand (~12 min)',
      'HR sends the welcome email and first-week schedule (~10 min)',
      'Manager fills in a buddy and onboarding plan in a doc (~15 min)',
      'HR chases missing forms and signatures over email (~14 min)',
      'HR compiles a day-30 check-in summary for the manager (~18 min)'
    ].join('\n')
  }
};

/* ---------------- step classification ---------------- */
const CATEGORIES = [
  { id: 'triage',    label: 'Intake & triage',      minutes: 4,  re: /(receive|arrives|intake|new (lead|ticket|request)|opens? (a |the )?(ticket|case))/i },
  { id: 'lookup',    label: 'Lookup & research',    minutes: 8,  re: /(look ?up|looks? (up|into)|search|research|find|check(s|ing)? (whether|the|in)|review(s|ing)? (the )?(past|history|record)|context)/i },
  { id: 'dataentry', label: 'Manual data entry',    minutes: 8,  re: /(manually|types?|re-?key|enters? (data|the)|data entry|fills? in|by hand)/i },
  { id: 'copy',      label: 'Copy between systems', minutes: 6,  re: /(cop(y|ies)|paste|transfer|move(s)? (the )?(data|notes)|sync|export|download|rename|file(s|d)? (the|it)|uploads?)/i },
  { id: 'draft',     label: 'Drafting & writing',   minutes: 13, re: /(draft|write|writes|compose|personaliz|respond|reply|answers?)/i },
  { id: 'approval',  label: 'Approval & waiting',   minutes: 5,  re: /(approv|sign-?off|review(s)? (and|for) approv)/i },
  { id: 'wait',      label: 'Waiting / chasing',    minutes: 6,  re: /(wait|chase|follow ?up|remind|checks? the inbox|pending)/i },
  { id: 'report',    label: 'Reporting & logging',  minutes: 12, re: /(log(s|ged)?|report|reconcil|summar|status update|compiles?|tags? (the|and)|categor)/i },
  { id: 'schedule',  label: 'Scheduling & admin',   minutes: 9,  re: /(schedul|book|calendar|creates? accounts|request(s)? (a |the )?(laptop|access))/i },
  { id: 'comms',     label: 'Communication',        minutes: 8,  re: /(email|slack|message|send(s)? (the|a)|notif|asks? for)/i },
  { id: 'review',    label: 'Human review',         minutes: 10, re: /(review|verif|validat|inspect|audit|quality)/i },
  { id: 'work',      label: 'Core work',            minutes: 12, re: /.*/ }
];
const TOOLS = ['zendesk','shopify','stripe','salesforce','hubspot','netsuite','excel','spreadsheet',
  'google sheets','slack','gmail','outlook','email','jira','okta','google workspace','linkedin',
  'notion','drive','shared drive','hris','workday','asana','monday','intercom','freshdesk','quickbooks','sap','confluence'];
const WAIT_RE = /wait\s*~?\s*(\d+(?:\.\d+)?)\s*(hrs?|hours?|days?|mins?|minutes?)/i;
const TIME_RE = /\(?\s*~?\s*(\d+(?:\.\d+)?)\s*(min|mins|minute|minutes|hr|hrs|hour|hours)\s*\)?/i;

function parseSteps(text) {
  let raw = text.split(/\n|→|->|;/).map(s => s.trim()).filter(s => s.length > 2);
  if (raw.length < 2) raw = text.split(/(?<=[.!])\s+/).map(s => s.trim()).filter(s => s.length > 2);
  return raw.map((line, i) => {
    const waitM = line.match(WAIT_RE);
    const timeM = line.match(TIME_RE);
    const cat = CATEGORIES.find(c => c.re.test(line)) || CATEGORIES[CATEGORIES.length - 1];
    let minutes = cat.minutes;
    if (timeM && !waitM) {
      const v = parseFloat(timeM[1]);
      minutes = /h/i.test(timeM[2]) ? v * 60 : v;
    }
    const tools = TOOLS.filter(t => line.toLowerCase().includes(t));
    const flags = [];
    if (waitM) flags.push({ kind: 'bad', text: `⏳ waits ~${waitM[1]} ${waitM[2]} elapsed` });
    if (cat.id === 'copy' || cat.id === 'dataentry') flags.push({ kind: 'bad', text: '✋ manual data movement' });
    if (cat.id === 'draft') flags.push({ kind: 'warn', text: '✍️ drafting — copilot candidate' });
    if (cat.id === 'lookup') flags.push({ kind: 'warn', text: '🔎 lookup — RAG candidate' });
    if (cat.id === 'approval') flags.push({ kind: 'warn', text: '🧑‍⚖️ human approval gate' });
    if (tools.length) flags.push({ kind: '', text: '🔧 ' + tools.join(', ') });
    return { n: i + 1, text: line.replace(/\s*\(?\s*~?\d+(?:\.\d+)?\s*(?:min|mins|minute|minutes|hr|hrs|hour|hours)\s*\)?/gi, '').trim() || line,
             category: cat, minutes: Math.round(minutes), tools, flags,
             isWait: !!waitM, waitText: waitM ? `~${waitM[1]} ${waitM[2]}` : null };
  });
}

/* ---------------- opportunity generation ---------------- */
/* Each pattern: which step categories trigger it, savings rate, build effort base. */
const PATTERNS = [
  { id: 'sync', title: 'System-to-system data sync', kind: 'Automation', cats: ['copy', 'dataentry'], save: 0.85, effort: 3,
    why: 'People are acting as the integration layer between systems — re-typing and copy-pasting data that software should move.',
    build: ['Trigger on the source event (new record, status change, form submit)', 'Map fields once, validate required fields and formats', 'Write to the destination system via API, with dedupe keys', 'Log every transfer; failed records go to a review queue, never silent drops'],
    guardrails: ['Never overwrite a human-entered value without a diff view', 'Idempotency keys on every write', 'Daily reconciliation report between source and destination'],
    evals: 'Replay 200 historical transfers; require 100% field-level match before go-live, then sample 5% weekly.',
    metric: 'Manual transfers per week → near zero; transfer error rate < 0.5%' },
  { id: 'triage', title: 'Intake triage & routing agent', kind: 'Agent', cats: ['triage'], save: 0.70, effort: 4,
    why: 'Every item is read and routed by a person before any real work starts — a classification task agents are reliably good at.',
    build: ['Read each incoming item (ticket, lead, request) on arrival', 'Classify category, urgency and sentiment; extract key fields', 'Route to the right queue/owner and set priority', 'Attach a one-line summary and suggested next action'],
    guardrails: ['Low-confidence items (< 0.7) go to a human triage queue', 'Never auto-close or auto-reject anything', 'VIP / sensitive senders always route to a human'],
    evals: 'Golden set of 300 hand-labelled items; require ≥ 92% routing accuracy and 0 critical misroutes before launch.',
    metric: 'Time-to-first-assignment; % routed correctly without human touch' },
  { id: 'rag', title: 'Knowledge retrieval (RAG) assistant', kind: 'Agent', cats: ['lookup'], save: 0.65, effort: 5,
    why: 'People burn minutes hunting through docs, past cases and systems for answers that already exist somewhere.',
    build: ['Index the help center, past resolutions and internal docs into a vector store', 'Retrieve the top matching passages with citations for each question', 'Draft the found answer with sources linked, ready to use', 'Refresh the index nightly; flag stale or conflicting docs'],
    guardrails: ['Answers must cite sources — no citation, no answer', 'Confidence gate: below threshold, show "not found" instead of guessing', 'PII redaction on indexed content'],
    evals: 'RAGAS-style scoring on 150 real questions: faithfulness ≥ 0.9, answer relevance ≥ 0.85, checked weekly.',
    metric: 'Lookup time per item; % of lookups resolved without leaving the workspace' },
  { id: 'copilot', title: 'Draft-and-review copilot', kind: 'Copilot', cats: ['draft'], save: 0.60, effort: 4,
    why: 'Skilled people spend their time producing first drafts from scratch — the slowest, most automatable part of writing work.',
    build: ['Generate a first draft from the item context + retrieved knowledge', 'Match tone with 3–5 approved examples of the team\'s best work', 'Present the draft in-place for one-click edit and send', 'Learn from edits: log every human change as training signal'],
    guardrails: ['A human always reviews and sends — the copilot never sends', 'Banned-phrase and policy checker runs before the draft is shown', 'Customer-facing claims must trace to a source'],
    evals: 'Track edit distance: target < 30% of the draft changed by humans; sample 20 drafts/week for quality review.',
    metric: 'Drafting time per item; % of drafts sent with minor edits only' },
  { id: 'approval', title: 'Approval routing with smart escalation', kind: 'Automation', cats: ['approval', 'wait'], save: 0.50, effort: 3,
    why: 'Work sits idle waiting for approvals and follow-ups — the labor is small but the elapsed delay kills cycle time.',
    build: ['Detect items waiting on approval and who owns the decision', 'Send the approver a one-click approve/reject message with full context', 'Auto-remind on a schedule; escalate to a delegate after the SLA', 'Auto-approve low-risk items under a clear threshold, with an audit trail'],
    guardrails: ['Thresholds and delegates are set by a human admin, never by the agent', 'Every auto-approval is logged and reversible', 'No reminder spam: max 3 nudges, then escalate'],
    evals: 'Shadow mode for 2 weeks comparing agent decisions to human ones; require 100% agreement on auto-approvals.',
    metric: 'Average approval wait time; % of items approved inside SLA' },
  { id: 'report', title: 'Auto-reporting & logging agent', kind: 'Agent', cats: ['report'], save: 0.80, effort: 4,
    why: 'End-of-day and end-of-month reporting is copy, paste and arithmetic — high effort, zero judgment, perfect for an agent.',
    build: ['Pull the period\'s data from the source systems automatically', 'Compute the standard metrics and compare to last period', 'Generate the summary narrative and flag anomalies', 'Post the report to the team channel and file it'],
    guardrails: ['Numbers are computed by code, never generated by the model', 'Anomalies above a set threshold require human sign-off before posting', 'Source data snapshot kept with every report for audit'],
    evals: 'Reconcile agent totals against hand-built reports for 3 cycles; require exact matches on all headline figures.',
    metric: 'Hours spent on reporting per month; report error corrections' },
  { id: 'sched', title: 'Scheduling & provisioning automation', kind: 'Automation', cats: ['schedule'], save: 0.75, effort: 5,
    why: 'Creating accounts, booking and requesting equipment is a checklist executed by hand across many systems.',
    build: ['Trigger from the source event (signed offer, new deal, new ticket type)', 'Run the provisioning checklist across systems via APIs', 'Track each item to completion and chase blockers automatically', 'Produce a single status view for the coordinator'],
    guardrails: ['Access is provisioned at the least-privilege template for the role', 'A human confirms before any privileged access is granted', 'Full audit log of every account and permission created'],
    evals: 'Dry-run mode against a test tenant; verify all 100% of checklist items before production access.',
    metric: 'Provisioning lead time; % of setups complete before day one' }
];

function generateOpportunities(steps, ctx) {
  const opps = [];
  for (const p of PATTERNS) {
    const matched = steps.filter(s => p.cats.includes(s.category.id));
    if (!matched.length) continue;
    const baseMinutes = matched.reduce((a, s) => a + s.minutes, 0);
    const savedPerRun = baseMinutes * p.save;
    const hoursWeek = (savedPerRun * ctx.runs) / 60;
    if (hoursWeek < 0.15) continue;
    const toolCount = new Set(matched.flatMap(s => s.tools)).size;
    const effort = Math.min(10, Math.max(2, p.effort + Math.max(0, toolCount - 1)));
    const impact = Math.min(10, Math.max(2, Math.round(2 + Math.log2(1 + hoursWeek) * 2.2)));
    const confidence = Math.round((0.72 + Math.min(0.2, matched.length * 0.04)) * 100);
    opps.push({
      pattern: p, steps: matched.map(s => s.n), baseMinutes, savedPerRun,
      hoursWeek, dollarsYear: hoursWeek * ctx.cost * 52,
      impact, effort, confidence,
      priority: Math.round((impact * 1.6 - effort) * 10) / 10,
      buildHours: Math.round(effort * 9)
    });
  }
  return opps.sort((a, b) => b.priority - a.priority);
}

function quadrantOf(o) {
  if (o.impact >= 6 && o.effort <= 5) return { id: 'quick', label: 'Quick win' };
  if (o.impact >= 6) return { id: 'strategic', label: 'Strategic bet' };
  if (o.effort <= 5) return { id: 'fill', label: 'Fill-in' };
  return { id: 'avoid', label: 'Not yet' };
}

/* ---------------- formatting ---------------- */
const $ = s => document.querySelector(s);
const fmt$ = n => '$' + Math.round(n).toLocaleString('en-US');
const fmtH = n => (Math.round(n * 10) / 10).toLocaleString('en-US');
const esc = s => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const sleep = ms => new Promise(r => setTimeout(r, ms));

/* ---------------- samples ---------------- */
document.querySelectorAll('[data-sample]').forEach(btn => {
  btn.addEventListener('click', () => {
    const s = SAMPLES[btn.dataset.sample];
    $('#workflowInput').value = s.text;
    $('#runsPerWeek').value = s.runs;
    $('#teamSize').value = s.team;
    $('#hourlyCost').value = s.cost;
    $('#runError').hidden = true;
  });
});

/* ---------------- pipeline run ---------------- */
const STAGES = [
  { id: 'map',     label: 'Map the workflow',        detail: 'parsing steps, tools & times' },
  { id: 'detect',  label: 'Detect bottlenecks',      detail: 'handoffs, waits, manual data movement' },
  { id: 'score',   label: 'Score opportunities',     detail: 'impact × effort, savings model' },
  { id: 'spec',    label: 'Draft buildable specs',   detail: 'guardrails, evals, success metrics' },
  { id: 'roi',     label: 'Project ROI vs. baseline', detail: 'hours, dollars, payback' }
];
let lastRun = null;

async function runAgent() {
  const text = $('#workflowInput').value.trim();
  const err = $('#runError');
  if (text.length < 30) {
    err.textContent = 'Give me a little more to work with — paste at least a few steps of the workflow (or pick a sample above).';
    err.hidden = false; return;
  }
  err.hidden = true;
  const ctx = {
    runs: Math.max(1, +$('#runsPerWeek').value || 1),
    team: Math.max(1, +$('#teamSize').value || 1),
    cost: Math.max(1, +$('#hourlyCost').value || 1)
  };
  const btn = $('#runBtn');
  btn.disabled = true; btn.textContent = '⏳ Agent is working…';

  /* stage list UI */
  const pipe = $('#pipeline'); pipe.hidden = false;
  const list = $('#stageList'); list.innerHTML = '';
  const stageEls = STAGES.map(st => {
    const li = document.createElement('li');
    li.innerHTML = `<span class="st-ic">○</span><span>${st.label} <span style="color:var(--muted2)">— ${st.detail}</span></span><span class="st-ms"></span>`;
    list.appendChild(li); return li;
  });

  const runId = 'run_' + Math.random().toString(36).slice(2, 9);
  const t0 = performance.now();
  const log = [`<span class="lg-h">FlowForge run ${runId}</span> · mode: deterministic demo engine · input: ${text.split(/\n/).length} lines`];
  const stageMs = [];
  let steps = [], opps = [];

  for (let i = 0; i < STAGES.length; i++) {
    const li = stageEls[i];
    li.classList.add('active');
    li.querySelector('.st-ic').innerHTML = '<span class="spin">◌</span>';
    const s0 = performance.now();
    await sleep(420 + Math.random() * 380);
    if (STAGES[i].id === 'map') {
      steps = parseSteps(text);
      log.push(`map: parsed <span class="lg-ok">${steps.length} steps</span>, ${new Set(steps.flatMap(s => s.tools)).size} tools detected`);
    }
    if (STAGES[i].id === 'detect') {
      const waits = steps.filter(s => s.isWait).length;
      const manual = steps.filter(s => ['copy', 'dataentry'].includes(s.category.id)).length;
      log.push(`detect: ${waits} wait/approval bottleneck(s), ${manual} manual data-movement step(s), ${steps.filter(s => s.category.id === 'draft').length} drafting step(s)`);
    }
    if (STAGES[i].id === 'score') {
      opps = generateOpportunities(steps, ctx);
      log.push(`score: <span class="lg-ok">${opps.length} opportunities</span> generated and ranked by impact × effort`);
    }
    if (STAGES[i].id === 'spec') {
      log.push(`spec: guardrails + eval plan attached to all ${opps.length} specs (human-in-the-loop by default)`);
    }
    if (STAGES[i].id === 'roi') {
      const saved = opps.reduce((a, o) => a + o.hoursWeek, 0);
      log.push(`roi: projected savings <span class="lg-ok">${fmtH(saved)} hrs/week</span> at ${fmt$(ctx.cost)}/hr loaded, ${ctx.runs} runs/week`);
    }
    const ms = Math.round(performance.now() - s0);
    stageMs.push(ms);
    li.classList.remove('active'); li.classList.add('done');
    li.querySelector('.st-ic').textContent = '✓';
    li.querySelector('.st-ms').textContent = ms + ' ms';
  }
  const totalMs = Math.round(performance.now() - t0);
  log.push(`done in ${totalMs} ms · est. tokens (production LLM mode): ~${(text.length / 4 + opps.length * 850).toFixed(0)} · guardrail check: no step auto-executes anything — output is a plan for human approval`);

  lastRun = { runId, ctx, steps, opps, log, totalMs, when: new Date().toISOString(),
              name: text.split('\n')[0].slice(0, 60) };
  renderReport(lastRun);
  btn.disabled = false; btn.innerHTML = '▶ &nbsp;Run the agent';
}

/* ---------------- rendering ---------------- */
function renderReport(r) {
  $('#emptyState').hidden = true;
  $('#report').hidden = false;
  const { steps, opps, ctx } = r;
  const baseMinPerRun = steps.reduce((a, s) => a + s.minutes, 0);
  const baseHrsWeek = baseMinPerRun * ctx.runs / 60;
  const savedHrsWeek = opps.reduce((a, o) => a + o.hoursWeek, 0);
  const savedYear = opps.reduce((a, o) => a + o.dollarsYear, 0);
  const buildHours = opps.reduce((a, o) => a + o.buildHours, 0);
  const paybackWeeks = savedHrsWeek > 0 ? Math.max(1, Math.round(buildHours / savedHrsWeek)) : '—';
  const coverage = baseHrsWeek > 0 ? Math.min(95, Math.round(savedHrsWeek / baseHrsWeek * 100)) : 0;

  $('#kpis').innerHTML = `
    <div class="kpi"><div class="k-label">Baseline labor</div><div class="k-value">${fmtH(baseHrsWeek)} hrs/wk</div><div class="k-sub">${baseMinPerRun} min per run × ${ctx.runs} runs — work a ${ctx.team}-person team does by hand today</div></div>
    <div class="kpi"><div class="k-label">Projected savings</div><div class="k-value">${fmtH(savedHrsWeek)} hrs/wk</div><div class="k-sub">${coverage}% of the workflow's labor is automatable</div></div>
    <div class="kpi"><div class="k-label">Value of time saved</div><div class="k-value">${fmt$(savedYear)}/yr</div><div class="k-sub">at ${fmt$(ctx.cost)}/hr loaded cost</div></div>
    <div class="kpi"><div class="k-label">Payback</div><div class="k-value">${paybackWeeks} wks</div><div class="k-sub">~${buildHours} build hours across ${opps.length} specs</div></div>`;

  /* step map */
  const waitCount = steps.filter(s => s.isWait).length;
  $('#mapSummary').textContent = `${steps.length} steps · ${baseMinPerRun} min of labor per run${waitCount ? ` · ${waitCount} wait bottleneck(s)` : ''}`;
  $('#stepMap').innerHTML = steps.map(s => `
    <div class="step-row">
      <div class="step-num">${s.n}</div>
      <div class="step-main">
        <div class="step-text">${esc(s.text)}</div>
        <div class="step-meta">
          <span class="tag cat">${s.category.label}</span>
          ${s.flags.map(f => `<span class="tag ${f.kind}">${f.text}</span>`).join('')}
        </div>
      </div>
      <div class="step-time">${s.minutes} min</div>
    </div>`).join('');

  /* quadrant (SVG) */
  $('#quadrant').innerHTML = quadrantSVG(opps);

  /* ROI table */
  const rows = opps.map(o => `
    <tr><td>${esc(o.pattern.title)}</td><td>${fmtH(o.baseMinutes * ctx.runs / 60)}</td>
        <td class="pos">−${fmtH(o.hoursWeek)}</td><td class="pos">${fmt$(o.dollarsYear)}</td></tr>`).join('');
  $('#roiTable').innerHTML = `
    <table>
      <tr><th>Opportunity</th><th>Baseline hrs/wk</th><th>Saved hrs/wk</th><th>Value / yr</th></tr>
      ${rows || '<tr><td colspan="4">No automatable patterns found in this workflow.</td></tr>'}
      <tr class="total"><td>Total</td><td>${fmtH(baseHrsWeek)}</td><td class="pos">−${fmtH(savedHrsWeek)}</td><td class="pos">${fmt$(savedYear)}</td></tr>
    </table>
    <p style="font-size:12px;color:var(--muted2);line-height:1.6;margin:10px 0 0">
      Method: each step is timed, matched to an automation pattern with a conservative savings rate
      (50–85% of that step's labor), and valued at your loaded hourly cost. Elapsed wait time is
      reported as a bottleneck but never counted as labor saved.</p>`;

  /* opportunity cards */
  $('#opportunities').innerHTML = opps.length ? opps.map((o, i) => {
    const q = quadrantOf(o);
    return `
    <div class="opp" data-opp="${i}">
      <div class="opp-top">
        <div class="opp-rank">${i + 1}</div>
        <div class="opp-head">
          <div class="opp-title">${esc(o.pattern.title)} <span class="tag ${q.id === 'quick' ? 'good' : q.id === 'avoid' ? 'bad' : 'warn'}">${q.label}</span> <span class="tag cat">${o.pattern.kind}</span></div>
          <div class="opp-why">${o.pattern.why}</div>
          <div class="opp-why" style="margin-top:6px">
            <span class="opp-scores"><span>Impact <span class="score-bar"><i style="width:${o.impact * 10}%"></i></span><b>${o.impact}/10</b></span>
            <span>Effort <span class="score-bar"><i style="width:${o.effort * 10}%"></i></span><b>${o.effort}/10</b></span>
            <span>Confidence <b>${o.confidence}%</b></span>
            <span>Covers step${o.steps.length > 1 ? 's' : ''} <b>${o.steps.join(', ')}</b></span></span>
          </div>
        </div>
        <div class="opp-save">${fmtH(o.hoursWeek)} hrs/wk<small>${fmt$(o.dollarsYear)}/yr value</small></div>
      </div>
      <div class="opp-spec">
        <div class="spec-grid">
          <div><h4>How the agent works</h4><ul>${o.pattern.build.map(b => `<li>${b}</li>`).join('')}</ul></div>
          <div><h4>Guardrails</h4><ul>${o.pattern.guardrails.map(g => `<li>${g}</li>`).join('')}</ul></div>
          <div><h4>Eval plan</h4><p>${o.pattern.evals}</p></div>
          <div><h4>Success metric &amp; ownership</h4><p>${o.pattern.metric}</p>
               <p style="margin-top:6px">Suggested owner: workflow lead, with the AI team on call for the first 30 days. Est. build: ~${o.buildHours} hrs.</p></div>
        </div>
      </div>
      <div class="expand-hint">Click to ${'expand'} the full spec ▾</div>
    </div>`;
  }).join('') : '<p style="color:var(--muted)">No strong automation patterns found — this workflow may already be lean, or the steps need more detail (tools, times, handoffs).</p>';

  document.querySelectorAll('.opp').forEach(card => {
    card.addEventListener('click', () => card.classList.toggle('open'));
  });

  $('#runLog').innerHTML = r.log.join('\n');
  renderPortfolio();
  $('#report').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function quadrantSVG(opps) {
  const W = 460, H = 340, pad = 38;
  const x = e => pad + (e / 10) * (W - pad - 14);
  const y = i => H - pad - (i / 10) * (H - pad - 14);
  const colors = { quick: '#34d399', strategic: '#7c5cff', fill: '#22d3ee', avoid: '#5b6b82' };
  const dots = opps.map((o, i) => {
    const q = quadrantOf(o);
    return `<g>
      <circle cx="${x(o.effort)}" cy="${y(o.impact)}" r="13" fill="${colors[q.id]}" fill-opacity="0.9"/>
      <text x="${x(o.effort)}" y="${y(o.impact) + 4}" text-anchor="middle" font-size="11" font-weight="700" fill="#0b1120">${i + 1}</text>
    </g>`;
  }).join('');
  return `<svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto" role="img" aria-label="Impact versus effort chart">
    <rect x="${pad}" y="10" width="${W - pad - 14}" height="${H - pad - 10}" rx="10" fill="rgba(255,255,255,0.03)" stroke="rgba(255,255,255,0.09)"/>
    <line x1="${x(5.5)}" y1="10" x2="${x(5.5)}" y2="${H - pad}" stroke="rgba(255,255,255,0.12)" stroke-dasharray="4 4"/>
    <line x1="${pad}" y1="${y(5.5)}" x2="${W - 14}" y2="${y(5.5)}" stroke="rgba(255,255,255,0.12)" stroke-dasharray="4 4"/>
    <text x="${x(2.6)}" y="${y(9.3)}" font-size="11" fill="#34d399" font-weight="700">QUICK WINS</text>
    <text x="${x(6.1)}" y="${y(9.3)}" font-size="11" fill="#b7a8ff" font-weight="700">STRATEGIC</text>
    <text x="${x(2.6)}" y="${y(0.6)}" font-size="11" fill="#22d3ee" font-weight="700">FILL-INS</text>
    <text x="${x(6.1)}" y="${y(0.6)}" font-size="11" fill="#6b7a90" font-weight="700">NOT YET</text>
    ${dots}
    <text x="${(W) / 2}" y="${H - 8}" text-anchor="middle" font-size="11" fill="#9aa7bd">Effort →</text>
    <text x="12" y="${H / 2}" text-anchor="middle" font-size="11" fill="#9aa7bd" transform="rotate(-90 12 ${H / 2})">Impact →</text>
  </svg>`;
}

/* ---------------- portfolio (localStorage) ---------------- */
const PKEY = 'flowforge.portfolio.v1';
function loadPortfolio() { try { return JSON.parse(localStorage.getItem(PKEY)) || []; } catch { return []; } }
function renderPortfolio() {
  const items = loadPortfolio();
  const panel = $('#portfolioPanel');
  if (!items.length) { panel.hidden = true; return; }
  panel.hidden = false;
  const totH = items.reduce((a, p) => a + p.savedHrsWeek, 0);
  const tot$ = items.reduce((a, p) => a + p.savedYear, 0);
  $('#portfolio').innerHTML = `
    <div class="port-total">
      <div class="pt"><b>${items.length}</b><span>workflows analyzed</span></div>
      <div class="pt"><b>${fmtH(totH)} hrs/wk</b><span>total projected savings</span></div>
      <div class="pt"><b>${fmt$(tot$)}/yr</b><span>total value identified</span></div>
    </div>
    ${items.map(p => `<div class="port-row"><div><span class="pr-name">${esc(p.name)}</span> <span class="pr-meta">· ${p.opps} specs · ${new Date(p.when).toLocaleDateString()}</span></div><span class="pr-save">${fmtH(p.savedHrsWeek)} hrs/wk · ${fmt$(p.savedYear)}/yr</span></div>`).join('')}`;
}
$('#saveRunBtn').addEventListener('click', () => {
  if (!lastRun) return;
  const items = loadPortfolio();
  items.push({
    name: lastRun.name || 'Workflow', when: lastRun.when, opps: lastRun.opps.length,
    savedHrsWeek: Math.round(lastRun.opps.reduce((a, o) => a + o.hoursWeek, 0) * 10) / 10,
    savedYear: Math.round(lastRun.opps.reduce((a, o) => a + o.dollarsYear, 0))
  });
  localStorage.setItem(PKEY, JSON.stringify(items));
  $('#saveMsg').textContent = '✓ Saved — see the portfolio below.';
  renderPortfolio();
});
$('#runBtn').addEventListener('click', runAgent);
renderPortfolio();
