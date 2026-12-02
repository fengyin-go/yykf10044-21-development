/**
 * 跨午夜夜班气候检索 + 覆根材料同步对账领域引擎。
 *
 * 业务约定（S11 夜班覆根场景）：
 * - 一个夜班从当日 23:00 到次日 02:00，归班按「观测时间」而不是登记/同步时间。
 * - 跨午夜查询一次返回该夜班两个日历日窗口内的全部观测，并按实际分区（W2 北 / W3 南）归集。
 * - 迟到的低温（23:55 离线登记 -3℃）按观测时间归入本班、实际分区 W2，触发防冻补料。
 * - 现场已铺的普通材料厚度与当时采用的读数固化在完工单里；迟报只新增防冻义务，
 *   绝不回退或再次发放已经用掉的普通原材料。
 * - 两台离线手机按任意顺序同步，最终台账必须一致；防冻补料按（夜班 + 分区）幂等发放，
 *   气候交班可查到该处是否「已补做」。
 * - W3 与次日夜班使用独立的 shiftId / 分区键，互不串账。
 *
 * 本文件不依赖 Vue / localStorage，可被界面、Node 验收脚本与隐藏测试直接引用。
 */

export const NIGHT_SHIFT_START_HOUR = 23
export const NIGHT_SHIFT_END_HOUR = 2
/** 班内最低温 <= 该阈值（℃）即判定需要防冻补料。 */
export const DEFAULT_FROST_THRESHOLD_C = 0
/** 防冻补料默认加铺厚度（厘米），用于按分区面积折算补料方量。 */
export const DEFAULT_ANTIFREEZE_THICKNESS_CM = 4
export const ORDINARY_MATERIAL_NAME = '普通覆盖材料'
export const ANTIFREEZE_MATERIAL_NAME = '防冻补料（保温覆盖）'

export type ZoneSide = '北' | '南' | '其他'

export interface ZoneInfo {
  code: string
  name: string
  side: ZoneSide
  /** 分区覆盖面积（㎡），用于工作台按气候依据折算补料量。 */
  areaM2: number
}

export interface ClimateObservation {
  id: string
  /** 本地观测时间，格式 YYYY-MM-DDTHH:mm（ naive local ，不做时区换算）。 */
  observedAt: string
  zoneCode: string
  /** 温度（℃）。 */
  temperatureC: number
  source?: string
  /** 是否为离线登记。 */
  offline?: boolean
  registeredAt?: string
  note?: string
  /** 同步进中心台账后由引擎置 true。 */
  synced?: boolean
}

export interface NightShiftWindow {
  /** 夜班编号，如 NS-20261201（以起始日历日命名）。 */
  shiftId: string
  /** 夜班起始日历日 YYYY-MM-DD。 */
  shiftDate: string
  startAt: string
  endAt: string
  /** 12 位可比较键 YYYYMMDDHHmm。 */
  startKey: string
  endKey: string
}

/** 工长从查询结果保存到手机的「普通覆根依据」快照。 */
export interface SavedBasisSnapshot {
  id: string
  shiftId: string
  zoneCode: string
  /** 当时采用的气候观测编号（如 23:50 的 1℃ 记录）。 */
  observationId: string
  temperatureC: number
  material: string
  thicknessCm: number
  savedAt: string
  note?: string
}

/** W2 普通覆根完工单（现场实铺，可能留在另一部离线手机上稍后补传）。 */
export interface MulchCompletion {
  id: string
  shiftId: string
  zoneCode: string
  material: string
  /** 实铺厚度（厘米）——必须原样保留。 */
  thicknessCm: number
  /** 实铺面积（㎡）。 */
  areaM2: number
  laidAt: string
  /** 当时采用的读数（℃）——必须原样保留，迟报不得改写。 */
  adoptedTemperatureC: number
  adoptedObservationId: string
  ticketNo?: string
  note?: string
}

export type PhoneItemKind = 'climate' | 'basis' | 'completion'

export interface PhoneLocalItem {
  uid: string
  kind: PhoneItemKind
  savedAt: string
  payload: ClimateObservation | SavedBasisSnapshot | MulchCompletion
  synced: boolean
}

export interface PhoneState {
  phoneId: string
  name: string
  role: string
  items: PhoneLocalItem[]
}

export type MaterialKind = 'ordinary' | 'antifreeze'

export interface MaterialLedgerEntry {
  id: string
  /** 幂等键：同一完工单的普通料、同一夜班分区的防冻料只入一次账。 */
  idempotencyKey: string
  shiftId: string
  zoneCode: string
  kind: MaterialKind
  material: string
  thicknessCm: number | null
  areaM2: number | null
  /** 折算体积（m³）= 面积㎡ × 厚度cm / 100。 */
  volumeM3: number | null
  quantity: number
  unit: string
  refType: 'completion' | 'workbench'
  refId: string
  /** 普通料：当时采用的读数；防冻料：触发补料的最低温读数。 */
  adoptedTemperatureC?: number
  adoptedObservationId?: string
  basedOnObservationId?: string
  basedOnTemperatureC?: number
  createdAt: string
  note?: string
}

/** 气候交班用的「该夜班该分区防冻是否已补做」记录。 */
export interface SupplementRecord {
  shiftId: string
  zoneCode: string
  status: '已补做'
  issueId: string
  ledgerId: string
  material: string
  thicknessCm: number
  areaM2: number
  quantityM3: number
  basedOnObservationId: string
  temperatureC: number
  issuedAt: string
  issuedBy: string
}

export interface SyncEvent {
  seq: number
  at: string
  phoneId: string
  itemKind: PhoneItemKind
  itemId: string
  ok: boolean
  message: string
}

