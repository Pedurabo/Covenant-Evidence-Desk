# CovenantEvidenceDesk — Design Milestone Archive (Memory-Derived)

**Archive date:** 2026-12-03  
**Repository:** `Pedurabo/Covenant-Evidence-Desk`  
**Branch:** `evidence-integration`  
**Archive type:** Memory-derived design record; not a verbatim export of the original ChatGPT specification documents.

## Important provenance and completeness notice

This archive is compiled from the retained project decisions, approval records, milestone summaries and technical context available to the assistant on 2026-12-03. It preserves the known decisions and approval states without claiming that unavailable original paragraphs, detailed requirement IDs, entity definitions, API schemas, test cases or acceptance criteria have been reproduced verbatim.

Where the retained context contains a substantive scope summary, it is recorded below. Where only a milestone title or approval record remains, the archive explicitly says so. The original full specification texts remain the authoritative detailed design documents if later recovered. No missing content has been invented.

**This is a design archive only.** It does not prove implementation, authorise code changes, modify production data, approve legal or regulatory interpretations, or constitute evidence that a feature has been built or tested.

---

## 1. Product scope and governing decisions

The product is CovenantEvidenceDesk, a covenant, obligation, evidence, compliance review, risk and reporting platform.

### Approved product decisions

1. **Deployment model:** hybrid. Support independent local and hosted installations, with optional offline-first operation and controlled synchronization.
2. **Reporting ambition:** a full professional reporting and export suite.
3. **User model:** multi-user.
4. **Reporting audiences:** internal and external.
5. **Report branding:** selectable platform branding or organisation-specific branding per report.
6. **Report release:** formal review and configurable multi-level approval before controlled release.
7. **Persistence:** SQLite for local installations and PostgreSQL for hosted installations.
8. **Synchronization:** application-level API and event-based synchronization, not database-file replication.
9. **Tenancy:** multiple organisations and workspaces; organisations own workspaces; users may belong to multiple organisations; records are organisation/workspace scoped; cross-organisation access is prohibited unless explicitly authorised.
10. **Identity and access:** individual accounts, role-based access, organisation/workspace membership, MFA, secure sessions, throttling, sensitive-action checks and separation of reviewer/approver permissions. Technical platform administration does not automatically grant access to confidential business records.
11. **Offline synchronization:** asynchronous bidirectional local SQLite ↔ hosted PostgreSQL synchronization with unique environment IDs, globally unique event IDs, durable journals, entity/actor identity, operation, base version, timestamps, payload hashes and schema versions. Idempotency, retry/resume and conflict handling are required.
12. **Retention:** configurable organisation retention, optional workspace overrides, legal holds, and distinct archive, soft-delete and permanent-disposal processes. Dependencies, synchronization, approvals and legal holds must be checked before destruction.
13. **Architecture:** modular monolith first; do not prematurely split into microservices. Evolve the existing application incrementally rather than rewrite it.
14. **Technology direction:** Node.js 22 LTS, versioned REST API, responsive browser UI, SQLite/PostgreSQL adapters, versioned migrations and managed document storage separate from the database.
15. **Quality:** unit, integration, API, browser, security, database-compatibility, synchronization, recovery and acceptance testing, with CI gates and traceable evidence.

### Synchronization and integrity invariants

- Immutable document versions are preserved.
- Evidence references are never silently replaced.
- Findings and decisions retain history.
- Confirmations are append-only.
- Approved reports are immutable snapshots.
- Security permissions remain authoritative.
- Audit history is append-only.
- A successful synchronization does not imply covenant compliance, evidence verification, review approval or report approval.
- Uploading evidence does not by itself fulfil an obligation.
- Verified evidence does not automatically establish compliance.
- Closing an exception does not itself fulfil an obligation.

---

## 2. Architecture Decision Records (ADR-001 to ADR-019)

The following decisions are retained as approved architectural direction. This register is a concise decision summary, not a reproduction of every original ADR paragraph.

