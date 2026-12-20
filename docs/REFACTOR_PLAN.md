# Refactor plan for the largest files

Not done in the hardening change on purpose: these files are large, central and need the full backend suite with a generated Prisma client to refactor safely. Do them one at a time, each in its own pull request, with the existing tests green before and after.

| File | Lines | Suggested split |
| --- | --- | --- |
| `backend/controllers/campaignController.js` | ~1200 | `campaignCrud`, `campaignDrafts` (AI drafts and scoring), `campaignSend` (queueing and sending), `campaignAnalytics` |
| `backend/services/replyDetectionService.js` | ~1200 | `imapClient` (connection and polling), `replyMatching` (thread and lead matching), `replyClassifier`, `replyPersistence` |
| `backend/services/aiEmailService.js` | ~750 | prompt building, provider call and fallback, output parsing and scoring |
| `backend/controllers/leadController.js` | ~680 | list and filter, bulk actions, import and export |

## Unfinished or experimental modules
The data model has ~60 models. Several areas look like scaffolding rather than finished features (for example blockchain, commissions, territories, surveys, contracts). Decide per module: finish it, hide it behind a feature flag, or delete it with its routes, controller and tables. Dead modules still widen the attack surface and slow every migration.
