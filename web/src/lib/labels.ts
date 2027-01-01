/** "Surrogate 0.1.0": model code with a capital letter and the version (UX spec wording). */
export const modelLabel = (v: { model: string; version: string }) =>
  `${v.model.charAt(0).toUpperCase()}${v.model.slice(1)} ${v.version}`;

/** "ABC database, version test-1 · CC-BY-4.0". */
export const trainingDataLabel = (v: {
  trainedOn: { name: string; licence: { code: string } };
  trainedOnDatasetVersionLabel?: string;
}) =>
  `${v.trainedOn.name}${v.trainedOnDatasetVersionLabel ? `, version ${v.trainedOnDatasetVersionLabel}` : ''} · ${v.trainedOn.licence.code}`;

/**
 * Short name of a result in lists: the first 8 characters of its ID, for a public result with the "exo." of its public
 * identifier (exo.<result ID>, given on export), or another public identifier in full. The registry search finds all.
 */
export const resultLabel = (r: { id: string; publicIdentifier?: string }) =>
  !r.publicIdentifier || r.publicIdentifier === `exo.${r.id}`
    ? `${r.publicIdentifier ? 'exo.' : ''}${r.id.slice(0, 8)}`
    : r.publicIdentifier;
