import { describe, expect, it } from 'vitest';
import { isSameVodTitle, matchVodCandidate, pickVodCandidate, vodAlternateQueries } from './vod-title';

describe('shared title matching for every VOD provider', () => {
  it.each([
    ['慶餘年 第２季', '庆余年 第二季'],
    ['庆余年 Season 2', '庆余年 2'],
    ['長安十二時辰：序', '长安十二时辰 序'],
    ['黑暗榮耀 第二季', '黑暗荣耀 第2季 【1080p】'],
    ['Foundation S02', 'Foundation Season 2'],
    ['銀翼殺手２０４９', '银翼杀手2049'],
  ])('matches %s with %s', (a, b) => {
    expect(isSameVodTitle(a, b)).toBe(true);
  });

  it.each([
    ['庆余年 第二季', '庆余年 第一季'],
    ['黑暗荣耀 第2季', '黑暗荣耀'],
    ['电影第二季', '电影2'],
    ['Dune', 'Dune 2'],
    ['Foundation Season 2', 'Foundation Season 20'],
    ['黑暗荣耀第二季', '黑暗荣耀第二季【解说】'],
    ['流浪地球', '流浪地球预告片'],
  ])('does not confuse %s with %s', (a, b) => {
    expect(isSameVodTitle(a, b)).toBe(false);
  });

  it('uses declared alternate titles and rejects contradictory seasons and release years', () => {
    expect(matchVodCandidate('无间道', { name: 'Infernal Affairs', year: '2002', aliases: ['無間道'] }, '2002')).toBe(true);
    expect(matchVodCandidate('无间道', { name: 'Infernal Affairs', year: '2016', aliases: ['無間道'] }, '2002')).toBe(false);
    expect(matchVodCandidate('暗黑 第2季', { name: 'Dark Season 1', aliases: ['暗黑 第2季'] })).toBe(false);
    expect(matchVodCandidate('重啟人生', { name: 'Brush Up Life', year: '2023' }, '2023', ['Brush Up Life'])).toBe(true);
  });

  it('requires a year to choose between same-name remakes', () => {
    const older = { name: '三体', year: '2023' };
    const newer = { name: '三體', year: '2024' };
    expect(pickVodCandidate('三体', [older, newer])).toBeUndefined();
    expect(pickVodCandidate('三体', [older, newer], '2024')).toBe(newer);
  });

  it('suggests at most two retries and does not add unqualified retries to ordinary titles', () => {
    expect(vodAlternateQueries('純文字')).toContain('纯文字');
    expect(vodAlternateQueries('English Title')).toEqual([]);
    expect(vodAlternateQueries('庆余年 第二季')).toEqual(['庆余年 2', '庆余年']);
    expect(vodAlternateQueries('重啟人生', ['Brush Up Life', 'Rebooting'])).toEqual(['Brush Up Life', 'Rebooting']);
  });
});
