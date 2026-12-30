const trustedCatalogueHosts = new Set(['kicd.ac.ke', 'www.kicd.ac.ke']);
const trustedFileHosts = new Set([...trustedCatalogueHosts, 'drive.google.com', 'docs.google.com']);

export function validateKicdCatalogueUrl(value) {
  const url = new URL(value);
  if (url.protocol !== 'https:' || !trustedCatalogueHosts.has(url.hostname) || url.username || url.password || (url.port && url.port !== '443')) {
    throw new Error('The URL is not an approved HTTPS KICD catalogue host.');
  }
  return url;
}

function cleanHtmlText(value) {
  return value
    .replace(/<[^>]*>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&([a-z]+);/gi, (entity) => ({ '&ndash;': '–', '&mdash;': '—', '&rsquo;': '’', '&lsquo;': '‘' }[entity.toLowerCase()] ?? entity))
    .replace(/\s+/g, ' ')
    .trim();
}

function validateFileUrl(value, baseUrl) {
  const url = new URL(value, baseUrl);
  if (url.protocol !== 'https:' || !trustedFileHosts.has(url.hostname) || url.username || url.password || (url.port && url.port !== '443')) {
    throw new Error('The document URL is outside the approved HTTPS KICD/document hosts.');
  }
  return url;
}

export function inferCurriculumLevelCode(title) {
  const gradeMatch = title.match(/\bGrade\s*(\d{1,2})\b/i);
  if (gradeMatch) {
    const grade = Number(gradeMatch[1]);
    if (grade >= 1 && grade <= 12) return 'GRADE-' + grade;
  }
  if (/\bPP1\b/i.test(title)) return 'PP1';
  if (/\bPP2\b/i.test(title)) return 'PP2';
  return null;
}

export function extractKicdDocumentLinks(html, catalogueUrl) {
  const baseUrl = validateKicdCatalogueUrl(catalogueUrl);
  const anchors = [...String(html).matchAll(/<a\b[^>]*href\s*=\s*(["'])(.*?)\1[^>]*>([\s\S]*?)<\/a>/gi)];
  const found = new Map();

  for (const match of anchors) {
    const title = cleanHtmlText(match[3]);
    if (!title) continue;

    let url;
    try {
      url = validateFileUrl(match[2].replace(/&amp;/g, '&'), baseUrl);
    } catch {
      continue;
    }

    const isPdf = /\.pdf(?:$|[?#])/i.test(url.href);
    const driveId = url.hostname === 'drive.google.com'
      ? url.pathname.match(/\/file\/d\/([^/]+)/)?.[1]
      : null;
    const docsId = url.hostname === 'docs.google.com'
      ? url.pathname.match(/\/document\/d\/([^/]+)/)?.[1]
      : null;
    if (!isPdf && !driveId && !docsId) continue;

    if (driveId) {
      url = new URL('https://drive.google.com/uc?export=download&id=' + encodeURIComponent(driveId));
    } else if (docsId) {
      url = new URL('https://docs.google.com/document/d/' + encodeURIComponent(docsId) + '/export?format=docx');
    }

    found.set(url.href, { title: title.slice(0, 500), url: url.href });
  }

  return [...found.values()];
}

function hasWholeToken(value, token) {
  return new RegExp('(^|[^a-z0-9])' + token + '($|[^a-z0-9])', 'i').test(value);
}

export function matchCurriculumSubject(title, offeredRows) {
  const aliases = {
    cre: 'christian religious education',
    hre: 'hindu religious education',
    ire: 'islamic religious education',
    ict: 'information communication technology',
    mandarin: 'mandarin chinese'
  };
  const normalizedTitle = title.toLowerCase();
  return offeredRows.find((row) => {
    const name = String(row.name ?? '').toLowerCase();
    const code = String(row.code ?? '');
    if (name && normalizedTitle.includes(name)) return true;
    if (code && hasWholeToken(title, code)) return true;
    return Object.entries(aliases).some(([alias, expandedName]) =>
      hasWholeToken(title, alias) && name === expandedName
    );
  }) ?? null;
}
