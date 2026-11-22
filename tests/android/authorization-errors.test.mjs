import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { isPermanentAuthorizationError } from '../../src/lib/authorization-errors.ts';

const WORKSPACE = process.cwd();

test('Authorization errors - RLS and permission failures are permanent', () => {
  assert.equal(isPermanentAuthorizationError({ code: '42501' }), true);
  assert.equal(
    isPermanentAuthorizationError({
      message: 'new row violates row-level security policy for table "inventory_items"',
    }),
    true
  );
  assert.equal(
    isPermanentAuthorizationError({ message: 'permission denied for table stores' }),
    true
  );
  assert.equal(isPermanentAuthorizationError({ status: 401 }), true);
  assert.equal(isPermanentAuthorizationError({ status: 403 }), true);
  assert.equal(isPermanentAuthorizationError({ code: 'PGRST301' }), true);
  assert.equal(isPermanentAuthorizationError({ message: 'JWT expired' }), true);
  assert.equal(isPermanentAuthorizationError({ message: 'invalid JWT' }), true);
});

test('Authorization errors - transient failures still retry', () => {
  assert.equal(isPermanentAuthorizationError({ message: 'Failed to fetch' }), false);
  assert.equal(isPermanentAuthorizationError({ status: 500, message: 'Internal Server Error' }), false);
  assert.equal(isPermanentAuthorizationError({ code: '23505' }), false);
  assert.equal(isPermanentAuthorizationError(null), false);
  assert.equal(isPermanentAuthorizationError(undefined), false);
  assert.equal(isPermanentAuthorizationError('some string'), false);
});

test('Offline queue - authorization failures stop retries but keep the mutation', () => {
  const queue = fs.readFileSync(
    path.join(WORKSPACE, 'src/lib/mutation-queue.ts'),
    'utf8'
  );

  assert.match(queue, /import \{ isPermanentAuthorizationError \}/);
  assert.match(queue, /const permanentAuthFailure = isPermanentAuthorizationError\(err\)/);
  assert.match(queue, /permanentAuthFailure \|\| newRetryCount >= MAX_RETRIES/);
  assert.match(queue, /if \(permanentAuthFailure\) \{[\s\S]*?continue;/);

  // The queue is only cleared after a successful server response.
  const successRemoval = queue.indexOf('this.setQueue(updatedQueue);');
  assert.ok(successRemoval > 0);
  assert.match(queue, /if \(error\) \{\s*throw error;\s*\}/);
});

test('Offline storage - local cache is written before the remote request', () => {
  const storage = fs.readFileSync(path.join(WORKSPACE, 'src/lib/storage.ts'), 'utf8');

  const addLocal = storage.indexOf('this.setLocalItems(updated);');
  const addRemote = storage.indexOf(".from('inventory_items').insert");
  assert.ok(addLocal > 0 && addRemote > addLocal, 'addItem must persist locally first');

  const updateLocal = storage.indexOf('this.setLocalItems([...currentItems]);');
  const updateRemote = storage.indexOf(".from('inventory_items').update");
  assert.ok(updateLocal > 0 && updateRemote > updateLocal, 'updateItem must persist locally first');

  const deleteLocal = storage.indexOf('this.setLocalItems(filtered);');
  const deleteRemote = storage.indexOf(".from('inventory_items').delete");
  assert.ok(deleteLocal > 0 && deleteRemote > deleteLocal, 'deleteItem must persist locally first');

  assert.match(storage, /mutationQueue\.enqueue\('INSERT'/);
  assert.match(storage, /mutationQueue\.enqueue\('UPDATE'/);
  assert.match(storage, /mutationQueue\.enqueue\('DELETE'/);
});
