import { describe, expect, it } from 'vitest';
import { movieCreditScenes } from './tmdb-credit-scenes';

describe('movieCreditScenes', () => {
  it('reports a verified count for known titles', () => {
    expect(movieCreditScenes(283995)).toEqual({ count: 5, exact: true });
  });

  it('reports a lower bound for TMDB keywords and leaves unmarked films blank', () => {
    expect(movieCreditScenes(123, { keywords: [{ name: 'post-credits scene' }] })).toEqual({ count: 1, exact: false });
    expect(movieCreditScenes(123, { keywords: [{ name: 'opening credits' }] })).toBeUndefined();
  });
});
