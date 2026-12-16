import test from 'node:test';
import assert from 'node:assert/strict';

import { answerWorkspaceQuestion } from '../src/utils/localAdvisor.js';

const sampleWorkspace = {
  organization: {
    name: 'Northstar Campus',
    state: 'West Bengal',
    tariffRate: 8.5,
    operatingHours: 12,
    carbonFactor: 0.82,
  },
  sites: [{ id: 1, name: 'Main Campus' }],
  rooms: [
    {
      id: 1,
      name: 'Physics Lab',
      block: 'Science Block',
      appliances: [{ name: 'Split AC', power_watts: 2000, load_factor: 1, standby_watts: 0 }],
      schedules: [{ day_of_week: 'Monday', start_time: '09:00', end_time: '13:00' }],
    },
  ],
  billRecords: [{ id: 10, biller: 'CESC', amount: 15000, status: 'due' }],
  tasks: [{ id: 20, title: 'Install AC timer', status: 'planned' }],
};

test('answerWorkspaceQuestion highlights top room waste and notes planning estimates', () => {
  const answer = answerWorkspaceQuestion('Where am I wasting the most electricity?', sampleWorkspace);
  assert.match(answer, /Physics Lab/);
  assert.match(answer, /planning estimates/i);
});

test('answerWorkspaceQuestion summarizes due bills on bill questions', () => {
  const answer = answerWorkspaceQuestion('How can I lower my monthly bill?', sampleWorkspace);
  assert.match(answer, /15,000/);
  assert.match(answer, /1 due\/overdue bill/i);
});

test('answerWorkspaceQuestion guides empty workspaces cleanly', () => {
  const answer = answerWorkspaceQuestion('Where should I start?', { organization: { name: 'Fresh Org' }, rooms: [], sites: [] });
  assert.match(answer, /0 rooms configured/i);
  assert.match(answer, /Section 08/);
});
