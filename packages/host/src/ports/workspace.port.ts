export type WorkspacePort = {
  /** stops and removes genba's hc terminals carrying this workspace label */
  remove(label: string): Promise<void>;
};
