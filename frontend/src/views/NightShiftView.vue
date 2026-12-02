<template>
  <section class="page night-page" data-testid="night-page">
    <header class="page-head">
      <div>
        <h2>跨日夜班气候查询</h2>
        <p class="page-desc">
          一个夜班从 23:00 到次日 02:00。按观测时间把跨两个日历日的同班气候记录一次查全，
          夜班人在手机上筛选同班观测即可取得覆根排班气候依据，不用翻两个日期猜哪条跟这一班有关；
          迟到低温按观测时间归班归分区，联动覆根工作台防冻补料与两台手机的同步对账。
        </p>
      </div>
      <div class="page-actions">
        <button class="btn primary" data-testid="night-flow-run" type="button" @click="runGuidedFlow">
          按标准剧本执行（低温先同步）
        </button>
        <button class="btn" data-testid="night-reset" type="button" @click="resetAll">重置演练数据</button>
      </div>
    </header>

    <div v-if="notice" class="night-notice" :class="notice.ok ? 'is-ok' : 'is-error'" data-testid="night-message" role="status">
      {{ notice.text }}
    </div>

    <!-- 班次选择与跨午夜窗口 -->
    <div class="night-panel" data-testid="night-shift-bar">
      <div class="night-shift-switch">
        <button
          v-for="date in shiftDates"
          :key="date"
          type="button"
          class="btn"
          :class="{ primary: session.activeShiftDate === date }"
          :data-testid="`night-shift-${windowOf(date).shiftId}`"
          @click="chooseShift(date)"
        >
          {{ shiftLabel(date) }}
        </button>
        <label class="night-date-field">
          <span>指定夜班起始日</span>
          <input
            type="date"
            :value="session.activeShiftDate"
            data-testid="night-shift-date"
            @change="onDateChange"
          />
        </label>
      </div>
      <div class="night-window" data-testid="night-window">
        本班跨日窗口：<strong>{{ query.window.startAt.replace('T', ' ') }}</strong>
        ～ <strong>{{ query.window.endAt.replace('T', ' ') }}</strong>
        ｜ 班次号 <code>{{ query.window.shiftId }}</code>
        ｜ 归班与分区一律按<strong>观测时间</strong>，不按登记/同步时间
      </div>
    </div>

    <!-- 标准流程清单 -->
    <ol class="night-flow" data-testid="night-flow-checklist">
      <li
        v-for="step in flowSteps"
        :key="step.id"
        class="flow-row"
        :data-testid="`flow-step-${step.id}`"
        :data-state="step.done ? 'done' : 'todo'"
      >
        <span class="flow-dot" :class="{ done: step.done }">{{ step.done ? '✓' : step.id }}</span>
        <div class="flow-body">
          <div class="flow-title">{{ step.title }}</div>
          <div class="flow-detail">{{ step.detail }}</div>
        </div>
        <button class="btn" type="button" :data-testid="`flow-action-${step.id}`" @click="step.action">
          {{ step.button }}
        </button>
      </li>
    </ol>

    <div class="stat-row">
      <article class="stat-card">
        <span class="stat-label">本班窗口内气候记录</span>
        <strong class="stat-value" data-testid="night-count-in">{{ query.records.length }}</strong>
      </article>
      <article class="stat-card">
        <span class="stat-label">窗口外读数（不计本轮）</span>
        <strong class="stat-value" data-testid="night-count-out">{{ query.outside.length }}</strong>
      </article>
      <article class="stat-card">
        <span class="stat-label">查询判定需防冻分区（含离线迟报）</span>
        <strong class="stat-value" data-testid="night-count-frost">{{ frostZones.length }}</strong>
      </article>
      <article class="stat-card">
        <span class="stat-label">当前查看班次已补做分区</span>
        <strong class="stat-value" data-testid="night-count-done">{{ supplementedCount }}</strong>
      </article>
    </div>

    <!-- 同班气候记录查询 -->
    <section class="night-panel" data-testid="night-records-panel">
      <div class="night-panel-head">
        <h3>同班气候记录（跨午夜一次查全）</h3>
        <button class="btn" type="button" data-testid="night-query" @click="refreshQuery">查询同班跨日记录</button>
      </div>
      <div class="table-scroll">
        <table class="data-table" data-testid="night-records">
          <thead>
            <tr>
              <th>观测时间</th>
              <th>实际分区</th>
              <th>温度</th>
              <th>来源 / 同步状态</th>
              <th>归属夜班</th>
              <th>窗口判定</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="obs in query.records"
              :key="obs.id"
              :data-testid="`night-record-${obs.id}`"
              :data-zone="obs.zoneCode"
              :data-temp="obs.temperatureC"
              data-in-shift="true"
            >
              <td class="mono">{{ obs.observedAt.replace('T', ' ') }}</td>
              <td>{{ zoneName(obs.zoneCode) }} <span class="zone-code">{{ obs.zoneCode }}</span></td>
              <td><strong :class="{ 'temp-cold': obs.temperatureC <= 0 }">{{ obs.temperatureC }}℃</strong></td>
              <td>
                <span v-if="obs.offline" class="badge badge-offline">离线登记</span>
                <span v-if="isSynced(obs.id)" class="badge badge-synced">已同步</span>
                <span v-else class="badge badge-pending">待同步</span>
                <div class="cell-note">{{ obs.source }}</div>
              </td>
              <td class="mono">{{ attrOf(obs).shiftId ?? '—' }}</td>
              <td><span class="badge badge-in">在本班窗口</span></td>
              <td class="row-actions">
                <button class="link" type="button" :data-testid="`night-open-${obs.id}`" @click="openRecord(obs)">
                  打开同班记录
                </button>
                <button class="link" type="button" :data-testid="`night-save-a-${obs.id}`" @click="saveObs(obs.id, PHONE_A_ID)">
                  保存到手机A
                </button>
              </td>
            </tr>
            <tr v-if="!query.records.length">
              <td colspan="7" class="empty-state">该夜班窗口内暂无气候记录</td>
            </tr>
          </tbody>
        </table>
      </div>

      <h4 class="night-subhead">窗口外读数（按 23:00–02:00 班界排除，不进本轮）</h4>
      <div class="table-scroll">
        <table class="data-table" data-testid="night-outside-records">
          <thead>
            <tr><th>观测时间</th><th>分区</th><th>温度</th><th>说明</th></tr>
          </thead>
          <tbody>
            <tr
              v-for="obs in query.outside"
              :key="obs.id"
              :data-testid="`night-outside-${obs.id}`"
              data-excluded="true"
            >
              <td class="mono">{{ obs.observedAt.replace('T', ' ') }}</td>
              <td>{{ zoneName(obs.zoneCode) }}（{{ obs.zoneCode }}）</td>
              <td>{{ obs.temperatureC }}℃</td>
              <td>{{ obs.note ?? '不在夜班窗口内' }}</td>
            </tr>
            <tr v-if="!query.outside.length">
              <td colspan="4" class="empty-state">没有窗口外读数</td>
            </tr>
          </tbody>
        </table>
      </div>

      <form class="night-register" data-testid="night-register-form" @submit.prevent="submitRegister">
        <h4>离线登记同班观测（登记后落到手机A 待同步）</h4>
        <label>
          <span>观测时间</span>
          <input v-model="regTime" type="datetime-local" data-testid="night-obs-time" required />
        </label>
        <label>
          <span>实际分区</span>
          <select v-model="regZone" data-testid="night-obs-zone">
            <option v-for="zone in scenario.zones" :key="zone.code" :value="zone.code">
              {{ zone.name }}（{{ zone.code }}）
            </option>
          </select>
        </label>
        <label>
          <span>温度（℃）</span>
          <input v-model="regTemp" type="number" step="0.1" data-testid="night-obs-temp" required />
        </label>
        <label class="register-source">
          <span>来源 / 备注</span>
          <input v-model="regSource" data-testid="night-obs-source" placeholder="如：北侧观测员离线登记" />
        </label>
        <button class="btn primary" type="submit" data-testid="night-register-submit">离线登记并保存到手机A</button>
      </form>
    </section>

    <!-- 分区依据 + 气候交班 -->
    <section class="night-grid-2">
      <div class="night-panel" data-testid="night-zone-basis">
        <div class="night-panel-head">
          <h3>分区气候依据与防冻判定</h3>
          <span class="night-hint">阈值：班内最低温 ≤ {{ frostThreshold }}℃ 需防冻</span>
        </div>
        <div class="zone-cards">
          <article
            v-for="card in basisCards"
            :key="card.zone.code"
            class="zone-card"
            :class="{ frost: card.view.frostRequired }"
            :data-testid="`night-zone-${card.zone.code}`"
            :data-frost="String(card.view.frostRequired)"
          >
            <header>
              <strong>{{ card.zone.name }}</strong>
              <span class="zone-code">{{ card.zone.code }}</span>
            </header>
            <p class="zone-temp">
              同班查询最低
              <b :class="{ 'temp-cold': card.view.minTemperatureC !== null && card.view.minTemperatureC <= 0 }">
                {{ card.view.minTemperatureC ?? '—' }}℃
              </b>
            </p>
            <p class="cell-note">
              最冷记录：{{ card.view.coldest?.id ?? '无' }}<template v-if="card.view.coldest">
                （{{ card.view.coldest.observedAt.replace('T', ' ') }}）
              </template>
            </p>
            <p class="cell-note">班内最早读数：{{ earliestTemp(card.zone.code) }}</p>
            <p class="zone-verdict">
              <span
                v-if="card.view.frostRequired"
                class="badge badge-frost"
                :data-testid="`night-frost-${card.zone.code}`"
              >查询气候依据：需要防冻补料</span>
              <span
                v-else
                class="badge badge-ok"
                :data-testid="`night-normal-${card.zone.code}`"
              >查询气候依据：普通覆根即可</span>
            </p>
            <p class="cell-note" :data-testid="`night-sync-basis-${card.zone.code}`">
              中心已同步依据最低 {{ card.handover?.minTemperatureC ?? '—' }}℃ ｜ 工作台状态：{{ card.handover?.antifreezeStatus ?? '—' }}
            </p>
            <p
              v-if="card.view.frostRequired && card.handover?.antifreezeStatus === '无需防冻'"
              class="cell-note warn-text"
            >
              迟到低温仍在离线手机：同步手机A 后，覆根工作台才会按 -3℃ 依据发放防冻补料
            </p>
          </article>
        </div>
      </div>

      <div class="night-panel" data-testid="night-handover">
        <div class="night-panel-head">
          <h3>气候交班核对</h3>
          <span class="night-hint">交班必须查到该处是否已补做</span>
        </div>
        <div class="table-scroll">
          <table class="data-table">
            <thead>
              <tr><th>分区 / 班次</th><th>普通覆根（实铺厚度 · 当时读数）</th><th>低温依据</th><th>防冻补料</th></tr>
            </thead>
            <tbody>
              <tr
                v-for="zone in handover.zones"
                :key="`${zone.shiftId}-${zone.zoneCode}`"
                :data-testid="`night-handover-${zone.shiftId}-${zone.zoneCode}`"
              >
                <td>
                  <strong>{{ zone.zoneName }}</strong>
                  <div class="cell-note mono">{{ zone.shiftId }}</div>
                </td>
                <td>
                  <template v-if="zone.ordinaryCompletion">
                    {{ zone.ordinaryCompletion.material }}<br />
                    实铺 <b>{{ zone.ordinaryCompletion.thicknessCm }}cm</b> / {{ zone.ordinaryCompletion.areaM2 }}㎡<br />
                    当时采用 <b>{{ zone.ordinaryCompletion.adoptedTemperatureC }}℃</b>（{{ zone.ordinaryCompletion.adoptedObservationId }}）
                  </template>
                  <span v-else class="cell-note">完工单尚未补传 / 无普通覆根记录</span>
                </td>
                <td>
                  <b :class="{ 'temp-cold': zone.minTemperatureC !== null && zone.minTemperatureC <= 0 }">{{ zone.minTemperatureC ?? '—' }}℃</b>
                  <div class="cell-note mono">{{ zone.coldestObservationId ?? '—' }}</div>
                </td>
                <td>
                  <span
                    v-if="zone.antifreezeStatus === '已补做'"
                    class="badge badge-done"
                    :data-testid="`night-supplement-${zone.shiftId}-${zone.zoneCode}`"
                  >已补做</span>
                  <span
                    v-else-if="zone.antifreezeStatus === '待补料'"
                    class="badge badge-frost"
                    :data-testid="`night-pending-${zone.shiftId}-${zone.zoneCode}`"
                  >防冻待补</span>
                  <span v-else class="badge badge-ok">无需防冻</span>
                  <div v-if="zone.supplement" class="cell-note">
                    {{ zone.supplement.material }} {{ zone.supplement.quantityM3 }}m³
                  </div>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </section>

    <!-- 两台手机 -->
    <section class="night-panel" data-testid="night-phones-panel">
      <div class="night-panel-head">
        <h3>两台离线手机 · 本地保存与同步</h3>
        <span class="night-hint">「保存」只写本机；同步顺序决定工作台何时看到低温与完工</span>
      </div>
      <div class="phone-grid">
        <article
          v-for="phone in session.phones"
          :key="phone.phoneId"
          class="phone-card"
          :data-testid="`night-phone-${phone.phoneId.toLowerCase()}`"
        >
          <header class="phone-head">
            <div>
              <strong>{{ phone.name }}</strong>
              <p class="cell-note">{{ phone.role }}</p>
            </div>
            <button
              class="btn primary"
              type="button"
              :data-testid="`night-sync-${phone.phoneId.toLowerCase()}`"
              @click="syncPhoneById(phone.phoneId)"
            >
              同步{{ phone.phoneId === PHONE_A_ID ? '手机A（低温/依据先到）' : '手机B（普通完工补传）' }}
            </button>
          </header>
          <ul class="phone-items">
            <li
              v-for="item in phone.items"
              :key="item.uid"
              :data-testid="`night-phone-item-${item.payload.id}`"
              :data-synced="String(item.synced)"
            >
              <span class="badge" :class="item.synced ? 'badge-synced' : 'badge-pending'">
                {{ item.synced ? '已同步' : '本地待同步' }}
              </span>
              <span class="phone-item-main">{{ describeItem(item) }}</span>
              <span class="mono cell-note">{{ item.savedAt.replace('T', ' ') }}</span>
            </li>
            <li v-if="!phone.items.length" class="empty-state">本机还没有从同班记录保存的内容，请先在上方记录里「保存到手机」</li>
          </ul>
        </article>
      </div>
    </section>

    <!-- 完工单与覆根工作台台账 -->
    <section class="night-grid-2">
      <div class="night-panel" data-testid="night-completion-panel">
        <div class="night-panel-head">
          <h3>W2 普通覆根完工单（班组已现场实铺）</h3>
        </div>
        <article
          v-for="completion in scenario.completions"
          :key="completion.id"
          class="completion-card"
          :data-testid="`night-completion-${completion.id}`"
        >
          <dl class="night-dl">
            <dt>完工单号</dt>
            <dd>{{ completion.ticketNo }}（{{ completion.id }}）</dd>
            <dt>夜班 / 分区</dt>
            <dd>{{ completion.shiftId }} / {{ zoneName(completion.zoneCode) }}（{{ completion.zoneCode }}）</dd>
            <dt>覆盖材料</dt>
            <dd>{{ completion.material }}</dd>
            <dt>实铺厚度（保留）</dt>
            <dd><b data-testid="night-completion-thickness">{{ completion.thicknessCm }} cm</b></dd>
            <dt>实铺面积</dt>
            <dd>{{ completion.areaM2 }} ㎡</dd>
            <dt>铺设时间</dt>
            <dd class="mono">{{ completion.laidAt.replace('T', ' ') }}</dd>
            <dt>当时采用读数（保留）</dt>
            <dd>
              <b data-testid="night-completion-reading">{{ completion.adoptedTemperatureC }}℃</b>
              （{{ completion.adoptedObservationId }}；迟到低温不改写该读数）
            </dd>
          </dl>
          <div class="page-actions">
            <button
              class="btn"
              type="button"
              :data-testid="`night-save-completion-b-${completion.id}`"
              @click="saveCompletion(completion.id, PHONE_B_ID)"
            >
              从同班记录打开并保存到手机B
            </button>
            <button
              class="btn ghost"
              type="button"
              :data-testid="`night-sync-completion-b-${completion.id}`"
              @click="syncPhoneById(PHONE_B_ID)"
            >
              补传普通完工
            </button>
          </div>
          <p class="cell-note">{{ completion.note }}</p>
        </article>
      </div>

      <div class="night-panel" data-testid="night-workbench">
        <div class="night-panel-head">
          <h3>覆根工作台 · 材料台账</h3>
          <span class="night-hint">按该夜班气候依据实际发防冻补料</span>
        </div>
        <div class="workbench-actions">
          <button
            v-for="zone in anchorHandover.zones.filter((z) => z.frostRequired)"
            :key="zone.zoneCode"
            class="btn primary"
            type="button"
            :data-testid="`night-issue-antifreeze-${anchorWindow.shiftId}-${zone.zoneCode}`"
            @click="issueSupplement(zone.zoneCode)"
          >
            下个班组领取：发放 {{ zone.zoneName }} 防冻补料
          </button>
          <p v-if="!anchorHandover.zones.some((z) => z.frostRequired)" class="cell-note" data-testid="night-issue-none">
            当前中心已同步气候依据下没有待防冻分区——请先同步手机A 的 23:55 低温。
          </p>
        </div>
        <div class="table-scroll">
          <table class="data-table" data-testid="night-ledger">
            <thead>
              <tr><th>台账号</th><th>夜班/分区</th><th>材料</th><th>类别</th><th>厚度/面积</th><th>数量</th><th>依据读数</th><th>入账时间</th></tr>
            </thead>
            <tbody>
              <tr
                v-for="entry in session.hub.ledger"
                :key="entry.id"
                :data-testid="`night-ledger-${entry.id}`"
                :data-kind="entry.kind"
              >
                <td class="mono">{{ entry.id }}</td>
                <td>{{ entry.shiftId }}<br /><span class="zone-code">{{ entry.zoneCode }}</span></td>
                <td>{{ entry.material }}</td>
                <td>
                  <span class="badge" :class="entry.kind === 'ordinary' ? 'badge-ordinary' : 'badge-frost'">
                    {{ entry.kind === 'ordinary' ? '普通原材料已用' : '防冻补料' }}
                  </span>
                </td>
                <td>{{ entry.thicknessCm ?? '—' }}cm / {{ entry.areaM2 ?? '—' }}㎡</td>
                <td><b>{{ entry.quantity }}</b> {{ entry.unit }}</td>
                <td>{{ entry.adoptedTemperatureC ?? entry.basedOnTemperatureC ?? '—' }}℃</td>
                <td class="mono">{{ entry.createdAt.replace('T', ' ') }}</td>
              </tr>
              <tr v-if="!session.hub.ledger.length">
                <td colspan="8" class="empty-state">台账暂无出入记录（补传完工或发放防冻补料后出现）</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p class="cell-note" data-testid="night-ledger-rule">
          规则：普通材料按完工单实铺厚度与当时读数一次性入账；迟报低温不会回退已用材料，也不会让普通材料再次可领。
          防冻补料按「夜班 + 分区」幂等发放，重复领取只返回原补做单。
        </p>
      </div>
    </section>

    <!-- 相反顺序对照 -->
    <section class="night-panel" data-testid="night-compare-panel">
      <div class="night-panel-head">
        <h3>同一笔工作 · 相反同步顺序对照</h3>
        <button class="btn primary" type="button" data-testid="night-run-compare" @click="runComparison">
          运行相反顺序对照
        </button>
      </div>
      <div v-if="report" class="compare-wrap">
        <div class="compare-cols">
          <article class="compare-col" data-testid="night-order-low-first">
            <h4>顺序甲：低温先同步 → 领取 W2 防冻 → 普通完工稍后补传</h4>
            <ol class="step-list">
              <li
                v-for="step in report.lowFirst.steps"
                :key="`lf-${step.index}`"
                :data-testid="`compare-lf-step-${step.index}`"
              >
                <b>{{ step.title }}</b>
                <p>{{ step.detail }}</p>
                <div class="step-summary">
                  普通已用 {{ step.summary.ordinaryQuantityM3 }}m³（{{ step.summary.ordinaryKeys.length }} 笔）
                  ｜防冻 {{ step.summary.antifreezeQuantityM3 }}m³（{{ step.summary.antifreezeKeys.length }} 笔）
                  ｜防冻待补 {{ step.summary.pendingFrost.length }} 处
                </div>
              </li>
            </ol>
          </article>
          <article class="compare-col" data-testid="night-order-completion-first">
            <h4>顺序乙：普通完工先补传 → 迟到低温后同步 → 发放防冻</h4>
            <ol class="step-list">
              <li
                v-for="step in report.completionFirst.steps"
                :key="`cf-${step.index}`"
                :data-testid="`compare-cf-step-${step.index}`"
              >
                <b>{{ step.title }}</b>
                <p>{{ step.detail }}</p>
                <div class="step-summary">
                  普通已用 {{ step.summary.ordinaryQuantityM3 }}m³（{{ step.summary.ordinaryKeys.length }} 笔）
                  ｜防冻 {{ step.summary.antifreezeQuantityM3 }}m³（{{ step.summary.antifreezeKeys.length }} 笔）
                  ｜防冻待补 {{ step.summary.pendingFrost.length }} 处
                </div>
              </li>
            </ol>
          </article>
        </div>
        <h4 class="night-subhead">对照结论：哪部分原材料已用、哪些防冻仍要做/已补做，W3 与次日夜班各自独立</h4>
        <ul class="check-list" data-testid="night-compare-checks">
          <li
            v-for="(check, index) in report.checks"
            :key="check.id"
            :data-testid="`night-compare-check-${index}`"
            :data-pass="String(check.pass)"
          >
            <span class="check-icon" :class="check.pass ? 'pass' : 'fail'">{{ check.pass ? '✓' : '✗' }}</span>
            <div>
              <b>{{ check.label }}</b>
              <p>{{ check.detail }}</p>
            </div>
          </li>
        </ul>
        <p class="compare-final" :data-pass="String(report.endStatesEqual)" data-testid="night-compare-final">
          两种顺序终态{{ report.endStatesEqual ? '完全一致' : '不一致' }}：普通原材料已用
          {{ report.lowFirst.finalSummary.ordinaryQuantityM3 }}m³（W2 实铺 5cm/120㎡，采用 1℃）；
          W2 防冻补料 {{ report.lowFirst.finalSummary.antifreezeQuantityM3 }}m³ 已补做（依据 23:55 -3℃）；
          W3 无防冻无串账，次日夜班 {{ nextShiftId }} 独立。
        </p>
      </div>
      <p v-else class="cell-note">
        点击「运行相反顺序对照」，引擎会用两份全新台账分别执行两种顺序，并逐项核对原材料与防冻状态。
      </p>
    </section>

    <!-- 记录详情弹窗：从查询打开同班记录 -->
    <div v-if="detailObs" class="modal-backdrop" data-testid="night-record-modal" @click.self="closeRecord">
      <form class="modal night-modal" @submit.prevent="closeRecord">
        <h3>打开同班记录</h3>
        <dl class="night-dl">
          <dt>记录编号</dt>
          <dd class="mono">{{ detailObs.id }}</dd>
          <dt>观测时间</dt>
          <dd class="mono">{{ detailObs.observedAt.replace('T', ' ') }}（按观测时间归班）</dd>
          <dt>实际分区</dt>
          <dd>{{ zoneName(detailObs.zoneCode) }}（{{ detailObs.zoneCode }}）</dd>
          <dt>温度</dt>
          <dd><b :class="{ 'temp-cold': detailObs.temperatureC <= 0 }">{{ detailObs.temperatureC }}℃</b></dd>
          <dt>来源</dt>
          <dd>{{ detailObs.source ?? '—' }}</dd>
          <dt>备注</dt>
          <dd>{{ detailObs.note ?? '—' }}</dd>
          <dt>归班结果</dt>
          <dd>{{ attrOf(detailObs).shiftId ?? '不属于 23:00–02:00 夜班窗口（不进本轮）' }}</dd>
        </dl>
        <div class="page-actions">
          <button type="button" class="btn" data-testid="night-modal-save-a" @click="saveObs(detailObs.id, PHONE_A_ID)">
            本地保存到手机A
          </button>
          <button type="submit" class="btn primary" data-testid="night-modal-close">关闭</button>
        </div>
      </form>
    </div>

    <footer class="page-foot">
      <span>跨日夜班查询、两台手机留存与同步对账保存在本机浏览器（{{ storageKey }}）；点「重置演练数据」可回到 W2/W3 剧本</span>
    </footer>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'

