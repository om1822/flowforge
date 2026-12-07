# FlowForge — AI Workflow Automation Agent

**Live demo:** https://flowforge-omlakhia.vercel.app _(placeholder — replaced with the deployed URL at launch)_

FlowForge does the first two weeks of an AI automation team's job in about three seconds:
give it a business workflow in plain language and it returns an **automation plan with ROI**.

Built by **Om Lakhia** — AI Engineer (LLM, RAG & agentic AI systems), UnitedHealth Group.

## What it does

1. **Maps the workflow** — parses free-text steps, classifies each one (intake, lookup,
   drafting, copy-paste, approvals, reporting…), detects the tools involved, and times it.
2. **Detects bottlenecks** — flags wait/approval stalls, manual data movement between
   systems, and repetitive drafting or lookup work.
3. **Scores opportunities** — matches steps to seven automation patterns (triage agent,
   RAG knowledge assistant, draft-and-review copilot, system sync, approval routing,
   auto-reporting, provisioning) and ranks them on an impact × effort quadrant.
4. **Writes buildable specs** — every opportunity ships with how the agent works, its
   **guardrails** (human-in-the-loop by default), an **eval plan** (golden sets, accuracy
   bars, shadow mode), a **success metric**, and a suggested owner.
5. **Projects ROI against the baseline** — hours and dollars saved per week/year, build
   cost, and payback period. Elapsed wait time is reported as a bottleneck but never
   counted as labor saved — no inflated numbers.
6. **Keeps a portfolio** — saved plans roll up into a portfolio view: total hours and
   dollars identified across every workflow analyzed. That's how impact gets *proven*
   over time instead of claimed once.

## Why it's built this way

- **Evals and guardrails are part of the output, not an afterthought.** Every spec
  includes the test you run before go-live and the rule that keeps a human in charge.
- **The math is transparent.** Savings rates are conservative (50–85% of a step's labor,
  depending on the pattern), every figure traces to a step time × volume × loaded cost,
  and the method is printed on the report.
- **Demo mode is honest.** The hosted demo runs a deterministic analysis engine in the
  browser, so it needs no API key and never sends data anywhere. In production, each
  pipeline stage is an LLM call (planner → bottleneck critic → spec writer) behind the
  same output contract, with per-step latency/token/cost tracing — the run log panel
  shows the shape of that observability today.

## Run it locally

No build step, no dependencies:

```bash
python3 -m http.server 8080
# open http://localhost:8080
```

## Files

- `index.html` — page structure
- `styles.css` — UI (dark, responsive, no framework)
- `agent.js` — the agent: parser, classifier, bottleneck detection, opportunity
  patterns, scoring, ROI model, quadrant chart, portfolio

## Roadmap (production version)

- LLM planner stage (GPT-4o / Claude) with structured outputs replacing heuristics
- Connectors: read real workflows from Zendesk, Salesforce, HubSpot, NetSuite
- Live-workflow health: monitor deployed automations for quality drift and cost,
  retire what stops earning its keep
- Team rollout kit: per-spec stakeholder one-pagers and training checklists
