import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createServer } from '../server.js';

const TINY_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const TINY_PNG_DATA_URL = `data:image/png;base64,${TINY_PNG_BASE64}`;

async function startTestServer() {
  const tmpBase = await fs.mkdtemp(path.join(os.tmpdir(), '3d-org-test-'));
  const dataDir = path.join(tmpBase, 'data');
  const oneDriveDir = path.join(tmpBase, 'OneDrive3D');

  const folderModel = path.join(oneDriveDir, 'HoH_2026_Living Symbol');
  await fs.mkdir(path.join(folderModel, 'Preview'), { recursive: true });
  await fs.mkdir(path.join(folderModel, 'Supported'), { recursive: true });
  await fs.writeFile(
    path.join(folderModel, 'Preview', 'cover.png'),
    Buffer.from(TINY_PNG_BASE64, 'base64')
  );
  await fs.writeFile(path.join(folderModel, 'Supported', 'living_symbol.lys'), 'fake lys');
  await fs.writeFile(path.join(folderModel, 'living_symbol_base.stl'), 'fake stl');

  const singleFile = path.join(oneDriveDir, 'Superman_Classic.stl');
  await fs.writeFile(singleFile, 'fake superman stl');

  const outsideFile = path.join(tmpBase, 'outside.png');
  await fs.writeFile(outsideFile, Buffer.from(TINY_PNG_BASE64, 'base64'));

  const server = createServer({ dataDir });
  await server.store.ensureDirs();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  return {
    baseUrl,
    tmpBase,
    dataDir,
    oneDriveDir,
    folderModel,
    singleFile,
    async close() {
      await new Promise((resolve) => server.close(resolve));
      await fs.rm(tmpBase, { recursive: true, force: true });
    }
  };
}

async function apiJson(baseUrl, route, options = {}) {
  const res = await fetch(`${baseUrl}${route}`, options);
  const data = await res.json();
  return { status: res.status, data };
}

