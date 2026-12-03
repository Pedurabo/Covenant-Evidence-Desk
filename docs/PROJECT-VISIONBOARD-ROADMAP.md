# CovenantEvidenceDesk — Project VisionBoard and Development Roadmap

**Updated:** 3 December 2026  
**Repository:** Pedurabo/Covenant-Evidence-Desk  
**Branch:** evidence-integration  
**Current development checkpoint:** DEV-03 complete  
**Next development milestone:** DEV-04

## 1. Project vision

CovenantEvidenceDesk is a hybrid, multi-user covenant, compliance and evidence-management platform. It is designed to support local SQLite and hosted PostgreSQL deployments, controlled evidence management, obligation monitoring, verification, governance, professional reporting and optional offline-first synchronisation.

The platform must preserve evidence integrity, tenant isolation, accountability, controlled approvals and traceable decisions.

## 2. Development milestone register

| ID | Milestone | Status | Completion evidence |
|---|---|---|---|
| DEV-01 | Implementation-readiness assessment | COMPLETE | Read-only repository assessment completed. |
| DEV-02 | Prioritised development backlog and acceptance criteria | DELIVERED | Backlog and acceptance criteria prepared. |
| DEV-03 | Database and persistence foundation | COMPLETE | SQLite and PostgreSQL adapters, migrations, PDF catalog repositories, transaction handling and regression tests implemented. |
| DEV-04 | Identity, organisations, workspaces and authorization | NEXT | Implementation not yet completed. |
| DEV-05 | Document management and intelligence | PLANNED | Detailed implementation follows DEV-04. |
| DEV-06 | Agreements, obligations and amendments | PLANNED | Detailed implementation follows preceding milestones. |
| DEV-07 | Evidence verification and compliance decisions | PLANNED | Separate evidence verification from compliance determination. |
| DEV-08 | Reporting, approvals and audit | PLANNED | Formal review, approval and controlled release. |
| DEV-09 | Operational governance | PLANNED | Notifications, search, dashboards and configuration. |
| DEV-10 | Hybrid synchronization and deployment | PLANNED | Local/hosted synchronization and deployment controls. |
| DEV-11 | Integrations, accessibility and extended capabilities | PLANNED | Integrations, accessibility and enterprise extensions. |

A milestone is complete only when its implementation and applicable verification evidence satisfy its acceptance criteria. Design approval alone does not establish implementation completion.

## 3. Existing application capabilities to preserve

The existing application provides a working foundation that must be incrementally extended rather than rewritten.

- Node.js application and browser interface.
- PDF import and persistent filesystem repository.
- SHA-256 document fingerprinting.
- PDF text extraction and page-level evidence.
- Citation and exact-excerpt verification.
- Obligation and deadline review logic.
- Amendment review logic.
- Repository backup and recovery workflows.
- Existing automated tests and backend CI.

These capabilities remain subject to regression testing as new modules are introduced.

## 4. DEV-03 — Database and persistence foundation

**Status: COMPLETE**

Implemented and verified:

- SQLite database adapter using Node.js SQLite support.
- Versioned SQLite migrations with SHA-256 checksum verification.
- PostgreSQL database adapter using `pg`.
- PostgreSQL migration runner and read-only migration verifier.
- Initial relational schema for identity, tenancy, documents, agreements, obligations, amendments, evidence and audit records.
- SQLite and PostgreSQL PDF content catalog repositories.
- Shared repository selection and asynchronous repository contract.
- SQLite and PostgreSQL transaction handling.
- Transaction rollback and failure handling.
- Existing filesystem PDF repository preserved as the binary document store.
- PDF catalog reconciliation at application startup.
- Graceful application and database shutdown.
- SQLite and PostgreSQL startup verification.

Verification evidence:

- Combined persistence regression suite: 35 passed, 0 failed, 0 skipped.
- Existing application regression test: passed.
- PostgreSQL development database migrations: 2 verified.
- Application startup reconciled 3 PDF documents.
- SQLite and PostgreSQL application startup and graceful shutdown verified.

Git checkpoint:

- Implementation commit: `cf845a7`
- Integrated and pushed branch checkpoint: `29bf646`
- Branch: `evidence-integration`

## 5. Design and requirements milestones

### Architecture and requirements

- ADR-001 through ADR-019: APPROVED.
- P0-B Consolidated Product Requirements Baseline: APPROVED.
- P1-A Domain Model and Modular Architecture: APPROVED.
- P1-A1/A2 Data Dictionary and Authorization Matrix: APPROVED.
- P1-A3 Database Schema and Constraints: APPROVED.
- P1-A4 Database Migration and Implementation Plan: APPROVED.
- P1-B API Contracts and Application Service Design: APPROVED.
- P1-C Detailed API Contract Definitions: APPROVED.

### Detailed specifications

P1-D through P1-Y: APPROVED.

P1-AA through P1-AM: APPROVED.

Exceptions:

- P1-Z — Compliance, Legal and Regulatory Requirements Management: PENDING APPROVAL.
- P1-AN — Inventory, Asset Management and Stock Control: DEFERRED.

These statuses refer to design approval, not implementation completion.

## 6. Immediate next milestone — DEV-04

**Identity, Organisations, Workspaces and Authorization**

Implementation sequence:

1. Individual user accounts and secure credential handling.
2. Authentication and secure session lifecycle.
3. Login, logout, session expiry and revocation.
4. Organisation management and membership.
5. Workspace management and membership.
6. Role-based authorization and server-side permission enforcement.
7. Tenant and workspace isolation.
8. Separation-of-duties enforcement.
9. Focused security and regression testing.

Implementation constraints:

- Preserve DEV-03 and all existing PDF workflows.
- Keep SQLite and PostgreSQL behavior aligned.
- Never modify already-applied migrations; introduce new migrations.
- Enforce authorization on the server, not merely in the browser.
- Do not expose confidential records to unauthenticated or unauthorized users.
- Do not weaken audit, integrity or tenant-isolation controls.
- Do not commit, push or deploy implementation changes without the appropriate authorization.

## 7. Governance and change control

- Work sequentially through development milestones.
- Verify each milestone before marking it complete.
- Preserve working application functionality.
- Prefer focused tests over unnecessary repeated full builds.
- Record implementation and verification evidence.
- Keep design approval distinct from implementation authorization.
- Keep commits and deployments controlled.
- Preserve existing user files and uncommitted work.

## 8. Current project position

**Completed development:** DEV-01 and DEV-03.  
**Delivered planning:** DEV-02.  
**Next implementation milestone:** DEV-04.  
**Pending design approval:** P1-Z.  
**Deferred specification:** P1-AN.

The project is transitioning from foundational persistence into secure multi-user identity and authorization. The next major acceptance gate is a working, tested identity and tenant-access foundation.