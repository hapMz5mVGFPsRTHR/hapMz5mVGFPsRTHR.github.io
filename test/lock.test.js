import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createKeyFile, unlock } from '../js/lock.js';

const text = blob => blob.text();

test('Richtiges Passwort öffnet, falsches nicht', async () => {
  const { text: file, lock } = await createKeyFile('richtig-langes-passwort');
  const secret = await lock.encrypt(new Blob(['geheim']));
  assert.ok(!(await secret.text()).includes('geheim'));
  assert.equal(await text(await (await unlock(file, 'richtig-langes-passwort')).decrypt(secret)), 'geheim');
  await assert.rejects(unlock(file, 'falsch'), /Falsches Passwort/);
  await assert.rejects(unlock('kaputt', 'x'), /Falsches Passwort/);
});

test('Neues Passwort: alte Dateien bleiben lesbar, altes Passwort gilt nicht mehr', async () => {
  const { lock } = await createKeyFile('erstes-passwort');
  const secret = await lock.encrypt(new Blob(['alt']));
  const file = await lock.reseal('zweites-passwort');
  assert.equal(await text(await (await unlock(file, 'zweites-passwort')).decrypt(secret)), 'alt');
  await assert.rejects(unlock(file, 'erstes-passwort'), /Falsches Passwort/);
});

test('Fremde oder veränderte Daten werden erkannt', async () => {
  const { lock } = await createKeyFile('passwort-passwort');
  await assert.rejects(lock.decrypt(new Blob(['nicht verschlüsselt, aber lang genug'])), /nicht entschlüsseln/);
  const data = new Uint8Array(await (await lock.encrypt(new Blob(['x']))).arrayBuffer());
  data[20] ^= 1;
  await assert.rejects(lock.decrypt(new Blob([data])), /nicht entschlüsseln/);
});
