import { describe, expect, it } from 'vitest';
import {
  buildGroupBlocks,
  mergeAllGroups,
  mergeGroups,
  moveDoseToGroup,
  reorderGroupBlock,
  reorderWithinGroup,
  splitAllGroups,
  splitDoseToNewGroup,
  splitGroup,
} from '../doseDnd';
import type { DoseEvent } from '../types';

function makeDose(id: string, reagentId: string, overrides: Partial<DoseEvent> = {}): DoseEvent {
  return {
    id,
    reagentId,
    volume: 15,
    method: 'PATCH',
    startTime: 0,
    purity: 1,
    temp: 300,
    ivRate: 5,
    enabled: true,
    ...overrides,
  };
}

describe('doseDnd all-group pure operations', () => {
  it('normalizes legacy ungrouped doses, preserves interleaved group order, and reorders group blocks', () => {
    const doses = [
      makeDose('a', 'libital', { groupId: 1 }),
      makeDose('b', 'sal_acid'),
      makeDose('c', 'lenturi', { groupId: 1 }),
      makeDose('d', 'aiuri', { groupId: 3, method: 'INGEST', startTime: 20 }),
    ];

    const blocks = buildGroupBlocks(doses);
    expect(blocks.map((b) => b.key)).toEqual(['group:1', 'group:2', 'group:3']);
    expect(blocks[0].doses.map((d) => d.id)).toEqual(['a', 'c']);
    expect(blocks[1].doses.map((d) => d.groupId)).toEqual([2]);

    const moved = reorderGroupBlock(doses, 3, 1, 'before');
    expect(moved.changed).toBe(true);
    expect(moved.focusGroupId).toBe(3);
    expect(moved.toastText).toBeUndefined();
    expect(moved.next.map((d) => d.id)).toEqual(['d', 'a', 'c', 'b']);

    const noOp = reorderGroupBlock(doses, 1, 1, 'after');
    expect(noOp.changed).toBe(false);
  });

  it('reorders members within a group without changing group metadata', () => {
    const doses = [
      makeDose('a', 'libital', { groupId: 1, purity: 0.75 }),
      makeDose('b', 'lenturi', { groupId: 1, purity: 1.0 }),
      makeDose('c', 'aiuri', { groupId: 1, purity: 0.85 }),
    ];

    const res = reorderWithinGroup(doses, 1, 'c', 'a', 'before');
    expect(res.changed).toBe(true);
    expect(res.focusGroupId).toBe(1);
    expect(res.toastText).toBeUndefined();
    expect(res.next.map((d) => d.id)).toEqual(['c', 'a', 'b']);
    expect(res.next[0].purity).toBe(0.85);

    const samePos = reorderWithinGroup(doses, 1, 'a', 'b', 'before');
    expect(samePos.changed).toBe(false);
  });

  it('moves a member into target group, adopts target method/time/ivRate, and auto-destroys an emptied 1-drug source group', () => {
    const doses = [
      makeDose('a', 'libital', { groupId: 1, method: 'IV_DRIP', startTime: 12, ivRate: 2.5, volume: 20, purity: 1 }),
      makeDose('b', 'lenturi', { groupId: 1, method: 'IV_DRIP', startTime: 12, ivRate: 2.5, volume: 10, purity: 0.9 }),
      makeDose('c', 'sal_acid', { groupId: 2, method: 'INGEST', startTime: 0, ivRate: 5, volume: 12, purity: 0.75 }),
    ];

    const res = moveDoseToGroup(doses, 'c', 1, 'a', 'after');
    expect(res.changed).toBe(true);
    expect(res.focusGroupId).toBe(1);
    expect(res.toastText).toContain('混合静滴 #1');
    expect(res.next.map((d) => d.id)).toEqual(['a', 'c', 'b']);
    expect(buildGroupBlocks(res.next).map((b) => b.groupId)).toEqual([1]);

    const moved = res.next[1];
    expect(moved.groupId).toBe(1);
    expect(moved.method).toBe('IV_DRIP');
    expect(moved.startTime).toBe(12);
    expect(moved.ivRate).toBe(2.5);
    expect(moved.volume).toBe(12);
    expect(moved.purity).toBe(0.75);
  });

  it('splits a member out of a multi-drug group into a new 1-drug group and prevents splitting an existing 1-drug group in place', () => {
    const doses = [
      makeDose('a', 'libital', { groupId: 1, method: 'PATCH', startTime: 6, ivRate: 3 }),
      makeDose('b', 'lenturi', { groupId: 1, method: 'PATCH', startTime: 6, ivRate: 3 }),
      makeDose('c', 'sal_acid', { groupId: 2, method: 'INGEST', startTime: 10 }),
    ];

    const toEnd = splitDoseToNewGroup(doses, 'a');
    expect(toEnd.changed).toBe(true);
    expect(toEnd.focusGroupId).toBe(3);
    expect(toEnd.toastText).toContain('拆分为新分组');
    expect(toEnd.next.map((d) => d.id)).toEqual(['b', 'c', 'a']);
    expect(toEnd.next[2].groupId).toBe(3);
    expect(toEnd.next[2].method).toBe('PATCH');
    expect(toEnd.next[2].startTime).toBe(6);

    const beforeGroup = splitDoseToNewGroup(doses, 'b', 1, 'before');
    expect(beforeGroup.changed).toBe(true);
    expect(beforeGroup.focusGroupId).toBe(3);
    expect(beforeGroup.next.map((d) => d.id)).toEqual(['b', 'a', 'c']);
    expect(beforeGroup.next[0].groupId).toBe(3);

    const alreadySingle = splitDoseToNewGroup(doses, 'c');
    expect(alreadySingle.changed).toBe(false);
  });

  it('merges two groups adopting destination method/time/ivRate while keeping individual volume and purity', () => {
    const doses = [
      makeDose('a1', 'libital', { groupId: 1, method: 'PATCH', startTime: 0, ivRate: 5, volume: 15, purity: 0.75 }),
      makeDose('b1', 'salglu_solution', { groupId: 2, method: 'IV_DRIP', startTime: 30, ivRate: 2, volume: 60, purity: 1 }),
    ];

    const res = mergeGroups(doses, 1, 2);
    expect(res.changed).toBe(true);
    expect(res.focusGroupId).toBe(2);
    expect(res.toastText).toContain('利比特贴片 合并至 混合静滴 #2');
    expect(res.next.map((d) => d.id)).toEqual(['b1', 'a1']);
    for (const d of res.next) {
      expect(d.groupId).toBe(2);
      expect(d.method).toBe('IV_DRIP');
      expect(d.startTime).toBe(30);
      expect(d.ivRate).toBe(2);
    }
    expect(res.next[1].volume).toBe(15);
    expect(res.next[1].purity).toBe(0.75);
  });

  it('merges all groups into active group or first group fallback', () => {
    const doses = [
      makeDose('a1', 'libital', { groupId: 1, method: 'PATCH', startTime: 0, volume: 15, purity: 0.8 }),
      makeDose('b1', 'probital', { groupId: 2, method: 'INGEST', startTime: 10, volume: 20, purity: 1 }),
      makeDose('c1', 'syriniver', { groupId: 3, method: 'IV_DRIP', startTime: 24, ivRate: 3, volume: 10, purity: 0.9 }),
    ];

    const intoActive = mergeAllGroups(doses, 2);
    expect(intoActive.changed).toBe(true);
    expect(intoActive.focusGroupId).toBe(2);
    expect(intoActive.toastText).toContain('复合药丸 #2');
    expect(intoActive.next.map((d) => d.id)).toEqual(['b1', 'a1', 'c1']);
    for (const d of intoActive.next) {
      expect(d.groupId).toBe(2);
      expect(d.method).toBe('INGEST');
      expect(d.startTime).toBe(10);
    }

    const fallbackFirst = mergeAllGroups(doses, null);
    expect(fallbackFirst.changed).toBe(true);
    expect(fallbackFirst.focusGroupId).toBe(1);
    expect(fallbackFirst.next.map((d) => d.id)).toEqual(['a1', 'b1', 'c1']);
    expect(fallbackFirst.next[2].method).toBe('PATCH');
    expect(fallbackFirst.next[2].purity).toBe(0.9);
  });

  it('splits a single multi-drug group or all multi-drug groups into separate 1-drug groups', () => {
    const doses = [
      makeDose('a1', 'libital', { groupId: 1, method: 'PATCH', startTime: 4 }),
      makeDose('a2', 'lenturi', { groupId: 1, method: 'PATCH', startTime: 4 }),
      makeDose('b1', 'salglu_solution', { groupId: 2, method: 'IV_DRIP', startTime: 12, ivRate: 2 }),
      makeDose('b2', 'atropine', { groupId: 2, method: 'IV_DRIP', startTime: 12, ivRate: 2 }),
    ];

    const single = splitGroup(doses, 1);
    expect(single.changed).toBe(true);
    expect(single.focusGroupId).toBe(1);
    expect(buildGroupBlocks(single.next).map((b) => [b.groupId, b.doses.map((d) => d.id)])).toEqual([
      [1, ['a1']],
      [3, ['a2']],
      [2, ['b1', 'b2']],
    ]);

    const all = splitAllGroups(doses);
    expect(all.changed).toBe(true);
    expect(all.toastText).toContain('全部 2 个混合分组');
    expect(buildGroupBlocks(all.next).map((b) => [b.groupId, b.doses.length])).toEqual([
      [1, 1],
      [3, 1],
      [2, 1],
      [4, 1],
    ]);
  });
});
