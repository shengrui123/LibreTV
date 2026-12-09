export const SHORT_DRAMA_CATEGORIES = {
  hongguo: { title: '红果短剧' },
  huangguo: { title: '黄果短剧' },
} as const;

export const HUANGGUO_SOURCE_KEY = 'vod-huangguo';
export const HONGGUO_SOURCE_KEY = 'vod-hongguo';

export type ShortDramaCategory = keyof typeof SHORT_DRAMA_CATEGORIES;
export function isShortDramaCategory(value: unknown): value is ShortDramaCategory {
  return value === 'hongguo' || value === 'huangguo';
}

export function shortDramaCategoryUrl(category: ShortDramaCategory) {
  return '/?browse=' + category;
}

export interface ShortDramaItem {
  id: string;
  title: string;
  poster?: string;
  subtitle?: string;
  description?: string;
}

export interface ShortDramaCatalog {
  sourceKey?: string;
  items: ShortDramaItem[];
  nextCursor: string | null;
}

export function shortDramaSourceCategory(key: string): ShortDramaCategory | undefined {
  if (key === HONGGUO_SOURCE_KEY) return 'hongguo';
  if (key === HUANGGUO_SOURCE_KEY) return 'huangguo';
}
