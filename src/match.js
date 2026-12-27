// How a text is compared with the keywords.
// Case, accents, styled letters, hashtags, emoji and repeated letters never matter: "#Ghòsttt!!" is "ghost".
export const plain = (s) => s.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/(.)\1+/gu, '$1');
export const words = (s) => plain(s).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
export const SHORT = 3; // in a DM, only a message this short is read as a command or a keyword
export const says = (text, word) => { const w = words(text); return w.length <= SHORT && w[0] === plain(word); };

// One slip on a word of 5+ letters: a letter missing, added, wrong or swapped with its neighbour.
// The first letter must be right, so "host" is not "ghost".
export function near(a, b) {
  if (a === b) return true;
  if (b.length < 5 || a[0] !== b[0] || Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  const [x, y] = [a.slice(i), b.slice(i)];
  return x.slice(1) === y || x === y.slice(1) || x.slice(1) === y.slice(1)
    || (x[0] === y[1] && x[1] === y[0] && x.slice(2) === y.slice(2));
}

export function match(campaigns, text, mediaId) {
  const w = words(text);
  // The keyword, or a title of several words written as one ("ghoststudio").
  const names = (c) => { const t = words(c.title); return [...words(c.keyword), ...(t.length > 1 ? [t.join('')] : [])]; };
  const here = campaigns.filter((c) => !c.media_id || c.media_id === mediaId);
  const pick = (same) => { const hits = here.filter((c) => names(c).some((n) => w.some((x) => same(x, n)))); return hits.find((c) => c.media_id) ?? hits[0]; };
  return pick((x, n) => x === n) ?? pick(near); // a typo never wins over an exact keyword
}
