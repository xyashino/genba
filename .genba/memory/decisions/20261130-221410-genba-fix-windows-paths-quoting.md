---
scope: genba
summary: Normalize Windows paths and shell quoting in prompts
why: Compiled Windows binaries, backslash paths and POSIX-only quoting broke self-spawn, station prompts and path guards
---

- `isCompiledEntry` recognizes Bun's Windows `B:/~BUN/` virtual root next to POSIX `/$bunfs/`
- Shared `toPosixPath` and `isEscapingPath` in `@repo/line/runtime-paths` for prompt paths and path guards
- Operator command quotes Windows args with double quotes; POSIX keeps single quotes
- Manifest rules/wiki folders and role rule paths reject drive roots, UNC shares and backslash `..` traversal
- Manifest rules/wiki folders written with backslashes are stored with forward slashes