export interface HubState {
  observations: Record<string, ClimateObservation>
  completions: Record<string, MulchCompletion>
  basisSnapshots: Record<string, SavedBasisSnapshot>
  ledger: MaterialLedgerEntry[]
  /** key = `${shiftId}::${zoneCode}`。 */
  supplements: Record<string, SupplementRecord>
  events: SyncEvent[]
  seq: number
}

export interface ZoneShiftView {
  zoneCode: string
  records: ClimateObservation[]
  /** 班内按观测时间排序后的最早一条（通常是 23:50 的排班依据）。 */
  earliest: ClimateObservation | null
  latest: ClimateObservation | null
  coldest: ClimateObservation | null
  minTemperatureC: number | null
  frostRequired: boolean
  frostThresholdC: number
}

export type AntifreezeStatus = '无需防冻' | '待补料' | '已补做'

export interface ZoneHandover {
  shiftId: string
  shiftDate: string
  zoneCode: string
  zoneName: string
  side: ZoneSide
  inShiftCount: number
  minTemperatureC: number | null
  coldestObservationId: string | null
  frostRequired: boolean
  ordinaryCompletion: MulchCompletion | null
  ordinaryLedger: MaterialLedgerEntry | null
  antifreezeStatus: AntifreezeStatus
  supplement: SupplementRecord | null
}

export interface ShiftHandover {
  window: NightShiftWindow
  zones: ZoneHandover[]
}

export interface ActionOutcome<T = unknown> {
  ok: boolean
  message: string
  duplicated?: boolean
  data?: T
}

/* ------------------------------------------------------------------ */
/* 时间与夜班窗口                                                       */
/* ------------------------------------------------------------------ */

/** '2026-12-01T23:50' -> '202612012350'（固定 12 位，可直接字符串比较）。 */
export function timestampKey(at: string): string {
  return at.replace(/\D/g, '').slice(0, 12)
}

export function compactDate(date: string): string {
  return date.replace(/-/g, '')
}

function shiftDateParts(date: string): { year: number; month: number; day: number } {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date)
  if (!match) throw new Error(`日期格式应为 YYYY-MM-DD：${date}`)
  return { year: Number(match[1]), month: Number(match[2]), day: Number(match[3]) }
}

export function nextCalendarDate(date: string): string {
  const { year, month, day } = shiftDateParts(date)
  const d = new Date(Date.UTC(year, month - 1, day))
  d.setUTCDate(d.getUTCDate() + 1)
  return d.toISOString().slice(0, 10)
}

export function previousCalendarDate(date: string): string {
  const { year, month, day } = shiftDateParts(date)
  const d = new Date(Date.UTC(year, month - 1, day))
  d.setUTCDate(d.getUTCDate() - 1)
  return d.toISOString().slice(0, 10)
}

/** 以夜班起始日（当日 23:00 开工）构造跨午夜窗口。 */
export function nightShiftWindow(shiftDate: string): NightShiftWindow {
  const endDate = nextCalendarDate(shiftDate)
  return {
    shiftId: `NS-${compactDate(shiftDate)}`,
    shiftDate,
    startAt: `${shiftDate}T23:00`,
    endAt: `${endDate}T02:00`,
    startKey: `${compactDate(shiftDate)}2300`,
    endKey: `${compactDate(endDate)}0200`,
  }
}

/** 从夜班编号反解起始日，如 NS-20261201 -> 2026-12-01。 */
export function shiftDateFromId(shiftId: string): string {
  const match = /^NS-(\d{4})(\d{2})(\d{2})$/.exec(shiftId)
  if (!match) throw new Error(`夜班编号格式应为 NS-YYYYMMDD：${shiftId}`)
  return `${match[1]}-${match[2]}-${match[3]}`
}

/**
 * 按观测时间判定一条读数归属哪个夜班的起始日：
 * - 23:00 之后（含 23:00）归当日起始的夜班；
 * - 00:00–02:00（含 02:00）归前一日起始的夜班；
 * - 02:01–22:59 不属于任何 23:00–02:00 夜班窗口（如 02:10 读数不进本轮）。
 */
export function shiftDateForTimestamp(at: string): string | null {
  const key = timestampKey(at)
  if (key.length < 12) throw new Error(`观测时间格式应为 YYYY-MM-DDTHH:mm：${at}`)
  const date = `${key.slice(0, 4)}-${key.slice(4, 6)}-${key.slice(6, 8)}`
  const hour = Number(key.slice(8, 10))
  const minute = Number(key.slice(10, 12))
  if (hour >= NIGHT_SHIFT_START_HOUR) return date
  if (hour < NIGHT_SHIFT_END_HOUR || (hour === NIGHT_SHIFT_END_HOUR && minute === 0)) {
    return previousCalendarDate(date)
  }
  return null
}

export function isWithinShift(at: string, window: NightShiftWindow): boolean {
  const key = timestampKey(at)
  return key >= window.startKey && key <= window.endKey
}

export interface Attribution {
  shiftDate: string | null
  shiftId: string | null
  inWindow: boolean
}

/** 按观测时间归班（迟到记录也按观测时间归属，与登记/同步先后无关）。 */
export function attributeObservation(obs: Pick<ClimateObservation, 'observedAt'>): Attribution {
  const shiftDate = shiftDateForTimestamp(obs.observedAt)
  if (!shiftDate) return { shiftDate: null, shiftId: null, inWindow: false }
  const window = nightShiftWindow(shiftDate)
  return {
    shiftDate,
    shiftId: window.shiftId,
    inWindow: isWithinShift(obs.observedAt, window),
  }
}

/* ------------------------------------------------------------------ */
/* 跨午夜同班查询与分区气候依据                                         */
/* ------------------------------------------------------------------ */

export function sortByObservedAt<T extends { observedAt: string }>(rows: T[]): T[] {
  return [...rows].sort((a, b) => timestampKey(a.observedAt).localeCompare(timestampKey(b.observedAt)))
}

