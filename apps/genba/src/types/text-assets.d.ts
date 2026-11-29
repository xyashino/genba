declare module '*.md' {
  const content: string;
  export default content;
}

declare module '*.yml' {
  const content: string;
  export default content;
}

declare module '*.sql' {
  const content: string;
  export default content;
}

/** Set by `--define` in the build script; absent when run from source. */
declare const GENBA_BUILD_COMMIT: string | undefined;
