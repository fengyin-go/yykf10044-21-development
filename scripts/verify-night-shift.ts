import assert from 'node:assert/strict'

import {
  attributeObservation,
  compareSyncOrders,
  issueAntifreezeSupplement,
  nightShiftWindow,
  queryNightShift,
  shiftDateForTimestamp,
  syncPhoneToHub,
  createHub,
  makePhone,
  saveToPhone,
  deriveShiftHandover,
  type NightShiftScenario,
} from '../frontend/src/domain/night-shift'
import { createNightShiftScenario } from '../frontend/src/data/night-shift-seed'
import {
  createInitialSession,
  saveObservationToPhone,
  saveCompletionToPhone,
  syncPhone,
  issueAntifreeze,
  liveHandover,
} from '../frontend/src/data/shift-store'

let passed = 0
function check(name: string, fn: () => void): void {
  fn()
  passed += 1
  console.log(`  ✓ ${name}`)
}

const scenario: NightShiftScenario = createNightShiftScenario()

console.log('\n[1] 夜班窗口与按观测时间归班')
check('窗口为 2026-12-01 23:00 ~ 2026-12-02 02:00，班次号 NS-20261201', () => {
  const w = nightShiftWindow('2026-12-01')
  assert.equal(w.shiftId, 'NS-20261201')
  assert.equal(w.startAt, '2026-12-01T23:00')
  assert.equal(w.endAt, '2026-12-02T02:00')
})
check('23:00/23:50/23:55 归当日夜班', () => {
  assert.equal(shiftDateForTimestamp('2026-12-01T23:00'), '2026-12-01')
  assert.equal(shiftDateForTimestamp('2026-12-01T23:50'), '2026-12-01')
  assert.equal(shiftDateForTimestamp('2026-12-01T23:55'), '2026-12-01')
})
check('00:30 与 02:00 归前一日夜班', () => {
  assert.equal(shiftDateForTimestamp('2026-12-02T00:30'), '2026-12-01')
  assert.equal(shiftDateForTimestamp('2026-12-02T02:00'), '2026-12-01')
})
check('02:10 与 22:59 不属于任何夜班窗口', () => {
  assert.equal(shiftDateForTimestamp('2026-12-02T02:10'), null)
  assert.equal(shiftDateForTimestamp('2026-12-01T22:59'), null)
  assert.equal(attributeObservation({ observedAt: '2026-12-02T02:10' }).inWindow, false)
})

console.log('\n[2] 跨午夜查询一次查全本班记录并按分区归集')
const q = queryNightShift(scenario.observations, scenario.anchorShiftDate, scenario.zones)
check('本班窗口内恰好 3 条：W2 23:50 1℃、W3 23:50 1℃、W2 23:55 -3℃', () => {
  assert.deepEqual(q.records.map((o) => o.id), ['CLIM-W2-2350', 'CLIM-W3-2350', 'CLIM-W2-2355'])
})
check('02:10 班后读数与次日夜班两条记录在 outside 中', () => {
  assert.deepEqual(q.outside.map((o) => o.id).sort(), [
    'CLIM-NEXT-W2-2320',
    'CLIM-NEXT-W3-2335',
    'CLIM-W2-0210',
  ])
  assert.ok(!q.records.some((o) => o.id === 'CLIM-W2-0210'))
})
check('W2 班内最低 -3℃ 且最冷记录是迟到低温；W3 最低 1℃ 不防冻', () => {
  assert.equal(q.byZone.W2.minTemperatureC, -3)
  assert.equal(q.byZone.W2.coldest?.id, 'CLIM-W2-2355')
  assert.equal(q.byZone.W2.frostRequired, true)
  assert.equal(q.byZone.W3.minTemperatureC, 1)
  assert.equal(q.byZone.W3.frostRequired, false)
})
const qNext = queryNightShift(scenario.observations, scenario.nextShiftDate, scenario.zones)
check('次日夜班 NS-20261202 只含自己的两条记录', () => {
  assert.deepEqual(qNext.records.map((o) => o.id).sort(), ['CLIM-NEXT-W2-2320', 'CLIM-NEXT-W3-2335'])
})