| ADR | Approved decision |
|---|---|
| ADR-001 | Hybrid deployment: independent local and hosted installations, plus optional offline-first synchronization. |
| ADR-002 | Full professional reporting and export suite. |
| ADR-003 | Multi-user product model. |
| ADR-004 | Internal and external reporting audiences. |
| ADR-005 | Selectable platform or organisation branding per report. |
| ADR-006 | Formal report review and configurable multi-level approval before release. |
| ADR-007 | Local SQLite, hosted PostgreSQL, application-level synchronization API; no database-file replication. |
| ADR-008 | Modular-monolith architecture; Node.js 22 LTS, versioned REST API, responsive browser UI, repository abstraction, migrations, managed document storage, incremental evolution. |
| ADR-009 | Layered QA and verification: unit, integration, API, browser, security, SQLite/PostgreSQL compatibility, synchronization, recovery and acceptance testing; CI gates and traceability. |
| ADR-010 | Document intelligence preserves originals, fingerprints each version, records extraction provenance, supports OCR and human correction, and exposes uncertainty/failure rather than silently succeeding. |
| ADR-011 | Covenant/obligation records use persistent IDs, source traceability, structured details, lifecycle states, amendment history/effective dates, deadlines, evidence associations and review history. Evidence upload alone never fulfils an obligation. |
| ADR-012 | Evidence uses persistent IDs, preserved originals, fingerprints, classification, obligation associations, source references, verification lifecycle and recorded reviewer rationale. Verification is distinct from compliance determination. |
| ADR-013 | Exceptions and risk use persistent IDs, defined categories, configurable likelihood/impact/severity, ownership, escalation, controlled resolution, evidence, authorised risk acceptance and preserved history. Closing an exception does not fulfil an obligation. |
| ADR-014 | Notifications and workflow automation cover deadlines, overdue items, escalation, assignment, review and approval, with preferences, mandatory governance alerts, delivery tracking, deduplication, bounded retries and audit. |
| ADR-015 | Unified permission-aware search across records and extracted text, with structured filters, source/page/version references, saved searches, pagination and authorised export. Search is a discovery aid, not a decision. |
| ADR-016 | Role-based dashboards for portfolio, compliance, evidence, deadlines, risk, workload and reporting; drill-down, trends, configurable views and permission-aware exports. Metrics must distinguish verified, pending, incomplete and unverified states. |
| ADR-017 | Organisation/workspace configuration, templates, classifications, workflows, report templates, branding and terminology with audit/versioning. Customisation cannot weaken mandatory security, audit, integrity or approval controls. |
| ADR-018 | Versioned REST integration API; controlled document imports and exports; email, future identity provider, storage, webhooks, mapping, validation, monitoring, retry and idempotency. Integrations cannot bypass internal controls. |
| ADR-019 | Responsive and accessible user experience, WCAG 2.2 AA target, keyboard/screen-reader support, consistent workflows, clear errors/loading, large-dataset usability, onboarding, localisation readiness and accessibility testing. |

---

## 3. Consolidated requirements baseline — P0-B

**Title:** *P0-B Consolidated Product Requirements Baseline and Initial Gap Assessment, Draft 1.0*  
**Status:** Approved by the user.  
**Original WritingBlock ID retained in context:** `73184`.

The baseline records the product vision, objectives, architecture decisions, functional requirements, non-functional requirements, roles, workflows, conceptual entities, reporting suite, approval flow, test traceability, initial gap assessment, roadmap, outstanding provisional targets, exit criteria and change control.

The retained functional requirement families are:

- DOC — document management
- INT — document intelligence and extraction
- OBL — obligation management
- AMD — amendments
- EVD — evidence
- REV — review and compliance decisions
- IAM — identity and access management
- TEN — tenancy
- DEP — deployment
- SYNC — synchronization
- RPT — professional reporting
- AUD — audit
- OPS — resilience and operations
- RISK — exceptions and risk
- NOT — notifications
- SRCH — search
- DASH — dashboards
- CFG — templates and configuration
- INTG — integrations
- UX — accessibility and usability

The retained requirement ID ranges are DOC-001..015, INT-001..010, OBL-001..015, AMD-001..012, EVD-001..012, REV-001..015, IAM-001..020, TEN-001..010, DEP-001..016, SYNC-001..020, RPT-001..035, AUD-001..010, OPS-001..022, RISK-001..012, NOT-001..012, SRCH-001..010, DASH-001..014, CFG-001..014, INTG-001..014 and UX-001..014.

**Governing qualification:** approved requirements are not proof of implementation. The initial gap assessment was based on read-only source inspection; unknowns were to be marked unverified rather than assumed absent.

---

## 4. Detailed design milestone register

