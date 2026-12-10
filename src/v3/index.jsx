// LIMITLESS v3: the glass journal on real data. App.jsx mounts it for every
// signed in, approved trader. Older screens (plan, network, admin) render inside it.
import React from 'react'
import { Toaster } from 'react-hot-toast'
import css from './styles.css?inline'
import { V3Provider, useStore, useRoute } from './store.jsx'
import { ToastHost, useGlassLight } from './ui.jsx'
import AppShell, { Chrome } from './Shell.jsx'
import Dashboard from './Dashboard.jsx'
import DashboardV4 from './DashboardV4.jsx'
import Journal from './Journal.jsx'
import Plan from './Plan.jsx'
import Network from './Network.jsx'
import Analytics from './Analytics.jsx'
import { Calendar, News } from './Pages.jsx'
import { Billing, Account } from './Account.jsx'
import AsiaPlan from './AsiaPlan.jsx'
import OS from './OS.jsx'
import LogTrade from './LogTrade.jsx'
import LogTradeV4 from './LogTradeV4.jsx'
import Splash from './Splash.jsx'
import ShareCard from './ShareCard.jsx'
import { BootLoader, BootDone } from '../lib/bootLoader.jsx'
import { useSkinActive, useSkin } from './skin.jsx'
import { Scene } from './scene.jsx'
import Tour from './Tour.jsx'
import { ProLock } from './Shell.jsx'
import { LiveBeacon } from '../lib/live.jsx'
import AdminV4 from './Admin.jsx'
import skinCss from './skin.css?inline'

const FONTS = 'https://fonts.googleapis.com/css2?family=Inter:wght@300..700&family=Inter+Tight:wght@400;500;600&family=JetBrains+Mono:wght@500;600&family=Poppins:wght@300;400;500;600;700;800&display=swap'

function useV3Document() {
  React.useLayoutEffect(() => {
    const html = document.documentElement
    html.classList.add('v3-on')
    const style = document.createElement('style')
    style.setAttribute('data-v3', '')
    style.textContent = css + '\n' + skinCss
    document.head.appendChild(style)
    let link = document.querySelector('link[data-v3-fonts]')
    if (!link) {
      link = document.createElement('link')
      link.rel = 'stylesheet'; link.href = FONTS; link.setAttribute('data-v3-fonts', '')
      document.head.appendChild(link)
    }
    const meta = document.querySelector('meta[name="theme-color"]')
    const prevTheme = meta && meta.getAttribute('content')
    if (meta) meta.setAttribute('content', '#000000')
    return () => {
      html.classList.remove('v3-on')
      style.remove()
      if (meta && prevTheme) meta.setAttribute('content', prevTheme)
      ;['--fill', '--blur'].forEach((p) => html.style.removeProperty(p))
      html.removeAttribute('data-pnl'); html.removeAttribute('data-motion')
    }
  }, [])
}

const LEGACY = {
  plan: { word: 'PLAN', title: 'Trading plan' },
  network: { word: 'NETWORK', title: 'Network' },
  admin: { word: 'ADMIN', title: 'Admin', admin: true },
  tos: { word: 'TOS', title: 'TOS', superAdmin: true },
  copy: { word: 'SYNC', title: 'TradeSync', pro: true },
}

// Locked page for Pro features (Network, TradeSync)
function ProPage({ title }) {
  return (
    <AppShell route="billing" word="PRO" title={title}>
      <div className="wrap" style={{ paddingBottom: 60 }}>
        <div className="glass panel" style={{ alignItems: 'center', padding: '40px 20px' }}>
          <ProLock title={`${title} is part of Pro`} body="Pro is coming soon. It adds the LIMITLESS Network and TradeSync on top of everything in your plan." />
          <a href="#billing" className="btn btn-primary btn-sm">See plans</a>
        </div>
      </div>
    </AppShell>
  )
}

function NetworkLocked() { return <ProPage title="Network" /> }

function BgScene() {
  const { theme } = useSkin()
  return <Scene light={theme === 'light'} />
}

function Legacy({ route }) {
  const { renderLegacy, isAdmin, isSuperAdmin, pro } = useStore()
  const meta = LEGACY[route]
  if ((meta.admin && !isAdmin) || (meta.superAdmin && !isSuperAdmin) || (meta.pro && !pro)) return <ProPage title={meta.title} />
  return (
    <AppShell route={route} word={meta.word} title={meta.title}>
      <div className="wrap" style={{ paddingBottom: 60 }}>
        <div className={'glass v3-legacy lg-' + route} style={{ padding: 'clamp(4px, 1.5vw, 12px)', overflow: 'hidden' }}>
          {renderLegacy(route)}
        </div>
      </div>
    </AppShell>
  )
}

// Admin: the new admin panel (live view, users, emails...). Everyone else lands on the dashboard.
function AdminRoute() {
  const { isAdmin } = useStore()
  return isAdmin ? <AdminV4 /> : <DashboardV4 />
}

// Owner only: the Asia Plan (the old backtest lab lives inside it). Everyone else lands on the dashboard.
// Owner only: LIMITLESS OS, the private command center. Everyone else lands on the dashboard.
function OwnerOS() {
  const { isSuperAdmin } = useStore()
  return isSuperAdmin ? <OS /> : <DashboardV4 />
}

function AdminBacktest() {
  const { isSuperAdmin } = useStore()
  return isSuperAdmin ? <AsiaPlan /> : <DashboardV4 />
}

function Router() {
  const route = useRoute()
  useGlassLight()
  const { pro, user, isAdmin } = useStore()
  // The new look is on for every trader
  const skinOn = useSkinActive(true)
  const C = { dashboard: DashboardV4, journal: Journal, analytics: Analytics, calendar: Calendar, news: News, billing: Billing, account: Account, backtest: AdminBacktest, os: OwnerOS, admin: AdminRoute, plan: Plan, network: pro ? Network : NetworkLocked }[route]
  return (
    <>
      {skinOn && <BgScene />}
      <LiveBeacon page={route} uid={user.id} admin={!!isAdmin} />
      <Chrome route={route} />
      <React.Fragment key={route}>{C ? <C /> : LEGACY[route] ? <Legacy route={route} /> : <Dashboard />}</React.Fragment>
      {skinOn ? <LogTradeV4 /> : <LogTrade />}
      {skinOn && <Splash />}
      {skinOn && <Tour />}
      <ShareCard />
      <ToastHost />
    </>
  )
}

export default function V3App(props) {
  useV3Document()
  if (props.tradesLoading) return <BootLoader />
  return (
    <V3Provider app={props}>
      <div className="v3root">
        <BootDone />
        <Toaster position="top-center" toastOptions={{ style: { background: 'rgba(20,20,22,0.92)', color: '#fff', border: '1px solid rgba(255,255,255,0.12)', borderRadius: 99, fontSize: 13 } }} />
        <Router />
      </div>
    </V3Provider>
  )
}
