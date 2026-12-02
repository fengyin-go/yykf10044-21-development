import {
  createHub,
  issueAntifreezeSupplement,
  makePhone,
  saveToPhone,
  syncPhoneToHub,
  type ClimateObservation,
  type ComparisonReport,
  type HubState,
  type IssueAntifreezeOutcome,
  type MulchCompletion,
  type NightShiftScenario,
  type PhoneState,
  type PhoneSyncReport,
  type SavedBasisSnapshot,
  type ShiftHandover,
  deriveShiftHandover,
  compareSyncOrders,
} from '@/domain/night-shift'
import {
  createNightShiftScenario,
  PHONE_A_ID,
  PHONE_A_NAME,
  PHONE_A_ROLE,
  PHONE_B_ID,
  PHONE_B_NAME,
  PHONE_B_ROLE,
  SCENARIO_ANCHOR_DATE,
} from './night-shift-seed'

const STORAGE_KEY = 'nursery-marker:night-shift:v1'
const SESSION_VERSION = 1

export interface ShiftSession {
  version: number
  /** 当前在页面上查看的夜班起始日。 */
  activeShiftDate: string
  /** 用户在页面上补登记的离线观测（剧本自带记录之外的增量）。 */
  extraObservations: ClimateObservation[]
  phones: PhoneState[]
  hub: HubState
}

export interface ActionResult {
  ok: boolean
  message: string
  duplicated?: boolean
}

export function nightShiftStorageKey(): string {
  return STORAGE_KEY
}

export function getScenario(): NightShiftScenario {
  return createNightShiftScenario()
}

export function nowLocal(): string {
  const d = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/** 首次打开 / 重置后的剧本会话：中心已有 23:50 两条 1℃ 等基线；两台离线手机按剧本留存现场材料。 */
export function createInitialSession(): ShiftSession {
  const scenario = createNightShiftScenario()
  const baseline = scenario.observations.filter((o) => scenario.baselineObservationIds.includes(o.id))
  const hub = createHub({ observations: baseline, basisSnapshots: scenario.basisSnapshots })

  // 手机A（工长/观测机）：23:50 工长保存的 W2 普通覆根依据 + 23:55 观测员离线登记的 -3℃ 低温。
  const phoneA = makePhone(PHONE_A_ID, PHONE_A_NAME, PHONE_A_ROLE)
  for (const basis of scenario.basisSnapshots) {
    saveToPhone(phoneA, 'basis', basis, basis.savedAt)
  }
  const lowObservation = scenario.observations.find((o) => o.id === scenario.lowObservationId)
  if (lowObservation) {
    saveToPhone(phoneA, 'climate', lowObservation, lowObservation.registeredAt ?? lowObservation.observedAt)
  }

  // 手机B（现场完工机）：W2 普通覆根完工单已在本机留存，尚未补传。
  const phoneB = makePhone(PHONE_B_ID, PHONE_B_NAME, PHONE_B_ROLE)
  const completion = scenario.completions.find((c) => c.id === scenario.completionId)
  if (completion) {
    saveToPhone(phoneB, 'completion', completion, completion.laidAt)
  }

  return {
    version: SESSION_VERSION,
    activeShiftDate: SCENARIO_ANCHOR_DATE,
    extraObservations: [],
    phones: [phoneA, phoneB],
    hub,
  }
}

function hasLocalStorage(): boolean {
  return typeof window !== 'undefined' && !!window.localStorage
}

export function loadShiftSession(): ShiftSession {
  if (!hasLocalStorage()) return createInitialSession()
  const raw = window.localStorage.getItem(STORAGE_KEY)
  if (!raw) {
    const session = createInitialSession()
    persistShiftSession(session)
    return session
  }
  try {
    const parsed = JSON.parse(raw) as ShiftSession
    if (parsed.version !== SESSION_VERSION || !Array.isArray(parsed.phones) || !parsed.hub) {
      const fresh = createInitialSession()
      persistShiftSession(fresh)
      return fresh
    }
    return parsed
  } catch {
    const fresh = createInitialSession()
    persistShiftSession(fresh)
    return fresh
  }
}

export function persistShiftSession(session: ShiftSession): void {
  if (!hasLocalStorage()) return
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(session))
}

export function resetShiftSession(): ShiftSession {
  const fresh = createInitialSession()
  persistShiftSession(fresh)
  return fresh
}

export function setActiveShiftDate(session: ShiftSession, shiftDate: string): void {
  session.activeShiftDate = shiftDate
  persistShiftSession(session)
}

export function phoneById(session: ShiftSession, phoneId: string): PhoneState {
  const phone = session.phones.find((p) => p.phoneId === phoneId)
  if (!phone) throw new Error(`没有找到手机 ${phoneId}`)
  return phone
}

/** 页面查询用的完整观测池：剧本记录 + 用户补登记；同步状态以中心台账覆盖。 */
export function allObservations(session: ShiftSession): ClimateObservation[] {
  const scenario = getScenario()
  const merged = new Map<string, ClimateObservation>()
  for (const obs of [...scenario.observations, ...session.extraObservations]) {
    merged.set(obs.id, obs)
  }
  for (const [id, synced] of Object.entries(session.hub.observations)) {
    const current = merged.get(id)
    merged.set(id, current ? { ...current, synced: true } : synced)
  }
  return [...merged.values()]
}

