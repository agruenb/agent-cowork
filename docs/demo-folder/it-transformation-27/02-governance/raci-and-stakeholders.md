# Governance, RACI Matrix & Stakeholder Map

Clear decision rights prevent bottlenecks. All cross-workstream scope changes exceeding **€50,000** or **10 business days** of schedule impact require Steering Committee approval.

---

## Governance & Escalation Structure

```mermaid
graph TD
    EB["Executive Board / CFO & CEO<br/>(Funding & Strategic Scope)"] --> SC["Steering Committee<br/>(Monthly Gate Decisions)"]
    SC --> PMO["Transformation PMO<br/>(Marcus Lindqvist)"]
    PMO --> WS1["Workstream A: Cloud & Infra<br/>(Priya Nair)"]
    PMO --> WS2["Workstream B: Modern Workplace<br/>(Sofia Rossi)"]
    PMO --> WS3["Workstream C: Security & Compliance<br/>(Jonas Weber)"]
    PMO --> WS4["Workstream D: FinOps & Vendors<br/>(Henrik Solberg)"]
```

---

## Program RACI Matrix

> **Legend:** **R** = Responsible · **A** = Accountable · **C** = Consulted · **I** = Informed

| Key Deliverable / Decision | CIO (Sponsor) | Program Director | Cloud Lead | Workplace Lead | CISO | Finance / Procurement | Works Council |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| Program Charter & Budget Envelope | **A** | **R** | C | C | C | C | I |
| Cloud Architecture & Landing Zone | I | **A** | **R** | I | C | I | — |
| App Decommission & Retirement Sign-Off | **A** | **R** | C | C | C | I | I |
| Zero-Trust & NIS2 Security Controls | I | C | C | C | **A / R** | I | C |
| Employee Device & Collaboration Rollout | I | **A** | I | **R** | C | I | **C** |
| Vendor Selection & Contract Awards | **A** | C | C | C | C | **R** | I |
| Monthly Executive RAG Reporting | I | **A / R** | C | C | C | C | I |

---

## Stakeholder Communication Cadence

| Stakeholder Group | Primary Interest | Channel / Forum | Frequency | Owner |
| :--- | :--- | :--- | :--- | :--- |
| **Executive Board** | ROI, risk exposure, major milestones | Board Deck & Live Q&A | Quarterly | Elena Vance |
| **Steering Committee** | Blockers, budget variance, gate sign-offs | Steering Meeting | Monthly | Marcus Lindqvist |
| **Workstream Leads** | Dependencies, sprint delivery, risks | Program Sync | Weekly (Tue 09:30) | Marcus Lindqvist |
| **Works Council** | Employee data privacy, training hours, ergonomics | Joint Consultation | Bi-weekly | Sofia Rossi |
| **Change Champions** | Rollout readiness, user feedback, FAQs | Champions Guild | Bi-weekly | Sofia Rossi |
| **All Employees (2,400)** | What changes for me, training dates, support | Intranet Hub & Town Hall | Monthly | Internal Comms |

---

## Standing Governance Rules

1. **No Silent Red:** Any workstream trending >10% off schedule or budget must flag `AMBER` immediately in the weekly PMO sync — never wait for the monthly Steering Committee.
2. **Written Decisions Only:** Verbal agreements in hallway or chat discussions are non-binding until logged in the [Steering Committee Notes](../04-operations/steering-committee-notes-2026-11.md).
3. **Privacy by Design:** Any workplace telemetry or adoption dashboard must be aggregated at department level (minimum 15 users) to comply with Works Council agreements.