All milestones marked **Approved** below are design approvals only. Unless otherwise stated, the original full document body is not available in the retained memory and this archive records its known title and scope summary rather than pretending to reproduce the complete document.

### P1-A — Domain Model and Modular Architecture
**Status:** Approved.  
**Retained scope:** Eight architectural layers: presentation, API, application services, domain, repository/persistence interfaces, local SQLite and hosted PostgreSQL adapters, managed document storage, and external services. Modules cover identity, tenancy, documents, intelligence, obligations, amendments, evidence, verification, reviews, risk, reporting, audit, notifications, search, dashboards, synchronization, integrations and operations. The design includes UUIDs, SHA-256, UTC, exact decimals, immutable history, ownership, repository interfaces, migrations, a target source folder structure, versioned API and business invariants. Existing PDF import, fingerprinting, verification and review capability is to be preserved.  
**Original document:** full wording not retained.

### P1-A1 / P1-A2 — Detailed Data Dictionary and Authorization Matrix
**Status:** Approved.  
**Original WritingBlock ID:** `82641`.  
**Retained decisions:** invited restricted external-user accounts; configurable multi-level report approval; dual approval for high/critical risk acceptance; controlled custom roles by organisation administrators; separate evidence verification and compliance review by default; standard system classifications with organisation-specific additions. The data dictionary covers identity/tenancy, documents, agreements, obligations/amendments, evidence/verification, reviews/decisions, risk, reports, audit/notifications, configuration and synchronization. The role matrix includes Platform Operator, Organisation Owner/Admin, Workspace Admin, Covenant Manager, Document Controller, Evidence Officer/Reviewer, Compliance Reviewer, Risk Manager, Report Preparer/Reviewer/Approver, Auditor and External Viewer. Permissions are scoped; no blanket access is implied.

### P1-A3 — Database Schema and Constraints Design
**Status:** Approved.  
**Original WritingBlock ID:** `63821`.  
**Retained scope:** logical schema/table inventory; UUID, foreign-key and tenant constraints; composite ownership; uniqueness and indexes; deletion policies; SQLite/PostgreSQL compatibility; transaction boundaries; migration requirements; preservation of the existing PDF repository; acceptance criteria.

### P1-A4 — Database Migration and Implementation Plan
**Status:** Approved.  
**Original WritingBlock ID:** `58421`.  
**Retained scope:** staged migration, mapping and reconciliation of the existing PDF repository, migration outcome categories, execution controls, rollback/recovery, tests, release gates and incremental implementation constraints.

### P1-B — API Contracts and Application Service Design
**Status:** Approved.  
**Original WritingBlock ID:** `59263`.  
**Retained scope:** versioned REST API under `/api/v1`; common response/error formats; authentication, tenancy, document, extraction, obligation/amendment, evidence, verification, compliance, risk, reporting, audit, notification, search, synchronization and backup endpoints; service boundaries, authorization, idempotency, concurrency, file security, OpenAPI and API tests.

### P1-C — Detailed API Contract Definitions
**Status:** Approved.  
**Original WritingBlock ID:** `68317`.  
**Retained scope:** detailed contracts for authentication/session, organisation/workspace/membership, document import/integrity, extraction, obligations/amendments, evidence/verification, compliance, exceptions/risk, reporting/review/approval/release, pagination/filtering, ETags, idempotency, errors, synchronization events, audit, OpenAPI 3.1 and contract tests.

### P1-D — Security Architecture and Threat Modelling
**Status:** Approved.  
**Original WritingBlock ID:** `74192`.  
**Retained scope:** security objectives, trust boundaries, threat register, authentication/session security, authorization and tenant isolation, classification, encryption/key management, document/evidence protection, API/browser/database/infrastructure security, audit integrity, monitoring, backup/recovery security, incident management, security testing and implementation governance.

### P1-E — Authentication, Identity Lifecycle and Access-Control
**Status:** Approved.  
**Original WritingBlock ID:** `81537`.  
**Retained scope:** authentication, identity lifecycle and access-control design. Full original detail is not retained.

### P1-F — Detailed Security Controls, Secure Configuration and Security Verification Plan
**Status:** Approved.  
**Original WritingBlock ID:** `92641`.  
**Retained scope:** detailed security controls, secure configuration and security verification planning. Full original detail is not retained.