import {
  attributeObservation,
  buildZoneView,
  nightShiftWindow,
  queryNightShift,
  DEFAULT_FROST_THRESHOLD_C,
  type ClimateObservation,
  type ComparisonReport,
  type MulchCompletion,
  type PhoneLocalItem,
  type SavedBasisSnapshot,
  type ZoneShiftView,
  type ZoneHandover,
  type ZoneInfo,
} from '@/domain/night-shift'
import {
  allObservations,
  loadShiftSession,
  liveHandover,
  nightShiftStorageKey,
  registerOfflineObservation,
  resetShiftSession,
  runOrderComparison,
  saveCompletionToPhone,
  saveObservationToPhone,
  setActiveShiftDate,
  syncPhone,
  issueAntifreeze,
  getScenario,
  type ShiftSession,
} from '@/data/shift-store'
import { PHONE_A_ID, PHONE_B_ID } from '@/data/night-shift-seed'

const scenario = getScenario()
const storageKey = nightShiftStorageKey()
const frostThreshold = DEFAULT_FROST_THRESHOLD_C
const shiftDates = [scenario.anchorShiftDate, scenario.nextShiftDate]
const nextShiftId = nightShiftWindow(scenario.nextShiftDate).shiftId
const lowObservationId = scenario.lowObservationId
const completionId = scenario.completionId

