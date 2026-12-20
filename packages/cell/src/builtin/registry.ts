import builderRole from './roles/suggest/builder/ROLE.md' with { type: 'text' };
import doctorRole from './roles/suggest/doctor/ROLE.md' with { type: 'text' };
import kaizenRole from './roles/builtin/kaizen/ROLE.md' with { type: 'text' };
import mechanicRole from './roles/builtin/mechanic/ROLE.md' with { type: 'text' };
import plannerRole from './roles/suggest/planner/ROLE.md' with { type: 'text' };
import rebaserRole from './roles/builtin/rebaser/ROLE.md' with { type: 'text' };

export const BUILTIN_ROLES = {
  planner: plannerRole,
  builder: builderRole,
  doctor: doctorRole,
  kaizen: kaizenRole,
  mechanic: mechanicRole,
  rebaser: rebaserRole,
} as const;

export type BuiltinRoleName = keyof typeof BUILTIN_ROLES;
