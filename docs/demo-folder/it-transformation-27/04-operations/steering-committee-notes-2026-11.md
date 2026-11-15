# Steering Committee Meeting Notes — November 2026

| Field | Details |
| :--- | :--- |
| **Date & Time** | Thursday, 12 November 2026 · 14:00–15:30 CET |
| **Location** | Munich HQ (Room 4.02) + Hybrid Bridge |
| **Chair** | Elena Vance (CIO & Executive Sponsor) |
| **Attendees** | Marcus Lindqvist (PMO), Priya Nair (Cloud), Sofia Rossi (Workplace), Jonas Weber (CISO), Henrik Solberg (Finance) |
| **Apologies** | None (100% quorum) |

---

## Agenda

1. Formal Charter & €6.40M Budget Approval
2. Discovery Wave 0–1 Findings & Legacy ERP Risk (`R-01`)
3. Change Champion Network & Works Council Alignment
4. Q1 2027 Cutover Gate Approval Process
5. AOB & Action Item Review

---

## Key Decisions Logged

> **DEC-2026-11-01 (Approved):** The Steering Committee formally approves the [Program Charter](../00-program-charter.md) and releases **€1.25M** in Phase 1–2 funding covering Q4 2026 and Q1 2027.

> **DEC-2026-11-02 (Approved):** All non-critical schema changes to the legacy ERP database are frozen effective **1 December 2026** to de-risk Wave 2 migration (`R-01`).

> **DEC-2026-11-03 (Deferred):** Selection of the hardware MFA key vendor is deferred to **4 December 2026** pending final Works Council feedback on FIDO2 mobile fallback options.

---

## Q1 2027 Cutover Gate Approval Flow

```mermaid
sequenceDiagram
    participant WL as Workstream Lead
    participant CISO as CISO (Jonas Weber)
    participant PMO as PMO (Marcus Lindqvist)
    participant SC as Steering Committee

    WL->>PMO: Submit Readiness Pack (T-14 days)
    WL->>CISO: Request Security & DR Sign-off
    CISO-->>PMO: Confirm Controls Passed
    PMO->>SC: Present Go / No-Go Recommendation (T-7 days)
    SC-->>WL: Formal Cutover Authorization
```

---

## Action Items

- [x] **Marcus Lindqvist:** Publish signed Program Charter and circulate to all department heads *(Completed: 2026-11-13)*
- [ ] **Priya Nair:** Engage external database audit partner for 3-week ERP schema discovery *(Due: 2026-11-27)*
- [ ] **Sofia Rossi:** Finalize 96 Change Champion nominations with regional HR leads *(Due: 2026-12-08)*
- [ ] **Henrik Solberg:** Deliver hardware MFA key vendor comparison matrix *(Due: 2026-12-04)*
- [ ] **Jonas Weber:** Schedule NIS2 incident reporting tabletop exercise for Q1 2027 *(Due: 2026-12-15)*

---

**Next Meeting:** Thursday, 10 December 2026 · 14:00–15:30 CET