const session = ref<ShiftSession>(loadShiftSession())
const report = ref<ComparisonReport | null>(null)
const notice = ref<{ ok: boolean; text: string } | null>(null)
const detailObs = ref<ClimateObservation | null>(null)

const regTime = ref('')
const regZone = ref('W2')
const regTemp = ref('')
const regSource = ref('')

let noticeTimer: number | undefined

function flash(ok: boolean, text: string): void {
  notice.value = { ok, text }
  if (noticeTimer) window.clearTimeout(noticeTimer)
  noticeTimer = window.setTimeout(() => {
    notice.value = null
  }, 9000)
}

function windowOf(date: string) {
  return nightShiftWindow(date)
}

function shiftLabel(date: string): string {
  const window = nightShiftWindow(date)
  const kind = date === scenario.anchorShiftDate ? '本轮夜班' : '次日夜班'
  return `${kind} ${window.shiftId}（${window.startAt.slice(11)}–次日${window.endAt.slice(11)}）`
}

function chooseShift(date: string): void {
  if (!date) return
  setActiveShiftDate(session.value, date)
}

function onDateChange(event: Event): void {
  const value = (event.target as HTMLInputElement).value
  chooseShift(value)
}

function zoneName(code: string): string {
  return scenario.zones.find((zone) => zone.code === code)?.name ?? code
}

