import assert from 'node:assert/strict';
import test from 'node:test';

import { serializeCsv } from '../src/utils/csv.js';

test('CSV output quotes cells and neutralizes spreadsheet formulas', () => {
  const csv = serializeCsv([
    ['plain', 'quoted'],
    ['=1+1', '  =HYPERLINK("https://attacker.invalid")'],
    ['\t+SUM(1,1)', '-2', '@name'],
  ]);

  assert.equal(
    csv,
    '"plain","quoted"\r\n"\'=1+1","\'  =HYPERLINK(""https://attacker.invalid"")"\r\n"\'\t+SUM(1,1)","\'-2","\'@name"',
  );
});
