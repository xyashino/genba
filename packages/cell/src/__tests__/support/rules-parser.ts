const RULES_SECTION =
  /## Rules\n([\s\S]*?)(?=\n## (?:Skills|Wiki|Station Inputs|Output Files|Reporting)\n|$)/;
const INLINED_RULE_HEADING = /^### (\S+)$/gm;
const LISTED_RULE_PATH = /`([^`]+)`/g;

export const reportedRules = (prompt: string): string[] => {
  const section = RULES_SECTION.exec(prompt)?.[1] ?? '';
  const inlined = [...section.matchAll(INLINED_RULE_HEADING)].map(
    (match) => match[1]!,
  );
  if (inlined.length > 0) return inlined;
  return [...section.matchAll(LISTED_RULE_PATH)].map((match) => match[1]!);
};
