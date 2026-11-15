# IT Transformation 2027 — Program Charter

![IT Transformation 2027 Overview](assets/program-overview.svg)

> **Executive Mandate:** Modernize core IT infrastructure, unify identity and security under Zero-Trust principles, and equip all 2,400 employees with a seamless digital workplace by **Q4 2027** — while reducing annual IT run-rate operating costs by **22%**.

---

## Program Metadata

| Attribute | Value |
| :--- | :--- |
| **Program Code** | `IT-TR-2027` |
| **Executive Sponsor** | Elena Vance (Chief Information Officer) |
| **Program Director** | Marcus Lindqvist (VP, Enterprise Transformation) |
| **Planning Horizon** | November 2026 – December 2027 |
| **Total Approved Budget** | €6.40M (CAPEX €3.85M / OPEX €2.55M) |
| **Current Phase** | `Phase 1: Discovery & Readiness` |
| **Overall RAG Status** | **GREEN** (On Track) |

---

## Strategic Objectives & Success Metrics

The program is structured around four measurable outcomes rather than technology-only deliverables:

1. **Resilient Cloud Foundation** — Migrate 85% of on-premise business applications to managed cloud landing zones and retire ~~14 legacy colocation racks~~ (updated to **16 racks** following the Q4 facility audit).
2. **Zero-Trust Security & Compliance** — Achieve 100% Single Sign-On (SSO) and phishing-resistant MFA coverage, ensuring full **NIS2** and **ISO 27001:2022** readiness ahead of the Q3 2027 external audit.
3. **Frictionless Digital Workplace** — Replace fragmented collaboration tools with a unified suite, targeting a **+25 point** improvement in the quarterly Employee Digital Experience Score (eDEX).
4. **Vendor & License Consolidation** — Reduce active SaaS and infrastructure vendors from 74 down to **38 strategic partners**, eliminating duplicate tooling.

### Key Performance Indicators (KPIs)

| KPI | Baseline (Q4 2026) | Target (Q2 2027) | Target (Q4 2027) | Owner |
| :--- | :---: | :---: | :---: | :--- |
| Cloud Workload Adoption | 28% | 55% | **85%** | Cloud Lead |
| Mean Time to Recovery (MTTR) | 4.2 hrs | 1.5 hrs | **< 30 min** | Ops Lead |
| MFA & SSO Coverage | 61% | 92% | **100%** | CISO |
| Active Vendor Count | 74 | 54 | **38** | Procurement |
| Annualized Run-Rate Savings | €0 | €0.65M | **€1.40M** | Finance Partner |

---

## Program Architecture & Value Flow

```mermaid
flowchart LR
    A["1. Discovery &<br/>Portfolio Triage"] --> B["2. Cloud Landing Zone<br/>& Zero-Trust Core"]
    B --> C["3. Application<br/>Migration Waves"]
    B --> D["4. Modern Workplace<br/>& Change Rollout"]
    C --> E["5. Legacy Shutdown<br/>& Cost Harvest"]
    D --> E
```

---

## Program Documentation Index

Navigate the workspace using the links below:

- **Planning & Timeline:** [2026–2027 Roadmap & Milestones](01-roadmap-and-milestones.md)
- **Governance & Risk:**
  - [Governance, RACI Matrix & Stakeholder Map](02-governance/raci-and-stakeholders.md)
  - [Risk, Issue & Compliance Register](02-governance/risk-and-compliance-register.md)
- **Workstream Plans:**
  - [Workstream A: Cloud Migration & Infrastructure](03-workstreams/cloud-and-infrastructure.md)
  - [Workstream B: Modern Workplace & Change Management](03-workstreams/modern-workplace-and-change.md)
- **Operations & Reporting:**
  - [Budget Allocation & Vendor Consolidation](04-operations/budget-and-vendor-plan.md)
  - [Steering Committee Notes — November 2026](04-operations/steering-committee-notes-2026-11.md)

---

## Charter Sign-Off Checklist

- [x] Executive Sponsor alignment on scope and 2027 target state
- [x] Finance sign-off on €6.40M multi-year funding envelope
- [x] Works Council initial briefing completed (`2026-11-06`)
- [ ] Finalize Wave 1 application list with Business Unit Leads *(Due: 2026-11-30)*
- [ ] Publish Change Champion network nominations *(Due: 2026-12-08)*
