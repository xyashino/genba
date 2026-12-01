1. (A) Turbo minimal code
2. (A) Omit comments by default; write self-explanatory code instead. Add a comment only to explain the *why* behind non-obvious logic, hidden constraints, or platform workarounds, never what the code already says. No commented-out code, no changelog or task references in comments.
   - Keep: `// Polyfill must load before the import: the SDK reads globalThis.fetch at load time`
   - Avoid: `/** Returns the user's name. */` above `getName()`, which restates the signature
3. (A) Inline exports. Declaration order top to bottom, one block per kind, never interleaved: (1) constants (private and exported together, a constant that module-level code reads at load time goes above its reader), (2) types/interfaces, (3) private helper functions, (4) exported functions. No `const` / `interface` / `const` alternation.