/** 从查询打开同班气候记录后，把低温记录本地保存到指定手机（幂等）。 */
export function saveObservationToPhone(
  session: ShiftSession,
  phoneId: string,
  observationId: string,
  savedAt: string = nowLocal(),
): ActionResult {
  const obs = allObservations(session).find((o) => o.id === observationId)
  if (!obs) return { ok: false, message: `没有找到气候记录 ${observationId}` }
  const phone = phoneById(session, phoneId)
  const result = saveToPhone(phone, 'climate', obs, savedAt)
  persistShiftSession(session)
  return result.duplicated
    ? { ok: true, duplicated: true, message: `「${obs.observedAt} ${obs.zoneCode} ${obs.temperatureC}℃」已在${phone.name}本地保存，无需重复` }
    : { ok: true, message: `已把 ${obs.zoneCode} ${obs.temperatureC}℃ 记录本地保存到${phone.name}` }
}

/** 把 W2 普通覆根完工单从同班记录打开后，本地保存到完工手机B（幂等）。 */
export function saveCompletionToPhone(
  session: ShiftSession,
  phoneId: string,
  completionId: string,
  savedAt: string = nowLocal(),
): ActionResult {
  const scenario = getScenario()
  const completion: MulchCompletion | undefined = scenario.completions.find((c) => c.id === completionId)
    ?? Object.values(session.hub.completions).find((c) => c.id === completionId)
  if (!completion) return { ok: false, message: `没有找到覆根完工单 ${completionId}` }
  const phone = phoneById(session, phoneId)
  const result = saveToPhone(phone, 'completion', completion, savedAt)
  persistShiftSession(session)
  return result.duplicated
    ? { ok: true, duplicated: true, message: `完工单 ${completion.id} 已在${phone.name}留存，等待补传` }
    : { ok: true, message: `已把 W2 普通覆根完工单（实铺 ${completion.thicknessCm}cm、采用 ${completion.adoptedTemperatureC}℃）保存到${phone.name}` }
}

/** 把工长保存的覆根依据快照归集到手机A（幂等）。 */
export function saveBasisToPhone(
  session: ShiftSession,
  phoneId: string,
  basisId: string,
  savedAt: string = nowLocal(),
): ActionResult {
  const scenario = getScenario()
  const basis: SavedBasisSnapshot | undefined = scenario.basisSnapshots.find((b) => b.id === basisId)
  if (!basis) return { ok: false, message: `没有找到覆根依据 ${basisId}` }
  const phone = phoneById(session, phoneId)
  const result = saveToPhone(phone, 'basis', basis, savedAt)
  persistShiftSession(session)
  return result.duplicated
    ? { ok: true, duplicated: true, message: `W2 普通覆根依据已在${phone.name}保存` }
    : { ok: true, message: `W2 普通覆根依据已保存到${phone.name}` }
}

/** 在页面上补登记一条离线观测（同时落到手机A 离线队列）。同一时间同一分区已存在则归集而非重复建档。 */
export function registerOfflineObservation(
  session: ShiftSession,
  input: { observedAt: string; zoneCode: string; temperatureC: number; source?: string },
): ActionResult & { observation?: ClimateObservation } {
  const observedAt = (input.observedAt ?? '').slice(0, 16)
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(observedAt) || !input.zoneCode || Number.isNaN(input.temperatureC)) {
    return { ok: false, message: '请完整填写观测时间（YYYY-MM-DD HH:mm）、分区与温度' }
  }
  const existing = allObservations(session).find(
    (obs) => obs.observedAt.slice(0, 16) === observedAt && obs.zoneCode === input.zoneCode,
  )
  if (existing) {
    const phoneA = phoneById(session, PHONE_A_ID)
    saveToPhone(phoneA, 'climate', existing, nowLocal())
    persistShiftSession(session)
    return {
      ok: true,
      duplicated: true,
      message: `${observedAt.replace('T', ' ')} ${input.zoneCode} 的记录已存在（${existing.id}），已归集到${PHONE_A_NAME}，不重复登记`,
      observation: existing,
    }
  }
  const compact = observedAt.replace(/\D/g, '').slice(0, 12)
  const obs: ClimateObservation = {
    id: `OBS-${compact}-${input.zoneCode}`,
    observedAt,
    zoneCode: input.zoneCode,
    temperatureC: input.temperatureC,
    source: input.source || '页面离线登记',
    offline: true,
    registeredAt: nowLocal(),
  }
  session.extraObservations.push(obs)
  const phoneA = phoneById(session, PHONE_A_ID)
  saveToPhone(phoneA, 'climate', obs, nowLocal())
  persistShiftSession(session)
  return { ok: true, message: `已离线登记 ${obs.observedAt.replace('T', ' ')} ${obs.zoneCode} ${obs.temperatureC}℃，并保存在${PHONE_A_NAME}待同步`, observation: obs }
}

/** 同步一部手机：把本地留存按序合并进中心台账。 */
export function syncPhone(session: ShiftSession, phoneId: string, at: string = nowLocal()): PhoneSyncReport {
  const phone = phoneById(session, phoneId)
  const report = syncPhoneToHub(session.hub, phone, at)
  persistShiftSession(session)
  return report
}

/** 覆根工作台按当前已同步气候依据发放防冻补料（幂等）。 */
export function issueAntifreeze(
  session: ShiftSession,
  shiftId: string,
  zoneCode: string,
  at: string = nowLocal(),
): IssueAntifreezeOutcome {
  const scenario = getScenario()
  const outcome = issueAntifreezeSupplement(session.hub, {
    shiftId,
    zoneCode,
    issuedAt: at,
    zones: scenario.zones,
  })
  persistShiftSession(session)
  return outcome
}

export function liveHandover(session: ShiftSession, shiftDate: string): ShiftHandover {
  return deriveShiftHandover(session.hub, shiftDate, getScenario().zones)
}

/** 两种同步顺序的独立对照实验（不改动当前页面会话）。 */
export function runOrderComparison(): ComparisonReport {
  return compareSyncOrders(createNightShiftScenario())
}
