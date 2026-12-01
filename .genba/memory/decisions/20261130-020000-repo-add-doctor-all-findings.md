---
scope: repo
summary: Ask the doctor to report every blocking finding in one audit
why: Audits raised new findings in later rounds, which used up the audit retries of 9 orders
---

- Doctor role (built-in and `.genba/roles/doctor.md`) reviews the whole diff before the verdict
- Doctor lists every blocking finding, not only the first ones, and checks the rest of the diff for other cases of each defect
- Audit retry limit unchanged; measure the effect of the role change first