### P1-G — Audit, Logging, Monitoring and Incident Management
**Status:** Approved.  
**Original WritingBlock ID:** `93716`.  
**Retained scope:** audit, logging, monitoring and incident-management design. Full original detail is not retained.

### P1-H — Data Retention, Legal Holds, Archiving and Secure Disposal
**Status:** Approved.  
**Retained scope:** data retention, legal holds, archiving and secure disposal. Cross-cutting governing decisions require configurable retention, legal holds to override scheduled destruction, distinct archive/soft-delete/permanent disposal states, dependency checks, and auditable controlled disposal. Full original document detail is not retained.

### P1-I — Backup, Disaster Recovery, Business Continuity and Operational Resilience
**Status:** Approved.  
**Original WritingBlock ID:** not retained.  
**Retained scope:** backup architecture, consistency, encryption, provisional retention schedule, provisional RPO/RTO targets, local SQLite recovery, hosted PostgreSQL recovery, disaster scenarios, business continuity, synchronization recovery, restoration validation, monitoring, roles, recovery testing, entities, services, API additions and acceptance criteria.  
**Provisional targets retained:** local RPO 24h / RTO 8h; hosted RPO 1h / RTO 4h; critical hosted RPO 15m / RTO 2h. Provisional retention: daily 30 days, weekly 12 weeks, monthly 12 months, annual organisation-defined. These are not final service commitments.

### P1-J — Deployment Architecture, Environment Management and Release Governance
**Status:** Approved.  
**Original WritingBlock ID:** `96421`.  
**Retained scope:** deployment architecture, environment management and release governance. Full original detail is not retained.

### P1-K — Application Configuration, Feature Management and Tenant-Level Customisation
**Status:** Approved.  
**Original WritingBlock ID:** `97142`.  
**Retained scope:** application configuration, feature management and tenant-level customisation. Full original detail is not retained.

### P1-L — Search, Information Retrieval, Indexing and Discovery
**Status:** Approved.  
**Original WritingBlock ID:** `98264`.  
**Retained scope:** unified permission-aware search, information retrieval, indexing and discovery. Search results are discovery aids and not authoritative decisions.

### P1-M — Dashboards, Management Information, Analytics and Performance Indicators
**Status:** Approved.  
**Original WritingBlock ID:** `99316`.  
**Retained scope:** role-based dashboards, management information, analytics and performance indicators. Metrics must distinguish verified, pending, incomplete and unverified states and preserve visibility of exceptions.

### P1-N — Notifications, Alerts, Escalation and Workflow Automation
**Status:** Approved.  
**Original WritingBlock ID:** `61483`.  
**Retained scope:** notification categories/channels, mandatory and optional preferences, recipient authorization, delivery lifecycle, deduplication/idempotency, retries, escalation, workflow definitions/execution, scheduling/timezones, hybrid synchronization, audit/monitoring, proposed entities/services/API additions, tests and acceptance criteria. Notifications do not establish verification, approval or compliance.

### P1-O — External Integrations, Import/Export and Interoperability
**Status:** Approved.  
**Original WritingBlock ID:** `72519`.  
**Retained scope:** external integrations, controlled import/export, interoperability, versioned contracts, validation, monitoring, retries and idempotency. Integrations cannot bypass internal authorization, verification, approval or audit controls.

### P1-P — Document Management, Versioning, Extraction and Evidence Repository
**Status:** Approved.  
**Original WritingBlock ID:** `83614`.  
**Retained scope:** document management, versioning, extraction and evidence repository. Preserve originals, fingerprints, provenance, version history and traceability.

### P1-Q — Obligation, Amendment, Compliance Review and Decision Management
**Status:** Approved.  
**Original WritingBlock ID:** `84217`.  
**Retained scope:** obligation, amendment, compliance review and decision management, including traceability, effective dates, evidence association, separate verification and compliance determination, review and history.

### P1-R — Exceptions, Risk Assessment, Corrective Actions and Governance Oversight
**Status:** Approved.  
**Original WritingBlock ID:** `85319`.  
**Retained scope:** exceptions, risk assessment, corrective actions and governance oversight. Persistent exception IDs, controlled states, ownership, escalation, documented resolution/risk acceptance and preserved history are required.

