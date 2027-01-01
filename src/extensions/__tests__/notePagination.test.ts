import { describe, expect, it } from 'vitest';
import { planPages } from '../NotePagination';

const plan = (units: { pos: number; top: number; bottom: number }[]) =>
  planPages(units, 1123, 96, 14);

describe('note pagination', () => {
  it('keeps an empty or short note on one A4 sheet', () => {
    const expected = { pages: [{ top: 0, height: 1123 }], breaks: [] };
    expect(plan([])).toEqual(expected);
    expect(plan([{ pos: 0, top: 96, bottom: 120 }])).toEqual(expected);
  });

  it('moves a whole overflowing line below the next sheet margin', () => {
    const result = plan([
      { pos: 0, top: 96, bottom: 1020 },
      { pos: 400, top: 1020, bottom: 1036 },
    ]);
    expect(result.pages).toEqual([{ top: 0, height: 1123 }, { top: 1137, height: 1123 }]);
    expect(result.breaks).toEqual([{ pos: 400, height: 215 }]);
  });

  it('repeats the top and bottom margins without accumulating page drift', () => {
    const units = Array.from({ length: 180 }, (_, i) => ({
      pos: i, top: 96 + i * 18, bottom: 114 + i * 18,
    }));
    const { pages, breaks } = plan(units);
    expect(pages.length).toBeGreaterThan(3);
    expect(pages.every((page, i) => page.top === i * 1137 && page.height === 1123)).toBe(true);
    let shift = 0;
    for (const unit of units) {
      shift += breaks.find(item => item.pos === unit.pos)?.height ?? 0;
      expect(pages.some(page =>
        unit.top + shift >= page.top + 96 &&
        unit.bottom + shift <= page.top + page.height - 96,
      )).toBe(true);
    }
  });

  it('keeps an indivisible oversized block intact instead of clipping it', () => {
    const { pages, breaks } = plan([
      { pos: 0, top: 96, bottom: 120 },
      { pos: 1, top: 124, bottom: 1500 },
      { pos: 2, top: 1504, bottom: 1524 },
    ]);
    expect(pages).toHaveLength(3);
    expect(pages[1].height).toBeGreaterThan(1123);
    expect(pages[2].top).toBe(pages[1].top + pages[1].height + 14);
    expect(breaks.map(item => item.pos)).toEqual([1, 2]);
  });
});