function attrOf(obs: ClimateObservation) {
  return attributeObservation(obs)
}

function isSynced(id: string): boolean {
  return Boolean(session.value.hub.observations[id]?.synced)
}

const allObs = computed<ClimateObservation[]>(() => allObservations(session.value))

const query = computed(() =>
  queryNightShift(allObs.value, session.value.activeShiftDate, scenario.zones, frostThreshold),
)

const handover = computed(() => liveHandover(session.value, session.value.activeShiftDate))

const anchorWindow = computed(() => nightShiftWindow(scenario.anchorShiftDate))

const anchorHandover = computed(() => liveHandover(session.value, scenario.anchorShiftDate))

interface BasisCard {
  zone: ZoneInfo
  view: ZoneShiftView
  handover: ZoneHandover | null
}

const basisCards = computed<BasisCard[]>(() =>
  scenario.zones.map((zone) => {
    const view: ZoneShiftView = query.value.byZone[zone.code]
      ?? buildZoneView(zone.code, [], frostThreshold)
    const zoneHandover = handover.value.zones.find((item) => item.zoneCode === zone.code) ?? null
    return { zone, view, handover: zoneHandover }
  }),
)

const frostZones = computed(() => basisCards.value.filter((card) => card.view.frostRequired))

const supplementedCount = computed(
  () => handover.value.zones.filter((zone) => zone.antifreezeStatus === '已补做').length,
)