console.log('\n[3] 两种同步顺序对照报告')
const report = compareSyncOrders(scenario)
for (const c of report.checks) {
  check(`对照检查：${c.label}`, () => assert.ok(c.pass, `${c.id} 失败：${c.detail}`))
}
check('两种顺序终态签名一致', () => assert.equal(report.endStatesEqual, true))
check('甲顺序最终：普通 6m³ 一笔、防冻 4.8m³ 一笔、W2 已补做', () => {
  assert.equal(report.lowFirst.finalSummary.ordinaryQuantityM3, 6)
  assert.equal(report.lowFirst.finalSummary.antifreezeQuantityM3, 4.8)
  assert.equal(report.lowFirst.finalSummary.ordinaryKeys.length, 1)
  assert.equal(report.lowFirst.finalSummary.antifreezeKeys.length, 1)
  const w2 = report.lowFirst.finalHandover.zones.find((z) => z.zoneCode === 'W2')!
  assert.equal(w2.antifreezeStatus, '已补做')
  assert.equal(w2.ordinaryLedger?.adoptedTemperatureC, 1)
  assert.equal(w2.ordinaryLedger?.thicknessCm, 5)
  assert.equal(w2.supplement?.basedOnObservationId, 'CLIM-W2-2355')
})
check('乙顺序在低温同步前后普通台账不变（迟报不回退）', () => {
  const s0 = report.completionFirst.steps[0].summary
  const s1 = report.completionFirst.steps[1].summary
  assert.deepEqual(s0.ordinaryKeys, ['ordinary:MULC-W2-ORD-01'])
  assert.deepEqual(s1.ordinaryKeys, ['ordinary:MULC-W2-ORD-01'])
  assert.equal(s1.ordinaryQuantityM3, s0.ordinaryQuantityM3)
  assert.equal(s1.pendingFrost.some((p) => p.zoneCode === 'W2'), true)
})

console.log('\n[4] 发放守卫与幂等（纯引擎手工序列）')
check('低温未同步时按 1℃ 依据拒绝发放 W2 防冻', () => {
  const hub = createHub({ observations: scenario.observations.filter((o) => scenario.baselineObservationIds.includes(o.id)) })
  const out = issueAntifreezeSupplement(hub, { shiftId: 'NS-20261201', zoneCode: 'W2', issuedAt: scenario.issueAt, zones: scenario.zones })
  assert.equal(out.ok, false)
  assert.match(out.message, /1℃/)
})
check('低温同步后发放成功，重复发放幂等且台账只有一笔防冻', () => {
  const hub = createHub({ observations: scenario.observations.filter((o) => scenario.baselineObservationIds.includes(o.id)) })
  const phone = makePhone('PHONE-A', 'A', '')
  saveToPhone(phone, 'climate', scenario.observations.find((o) => o.id === scenario.lowObservationId)!, scenario.syncLowAt)
  syncPhoneToHub(hub, phone, scenario.syncLowAt)
  const first = issueAntifreezeSupplement(hub, { shiftId: 'NS-20261201', zoneCode: 'W2', issuedAt: scenario.issueAt, zones: scenario.zones })
  assert.equal(first.ok, true)
  assert.equal(first.duplicated, false)
  const second = issueAntifreezeSupplement(hub, { shiftId: 'NS-20261201', zoneCode: 'W2', issuedAt: scenario.issueAt, zones: scenario.zones })
  assert.equal(second.ok, true)
  assert.equal(second.duplicated, true)
  assert.equal(hub.ledger.filter((e) => e.kind === 'antifreeze').length, 1)
  const handover = deriveShiftHandover(hub, scenario.anchorShiftDate, scenario.zones)
  assert.equal(handover.zones.find((z) => z.zoneCode === 'W2')?.antifreezeStatus, '已补做')
})
check('W3 即使在同台账下也不会产生任何材料条目', () => {
  const hub = createHub({ observations: scenario.observations })
  const handover = deriveShiftHandover(hub, scenario.anchorShiftDate, scenario.zones)
  const w3 = handover.zones.find((z) => z.zoneCode === 'W3')!
  assert.equal(w3.frostRequired, false)
  assert.equal(w3.antifreezeStatus, '无需防冻')
  assert.ok(!hub.ledger.some((e) => e.zoneCode === 'W3'))
  assert.ok(!hub.supplements['NS-20261201::W3'])
})

