---
scope: repo
summary: Remove delivered order files in the delivery PR
why: Delivered orders stayed in orders/ after merge and were queued again on import
---

- `deliver` deletes `orders/<slug>.md` in its own commit before pushing, when the file is tracked
- Untracked order files are left alone
- Removed the 9 delivered order files from `orders/`
