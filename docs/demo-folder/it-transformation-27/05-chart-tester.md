# Chart Tester

> **Purpose:** One page with every diagram type the editor renders. Use it to check rendering, Point & Ask, direct editing and the Before / After review. The content reuses the IT Transformation 2027 program so the diagrams read naturally.

---

## How to Test

| Gesture | Expected result |
| --- | --- |
| Click a box or arrow | It gets a selection ring and the bar above the diagram shows actions |
| Shift-click | Adds to the selection |
| Shift-drag on empty space | Lasso selects everything inside |
| Plain drag on empty space | Pans the diagram |
| **Cowork** | Chat is pre-filled with `#file:05-chart-tester.md:<lines>` plus the selected labels |
| "+" handle | Adds a connected step; dragging the handle onto another box connects them |
| Double-click / F2 | Rename in place |
| Delete / Backspace | Removes the selection and its arrows |
| Ctrl/Cmd+Z | Undoes the last gesture in one step |
| Maximize button (header) | The diagram fills the editor; Esc, the button or a click outside restores it |

Only **flowchart**, **mindmap** and **kanban** support element selection and editing. Every other type has the header **Cowork** button for the whole diagram.

---

## 1. Interactive Diagrams

### 1.1 Flowchart — Migration Wave Pipeline

Covers: shapes, edge labels, chained arrows, a subgraph, `classDef` / `class`, `style`, quoted labels with special characters and a `%%` note.

**Try:** select "Cutover" and "Hypercare" and ask the agent; rename "Smoke Tests"; colour "Rollback" red; delete the subgraph (its boxes should stay).

```mermaid
flowchart LR
    %% Wave readiness gate
    start([Wave Kick-off]) --> assess[Readiness Assessment]
    start --> N3[Stop]
    assess --> N2[wdw]
    assess --> gate{"Go / No-Go?"}
    %% Not good
    %% What
    %% Wh
    gate -- "Go" --> cut{{Cutover}}
    gate -- "No-Go" --> fix[Remediate Findings]
    fix --> assess

    subgraph run [Cutover Weekend]
        %% Was
        cut --> smoke[Smoke Tests] --> hyper[Hypercare]
        smoke --> N1[New step]
    end

    smoke -. "Fail" .-> rollback[(Rollback)]
    hyper --> done(("Wave Closed"))
    done --> N4[Next]
    hyper --> cost[/"Cost Harvest (€)"/]

    classDef risk fill:#fee2e2,stroke:#dc2626,color:#0f172a
    class rollback risk
    style done fill:#dcfce7,stroke:#16a34a,color:#0f172a
    style cost fill:#f3e8ff,stroke:#a855f7,color:#0f172a
```

### 1.2 Flowchart — Top-Down Org (graph TD)

Covers: the `graph` keyword, `<br/>` line breaks and fan-out from one node.

**Try:** use "+" on "PMO" to add a workstream; drag the handle from "Security" onto "Cloud & Infra" to connect them.

```mermaid
graph TD
    SC["Steering Committee<br/>(Monthly Gates)"] --> PMO[Transformation PMO]
    SC --> N1[Time]
    N1 --> N2[New step]
    N2 --> N3[here]
    PMO --> CI[Cloud & Infra]
    PMO --> MW[Modern Workplace]
    PMO --> SEC[Security]
    PMO --> FIN[FinOps & Vendors]
```

### 1.3 Mindmap — Program Scope

Covers: root shape, nested branches, explicit ids and node shapes.

**Try:** drag "Endpoint Refresh" onto "Cloud"; add a child to "Security"; delete "Training Academy" (its subtree should go with it).

```mermaid
mindmap
  root((IT Transformation 2027))
    Cloud
      Landing Zone
        New idea
      Migration Waves
        Wave 1 HR & CRM
        Wave 2 ERP
      DC Exit
    Workplace
      Endpoint Refresh
      Collaboration Suite
      Training Academy
        Champions Network
    sec[Security]
      Zero Trust
      NIS2 Readiness
    FinOps
      Vendor Consolidation
```

### 1.4 Kanban — Steering Committee Actions

Covers: columns, cards with ids and cards without ids.

**Try:** drag "Approve Wave 2 budget" to "Done"; rename a column; add a card with "+".

```mermaid
kanban
  Backlog
    a2[Map licence overlaps]
    a1[Draft DC exit RFP]
  In Progress
    a3[Approve Wave 2 budget]
  Review
    a4[Pilot MFA for executives]
    a5[NIS2 gap assessment]
  Done
    a6[Landing zone sign-off]
    [Kick-off town hall]
    task1[New task]
```

---

## 2. Render-Only Diagrams

These use the header **Cowork** button only. Check that each renders cleanly in light and dark mode, pans and zooms, and that the code view round-trips without changes.

### 2.1 Sequence

```mermaid
sequenceDiagram
    autonumber
    actor PM as Program Manager
    participant SC as Steering Committee
    participant WS as Workstream Lead
    PM->>+SC: Request Wave 2 Go decision
    SC->>WS: Confirm readiness evidence
    WS-->>SC: Test report & rollback plan
    Note right of SC: Gate criteria met
    SC-->>-PM: Approved with conditions
```

### 2.2 Pie

