import type { NightShiftScenario } from '@/domain/night-shift'

/**
 * S11 夜班覆根演练剧本（固定时间锚点，便于验收脚本按观测时间核对）：
 *
 * 本轮夜班：2026-12-01 23:00 → 2026-12-02 02:00（NS-20261201）
 * - 23:50 北侧 W2、南侧 W3 都查到 1℃ 记录；
 * - 夜班工长把 W2 的普通覆根依据（1℃、5cm 普通材料）保存到手机A；
 * - 班组按该依据在 W2 现场铺完普通材料（实铺 5cm / 120㎡，采用读数 1℃），
 *   完工单留在另一部离线手机B，稍后补传；
 * - 23:55 北侧观测员离线登记 W2 -3℃，迟到低温按观测时间归本班 W2，触发防冻；
 * - 2026-12-02 02:10 有一条班后读数，已过 02:00 班界，不进本轮；
 * - 次日夜班 NS-20261202（2026-12-02 23:00 → 2026-12-03 02:00）数据独立。
 */
export const SCENARIO_ANCHOR_DATE = '2026-12-01'
export const SCENARIO_NEXT_DATE = '2026-12-02'
export const SCENARIO_SYNC_LOW_AT = '2026-12-02T07:30'
export const SCENARIO_SYNC_COMPLETION_AT = '2026-12-02T08:10'
export const SCENARIO_ISSUE_AT = '2026-12-02T08:05'

export const PHONE_A_ID = 'PHONE-A'
export const PHONE_A_NAME = '手机A · 夜班工长/观测机'
export const PHONE_A_ROLE = '保存 W2 普通覆根依据与 23:55 低温'
export const PHONE_B_ID = 'PHONE-B'
export const PHONE_B_NAME = '手机B · 现场完工机'
export const PHONE_B_ROLE = '留存 W2 普通覆根完工单，回到网络后补传'

export function createNightShiftScenario(): NightShiftScenario {
  return {
    anchorShiftDate: SCENARIO_ANCHOR_DATE,
    nextShiftDate: SCENARIO_NEXT_DATE,
    zones: [
      { code: 'W2', name: '北侧 W2', side: '北', areaM2: 120 },
      { code: 'W3', name: '南侧 W3', side: '南', areaM2: 80 },
    ],
    observations: [
      {
        id: 'CLIM-W2-2350',
        observedAt: '2026-12-01T23:50',
        zoneCode: 'W2',
        temperatureC: 1,
        source: '夜班现场气候查询',
        note: '23:50 查询到的 W2 1℃ 记录，工长据此保存普通覆根依据',
      },
      {
        id: 'CLIM-W3-2350',
        observedAt: '2026-12-01T23:50',
        zoneCode: 'W3',
        temperatureC: 1,
        source: '夜班现场气候查询',
        note: '23:50 查询到的 W3 1℃ 记录，南侧未受后续低温影响',
      },
      {
        id: 'CLIM-W2-2355',
        observedAt: '2026-12-01T23:55',
        zoneCode: 'W2',
        temperatureC: -3,
        source: '北侧观测员离线登记',
        offline: true,
        registeredAt: '2026-12-01T23:55',
        note: '迟到低温：离线登记 -3℃；按观测时间归入 NS-20261201 实际分区 W2，使 W2 需要防冻',
      },
      {
        id: 'CLIM-W2-0210',
        observedAt: '2026-12-02T02:10',
        zoneCode: 'W2',
        temperatureC: -1,
        source: '班后补测',
        note: '02:10 已超过夜班 02:00 结束时刻，不进本轮夜班查询与防冻依据',
      },
      {
        id: 'CLIM-NEXT-W2-2320',
        observedAt: '2026-12-02T23:20',
        zoneCode: 'W2',
        temperatureC: 2,
        source: '次日夜班观测',
        note: '次日夜班 NS-20261202 的 W2 记录，与本轮独立',
      },
      {
        id: 'CLIM-NEXT-W3-2335',
        observedAt: '2026-12-02T23:35',
        zoneCode: 'W3',
        temperatureC: 1.5,
        source: '次日夜班观测',
        note: '次日夜班 NS-20261202 的 W3 记录，与本轮独立',
      },
    ],
    // 实验/初始中心里已有的记录：23:50 两条 1℃、02:10 班后记录与次日夜班记录；
    // 唯独 23:55 的 -3℃ 还在离线手机上，尚未同步。
    baselineObservationIds: [
      'CLIM-W2-2350',
      'CLIM-W3-2350',
      'CLIM-W2-0210',
      'CLIM-NEXT-W2-2320',
      'CLIM-NEXT-W3-2335',
    ],
    completions: [
      {
        id: 'MULC-W2-ORD-01',
        shiftId: 'NS-20261201',
        zoneCode: 'W2',
        material: '普通覆盖材料（秸秆+无纺布）',
        thicknessCm: 5,
        areaM2: 120,
        laidAt: '2026-12-01T23:52',
        adoptedTemperatureC: 1,
        adoptedObservationId: 'CLIM-W2-2350',
        ticketNo: 'W2-MULC-20261201-01',
        note: '班组已在 W2 现场铺完普通材料；实铺厚度 5cm 与当时采用的 1℃ 读数固化在完工单',
      },
    ],
    basisSnapshots: [
      {
        id: 'BASIS-W2-2350',
        shiftId: 'NS-20261201',
        zoneCode: 'W2',
        observationId: 'CLIM-W2-2350',
        temperatureC: 1,
        material: '普通覆盖材料（秸秆+无纺布）',
        thicknessCm: 5,
        savedAt: '2026-12-01T23:50',
        note: '夜班工长在手机A保存的 W2 普通覆根排班依据',
      },
    ],
    lowObservationId: 'CLIM-W2-2355',
    completionId: 'MULC-W2-ORD-01',
    excludedObservationId: 'CLIM-W2-0210',
    syncLowAt: SCENARIO_SYNC_LOW_AT,
    syncCompletionAt: SCENARIO_SYNC_COMPLETION_AT,
    issueAt: SCENARIO_ISSUE_AT,
  }
}