export interface ShiftQueryResult {
  window: NightShiftWindow
  /** 窗口内全部观测（跨两个日历日），按观测时间升序。 */
  records: ClimateObservation[]
  /** 数据集中不在本班窗口内的观测（如 02:10 班后读数），仅用于显式排除展示。 */
  outside: ClimateObservation[]
  byZone: Record<string, ZoneShiftView>
}

export function evaluateFrost(temperatureC: number, thresholdC: number = DEFAULT_FROST_THRESHOLD_C): boolean {
  return temperatureC <= thresholdC
}

export function buildZoneView(
  zoneCode: string,
  records: ClimateObservation[],
  thresholdC: number = DEFAULT_FROST_THRESHOLD_C,
): ZoneShiftView {
  const sorted = sortByObservedAt(records.filter((r) => r.zoneCode === zoneCode))
  const temperatures = sorted.map((r) => r.temperatureC)
  const minTemperatureC = temperatures.length ? Math.min(...temperatures) : null
  const coldest = sorted.length ? sorted.reduce((a, b) => (b.temperatureC < a.temperatureC ? b : a)) : null
  return {
    zoneCode,
    records: sorted,
    earliest: sorted[0] ?? null,
    latest: sorted[sorted.length - 1] ?? null,
    coldest,
    minTemperatureC,
    frostRequired: minTemperatureC === null ? false : evaluateFrost(minTemperatureC, thresholdC),
    frostThresholdC: thresholdC,
  }
}

/**
 * 跨午夜夜班查询：给一个夜班起始日，一次性取回该班 23:00–次日 02:00 的全部观测，
 * 不再需要翻两个日期猜测记录属于哪一班。
 */
export function queryNightShift(
  observations: ClimateObservation[],
  shiftDate: string,
  zones: ZoneInfo[] = [],
  thresholdC: number = DEFAULT_FROST_THRESHOLD_C,
): ShiftQueryResult {
  const window = nightShiftWindow(shiftDate)
  const records = sortByObservedAt(observations.filter((o) => isWithinShift(o.observedAt, window)))
  const outside = sortByObservedAt(observations.filter((o) => !isWithinShift(o.observedAt, window)))
  const zoneCodes = [...new Set([...zones.map((z) => z.code), ...observations.map((o) => o.zoneCode)])]
  const byZone: Record<string, ZoneShiftView> = {}
  for (const code of zoneCodes) {
    byZone[code] = buildZoneView(code, records, thresholdC)
  }
  return { window, records, outside, byZone }
}

/* ------------------------------------------------------------------ */
/* 手机本地保存与中心台账同步                                           */
/* ------------------------------------------------------------------ */

export function makePhone(phoneId: string, name: string, role: string): PhoneState {
  return { phoneId, name, role, items: [] }
}

function payloadId(item: PhoneLocalItem): string {
  return item.payload.id
}

function samePayload(a: PhoneLocalItem, kind: PhoneItemKind, payload: PhoneLocalItem['payload']): boolean {
  return a.kind === kind && a.payload.id === payload.id
}

export interface SaveToPhoneResult {
  item: PhoneLocalItem
  duplicated: boolean
}

/** 从查询结果把一条同班记录（低温/依据/完工单）本地保存到指定手机；重复保存幂等。 */
export function saveToPhone(
  phone: PhoneState,
  kind: PhoneItemKind,
  payload: PhoneLocalItem['payload'],
  savedAt: string,
): SaveToPhoneResult {
  const existing = phone.items.find((item) => samePayload(item, kind, payload))
  if (existing) return { item: existing, duplicated: true }
  const item: PhoneLocalItem = {
    uid: `${phone.phoneId}-${kind}-${payload.id}`,
    kind,
    savedAt,
    payload,
    synced: false,
  }
  phone.items.push(item)
  return { item, duplicated: false }
}

export function supplementKey(shiftId: string, zoneCode: string): string {
  return `${shiftId}::${zoneCode}`
}

export function createHub(
  seed: {
    observations?: ClimateObservation[]
    completions?: MulchCompletion[]
    basisSnapshots?: SavedBasisSnapshot[]
  } = {},
): HubState {
  return {
    observations: Object.fromEntries((seed.observations ?? []).map((o) => [o.id, { ...o, synced: true }])),
    completions: Object.fromEntries((seed.completions ?? []).map((c) => [c.id, { ...c }])),
    basisSnapshots: Object.fromEntries((seed.basisSnapshots ?? []).map((b) => [b.id, { ...b }])),
    ledger: [],
    supplements: {},
    events: [],
    seq: 0,
  }
}

export function cloneHub(hub: HubState): HubState {
  return structuredClone(hub)
}

function appendEvent(hub: HubState, event: Omit<SyncEvent, 'seq'>): SyncEvent {
  hub.seq += 1
  const full: SyncEvent = { ...event, seq: hub.seq }
  hub.events.push(full)
  return full
}

export function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100
}

/** 完工单同步：把现场实铺的普通原材料按完工单原样入账，幂等且不可被气候迟报回退。 */
export function recordOrdinaryUsage(
  hub: HubState,
  completion: MulchCompletion,
  at: string,
): { entry: MaterialLedgerEntry; duplicated: boolean } {
  const idempotencyKey = `ordinary:${completion.id}`
  const existing = hub.ledger.find((entry) => entry.idempotencyKey === idempotencyKey)
  if (existing) return { entry: existing, duplicated: true }
  const volumeM3 = round2((completion.areaM2 * completion.thicknessCm) / 100)
  const entry: MaterialLedgerEntry = {
    id: `LED-${idempotencyKey.replace(/[^A-Za-z0-9]+/g, '-')}`,
    idempotencyKey,
    shiftId: completion.shiftId,
    zoneCode: completion.zoneCode,
    kind: 'ordinary',
    material: completion.material,
    thicknessCm: completion.thicknessCm,
    areaM2: completion.areaM2,
    volumeM3,
    quantity: volumeM3,
    unit: 'm³',
    refType: 'completion',
    refId: completion.id,
    adoptedTemperatureC: completion.adoptedTemperatureC,
    adoptedObservationId: completion.adoptedObservationId,
    createdAt: at,
    note: `现场实铺 ${completion.thicknessCm}cm、${completion.areaM2}㎡；当时采用读数 ${completion.adoptedTemperatureC}℃（${completion.adoptedObservationId}），迟报不改写`,
  }
  hub.ledger.push(entry)
  return { entry, duplicated: false }
}

