export type CheckOutcome = 'passing' | 'failing' | 'pending';

export type PrCheck = { name: string; outcome: CheckOutcome };

export type CiState = CheckOutcome | 'none';

export type CiSummary = { state: CiState; failed: string[] };

export const summarizeChecks = (checks: readonly PrCheck[]): CiSummary => {
  const failed = [
    ...new Set(
      checks
        .filter(({ outcome }) => outcome === 'failing')
        .map(({ name }) => name),
    ),
  ];
  if (failed.length > 0) return { state: 'failing', failed };
  if (checks.some(({ outcome }) => outcome === 'pending')) {
    return { state: 'pending', failed };
  }
  return { state: checks.length > 0 ? 'passing' : 'none', failed };
};
