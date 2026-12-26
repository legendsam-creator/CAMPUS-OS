# ADR-010: School-local-first CampusOS architecture

- Status: Accepted
- Decision date: 2026-12-26
- Priority: Minimise recurring cost while preserving school control, offline operation and portability.

## Context

CampusOS is intended to become a school learning environment, not merely a hosted school portal. Schools may have inconsistent internet access, constrained budgets and requirements to retain control over learner information. The first software slice uses a React/TypeScript PWA, a Fastify API, PostgreSQL and IndexedDB. Previous documentation described a managed backend as the default, which no longer reflects the selected direction.

Development still needs low-cost collaboration and automated validation. That does not justify making a managed cloud database or development platform a dependency of the eventual school runtime.

## Decision

Adopt a **school-local-first architecture with an optional cloud control plane**.

1. Each school can operate the CampusOS API and standard PostgreSQL database on a school-controlled server or other locally managed host.
2. Student and teacher devices access the school service over the local network. The PWA caches the app shell, downloaded learning resources and locally created work. It synchronises with the school server when connectivity returns.
3. Core lessons, notes, assignments, submissions and teacher feedback must continue to work on the school network without an external cloud service.
4. A cloud control plane may later provide software distribution, central fleet administration, licence/entitlement management and aggregated service status. It is optional and is not implemented in the current slice.
5. Use standard PostgreSQL interfaces and portable migrations. A managed PostgreSQL provider may be used for development and automated tests, but production school data must not depend on that provider.
6. Use private GitHub source control and hosted CI where available. Do not require Docker on the developer's laptop. Specialised hardware and a custom operating system are deferred until the software has been validated on existing devices.

## Consequences

### Benefits

- Avoids mandatory per-school managed-database subscriptions for core operation.
- Keeps classroom workflows available when internet access is unavailable.
- Gives schools control over where learner data is stored and how backups are managed.
- Reduces database vendor lock-in by keeping the application on standard PostgreSQL.
- Allows low-cost cloud development and CI without turning those services into production dependencies.
- Supports staged introduction of school hardware after the software is proven.

### Costs and responsibilities

- Each school or deployment operator must provision, secure, monitor and update its local host and PostgreSQL database.
- Backups, restore drills, power protection, local network availability, database upgrades and incident response become explicit operational responsibilities.
- Remote support and central fleet management are more complex until the optional control plane is designed and implemented.
- Schools need a documented installation, upgrade, backup and recovery process before any pilot.

## Security and release conditions

This decision does not make the current vertical slice production-ready. Before a school pilot:

- Implement and independently test tenant isolation, including database-level protections where appropriate.
- Complete a threat model and Kenyan data-protection/child-data assessment.
- Define encryption in transit and at rest, secret storage, signing-key rotation and staff authentication/recovery.
- Verify role and class authorization, audit integrity and safe administrative workflows.
- Test backup/restore, local-network failure, device loss, offline conflict handling and supported Android/browser versions.
- Complete accessibility, content licensing, school agreements and operational ownership reviews.
- Use fictional data only in development and CI.

## Alternatives considered

### Managed cloud backend as the default

Rejected for the core school runtime because it introduces recurring provider dependence and makes classroom operation more sensitive to internet availability. It remains acceptable for temporary development/testing.

### Cloud database as the only data plane

Rejected because the school should be able to run core teaching workflows locally and retain control of learner data.

### Custom hardware or custom operating system first

Deferred. Validate the software on existing devices before introducing procurement, manufacturing or device-maintenance costs.

## Revisit triggers

Revisit this decision if school pilots demonstrate that local operations are not maintainable, if a school network cannot reliably serve the required devices, or if a future funding/hosting agreement materially changes the cost and data-governance trade-offs. Any change must preserve an exportable standard PostgreSQL data layer and an offline-capable client.