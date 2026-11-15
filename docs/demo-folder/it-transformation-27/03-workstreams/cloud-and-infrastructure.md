# Workstream A: Cloud Migration & Infrastructure Modernization

**Workstream Lead:** Priya Nair (Head of Platform & Infrastructure)  
**Target Outcome:** Migrate 85% of business workloads to managed cloud landing zones and exit legacy colocation data centers by **November 2027**.

---

## Target Hybrid Cloud Topology

```mermaid
flowchart TB
    Users["Employees & Partners<br/>(2,400+ Users)"] --> ZT["Zero-Trust Edge<br/>(Enterprise SSO + MFA)"]
    ZT --> Core["Cloud Landing Zone<br/>(EU-Central Primary)"]
    Core --> Prod["Production Workloads<br/>(ERP, CRM, HR, BI)"]
    Core --> Sec["Centralized Security & Logging<br/>(SIEM, Key Vault, Backups)"]
    Core <-->|"Encrypted Peering"| Legacy["Temporary Legacy Bridge<br/>(Decommissioned Q4 2027)"]
```

---

## Application Portfolio Triage (118 Applications)

Every application was evaluated using the **6R Disposition Framework**:

| Disposition | App Count | % of Portfolio | Strategy |
| :--- | :---: | :---: | :--- |
| **Retire** | 34 | 29% | Duplicate or obsolete tools decommissioned without replacement |
| **Replace (SaaS)** | 20 | 17% | Replaced by consolidated enterprise SaaS platforms |
| **Rehost (Lift & Shift)** | 28 | 24% | Moved as-is to cloud VMs to meet colocation exit deadline |
| **Replatform** | 24 | 20% | Database or runtime modernized to managed cloud services |
| **Refactor** | 6 | 5% | Targeted modernization for high-growth customer portals |
| **Retain (On-Site)** | 6 | 5% | Factory-floor & local network appliances remaining on-site |

---

## Migration Wave Plan

| Wave | Window | Scope | App Count | Cutover Strategy |
| :--- | :--- | :--- | :---: | :--- |
| **Wave 0** | Jan – Mar 2027 | Non-production, dev/test, internal wikis | 16 | Rolling weekday cutovers |
| **Wave 1 (Pilot)** | Mar – Apr 2027 | HR portal, CRM, recruiting suite | 14 | Weekend cutover + 2-week hypercare |
| **Wave 2 (Core)** | May – Jul 2027 | Core ERP, Finance, Supply Chain, BI | 32 | Phased weekend windows + freeze |
| **Wave 3 (Long Tail)** | Aug – Oct 2027 | Departmental apps & final retirements | 50 | Automated archival + DNS switch |

---

## Governance Standard: Mandatory Resource Tagging Policy

To ensure **FinOps cost attribution** and automated compliance from Day 1, every cloud resource must carry standardized metadata tags:

```yaml
# Mandatory FinOps & Governance Tagging Standard (v1.2)
required_tags:
  cost_center: "CC-4100"          # Maps directly to Finance SAP cost center
  business_owner: "elena.vance"   # Named accountable owner
  data_classification: "internal" # public | internal | confidential | restricted
  environment: "prod"             # dev | test | stage | prod
  retirement_date: "none"         # YYYY-MM-DD for temporary migration bridges
```

---

## Technical Readiness Checklist

- [x] Select primary EU cloud region (`eu-central-1`) and secondary DR region (`eu-west-1`)
- [x] Finalize IP address space plan to eliminate overlapping subnets with regional offices
- [ ] Provision automated backup & immutable snapshot policies for all Tier-1 databases
- [ ] Complete network latency testing for regional warehouse scanners
- [ ] Decommission 16 colocation server racks and obtain certified hardware destruction receipts
