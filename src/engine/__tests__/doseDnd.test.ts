import { describe, expect, it } from 'vitest';
import {
  buildTopLevelBlocks,
  ejectDoseFromGroup,
  mergeDosesIntoNewGroup,
  mergeGroups,
  mergeGroupWithStandalone,
  moveDoseToGroup,
  reorderTopLevelBlock,
  reorderWithinGroup,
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

describe('doseDnd pure operations', () => {
  it('builds top-level blocks grouping interleaved members under first encounter and reorders top-level blocks', () => {
    const doses = [
      makeDose('a', 'libital', { groupId: 1 }),
      makeDose('b', 'sal_acid'),
      makeDose('c', 'lenturi', { groupId: 1 }),
      makeDose('d', 'aiuri', { groupId: 2, method: 'INGEST', startTime: 20 }),
    ];

    const blocks = buildTopLevelBlocks(doses);
    expect(blocks.map((b) => b.key)).toEqual(['group:1', 'dose:b', 'group:2']);
    expect(blocks[0].kind === 'group' && blocks[0].doses.map((d) => d.id)).toEqual(['a', 'c']);

    const moved = reorderTopLevelBlock(doses, 'group:2', 'group:1', 'before');
    expect(moved.changed).toBe(true);
    expect(moved.toastText).toBeUndefined();
    expect(moved.next.map((d) => d.id)).toEqual(['d', 'a', 'c', 'b']);

    const noOp = reorderTopLevelBlock(doses, 'group:1', 'group:1', 'after');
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
    expect(res.toastText).toBeUndefined();
    expect(res.next.map((d) => d.id)).toEqual(['c', 'a', 'b']);
    expect(res.next[0].purity).toBe(0.85);

    const samePos = reorderWithinGroup(doses, 1, 'a', 'b', 'before');
    expect(samePos.changed).toBe(false);
  });

  it('moves standalone or group member into target group adopting target method/time/ivRate while preserving purity and volume', () => {
    const doses = [
      makeDose('a', 'libital', { groupId: 1, method: 'IV_DRIP', startTime: 12, ivRate: 2.5, volume: 20, purity: 1 }),
      makeDose('b', 'lenturi', { groupId: 1, method: 'IV_DRIP', startTime: 12, ivRate: 2.5, volume: 10, purity: 0.9 }),
      makeDose('c', 'sal_acid', { method: 'INGEST', startTime: 0, ivRate: 5, volume: 12, purity: 0.75 }),
    ];

    const res = moveDoseToGroup(doses, 'c', 1, 'a', 'after');
    expect(res.changed).toBe(true);
    expect(res.toastText).toContain('混合静滴 #1');
    expect(res.next.map((d) => d.id)).toEqual(['a', 'c', 'b']);
    const moved = res.next[1];
    expect(moved.groupId).toBe(1);
    expect(moved.method).toBe('IV_DRIP');
    expect(moved.startTime).toBe(12);
    expect(moved.ivRate).toBe(2.5);
    expect(moved.volume).toBe(12);
    expect(moved.purity).toBe(0.75);
  });

  it('ejects a member from a group into standalone at requested position or end', () => {
    const doses = [
      makeDose('a', 'libital', { groupId: 1 }),
      makeDose('b', 'lenturi', { groupId: 1 }),
      makeDose('c', 'sal_acid'),
    ];

    const toEnd = ejectDoseFromGroup(doses, 'a');
    expect(toEnd.changed).toBe(true);
    expect(toEnd.toastText).toContain('移出为独立给药');
    expect(toEnd.next.map((d) => d.id)).toEqual(['b', 'c', 'a']);
    expect(toEnd.next[2].groupId).toBeUndefined();

    const beforeGroup = ejectDoseFromGroup(doses, 'b', 'group:1', 'before');
    expect(beforeGroup.changed).toBe(true);
    expect(beforeGroup.next.map((d) => d.id)).toEqual(['b', 'a', 'c']);
    expect(beforeGroup.next[0].groupId).toBeUndefined();
  });

  it('stacks two standalone doses into a new group adopting destination method/time/ivRate', () => {
    const doses = [
      makeDose('src', 'libital', { method: 'PATCH', startTime: 0, ivRate: 5, volume: 15, purity: 0.75 }),
      makeDose('dst', 'probital', { method: 'INGEST', startTime: 18, ivRate: 3, volume: 25, purity: 0.9 }),
    ];

    const res = mergeDosesIntoNewGroup(doses, 'src', 'dst');
    expect(res.changed).toBe(true);
    expect(res.toastText).toContain('复合药丸 #1');
    expect(res.next.map((d) => d.id)).toEqual(['dst', 'src']);
    expect(res.next[0].groupId).toBe(1);
    expect(res.next[1].groupId).toBe(1);
    expect(res.next[1].method).toBe('INGEST');
    expect(res.next[1].startTime).toBe(18);
    expect(res.next[1].ivRate).toBe(3);
    expect(res.next[1].volume).toBe(15);
    expect(res.next[1].purity).toBe(0.75);
  });

  it('merges two groups adopting destination group method/time/ivRate while keeping individual volume and purity', () => {
    const doses = [
      makeDose('a1', 'libital', { groupId: 1, method: 'PATCH', startTime: 0, ivRate: 5, volume: 15, purity: 0.75 }),
      makeDose('a2', 'lenturi', { groupId: 1, method: 'PATCH', startTime: 0, ivRate: 5, volume: 10, purity: 0.8 }),
      makeDose('b1', 'salglu_solution', { groupId: 2, method: 'IV_DRIP', startTime: 30, ivRate: 2, volume: 60, purity: 1 }),
    ];

    const res = mergeGroups(doses, 1, 2);
    expect(res.changed).toBe(true);
    expect(res.toastText).toContain('复合贴片 #1 合并至 混合静滴 #2');
    expect(res.next.map((d) => d.id)).toEqual(['b1', 'a1', 'a2']);
    for (const d of res.next) {
      expect(d.groupId).toBe(2);
      expect(d.method).toBe('IV_DRIP');
      expect(d.startTime).toBe(30);
      expect(d.ivRate).toBe(2);
    }
    expect(res.next[1].volume).toBe(15);
    expect(res.next[1].purity).toBe(0.75);
    expect(res.next[2].volume).toBe(10);
    expect(res.next[2].purity).toBe(0.8);
  });

  it('merges a whole group onto a standalone dose adopting destination dose method/time/ivRate', () => {
    const doses = [
      makeDose('a1', 'libital', { groupId: 2, method: 'PATCH', startTime: 0, ivRate: 5, volume: 15, purity: 0.8 }),
      makeDose('a2', 'lenturi', { groupId: 2, method: 'PATCH', startTime: 0, ivRate: 5, volume: 10, purity: 0.9 }),
      makeDose('dst', 'syriniver', { method: 'IV_DRIP', startTime: 10, ivRate: 1.5, volume: 20, purity: 1 }),
    ];

    const res = mergeGroupWithStandalone(doses, 2, 'dst');
    expect(res.changed).toBe(true);
    expect(res.toastText).toContain('混合静滴 #2');
    expect(res.next.map((d) => d.id)).toEqual(['dst', 'a1', 'a2']);
    for (const d of res.next) {
      expect(d.groupId).toBe(2);
      expect(d.method).toBe('IV_DRIP');
      expect(d.startTime).toBe(10);
      expect(d.ivRate).toBe(1.5);
    }
    expect(res.next[1].purity).toBe(0.8);
    expect(res.next[2].purity).toBe(0.9);
  });
});
