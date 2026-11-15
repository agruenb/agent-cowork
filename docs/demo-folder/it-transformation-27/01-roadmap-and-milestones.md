# 2026–2027 Roadmap & Milestones

> **Planning Principle:** Deliver value in **quarterly increments**. No "big-bang" cutovers; every migration wave includes a 2-week hypercare window and a validated rollback plan.

---

## Master Program Timeline

```mermaid
gantt
    title IT Transformation 2027 — Master Schedule
    dateFormat  YYYY-MM-DD
    axisFormat  %b %Y

    section Phase 1: Readiness
    Portfolio Discovery & Triage       :done,    p1a, 2026-11-01, 45d
    Vendor RFP & Contract Renegotiation:active,  p1b, 2026-11-15, 60d
    Zero-Trust Identity Blueprint      :         p1c, 2026-12-01, 45d

    section Phase 2: Foundation
    Cloud Landing Zone Build           :         p2a, 2027-01-15, 75d
    Enterprise SSO & MFA Rollout       :         p2b, 2027-02-01, 60d
    Wave 1 Pilot Apps (HR & CRM)       :         p2c, 2027-03-15, 45d

    section Phase 3: Scale
    Modern Workplace Rollout (2,400)   :         p3a, 2027-04-15, 105d
    Wave 2 Core ERP & Finance Apps     :         p3b, 2027-05-01, 90d
    NIS2 & ISO 27001 Pre-Audit         :         p3c, 2027-07-15, 45d

    section Phase 4: Harvest
    Wave 3 Long-Tail Decommission      :         p4a, 2027-08-15, 75d
    Colocation Data Center Exit        :         p4b, 2027-10-01, 60d
    Program Closure & Handover         :milestone, p4c, 2027-12-15, 0d
```

---

## Milestone Tracker

| ID | Milestone | Target Date | Phase | Status | Gate Owner |
| :---: | :--- | :---: | :--- | :--- | :--- |
| `M1` | Program Charter & Budget Approved | 2026-11-12 | Phase 1 | Completed | Elena Vance |
| `M2` | Application Portfolio Rationalization Complete | 2026-12-18 | Phase 1 | In Progress | Marcus Lindqvist |
| `M3` | Cloud Landing Zone & Network Peering Live | 2027-03-31 | Phase 2 | Planned | Priya Nair |
| `M4` | 100% Workforce on Enterprise SSO + MFA | 2027-04-15 | Phase 2 | Planned | Jonas Weber |
| `M5` | Modern Workplace 100% Rollout Complete | 2027-07-31 | Phase 3 | Planned | Sofia Rossi |
| `M6` | External NIS2 / ISO 27001 Audit Passed | 2027-09-15 | Phase 3 | Planned | Jonas Weber |
| `M7` | Legacy Colocation Contract Terminated | 2027-11-30 | Phase 4 | Planned | Priya Nair |
| `M8` | Formal BAU Handover & Program Closure | 2027-12-15 | Phase 4 | Planned | Marcus Lindqvist |

---

## Phase Exit Criteria

### Phase 1: Discovery & Readiness (`Nov 2026 – Jan 2027`)
- [x] Establish Steering Committee cadence and program governance
- [ ] Complete dependency mapping for all 118 in-scope applications
  - [x] Tier-1 business-critical systems (18 apps)
  - [ ] Tier-2 departmental systems (46 apps)
  - [ ] Tier-3 legacy / candidates for retirement (54 apps)
- [ ] Sign master service agreements with primary cloud & workplace vendors

### Phase 2: Core Foundation (`Jan 2027 – Apr 2027`)
1. **Landing Zone Readiness**
   - Automated account provisioning, network segmentation, and centralized logging active.
   - Disaster recovery (DR) failover drill passed with `RPO <= 15 min` and `RTO <= 60 min`.
2. **Identity Cutover**
   - Legacy Active Directory trusts retired for external SaaS apps.
   - Hardware security keys distributed to all privileged administrators.

### Phase 3: Scale & Workplace (`Apr 2027 – Sep 2027`)
- Migrate **Wave 2** workloads (Finance, Supply Chain, Analytics) during scheduled weekend maintenance windows.
- Deliver role-based training across 6 regional offices via the **Change Champion Network**.
- Remediate all high/critical findings from the internal security pre-audit.

### Phase 4: Decommission & Value Harvest (`Sep 2027 – Dec 2027`)
- Power down legacy colocation racks and verify zero active traffic for 14 consecutive days before contract termination.
- Transfer runbooks, SLAs, and FinOps dashboards to steady-state IT Operations.
