import type { StarterSet } from './types.ts';

export interface Recommendation {
  id: string;
  title: string;
  summary: string;
  score: number;
  matched: string[];
}

const STOP_WORDS = new Set([
  'a', 'an', 'the', 'and', 'or', 'of', 'to', 'in', 'on', 'for', 'with', 'my', 'me', 'i', 'im',
  'am', 'is', 'are', 'it', 'this', 'that', 'want', 'need', 'test', 'testing', 'tests', 'develop',
  'developing', 'work', 'working', 'some', 'data', 'how', 'do', 'can', 'page', 'pages', 'feature',
]);

/**
 * Sets scoring below this share of the best score are dropped. A single shared word can give a
 * set a score of 2 next to a real match at 17; listing it looks like a second recommendation.
 */
const RELATIVE_CUTOFF = 1 / 3;

export function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/'/g, '')
    .split(/[^a-z0-9_]+/)
    .filter((t) => t.length > 1 && !STOP_WORDS.has(t))
    .map((t) => (t.length > 3 && t.endsWith('s') ? t.slice(0, -1) : t));
}

/**
 * Deterministic keyword match of a described use case against the catalog.
 * No LLM: an agent can do the fuzzy part and call this to stay grounded in real sets.
 */
export function recommend(useCase: string, catalog: StarterSet[]): Recommendation[] {
  const query = tokenize(useCase);
  const queryText = useCase.toLowerCase();

  const ranked = catalog
    .map((set, order) => {
      const tags = new Set(set.tags.flatMap(tokenize));
      const useCaseTokens = new Set(set.useCases.flatMap(tokenize));
      const textTokens = new Set(tokenize(`${set.title} ${set.summary}`));
      const matched = new Set<string>();
      let score = 0;

      for (const token of new Set(query)) {
        if (tags.has(token)) {
          score += 3;
          matched.add(token);
        } else if (useCaseTokens.has(token)) {
          score += 2;
          matched.add(token);
        } else if (textTokens.has(token)) {
          score += 1;
          matched.add(token);
        }
      }
      for (const phrase of set.useCases) {
        if (queryText.includes(phrase.toLowerCase())) score += 5;
      }

      return { order, rec: { id: set.id, title: set.title, summary: set.summary, score, matched: [...matched] } };
    })
    .filter(({ rec }) => rec.score > 0)
    .sort((a, b) => b.rec.score - a.rec.score || a.order - b.order)
    .map(({ rec }) => rec);

  const best = ranked[0]?.score ?? 0;
  return ranked.filter((rec) => rec.score >= best * RELATIVE_CUTOFF);
}