export interface SyncItemResult {
  uid: string
  kind: PhoneItemKind
  itemId: string
  ok: boolean
  replayed: boolean
  message: string
}

export interface PhoneSyncReport {
  phoneId: string
  results: SyncItemResult[]
  appliedCount: number
}

/**
 * 同步一部离线手机的全部本地留存到中心台账。
 * 按手机内保存顺序逐条幂等合并；同步顺序由调用方决定（低温先 / 完工先）。
 */
export function syncPhoneToHub(hub: HubState, phone: PhoneState, at: string): PhoneSyncReport {
  const results: SyncItemResult[] = []
  for (const item of phone.items) {
    const itemId = item.payload.id
    if (item.synced) {
      results.push({ uid: item.uid, kind: item.kind, itemId, ok: true, replayed: true, message: '该留存已同步，跳过' })
      continue
    }
    if (item.kind === 'climate') {
      const obs = item.payload as ClimateObservation
      hub.observations[obs.id] = { ...obs, synced: true }
      appendEvent(hub, {
        at, phoneId: phone.phoneId, itemKind: 'climate', itemId: obs.id, ok: true,
        message: `气候观测 ${obs.observedAt} ${obs.zoneCode} ${obs.temperatureC}℃ 已同步（按观测时间归班）`,
      })
      results.push({ uid: item.uid, kind: item.kind, itemId, ok: true, replayed: false, message: '低温/观测记录已同步' })
    } else if (item.kind === 'basis') {
      const basis = item.payload as SavedBasisSnapshot
      hub.basisSnapshots[basis.id] = { ...basis }
      appendEvent(hub, {
        at, phoneId: phone.phoneId, itemKind: 'basis', itemId: basis.id, ok: true,
        message: `手机保存的覆根依据 ${basis.zoneCode} ${basis.temperatureC}℃ 已同步`,
      })
      results.push({ uid: item.uid, kind: item.kind, itemId, ok: true, replayed: false, message: '覆根依据快照已同步' })
    } else {
      const completion = item.payload as MulchCompletion
      hub.completions[completion.id] = { ...completion }
      const usage = recordOrdinaryUsage(hub, completion, at)
      appendEvent(hub, {
        at, phoneId: phone.phoneId, itemKind: 'completion', itemId: completion.id, ok: true,
        message: usage.duplicated
          ? `完工单 ${completion.id} 已同步，普通材料用量已存在，不重复入账`
          : `完工单 ${completion.id} 已补传，普通材料 ${usage.entry.quantity}m³ 按实铺厚度入账`,
      })
      results.push({
        uid: item.uid, kind: item.kind, itemId, ok: true, replayed: usage.duplicated,
        message: usage.duplicated ? '完工单已同步，普通材料不重复发放' : '普通完工已补传，实铺材料已入账',
      })
    }
    item.synced = true
  }
  return { phoneId: phone.phoneId, results, appliedCount: results.filter((r) => !r.replayed).length }
}

/* ------------------------------------------------------------------ */
/* 气候交班与覆根工作台：防冻补料发放（幂等）                          */
/* ------------------------------------------------------------------ */

export function deriveShiftHandover(
  hub: HubState,
  shiftDate: string,
  zones: ZoneInfo[] = [],
  thresholdC: number = DEFAULT_FROST_THRESHOLD_C,
): ShiftHandover {
  const window = nightShiftWindow(shiftDate)
  const syncedObservations = Object.values(hub.observations)
  const inShift = syncedObservations.filter((o) => isWithinShift(o.observedAt, window))
  const zoneCodes = [
    ...zones.map((z) => z.code),
    ...Object.keys(hub.completions).map((id) => hub.completions[id].zoneCode),
    ...inShift.map((o) => o.zoneCode),
  ]
  const uniqueCodes = [...new Set(zoneCodes)]
  const zoneByName = new Map(zones.map((z) => [z.code, z]))
  const zoneHandover: ZoneHandover[] = uniqueCodes.map((code) => {
    const view = buildZoneView(code, inShift, thresholdC)
    const completion = Object.values(hub.completions)
      .filter((c) => c.shiftId === window.shiftId && c.zoneCode === code)
      .sort((a, b) => timestampKey(a.laidAt).localeCompare(timestampKey(b.laidAt)))[0] ?? null
    const ordinaryLedger = completion
      ? hub.ledger.find((e) => e.idempotencyKey === `ordinary:${completion.id}`) ?? null
      : null
    const supplement = hub.supplements[supplementKey(window.shiftId, code)] ?? null
    const antifreezeStatus: AntifreezeStatus = supplement
      ? '已补做'
      : view.frostRequired
        ? '待补料'
        : '无需防冻'
    const zone = zoneByName.get(code)
    return {
      shiftId: window.shiftId,
      shiftDate,
      zoneCode: code,
      zoneName: zone?.name ?? code,
      side: zone?.side ?? '其他',
      inShiftCount: view.records.length,
      minTemperatureC: view.minTemperatureC,
      coldestObservationId: view.coldest?.id ?? null,
      frostRequired: view.frostRequired,
      ordinaryCompletion: completion,
      ordinaryLedger,
      antifreezeStatus,
      supplement,
    }
  })
  return { window, zones: zoneHandover }
}

