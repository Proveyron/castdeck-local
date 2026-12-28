import test from 'node:test';
import assert from 'node:assert/strict';
import { formatTime, nextPlaylistIndex, normalizePlaylist, effectiveDuration, serializePlaylistItem } from '../public/js/studio/scene-playlist.js';
import { isAutoPortrait } from '../public/js/studio/source-orientation.js';

test('formatTime formats mm:ss safely', () => {
  assert.equal(formatTime(0), '00:00');
  assert.equal(formatTime(65.8), '01:05');
  assert.equal(formatTime(3661), '1:01:01');
  assert.equal(formatTime(-5), '00:00');
  assert.equal(formatTime(NaN), '00:00');
});

test('nextPlaylistIndex handles single-item and multi-item loop modes', () => {
  // Single item
  assert.equal(nextPlaylistIndex(0, 1, 'all', 1, { auto: true }), 0);
  assert.equal(nextPlaylistIndex(0, 1, 'one', 1, { auto: true }), 0);
  assert.equal(nextPlaylistIndex(0, 1, 'none', 1, { auto: true }), -1);

  // Multi item auto-advance
  assert.equal(nextPlaylistIndex(0, 3, 'all', 1, { auto: true }), 1);
  assert.equal(nextPlaylistIndex(2, 3, 'all', 1, { auto: true }), 0);
  assert.equal(nextPlaylistIndex(2, 3, 'none', 1, { auto: true }), -1);
  assert.equal(nextPlaylistIndex(1, 3, 'one', 1, { auto: true }), 1);

  // Manual prev/next
  assert.equal(nextPlaylistIndex(0, 3, 'all', -1, { auto: false }), 2);
  assert.equal(nextPlaylistIndex(0, 3, 'none', -1, { auto: false }), 0);
});

test('normalizePlaylist sanitizes defaults, trim marks and keeps valid entries', () => {
  const pl = normalizePlaylist({
    items: [
      { name: 'VT 1', url: 'blob:1', duration: 12, inSec: 2, outSec: 9 },
      { name: 'Bad' },
      { name: 'VT 2', url: 'blob:2', duration: 10, inSec: 5, outSec: 3 },
    ],
    activeIdx: 99,
    loopMode: 'invalid',
    onEnter: 'resume',
    onLeave: 'keep',
    onEnd: 'cutScene',
    endSceneId: 'sc-outro',
  });
  assert.equal(pl.items.length, 2);
  assert.equal(pl.items[0].inSec, 2);
  assert.equal(pl.items[0].outSec, 9);
  assert.equal(pl.items[1].inSec, 5);
  assert.equal(pl.items[1].outSec, 0);
  assert.equal(effectiveDuration(pl.items[0]), 7);
  assert.equal(effectiveDuration(pl.items[1]), 5);
  assert.equal(pl.activeIdx, 1);
  assert.equal(pl.loopMode, 'all');
  assert.equal(pl.autoplay, true);
  assert.equal(normalizePlaylist({ items: [], autoplay: false }).autoplay, false);
  assert.equal(normalizePlaylist({ items: [] }).onEnter, 'resume');
  assert.equal(normalizePlaylist({ items: [], onEnter: 'restart' }).onEnter, 'restart');
  assert.equal(pl.onEnter, 'resume');
  assert.equal(pl.onLeave, 'keep');
  assert.equal(pl.onEnd, 'cutScene');
  assert.equal(pl.endSceneId, 'sc-outro');
});

test('isAutoPortrait enables blurred background for vertical media & playlists in 16:9', () => {
  const plSrc = { kind: 'media', isPlaylist: true, camOff: false };
  const vidSrc = { kind: 'media', camOff: false };
  const audSrc = { kind: 'media', camOff: true };
  assert.equal(isAutoPortrait({ source: plSrc, vw: 1080, vh: 1920, vertical: false }), true);
  assert.equal(isAutoPortrait({ source: vidSrc, vw: 720, vh: 1280, vertical: false }), true);
  assert.equal(isAutoPortrait({ source: vidSrc, vw: 1920, vh: 1080, vertical: false }), false);
  assert.equal(isAutoPortrait({ source: plSrc, vw: 1080, vh: 1920, vertical: true }), false);
  assert.equal(isAutoPortrait({ source: audSrc, vw: 1080, vh: 1920, vertical: false }), false);
});

test('serializePlaylistItem strips ephemeral blob URLs and preserves trims + durable keys', () => {
  const s1 = serializePlaylistItem({ id: 'p1', name: 'Clip A', url: 'blob:http://localhost/abc', blobKey: 'st:p1', inSec: 3, outSec: 12, duration: 20 });
  assert.equal(s1.persistUrl, '');
  assert.equal(s1.blobKey, 'st:p1');
  assert.equal(s1.inSec, 3);
  assert.equal(s1.outSec, 12);
  const s2 = serializePlaylistItem({ id: 'p2', name: 'Clip B', url: '/recordings/demo.mp4', inSec: 5, outSec: 2, duration: 15 });
  assert.equal(s2.persistUrl, '/recordings/demo.mp4');
  assert.equal(s2.outSec, 0);
});
