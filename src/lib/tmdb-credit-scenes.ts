export type CreditScenes = { count: number; exact: boolean };

export interface MovieKeywords {
  keywords?: { name?: string }[];
}

// Counts refer to the documented release and exclude trailers, logos, and other credits effects.
const verifiedCounts = new Map([
  [1726, 1], // https://mediastinger.com/iron-man-2008-extra-scene-after-the-credits/
  [118340, 2], // https://mediastinger.com/guardians-of-the-galaxy-2014-extra-comedic-scenes-during-and-after-the-credits/
  [283995, 5], // https://mediastinger.com/guardians-of-the-galaxy-vol-2-2017-after-the-credits/
]);

const creditSceneKeywords = new Set([
  'duringcreditsstinger',
  'aftercreditsstinger',
  'midcreditsstinger',
  'postcreditsstinger',
  'midcreditsscene',
  'postcreditsscene',
]);

export function movieCreditScenes(id: number, data?: MovieKeywords): CreditScenes | undefined {
  const count = verifiedCounts.get(id);
  if (count !== undefined) return { count, exact: true };

  const hasStinger = Array.isArray(data?.keywords) && data.keywords.some((keyword) =>
    typeof keyword?.name === 'string' && creditSceneKeywords.has(keyword.name.toLowerCase().replace(/[\s_-]+/g, '')),
  );
  if (hasStinger) return { count: 1, exact: false };
}