function earliestTemp(zoneCode: string): string {
  const earliest = query.value.byZone[zoneCode]?.earliest
  return earliest ? `${earliest.temperatureC}℃（${earliest.id}）` : '—'
}

function describeItem(item: PhoneLocalItem): string {
  if (item.kind === 'climate') {
    const obs = item.payload as ClimateObservation
    return `气候观测 ${obs.observedAt.replace('T', ' ')} ｜ ${zoneName(obs.zoneCode)} ${obs.temperatureC}℃${obs.offline ? '（离线登记）' : ''}`
  }
  if (item.kind === 'basis') {
    const basis = item.payload as SavedBasisSnapshot
    return `普通覆根依据快照 ｜ ${zoneName(basis.zoneCode)} ${basis.temperatureC}℃ ｜ ${basis.material} ${basis.thicknessCm}cm`
  }
  const completion = item.payload as MulchCompletion
  return `W2 普通覆根完工单 ${completion.id} ｜ ${completion.material} 实铺 ${completion.thicknessCm}cm ｜ 当时采用 ${completion.adoptedTemperatureC}℃`
}

function refreshQuery(): void {
  flash(true, `已按 ${nightShiftWindow(session.value.activeShiftDate).shiftId} 的 23:00–次日02:00 窗口重新查询同班跨日记录`)
}

