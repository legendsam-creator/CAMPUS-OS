const allowedExactHosts = new Set([
  'kicd.ac.ke',
  'www.kicd.ac.ke',
  'drive.google.com',
  'docs.google.com',
  'drive.usercontent.google.com'
]);

function isAllowedHost(hostname) {
  return allowedExactHosts.has(hostname)
    || hostname === 'docs.googleusercontent.com'
    || hostname.endsWith('.docs.googleusercontent.com');
}

export function validateCurriculumDocumentUrl(value) {
  const url = new URL(value);
  if (url.protocol !== 'https:' || !isAllowedHost(url.hostname) || url.username || url.password || (url.port && url.port !== '443')) {
    throw new Error('Document URL or redirect is outside the approved HTTPS host allowlist.');
  }
  return url;
}

export async function fetchWithSafeRedirects(value, fetchImpl = fetch) {
  let url = validateCurriculumDocumentUrl(value);
  for (let hop = 0; hop <= 4; hop++) {
    const response = await fetchImpl(url, {
      redirect: 'manual',
      headers: { 'user-agent': 'CampusOS-KICD-Document-Acquirer/1.0' }
    });
    if (![301, 302, 303, 307, 308].includes(response.status)) {
      return { response, finalUrl: url.href };
    }
    const location = response.headers.get('location');
    if (!location || hop === 4) throw new Error('Document redirect chain is invalid or too long.');
    url = validateCurriculumDocumentUrl(new URL(location, url).href);
  }
  throw new Error('Document redirect limit exceeded.');
}

export async function readLimitedResponse(response, maxBytes = 80 * 1024 * 1024) {
  const declared = Number(response.headers.get('content-length') || 0);
  if (declared > maxBytes) throw new Error('Document exceeds the configured acquisition size limit.');
  if (!response.body) throw new Error('Document response has no body.');
  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw new Error('Document exceeds the configured acquisition size limit.');
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks, total);
}

export function detectCurriculumDocumentType(mimeValue, bytes, originalUrl) {
  const mime = (mimeValue || '').split(';')[0].trim().toLowerCase();
  if (mime === 'application/pdf' || bytes.subarray(0, 5).toString() === '%PDF-') {
    if (bytes.subarray(0, 5).toString() !== '%PDF-') {
      throw new Error('The response claims to be a PDF but its file signature is invalid.');
    }
    return { extension: 'pdf', mime: mime || 'application/pdf' };
  }
  const docxMime = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  if ((mime === docxMime || /\.docx(?:$|[?#])/i.test(originalUrl)) && bytes.subarray(0, 4).toString('hex') === '504b0304') {
    return { extension: 'docx', mime: mime || docxMime };
  }
  throw new Error('Unsupported document type (' + (mime || 'unknown') + '). Only PDF and DOCX are accepted.');
}