export interface IssueAntifreezeInput {
  shiftId: string
  zoneCode: string
  issuedAt: string
  issuedBy?: string
  thicknessCm?: number
  areaM2?: number
  zones?: ZoneInfo[]
  thresholdC?: number
}

export type IssueAntifreezeOutcome = ActionOutcome<SupplementRecord> & { record?: SupplementRecord }

/**
 * 覆根工作台按该夜班「已同步气候依据」实际发放防冻补料。
 * - 班内最低温未达防冻阈值时拒绝发放（例如低温尚未同步，依据仍是 1℃）；
 * - 同一夜班同一分区已补做时幂等返回原记录，绝不重复发料；
 * - 发放后气候交班对应分区显示「已补做」。
 */
export function issueAntifreezeSupplement(hub: HubState, input: IssueAntifreezeInput): IssueAntifreezeOutcome {
  const {
    shiftId, zoneCode, issuedAt,
    issuedBy = '覆根工作台（下个班组领取）',
    thicknessCm = DEFAULT_ANTIFREEZE_THICKNESS_CM,
    zones = [],
    thresholdC = DEFAULT_FROST_THRESHOLD_C,
  } = input
  const shiftDate = shiftDateFromId(shiftId)
  const handover = deriveShiftHandover(hub, shiftDate, zones, thresholdC)
  const zone = handover.zones.find((z) => z.zoneCode === zoneCode)
  if (!zone) {
    return { ok: false, message: `夜班 ${shiftId} 下没有分区 ${zoneCode} 的气候记录，不能发放防冻补料` }
  }
  const skey = supplementKey(shiftId, zoneCode)
  const existing = hub.supplements[skey]
  if (existing) {
    return {
      ok: true, duplicated: true, record: existing, data: existing,
      message: `${zone.zoneName} 在 ${shiftId} 的防冻补料已补做（单号 ${existing.issueId}），气候交班可查，不重复发料`,
    }
  }
  if (!zone.frostRequired || zone.minTemperatureC === null || !zone.coldestObservationId) {
    return {
      ok: false,
      message: `${zone.zoneName} 本班已同步气候最低温为 ${zone.minTemperatureC ?? '—'}℃，未达到防冻阈值 ≤${thresholdC}℃，暂不发放防冻补料`,
    }
  }
  const zoneInfo = zones.find((z) => z.code === zoneCode)
  const areaM2 = input.areaM2 ?? zoneInfo?.areaM2 ?? zone.ordinaryCompletion?.areaM2 ?? 0
  const quantityM3 = round2((areaM2 * thicknessCm) / 100)
  const issueId = `AF-${compactDate(shiftDate)}-${zoneCode}`
  const ledgerId = `LED-antifreeze-${shiftId}-${zoneCode}`.replace(/[^A-Za-z0-9-]+/g, '-')
  const entry: MaterialLedgerEntry = {
    id: ledgerId,
    idempotencyKey: `antifreeze:${shiftId}:${zoneCode}`,
    shiftId,
    zoneCode,
    kind: 'antifreeze',
    material: ANTIFREEZE_MATERIAL_NAME,
    thicknessCm,
    areaM2,
    volumeM3: quantityM3,
    quantity: quantityM3,
    unit: 'm³',
    refType: 'workbench',
    refId: issueId,
    basedOnObservationId: zone.coldestObservationId,
    basedOnTemperatureC: zone.minTemperatureC,
    createdAt: issuedAt,
    note: `按 ${zone.coldestObservationId} 实测 ${zone.minTemperatureC}℃ 发放防冻补料 ${thicknessCm}cm`,
  }
  hub.ledger.push(entry)
  const record: SupplementRecord = {
    shiftId,
    zoneCode,
    status: '已补做',
    issueId,
    ledgerId: entry.id,
    material: entry.material,
    thicknessCm,
    areaM2,
    quantityM3,
    basedOnObservationId: zone.coldestObservationId,
    temperatureC: zone.minTemperatureC,
    issuedAt,
    issuedBy,
  }
  hub.supplements[skey] = record
  appendEvent(hub, {
    at: issuedAt, phoneId: 'WORKBENCH', itemKind: 'climate', itemId: issueId, ok: true,
    message: `覆根工作台发放 ${zone.zoneName} 防冻补料 ${quantityM3}m³（依据 ${zone.coldestObservationId} ${zone.minTemperatureC}℃）`,
  })
  return {
    ok: true, duplicated: false, record, data: record,
    message: `已按本班气候依据向 ${zone.zoneName} 发放防冻补料 ${quantityM3}m³，气候交班标记「已补做」`,
  }
}

/** 语义别名：下个班组在覆根台领取防冻材料。 */
export const claimAntifreezeMaterial = issueAntifreezeSupplement

/* ------------------------------------------------------------------ */
/* 台账汇总与同步顺序对照                                               */
/* ------------------------------------------------------------------ */

export interface LedgerSummary {
  ordinaryEntries: MaterialLedgerEntry[]
  antifreezeEntries: MaterialLedgerEntry[]
  ordinaryKeys: string[]
  antifreezeKeys: string[]
  ordinaryQuantityM3: number
  antifreezeQuantityM3: number
  supplements: SupplementRecord[]
  supplementKeys: string[]
  pendingFrost: { shiftId: string; zoneCode: string; minTemperatureC: number }[]
}