function resetAll(): void {
  session.value = resetShiftSession()
  report.value = runOrderComparison()
  flash(true, '演练数据已重置：回到 2026-12-01 夜班 W2/W3 剧本初始状态（两台手机的离线留存按剧本就位，中心台账清空）')
}

function openRecord(obs: ClimateObservation): void {
  detailObs.value = obs
}

function closeRecord(): void {
  detailObs.value = null
}

function saveObs(id: string, phoneId: string): void {
  const result = saveObservationToPhone(session.value, phoneId, id)
  flash(result.ok, result.message)
  if (result.ok && detailObs.value?.id === id) {
    // 弹窗内保存后保留弹窗，状态徽标随响应式更新
  }
}

function saveCompletion(id: string, phoneId: string): void {
  const result = saveCompletionToPhone(session.value, phoneId, id)
  flash(result.ok, result.message)
}

function syncPhoneById(phoneId: string): void {
  const syncReport = syncPhone(session.value, phoneId)
  const failed = syncReport.results.filter((item) => !item.ok)
  flash(
    failed.length === 0,
    `同步${phoneId}完成：本次应用 ${syncReport.appliedCount} 条本地留存，共 ${syncReport.results.length} 条队列记录${failed.length ? `，${failed.length} 条失败` : ''}`,
  )
}

function issueSupplement(zoneCode: string): void {
  const outcome = issueAntifreeze(session.value, anchorWindow.value.shiftId, zoneCode)
  flash(outcome.ok, outcome.message)
}

function runComparison(): void {
  report.value = runOrderComparison()
  const failed = report.value.checks.filter((check) => !check.pass)
  flash(
    failed.length === 0,
    failed.length === 0
      ? '相反顺序对照全部通过：普通材料只入账一次、W2 防冻恰好补做一次、终态一致、W3 与次日夜班独立'
      : `对照有 ${failed.length} 项未通过：${failed.map((c) => c.label).join('；')}`,
  )
}

function submitRegister(): void {
  const temperature = Number(regTemp.value)
  const result = registerOfflineObservation(session.value, {
    observedAt: regTime.value,
    zoneCode: regZone.value,
    temperatureC: temperature,
    source: regSource.value || '页面离线登记',
  })
  flash(result.ok, result.message)
  if (result.ok) {
    regTime.value = ''
    regTemp.value = ''
    regSource.value = ''
  }
}

interface FlowStep {
  id: number
  title: string
  detail: string
  button: string
  done: boolean
  action: () => void
}

function phonePayloadExists(phoneId: string, kind: PhoneLocalItem['kind'], payloadId: string): boolean {
  const phone = session.value.phones.find((item) => item.phoneId === phoneId)
  return Boolean(phone?.items.some((item) => item.kind === kind && item.payload.id === payloadId))
}

