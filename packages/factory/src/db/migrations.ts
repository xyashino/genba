import { embeddedMigrationsOf } from '@repo/sqlite-kit/embedded-migrations';
import init from './migrations/0001_init.sql' with { type: 'text' };
import schedulerState from './migrations/0002_scheduler_state.sql' with { type: 'text' };
import stepEvidence from './migrations/0003_step_evidence.sql' with { type: 'text' };
import jobMetrics from './migrations/0004_job_metrics.sql' with { type: 'text' };
import orderType from './migrations/0005_order_type.sql' with { type: 'text' };
import eventsOutbox from './migrations/0006_events_outbox.sql' with { type: 'text' };
import journal from './migrations/meta/_journal.json' with { type: 'json' };

export const migrations = embeddedMigrationsOf({
  journal,
  sqlByTag: {
    '0001_init': init,
    '0002_scheduler_state': schedulerState,
    '0003_step_evidence': stepEvidence,
    '0004_job_metrics': jobMetrics,
    '0005_order_type': orderType,
    '0006_events_outbox': eventsOutbox,
  },
});
