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
declare const GENBA_VERSION: string | undefined;

/** Set by `--define` in the build script; absent when run from source. */
declare const GENBA_BUILD_COMMIT: string | undefined;

/** Absolute path of the Genba checkout; set by `--define` in the build script. */
declare const GENBA_SOURCE_DIR: string | undefined;