const flowSteps = computed<FlowStep[]>(() => [
  {
    id: 1,
    title: '从查询打开同班记录，把 23:55 低温本地保存到手机A',
    detail: '迟到 -3℃ 按观测时间归入 NS-20261201 与实际分区 W2',
    button: '保存低温到手机A',
    done: phonePayloadExists(PHONE_A_ID, 'climate', lowObservationId),
    action: () => saveObs(lowObservationId, PHONE_A_ID),
  },
  {
    id: 2,
    title: '把 W2 普通完工单本地保存到手机B',
    detail: '保留现场实铺厚度 5cm 与当时采用的 1℃ 读数',
    button: '保存完工到手机B',
    done: phonePayloadExists(PHONE_B_ID, 'completion', completionId),
    action: () => saveCompletion(completionId, PHONE_B_ID),
  },
  {
    id: 3,
    title: '手机A 先同步：低温先到中心',
    detail: '下个班组从覆根依据看到 W2 最低 -3℃，W3 仍是 1℃',
    button: '同步手机A',
    done: Boolean(session.value.hub.observations[lowObservationId]),
    action: () => syncPhoneById(PHONE_A_ID),
  },
  {
    id: 4,
    title: '覆根工作台按夜班气候依据发放 W2 防冻补料',
    detail: '下个班组领取防冻材料；同一班次分区幂等，气候交班显示已补做',
    button: '发放 W2 防冻补料',
    done: Boolean(session.value.hub.supplements[`${anchorWindow.value.shiftId}::W2`]),
    action: () => issueSupplement('W2'),
  },
  {
    id: 5,
    title: '手机B 稍后补传 W2 普通完工',
    detail: '普通原材料按实铺厚度与当时读数一次性入账；迟报不能让已用材料再次可领',
    button: '同步手机B（普通完工补传）',
    done: Boolean(session.value.hub.completions[completionId]),
    action: () => syncPhoneById(PHONE_B_ID),
  },
])

function runGuidedFlow(): void {
  saveObservationToPhone(session.value, PHONE_A_ID, lowObservationId)
  saveCompletionToPhone(session.value, PHONE_B_ID, completionId)
  const phoneAReport = syncPhone(session.value, PHONE_A_ID)
  const issue = issueAntifreeze(session.value, anchorWindow.value.shiftId, 'W2')
  const phoneBReport = syncPhone(session.value, PHONE_B_ID)
  report.value = runOrderComparison()
  flash(
    issue.ok,
    `标准剧本执行完成：手机A 应用 ${phoneAReport.appliedCount} 条（低温先同步）→ ${issue.message} → 手机B 应用 ${phoneBReport.appliedCount} 条（普通完工稍后补传）`,
  )
}

onMounted(() => {
  report.value = runOrderComparison()
})
</script>

