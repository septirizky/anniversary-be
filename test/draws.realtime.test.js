import assert from 'node:assert/strict';
import { test } from 'node:test';
import { emitDrawUpdate } from '../src/modules/draws/draw.realtime.js';

test('lucky draw events fan out to operator and stage rooms after persistence', () => {
  const deliveries = [];
  const makeOperator = (rooms) => ({
    to(room) { return makeOperator([...rooms, room]); },
    emit(event, payload) { deliveries.push({ rooms, event, payload }); },
  });
  const payload = { id: 'draw-1', status: 'WINNER_LOCKED', winner: null };
  emitDrawUpdate({ to: (room) => makeOperator([room]) }, 'draw:animation-start', payload);
  assert.deepEqual(deliveries, [{ rooms: ['draw:operators', 'draw:stage'], event: 'draw:animation-start', payload }]);
  assert.doesNotThrow(() => emitDrawUpdate(null, 'draw:winner-revealed', {}));
});
