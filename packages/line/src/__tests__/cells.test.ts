import { describe, expect, it } from 'vitest';
import { logsCommandOf } from '../cells.ts';

describe('logsCommandOf', () => {
  it('builds watch --full --clear command for a cell', () => {
    expect(logsCommandOf(['/usr/local/bin/genba'], 'cell-1')).toBe(
      '/usr/local/bin/genba watch --full --clear --cell cell-1',
    );
  });

  it('quotes arguments containing spaces', () => {
    expect(logsCommandOf(['/tmp/my genba'], 'cell-2')).toBe(
      "'/tmp/my genba' watch --full --clear --cell cell-2",
    );
  });
});
