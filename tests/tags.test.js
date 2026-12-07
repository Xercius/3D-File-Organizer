import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeFacetCounts,
  filterItems,
  findSimilarTags,
  normalizeTag,
  resolveCanonicalTag
} from '../public/js/tags.js';

test('normalizeTag strips spaces, hyphens, and punctuation', () => {
  assert.equal(normalizeTag('Marvel Comics'), 'marvelcomics');
  assert.equal(normalizeTag('MarvelComics'), 'marvelcomics');
  assert.equal(normalizeTag('Hall-of-Heroes!'), 'hallofheroes');
});

test('findSimilarTags detects exact, spacing/punctuation, plural, and typo variants', () => {
  const existing = ['Marvel Comics', 'Hall of Heroes', 'Fighters', 'Superman', 'Druid'];

  const exact = findSimilarTags('marvel comics', existing);
  assert.equal(exact.exactMatch, 'Marvel Comics');
  assert.deepEqual(exact.similarMatches, []);

  const noSpace = findSimilarTags('MarvelComics', existing);
  assert.equal(noSpace.exactMatch, null);
  assert.deepEqual(noSpace.similarMatches, ['Marvel Comics']);

  const hyphenated = findSimilarTags('Hall-of-Heroes', existing);
  assert.equal(hyphenated.exactMatch, null);
  assert.deepEqual(hyphenated.similarMatches, ['Hall of Heroes']);

  const singular = findSimilarTags('Fighter', existing);
  assert.equal(singular.exactMatch, null);
  assert.deepEqual(singular.similarMatches, ['Fighters']);

  const typo = findSimilarTags('Supermann', existing);
  assert.equal(typo.exactMatch, null);
  assert.deepEqual(typo.similarMatches, ['Superman']);
});

test('filterItems and computeFacetCounts narrow facets dynamically', () => {
  const library = [
    {
      id: '1',
      name: 'Gnome Druid F',
      tags: ['Gnome', 'Druid', 'Female', 'Bite the Bullet', 'World of Warcraft'],
      notes: '',
      snapshot: {
        fileCount: 2,
        tree: [{ name: 'gnome_druid_presupported.stl', type: 'file', size: 100 }]
      }
    },
    {
      id: '2',
      name: 'Gnome Druid M',
      tags: ['Gnome', 'Druid', 'Male', 'Hall of Heroes', 'Printed'],
      notes: 'Printed at 0.03mm',
      snapshot: { fileCount: 1, fileName: 'gnome_druid_male.stl' }
    },
    {
      id: '3',
      name: 'Orc Fighter',
      tags: ['Orc', 'Fighters', 'Male', 'Hall of Heroes'],
      notes: '',
      snapshot: { fileCount: 1, fileName: 'orc_fighter.stl' }
    },
    {
      id: '4',
      name: 'Superman',
      tags: ['Superman', 'DC Comics', 'Justice League', 'Superhero'],
      notes: '',
      snapshot: { fileCount: 1, fileName: 'superman.stl' }
    }
  ];

  // Filter to Gnome -> Fighters disappears, Druid remains
  const gnomes = filterItems(library, { includeTags: ['Gnome'] });
  assert.equal(gnomes.length, 2);
  const gnomeFacetNames = computeFacetCounts(gnomes).map((f) => f.tag);
  assert.ok(gnomeFacetNames.includes('Druid'));
  assert.ok(!gnomeFacetNames.includes('Fighters'));
  assert.ok(!gnomeFacetNames.includes('Superman'));

  // Filter to Gnome + Druid -> Male, Female, designers remain
  const gnomeDruids = filterItems(library, { includeTags: ['Gnome', 'Druid'] });
  assert.equal(gnomeDruids.length, 2);
  const gdFacetNames = computeFacetCounts(gnomeDruids).map((f) => f.tag);
  assert.ok(gdFacetNames.includes('Female'));
  assert.ok(gdFacetNames.includes('Male'));
  assert.ok(gdFacetNames.includes('Bite the Bullet'));
  assert.ok(gdFacetNames.includes('Hall of Heroes'));

  // Exclude Printed -> only unprinted Gnome Druid remains
  const unprintedGnomeDruids = filterItems(library, {
    includeTags: ['Gnome', 'Druid'],
    excludeTags: ['Printed']
  });
  assert.equal(unprintedGnomeDruids.length, 1);
  assert.equal(unprintedGnomeDruids[0].id, '1');

  // Search matches nested snapshotted filename inside a folder
  const bySnapFile = filterItems(library, { query: 'presupported' });
  assert.equal(bySnapFile.length, 1);
  assert.equal(bySnapFile[0].id, '1');
});

test('resolveCanonicalTag handles both { tag, count } objects and string arrays', () => {
  const tagCounts = [
    { tag: 'Bite the Bullet', count: 1 },
    { tag: 'Dwarf', count: 1 },
    { tag: 'Fantasy', count: 1 }
  ];

  assert.equal(resolveCanonicalTag('bite the bullet', tagCounts), 'Bite the Bullet');
  assert.equal(resolveCanonicalTag('  Gunslinger  ', tagCounts), 'Gunslinger');
  assert.equal(resolveCanonicalTag('fantasy', ['Fantasy', 'Ranger']), 'Fantasy');
  assert.equal(resolveCanonicalTag('   ', tagCounts), '');
});

test('computeFacetCounts with hideUniversal hides 100%-coverage tags', () => {
  const dwarves = [
    { id: '1', name: 'Dwarf Ranger', tags: ['Dwarf', 'Fantasy', 'Bite the Bullet', 'Ranger'] },
    { id: '2', name: 'Dwarf Gunslinger', tags: ['Dwarf', 'Fantasy', 'Bite the Bullet', 'Gunslinger'] },
    { id: '3', name: 'Dwarf Cleric', tags: ['Dwarf', 'Fantasy', 'Hall of Heroes', 'Cleric'] }
  ];

  // Unfiltered default keeps all tags including 100%-coverage ones
  const allFacets = computeFacetCounts(dwarves).map((f) => f.tag);
  assert.ok(allFacets.includes('Dwarf'));
  assert.ok(allFacets.includes('Fantasy'));

  // With hideUniversal: true, Dwarf and Fantasy (present on 3/3) are hidden
  const narrowingFacets = computeFacetCounts(dwarves, { hideUniversal: true }).map((f) => f.tag);
  assert.ok(!narrowingFacets.includes('Dwarf'));
  assert.ok(!narrowingFacets.includes('Fantasy'));
  assert.ok(narrowingFacets.includes('Bite the Bullet'));
  assert.ok(narrowingFacets.includes('Hall of Heroes'));
  assert.ok(narrowingFacets.includes('Ranger'));
  assert.ok(narrowingFacets.includes('Gunslinger'));
  assert.ok(narrowingFacets.includes('Cleric'));

  // Down to 1 item -> nothing left to narrow down
  const singleFacets = computeFacetCounts([dwarves[0]], { hideUniversal: true });
  assert.deepEqual(singleFacets, []);
});