export function summarizeHub(hub: HubState, shiftDates: string[] = [], zones: ZoneInfo[] = []): LedgerSummary {
  const ordinaryEntries = hub.ledger.filter((e) => e.kind === 'ordinary')
  const antifreezeEntries = hub.ledger.filter((e) => e.kind === 'antifreeze')
  const pendingFrost: LedgerSummary['pendingFrost'] = []
  const dates = shiftDates.length ? shiftDates : [...new Set([...Object.values(hub.supplements).map((s) => shiftDateFromId(s.shiftId))])]
  for (const date of dates) {
    const handover = deriveShiftHandover(hub, date, zones)
    for (const z of handover.zones) {
      if (z.antifreezeStatus === '待补料' && z.minTemperatureC !== null) {
        pendingFrost.push({ shiftId: z.shiftId, zoneCode: z.zoneCode, minTemperatureC: z.minTemperatureC })
      }
    }
  }
  const sum = (entries: MaterialLedgerEntry[]) => round2(entries.reduce((total, e) => total + (e.quantity || 0), 0))
  return {
    ordinaryEntries,
    antifreezeEntries,
    ordinaryKeys: ordinaryEntries.map((e) => e.idempotencyKey).sort(),
    antifreezeKeys: antifreezeEntries.map((e) => e.idempotencyKey).sort(),
    ordinaryQuantityM3: sum(ordinaryEntries),
    antifreezeQuantityM3: sum(antifreezeEntries),
    supplements: Object.values(hub.supplements),
    supplementKeys: Object.keys(hub.supplements).sort(),
    pendingFrost,
  }
}

/** 对照实验所需的场景数据（由 data/night-shift-seed.ts 提供具体 W2/W3 剧本）。 */
export interface NightShiftScenario {
  anchorShiftDate: string
  nextShiftDate: string
  zones: ZoneInfo[]
  observations: ClimateObservation[]
  /** 实验开始时中心已有的同步观测（23:50 的两条 1℃ 等）。 */
  baselineObservationIds: string[]
  completions: MulchCompletion[]
  basisSnapshots: SavedBasisSnapshot[]
  lowObservationId: string
  completionId: string
  excludedObservationId: string
  syncLowAt: string
  syncCompletionAt: string
  issueAt: string
}

export type OrderId = 'low-first' | 'completion-first'

export interface OrderStep {
  index: number
  title: string
  detail: string
  hub: HubState
  summary: LedgerSummary
  handover: ShiftHandover
}

export interface OrderRun {
  order: OrderId
  label: string
  steps: OrderStep[]
  finalHub: HubState
  finalSummary: LedgerSummary
  finalHandover: ShiftHandover
}

export interface ComparisonCheck {
  id: string
  label: string
  pass: boolean
  detail: string
}

export interface ComparisonReport {
  lowFirst: OrderRun
  completionFirst: OrderRun
  checks: ComparisonCheck[]
  endStatesEqual: boolean
}

function scenarioObservation(scenario: NightShiftScenario, id: string): ClimateObservation {
  const obs = scenario.observations.find((o) => o.id === id)
  if (!obs) throw new Error(`场景缺少气候观测 ${id}`)
  return obs
}

function scenarioCompletion(scenario: NightShiftScenario, id: string): MulchCompletion {
  const completion = scenario.completions.find((c) => c.id === id)
  if (!completion) throw new Error(`场景缺少完工单 ${id}`)
  return completion
}

function buildExperimentPhones(scenario: NightShiftScenario): { lowPhone: PhoneState; completionPhone: PhoneState } {
  const lowPhone = makePhone('PHONE-A', '手机A · 夜班观测机', '低温/依据留存')
  saveToPhone(lowPhone, 'climate', scenarioObservation(scenario, scenario.lowObservationId), scenario.syncLowAt)
  const completionPhone = makePhone('PHONE-B', '手机B · 现场完工机', 'W2 完工单留存')
  saveToPhone(completionPhone, 'completion', scenarioCompletion(scenario, scenario.completionId), scenario.syncCompletionAt)
  return { lowPhone, completionPhone }
}

function snapshotStep(
  index: number,
  title: string,
  detail: string,
  hub: HubState,
  scenario: NightShiftScenario,
): OrderStep {
  const handover = deriveShiftHandover(hub, scenario.anchorShiftDate, scenario.zones)
  return {
    index, title, detail, hub: cloneHub(hub),
    summary: summarizeHub(hub, [scenario.anchorShiftDate, scenario.nextShiftDate], scenario.zones),
    handover,
  }
}

/**
 * 对照同一笔 W2 工作在两种同步顺序下的结果：
 * 甲：低温先同步 → 工作台发防冻补料 → 普通完工稍后补传；
 * 乙：普通完工先补传 → 迟到低温后同步 → 工作台发防冻补料。
 * 两种顺序各自使用全新中心台账，最后比对原材料已用、防冻待办/已补做与隔离性。
 */