### P1-S — Professional Reporting, Report Generation, Review, Approval and Controlled Release
**Status:** Approved.  
**Original WritingBlock ID:** `86429`.  
**Retained scope:** internal/external report families; versioned definitions/templates/metrics; scope and source authorization; reproducible calculations; data-quality disclosure; selectable platform/organisation branding; disclosure profiles and artifact redaction; report generation and immutable snapshots; review and configurable multi-level approval; separation of duties and controlled release.

### P1-T — Workflow Engine, Business Process Orchestration, Approvals and Task Management
**Status:** Approved.  
**Original WritingBlock ID:** `87531`.  
**Retained scope:** workflow engine, process orchestration, approvals and task management. Full original detail is not retained.

### P1-U — User Experience, Navigation, Operational Workspaces and Role-Based Interface
**Status:** Approved.  
**Original WritingBlock ID:** `88642`.  
**Retained scope:** user experience, navigation, operational workspaces and role-based interface. Full original detail is not retained.

### P1-V — Quality Assurance, Test Strategy, Acceptance Management and Verification Evidence
**Status:** Approved.  
**Original WritingBlock ID:** `90473`.  
**Retained scope:** QA, test strategy, acceptance management and verification evidence. Full original detail is not retained.

### P1-W — Performance Engineering, Scalability, Capacity Planning and Optimization
**Status:** Approved.  
**Original WritingBlock ID:** `91736`.  
**Retained scope:** performance engineering, scalability, capacity planning and optimization. Full original detail is not retained.

### P1-X — Data Governance, Data Quality, Master Data Management and Information Lifecycle Controls
**Status:** Approved.  
**Retained scope:** data governance, data quality, master data management and information lifecycle controls. Exact original detailed text and WritingBlock ID are not retained.

### P1-Y — Business Continuity Operations, Service Management, Support Model and Operational Governance
**Status:** Approved.  
**Retained scope:** business continuity operations, service management, support model and operational governance. Exact original detailed text and WritingBlock ID are not retained.

### P1-Z — Compliance, Legal and Regulatory Requirements Management, Obligations Mapping and Assurance Framework
**Status:** **Draft 1.0 produced; NOT APPROVED.**  
**Original WritingBlock ID:** `94726`.  
Do not treat this milestone as approved or as an authoritative legal/regulatory interpretation. It remains pending explicit user approval.

### P1-AA — Risk-Based Internal Audit, Independent Assurance, Audit Planning and Findings Management
**Status:** Approved.  
**Original WritingBlock ID:** `95831`.  
**Retained scope:** risk-based internal audit, independent assurance, audit planning and findings management. Full original detail is not retained.

### P1-AB — Third-Party, Supplier, Partner and Outsourcing Risk Management
**Status:** Approved.  
**Original WritingBlock ID:** `96318`.  
**Retained scope:** third-party, supplier, partner and outsourcing risk management. Full original detail is not retained.

### P1-AC — Financial Management, Budgetary Control, Cost Allocation and Financial Oversight
**Status:** Approved.  
**Original WritingBlock ID:** `97426`.  
**Retained scope:** financial management, budgetary control, cost allocation and financial oversight. Full original detail is not retained.

### P1-AD — Fraud Risk Management, Anti-Bribery, Corruption, Whistleblowing and Investigation Governance
**Status:** Approved.  
**Original WritingBlock ID:** `98531`.  
**Retained scope:** fraud risk assessment and controls; anti-bribery/anti-corruption policies; gifts and hospitality; conflicts of interest; protected and anonymous reporting; reporter identity protection and anti-retaliation safeguards; allegation intake and triage; investigation governance and related control/audit requirements.

### P1-AE — Records Management, Document Classification, Information Security Labelling and Controlled Disclosure
**Status:** Approved.  
**Original WritingBlock ID:** `99642`.  
**Retained scope:** records management, document classification, information-security labelling and controlled disclosure. Full original detail is not retained.

### P1-AF — Data Protection, Privacy Management, Personal Information Rights and Privacy Impact Assessment
**Status:** Approved.  
**Original WritingBlock ID:** `43816`.  
**Retained scope:** data protection, privacy management, personal-information rights and privacy impact assessment. Full original detail is not retained.

### P1-AG — Environmental, Social and Governance (ESG), Sustainability, Impact Measurement and Responsible Business Reporting
**Status:** Approved.  
**Original WritingBlock ID:** `52741`.  
**Retained scope:** ESG, sustainability, impact measurement and responsible-business reporting. Full original detail is not retained.

