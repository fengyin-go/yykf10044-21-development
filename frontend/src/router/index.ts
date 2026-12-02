import { createRouter, createWebHistory } from 'vue-router'

import Overview from '@/views/Overview.vue'
import WorkbenchView from '@/views/WorkbenchView.vue'
import NightShiftView from '@/views/NightShiftView.vue'

const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/', name: 'overview', component: Overview },
    // 跨午夜夜班气候查询（23:00–次日02:00），独立于通用模块工作台。
    { path: '/night-shift', name: 'night-shift', component: NightShiftView },
    { path: '/nightshift', redirect: '/night-shift' },
    { path: '/shift-climate', redirect: '/night-shift' },
    { path: '/:moduleKey', name: 'module', component: WorkbenchView, props: true },
  ],
})

export default router
