import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractKicdDocumentLinks,
  inferCurriculumLevelCode,
  matchCurriculumSubject,
  validateKicdCatalogueUrl
} from '../src/curriculum-discovery.mjs';

const seniorCatalogue = 'https://kicd.ac.ke/cbc-materials/curriculum-designs/senior-school-designs/';

test('extracts current KICD Senior School Google Drive curriculum links', () => {
  const html = '<a href="https://drive.google.com/file/d/1KnaB7YU8F0Tgd483lA0PY31dluH6GzSp/view?usp=sharing">Grade 10 Aviation</a>' +
    '<a href="https://drive.google.com/file/d/1GeoGrade10/view">Grade 10 Geography</a>' +
    '<a href="https://kicd.ac.ke/wp-content/uploads/2026/12/Grade-10-Example.pdf">Grade 10 Example PDF</a>';
  const found = extractKicdDocumentLinks(html, seniorCatalogue);
  assert.equal(found.length, 3);
  assert.deepEqual(found.map((item) => item.title), [
    'Grade 10 Aviation',
    'Grade 10 Geography',
    'Grade 10 Example PDF'
  ]);
  assert.equal(found[0].url, 'https://drive.google.com/uc?export=download&id=1KnaB7YU8F0Tgd483lA0PY31dluH6GzSp');
  assert.equal(found[1].url, 'https://drive.google.com/uc?export=download&id=1GeoGrade10');
  assert.equal(found[2].url, 'https://kicd.ac.ke/wp-content/uploads/2026/12/Grade-10-Example.pdf');
});

test('supports KICD Google Docs export links and HTML entities', () => {
  const html = '<a href="https://docs.google.com/document/d/Doc123/edit">Grade 11 Fine Arts &amp; Design</a>';
  const found = extractKicdDocumentLinks(html, seniorCatalogue);
  assert.equal(found.length, 1);
  assert.equal(found[0].title, 'Grade 11 Fine Arts & Design');
  assert.equal(found[0].url, 'https://docs.google.com/document/d/Doc123/export?format=docx');
});

test('ignores external, insecure and non-document links', () => {
  const html = '<a href="https://example.com/Grade-10-Aviation.pdf">External PDF</a>' +
    '<a href="http://kicd.ac.ke/Grade-10-Aviation.pdf">Insecure PDF</a>' +
    '<a href="https://drive.google.com/open?id=123">Unsupported Drive route</a>' +
    '<a href="https://kicd.ac.ke/about/">About KICD</a>' +
    '<a href="javascript:alert(1)">Unsafe URL</a>';
  assert.deepEqual(extractKicdDocumentLinks(html, seniorCatalogue), []);
});

test('rejects non-KICD catalogue URLs and infers only known grade labels', () => {
  assert.throws(() => validateKicdCatalogueUrl('https://example.com/catalogue'));
  assert.equal(inferCurriculumLevelCode('Grade 10 Aviation'), 'GRADE-10');
  assert.equal(inferCurriculumLevelCode('Grade 12 Kiswahili'), 'GRADE-12');
  assert.equal(inferCurriculumLevelCode('PP1 Language Activities'), 'PP1');
  assert.equal(inferCurriculumLevelCode('PP2 Mathematics Activities'), 'PP2');
  assert.equal(inferCurriculumLevelCode('Grade 13 Physics'), null);
  assert.equal(inferCurriculumLevelCode('Aviation Design'), null);
});

test('matches subject codes as whole words, not accidental substrings', () => {
  const offered = [
    { id: 'cre-id', code: 'CRE', name: 'Christian Religious Education' },
    { id: 'creative-id', code: 'CREATIVE_ARTS', name: 'Creative Arts and Sports' },
    { id: 'aviation-id', code: 'AVIATION', name: 'Aviation' }
  ];
  assert.equal(matchCurriculumSubject('Grade 7 Creative Arts and Sports', offered)?.id, 'creative-id');
  assert.equal(matchCurriculumSubject('Grade 7 CRE', offered)?.id, 'cre-id');
  assert.equal(matchCurriculumSubject('Grade 10 Aviation', offered)?.id, 'aviation-id');
  assert.equal(matchCurriculumSubject('Grade 7 Agriculture', offered), null);
});