### P1-AH — Project, Programme, Portfolio and Results-Based Management
**Status:** Approved.  
**Original WritingBlock ID:** `61384`.  
**Retained scope:** project, programme, portfolio and results-based management. Full original detail is not retained.

### P1-AI — Knowledge Management, Organisational Learning, Policies, Procedures and Institutional Knowledge Repository
**Status:** Approved.  
**Original WritingBlock ID:** `72419`.  
**Retained scope:** knowledge management, organisational learning, policies, procedures and institutional knowledge repository. Full original detail is not retained.

### P1-AJ — Customer, Stakeholder, Case Management, Service Requests and Grievance Handling
**Status:** Approved.  
**Retained scope:** customer/stakeholder registers and relationships; service requests, inquiries, complaints, grievances and feedback; intake/triage, prioritisation, assignment, SLAs, workflow, communication history, resolution, escalation, appeals/reopening, service catalogue, engagement, surveys, service quality, evidence, reporting, privacy, protected reporting, external portals and hybrid synchronization. Customer/stakeholder management is not CRM sales/marketing by default. General grievances, protected whistleblowing/fraud reports and formal privacy/data-subject requests remain distinct processes with secure routing and no inappropriate metadata exposure. Service requests are distinct from covenant obligations and project activities. SLA rules account for business hours/time zones, pause/resume and first-response versus resolution targets. Case history is preserved and closure/reopening is controlled.

### P1-AK — Human Resources, Workforce Administration, Organisational Structure and Personnel Governance
**Status:** Approved.  
**Retained scope:** human resources, workforce administration, organisational structure and personnel governance. The detailed original text is not retained in memory. Design approval does not authorise changes to actual personnel records.

### P1-AL — Payroll Administration, Compensation, Benefits and Statutory Remuneration Oversight
**Status:** Approved.  
**Original WritingBlock ID:** `85372`.  
**Retained scope:** payroll governance and separation of duties; compensation structures, salary grades/bands, assignments and history; payroll eligibility; calendars and periods; payroll preparation/processing; earnings, allowances, benefits, deductions, employer contributions and overtime; statutory rule configuration with source governance/effective dates/versioning; tax/statutory deduction administration; adjustments/corrections; reproducible results using exact decimal arithmetic, currency and rounding; review and configurable approval; reconciliation/exceptions; reports; supporting documents; integrations/import/export; privacy/security; retention/legal holds; hybrid synchronization.  
**Boundary:** payment execution, bank transfers and statutory filings are excluded by default and require separate explicit authorization. No live payroll, employee data, financial transactions or implementation changes were authorised by design approval.

### P1-AM — Procurement, Purchasing, Tendering, Contract Administration and Supplier Payment Oversight
**Status:** Approved.  
**Original WritingBlock ID:** `68421`.  
**Retained scope:** procurement governance and roles/SoD; policy/procedure configuration and versioning; planning, budgets and funding references; requisitions and approvals; categories and sourcing strategies; configurable procurement methods without assuming jurisdictional thresholds or legal permissibility; supplier eligibility integrated with P1-AB; RFQ/RFP/tender administration; bid register/confidentiality/opening governance; evaluation criteria/scoring/panels/conflicts/recusal; award recommendation distinct from approval; purchase orders; contract administration/versioning/variations/milestones; goods/services receipt, inspection and acceptance; invoice registration, duplicate detection, matching and verification; payment status oversight; supplier performance; complaints/disputes and protected referrals to P1-AD; exceptions/risk; reports; evidence/document integration; external integrations; security/privacy; retention/legal holds and hybrid synchronization.  
**Boundary:** no payment execution; no live procurement, tender, supplier engagement, award, contract, purchase order, receipt, invoice approval, source/database/configuration changes were authorised by design approval.

### P1-AN — Inventory, Asset Management, Fixed Assets, Equipment Lifecycle and Stock Control
**Status:** **Deferred.**  
This milestone was proposed as a future specification but explicitly deferred when the user chose to transition toward development. Do not treat it as approved or begin it unless the user asks.

---

## 5. Development transition plan

The user agreed that specification expansion should pause and development transition should begin. The agreed sequence is:

