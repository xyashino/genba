import builderRole from './roles/builder/ROLE.md' with { type: 'text' };
import doctorRole from './roles/doctor/ROLE.md' with { type: 'text' };
import kaizenRole from './roles/kaizen/ROLE.md' with { type: 'text' };
import mechanicRole from './roles/mechanic/ROLE.md' with { type: 'text' };
import plannerRole from './roles/planner/ROLE.md' with { type: 'text' };
import rebaserRole from './roles/rebaser/ROLE.md' with { type: 'text' };

export const BUILTIN_ROLES = {
  planner: plannerRole,
  builder: builderRole,
  doctor: doctorRole,
  kaizen: kaizenRole,
  mechanic: mechanicRole,
  rebaser: rebaserRole,
} as const;

export type BuiltinRoleName = keyof typeof BUILTIN_ROLES;