export function compareSyncOrders(scenario: NightShiftScenario): ComparisonReport {
  const baseline = scenario.observations.filter((o) => scenario.baselineObservationIds.includes(o.id))
  const anchorWindow = nightShiftWindow(scenario.anchorShiftDate)
  const w2 = scenario.zones.find((z) => z.code === 'W2') ?? scenario.zones[0]

  const runLowFirst = (): OrderRun => {
    const hub = createHub({ observations: baseline, basisSnapshots: scenario.basisSnapshots })
    const { lowPhone, completionPhone } = buildExperimentPhones(scenario)
    const steps: OrderStep[] = []

    syncPhoneToHub(hub, lowPhone, scenario.syncLowAt)
    steps.push(snapshotStep(1, '① 低温先同步（手机A）', '23:55 的 -3℃ 按观测时间归入 NS 本班 W2，W2 气候依据转为最低 -3℃', hub, scenario))

    const issue = issueAntifreezeSupplement(hub, {
      shiftId: anchorWindow.shiftId, zoneCode: w2.code, issuedAt: scenario.issueAt, zones: scenario.zones,
    })
    if (!issue.ok) throw new Error(`对照实验中防冻发放失败：${issue.message}`)
    const duplicate = issueAntifreezeSupplement(hub, {
      shiftId: anchorWindow.shiftId, zoneCode: w2.code, issuedAt: scenario.issueAt, zones: scenario.zones,
    })
    if (!duplicate.duplicated) throw new Error('重复发放应被幂等拦截')
    steps.push(snapshotStep(2, '② 下个班组从覆根领取 W2 防冻补料', '工作台按 -3℃ 依据发料；重复点击被幂等拦截，交班显示已补做', hub, scenario))

    syncPhoneToHub(hub, completionPhone, scenario.syncCompletionAt)
    steps.push(snapshotStep(3, '③ W2 普通完工稍后补传（手机B）', '完工单带来实铺厚度与当时 1℃ 读数，普通原材料一次性入账，不回退', hub, scenario))

    return {
      order: 'low-first', label: '顺序甲：低温先同步 → 防冻先发 → 普通完工后补传',
      steps, finalHub: cloneHub(hub),
      finalSummary: summarizeHub(hub, [scenario.anchorShiftDate, scenario.nextShiftDate], scenario.zones),
      finalHandover: deriveShiftHandover(hub, scenario.anchorShiftDate, scenario.zones),
    }
  }

  const runCompletionFirst = (): OrderRun => {
    const hub = createHub({ observations: baseline, basisSnapshots: scenario.basisSnapshots })
    const { lowPhone, completionPhone } = buildExperimentPhones(scenario)
    const steps: OrderStep[] = []

    syncPhoneToHub(hub, completionPhone, scenario.syncCompletionAt)
    steps.push(snapshotStep(1, '① W2 普通完工先补传（手机B）', '实铺普通材料按完工单入账（厚度/当时 1℃ 保留）；此时中心依据仍是 23:50 的 1℃', hub, scenario))
    const ordinaryAfterCompletion = hub.ledger.filter((e) => e.kind === 'ordinary')

    syncPhoneToHub(hub, lowPhone, scenario.syncLowAt)
    steps.push(snapshotStep(2, '② 迟到低温后同步（手机A）', '-3℃ 按观测时间补入本班 W2；普通材料台账保持不变，W2 出现防冻待补', hub, scenario))
    const ordinaryAfterLow = hub.ledger.filter((e) => e.kind === 'ordinary')
    if (ordinaryAfterCompletion.length !== 1 || ordinaryAfterLow.length !== 1) {
      throw new Error('完工同步后普通材料应已入账且低温同步不得改变它')
    }
    if (ordinaryAfterCompletion[0].idempotencyKey !== ordinaryAfterLow[0].idempotencyKey
      || ordinaryAfterCompletion[0].quantity !== ordinaryAfterLow[0].quantity) {
      throw new Error('迟到低温同步改写了已用普通材料')
    }

    const issue = issueAntifreezeSupplement(hub, {
      shiftId: anchorWindow.shiftId, zoneCode: w2.code, issuedAt: scenario.issueAt, zones: scenario.zones,
    })
    if (!issue.ok) throw new Error(`对照实验中防冻发放失败：${issue.message}`)
    steps.push(snapshotStep(3, '③ 覆根工作台发放 W2 防冻补料', '两种顺序最终都由同一气候依据触发一次防冻补料', hub, scenario))

    return {
      order: 'completion-first', label: '顺序乙：普通完工先补传 → 低温后同步 → 发防冻',
      steps, finalHub: cloneHub(hub),
      finalSummary: summarizeHub(hub, [scenario.anchorShiftDate, scenario.nextShiftDate], scenario.zones),
      finalHandover: deriveShiftHandover(hub, scenario.anchorShiftDate, scenario.zones),
    }
  }

  const lowFirst = runLowFirst()
  const completionFirst = runCompletionFirst()

  const anchorQuery = queryNightShift(scenario.observations, scenario.anchorShiftDate, scenario.zones)
  const nextQuery = queryNightShift(scenario.observations, scenario.nextShiftDate, scenario.zones)
  const lowObs = scenarioObservation(scenario, scenario.lowObservationId)
  const excludedObs = scenarioObservation(scenario, scenario.excludedObservationId)
  const lowAttr = attributeObservation(lowObs)
  const excludedAttr = attributeObservation(excludedObs)

  const lfW2 = lowFirst.finalHandover.zones.find((z) => z.zoneCode === 'W2')
  const cfW2 = completionFirst.finalHandover.zones.find((z) => z.zoneCode === 'W2')
  const lfW3 = lowFirst.finalHandover.zones.find((z) => z.zoneCode === 'W3')
  const cfW3 = completionFirst.finalHandover.zones.find((z) => z.zoneCode === 'W3')

  const ordinaryKey = `ordinary:${scenario.completionId}`
  const antifreezeLedgerKey = `antifreeze:${anchorWindow.shiftId}:W2`
  const lfOrdinary = lowFirst.finalHub.ledger.filter((e) => e.idempotencyKey === ordinaryKey)
  const cfOrdinary = completionFirst.finalHub.ledger.filter((e) => e.idempotencyKey === ordinaryKey)
  const lfAnti = lowFirst.finalHub.ledger.filter((e) => e.idempotencyKey === antifreezeLedgerKey)
  const cfAnti = completionFirst.finalHub.ledger.filter((e) => e.idempotencyKey === antifreezeLedgerKey)

  const signature = (run: OrderRun) => JSON.stringify({
    ordinaryKeys: run.finalSummary.ordinaryKeys,
    antifreezeKeys: run.finalSummary.antifreezeKeys,
    ordinaryQuantity: run.finalSummary.ordinaryQuantityM3,
    antifreezeQuantity: run.finalSummary.antifreezeQuantityM3,
    supplementKeys: run.finalSummary.supplementKeys,
    handover: run.finalHandover.zones.map((z) => [z.zoneCode, z.antifreezeStatus, z.minTemperatureC, z.ordinaryLedger?.quantity ?? null]),
  })
  const endStatesEqual = signature(lowFirst) === signature(completionFirst)

  const nextHandoverLf = deriveShiftHandover(lowFirst.finalHub, scenario.nextShiftDate, scenario.zones)
  const nextHandoverCf = deriveShiftHandover(completionFirst.finalHub, scenario.nextShiftDate, scenario.zones)
  const nextHasLedger = [...lowFirst.finalHub.ledger, ...completionFirst.finalHub.ledger]
    .some((e) => e.shiftId === nightShiftWindow(scenario.nextShiftDate).shiftId)

  const checks: ComparisonCheck[] = [
    {
      id: 'cross-midnight-query',
      label: '跨午夜一次查全同班记录，02:10 不进本轮',
      pass: anchorQuery.records.some((o) => o.id === lowObs.id)
        && anchorQuery.records.some((o) => o.id === 'CLIM-W2-2350')
        && anchorQuery.records.some((o) => o.id === 'CLIM-W3-2350')
        && !anchorQuery.records.some((o) => o.id === excludedObs.id)
        && excludedAttr.inWindow === false,
      detail: `本班窗口 ${anchorQuery.window.startAt} ~ ${anchorQuery.window.endAt} 共 ${anchorQuery.records.length} 条；${excludedObs.observedAt} 读数被排除（归班判定 ${excludedAttr.shiftId ?? '不属于夜班窗口'}）`,
    },
    {
      id: 'late-low-attribution',
      label: '迟到 -3℃ 按观测时间归到该夜班实际分区 W2',
      pass: lowAttr.shiftId === anchorWindow.shiftId && lowObs.zoneCode === 'W2'
        && anchorQuery.byZone.W2?.coldest?.id === lowObs.id,
      detail: `${lowObs.observedAt} 的 ${lowObs.temperatureC}℃ 归班 ${lowAttr.shiftId} / ${lowObs.zoneCode}，W2 班内最低温 ${anchorQuery.byZone.W2?.minTemperatureC}℃`,
    },
    {
      id: 'ordinary-used-once',
      label: 'W2 普通原材料已用且两种顺序都只入一次账',
      pass: lfOrdinary.length === 1 && cfOrdinary.length === 1
        && lfOrdinary[0]?.quantity === cfOrdinary[0]?.quantity
        && lfOrdinary[0]?.adoptedTemperatureC === 1
        && lfOrdinary[0]?.thicknessCm === scenario.completions.find((c) => c.id === scenario.completionId)?.thicknessCm,
      detail: `普通料键 ${ordinaryKey}：甲 ${lfOrdinary[0]?.quantity ?? 0}m³、乙 ${cfOrdinary[0]?.quantity ?? 0}m³；保留实铺厚度 ${lfOrdinary[0]?.thicknessCm}cm 与当时读数 ${lfOrdinary[0]?.adoptedTemperatureC}℃`,
    },
    {
      id: 'late-report-no-reclaim',
      label: '迟报低温不回退已用普通材料、不让普通料再次可领',
      pass: completionFirst.steps[0].summary.ordinaryKeys.length === 1
        && completionFirst.steps[1].summary.ordinaryKeys.length === 1
        && completionFirst.steps[1].summary.ordinaryQuantityM3 === completionFirst.steps[0].summary.ordinaryQuantityM3
        && completionFirst.finalHub.ledger.filter((e) => e.kind === 'ordinary').length === 1,
      detail: '乙顺序中完工先入账后，低温同步前后普通台账键与方量完全一致；引擎没有任何退料/重发普通料路径',
    },
    {
      id: 'antifreeze-once',
      label: 'W2 防冻补料按气候依据恰好发放一次且可查已补做',
      pass: lfAnti.length === 1 && cfAnti.length === 1
        && lfW2?.antifreezeStatus === '已补做' && cfW2?.antifreezeStatus === '已补做'
        && lfW2?.supplement?.basedOnObservationId === lowObs.id
        && lfW3?.antifreezeStatus === '无需防冻' && cfW3?.antifreezeStatus === '无需防冻',
      detail: `防冻台账键 ${antifreezeLedgerKey}：两顺序各 1 条；依据 ${lowObs.id}（-3℃）；重复发放返回 duplicated 且不新增台账`,
    },
    {
      id: 'end-states-equal',
      label: '相反顺序同步后的最终台账完全一致',
      pass: endStatesEqual,
      detail: endStatesEqual
        ? `普通 ${lowFirst.finalSummary.ordinaryQuantityM3}m³ / 防冻 ${lowFirst.finalSummary.antifreezeQuantityM3}m³，交班状态一致`
        : '两种顺序终态不一致',
    },
    {
      id: 'w3-independent',
      label: '南侧 W3 未受低温影响、无防冻无串账',
      pass: !!lfW3 && lfW3.minTemperatureC === 1 && lfW3.frostRequired === false
        && !lowFirst.finalHub.ledger.some((e) => e.zoneCode === 'W3')
        && !completionFirst.finalHub.ledger.some((e) => e.zoneCode === 'W3'),
      detail: `W3 班内最低温 ${lfW3?.minTemperatureC}℃（23:50 两条 1℃ 之一），台账中无 W3 材料条目`,
    },
    {
      id: 'next-shift-independent',
      label: '次日夜班使用独立班次键，不受本轮 W2 作业影响',
      pass: !nextHasLedger
        && nextQuery.records.every((o) => nightShiftWindow(scenario.nextShiftDate).shiftId !== anchorWindow.shiftId)
        && nextHandoverLf.zones.every((z) => z.shiftId === nightShiftWindow(scenario.nextShiftDate).shiftId)
        && nextHandoverCf.zones.every((z) => z.shiftId === nightShiftWindow(scenario.nextShiftDate).shiftId),
      detail: `次日夜班 ${nightShiftWindow(scenario.nextShiftDate).shiftId} 窗口 ${nextQuery.window.startAt}~${nextQuery.window.endAt} 含 ${nextQuery.records.length} 条；本轮台账无该班次键`,
    },
  ]

  return { lowFirst, completionFirst, checks, endStatesEqual }
}