```mermaid
pie showData
    title Approved Program Budget (€k)
    "Cloud Migration" : 2300
    "Modern Workplace" : 1750
    "Change & Training" : 650
    "PMO & Contingency" : 600
```

### 2.3 Gantt

```mermaid
gantt
    title Wave 2 Cutover Plan
    dateFormat YYYY-MM-DD
    section Prepare
    Data Freeze          :done,    g1, 2027-05-01, 5d
    Dress Rehearsal      :active,  g2, 2027-05-06, 7d
    section Execute
    Cutover Weekend      :crit,    g3, 2027-05-15, 2d
    Hypercare            :         g4, 2027-05-17, 14d
    Go-Live Sign-off     :milestone, g5, 2027-05-31, 0d
```

### 2.4 Timeline

```mermaid
timeline
    title Program Milestones
    2026 Q4 : Portfolio triage
            : Vendor RFP
    2027 Q1 : Landing zone live
            : SSO & MFA rollout
    2027 Q2 : Wave 2 ERP cutover
    2027 Q4 : Data center exit
```

### 2.5 Class

```mermaid
classDiagram
    Application <|-- SaaSApp
    Application <|-- RehostedApp
    class Application {
      +String name
      +String owner
      +assess()
    }
    class SaaSApp {
      +String vendor
      +renewLicence()
    }
    class RehostedApp {
      +int vCPUs
      +migrate()
    }
```

### 2.6 State

```mermaid
stateDiagram-v2
    [*] --> Discovered
    Discovered --> Assessed: Triage done
    Assessed --> Migrating: Wave scheduled
    Migrating --> Hypercare: Cutover OK
    Migrating --> Assessed: Rolled back
    Hypercare --> Retired: Legacy shut down
    Retired --> [*]
```

### 2.7 Entity Relationship

```mermaid
erDiagram
    WAVE ||--o{ APPLICATION : contains
    APPLICATION }o--|| OWNER : "owned by"
    WAVE {
      string waveId PK
      date cutoverDate
    }
    APPLICATION {
      string appId PK
      string criticality
    }
    OWNER {
      string email PK
      string department
    }
```

### 2.8 Quadrant

```mermaid
quadrantChart
    title Application Disposition
    x-axis Low Business Value --> High Business Value
    y-axis Low Technical Fit --> High Technical Fit
    quadrant-1 Rehost
    quadrant-2 Retire
    quadrant-3 Replace with SaaS
    quadrant-4 Refactor
    CRM: [0.82, 0.74]
    Legacy Fax Gateway: [0.12, 0.20]
    HR Portal: [0.65, 0.35]
    Intranet Wiki: [0.30, 0.70]
```

### 2.9 XY Chart

```mermaid
xychart-beta
    title "Run-Rate Cost per Quarter"
    x-axis [Q1, Q2, Q3, Q4]
    y-axis "€k" 0 --> 1500
    bar [1350, 1220, 1040, 880]
    line [1400, 1250, 1050, 900]
```

### 2.10 User Journey

```mermaid
journey
    title Employee Laptop Swap
    section Before
      Receive invite: 4: Employee
      Back up files: 2: Employee, IT
    section Swap Day
      Hand over old device: 3: Employee
      First sign-in: 5: Employee
    section After
      Ask helpdesk: 3: Employee, Helpdesk
```

### 2.11 Git Graph

```mermaid
gitGraph
    commit id: "charter"
    branch wave-1
    checkout wave-1
    commit id: "hr-app"
    commit id: "crm-app"
    checkout main
    merge wave-1 id: "wave-1-live" tag: "v1.0"
    branch wave-2
    checkout wave-2
    commit id: "erp"
    checkout main
    merge wave-2 id: "wave-2-live" tag: "v2.0"
```

### 2.12 Sankey

```mermaid
sankey-beta
    Budget,Cloud,2300
    Budget,Workplace,1750
    Budget,Change,650
    Budget,PMO,600
    Cloud,Landing Zone,900
    Cloud,Migration,1400
    Workplace,Devices,1200
    Workplace,Licences,550
```

### 2.13 Block

```mermaid
block-beta
    columns 3
    a["Users"]:3
    b["Identity (SSO/MFA)"] c["API Gateway"] d["Monitoring"]
    e["Cloud Landing Zone"]:3
```

### 2.14 Packet

```mermaid
packet-beta
    0-15: "Source Port"
    16-31: "Destination Port"
    32-63: "Sequence Number"
    64-95: "Acknowledgement Number"
```

### 2.15 Requirement

```mermaid
requirementDiagram
    requirement mfa_req {
      id: SEC-01
      text: All admin access uses MFA
      risk: high
    }
    element entra_id {
      type: service
    }
    entra_id - satisfies -> mfa_req
```

---

## 3. Review Mode

To test the Before / After review, ask the agent to change diagram 1.1, for example *"rename Smoke Tests to Regression Tests, remove Remediate Findings and add a Data Validation step after Cutover"*. While the change is pending:

- [ ] After, Before, Side by side and Code diff all switch views
- [ ] Panning one side moves the other in Side by side
- [ ] The new step has a green ring, the removed one red, the renamed one amber
- [ ] The header shows a summary like `+1 ~1 −1`
- [ ] Accepting or rejecting the change works as usual