console.log('\n[5] 持久化会话存储层：完整标准剧本（UI 同一套操作）')
const session = createInitialSession()
check('初始手机A 有工长 23:50 依据与 23:55 低温；手机B 有 W2 完工单，均待同步', () => {
  const a = session.phones.find((p) => p.phoneId === 'PHONE-A')!
  const b = session.phones.find((p) => p.phoneId === 'PHONE-B')!
  assert.equal(a.items.length, 2)
  assert.equal(a.items[0].kind, 'basis')
  assert.equal(a.items[1].kind, 'climate')
  assert.equal(a.items[1].payload.id, 'CLIM-W2-2355')
  assert.equal(b.items.length, 1)
  assert.equal(b.items[0].kind, 'completion')
  assert.equal(b.items[0].payload.id, 'MULC-W2-ORD-01')
  assert.ok(a.items.every((i) => !i.synced))
  assert.ok(!b.items[0].synced)
  assert.ok(session.hub.observations['CLIM-W2-2350'])
  assert.ok(!session.hub.observations['CLIM-W2-2355'])
  assert.ok(!session.hub.completions['MULC-W2-ORD-01'])
})
check('再次保存低温/完工到对应手机为幂等归集', () => {
  const r1 = saveObservationToPhone(session, 'PHONE-A', 'CLIM-W2-2355', '2026-12-01T23:56')
  assert.equal(r1.ok, true)
  assert.equal(r1.duplicated, true)
  const r2 = saveCompletionToPhone(session, 'PHONE-B', 'MULC-W2-ORD-01', '2026-12-01T23:59')
  assert.equal(r2.ok, true)
  assert.equal(r2.duplicated, true)
  assert.equal(session.phones.find((p) => p.phoneId === 'PHONE-A')!.items.length, 2)
  assert.equal(session.phones.find((p) => p.phoneId === 'PHONE-B')!.items.length, 1)
})
check('低温未同步前工作台不能发 W2 防冻', () => {
  const out = issueAntifreeze(session, 'NS-20261201', 'W2', '2026-12-02T08:05')
  assert.equal(out.ok, false)
})
check('同步手机A 后 W2 变为防冻待补', () => {
  const rep = syncPhone(session, 'PHONE-A', '2026-12-02T07:30')
  assert.ok(rep.appliedCount >= 1)
  assert.ok(session.hub.observations['CLIM-W2-2355'])
  const h = liveHandover(session, '2026-12-01')
  assert.equal(h.zones.find((z) => z.zoneCode === 'W2')?.antifreezeStatus, '待补料')
})
check('发放 W2 防冻补料成功且交班已补做', () => {
  const out = issueAntifreeze(session, 'NS-20261201', 'W2', '2026-12-02T08:05')
  assert.equal(out.ok, true)
  const again = issueAntifreeze(session, 'NS-20261201', 'W2', '2026-12-02T08:06')
  assert.equal(again.duplicated, true)
  const h = liveHandover(session, '2026-12-01')
  const w2 = h.zones.find((z) => z.zoneCode === 'W2')!
  assert.equal(w2.antifreezeStatus, '已补做')
  assert.equal(w2.supplement?.quantityM3, 4.8)
})
check('手机B 稍后补传完工：普通料 6m³ 按 5cm/120㎡ 与 1℃ 入账且仅一笔', () => {
  syncPhone(session, 'PHONE-B', '2026-12-02T08:10')
  const h = liveHandover(session, '2026-12-01')
  const w2 = h.zones.find((z) => z.zoneCode === 'W2')!
  assert.equal(w2.ordinaryLedger?.quantity, 6)
  assert.equal(w2.ordinaryLedger?.thicknessCm, 5)
  assert.equal(w2.ordinaryLedger?.areaM2, 120)
  assert.equal(w2.ordinaryLedger?.adoptedTemperatureC, 1)
  assert.equal(session.hub.ledger.filter((e) => e.kind === 'ordinary').length, 1)
  assert.equal(session.hub.ledger.filter((e) => e.kind === 'antifreeze').length, 1)
})
check('W3 与次日夜班在活会话中各自独立', () => {
  const h3 = liveHandover(session, '2026-12-01')
  assert.equal(h3.zones.find((z) => z.zoneCode === 'W3')?.antifreezeStatus, '无需防冻')
  const next = liveHandover(session, '2026-12-02')
  assert.ok(next.window.shiftId === 'NS-20261202')
  for (const z of next.zones) assert.equal(z.shiftId, 'NS-20261202')
  assert.ok(!session.hub.ledger.some((e) => e.shiftId === 'NS-20261202'))
  assert.ok(!session.hub.supplements['NS-20261202::W2'])
})

console.log(`\n全部 ${passed} 组断言通过 ✅\n`)