<style scoped>
.night-page {
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.night-notice {
  border-radius: 8px;
  padding: 10px 14px;
  font-size: 13px;
  border: 1px solid var(--border);
  background: #fff;
}
.night-notice.is-ok {
  border-color: #9cc7a8;
  background: #eef8f0;
  color: #1d5c34;
}
.night-notice.is-error {
  border-color: #e3a7a0;
  background: #fdf1f0;
  color: #b42318;
}
.night-panel {
  background: #fff;
  border: 1px solid var(--border);
  border-radius: 12px;
  padding: 16px;
}
.night-panel-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  margin-bottom: 12px;
}
.night-panel-head h3 {
  margin: 0;
  font-size: 17px;
}
.night-hint {
  font-size: 12px;
  color: var(--muted);
}
.night-shift-switch {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  align-items: flex-end;
}
.night-date-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 12px;
  color: var(--muted);
}
.night-date-field input {
  font: inherit;
  padding: 8px;
  border: 1px solid #9eafa4;
  border-radius: 6px;
}
.night-window {
  margin-top: 12px;
  font-size: 13px;
  color: #344e40;
  background: #eef3ee;
  border-radius: 8px;
  padding: 10px 12px;
}
.night-window code {
  background: #dce9cc;
  border-radius: 4px;
  padding: 1px 6px;
}
.night-flow {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.flow-row {
  display: flex;
  align-items: center;
  gap: 12px;
  background: #fff;
  border: 1px solid var(--border);
  border-radius: 10px;
  padding: 10px 14px;
}
.flow-row[data-state='done'] {
  border-color: #9cc7a8;
  background: #f4faf5;
}
.flow-dot {
  flex: 0 0 28px;
  width: 28px;
  height: 28px;
  border-radius: 50%;
  display: grid;
  place-items: center;
  background: #e6ede7;
  color: #344e40;
  font-weight: 700;
  font-size: 13px;
}
.flow-dot.done {
  background: #2f7d4f;
  color: #fff;
}
.flow-body {
  flex: 1;
  min-width: 0;
}
.flow-title {
  font-size: 14px;
  font-weight: 700;
}
.flow-detail {
  font-size: 12px;
  color: var(--muted);
  margin-top: 2px;
}
.night-subhead {
  margin: 16px 0 8px;
  font-size: 14px;
}
.mono {
  font-family: 'IBM Plex Mono', ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 12.5px;
  white-space: nowrap;
}
.cell-note {
  font-size: 12px;
  color: var(--muted);
  margin: 2px 0 0;
}
.warn-text {
  color: #9a5b06;
  font-weight: 600;
}
.zone-code {
  font-family: 'IBM Plex Mono', ui-monospace, monospace;
  font-size: 12px;
  background: #e6ede7;
  border-radius: 4px;
  padding: 1px 6px;
  color: #344e40;
}
.temp-cold {
  color: #1d4ed8;
}
.badge {
  display: inline-block;
  border-radius: 999px;
  padding: 2px 10px;
  font-size: 12px;
  white-space: nowrap;
  border: 1px solid transparent;
}
.badge-offline {
  background: #fff4e5;
  color: #9a5b06;
  border-color: #f0d2a3;
}
.badge-synced {
  background: #e7f4ec;
  color: #1d5c34;
  border-color: #b7dcc4;
}
.badge-pending {
  background: #eef2f7;
  color: #475569;
  border-color: #d3dce8;
}
.badge-in {
  background: #e8f0fe;
  color: #1f4fb0;
  border-color: #c3d6f7;
}
.badge-frost {
  background: #e8efff;
  color: #1d4ed8;
  border-color: #b9cdfb;
  font-weight: 700;
}
.badge-ok {
  background: #e7f4ec;
  color: #1d5c34;
  border-color: #b7dcc4;
}
.badge-done {
  background: #dcfce7;
  color: #166534;
  border-color: #86efac;
  font-weight: 700;
}
.badge-ordinary {
  background: #f3ede2;
  color: #6b4f1d;
  border-color: #e0d2b4;
}
.night-register {
  margin-top: 16px;
  border-top: 1px dashed var(--border);
  padding-top: 14px;
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(170px, 1fr));
  gap: 10px;
  align-items: end;
}
.night-register h4 {
  grid-column: 1 / -1;
  margin: 0;
  font-size: 14px;
}
.night-register label {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 12px;
  color: var(--muted);
}
.night-register input,
.night-register select {
  font: inherit;
  padding: 8px;
  border: 1px solid #9eafa4;
  border-radius: 6px;
  background: #fff;
}
.night-register .btn {
  align-self: end;
}
.night-grid-2 {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: 14px;
}
.zone-cards {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
  gap: 12px;
}
.zone-card {
  border: 1px solid var(--border);
  border-radius: 10px;
  padding: 12px 14px;
  background: #fbfdfb;
}
.zone-card.frost {
  border-color: #93b4f5;
  background: #f4f7ff;
  box-shadow: inset 0 3px 0 #1d4ed8;
}
.zone-card header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 6px;
}
.zone-temp {
  font-size: 15px;
  margin: 4px 0;
}
.zone-verdict {
  margin: 8px 0 4px;
}
.phone-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(320px, 1fr));
  gap: 14px;
}
.phone-card {
  border: 1px solid var(--border);
  border-radius: 12px;
  padding: 14px;
  background: linear-gradient(180deg, #f8faf8, #fff);
}
.phone-head {
  display: flex;
  justify-content: space-between;
  gap: 10px;
  align-items: flex-start;
  margin-bottom: 10px;
}
.phone-items {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.phone-items li {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 8px 10px;
  background: #fff;
  font-size: 13px;
}
.phone-item-main {
  flex: 1;
  min-width: 180px;
}
.night-dl {
  display: grid;
  grid-template-columns: 130px 1fr;
  gap: 6px 12px;
  margin: 0 0 12px;
}
.night-dl dt {
  font-size: 12px;
  color: var(--muted);
}
.night-dl dd {
  margin: 0;
  font-size: 13px;
}
.completion-card {
  border: 1px solid var(--border);
  border-radius: 10px;
  padding: 14px;
  background: #fbfdfb;
}
.workbench-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  margin-bottom: 12px;
}
.compare-cols {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(320px, 1fr));
  gap: 14px;
}
.compare-col {
  border: 1px solid var(--border);
  border-radius: 10px;
  padding: 12px 14px;
  background: #fbfdfb;
}
.compare-col h4 {
  margin: 0 0 10px;
  font-size: 14px;
  line-height: 1.5;
}
.step-list {
  margin: 0;
  padding-left: 20px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.step-list li {
  font-size: 13px;
}
.step-list p {
  margin: 4px 0;
  color: #374151;
}
.step-summary {
  font-size: 12px;
  color: #344e40;
  background: #eef3ee;
  border-radius: 6px;
  padding: 6px 8px;
}
.check-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.check-list li {
  display: flex;
  gap: 10px;
  align-items: flex-start;
  border: 1px solid var(--border);
  border-radius: 10px;
  padding: 10px 12px;
  background: #fff;
}
.check-list li[data-pass='true'] {
  border-color: #b7dcc4;
  background: #f4faf5;
}
.check-list li[data-pass='false'] {
  border-color: #e3a7a0;
  background: #fdf1f0;
}
.check-icon {
  flex: 0 0 24px;
  width: 24px;
  height: 24px;
  border-radius: 50%;
  display: grid;
  place-items: center;
  color: #fff;
  font-weight: 700;
  font-size: 13px;
}
.check-icon.pass {
  background: #2f7d4f;
}
.check-icon.fail {
  background: #b42318;
}
.check-list p {
  margin: 3px 0 0;
  font-size: 12px;
  color: var(--muted);
}
.compare-final {
  margin: 14px 0 0;
  border-radius: 10px;
  padding: 12px 14px;
  font-size: 13px;
  line-height: 1.7;
  border: 1px solid #b7dcc4;
  background: #eef8f0;
  color: #1d5c34;
}
.compare-final[data-pass='false'] {
  border-color: #e3a7a0;
  background: #fdf1f0;
  color: #b42318;
}
.night-modal {
  width: min(620px, 100%);
}
@media (max-width: 900px) {
  .night-grid-2 {
    grid-template-columns: 1fr;
  }
  .night-dl {
    grid-template-columns: 110px 1fr;
  }
}
</style>