test('Full API lifecycle: config, browse, inspect, CRUD, images, snapshots, tags, and safe delete', async (t) => {
  const ctx = await startTestServer();
  t.after(() => ctx.close());

  // 1. Configure OneDrive root
  const cfgPut = await apiJson(ctx.baseUrl, '/api/config', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ oneDriveRoot: ctx.oneDriveDir })
  });
  assert.equal(cfgPut.status, 200);
  assert.equal(cfgPut.data.oneDriveRoot, path.resolve(ctx.oneDriveDir));

  // 2. Browse OneDrive root (nothing in library yet)
  const browse1 = await apiJson(ctx.baseUrl, '/api/fs/browse');
  assert.equal(browse1.status, 200);
  assert.equal(browse1.data.entries.length, 2);
  assert.equal(browse1.data.entries[0].type, 'folder');
  assert.equal(browse1.data.entries[0].inLibrary, false);
  assert.equal(browse1.data.entries[1].type, 'file');
  assert.equal(browse1.data.entries[1].inLibrary, false);

  // 3. Inspect folder model
  const inspectFolder = await apiJson(
    ctx.baseUrl,
    `/api/fs/inspect?path=${encodeURIComponent(ctx.folderModel)}`
  );
  assert.equal(inspectFolder.status, 200);
  assert.equal(inspectFolder.data.type, 'folder');
  assert.equal(inspectFolder.data.suggestedName, 'HoH_2026_Living Symbol');
  assert.equal(inspectFolder.data.snapshot.fileCount, 3);
  assert.deepEqual(inspectFolder.data.snapshot.imageCandidates, ['Preview/cover.png']);

  // 4. Create folder item importing image from folder
  const createFolder = await apiJson(ctx.baseUrl, '/api/items', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      path: ctx.folderModel,
      tags: ['Hall of Heroes', 'Living Symbol', 'Fantasy', 'fantasy'],
      notes: 'Test folder model',
      imageFromRelativePath: 'Preview/cover.png'
    })
  });
  assert.equal(createFolder.status, 201);
  const folderItem = createFolder.data.item;
  assert.equal(folderItem.pathMode, 'relative');
  assert.equal(folderItem.path, 'HoH_2026_Living Symbol');
  assert.deepEqual(folderItem.tags, ['Hall of Heroes', 'Living Symbol', 'Fantasy']);
  assert.equal(folderItem.image, `${folderItem.id}.png`);

  // Verify local image was copied and is served over HTTP
  const imgRes = await fetch(`${ctx.baseUrl}/images/${folderItem.image}`);
  assert.equal(imgRes.status, 200);

  // 5. Duplicate path rejected with 409
  const dupCreate = await apiJson(ctx.baseUrl, '/api/items', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ path: ctx.folderModel })
  });
  assert.equal(dupCreate.status, 409);

  // 6. Create single file item with pasted dataUrl image
  const createFile = await apiJson(ctx.baseUrl, '/api/items', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      path: ctx.singleFile,
      tags: ['Superman', 'DC Comics', 'Printed'],
      imageDataUrl: TINY_PNG_DATA_URL
    })
  });
  assert.equal(createFile.status, 201);
  const fileItem = createFile.data.item;
  assert.equal(fileItem.type, 'file');
  assert.equal(fileItem.name, 'Superman_Classic');
  assert.equal(fileItem.snapshot.fileName, 'Superman_Classic.stl');

  // 7. Browse confirms both are marked inLibrary
  const browse2 = await apiJson(ctx.baseUrl, '/api/fs/browse');
  assert.equal(browse2.data.entries.every((e) => e.inLibrary === true), true);

  // 8. Path traversal on image-from-path is blocked
  const traversal = await apiJson(
    ctx.baseUrl,
    `/api/items/${folderItem.id}/image-from-path`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ relativePath: '../../outside.png' })
    }
  );
  assert.equal(traversal.status, 400);

  // 9. Refresh snapshot detects newly added file in mock OneDrive folder
  await fs.writeFile(path.join(ctx.folderModel, 'extra_sword.stl'), 'extra');
  const refreshed = await apiJson(
    ctx.baseUrl,
    `/api/items/${folderItem.id}/refresh-snapshot`,
    { method: 'POST' }
  );
  assert.equal(refreshed.status, 200);
  assert.equal(refreshed.data.item.snapshot.fileCount, 4);

  // 10. Tag rename/merge deduplicates cleanly
  const updateTags = await apiJson(ctx.baseUrl, `/api/items/${fileItem.id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ tags: ['Superman', 'DC Comics', 'DCComics', 'Printed'] })
  });
  assert.equal(updateTags.status, 200);

  const renameTag = await apiJson(ctx.baseUrl, '/api/tags/rename', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: 'DCComics', to: 'DC Comics' })
  });
  assert.equal(renameTag.status, 200);
  assert.equal(renameTag.data.updatedCount, 1);
  const mergedItem = renameTag.data.items.find((it) => it.id === fileItem.id);
  assert.deepEqual(mergedItem.tags, ['Superman', 'DC Comics', 'Printed']);

  // 11. Tag delete removes tag across items
  const deleteTag = await apiJson(ctx.baseUrl, '/api/tags/delete', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ tag: 'Printed' })
  });
  assert.equal(deleteTag.status, 200);
  const afterDelTag = deleteTag.data.items.find((it) => it.id === fileItem.id);
  assert.deepEqual(afterDelTag.tags, ['Superman', 'DC Comics']);

  // 12. Delete item removes local image but preserves OneDrive source files
  const delItem = await apiJson(ctx.baseUrl, `/api/items/${folderItem.id}`, {
    method: 'DELETE'
  });
  assert.equal(delItem.status, 200);
  const imgAfterDel = await fetch(`${ctx.baseUrl}/images/${folderItem.image}`);
  assert.equal(imgAfterDel.status, 404);
  // OneDrive folder still exists
  const statOneDrive = await fs.stat(ctx.folderModel);
  assert.equal(statOneDrive.isDirectory(), true);
});

test('Bulk STL scan, import, gallery cover switching, bulk tags, and gallery cleanup', async (t) => {
  const ctx = await startTestServer();
  t.after(() => ctx.close());

  const pngBytes = Buffer.from(TINY_PNG_BASE64, 'base64');
  const dungeonDir = path.join(ctx.oneDriveDir, 'Dungeon_Tiles');
  await fs.mkdir(dungeonDir, { recursive: true });

  // Create STLs including a prefix-collision pair (Wall vs Wall_Straight_A) and a Door without iso_se
  await fs.writeFile(path.join(dungeonDir, 'DNG_001_Wall.stl'), 'stl wall');
  await fs.writeFile(path.join(dungeonDir, 'DNG_001_Wall_iso_se.png'), pngBytes);
  await fs.writeFile(path.join(dungeonDir, 'DNG_001_Wall_dungeondraft.png'), pngBytes);

  await fs.writeFile(path.join(dungeonDir, 'DNG_001_Wall_Straight_A.stl'), 'stl wall straight');
  await fs.writeFile(path.join(dungeonDir, 'DNG_001_Wall_Straight_A_dungeondraft.png'), pngBytes);
  await fs.writeFile(path.join(dungeonDir, 'DNG_001_Wall_Straight_A_iso_ne.png'), pngBytes);
  await fs.writeFile(path.join(dungeonDir, 'DNG_001_Wall_Straight_A_iso_nw.png'), pngBytes);
  await fs.writeFile(path.join(dungeonDir, 'DNG_001_Wall_Straight_A_iso_se.png'), pngBytes);
  await fs.writeFile(path.join(dungeonDir, 'DNG_001_Wall_Straight_A_iso_sw.png'), pngBytes);
  await fs.writeFile(path.join(dungeonDir, 'DNG_001_Wall_Straight_A_top.png'), pngBytes);

  await fs.writeFile(path.join(dungeonDir, 'DNG_002_Door_A.stl'), 'stl door');
  await fs.writeFile(path.join(dungeonDir, 'DNG_002_Door_A_top.png'), pngBytes);
  await fs.writeFile(path.join(dungeonDir, 'DNG_002_Door_A_dungeondraft.png'), pngBytes);

  await apiJson(ctx.baseUrl, '/api/config', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ oneDriveRoot: ctx.oneDriveDir })
  });

  // 1. Scan bulk STL folder
  const scan = await apiJson(
    ctx.baseUrl,
    `/api/fs/scan-bulk-stl?path=${encodeURIComponent(dungeonDir)}`
  );
  assert.equal(scan.status, 200);
  assert.equal(scan.data.items.length, 3);

  const wallShort = scan.data.items.find((it) => it.fileName === 'DNG_001_Wall.stl');
  const wallStraight = scan.data.items.find((it) => it.fileName === 'DNG_001_Wall_Straight_A.stl');
  const door = scan.data.items.find((it) => it.fileName === 'DNG_002_Door_A.stl');

  // Verify display names replace underscores with spaces
  assert.equal(wallShort.displayName, 'DNG 001 Wall');
  assert.equal(wallStraight.displayName, 'DNG 001 Wall Straight A');
  assert.equal(door.displayName, 'DNG 002 Door A');

  // Verify longest-stem matching & _dungeondraft exclusion
  assert.equal(wallShort.matchedImages.length, 1);
  assert.equal(wallShort.coverImage, 'DNG_001_Wall_iso_se.png');

  assert.equal(wallStraight.matchedImages.length, 5);
  assert.equal(wallStraight.coverImage, 'DNG_001_Wall_Straight_A_iso_se.png');
  assert.equal(wallStraight.matchedImages[0].label, 'ISO SE');
  assert.equal(wallStraight.matchedImages[0].isCover, true);
  assert.equal(
    wallStraight.matchedImages.some((m) => m.fileName.includes('dungeondraft')),
    false
  );

  // Verify fallback cover when iso_se is missing
  assert.equal(door.matchedImages.length, 1);
  assert.equal(door.coverImage, 'DNG_002_Door_A_top.png');
  assert.equal(door.coverLabel, 'Top');

  // 2. Bulk import all 3 STLs with shared tags
  const bulkRes = await apiJson(ctx.baseUrl, '/api/items/bulk-stl', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      folderPath: dungeonDir,
      fileNames: ['DNG_001_Wall.stl', 'DNG_001_Wall_Straight_A.stl', 'DNG_002_Door_A.stl'],
      tags: ['Terrain', 'Tile', 'Dungeon', 'Fantasy']
    })
  });
  assert.equal(bulkRes.status, 201);
  assert.equal(bulkRes.data.totalCreated, 3);
  assert.equal(bulkRes.data.totalSkipped, 0);

  const importedStraight = bulkRes.data.created.find((it) => it.name === 'DNG 001 Wall Straight A');
  const importedWall = bulkRes.data.created.find((it) => it.name === 'DNG 001 Wall');
  const importedDoor = bulkRes.data.created.find((it) => it.name === 'DNG 002 Door A');

  assert.equal(importedStraight.gallery.length, 5);
  assert.equal(importedStraight.image, importedStraight.gallery[0].filename);
  assert.deepEqual(importedStraight.tags, ['Terrain', 'Tile', 'Dungeon', 'Fantasy']);

  // Verify gallery images are copied and served
  for (const g of importedStraight.gallery) {
    const res = await fetch(`${ctx.baseUrl}/images/${g.filename}`);
    assert.equal(res.status, 200);
  }

  // 3. Re-running bulk import skips already-imported STLs
  const reimport = await apiJson(ctx.baseUrl, '/api/items/bulk-stl', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      folderPath: dungeonDir,
      tags: ['Extra']
    })
  });
  assert.equal(reimport.status, 200);
  assert.equal(reimport.data.totalCreated, 0);
  assert.equal(reimport.data.totalSkipped, 3);

  // 4. Switch cover image to another gallery angle without deleting the old cover
  const altCover = importedStraight.gallery[1].filename;
  const coverSwitch = await apiJson(ctx.baseUrl, `/api/items/${importedStraight.id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ coverFilename: altCover })
  });
  assert.equal(coverSwitch.status, 200);
  assert.equal(coverSwitch.data.item.image, altCover);
  const origStillServed = await fetch(`${ctx.baseUrl}/images/${importedStraight.gallery[0].filename}`);
  assert.equal(origStillServed.status, 200);

  // 5. Bulk tag add & remove
  const bulkAdd = await apiJson(ctx.baseUrl, '/api/items/bulk-tags', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      ids: [importedWall.id, importedStraight.id],
      addTags: ['Wall', 'dungeon']
    })
  });
  assert.equal(bulkAdd.status, 200);
  assert.equal(bulkAdd.data.updatedCount, 2);
  for (const updated of bulkAdd.data.items) {
    assert.deepEqual(updated.tags, ['Terrain', 'Tile', 'Dungeon', 'Fantasy', 'Wall']);
  }

  const bulkRemove = await apiJson(ctx.baseUrl, '/api/items/bulk-tags', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      ids: [importedDoor.id, importedWall.id],
      removeTags: ['Fantasy']
    })
  });
  assert.equal(bulkRemove.status, 200);
  assert.equal(bulkRemove.data.updatedCount, 2);
  const updatedDoor = bulkRemove.data.items.find((it) => it.id === importedDoor.id);
  assert.deepEqual(updatedDoor.tags, ['Terrain', 'Tile', 'Dungeon']);

  // 6. Deleting an imported item removes ALL its local gallery images but keeps source files
  const delStraight = await apiJson(ctx.baseUrl, `/api/items/${importedStraight.id}`, {
    method: 'DELETE'
  });
  assert.equal(delStraight.status, 200);
  for (const g of importedStraight.gallery) {
    const res = await fetch(`${ctx.baseUrl}/images/${g.filename}`);
    assert.equal(res.status, 404);
  }
  const sourceStillThere = await fs.stat(path.join(dungeonDir, 'DNG_001_Wall_Straight_A.stl'));
  assert.equal(sourceStillThere.isFile(), true);
});
