const generatedDocumentKeyPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.(?:pdf|docx)$/i;

export function isSafeCurriculumStorageKey(value) {
  return typeof value === 'string' && generatedDocumentKeyPattern.test(value);
}
