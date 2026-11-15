# Risk, Issue & Compliance Register

This register tracks active program risks, retired risks, and mandatory regulatory controls across **GDPR**, **ISO 27001:2022**, and **NIS2**.

---

## Risk Scoring Matrix

| Likelihood \ Impact | Low (1) | Medium (2) | High (3) | Critical (4) |
| :--- | :---: | :---: | :---: | :---: |
| **High (3)** | 3 (Low) | 6 (Medium) | 9 (High) | 12 (Critical) |
| **Medium (2)** | 2 (Low) | 4 (Medium) | 6 (Medium) | 8 (High) |
| **Low (1)** | 1 (Low) | 2 (Low) | 3 (Low) | 4 (Medium) |

---

## Active Risk Register

| ID | Risk Title | Category | L | I | Score | Owner | Target Mitigation Date |
| :---: | :--- | :--- | :---: | :---: | :---: | :--- | :---: |
| `R-01` | Legacy ERP database lacks documented schema & vendor support | Technical | 3 | 4 | **12 (Critical)** | Priya Nair | 2027-01-31 |
| `R-02` | Colocation exit delayed past notice deadline (auto-renewal penalty) | Commercial | 2 | 4 | **8 (High)** | Henrik Solberg | 2027-06-30 |
| `R-03` | Change fatigue among regional sales teams during Q2 rollout | People | 3 | 3 | **9 (High)** | Sofia Rossi | 2027-04-01 |
| `R-04` | Identity cutover disrupts legacy B2B partner API integrations | Security | 2 | 3 | **6 (Medium)** | Jonas Weber | 2027-03-15 |
| ~~`R-05`~~ | ~~Cloud provider regional capacity shortage for GPU analytics~~ | ~~Technical~~ | ~~1~~ | ~~3~~ | ~~3 (Retired)~~ | ~~Priya Nair~~ | *Closed 2026-11-10* |

---

## Detailed Mitigation Plans

### `R-01` — Legacy ERP Database Documentation Gap
> **Trigger:** Discovery workshops revealed 14 custom stored procedures written between 2014 and 2018 with no surviving documentation.

- **Mitigation Strategy:**
  1. Engage specialized external database archaeology partner for a 3-week read-only audit (`Dec 2026`).
  2. Freeze all non-critical ERP schema changes effective `2026-12-01`.
  3. Wrap legacy reporting queries behind a read-only API before Wave 2 cutover.
- **Contingency:** Keep ERP database in a dedicated, isolated cloud VM ("rehost") rather than refactoring during 2027.

### `R-02` — Colocation Contract Auto-Renewal Trap
> **Clause Check:** Current colocation agreement requires **180 days' written notice** prior to `2027-11-30` — meaning formal termination notice must be sent by **`2027-05-31`**.

- **Mitigation Strategy:**
  - Negotiate a flexible month-to-month extension rider (`max 3 months`) as a safety buffer during Q1 2027.
  - Track weekly rack-drain velocity starting `2027-04-01`.

### `R-03` — Change Fatigue During Q2 Workplace Rollout
- **Mitigation Strategy:**
  - Stagger rollout across 4 regional cohorts rather than all 2,400 staff in one month.
  - Pair each department with a trained **Change Champion** (1 champion per 25 employees).
  - Run "No-Meeting Fridays" during each cohort's cutover week to give staff dedicated learning time.

---

## Escalation & Mitigation Flow

```mermaid
flowchart LR
    A["Risk Identified<br/>(Any Team Member)"] --> B{"Score >= 8?"}
    B -- "Yes (High/Critical)" --> C["Escalate to Steering<br/>Committee within 48h"]
    B -- "No (Low/Medium)" --> D["Track in Weekly<br/>Workstream Sync"]
    C --> E["Assign Executive Owner<br/>& Contingency Budget"]
    D --> F["Review Bi-Weekly<br/>until Closed"]
```

---

## Regulatory & Compliance Checklist

- [x] **GDPR:** Data Processing Agreements (DPAs) verified for all shortlisted cloud & SaaS vendors
- [x] **Works Council:** Co-determination agreement drafted for new collaboration & device management tools
- [ ] **NIS2 Directive:** Incident reporting workflow tested (`24h` early warning / `72h` full assessment)
- [ ] **ISO 27001:2022:** Updated Statement of Applicability (SoA) approved for cloud landing zones
- [ ] **Business Continuity:** Annual disaster recovery simulation completed for Tier-1 systems