1. **DEV-01 — Read-only implementation-readiness assessment** of the current repository.
2. **DEV-02 — Prioritised development backlog** with acceptance criteria.
3. **DEV-03 — Core database and persistence foundation** as the first implementation milestone.
4. **DEV-04 — Identity, organisations, workspaces and permissions.**
5. **DEV-05 — Document, obligation and evidence workflows.**
6. **DEV-06 — Reporting, approvals, audit and remaining modules.**

Implementation must preserve the existing working application and proceed incrementally, not as a rewrite. No code or repository changes are authorised by a design approval alone.

---

## 6. Existing application and repository checkpoint

### Confirmed repository checkpoint

- Repository: `Pedurabo/Covenant-Evidence-Desk`
- Branch: `evidence-integration`
- Last confirmed checkpoint commit: `355ee19c9fe75b90de49d47865199ad68453bd58`
- Commit message: **Checkpoint persistent PDF repository and recovery workflows**
- The checkpoint was pushed successfully in the earlier workflow.
- The GitHub default branch was changed to `evidence-integration` and verified by the user.
- Local `master` remained at `b2e0546`; no merge was performed.
- `.idea/` was intentionally excluded; `node_modules/` was excluded.
- The 11 committed files in that checkpoint were:
  - `.gitattributes`
  - `.github/workflows/backend-ci.yml`
  - `index.html`
  - `persistent-pdf-repository.js`
  - `repository-backup.js`
  - `repository-maintenance.js`
  - `server.js`
  - `tests/fixtures/r15c2/facility-original.pdf`
  - `tests/fixtures/r15c2/facility-revised.pdf`
  - `tests/pdf-import.integration.test.js`
  - `tests/r15c2-browser.cjs`

### Read-only source inspection findings retained

The existing application is a Node.js HTTP server with a browser interface. It already includes PDF import, SHA-256 fingerprints, PDF text extraction/page-level text, exact citation verification, selected amendment/deadline review logic, a persistent PDF repository, recovery, backup/restore, maintenance CLI, unit/integration/browser tests and backend CI.

Existing routes recorded:
- `GET /`
- `GET /sample`
- `GET /pdf/documents`
- `GET /pdf/documents/:sha256`
- `GET /pdf/documents/:sha256/original`
- `POST /pdf/import`
- `POST /review`

The server was recorded as binding to `127.0.0.1`, with configurable `CED_PORT` defaulting to 4176, maximum PDF size 25 MiB and maximum repository size 100 MiB.

The persistent PDF repository defaults to `%LOCALAPPDATA%\\CovenantEvidenceDesk`, with documents stored under `documents\\<sha256>\\` as `original.pdf`, `evidence.json` and `metadata.json`. Recovery checks hashes, sizes and metadata. The backup format is `COVENANT_EVIDENCE_DESK_BACKUP`, version 1, with a manifest and file size/SHA-256 checks.

Previously identified as not yet demonstrated by the inspected code: multi-organisation tenancy, authentication/RBAC, full evidence lifecycle, formal report approval engine, PostgreSQL, bidirectional synchronization, full audit service, notifications, search, dashboards, OCR and external API integration. These were source-inspection findings, not an exhaustive proof of absence.

Potential backup/restore hardening concerns previously identified for later assessment: unexpected root files outside the manifest/documents, symlink handling before validation, unsigned manifests, cleanup after a successful swap, destination races, and restore-function enforcement of stopped-server state (the CLI checks server state). These were observations only; no fix was authorised.

---

## 7. Approval and implementation boundaries

- **Approved** means the user approved the design specification or decision, not that the feature is implemented.
- P1-Z remains unapproved.
- P1-AN remains deferred.
- P1-AL approval does not authorise payroll processing, payments, bank transfers or statutory filings.
- P1-AM approval does not authorise live procurement, supplier engagement, awards, contracts, purchase orders or payments.
- P1-AK approval does not authorise real personnel-record changes.
- No design approval alone authorises code edits, schema migrations, configuration changes, commits, pushes, deployments, external communications or production operations.
- Preserve existing application functionality and uncommitted work.
- Development proceeds one milestone at a time, with verification and completion recorded before moving on.

## 8. Recovery status

This file is a **memory-derived archive** and should be treated as a reliable index of retained project decisions and scope, not as a substitute for missing verbatim source documents. The original full detailed bodies for several P1 milestones are not available in the retained memory. Their titles, known approval states and scope summaries have been preserved where available. Do not silently fill those gaps with invented detail.

---
*End of memory-derived design archive.*
