import { useState, useEffect, useRef, Fragment, createContext, useContext, lazy, Suspense } from 'react'
import { createPortal } from 'react-dom'
import toast, { Toaster } from 'react-hot-toast'
import {
  AreaChart, Area, XAxis, YAxis, Tooltip, ResponsiveContainer,
  BarChart, Bar, Cell, LineChart, Line, CartesianGrid,
  RadarChart, Radar, PolarGrid, PolarAngleAxis, PolarRadiusAxis,
} from 'recharts'
import {
  LayoutDashboard, BookOpen, ClipboardList, Settings2,
  Lightbulb, Check, BarChart2, Plus, CalendarDays, Layers, Target,
  Pencil, Trash2, GripVertical, Sparkles, Loader2, Shield, Users, Search, X,
  Bell, Megaphone, Link2, Download, ChevronDown, RefreshCw, LogOut,
  Mail, Ban, Flag, Activity, MessageSquare, Save, Send, Eye, MousePointerClick, ImageOff,
  Globe, Video, Flame, Play, Clock, Award, Heart,
  Trophy, FileText, ExternalLink, Calendar, Brain, Crown, CreditCard, ArrowRight, EyeOff,
} from 'lucide-react'
import { supabase } from './lib/supabase'
import { LiveBeacon } from './lib/live.jsx'
import { cleanImage } from './lib/image.js'
// Always-loaded Network primitives (a hook can never be lazy'd).
import { useMyNetworkProfile } from './lib/networkShared.js'
import { SocialAvatar } from './lib/SocialAvatar.jsx'
// Billing: paywall gate + Subscription page (Stripe via api/billing.js)
import { PaywallScreen, SubscriptionPage } from './Billing.jsx'
import { BootLoader, BootDone } from './lib/bootLoader.jsx'
import { fetchSubscription, hasPaidAccess, syncSubscription, startCheckout, fetchBetaAccess } from './lib/billing'

// ─── Code-split boundaries ────────────────────────────────────
// TOS and TradeSync are super-admin-only, and the Network layer is a secondary
// tab. None of them belong in the bundle every visitor downloads on first
// paint, so each is pulled in on demand as its own chunk.
//
// lazyChunk() wraps React.lazy with a one-shot reload. Every deploy renames the
// hashed chunk files, so a user sitting on an already-open tab from the previous
// deploy gets a 404 the first time they open a lazily-loaded page. Without this
// that is a white screen; with it the tab silently reloads onto the new build.
const lazyChunk = (loader) => lazy(() => loader().catch((err) => {
  const KEY = 'ltj_chunk_reloaded'
  if (!sessionStorage.getItem(KEY)) {
    sessionStorage.setItem(KEY, '1')
    window.location.reload()
    return new Promise(() => {})   // hold until the reload takes over
  }
  throw err
}))

const TOSPage            = lazyChunk(() => import('./TOS.jsx').then(m => ({ default: m.TOSPage })))
// The glass journal (v3), the app every trader sees.
const V3App              = lazyChunk(() => import('./v3/index.jsx'))
const CopyTraderPage     = lazyChunk(() => import('./CopyTrader.jsx').then(m => ({ default: m.CopyTraderPage })))
const NetworkFeed        = lazyChunk(() => import('./NetworkSocial.jsx').then(m => ({ default: m.NetworkFeed })))
const Leaderboard2       = lazyChunk(() => import('./NetworkSocial.jsx').then(m => ({ default: m.Leaderboard2 })))
const Challenges2        = lazyChunk(() => import('./NetworkSocial.jsx').then(m => ({ default: m.Challenges2 })))
const TraderProfileModal = lazyChunk(() => import('./NetworkSocial.jsx').then(m => ({ default: m.TraderProfileModal })))
const ProfileEditModal   = lazyChunk(() => import('./NetworkSocial.jsx').then(m => ({ default: m.ProfileEditModal })))
const ShareTradeButton   = lazyChunk(() => import('./NetworkSocial.jsx').then(m => ({ default: m.ShareTradeButton })))
const NetworkPartners    = lazyChunk(() => import('./NetworkExtras.jsx').then(m => ({ default: m.NetworkPartners })))
const NetworkHallOfFame  = lazyChunk(() => import('./NetworkExtras.jsx').then(m => ({ default: m.NetworkHallOfFame })))
const NetworkChat        = lazyChunk(() => import('./NetworkExtras.jsx').then(m => ({ default: m.NetworkChat })))

// A clean boot means any earlier chunk-miss reload worked; reset the guard so
// the next deploy gets its own retry instead of failing hard.
if (typeof window !== 'undefined') {
  window.addEventListener('load', () => {
    try { sessionStorage.removeItem('ltj_chunk_reloaded') } catch { /* private mode */ }
    // Warm the Network chunks once the main thread is idle, so opening the tab
    // is instant even though it is no longer in the first-load bundle.
    const warm = () => { import('./NetworkSocial.jsx'); import('./NetworkExtras.jsx') }
    if ('requestIdleCallback' in window) requestIdleCallback(warm, { timeout: 6000 })
    else setTimeout(warm, 4000)
  })
}

// Shown while a lazy chunk is in flight.
function ChunkFallback({ label = 'Loading', pad = '60px 20px' }) {
  return (
    <div role="status" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: '16px', padding: pad, color: 'rgba(255,255,255,0.5)', fontSize: '12.5px', letterSpacing: '0.02em' }}>
      <div className="ltj-boot-bar"><i /></div>
      {label}
    </div>
  )
}

// ─── Beta Closed mode ─────────────────────────────────────────
// When true, new signups are placed on a waitlist (status='waitlist') instead
// of the normal pending-approval queue, and are shown the WaitlistScreen with
// no app access. Existing approved users keep full access, and valid invite
// links still auto-approve. Flip to false to reopen the beta.
const BETA_CLOSED = false

// Hand-off from the marketing site checkout (limitless-journal.com/checkout ->
// app/?signup=1&plan=lite). Remember the plan across the sign up and email
// confirm round trip, then open Stripe Checkout once the trader is signed in.
const PENDING_PLAN_KEY = 'pending_plan'
;(() => {
  try {
    const p = new URLSearchParams(window.location.search).get('plan')
    if (p === 'lite') localStorage.setItem(PENDING_PLAN_KEY, JSON.stringify({ plan: p, at: Date.now() }))
  } catch { /* no storage */ }
})()
const hasPendingPlan = () => {
  try { return !!localStorage.getItem(PENDING_PLAN_KEY) } catch { return false }
}
const takePendingPlan = () => {
  try {
    const raw = localStorage.getItem(PENDING_PLAN_KEY)
    if (!raw) return null
    localStorage.removeItem(PENDING_PLAN_KEY)
    const { plan, at } = JSON.parse(raw)
    return plan === 'lite' && Date.now() - at < 3 * 24 * 3600 * 1000 ? plan : null
  } catch { return null }
}

// ─── Global CSS ───────────────────────────────────────────────
const ANIM_CSS = `
@import url('https://fonts.googleapis.com/css2?family=Inter:wght@300..700&family=Poppins:wght@400;500;600;700;800&display=swap');
* { box-sizing: border-box; margin: 0; padding: 0; }
html { overflow-x: hidden; max-width: 100vw; }
body { margin: 0; padding: 0; background: var(--bg); overflow: hidden; overflow-x: hidden; max-width: 100vw; height: 100vh; }
#root { margin: 0; padding: 0; width: 100%; max-width: 100vw; height: 100vh; overflow-x: hidden; }
:root {
  --bg: #000000; --card-bg: rgba(255,255,255,0.055); --card-border: rgba(255,255,255,0.10);
  --sidebar-bg: rgba(10,10,12,0.72); --sidebar-border: rgba(255,255,255,0.08);
  --text-hi: #ffffff; --text-md: rgba(255,255,255,0.70); --text-lo: rgba(255,255,255,0.52); --text-dim: rgba(255,255,255,0.34);
  --inp-bg: rgba(255,255,255,0.05); --inp-border: rgba(255,255,255,0.10); --divider: rgba(255,255,255,0.08);
  --card-shadow: inset 0 1px 0 rgba(255,255,255,0.10), 0 20px 50px rgba(0,0,0,0.35);
  --card-blur: blur(24px) saturate(1.4);
}
[data-glass="true"] {
  --card-bg: rgba(255,255,255,0.055);
  --card-border: rgba(255,255,255,0.10);
  --card-shadow: inset 0 1px 0 rgba(255,255,255,0.10), 0 20px 50px rgba(0,0,0,0.35);
  --card-blur: blur(24px) saturate(1.4);
  --modal-bg: rgba(16,16,18,0.92);
  --modal-border: rgba(255,255,255,0.12);
  --sidebar-bg: rgba(10,10,12,0.72);
}
[data-glass="true"][data-mode="light"] {
  --card-bg: rgba(255,255,255,0.65);
  --card-border: rgba(0,0,0,0.08);
  --card-shadow: 0 4px 24px rgba(0,0,0,0.12);
  --modal-bg: rgba(248,248,248,0.85);
  --modal-border: rgba(0,0,0,0.08);
  --sidebar-bg: rgba(248,248,248,0.75);
}
[data-glass="false"], :root {
  --modal-bg: rgba(16,16,18,0.92);
  --modal-border: rgba(255,255,255,0.12);
}
[data-glass="true"] .modal-inner { background: var(--modal-bg) !important; border-color: var(--modal-border) !important; backdrop-filter: blur(24px) !important; -webkit-backdrop-filter: blur(24px) !important; }
[data-glass="true"] .add-modal-inner { background: var(--modal-bg) !important; border-color: var(--modal-border) !important; backdrop-filter: blur(24px) !important; -webkit-backdrop-filter: blur(24px) !important; }
[data-mode="light"] {
  --bg: #f5f5f5; --card-bg: #ffffff; --card-border: #e0e0e0;
  --sidebar-bg: rgba(248,248,248,0.98); --sidebar-border: #e0e0e0;
  --text-hi: #111111; --text-md: #555555; --text-lo: #777777; --text-dim: #aaaaaa;
  --inp-bg: #f4f4f4; --inp-border: #d0d0d0; --divider: #e8e8e8;
}
[data-mode="light"] .nav-item { color: #555 !important; }
[data-mode="light"] .nav-item:hover { color: #111 !important; background: rgba(0,0,0,0.04) !important; border-color: #d8d8d8 !important; }
[data-mode="light"] .action-btn:hover { background: rgba(0,0,0,0.04) !important; border-color: #ccc !important; color: #333 !important; }
[data-mode="light"] ::-webkit-scrollbar-thumb { background: #ccc; }
::-webkit-scrollbar { width: 3px; }
::-webkit-scrollbar-track { background: transparent; }
::-webkit-scrollbar-thumb { background: #2a2a2a; border-radius: 2px; }
input, textarea, select { font-family: inherit !important; }
input::placeholder, textarea::placeholder { color: #555 !important; }
[data-mode="light"] input::placeholder, [data-mode="light"] textarea::placeholder { color: #aaa !important; }
input[type="date"]::-webkit-calendar-picker-indicator { filter: invert(0.3); }
select option { background: #0d0d0d; color: #fff; }
.nav-item:hover { background: rgba(255,255,255,0.04) !important; border-color: #222 !important; color: #aaa !important; }
.trade-row { transition: background 0.15s; }
.trade-row:hover { background: rgba(255,255,255,0.04) !important; }
[data-mode="light"] .trade-row:hover { background: rgba(0,0,0,0.03) !important; }
.action-btn:hover { background: rgba(255,255,255,0.06) !important; border-color: #2a2a2a !important; color: #aaa !important; }
.swatch:hover { transform: scale(1.08); }
.del-btn:hover { color: #ff8080 !important; border-color: rgba(255,128,128,0.2) !important; }
.cal-day-active { transition: background 0.15s, border-color 0.15s; }
.cal-day-active:hover { background: rgba(255,255,255,0.05) !important; }
[data-mode="light"] .cal-day-active:hover { background: rgba(0,0,0,0.04) !important; }
.toggle-track { width:50px; height:28px; border-radius:14px; background:#1a1a1a; border:1px solid #333; position:relative; cursor:pointer; flex-shrink:0; transition:background 0.25s, border-color 0.25s; }
.toggle-track.on { background:#ffffff; border-color:#ffffff; }
.toggle-knob { position:absolute; top:3px; left:3px; width:20px; height:20px; border-radius:50%; background:#555; transition:transform 0.25s cubic-bezier(0.4,0,0.2,1), background 0.25s; box-shadow:0 1px 4px rgba(0,0,0,0.4); }
.toggle-track.on .toggle-knob { transform:translateX(22px); background:#111; }
.theme-pill { display:flex; align-items:center; gap:8px; width:120px; height:36px; padding:0 14px; border-radius:99px; cursor:pointer; transition:all 0.15s; font-family:inherit; font-size:13px; background:transparent; }
.theme-pill:hover { background: rgba(255,255,255,0.04); }
[data-mode="light"] .theme-pill:hover { background: rgba(0,0,0,0.04); }
/* ─── Layout grids ─── */
.stat-grid   { display: grid; grid-template-columns: repeat(5,1fr); gap: 10px; margin-bottom: 16px; }
.mobile-header { display: none; }
.chart-grid  { display: grid; grid-template-columns: 3fr 2fr; gap: 12px; margin-bottom: 12px; }
.radar-grid  { display: grid; grid-template-columns: 2fr 3fr; gap: 12px; }
.ana-grid    { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-top: 12px; }
.form-grid-4 { display: grid; grid-template-columns: repeat(4,1fr); gap: 12px; }
.form-grid-3 { display: grid; grid-template-columns: repeat(3,1fr); gap: 12px; }
.form-grid-2 { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; }
.table-scroll { overflow-x: auto; -webkit-overflow-scrolling: touch; width: 100%; }
.cal-scroll  { overflow-x: auto; -webkit-overflow-scrolling: touch; }
.page-wrap   { padding: 36px 40px; }
* { -webkit-overflow-scrolling: touch; }
/* ─── Mobile ─── */
@media (max-width: 768px) {
  /* Sidebar / bottom nav — both hidden on mobile (replaced by hamburger) */
  .app-sidebar { display: none !important; }
  .bottom-nav  { display: none !important; }
  /* Mobile top header */
  .mobile-header {
    display: flex !important;
    position: fixed; top: 0; left: 0; right: 0; height: 56px; z-index: 100;
    align-items: center; justify-content: space-between;
    padding: 0 16px; box-sizing: border-box;
    background: rgba(10,10,10,0.95);
    backdrop-filter: blur(20px); -webkit-backdrop-filter: blur(20px);
    border-bottom: 1px solid #1f1f1f;
  }
  /* Grids */
  .stat-grid   { grid-template-columns: repeat(2,1fr) !important; gap: 10px !important; }
  /* A lone tile on the final row should fill it — but only when the tile
     count is odd. .stat-grid is used with 3, 4 and 5 tiles; without the
     :nth-child(odd) guard the 4-tile grids (Network quick stats, admin
     stats, Hall of Fame) left an empty cell beside the last tile. */
  .stat-grid > *:last-child:nth-child(odd) { grid-column: span 2; }
  .chart-grid  { grid-template-columns: 1fr !important; gap: 10px !important; }
  .radar-grid  { grid-template-columns: 1fr !important; gap: 10px !important; }
  .ana-grid    { grid-template-columns: 1fr !important; gap: 10px !important; }
  .form-grid-4 { grid-template-columns: 1fr 1fr !important; }
  .form-grid-3 { grid-template-columns: 1fr !important; }
  /* Modals */
  .modal-overlay { padding: 0 !important; align-items: flex-end !important; }
  .modal-inner   { width: 100% !important; max-width: 100% !important; border-radius: 18px 18px 0 0 !important; max-height: 92vh !important; }
  /* Touch targets */
  button { min-height: 44px; }
  /* Page padding — top clears fixed header, no bottom nav */
  .page-wrap { padding: 76px 16px 24px !important; overflow-x: hidden !important; max-width: 100vw !important; box-sizing: border-box !important; }
  /* Aurora blobs — boost visibility on mobile */
  .aurora-blob { opacity: 0.4 !important; min-width: 400px !important; min-height: 400px !important; }
  /* Dashboard grid children — must not stretch past viewport */
  .chart-grid > *, .radar-grid > *, .stat-grid > * { min-width: 0; max-width: 100%; box-sizing: border-box !important; overflow-x: hidden; width: 100%; }
  /* iOS input zoom prevention (< 16px triggers zoom) */
  input, textarea, select { font-size: 16px !important; }
  /* Page transitions — no translateX on mobile to avoid layout shift */
  .page-wrap { animation: pageFadeMobile 0.15s ease-out both !important; }
  /* Glass mode — ensure backdrop-filter works on mobile */
  [data-glass="true"] .modal-inner, [data-glass="true"] .add-modal-inner { background: rgba(12,12,12,0.92) !important; }
  /* Disable hover lifts on touch devices */
  .card-lift:hover { transform: none !important; }
  .btn-scale:hover { transform: none !important; }
  /* Auth */
  .auth-outer  { margin: 10px auto !important; width: calc(100vw - 28px) !important; max-width: 440px; }
  .auth-logo-block { margin-bottom: 18px !important; }
  .auth-logo-img   { height: 56px !important; margin-bottom: 10px !important; }
  .auth-tagline    { margin-top: 4px !important; }
  .auth-form-inner { padding: 16px 18px 14px !important; }
  .auth-form-inner input { font-size: 14px !important; padding: 7px 11px !important; }
  .auth-form-inner button[type!="button"] { padding: 10px !important; }
  .auth-field  { margin-bottom: 10px !important; }
  .auth-pw     { margin-bottom: 14px !important; }
  .auth-tabs button { padding: 8px !important; font-size: 13px !important; }
}
@keyframes pageFadeMobile {
  from { opacity: 0; }
  to   { opacity: 1; }
}
@keyframes goalPulse {
  0%, 100% { transform: scale(1);    opacity: 1;    }
  50%      { transform: scale(1.04); opacity: 0.85; }
}
@keyframes spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
.spin { animation: spin 0.9s linear infinite; }
.check-item .check-actions { opacity: 0; transition: opacity 0.15s; }
.check-item:hover .check-actions, .check-item.editing .check-actions { opacity: 1; }
@keyframes confettiFall {
  0%   { transform: translateY(-20px) rotate(0deg);   opacity: 1; }
  100% { transform: translateY(120px) rotate(360deg); opacity: 0; }
}
.mobile-sidebar-overlay {
  position: fixed; inset: 0; background: rgba(0,0,0,0.6); z-index: 198;
  opacity: 0; pointer-events: none;
  transition: opacity 0.28s ease;
}
.mobile-sidebar {
  position: fixed; top: 0; left: 0; bottom: 0; width: 280px;
  background: #0d0d0d; border-right: 1px solid #1f1f1f;
  z-index: 199; display: flex; flex-direction: column;
  padding: 24px 14px; box-sizing: border-box;
  overflow-y: auto; overflow-x: hidden;
  transform: translateX(-100%);
  transition: transform 0.28s cubic-bezier(0.4, 0, 0.2, 1);
  will-change: transform;
  backface-visibility: hidden;
  -webkit-backface-visibility: hidden;
}
@media (max-width: 480px) {
  /* Stack form-grid-2 single column on phone */
  .form-grid-2 { grid-template-columns: 1fr !important; }
  /* Hide news Prev/Fcst/Act on tiny screens to keep rows clean */
  .news-row-meta { display: none !important; }
}
@media (max-width: 420px) {
  .stat-grid   { grid-template-columns: repeat(2,1fr) !important; }
  .form-grid-4 { grid-template-columns: 1fr !important; }
}
@keyframes orb1 {
  0%,100% { transform: translate(0,0) scale(1); }
  33%     { transform: translate(-20px,30px) scale(1.1); }
  66%     { transform: translate(20px,-20px) scale(0.95); }
}
@keyframes orb2 {
  0%,100% { transform: translate(0,0) scale(1); }
  33%     { transform: translate(30px,-20px) scale(1.05); }
  66%     { transform: translate(-15px,25px) scale(1.1); }
}
@keyframes orb3 {
  0%,100% { transform: translate(0,0) scale(1); }
  33%     { transform: translate(-15px,-25px) scale(0.95); }
  66%     { transform: translate(20px,15px) scale(1.05); }
}
@keyframes orb4 {
  0%,100% { transform: translate(0,0) scale(1); }
  33%     { transform: translate(10px,20px) scale(1.08); }
  66%     { transform: translate(-20px,-10px) scale(0.92); }
}
html { scroll-behavior: smooth; }
@keyframes fadeIn {
  from { opacity: 0; transform: translateY(10px); }
  to   { opacity: 1; transform: translateY(0);     }
}
@keyframes pageFade {
  from { opacity: 0; }
  to   { opacity: 1; }
}
@keyframes pageEnter {
  from { opacity: 0; transform: translateX(8px); }
  to   { opacity: 1; transform: translateX(0); }
}
@keyframes modalIn {
  from { opacity: 0; transform: scale(0.96); }
  to   { opacity: 1; transform: scale(1); }
}
@keyframes chartReveal {
  from { clip-path: inset(0 100% 0 0); }
  to   { clip-path: inset(0 0% 0 0); }
}
@keyframes shimmer {
  0%   { background-position: -200% 0; }
  100% { background-position:  200% 0; }
}
.skeleton {
  background: linear-gradient(90deg, #1a1a1a 25%, #2a2a2a 50%, #1a1a1a 75%);
  background-size: 200% 100%;
  animation: shimmer 1.5s infinite linear;
  border-radius: 6px;
}
.btn-scale { transition: transform 0.15s ease, opacity 0.15s !important; }
.btn-scale:hover:not(:disabled) { transform: scale(1.02) !important; }
.btn-scale:active:not(:disabled) { transform: scale(0.97) !important; }
button:active:not(:disabled) { transform: scale(0.97); }
.thumb-wrap { overflow: hidden; border-radius: 8px; }
.thumb-wrap img { transition: transform 0.2s ease !important; cursor: zoom-in !important; }
.thumb-wrap img:hover { transform: scale(1.03) !important; }
.card-lift { transition: transform 0.15s ease, box-shadow 0.15s ease !important; }
.card-lift:hover { transform: translateY(-2px) !important; }
input:focus, textarea:focus, select:focus { border-color: #444 !important; outline: none; box-shadow: 0 0 0 2px rgba(255,255,255,0.1) !important; }
[data-mode="light"] input:focus, [data-mode="light"] textarea:focus, [data-mode="light"] select:focus { border-color: #aaa !important; box-shadow: 0 0 0 2px rgba(0,0,0,0.07) !important; }
.news-filters { display: flex; gap: 8px; align-items: stretch; flex-wrap: wrap; margin-bottom: 22px; }
.news-seg { display: flex; flex: 1 1 280px; gap: 2px; padding: 3px; border-radius: 12px; background: var(--inp-bg); border: 1px solid var(--card-border); }
.news-seg button { flex: 1; display: flex; align-items: center; justify-content: center; gap: 6px; padding: 8px 6px; border: 0; border-radius: 9px; background: transparent; color: var(--text-md); font: inherit; font-size: 12px; cursor: pointer; white-space: nowrap; transition: background .15s, color .15s; }
.news-seg button.on { background: var(--text-hi); color: var(--bg); font-weight: 700; }
.news-cur { flex: 0 1 150px; min-width: 120px; }
@media (max-width: 480px) { .news-cur { flex: 1 1 100%; } }
.news-row { display: grid; grid-template-columns: 56px 1fr; gap: 12px; align-items: center; padding: 12px 14px; text-align: left; }
.news-meta { display: flex; align-items: center; justify-content: flex-start; gap: 10px; flex-wrap: wrap; margin-top: 5px; font-size: 11px; color: var(--text-lo); }
.news-meta b { color: var(--text-md); font-weight: 600; }
.cal-grid { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: 4px; }
.cal-cell { position: relative; min-height: 54px; border-radius: 9px; display: flex; align-items: flex-end; justify-content: center; padding: 18px 2px 7px; }
.cal-cell .cal-d { position: absolute; top: 5px; left: 7px; font-size: 10px; color: var(--text-dim); font-weight: 500; line-height: 1; }
.cal-cell .cal-v { font-size: 12px; font-weight: 700; letter-spacing: -0.01em; line-height: 1; font-variant-numeric: tabular-nums; }
.cal-cell.today { box-shadow: inset 0 0 0 1px rgba(255,255,255,0.45); }
.cal-cell.today .cal-d { color: var(--text-hi); font-weight: 700; }
@media (max-width: 480px) {
  .cal-grid { gap: 3px; }
  .cal-cell { min-height: 46px; border-radius: 8px; padding: 16px 1px 6px; }
  .cal-cell .cal-d { top: 4px; left: 5px; font-size: 9px; }
  .cal-cell .cal-v { font-size: 10.5px; }
}
.add-modal-overlay {
  position: fixed; inset: 0; z-index: 1000;
  background: rgba(0,0,0,0.75);
  backdrop-filter: blur(4px); -webkit-backdrop-filter: blur(4px);
  display: flex; align-items: center; justify-content: center;
  padding: 24px; box-sizing: border-box;
}
.add-modal-inner {
  background: #0d0d0d; border: 1px solid #1f1f1f;
  border-radius: 16px; width: 100%; max-width: 680px;
  max-height: 90vh; overflow-y: auto;
  animation: modalIn 0.2s ease both;
  position: relative;
}
@media (max-width: 768px) {
  .add-modal-overlay { padding: 0 !important; align-items: stretch !important; }
  .add-modal-inner { max-width: 100% !important; max-height: 100% !important; height: 100%; border-radius: 0 !important; }
}
/* ═══ UI v2 preview — every rule below is scoped under html[data-uiv2="true"], so
   nothing here can affect the default (v1) look. Toggled in Settings → Developer. ═══ */
html[data-uiv2="true"] {
  --card-bg: linear-gradient(180deg, #0e0e0e 0%, #0a0a0a 100%);
  --card-border: rgba(255,255,255,0.05);
  --card-shadow: 0 1px 2px rgba(0,0,0,0.5), 0 8px 32px rgba(0,0,0,0.25);
  --v2-card-shadow: 0 1px 2px rgba(0,0,0,0.5), 0 8px 32px rgba(0,0,0,0.25);
  --v2-td-py: 14px;
  --text-md: #94949c;
  --text-lo: #6f6f77;
  --text-dim: #46464d;
}
html[data-uiv2="true"] body { font-variant-numeric: tabular-nums; }
/* Buttons — one interaction language: springy press, visible keyboard focus, calm disabled */
html[data-uiv2="true"] button { transition: transform 0.18s cubic-bezier(0.34,1.56,0.64,1), opacity 0.15s ease-out, background 0.15s ease-out, border-color 0.15s ease-out, box-shadow 0.15s ease-out, color 0.15s ease-out; }
html[data-uiv2="true"] button:focus-visible { outline: none; box-shadow: 0 0 0 2px rgba(255,255,255,0.2) !important; }
html[data-uiv2="true"] button:disabled { opacity: 0.4; }
/* Inputs — soft focus ring glow */
html[data-uiv2="true"] input, html[data-uiv2="true"] textarea, html[data-uiv2="true"] select { transition: border-color 0.15s ease-out, box-shadow 0.15s ease-out, background 0.15s ease-out; }
html[data-uiv2="true"] input:focus, html[data-uiv2="true"] textarea:focus, html[data-uiv2="true"] select:focus { border-color: rgba(255,255,255,0.25) !important; box-shadow: 0 0 0 3px rgba(255,255,255,0.08) !important; }
html[data-uiv2="true"] .toggle-knob { transition: transform 0.3s cubic-bezier(0.34,1.56,0.64,1), background 0.25s !important; }
@keyframes v2CheckSpring { 0% { transform: scale(0.7); } 55% { transform: scale(1.18); } 100% { transform: scale(1); } }
html[data-uiv2="true"] .v2check-on { animation: v2CheckSpring 0.3s cubic-bezier(0.34,1.56,0.64,1); }
@keyframes v2SavePop { 0% { transform: scale(0.85); opacity: 0.6; } 60% { transform: scale(1.04); } 100% { transform: scale(1); opacity: 1; } }
html[data-uiv2="true"] .v2saved { animation: v2SavePop 0.3s cubic-bezier(0.34,1.56,0.64,1); }
@keyframes v2Unfold { from { opacity: 0; transform: translateY(-4px) scaleY(0.96); } to { opacity: 1; transform: translateY(0) scaleY(1); } }
html[data-uiv2="true"] .v2dd { animation: v2Unfold 0.18s cubic-bezier(0.16,1,0.3,1); transform-origin: top; }
html[data-uiv2="true"] .v2nav svg { transition: transform 0.15s cubic-bezier(0.34,1.56,0.64,1); }
html[data-uiv2="true"] .v2nav:hover svg { transform: scale(1.05); }
html[data-uiv2="true"] .app-sidebar { gap: 5px !important; }
html[data-uiv2="true"] .v2profile { border: 1px solid rgba(255,255,255,0.07) !important; border-radius: 12px; padding: 8px !important; background: linear-gradient(180deg, rgba(255,255,255,0.03), rgba(255,255,255,0.01)); box-shadow: 0 0 18px rgba(255,255,255,0.04); transition: border-color 0.2s ease, box-shadow 0.2s ease; }
html[data-uiv2="true"] .v2profile:hover { border-color: rgba(255,255,255,0.13) !important; box-shadow: 0 0 26px rgba(255,255,255,0.08); }
@keyframes v2PageIn  { from { opacity: 0; transform: translateY(8px); } to { opacity: 1; transform: translateY(0); } }
@keyframes v2PageOut { from { opacity: 1; transform: translateY(0); } to { opacity: 0; transform: translateY(-6px); } }
@keyframes v2CardIn  { from { opacity: 0; transform: translateY(10px); } to { opacity: 1; transform: translateY(0); } }
@keyframes v2RowIn   { from { opacity: 0; transform: translateY(6px); } to { opacity: 1; transform: translateY(0); } }
@media (min-width: 769px) {
  html[data-uiv2="true"] .page-wrap { padding: 40px 48px !important; animation: v2PageIn 0.2s cubic-bezier(0.22,1,0.36,1) both !important; }
  html[data-uiv2="true"][data-pageout="true"] .page-wrap { animation: v2PageOut 0.15s ease both !important; }
  /* 8px-grid rhythm */
  html[data-uiv2="true"] .stat-grid  { gap: 12px; margin-bottom: 20px; }
  html[data-uiv2="true"] .chart-grid { gap: 16px; margin-bottom: 16px; }
  html[data-uiv2="true"] .radar-grid { gap: 16px; }
  html[data-uiv2="true"] .ana-grid   { gap: 16px; margin-top: 16px; }
  /* cards: lift + border brighten on hover */
  html[data-uiv2="true"] .card-lift { transition: transform 0.2s cubic-bezier(0.16,1,0.3,1), box-shadow 0.2s cubic-bezier(0.16,1,0.3,1), border-color 0.2s cubic-bezier(0.16,1,0.3,1), background 0.3s ease !important; }
  html[data-uiv2="true"] .card-lift:hover { transform: translateY(-2px) !important; border-color: rgba(255,255,255,0.09) !important; box-shadow: 0 2px 4px rgba(0,0,0,0.5), 0 16px 48px rgba(0,0,0,0.4) !important; }
  html[data-uiv2="true"] .chart-grid > div, html[data-uiv2="true"] .radar-grid > div, html[data-uiv2="true"] .ana-grid > div { transition: transform 0.2s cubic-bezier(0.16,1,0.3,1), box-shadow 0.2s cubic-bezier(0.16,1,0.3,1), border-color 0.2s cubic-bezier(0.16,1,0.3,1), background 0.3s ease !important; }
  html[data-uiv2="true"] .chart-grid > div:hover, html[data-uiv2="true"] .radar-grid > div:hover, html[data-uiv2="true"] .ana-grid > div:hover { transform: translateY(-2px); border-color: rgba(255,255,255,0.09) !important; box-shadow: 0 2px 4px rgba(0,0,0,0.5), 0 16px 48px rgba(0,0,0,0.4) !important; }
  /* staggered entrance — backwards fill so hover transforms take over after settling */
  html[data-uiv2="true"] .stat-grid > * { animation: v2CardIn 0.5s cubic-bezier(0.16,1,0.3,1) backwards; }
  html[data-uiv2="true"] .stat-grid > *:nth-child(2) { animation-delay: 60ms; }
  html[data-uiv2="true"] .stat-grid > *:nth-child(3) { animation-delay: 120ms; }
  html[data-uiv2="true"] .stat-grid > *:nth-child(4) { animation-delay: 180ms; }
  html[data-uiv2="true"] .stat-grid > *:nth-child(5) { animation-delay: 240ms; }
  html[data-uiv2="true"] .chart-grid > * { animation: v2CardIn 0.5s cubic-bezier(0.16,1,0.3,1) 150ms backwards; }
  html[data-uiv2="true"] .chart-grid > *:nth-child(2) { animation-delay: 210ms; }
  html[data-uiv2="true"] .radar-grid > * { animation: v2CardIn 0.5s cubic-bezier(0.16,1,0.3,1) 270ms backwards; }
  html[data-uiv2="true"] .radar-grid > *:nth-child(2) { animation-delay: 330ms; }
  /* table rows slide in staggered */
  html[data-uiv2="true"] .trade-row, html[data-uiv2="true"] .radar-grid tbody tr { animation: v2RowIn 0.35s ease-out backwards; }
  html[data-uiv2="true"] .trade-row:nth-child(1), html[data-uiv2="true"] .radar-grid tbody tr:nth-child(1) { animation-delay: 40ms; }
  html[data-uiv2="true"] .trade-row:nth-child(2), html[data-uiv2="true"] .radar-grid tbody tr:nth-child(2) { animation-delay: 80ms; }
  html[data-uiv2="true"] .trade-row:nth-child(3), html[data-uiv2="true"] .radar-grid tbody tr:nth-child(3) { animation-delay: 120ms; }
  html[data-uiv2="true"] .trade-row:nth-child(4), html[data-uiv2="true"] .radar-grid tbody tr:nth-child(4) { animation-delay: 160ms; }
  html[data-uiv2="true"] .trade-row:nth-child(5), html[data-uiv2="true"] .radar-grid tbody tr:nth-child(5) { animation-delay: 200ms; }
  html[data-uiv2="true"] .trade-row:nth-child(6), html[data-uiv2="true"] .radar-grid tbody tr:nth-child(6) { animation-delay: 240ms; }
  html[data-uiv2="true"] .trade-row:nth-child(7), html[data-uiv2="true"] .radar-grid tbody tr:nth-child(7) { animation-delay: 280ms; }
  html[data-uiv2="true"] .trade-row:nth-child(8), html[data-uiv2="true"] .radar-grid tbody tr:nth-child(8) { animation-delay: 320ms; }
}
/* accessibility: motion off when the OS asks for it */
@media (prefers-reduced-motion: reduce) {
  html[data-uiv2="true"] *, html[data-uiv2="true"] *::before, html[data-uiv2="true"] *::after { animation-duration: 0.01ms !important; animation-iteration-count: 1 !important; transition-duration: 0.01ms !important; }
}
`

// ─── Theme Config ─────────────────────────────────────────────
const THEME_COLORS = {
  white:  ['#333333', '#222222'],
  blue:   ['#0055ff', '#0033dd'],
  teal:   ['#00ccaa', '#00aa88'],
  purple: ['#7700ff', '#5500dd'],
  red:    ['#ff0033', '#dd0022'],
  pink:   ['#ff44aa', '#dd2288'],
}

const SWATCHES = [
  { id: 'white',  color: '#ffffff', label: 'White'  },
  { id: 'blue',   color: '#0066ff', label: 'Blue'   },
  { id: 'teal',   color: '#00d4aa', label: 'Teal'   },
  { id: 'purple', color: '#7c3aed', label: 'Purple' },
  { id: 'red',    color: '#ff2244', label: 'Red'    },
  { id: 'pink',   color: '#ff6eb4', label: 'Pink'   },
]

// ─── Shared Style Tokens ──────────────────────────────────────
const card = {
  background: 'var(--card-bg)',
  backdropFilter: 'blur(24px) saturate(1.4)',
  WebkitBackdropFilter: 'blur(24px) saturate(1.4)',
  border: '1px solid var(--card-border)',
  borderRadius: '24px',
  padding: '24px',
  boxShadow: 'var(--card-shadow)',
  transition: 'background 0.3s ease, border-color 0.3s ease, box-shadow 0.3s ease',
}

const lbl = {
  fontSize: '10px',
  color: 'var(--text-lo)',
  textTransform: 'uppercase',
  letterSpacing: '0.12em',
  fontWeight: '600',
  marginBottom: '4px',
}

const badge = (win) => ({
  display: 'inline-block',
  padding: '3px 9px',
  borderRadius: '99px',
  fontSize: '11px',
  fontWeight: '600',
  background: win ? 'rgba(170,255,160,0.07)' : 'rgba(255,128,128,0.07)',
  color: win ? '#aaffa0' : '#ff8080',
  border: `1px solid ${win ? 'rgba(170,255,160,0.14)' : 'rgba(255,128,128,0.14)'}`,
})

const badgeBE = {
  display: 'inline-block',
  padding: '3px 9px',
  borderRadius: '99px',
  fontSize: '11px',
  fontWeight: '600',
  background: '#ffffff15',
  color: '#999999',
  border: '1px solid #444',
}

const TH = {
  fontSize: '10px',
  color: 'var(--text-lo)',
  textTransform: 'uppercase',
  letterSpacing: '0.1em',
  padding: '0 14px 14px',
  textAlign: 'left',
  fontWeight: '600',
  whiteSpace: 'nowrap',
}

const TD = {
  padding: 'var(--v2-td-py, 12px) 14px',
  fontSize: '13px',
  borderTop: '1px solid var(--divider)',
}

const btn = {
  background: '#fff',
  color: '#000',
  border: 'none',
  borderRadius: '99px',
  padding: '10px 20px',
  cursor: 'pointer',
  fontWeight: '700',
  fontSize: '13px',
  letterSpacing: '-0.2px',
  fontFamily: 'inherit',
  transition: 'opacity 0.15s, transform 0.15s',
}

const inp = {
  width: '100%',
  background: 'var(--inp-bg)',
  border: '1px solid var(--inp-border)',
  borderRadius: '12px',
  padding: '10px 12px',
  color: 'var(--text-hi)',
  fontSize: '13px',
  outline: 'none',
  boxSizing: 'border-box',
  fontFamily: 'inherit',
  transition: 'border-color 0.15s',
}

// ─── UI v2 preview ────────────────────────────────────────────
// Visual-only redesign gated behind localStorage 'ui_v2_enabled'. The toggle
// lives in Settings → Developer (super-admin only). Components read the flag
// via useUIV2(); all v2 CSS is scoped under html[data-uiv2="true"].
const UIV2Context = createContext(false)
const useUIV2 = () => useContext(UIV2Context)

// Tiny inline sparkline for v2 stat-card corners
function Sparkline({ data, color = '#8a8a92', width = 54, height = 18 }) {
  if (!data || data.length < 2) return null
  const min = Math.min(...data), max = Math.max(...data)
  const range = max - min || 1
  const pts = data
    .map((v, i) => `${((i / (data.length - 1)) * width).toFixed(1)},${(height - 2 - ((v - min) / range) * (height - 4)).toFixed(1)}`)
    .join(' ')
  return (
    <svg width={width} height={height} style={{ display: 'block' }} aria-hidden="true">
      <polyline points={pts} fill="none" stroke={color} strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" opacity="0.55" />
    </svg>
  )
}

// ─── Helpers ──────────────────────────────────────────────────
const formatDate = (dateStr) => {
  if (!dateStr) return '—'
  return new Date(dateStr + 'T00:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
}


// ─── Aurora Background ────────────────────────────────────────
const BRAND_FONT = "'Poppins', 'Inter', -apple-system, BlinkMacSystemFont, sans-serif"

// Black stage: masked grid, spotlight and the giant LIMITLESS word, same as the journal
function AuroraBackground({ word = 'LIMITLESS' }) {
  return (
    <div aria-hidden="true" style={{ position: 'fixed', inset: 0, overflow: 'hidden', zIndex: 0, pointerEvents: 'none', background: '#000' }}>
      <div style={{ position: 'absolute', inset: 0, backgroundImage: 'linear-gradient(rgba(255,255,255,0.035) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.035) 1px, transparent 1px)', backgroundSize: '72px 72px', WebkitMaskImage: 'radial-gradient(70% 520px at 50% 160px, #000 20%, transparent 80%)', maskImage: 'radial-gradient(70% 520px at 50% 160px, #000 20%, transparent 80%)' }} />
      <div style={{ position: 'absolute', left: '50%', top: '-280px', width: '1200px', height: '680px', marginLeft: '-600px', borderRadius: '50%', background: 'radial-gradient(closest-side, rgba(255,255,255,0.2), transparent)' }} />
      <div style={{ position: 'absolute', left: '4%', bottom: '6%', width: '380px', height: '380px', borderRadius: '50%', background: 'rgba(255,255,255,0.07)', filter: 'blur(100px)' }} />
      <div style={{ position: 'absolute', left: 0, right: 0, top: '88px', textAlign: 'center', fontFamily: BRAND_FONT, fontWeight: 800, fontSize: 'min(220px, 15.8vw)', lineHeight: 1, letterSpacing: '-0.045em', whiteSpace: 'nowrap', color: 'transparent', background: 'linear-gradient(180deg, #FFFFFF 0%, rgba(255,255,255,0.82) 42%, rgba(255,255,255,0.04) 100%)', WebkitBackgroundClip: 'text', backgroundClip: 'text', animation: 'pageFade 1s ease both' }}>{word}</div>
    </div>
  )
}

// Small frosted logo chip in the corner, plus the space the giant word needs above the card
const STAGE_WORD = 'min(220px, 15.8vw)'
function BrandMark() {
  return (
    <>
      <a href="https://limitless-journal.com" aria-label="LIMITLESS home" style={{ position: 'fixed', top: 'calc(env(safe-area-inset-top, 0px) + 20px)', left: '20px', zIndex: 3, display: 'flex', alignItems: 'center', gap: '10px', textDecoration: 'none' }}>
        <span style={{ width: '40px', height: '40px', borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'linear-gradient(160deg, rgba(255,255,255,0.26), rgba(255,255,255,0.10))', boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.45), inset 0 0 0 1px rgba(255,255,255,0.16), 0 6px 18px rgba(0,0,0,0.35)', backdropFilter: 'blur(20px)', WebkitBackdropFilter: 'blur(20px)' }}>
          <img src="/logo2.png" alt="" style={{ width: '22px', height: 'auto', display: 'block', filter: 'drop-shadow(0 1px 2px rgba(0,0,0,0.35))' }} />
        </span>
        <span style={{ fontFamily: BRAND_FONT, fontSize: '11px', fontWeight: 500, letterSpacing: '0.24em', textTransform: 'uppercase', color: 'rgba(255,255,255,0.72)' }}>Trading Journal</span>
      </a>
      <div aria-hidden="true" style={{ height: `calc(72px + ${STAGE_WORD} * 0.9)` }} />
    </>
  )
}

const GATE_CARD = { background: 'rgba(255,255,255,0.055)', border: '1px solid rgba(255,255,255,0.10)', borderRadius: '30px', padding: '36px 36px 32px', maxWidth: '440px', margin: '0 auto', backdropFilter: 'blur(28px) saturate(1.4)', WebkitBackdropFilter: 'blur(28px) saturate(1.4)', boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.12), 0 30px 60px rgba(0,0,0,0.45)' }
const GATE_BTN = { background: 'rgba(255,255,255,0.08)', border: '1px solid rgba(255,255,255,0.14)', borderRadius: '99px', color: '#fff', fontSize: '13px', fontWeight: 600, padding: '12px 28px', cursor: 'pointer', fontFamily: BRAND_FONT, minHeight: '44px' }
const GATE_ICON = { width: '56px', height: '56px', borderRadius: '50%', background: 'rgba(255,255,255,0.08)', boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.25), inset 0 0 0 1px rgba(255,255,255,0.12)', display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 20px' }
const GATE_TITLE = { fontFamily: BRAND_FONT, fontSize: '22px', fontWeight: 600, letterSpacing: '-0.02em', color: '#fff', marginBottom: '10px', lineHeight: 1.2 }
const GATE_BODY = { fontSize: '13.5px', color: 'rgba(255,255,255,0.66)', lineHeight: 1.7, marginBottom: '26px' }

function GateShell({ children }) {
  return (
    <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'center', width: '100vw', minHeight: '100vh', height: '100vh', overflowY: 'auto', background: '#000', fontFamily: "'Inter', -apple-system, BlinkMacSystemFont, sans-serif", position: 'relative' }}>
      <style dangerouslySetInnerHTML={{ __html: ANIM_CSS }} />
      <BootDone />
      <AuroraBackground />
      <div style={{ position: 'relative', zIndex: 2, textAlign: 'center', animation: 'pageFade 0.4s ease both', width: '100%', maxWidth: '480px', padding: '40px 16px' }}>
        {children}
      </div>
    </div>
  )
}

// ─── Countries ────────────────────────────────────────────────
const COUNTRIES = [
  { flag: '🇦🇫', name: 'Afghanistan',             code: '+93'   },
  { flag: '🇦🇱', name: 'Albania',                  code: '+355'  },
  { flag: '🇩🇿', name: 'Algeria',                  code: '+213'  },
  { flag: '🇦🇩', name: 'Andorra',                  code: '+376'  },
  { flag: '🇦🇴', name: 'Angola',                   code: '+244'  },
  { flag: '🇦🇬', name: 'Antigua & Barbuda',        code: '+1268' },
  { flag: '🇦🇷', name: 'Argentina',                code: '+54'   },
  { flag: '🇦🇲', name: 'Armenia',                  code: '+374'  },
  { flag: '🇦🇼', name: 'Aruba',                    code: '+297'  },
  { flag: '🇦🇺', name: 'Australia',                code: '+61'   },
  { flag: '🇦🇹', name: 'Austria',                  code: '+43'   },
  { flag: '🇦🇿', name: 'Azerbaijan',               code: '+994'  },
  { flag: '🇧🇸', name: 'Bahamas',                  code: '+1242' },
  { flag: '🇧🇭', name: 'Bahrain',                  code: '+973'  },
  { flag: '🇧🇩', name: 'Bangladesh',               code: '+880'  },
  { flag: '🇧🇧', name: 'Barbados',                 code: '+1246' },
  { flag: '🇧🇾', name: 'Belarus',                  code: '+375'  },
  { flag: '🇧🇪', name: 'Belgium',                  code: '+32'   },
  { flag: '🇧🇿', name: 'Belize',                   code: '+501'  },
  { flag: '🇧🇯', name: 'Benin',                    code: '+229'  },
  { flag: '🇧🇹', name: 'Bhutan',                   code: '+975'  },
  { flag: '🇧🇴', name: 'Bolivia',                  code: '+591'  },
  { flag: '🇧🇦', name: 'Bosnia & Herzegovina',     code: '+387'  },
  { flag: '🇧🇼', name: 'Botswana',                 code: '+267'  },
  { flag: '🇧🇷', name: 'Brazil',                   code: '+55'   },
  { flag: '🇧🇳', name: 'Brunei',                   code: '+673'  },
  { flag: '🇧🇬', name: 'Bulgaria',                 code: '+359'  },
  { flag: '🇧🇫', name: 'Burkina Faso',             code: '+226'  },
  { flag: '🇧🇮', name: 'Burundi',                  code: '+257'  },
  { flag: '🇨🇻', name: 'Cabo Verde',               code: '+238'  },
  { flag: '🇰🇭', name: 'Cambodia',                 code: '+855'  },
  { flag: '🇨🇲', name: 'Cameroon',                 code: '+237'  },
  { flag: '🇨🇦', name: 'Canada',                   code: '+1'    },
  { flag: '🇨🇫', name: 'Central African Republic', code: '+236'  },
  { flag: '🇹🇩', name: 'Chad',                     code: '+235'  },
  { flag: '🇨🇱', name: 'Chile',                    code: '+56'   },
  { flag: '🇨🇳', name: 'China',                    code: '+86'   },
  { flag: '🇨🇴', name: 'Colombia',                 code: '+57'   },
  { flag: '🇰🇲', name: 'Comoros',                  code: '+269'  },
  { flag: '🇨🇬', name: 'Congo',                    code: '+242'  },
  { flag: '🇨🇩', name: 'Congo (DR)',               code: '+243'  },
  { flag: '🇨🇷', name: 'Costa Rica',               code: '+506'  },
  { flag: '🇭🇷', name: 'Croatia',                  code: '+385'  },
  { flag: '🇨🇺', name: 'Cuba',                     code: '+53'   },
  { flag: '🇨🇾', name: 'Cyprus',                   code: '+357'  },
  { flag: '🇨🇿', name: 'Czech Republic',           code: '+420'  },
  { flag: '🇩🇰', name: 'Denmark',                  code: '+45'   },
  { flag: '🇩🇯', name: 'Djibouti',                 code: '+253'  },
  { flag: '🇩🇲', name: 'Dominica',                 code: '+1767' },
  { flag: '🇩🇴', name: 'Dominican Republic',       code: '+1809' },
  { flag: '🇪🇨', name: 'Ecuador',                  code: '+593'  },
  { flag: '🇪🇬', name: 'Egypt',                    code: '+20'   },
  { flag: '🇸🇻', name: 'El Salvador',              code: '+503'  },
  { flag: '🇬🇶', name: 'Equatorial Guinea',        code: '+240'  },
  { flag: '🇪🇷', name: 'Eritrea',                  code: '+291'  },
  { flag: '🇪🇪', name: 'Estonia',                  code: '+372'  },
  { flag: '🇸🇿', name: 'Eswatini',                 code: '+268'  },
  { flag: '🇪🇹', name: 'Ethiopia',                 code: '+251'  },
  { flag: '🇫🇯', name: 'Fiji',                     code: '+679'  },
  { flag: '🇫🇮', name: 'Finland',                  code: '+358'  },
  { flag: '🇫🇷', name: 'France',                   code: '+33'   },
  { flag: '🇬🇦', name: 'Gabon',                    code: '+241'  },
  { flag: '🇬🇲', name: 'Gambia',                   code: '+220'  },
  { flag: '🇬🇪', name: 'Georgia',                  code: '+995'  },
  { flag: '🇩🇪', name: 'Germany',                  code: '+49'   },
  { flag: '🇬🇭', name: 'Ghana',                    code: '+233'  },
  { flag: '🇬🇷', name: 'Greece',                   code: '+30'   },
  { flag: '🇬🇩', name: 'Grenada',                  code: '+1473' },
  { flag: '🇬🇹', name: 'Guatemala',                code: '+502'  },
  { flag: '🇬🇳', name: 'Guinea',                   code: '+224'  },
  { flag: '🇬🇼', name: 'Guinea-Bissau',            code: '+245'  },
  { flag: '🇬🇾', name: 'Guyana',                   code: '+592'  },
  { flag: '🇭🇹', name: 'Haiti',                    code: '+509'  },
  { flag: '🇭🇳', name: 'Honduras',                 code: '+504'  },
  { flag: '🇭🇺', name: 'Hungary',                  code: '+36'   },
  { flag: '🇮🇸', name: 'Iceland',                  code: '+354'  },
  { flag: '🇮🇳', name: 'India',                    code: '+91'   },
  { flag: '🇮🇩', name: 'Indonesia',                code: '+62'   },
  { flag: '🇮🇷', name: 'Iran',                     code: '+98'   },
  { flag: '🇮🇶', name: 'Iraq',                     code: '+964'  },
  { flag: '🇮🇪', name: 'Ireland',                  code: '+353'  },
  { flag: '🇮🇱', name: 'Israel',                   code: '+972'  },
  { flag: '🇮🇹', name: 'Italy',                    code: '+39'   },
  { flag: '🇯🇲', name: 'Jamaica',                  code: '+1876' },
  { flag: '🇯🇵', name: 'Japan',                    code: '+81'   },
  { flag: '🇯🇴', name: 'Jordan',                   code: '+962'  },
  { flag: '🇰🇿', name: 'Kazakhstan',               code: '+7'    },
  { flag: '🇰🇪', name: 'Kenya',                    code: '+254'  },
  { flag: '🇰🇮', name: 'Kiribati',                 code: '+686'  },
  { flag: '🇽🇰', name: 'Kosovo',                   code: '+383'  },
  { flag: '🇰🇼', name: 'Kuwait',                   code: '+965'  },
  { flag: '🇰🇬', name: 'Kyrgyzstan',               code: '+996'  },
  { flag: '🇱🇦', name: 'Laos',                     code: '+856'  },
  { flag: '🇱🇻', name: 'Latvia',                   code: '+371'  },
  { flag: '🇱🇧', name: 'Lebanon',                  code: '+961'  },
  { flag: '🇱🇸', name: 'Lesotho',                  code: '+266'  },
  { flag: '🇱🇷', name: 'Liberia',                  code: '+231'  },
  { flag: '🇱🇾', name: 'Libya',                    code: '+218'  },
  { flag: '🇱🇮', name: 'Liechtenstein',            code: '+423'  },
  { flag: '🇱🇹', name: 'Lithuania',                code: '+370'  },
  { flag: '🇱🇺', name: 'Luxembourg',               code: '+352'  },
  { flag: '🇲🇬', name: 'Madagascar',               code: '+261'  },
  { flag: '🇲🇼', name: 'Malawi',                   code: '+265'  },
  { flag: '🇲🇾', name: 'Malaysia',                 code: '+60'   },
  { flag: '🇲🇻', name: 'Maldives',                 code: '+960'  },
  { flag: '🇲🇱', name: 'Mali',                     code: '+223'  },
  { flag: '🇲🇹', name: 'Malta',                    code: '+356'  },
  { flag: '🇲🇭', name: 'Marshall Islands',         code: '+692'  },
  { flag: '🇲🇷', name: 'Mauritania',               code: '+222'  },
  { flag: '🇲🇺', name: 'Mauritius',                code: '+230'  },
  { flag: '🇲🇽', name: 'Mexico',                   code: '+52'   },
  { flag: '🇫🇲', name: 'Micronesia',               code: '+691'  },
  { flag: '🇲🇩', name: 'Moldova',                  code: '+373'  },
  { flag: '🇲🇨', name: 'Monaco',                   code: '+377'  },
  { flag: '🇲🇳', name: 'Mongolia',                 code: '+976'  },
  { flag: '🇲🇪', name: 'Montenegro',               code: '+382'  },
  { flag: '🇲🇦', name: 'Morocco',                  code: '+212'  },
  { flag: '🇲🇿', name: 'Mozambique',               code: '+258'  },
  { flag: '🇲🇲', name: 'Myanmar',                  code: '+95'   },
  { flag: '🇳🇦', name: 'Namibia',                  code: '+264'  },
  { flag: '🇳🇷', name: 'Nauru',                    code: '+674'  },
  { flag: '🇳🇵', name: 'Nepal',                    code: '+977'  },
  { flag: '🇳🇱', name: 'Netherlands',              code: '+31'   },
  { flag: '🇳🇿', name: 'New Zealand',              code: '+64'   },
  { flag: '🇳🇮', name: 'Nicaragua',                code: '+505'  },
  { flag: '🇳🇪', name: 'Niger',                    code: '+227'  },
  { flag: '🇳🇬', name: 'Nigeria',                  code: '+234'  },
  { flag: '🇰🇵', name: 'North Korea',              code: '+850'  },
  { flag: '🇲🇰', name: 'North Macedonia',          code: '+389'  },
  { flag: '🇳🇴', name: 'Norway',                   code: '+47'   },
  { flag: '🇴🇲', name: 'Oman',                     code: '+968'  },
  { flag: '🇵🇰', name: 'Pakistan',                 code: '+92'   },
  { flag: '🇵🇼', name: 'Palau',                    code: '+680'  },
  { flag: '🇵🇸', name: 'Palestine',                code: '+970'  },
  { flag: '🇵🇦', name: 'Panama',                   code: '+507'  },
  { flag: '🇵🇬', name: 'Papua New Guinea',         code: '+675'  },
  { flag: '🇵🇾', name: 'Paraguay',                 code: '+595'  },
  { flag: '🇵🇪', name: 'Peru',                     code: '+51'   },
  { flag: '🇵🇭', name: 'Philippines',              code: '+63'   },
  { flag: '🇵🇱', name: 'Poland',                   code: '+48'   },
  { flag: '🇵🇹', name: 'Portugal',                 code: '+351'  },
  { flag: '🇵🇷', name: 'Puerto Rico',              code: '+1787' },
  { flag: '🇶🇦', name: 'Qatar',                    code: '+974'  },
  { flag: '🇷🇴', name: 'Romania',                  code: '+40'   },
  { flag: '🇷🇺', name: 'Russia',                   code: '+7'    },
  { flag: '🇷🇼', name: 'Rwanda',                   code: '+250'  },
  { flag: '🇰🇳', name: 'Saint Kitts & Nevis',      code: '+1869' },
  { flag: '🇱🇨', name: 'Saint Lucia',              code: '+1758' },
  { flag: '🇻🇨', name: 'Saint Vincent',            code: '+1784' },
  { flag: '🇼🇸', name: 'Samoa',                    code: '+685'  },
  { flag: '🇸🇲', name: 'San Marino',               code: '+378'  },
  { flag: '🇸🇹', name: 'São Tomé & Príncipe',      code: '+239'  },
  { flag: '🇸🇦', name: 'Saudi Arabia',             code: '+966'  },
  { flag: '🇸🇳', name: 'Senegal',                  code: '+221'  },
  { flag: '🇷🇸', name: 'Serbia',                   code: '+381'  },
  { flag: '🇸🇨', name: 'Seychelles',               code: '+248'  },
  { flag: '🇸🇱', name: 'Sierra Leone',             code: '+232'  },
  { flag: '🇸🇬', name: 'Singapore',                code: '+65'   },
  { flag: '🇸🇰', name: 'Slovakia',                 code: '+421'  },
  { flag: '🇸🇮', name: 'Slovenia',                 code: '+386'  },
  { flag: '🇸🇧', name: 'Solomon Islands',          code: '+677'  },
  { flag: '🇸🇴', name: 'Somalia',                  code: '+252'  },
  { flag: '🇿🇦', name: 'South Africa',             code: '+27'   },
  { flag: '🇰🇷', name: 'South Korea',              code: '+82'   },
  { flag: '🇸🇸', name: 'South Sudan',              code: '+211'  },
  { flag: '🇪🇸', name: 'Spain',                    code: '+34'   },
  { flag: '🇱🇰', name: 'Sri Lanka',                code: '+94'   },
  { flag: '🇸🇩', name: 'Sudan',                    code: '+249'  },
  { flag: '🇸🇷', name: 'Suriname',                 code: '+597'  },
  { flag: '🇸🇪', name: 'Sweden',                   code: '+46'   },
  { flag: '🇨🇭', name: 'Switzerland',              code: '+41'   },
  { flag: '🇸🇾', name: 'Syria',                    code: '+963'  },
  { flag: '🇹🇼', name: 'Taiwan',                   code: '+886'  },
  { flag: '🇹🇯', name: 'Tajikistan',               code: '+992'  },
  { flag: '🇹🇿', name: 'Tanzania',                 code: '+255'  },
  { flag: '🇹🇭', name: 'Thailand',                 code: '+66'   },
  { flag: '🇹🇱', name: 'Timor-Leste',              code: '+670'  },
  { flag: '🇹🇬', name: 'Togo',                     code: '+228'  },
  { flag: '🇹🇴', name: 'Tonga',                    code: '+676'  },
  { flag: '🇹🇹', name: 'Trinidad & Tobago',        code: '+1868' },
  { flag: '🇹🇳', name: 'Tunisia',                  code: '+216'  },
  { flag: '🇹🇷', name: 'Turkey',                   code: '+90'   },
  { flag: '🇹🇲', name: 'Turkmenistan',             code: '+993'  },
  { flag: '🇹🇻', name: 'Tuvalu',                   code: '+688'  },
  { flag: '🇺🇬', name: 'Uganda',                   code: '+256'  },
  { flag: '🇺🇦', name: 'Ukraine',                  code: '+380'  },
  { flag: '🇦🇪', name: 'United Arab Emirates',     code: '+971'  },
  { flag: '🇬🇧', name: 'United Kingdom',           code: '+44'   },
  { flag: '🇺🇸', name: 'United States',            code: '+1'    },
  { flag: '🇺🇾', name: 'Uruguay',                  code: '+598'  },
  { flag: '🇺🇿', name: 'Uzbekistan',               code: '+998'  },
  { flag: '🇻🇺', name: 'Vanuatu',                  code: '+678'  },
  { flag: '🇻🇦', name: 'Vatican City',             code: '+379'  },
  { flag: '🇻🇪', name: 'Venezuela',                code: '+58'   },
  { flag: '🇻🇳', name: 'Vietnam',                  code: '+84'   },
  { flag: '🇾🇪', name: 'Yemen',                    code: '+967'  },
  { flag: '🇿🇲', name: 'Zambia',                   code: '+260'  },
  { flag: '🇿🇼', name: 'Zimbabwe',                 code: '+263'  },
]

const DEFAULT_COUNTRY = COUNTRIES.find(c => c.name === 'United States')

// ─── Auth Page ────────────────────────────────────────────────
// Fire-and-forget admin notification when a new account is created.
function notifySignup({ firstName, lastName, email, phone }) {
  try {
    fetch('/api/notify-signup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: [firstName, lastName].filter(Boolean).join(' '), email, phone, marketFocus: '' }),
    }).catch(() => {})
  } catch { /* ignore */ }
}

// Fire-and-forget "you're on the waitlist" email to a brand-new signup while
// the beta is closed. Mirrors notifySignup — best-effort, never blocks signup.
function notifyWaitlist({ firstName, email }) {
  try {
    fetch('/api/notify-waitlist', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ firstName, email }),
    }).catch(() => {})
  } catch { /* ignore */ }
}

// Invites are checked and used through database functions (the invites table itself is
// admin only). Until those functions exist, fall back to the old direct reads.
const missingFn = (error) => !!error && (error.code === 'PGRST202' || /could not find the function/i.test(error.message || ''))
async function inviteValid(code) {
  const { data, error } = await supabase.rpc('invite_valid', { p_code: code })
  if (!missingFn(error)) return !error && data === true
  const { data: inv } = await supabase.from('invites').select('code,used_at').eq('code', code).maybeSingle()
  return !!inv && !inv.used_at
}
async function claimInvite(code, userId) {
  const { data, error } = await supabase.rpc('claim_invite', { p_code: code })
  if (!missingFn(error)) return !error && data === true
  const { data: inv } = await supabase.from('invites').select('code,used_at').eq('code', code).maybeSingle()
  if (!inv || inv.used_at) return false
  await supabase.from('profiles').update({ status: 'approved' }).eq('id', userId)
  await supabase.from('invites').update({ used_at: new Date().toISOString(), used_by: userId }).eq('code', code).is('used_at', null)
  return true
}

function AuthPage({ onAuth }) {
  const [tab, setTab]           = useState(() => { try { return new URLSearchParams(window.location.search).get('login') ? 'login' : 'signup' } catch { return 'signup' } })
  const [view, setView]         = useState('auth') // 'auth' | 'forgot'
  const [email, setEmail]       = useState('')
  const [password, setPassword] = useState('')
  const [firstName, setFirstName] = useState('')
  const [lastName, setLastName]   = useState('')
  const [country, setCountry]     = useState(DEFAULT_COUNTRY)
  const [phoneNum, setPhoneNum]   = useState('')
  const [error, setError]       = useState('')
  const [message, setMessage]   = useState('')
  const [loading, setLoading]   = useState(false)
  const [inviteCode, setInviteCode] = useState(null)
  const [inviteValid, setInviteValid] = useState(null) // null | true | false
  // Beta-closed: null | 'instant' (session created) | 'confirm' (email confirm needed)
  const [waitlisted, setWaitlisted] = useState(null)
  const [showPw, setShowPw] = useState(false)

  // Detect ?invite=XXX in URL and validate it
  useEffect(() => {
    if (typeof window === 'undefined') return
    const params = new URLSearchParams(window.location.search)
    const code = params.get('invite')
    if (!code) return
    setInviteCode(code)
    ;(async () => {
      try {
        setInviteValid(await inviteValid(code))
      } catch { setInviteValid(false) }
    })()
  }, [])

  const goForgot = () => { setView('forgot'); setError(''); setMessage('') }
  const goAuth   = () => { setView('auth');   setError(''); setMessage('') }

  const submitForgot = async () => {
    setError('')
    setMessage('')
    if (!email.trim()) { setError('Enter your email'); return }
    setLoading(true)
    try {
      const { error } = await supabase.auth.resetPasswordForEmail(email, {
        redirectTo: 'https://app.limitless-journal.com',
      })
      if (error) throw error
      setMessage('Check your email for a password reset link')
    } catch (e) {
      setError(e.message)
    } finally {
      setLoading(false)
    }
  }
  const onForgotKey = (e) => { if (e.key === 'Enter') submitForgot() }

  const submit = async () => {
    setError('')
    setMessage('')
    setLoading(true)
    try {
      if (tab === 'login') {
        const { data, error } = await supabase.auth.signInWithPassword({ email, password })
        if (error) throw error
        onAuth(data.session)
      } else {
        if (String(password || '').length < 8) throw new Error('Use at least 8 characters for your password.')
        // Re-validate invite at submit time (anti-stale)
        let autoApprove = false
        if (inviteCode) {
          autoApprove = await inviteValid(inviteCode)
        }
        // Beta closed → new signups go on the waitlist (no access), unless they
        // arrived through a valid invite link (those still auto-approve).
        const goWaitlist = BETA_CLOSED && !autoApprove
        const { data, error } = await supabase.auth.signUp({ email, password })
        if (error) throw error
        const phone = phoneNum ? `${country.code} ${phoneNum}` : null
        // Notify the admin a new account was created (works for both confirm paths).
        notifySignup({ firstName, lastName, email, phone })
        // Let the user know they're on the waitlist instead of the pending email.
        if (goWaitlist) notifyWaitlist({ firstName, email })
        if (data.session) {
          const userId = data.session.user.id
          await supabase.from('profiles').upsert({
            id: userId,
            first_name: firstName || null,
            last_name:  lastName  || null,
            phone:      phone,
            ...(goWaitlist ? { status: 'waitlist' } : {}),
          }, { onConflict: 'id' })
          if (autoApprove) await claimInvite(inviteCode, userId)
          if (goWaitlist) {
            // Don't sign them into the app — show the waitlist screen instead.
            setWaitlisted('instant')
          } else {
            onAuth(data.session)
          }
        } else {
          // Email confirm required — defer invite / waitlist to first login
          if (autoApprove) {
            try { localStorage.setItem('pending_invite', inviteCode) } catch {}
          }
          if (goWaitlist) {
            try { localStorage.setItem('pending_waitlist', '1') } catch {}
            setWaitlisted('confirm')
            return
          }
          setMessage('Account created. Check your email to confirm, then sign in.')
          setTab('login')
        }
      }
    } catch (e) {
      // Never confirm whether an email already has an account
      const msg = String(e?.message || '')
      if (/already (been )?registered|already exists/i.test(msg)) setError('We could not create an account with that email. If you already have one, sign in or reset your password.')
      else if (/invalid login credentials/i.test(msg)) setError('Email or password is not right.')
      else setError(msg || 'Something went wrong. Try again.')
    } finally {
      setLoading(false)
    }
  }

  const onKey = (e) => { if (e.key === 'Enter') submit() }

  // Beta closed: after a fresh signup, replace the auth card with the waitlist screen.
  if (waitlisted) {
    return (
      <WaitlistScreen
        pendingConfirm={waitlisted === 'confirm'}
        onBack={() => { setWaitlisted(null); setTab('login'); setError(''); setMessage('') }}
      />
    )
  }

  const switchTab = (t) => { setTab(t); setError(''); setMessage(''); setShowPw(false) }
  const isLogin = tab === 'login'

  const Notice = ({ kind, children }) => (
    <div className={'la-note ' + (kind === 'err' ? 'la-note-err' : kind === 'ok' ? 'la-note-ok' : '')} role={kind === 'err' ? 'alert' : 'status'}>{children}</div>
  )

  return (
    <div className="la-root">
      <style dangerouslySetInnerHTML={{ __html: ANIM_CSS + AUTH_CSS }} />
      <BootDone />
      <LiveBeacon page={isLogin ? 'login' : 'signup'} />
      <div className="la-bg" aria-hidden="true"><div className="la-beam" /><div className="la-grid" /></div>

      <a href="https://limitless-journal.com" className="la-home" aria-label="LIMITLESS home">
        <span className="la-chip"><img src="/logo2.png" alt="" /></span>
        <span className="la-word">LIMITLESS</span>
      </a>

      <main className="la-wrap auth-outer">
        {/* Left: what you get (desktop only) */}
        <section className="la-pitch" aria-hidden="true">
          <span className="la-eyebrow">The trading journal</span>
          <h1 className="la-h1">Trade with<br /><span>a memory.</span></h1>
          <p className="la-lead">Every trade, the why behind it, and what it cost you. In one place, on every device.</p>
          <ul className="la-list">
            {['Log a trade in seconds', 'Insights that find your leaks', 'P&L calendar and trading plan'].map((t) => (
              <li key={t}><span className="la-tick"><Check size={12} strokeWidth={3} /></span>{t}</li>
            ))}
          </ul>
        </section>

        {/* Right: the form */}
        <section className="la-card" aria-label={view === 'forgot' ? 'Reset password' : isLogin ? 'Sign in' : 'Create account'}>
          {view === 'forgot' ? (
            <>
              <h2 className="la-h2">Reset your password</h2>
              <p className="la-sub">Enter your email and we'll send you a reset link.</p>
              {message && <Notice kind="ok">{message}</Notice>}
              {error && <Notice kind="err">{error}</Notice>}
              <label className="la-field"><span>Email</span>
                <input className="la-input" type="email" placeholder="you@example.com" value={email} onChange={e => setEmail(e.target.value)} onKeyDown={onForgotKey} autoComplete="email" autoFocus />
              </label>
              <button type="button" className="la-btn" onClick={submitForgot} disabled={loading}>{loading ? 'Sending…' : 'Send reset link'}{!loading && <ArrowRight size={16} />}</button>
              <p className="la-switch"><button type="button" onClick={goAuth}>Back to sign in</button></p>
            </>
          ) : (
            <>
              <div className="la-seg" role="tablist" aria-label="Account">
                <span className="la-seg-pill" style={{ transform: isLogin ? 'translateX(0)' : 'translateX(100%)' }} />
                <button type="button" role="tab" aria-selected={isLogin} className={isLogin ? 'on' : ''} onClick={() => switchTab('login')}>Sign in</button>
                <button type="button" role="tab" aria-selected={!isLogin} className={!isLogin ? 'on' : ''} onClick={() => switchTab('signup')}>Create account</button>
              </div>

              <h2 className="la-h2">{isLogin ? 'Welcome back' : 'Create your account'}</h2>
              <p className="la-sub">{isLogin ? 'Sign in to your journal.' : 'Start journaling in under a minute.'}</p>

              {message && <Notice kind="ok">{message}</Notice>}
              {error && <Notice kind="err">{error}</Notice>}

              {/* Came from the site's checkout: say what happens next */}
              {hasPendingPlan() && (
                <Notice>
                  <b>LIMITLESS Lite, $15 a month</b><br />
                  {isLogin ? 'Sign in and you go straight to secure checkout by Stripe.' : 'Step 1 of 2: create your account. Next is secure checkout by Stripe.'}
                </Notice>
              )}

              {!isLogin && inviteCode && inviteValid !== null && (
                <Notice kind={inviteValid ? 'ok' : 'err'}>{inviteValid ? `Invite ${inviteCode} applied. You're approved on signup.` : `Invite ${inviteCode} is invalid or already used.`}</Notice>
              )}

              {!isLogin && (
                <>
                  <div className="la-row2">
                    <label className="la-field"><span>First name</span>
                      <input className="la-input" type="text" placeholder="Johnny" value={firstName} onChange={e => setFirstName(e.target.value)} onKeyDown={onKey} autoComplete="given-name" />
                    </label>
                    <label className="la-field"><span>Last name</span>
                      <input className="la-input" type="text" placeholder="Smith" value={lastName} onChange={e => setLastName(e.target.value)} onKeyDown={onKey} autoComplete="family-name" />
                    </label>
                  </div>
                  <label className="la-field"><span>Phone <em>optional</em></span>
                    <div className="la-phone">
                      <select aria-label="Country code" value={country.name} onChange={e => setCountry(COUNTRIES.find(c => c.name === e.target.value))}>
                        {COUNTRIES.map(c => <option key={c.name} value={c.name}>{c.name} {c.code}</option>)}
                      </select>
                      <span className="la-cc">{country.code}</span>
                      <input type="tel" placeholder="555 1234" value={phoneNum} onChange={e => setPhoneNum(e.target.value)} onKeyDown={onKey} autoComplete="tel-national" />
                    </div>
                  </label>
                </>
              )}

              <label className="la-field"><span>Email</span>
                <input className="la-input" type="email" placeholder="you@example.com" value={email} onChange={e => setEmail(e.target.value)} onKeyDown={onKey} autoComplete="email" />
              </label>

              <label className="la-field"><span>Password{isLogin && <button type="button" className="la-forgot" onClick={goForgot}>Forgot password?</button>}</span>
                <div className="la-pw">
                  <input className="la-input" type={showPw ? 'text' : 'password'} placeholder={isLogin ? 'Your password' : 'At least 6 characters'} value={password} onChange={e => setPassword(e.target.value)} onKeyDown={onKey} autoComplete={isLogin ? 'current-password' : 'new-password'} />
                  <button type="button" className="la-eye" aria-label={showPw ? 'Hide password' : 'Show password'} onClick={() => setShowPw(!showPw)}>{showPw ? <EyeOff size={17} /> : <Eye size={17} />}</button>
                </div>
              </label>

              <button type="button" className="la-btn" onClick={submit} disabled={loading}>
                {loading ? (isLogin ? 'Signing in…' : 'Creating account…') : isLogin ? 'Sign in' : 'Create account'}{!loading && <ArrowRight size={16} />}
              </button>

              <p className="la-switch">
                {isLogin ? <>New to LIMITLESS? <button type="button" onClick={() => switchTab('signup')}>Create an account</button></> : <>Already have an account? <button type="button" onClick={() => switchTab('login')}>Sign in</button></>}
              </p>
              {!isLogin && <p className="la-legal">By creating an account you agree to the <a href="https://limitless-journal.com/terms" target="_blank" rel="noreferrer">Terms</a> and <a href="https://limitless-journal.com/privacy" target="_blank" rel="noreferrer">Privacy Policy</a>.</p>}
            </>
          )}
        </section>
      </main>
    </div>
  )
}

const AUTH_CSS = `
.la-root { position: fixed; inset: 0; overflow-y: auto; background: #000; color: #fff; text-align: left; font-family: 'Inter', -apple-system, BlinkMacSystemFont, sans-serif; -webkit-font-smoothing: antialiased; }
.la-bg { position: fixed; inset: 0; pointer-events: none; }
.la-beam { position: absolute; inset: 0; background: radial-gradient(70% 50% at 50% -10%, rgba(255,255,255,.16), rgba(255,255,255,.03) 55%, transparent 75%); }
.la-grid { position: absolute; inset: 0; background-image: linear-gradient(rgba(255,255,255,.035) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,.035) 1px, transparent 1px); background-size: 56px 56px; -webkit-mask-image: radial-gradient(80% 60% at 50% 30%, #000 20%, transparent 80%); mask-image: radial-gradient(80% 60% at 50% 30%, #000 20%, transparent 80%); }
.la-home { position: absolute; z-index: 3; top: calc(env(safe-area-inset-top, 0px) + 22px); left: 24px; display: flex; align-items: center; gap: 12px; text-decoration: none; }
.la-chip { width: 40px; height: 40px; border-radius: 50%; display: flex; align-items: center; justify-content: center; background: linear-gradient(160deg, rgba(255,255,255,.24), rgba(255,255,255,.08)); box-shadow: inset 0 1px 0 rgba(255,255,255,.4), inset 0 0 0 1px rgba(255,255,255,.14); }
.la-chip img { width: 22px; display: block; }
.la-word { font-family: 'Poppins', 'Inter', sans-serif; font-weight: 600; font-size: 12px; letter-spacing: .32em; color: rgba(255,255,255,.85); }
.la-wrap { position: relative; z-index: 2; min-height: 100%; max-width: 1080px; margin: 0 auto; padding: 110px 24px 48px; display: grid; grid-template-columns: 1fr 440px; gap: 72px; align-items: center; }
.la-eyebrow { display: block; font-size: 12px; font-weight: 600; letter-spacing: .24em; text-transform: uppercase; color: rgba(255,255,255,.5); margin-bottom: 20px; }
.la-root .la-h1 { text-align: left; margin: 0; font-family: 'Poppins', 'Inter', sans-serif; font-weight: 600; font-size: 64px; line-height: 1; letter-spacing: -.045em; color: #fff; }
.la-h1 span { color: rgba(255,255,255,.45); }
.la-root .la-lead { text-align: left; margin: 22px 0 0; max-width: 420px; font-size: 17px; line-height: 1.55; color: rgba(255,255,255,.6); }
.la-list { list-style: none; margin: 30px 0 0; padding: 0; display: grid; gap: 14px; }
.la-list li { display: flex; align-items: center; gap: 12px; font-size: 15px; font-weight: 500; color: rgba(255,255,255,.85); }
.la-tick { width: 24px; height: 24px; border-radius: 50%; background: #fff; color: #000; display: flex; align-items: center; justify-content: center; box-shadow: 0 0 18px rgba(255,255,255,.3); flex-shrink: 0; }
.la-card { position: relative; padding: 30px 30px 26px; border-radius: 28px; background: linear-gradient(160deg, rgba(255,255,255,.085), rgba(255,255,255,.025)); box-shadow: inset 0 1px 0 rgba(255,255,255,.14), inset 0 0 0 1px rgba(255,255,255,.08), 0 40px 100px rgba(0,0,0,.6); backdrop-filter: blur(24px); -webkit-backdrop-filter: blur(24px); }
.la-seg { position: relative; display: grid; grid-template-columns: 1fr 1fr; padding: 4px; border-radius: 999px; background: rgba(255,255,255,.06); box-shadow: inset 0 0 0 1px rgba(255,255,255,.07); margin-bottom: 26px; }
.la-seg-pill { position: absolute; top: 4px; bottom: 4px; left: 4px; width: calc(50% - 4px); border-radius: 999px; background: #fff; box-shadow: 0 4px 16px rgba(0,0,0,.35); transition: transform .28s cubic-bezier(.2,.8,.2,1); }
.la-seg button { position: relative; z-index: 1; height: 40px; border: 0; background: none; border-radius: 999px; font: 600 14px 'Inter', sans-serif; color: rgba(255,255,255,.6); cursor: pointer; transition: color .2s; }
.la-seg button.on { color: #000; }
.la-root .la-h2 { margin: 0; font-family: 'Poppins', 'Inter', sans-serif; font-weight: 600; font-size: 26px; letter-spacing: -.03em; color: #fff; -webkit-text-fill-color: #fff; background: none; text-align: left; }
.la-root .la-sub { text-align: left; }
.la-sub { margin: 6px 0 22px; font-size: 14px; color: rgba(255,255,255,.55); }
.la-note { margin: 0 0 16px; padding: 12px 14px; border-radius: 14px; font-size: 13px; line-height: 1.5; color: rgba(255,255,255,.75); background: rgba(255,255,255,.05); box-shadow: inset 0 0 0 1px rgba(255,255,255,.1); }
.la-note b { color: #fff; font-weight: 600; }
.la-note-ok { color: #c9f5c2; background: rgba(170,255,160,.06); box-shadow: inset 0 0 0 1px rgba(170,255,160,.2); }
.la-note-err { color: #ffb4b4; background: rgba(255,120,120,.07); box-shadow: inset 0 0 0 1px rgba(255,120,120,.22); }
.la-row2 { display: grid; grid-template-columns: minmax(0,1fr) minmax(0,1fr); gap: 12px; }
.la-field { display: flex; flex-direction: column; gap: 8px; margin-bottom: 16px; }
.la-field > span { display: flex; justify-content: space-between; align-items: baseline; font-size: 13px; font-weight: 500; color: rgba(255,255,255,.75); }
.la-field > span em { font-style: normal; font-weight: 400; color: rgba(255,255,255,.35); margin-left: 6px; margin-right: auto; }
.la-input, .la-phone { width: 100%; height: 50px; border-radius: 14px; background: rgba(255,255,255,.05); border: 1px solid rgba(255,255,255,.1); color: #fff; font: 400 15px 'Inter', sans-serif; transition: border-color .15s, background .15s, box-shadow .15s; box-sizing: border-box; }
.la-input { padding: 0 16px; outline: none; min-width: 0; }
.la-card, .la-field { min-width: 0; }
.la-input::placeholder, .la-phone input::placeholder { color: rgba(255,255,255,.3); }
.la-input:focus, .la-phone:focus-within { border-color: rgba(255,255,255,.5); background: rgba(255,255,255,.07); box-shadow: 0 0 0 4px rgba(255,255,255,.07); }
.la-phone { display: flex; align-items: center; overflow: hidden; position: relative; }
.la-phone select { position: absolute; left: 0; top: 0; width: 76px; height: 100%; opacity: 0; cursor: pointer; }
.la-cc { width: 76px; flex-shrink: 0; height: 100%; display: flex; align-items: center; justify-content: center; border-right: 1px solid rgba(255,255,255,.1); color: rgba(255,255,255,.8); font-size: 15px; pointer-events: none; }
.la-cc::after { content: ''; margin-left: 6px; border: 4px solid transparent; border-top-color: rgba(255,255,255,.5); transform: translateY(2px); }
.la-phone input { flex: 1; min-width: 0; height: 100%; padding: 0 16px; border: 0; background: none; color: #fff; font: inherit; outline: none; }
.la-pw { position: relative; }
.la-pw .la-input { padding-right: 50px; }
.la-eye { position: absolute; right: 6px; top: 50%; transform: translateY(-50%); width: 40px; height: 40px; border: 0; border-radius: 10px; background: none; color: rgba(255,255,255,.5); cursor: pointer; display: flex; align-items: center; justify-content: center; }
.la-eye:hover { color: #fff; }
.la-forgot { border: 0; background: none; padding: 0; color: rgba(255,255,255,.5); font: 500 13px 'Inter', sans-serif; cursor: pointer; }
.la-forgot:hover { color: #fff; }
.la-btn { width: 100%; height: 52px; margin-top: 6px; border: 0; border-radius: 999px; background: #fff; color: #000; font: 600 15px 'Inter', sans-serif; display: flex; align-items: center; justify-content: center; gap: 8px; cursor: pointer; box-shadow: 0 0 40px rgba(255,255,255,.18), 0 10px 30px rgba(0,0,0,.4); transition: transform .15s, box-shadow .15s, opacity .15s; }
.la-btn:hover { transform: translateY(-1px); box-shadow: 0 0 56px rgba(255,255,255,.26), 0 12px 34px rgba(0,0,0,.45); }
.la-btn:disabled { opacity: .6; cursor: default; transform: none; }
.la-switch { margin: 20px 0 0; text-align: center; font-size: 14px; color: rgba(255,255,255,.5); }
.la-switch button { border: 0; background: none; padding: 0; color: #fff; font: 600 14px 'Inter', sans-serif; cursor: pointer; text-decoration: underline; text-underline-offset: 3px; text-decoration-color: rgba(255,255,255,.3); }
.la-legal { margin: 14px 0 0; text-align: center; font-size: 12px; line-height: 1.5; color: rgba(255,255,255,.35); }
.la-legal a { color: rgba(255,255,255,.6); }
@media (max-width: 900px) {
  .la-wrap { grid-template-columns: minmax(0,1fr); gap: 0; max-width: 460px; padding: 92px 18px 40px; align-items: start; }
  .la-pitch { display: none; }
  .la-card { padding: 24px 20px 22px; border-radius: 24px; }
  .la-h2 { font-size: 24px; }
  .la-input, .la-phone { font-size: 16px; }
}
`

// ─── PnlTooltip ───────────────────────────────────────────────
function PnlTooltip({ active, payload, label: day }) {
  const uiV2 = useUIV2()
  if (!active || !payload?.length) return null
  const val = payload[0].value
  return (
    <div style={uiV2
      ? { background: 'rgba(12,12,12,0.72)', border: '1px solid rgba(255,255,255,0.09)', borderRadius: '10px', padding: '10px 14px', backdropFilter: 'blur(12px)', WebkitBackdropFilter: 'blur(12px)', boxShadow: '0 8px 24px rgba(0,0,0,0.5)' }
      : { background: '#0d0d0d', border: '1px solid #222', borderRadius: '10px', padding: '10px 14px' }}>
      <div style={{ fontSize: '10px', color: '#666', letterSpacing: '0.08em', textTransform: 'uppercase', marginBottom: '4px' }}>{day}</div>
      <div style={{ fontSize: '15px', fontWeight: '700', color: val >= 0 ? '#aaffa0' : '#ff8080' }}>
        {val >= 0 ? '+' : '−'}${Math.abs(val)?.toLocaleString()}
      </div>
    </div>
  )
}

// ─── Calendar Heatmap ─────────────────────────────────────────
function CalendarHeatmap({ trades, viewDate, onPrev, onNext }) {
  const [popupDay, setPopupDay] = useState(null)
  const DOW         = ['S', 'M', 'T', 'W', 'T', 'F', 'S']
  const year        = viewDate.getFullYear()
  const month       = viewDate.getMonth()
  const firstDow    = new Date(year, month, 1).getDay()
  const daysInMonth = new Date(year, month + 1, 0).getDate()
  const monthLabel  = viewDate.toLocaleDateString('en-US', { month: 'long', year: 'numeric' })

  // build calRaw with trade arrays per day
  const calRaw = {}
  for (const t of trades) {
    const d = new Date(t.trade_date + 'T00:00:00')
    if (d.getMonth() !== month || d.getFullYear() !== year) continue
    const day = d.getDate()
    if (!calRaw[day]) calRaw[day] = { pnl: 0, list: [] }
    calRaw[day].pnl += (t.pnl || 0)
    calRaw[day].list.push(t)
  }

  const cells = Array(firstDow).fill(null)
  for (let d = 1; d <= daysInMonth; d++) cells.push(d)
  while (cells.length % 7 !== 0) cells.push(null)

  const dayTrades = popupDay ? (calRaw[popupDay]?.list || []) : []

  const navBtn = (onClick, label) => (
    <button onClick={onClick} style={{ background: 'transparent', border: 'none', color: '#555', cursor: 'pointer', fontSize: '18px', padding: '2px 8px', fontFamily: 'inherit', lineHeight: 1, transition: 'color 0.15s' }}
      onMouseEnter={e => { e.currentTarget.style.color = '#aaa' }}
      onMouseLeave={e => { e.currentTarget.style.color = '#555' }}
    >{label}</button>
  )

  return (
    <div>
      {/* Month nav */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '14px' }}>
        {navBtn(onPrev, '‹')}
        <div style={{ ...lbl, color: '#999', margin: 0 }}>{monthLabel}</div>
        {navBtn(onNext, '›')}
      </div>

      {/* Month summary */}
      {(() => {
        const vals = Object.values(calRaw)
        if (!vals.length) return null
        const total = vals.reduce((a, d) => a + d.pnl, 0)
        const green = vals.filter(d => d.pnl > 0).length, red = vals.filter(d => d.pnl < 0).length
        return (
          <div style={{ display: 'flex', justifyContent: 'center', gap: '14px', fontSize: '11px', color: 'var(--text-lo)', marginTop: '-6px', marginBottom: '14px', flexWrap: 'wrap' }}>
            <span style={{ color: total >= 0 ? '#aaffa0' : '#ff8080', fontWeight: 700 }}>{total >= 0 ? '+' : '−'}${Math.abs(Math.round(total)).toLocaleString()}</span>
            <span>{green} green</span>
            <span>{red} red</span>
          </div>
        )
      })()}

      <div className="cal-grid" style={{ marginBottom: '6px' }}>
        {DOW.map((d, i) => (
          <div key={i} style={{ textAlign: 'center', fontSize: '10px', color: 'var(--text-dim)', fontWeight: '600', letterSpacing: '0.06em' }}>{d}</div>
        ))}
      </div>

      <div className="cal-grid">
        {cells.map((day, i) => {
          if (!day) return <div key={i} />
          const d     = calRaw[day]
          const hasT  = d?.list.length > 0
          const isPos = hasT && d.pnl > 0
          const isNeg = hasT && d.pnl < 0
          const bg    = isPos ? 'rgba(170,255,160,0.10)' : isNeg ? 'rgba(255,128,128,0.10)' : hasT ? 'rgba(255,255,255,0.05)' : 'rgba(255,255,255,0.02)'
          const tc    = isPos ? '#aaffa0' : isNeg ? '#ff8080' : 'var(--text-md)'
          const now   = new Date()
          const isToday = now.getFullYear() === year && now.getMonth() === month && now.getDate() === day
          const abs   = Math.abs(d?.pnl || 0)
          const amt   = abs >= 1000 ? `${(abs / 1000).toFixed(abs >= 10000 ? 0 : 1).replace(/\.0$/, '')}k` : `${Math.round(abs)}`
          return (
            <div
              key={i}
              onClick={() => hasT && setPopupDay(day)}
              className={'cal-cell' + (hasT ? ' cal-day-active' : '') + (isToday ? ' today' : '')}
              title={hasT ? `${d.list.length} trade${d.list.length !== 1 ? 's' : ''}` : undefined}
              style={{ background: bg, cursor: hasT ? 'pointer' : 'default' }}
            >
              <span className="cal-d">{day}</span>
              {hasT && <span className="cal-v" style={{ color: tc }}>{d.pnl > 0 ? '+' : d.pnl < 0 ? '−' : ''}${amt}</span>}
            </div>
          )
        })}
      </div>

      {/* Day popup */}
      {popupDay && (
        <div
          className="modal-overlay"
          style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.72)', zIndex: 200, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '20px' }}
          onClick={() => setPopupDay(null)}
        >
          <div
            className="modal-inner"
            style={{ background: '#0d0d0d', border: '1px solid #222', borderRadius: '16px', padding: '24px', width: 'min(460px, 100%)', maxHeight: '70vh', overflowY: 'auto', boxShadow: '0 24px 80px rgba(0,0,0,0.85)', animation: 'modalIn 0.2s ease both' }}
            onClick={e => e.stopPropagation()}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '18px' }}>
              <div>
                <div style={{ ...lbl, marginBottom: '4px', color: '#555' }}>{monthLabel}</div>
                <div style={{ fontSize: '18px', fontWeight: '700', color: '#fff', letterSpacing: '-0.5px' }}>
                  {viewDate.toLocaleDateString('en-US', { month: 'long' })} {popupDay}
                </div>
              </div>
              <button onClick={() => setPopupDay(null)} style={{ background: 'transparent', border: 'none', color: '#555', cursor: 'pointer', fontSize: '20px', lineHeight: 1, padding: '4px' }}>✕</button>
            </div>
            {dayTrades.length === 0 ? (
              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '8px', padding: '24px 0', textAlign: 'center' }}>
                <BookOpen size={24} color="#333" />
                <div style={{ fontSize: '13px', fontWeight: '600', color: '#555' }}>No trades this day</div>
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                {dayTrades.map(t => (
                  <div key={t.id} style={{ background: '#111', border: '1px solid #1c1c1c', borderRadius: '10px', padding: '14px 16px' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <span style={{ fontWeight: '700', fontSize: '14px' }}>{t.symbol}</span>
                        <span style={badge(t.direction === 'Long')}>{t.direction}</span>
                      </div>
                      <span style={{ fontWeight: '700', fontSize: '14px', color: (t.pnl || 0) >= 0 ? '#aaffa0' : '#ff8080' }}>
                        {(t.pnl || 0) >= 0 ? `+$${Math.round(t.pnl)}` : `−$${Math.abs(Math.round(t.pnl))}`}
                      </span>
                    </div>
                    <div style={{ display: 'flex', gap: '14px', fontSize: '11px', color: '#666', flexWrap: 'wrap' }}>
                      {t.session && <span>{t.session}</span>}
                      {t.rr != null && <span>R:R {Number(t.rr).toFixed(1)}</span>}
                      {t.emotional_state && <span>{t.emotional_state}</span>}
                      {t.followed_plan && (
                        <span style={{ color: t.followed_plan === 'YES' ? '#aaffa0' : t.followed_plan === 'NO' ? '#ff8080' : '#ffd080' }}>
                          Plan: {t.followed_plan}
                        </span>
                      )}
                    </div>
                    {t.notes && <div style={{ fontSize: '12px', color: '#888', marginTop: '8px', lineHeight: 1.6 }}>{t.notes}</div>}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

// ─── Pending Screen ───────────────────────────────────────────
// ─── Set New Password (after clicking reset link) ─────────────
function SetNewPasswordPage({ onDone }) {
  const [pw1, setPw1]       = useState('')
  const [pw2, setPw2]       = useState('')
  const [error, setError]   = useState('')
  const [message, setMessage] = useState('')
  const [loading, setLoading] = useState(false)

  const submit = async () => {
    setError(''); setMessage('')
    if (pw1.length < 6) { setError('Password must be at least 6 characters'); return }
    if (pw1 !== pw2)    { setError('Passwords do not match'); return }
    setLoading(true)
    try {
      const { error } = await supabase.auth.updateUser({ password: pw1 })
      if (error) throw error
      setMessage('Password updated! Redirecting…')
      setTimeout(() => { onDone?.() }, 1200)
    } catch (e) {
      setError(e.message)
    } finally {
      setLoading(false)
    }
  }
  const onKey = (e) => { if (e.key === 'Enter') submit() }

  return (
    <div style={{
      display: 'flex', alignItems: 'flex-start', justifyContent: 'center',
      width: '100vw', height: '100vh',
      background: '#000', fontFamily: "'Inter', -apple-system, BlinkMacSystemFont, sans-serif",
      position: 'relative', overflowY: 'auto',
    }}>
      <style dangerouslySetInnerHTML={{ __html: ANIM_CSS }} />
      <BootDone />
      <AuroraBackground theme="white" />

      <div className="auth-outer" style={{ position: 'relative', zIndex: 2, width: '380px', margin: '40px auto' }}>
        {/* Logo */}
        <BrandMark />

        {/* Card */}
        <div style={{ ...card, padding: '0', overflow: 'hidden' }}>
          <div className="auth-form-inner" style={{ padding: '28px 28px 24px' }}>
            <div style={{ marginBottom: '18px' }}>
              <div style={{ fontSize: '17px', fontWeight: '700', letterSpacing: '-0.3px', color: '#fff', marginBottom: '6px' }}>Set New Password</div>
              <div style={{ fontSize: '12px', color: '#777', lineHeight: 1.5 }}>Enter and confirm your new password.</div>
            </div>

            {message && (
              <div style={{ background: 'rgba(170,255,160,0.05)', border: '1px solid rgba(170,255,160,0.15)', borderRadius: '8px', padding: '10px 14px', fontSize: '12px', color: '#aaffa0', marginBottom: '18px', lineHeight: 1.5 }}>
                {message}
              </div>
            )}
            {error && (
              <div style={{ background: 'rgba(255,128,128,0.05)', border: '1px solid rgba(255,128,128,0.15)', borderRadius: '8px', padding: '10px 14px', fontSize: '12px', color: '#ff8080', marginBottom: '18px', lineHeight: 1.5 }}>
                {error}
              </div>
            )}

            <div className="auth-field" style={{ marginBottom: '14px' }}>
              <div style={{ ...lbl, marginBottom: '7px', color: '#999' }}>New Password</div>
              <input
                type="password"
                placeholder="••••••••"
                value={pw1}
                onChange={e => setPw1(e.target.value)}
                onKeyDown={onKey}
                style={inp}
                autoComplete="new-password"
              />
            </div>
            <div className="auth-field" style={{ marginBottom: '20px' }}>
              <div style={{ ...lbl, marginBottom: '7px', color: '#999' }}>Confirm Password</div>
              <input
                type="password"
                placeholder="••••••••"
                value={pw2}
                onChange={e => setPw2(e.target.value)}
                onKeyDown={onKey}
                style={inp}
                autoComplete="new-password"
              />
            </div>

            <button
              style={{ ...btn, width: '100%', padding: '12px', opacity: loading ? 0.6 : 1 }}
              onClick={submit}
              disabled={loading}
            >
              {loading ? '...' : 'Update Password'}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

function BannedScreen({ onLogout }) {
  return (
    <GateShell>
      <BrandMark />
      <div style={GATE_CARD}>
        <div style={GATE_ICON}><Ban size={24} color="#ffa9a1" /></div>
        <div style={GATE_TITLE}>Account suspended</div>
        <div style={GATE_BODY}>Your account has been suspended. Contact support if you think this is a mistake.</div>
        <button onClick={onLogout} style={GATE_BTN}>Log out</button>
      </div>
    </GateShell>
  )
}

function PendingScreen({ onLogout }) {
  return (
    <GateShell>
      <BrandMark />
      <div style={GATE_CARD}>
        <div style={GATE_ICON}><Clock size={24} color="#fff" /></div>
        <div style={GATE_TITLE}>Waiting for approval</div>
        <div style={GATE_BODY}>Your account is set up. You get access to your journal as soon as an admin approves it.</div>
        <button onClick={onLogout} style={GATE_BTN}>Log out</button>
      </div>
    </GateShell>
  )
}

// ─── Waitlist Screen (Beta Closed) ────────────────────────────
// Shown to new signups while BETA_CLOSED is true. `onLogout` is passed when the
// user is signed in (the app-level gate); `onBack` returns to the auth card
// straight after signup. `pendingConfirm` adds the confirm-your-email note.
function WaitlistScreen({ onLogout, onBack, pendingConfirm = false }) {
  return (
    <GateShell>
      <BrandMark />
      <div style={GATE_CARD}>
        <div style={GATE_ICON}><Crown size={24} color="#fff" /></div>
        <div style={{ fontFamily: BRAND_FONT, fontSize: '11px', fontWeight: 600, letterSpacing: '0.2em', textTransform: 'uppercase', color: 'rgba(255,255,255,0.6)', marginBottom: '10px' }}>Beta is full</div>
        <div style={GATE_TITLE}>You're on the waitlist</div>
        <div style={{ ...GATE_BODY, marginBottom: pendingConfirm ? '18px' : '26px' }}>
          We've reached our <span style={{ color: '#fff', fontWeight: 600 }}>150 beta traders</span>. Subscriptions open soon and you'll be the first to know. <span style={{ color: '#fff', fontWeight: 600 }}>We'll email you.</span>
        </div>
        {pendingConfirm && (
          <div style={{ background: 'rgba(255,255,255,0.05)', border: '1px solid rgba(255,255,255,0.10)', borderRadius: '16px', padding: '12px 16px', fontSize: '12.5px', color: 'rgba(255,255,255,0.66)', lineHeight: 1.6, marginBottom: '24px' }}>
            One more thing: confirm your email with the link we just sent so we can reach you.
          </div>
        )}
        {onLogout ? <button onClick={onLogout} style={GATE_BTN}>Log out</button>
          : onBack ? <button onClick={onBack} style={GATE_BTN}>Back to login</button> : null}
      </div>
    </GateShell>
  )
}

// ─── Performance Analytics ────────────────────────────────────
function PerformanceAnalytics({ trades }) {
  if (trades.length < 3) {
    return (
      <div style={{ ...card, marginTop: '12px', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '48px 24px', flexDirection: 'column', gap: '10px', textAlign: 'center' }}>
        <BarChart2 size={36} color="#333" />
        <div style={{ fontSize: '15px', fontWeight: '700', color: 'var(--text-hi)' }}>No analytics yet</div>
        <div style={{ fontSize: '13px', color: 'var(--text-lo)', lineHeight: 1.6, maxWidth: '260px' }}>Log at least 3 trades to unlock performance breakdowns</div>
      </div>
    )
  }

  // ── Session win rates ──
  const SESSIONS = ['New York', 'London', 'Asian', 'Overlap']
  const sessionData = SESSIONS.map(s => {
    const ts = trades.filter(t => t.session === s)
    const ws = ts.filter(t => (t.pnl || 0) > 0)
    return { name: s, winRate: ts.length ? Math.round(ws.length / ts.length * 100) : 0, count: ts.length }
  }).filter(d => d.count > 0).sort((a, b) => b.winRate - a.winRate)

  // ── Best symbols ──
  const symMap = {}
  for (const t of trades) {
    if (!t.symbol) continue
    if (!symMap[t.symbol]) symMap[t.symbol] = { pnl: 0, n: 0 }
    symMap[t.symbol].pnl += (t.pnl || 0); symMap[t.symbol].n++
  }
  const symData = Object.entries(symMap)
    .map(([name, d]) => ({ name, pnl: Math.round(d.pnl), n: d.n }))
    .sort((a, b) => b.pnl - a.pnl).slice(0, 6)

  // ── Weekly P&L ──
  const weekMap = {}
  for (const t of trades) {
    if (!t.trade_date) continue
    const d = new Date(t.trade_date + 'T00:00:00')
    const monday = new Date(d); monday.setDate(d.getDate() - ((d.getDay() + 6) % 7))
    const key = monday.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
    weekMap[key] = (weekMap[key] || 0) + (t.pnl || 0)
  }
  const weekData = Object.entries(weekMap).slice(-8).map(([week, pnl]) => ({ week, pnl: Math.round(pnl) }))

  // ── Monthly P&L ──
  const monthMap = {}
  for (const t of trades) {
    if (!t.trade_date) continue
    const d = new Date(t.trade_date + 'T00:00:00')
    const key = d.toLocaleDateString('en-US', { month: 'short', year: '2-digit' })
    monthMap[key] = (monthMap[key] || 0) + (t.pnl || 0)
  }
  const monthData = Object.entries(monthMap).slice(-6).map(([month, pnl]) => ({ month, pnl: Math.round(pnl) }))

  // ── Performance by tag ──
  const tagMap = {}
  for (const t of trades) {
    if (!Array.isArray(t.tags)) continue
    for (const tag of t.tags) {
      if (!tag) continue
      if (!tagMap[tag]) tagMap[tag] = { pnl: 0, n: 0, w: 0 }
      tagMap[tag].pnl += (t.pnl || 0); tagMap[tag].n++
      if ((t.pnl || 0) > 0) tagMap[tag].w++
    }
  }
  const hasTags = Object.keys(tagMap).length > 0
  const tagWinData = Object.entries(tagMap).map(([name, d]) => ({ name, winRate: Math.round(d.w / d.n * 100), n: d.n })).sort((a, b) => b.winRate - a.winRate).slice(0, 8)
  const tagPnlData = Object.entries(tagMap).map(([name, d]) => ({ name, pnl: Math.round(d.pnl), n: d.n })).sort((a, b) => b.pnl - a.pnl).slice(0, 8)

  const axTick = { fill: 'var(--text-lo)', fontSize: 10 }
  const noAxis = { axisLine: false, tickLine: false }
  const fmt = v => `$${Math.abs(v) >= 1000 ? (v / 1000).toFixed(1) + 'k' : v}`

  const HBar = ({ data, xKey, yKey, label }) => (
    <div style={card}>
      <div style={{ ...lbl, marginBottom: '14px' }}>{label}</div>
      {data.length === 0
        ? <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '6px', padding: '24px 0', textAlign: 'center' }}><BarChart2 size={20} color="#333" /><div style={{ fontSize: '12px', color: 'var(--text-lo)' }}>No data yet</div></div>
        : <ResponsiveContainer width="100%" height={Math.max(100, data.length * 38)}>
            <BarChart layout="vertical" data={data} margin={{ top: 0, right: 12, bottom: 0, left: 10 }}>
              <XAxis type="number" tick={axTick} {...noAxis} tickFormatter={xKey === 'pnl' ? fmt : v => `${v}%`} />
              <YAxis type="category" dataKey={yKey} tick={{ ...axTick, fontSize: 11 }} {...noAxis} width={60} />
              <Tooltip
                cursor={{ fill: 'rgba(255,255,255,0.03)' }}
                contentStyle={{ background: '#0d0d0d', border: '1px solid #222', borderRadius: '8px', fontSize: '12px' }}
                formatter={(v) => [xKey === 'pnl' ? fmt(v) : `${v}%`, '']}
              />
              <Bar dataKey={xKey} radius={[0, 4, 4, 0]} maxBarSize={22}>
                {data.map((d, i) => (
                  <Cell key={i} fill={xKey === 'pnl' ? (d.pnl >= 0 ? '#aaffa0' : '#ff8080') : '#4488ff'} fillOpacity={0.8} />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
      }
    </div>
  )

  const VBar = ({ data, xKey, valKey, label }) => (
    <div style={card}>
      <div style={{ ...lbl, marginBottom: '14px' }}>{label}</div>
      {data.length === 0
        ? <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '6px', padding: '24px 0', textAlign: 'center' }}><BarChart2 size={20} color="#333" /><div style={{ fontSize: '12px', color: 'var(--text-lo)' }}>No data yet</div></div>
        : <ResponsiveContainer width="100%" height={160}>
            <BarChart data={data} margin={{ top: 4, right: 4, bottom: 0, left: 10 }}>
              <XAxis dataKey={xKey} tick={axTick} {...noAxis} />
              <YAxis tick={axTick} {...noAxis} tickFormatter={fmt} width={40} />
              <Tooltip
                cursor={{ fill: 'rgba(255,255,255,0.03)' }}
                contentStyle={{ background: '#0d0d0d', border: '1px solid #222', borderRadius: '8px', fontSize: '12px' }}
                formatter={v => [fmt(v), 'P&L']}
              />
              <Bar dataKey={valKey} radius={[4, 4, 0, 0]} maxBarSize={32}>
                {data.map((d, i) => (
                  <Cell key={i} fill={d[valKey] >= 0 ? '#aaffa0' : '#ff8080'} fillOpacity={0.8} />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
      }
    </div>
  )

  return (
    <div style={{ marginTop: '12px' }}>
      <div style={{ ...lbl, marginBottom: '14px', marginTop: '8px' }}>Performance Analytics</div>
      <div className="ana-grid">
        <HBar data={sessionData} xKey="winRate" yKey="name"  label="Win Rate by Session" />
        <HBar data={symData}     xKey="pnl"     yKey="name"  label="Best Performing Symbols" />
        <VBar data={weekData}    xKey="week"    valKey="pnl" label="Weekly P&L Breakdown" />
        <VBar data={monthData}   xKey="month"   valKey="pnl" label="Monthly P&L Comparison" />
      </div>
      {hasTags && (
        <div className="ana-grid" style={{ marginTop: '12px' }}>
          <HBar data={tagWinData} xKey="winRate" yKey="name" label="Win Rate by Tag" />
          <HBar data={tagPnlData} xKey="pnl"     yKey="name" label="P&L by Tag" />
        </div>
      )}
    </div>
  )
}

// ─── Psychology Tracker ───────────────────────────────────────
function PsychologyTracker({ trades }) {
  const GREEN = new Set(['Focused', 'Patient', 'Confident', 'Disciplined', 'Calm', 'Neutral'])
  const tradesWithEmotion = trades.filter(t => t.emotional_state)

  if (tradesWithEmotion.length === 0) {
    return (
      <div style={{ ...card, marginTop: '12px', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '48px 24px', flexDirection: 'column', gap: '10px', textAlign: 'center' }}>
        <Lightbulb size={36} color="#333" />
        <div style={{ fontSize: '15px', fontWeight: '700', color: 'var(--text-hi)' }}>No psychology data yet</div>
        <div style={{ fontSize: '13px', color: 'var(--text-lo)', lineHeight: 1.6, maxWidth: '260px' }}>Log your emotional state on trades to see patterns here</div>
      </div>
    )
  }

  // ── Aggregate by emotion ──
  const map = {}
  for (const t of tradesWithEmotion) {
    const e = t.emotional_state
    if (!map[e]) map[e] = { wins: 0, losses: 0, pnl: 0 }
    map[e].pnl += (t.pnl || 0)
    if ((t.pnl || 0) > 0) map[e].wins++; else map[e].losses++
  }
  const emotions = Object.entries(map)
    .map(([name, d]) => ({ name, total: d.wins + d.losses, wins: d.wins, pnl: Math.round(d.pnl), winRate: Math.round(d.wins / (d.wins + d.losses) * 100) }))
    .sort((a, b) => b.total - a.total)

  const maxTotal = Math.max(...emotions.map(e => e.total), 1)

  // ── Insight ──
  const best  = [...emotions].sort((a, b) => b.winRate - a.winRate)[0]
  const worst = [...emotions].sort((a, b) => a.winRate - b.winRate)[0]
  const insight = emotions.length >= 2
    ? `You perform best when feeling ${best.name} (${best.winRate}% win rate) and worst when ${worst.name} (${worst.winRate}% win rate).`
    : `You have ${emotions[0].total} trade(s) logged with emotional state "${emotions[0].name}".`

  return (
    <div style={{ ...card, marginTop: '12px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '20px' }}>
        <div>
          <div style={{ ...lbl, marginBottom: '4px' }}>Psychology</div>
          <div style={{ fontSize: '15px', fontWeight: '700', color: 'var(--text-hi)', letterSpacing: '-0.3px' }}>Emotional State Tracker</div>
        </div>
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', marginBottom: '18px' }}>
        {emotions.map(e => {
          const isGreen = GREEN.has(e.name)
          const barColor = isGreen ? '#aaffa0' : '#ff8080'
          const pct = (e.total / maxTotal) * 100
          return (
            <div key={e.name}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '5px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <div style={{ width: '7px', height: '7px', borderRadius: '50%', background: barColor, flexShrink: 0 }} />
                  <span style={{ fontSize: '13px', color: 'var(--text-hi)', fontWeight: '500' }}>{e.name}</span>
                </div>
                <div style={{ display: 'flex', gap: '12px', alignItems: 'center' }}>
                  <span style={{ fontSize: '11px', color: 'var(--text-md)' }}>{e.total} trade{e.total !== 1 ? 's' : ''}</span>
                  <span style={{ fontSize: '12px', fontWeight: '700', color: e.pnl >= 0 ? '#aaffa0' : '#ff8080' }}>
                    {e.pnl >= 0 ? '+' : '−'}${Math.abs(e.pnl)}
                  </span>
                  <span style={{ fontSize: '11px', color: 'var(--text-md)', minWidth: '36px', textAlign: 'right' }}>{e.winRate}%</span>
                </div>
              </div>
              <div style={{ height: '5px', borderRadius: '99px', background: 'var(--inp-bg)', overflow: 'hidden' }}>
                <div style={{ height: '100%', width: `${pct}%`, borderRadius: '99px', background: barColor, opacity: 0.7, transition: 'width 0.4s ease' }} />
              </div>
            </div>
          )
        })}
      </div>
      <div style={{ background: 'var(--inp-bg)', border: '1px solid var(--card-border)', borderRadius: '10px', padding: '12px 14px', fontSize: '13px', color: 'var(--text-md)', lineHeight: 1.6, display: 'flex', alignItems: 'flex-start', gap: '8px' }}>
        <Lightbulb size={14} style={{ flexShrink: 0, marginTop: '2px', opacity: 0.6 }} />
        {insight}
      </div>
    </div>
  )
}

// ─── Skeleton Loader ──────────────────────────────────────────
function Sk({ w = '100%', h = 16, style = {} }) {
  return <div className="skeleton" style={{ width: w, height: h, ...style }} />
}

function TradesSkeleton() {
  return (
    <div className="page-wrap" style={{ animation: 'pageEnter 0.2s ease-out both' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', marginBottom: '24px' }}>
        <div>
          <Sk w={50} h={10} style={{ marginBottom: '10px' }} />
          <Sk w={120} h={30} />
        </div>
        <div style={{ display: 'flex', gap: '8px' }}>
          <Sk w={110} h={38} style={{ borderRadius: '10px' }} />
          <Sk w={110} h={38} style={{ borderRadius: '10px' }} />
        </div>
      </div>
      <div style={{ background: 'var(--card-bg)', border: '1px solid var(--card-border)', borderRadius: '16px', overflow: 'hidden' }}>
        <div style={{ display: 'flex', gap: '12px', padding: '14px 14px', borderBottom: '1px solid var(--divider)' }}>
          {[80, 60, 50, 70, 55, 55, 40].map((w, i) => <Sk key={i} w={w} h={10} />)}
        </div>
        {[...Array(8)].map((_, i) => (
          <div key={i} style={{ display: 'flex', gap: '12px', padding: '14px 14px', borderTop: i > 0 ? '1px solid var(--divider)' : undefined, alignItems: 'center' }}>
            <Sk w={60} h={13} />
            <Sk w={45} h={20} style={{ borderRadius: '99px' }} />
            <Sk w={50} h={13} />
            <Sk w={65} h={20} style={{ borderRadius: '99px' }} />
            <Sk w={50} h={13} />
            <Sk w={40} h={13} />
            <Sk w={55} h={13} style={{ marginLeft: 'auto' }} />
          </div>
        ))}
      </div>
    </div>
  )
}

function DashboardSkeleton() {
  return (
    <div className="page-wrap" style={{ animation: 'pageEnter 0.2s ease-out both' }}>
      <div style={{ marginBottom: '24px' }}>
        <Sk w={60} h={10} style={{ marginBottom: '10px' }} />
        <Sk w={160} h={32} />
      </div>
      {/* stat cards */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: '10px', marginBottom: '16px' }}>
        {[...Array(5)].map((_, i) => (
          <div key={i} style={{ background: 'rgba(10,10,10,0.80)', border: '1px solid #1c1c1c', borderRadius: '16px', padding: '18px 20px' }}>
            <Sk w="60%" h={10} style={{ marginBottom: '12px' }} />
            <Sk w="80%" h={28} style={{ marginBottom: '10px' }} />
            <Sk w="50%" h={10} />
          </div>
        ))}
      </div>
      {/* chart + calendar */}
      <div style={{ display: 'grid', gridTemplateColumns: '3fr 2fr', gap: '12px', marginBottom: '12px' }}>
        <div style={{ background: 'rgba(10,10,10,0.80)', border: '1px solid #1c1c1c', borderRadius: '16px', padding: '24px', height: '280px' }}>
          <Sk w="40%" h={10} style={{ marginBottom: '20px' }} />
          <Sk w="100%" h={210} />
        </div>
        <div style={{ background: 'rgba(10,10,10,0.80)', border: '1px solid #1c1c1c', borderRadius: '16px', padding: '24px', height: '280px' }}>
          <Sk w="50%" h={10} style={{ marginBottom: '16px' }} />
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: '4px' }}>
            {[...Array(35)].map((_, i) => <Sk key={i} h={40} style={{ borderRadius: '5px' }} />)}
          </div>
        </div>
      </div>
      {/* radar + table */}
      <div style={{ display: 'grid', gridTemplateColumns: '2fr 3fr', gap: '12px' }}>
        <div style={{ background: 'rgba(10,10,10,0.80)', border: '1px solid #1c1c1c', borderRadius: '16px', padding: '24px', height: '300px' }}>
          <Sk w="60%" h={10} style={{ marginBottom: '20px' }} />
          <Sk w="100%" h={230} />
        </div>
        <div style={{ background: 'rgba(10,10,10,0.80)', border: '1px solid #1c1c1c', borderRadius: '16px', padding: '24px' }}>
          <Sk w="40%" h={10} style={{ marginBottom: '20px' }} />
          {[...Array(5)].map((_, i) => (
            <div key={i} style={{ display: 'flex', gap: '12px', padding: '12px 0', borderTop: '1px solid #111' }}>
              <Sk w={60} h={13} />
              <Sk w={50} h={13} />
              <Sk w={40} h={13} />
              <Sk w={80} h={13} style={{ marginLeft: 'auto' }} />
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}

// ─── useCountAnimation hook ───────────────────────────────────
const ANIM_MS = 1800

function useCountAnimation(target, duration = ANIM_MS) {
  const [value, setValue] = useState(0)
  const rafRef   = useRef(null)
  const startRef = useRef(null)

  useEffect(() => {
    if (rafRef.current) cancelAnimationFrame(rafRef.current)
    startRef.current = null
    const from = 0
    const to   = target
    if (from === to) { setValue(to); return }
    const animate = (ts) => {
      if (!startRef.current) startRef.current = ts
      const progress = Math.min((ts - startRef.current) / duration, 1)
      const eased    = 1 - Math.pow(1 - progress, 4) // easeOutQuart
      setValue(from + (to - from) * eased)
      if (progress < 1) rafRef.current = requestAnimationFrame(animate)
      else setValue(to)
    }
    rafRef.current = requestAnimationFrame(animate)
    return () => { if (rafRef.current) cancelAnimationFrame(rafRef.current) }
  }, [target, duration])

  return value
}

// ─── Monthly Goal Tracker Widget ──────────────────────────────
function GoalTrackerWidget({ monthPnl, monthlyGoal }) {
  const now = new Date()
  const daysInMonth  = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate()
  const daysElapsed  = now.getDate()
  const daysRemaining = daysInMonth - daysElapsed

  const pct         = monthlyGoal > 0 ? (monthPnl / monthlyGoal) * 100 : 0
  const expectedPct = (daysElapsed / daysInMonth) * 100
  const remaining   = monthlyGoal - monthPnl

  const isReached = pct >= 100
  const isLosing  = monthPnl < 0
  const isAhead   = !isLosing && !isReached && pct >= expectedPct

  const barFill =
    isReached ? 'linear-gradient(90deg, #ffd700 0%, #ffb300 100%)' :
    isLosing  ? 'linear-gradient(90deg, #ff8080 0%, #cc4444 100%)' :
    isAhead   ? 'linear-gradient(90deg, #aaffa0 0%, #00cc66 100%)' :
                'linear-gradient(90deg, #ffd966 0%, #e6a500 100%)'

  const pctColor = isReached ? '#ffd700' : isLosing ? '#ff8080' : isAhead ? '#aaffa0' : '#ffd966'

  // Animate bar from 0 to actual pct over 1.5s on mount
  const [animPct, setAnimPct] = useState(0)
  useEffect(() => {
    const t = setTimeout(() => setAnimPct(Math.max(0, Math.min(pct, 100))), 120)
    return () => clearTimeout(t)
  }, [pct])

  return (
    <div style={{ ...card, marginBottom: '16px', position: 'relative', overflow: 'hidden' }}>
      {/* Confetti bits when goal reached */}
      {isReached && (
        <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none', overflow: 'hidden' }}>
          {['#ffd700', '#aaffa0', '#ff8cb4', '#7cc9ff', '#ffb86b', '#c28cff'].map((clr, i) => (
            <div key={i} style={{
              position: 'absolute',
              left: `${10 + i * 14}%`,
              top: '-10px',
              width: '6px', height: '10px',
              background: clr,
              borderRadius: '1px',
              animation: `confettiFall 2.6s cubic-bezier(0.4, 0, 0.2, 1) ${i * 0.18}s infinite`,
            }} />
          ))}
        </div>
      )}

      {/* Header */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '14px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
          <Target size={18} color={pctColor} />
          <div style={{ fontSize: '13px', fontWeight: '700', letterSpacing: '0.02em', color: 'var(--text-hi)' }}>Monthly Goal</div>
        </div>
        {isReached && (
          <div style={{ fontSize: '12px', fontWeight: '700', color: '#ffd700', animation: 'goalPulse 1.4s ease-in-out infinite' }}>
            🎯 Goal Reached!
          </div>
        )}
      </div>

      {/* Amount row */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: '12px' }}>
        <div>
          <span style={{ fontSize: '24px', fontWeight: '800', letterSpacing: '-0.5px', color: 'var(--text-hi)' }}>
            ${Math.round(monthPnl).toLocaleString()}
          </span>
          <span style={{ fontSize: '12px', color: 'var(--text-lo)', marginLeft: '6px' }}>
            / ${monthlyGoal.toLocaleString()}
          </span>
        </div>
        <div style={{ fontSize: '14px', fontWeight: '700', color: pctColor }}>
          {Math.round(pct)}%
        </div>
      </div>

      {/* Progress bar */}
      <div style={{ height: '10px', background: '#1a1a1a', borderRadius: '99px', overflow: 'hidden', position: 'relative' }}>
        <div style={{
          width: `${animPct}%`,
          height: '100%',
          background: barFill,
          transition: 'width 1.5s cubic-bezier(0.4, 0, 0.2, 1)',
          borderRadius: '99px',
          boxShadow: isReached ? '0 0 12px rgba(255,215,0,0.5)' : 'none',
        }} />
      </div>

      {/* Footer */}
      <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: '10px', fontSize: '11px', color: 'var(--text-lo)', letterSpacing: '0.02em' }}>
        <span>
          {remaining > 0
            ? `Remaining: $${Math.round(remaining).toLocaleString()}`
            : `Exceeded by $${Math.round(-remaining).toLocaleString()}`}
        </span>
        <span>{daysRemaining === 0 ? 'Last day of the month' : `${daysRemaining} day${daysRemaining !== 1 ? 's' : ''} remaining`}</span>
      </div>
    </div>
  )
}

// ─── Dashboard ────────────────────────────────────────────────
function Dashboard({ trades, onAddTrade, loading, profile, flags = {} }) {
  const uiV2 = useUIV2()
  const [calViewDate,  setCalViewDate]  = useState(() => new Date())
  const [chartVisible, setChartVisible] = useState(false)

  // ── Computed stats (safe with empty trades array) ──
  const wins   = trades.filter(t => (t.pnl || 0) > 0)
  const losses = trades.filter(t => (t.pnl || 0) < 0)

  const totalPnl     = trades.reduce((s, t) => s + (t.pnl || 0), 0)
  const winRate      = trades.length ? Math.round((wins.length / trades.length) * 100) : 0
  const grossWins    = wins.reduce((s, t) => s + t.pnl, 0)
  const grossLosses  = Math.abs(losses.reduce((s, t) => s + t.pnl, 0))
  const profitFactor = grossLosses > 0 ? (grossWins / grossLosses).toFixed(2) : grossWins > 0 ? '∞' : '—'
  const avgRRNum     = wins.length ? wins.reduce((s, t) => s + (t.rr || 0), 0) / wins.length : 0
  const avgRR        = wins.length ? avgRRNum.toFixed(1) : '—'
  const avgWin       = wins.length ? Math.round(grossWins / wins.length) : 0
  const pfNum        = grossLosses > 0 ? grossWins / grossLosses : 0

  const byDate = [...trades].sort((a, b) => new Date(b.trade_date) - new Date(a.trade_date))
  let streak = 0
  for (const t of byDate) {
    if ((t.pnl || 0) > 0) streak++
    else break
  }

  // ── Animation hooks (called unconditionally before any early return) ──
  // v2: 800ms count-up (near-instant under prefers-reduced-motion); v1 keeps ANIM_MS
  const statMs = uiV2 ? (typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 1 : 800) : ANIM_MS
  const lblV2  = uiV2 ? { fontSize: '11px', letterSpacing: '0.08em', color: '#666' } : {}
  const animPnl    = useCountAnimation(loading ? 0 : totalPnl,  statMs)
  const animWR     = useCountAnimation(loading ? 0 : winRate,   statMs)
  const animAvgRR  = useCountAnimation(loading ? 0 : avgRRNum,  statMs)
  const animPF     = useCountAnimation(loading ? 0 : pfNum,     statMs)
  const animStreak = useCountAnimation(loading ? 0 : streak,    statMs)

  useEffect(() => {
    if (!loading) setChartVisible(true)
  }, [loading])

  if (loading) return <DashboardSkeleton />

  // ── P&L curve ──
  const sortedAsc = [...trades].sort((a, b) => new Date(a.trade_date) - new Date(b.trade_date))
  let cum = 0
  const dayMap = new Map()
  for (const t of sortedAsc) {
    cum += (t.pnl || 0)
    const key = formatDate(t.trade_date)
    dayMap.set(key, Math.round(cum))
  }
  const pnlCurve = [...dayMap.entries()].map(([day, pnl]) => ({ day, pnl }))

  const now = new Date()

  // ── Radar data ──
  // Every score is computed from the trader's own trades (0 to 100).
  //   Consistency: share of trading days that closed green.
  //   Drawdown:    100 minus 10 points per average win lost in the worst
  //                peak to trough drop of the cumulative P&L (higher = shallower).
  //   Recovery:    net P&L divided by that worst drop, x25 (4x or better = 100).
  const clampScore = (n) => Math.max(0, Math.min(100, Math.round(n || 0)))
  const dayTotals = new Map()
  for (const t of sortedAsc) {
    const k = formatDate(t.trade_date)
    dayTotals.set(k, (dayTotals.get(k) || 0) + (t.pnl || 0))
  }
  const greenDays = [...dayTotals.values()].filter(v => v > 0).length
  const consistencyScore = dayTotals.size ? clampScore((greenDays / dayTotals.size) * 100) : 0
  let peakEq = 0, runEq = 0, maxDD = 0
  for (const t of sortedAsc) {
    runEq += (t.pnl || 0)
    peakEq = Math.max(peakEq, runEq)
    maxDD = Math.max(maxDD, peakEq - runEq)
  }
  const drawdownScore = !trades.length ? 0
    : maxDD === 0 ? 100
    : avgWin > 0 ? clampScore(100 - (maxDD / avgWin) * 10) : 0
  const recoveryScore = !trades.length || totalPnl <= 0 ? 0
    : maxDD === 0 ? 100
    : clampScore((totalPnl / maxDD) * 25)

  const radarData = [
    { metric: 'Win Rate',    score: winRate },
    { metric: 'Consistency', score: consistencyScore },
    { metric: 'P. Factor',   score: Math.min(100, Math.round(parseFloat(profitFactor) * 20 || 0)) },
    { metric: 'Drawdown',    score: drawdownScore },
    { metric: 'Avg R:R',     score: Math.min(100, Math.round(parseFloat(avgRR) * 25 || 0)) },
    { metric: 'Recovery',    score: recoveryScore },
  ]
  const overallScore = Math.round(radarData.reduce((s, d) => s + d.score, 0) / radarData.length)

  const monthLabel = now.toLocaleDateString('en-US', { month: 'long', year: 'numeric' })

  const animPnlRounded    = Math.round(animPnl)
  const animWRRounded     = Math.round(animWR)
  const animStreakRounded = Math.round(animStreak)

  // ── Monthly P&L for Goal Tracker (this calendar month only) ──
  const monthPnl = trades
    .filter(t => {
      const d = new Date(t.trade_date)
      return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth()
    })
    .reduce((s, t) => s + (t.pnl || 0), 0)
  const goalEnabled = typeof window !== 'undefined' && localStorage.getItem('goal_tracker_enabled') === 'true'
  const monthlyGoal = Number(profile?.monthly_goal) || 0

  // ── v2: per-stat sparkline series (oldest → newest, last 20 points) ──
  let sparkCum = 0, sparkWins = 0, sparkGW = 0, sparkGL = 0, sparkRWins = 0, sparkRSum = 0, sparkStk = 0
  const sparkPnl    = sortedAsc.map(t => (sparkCum += (t.pnl || 0))).slice(-20)
  const sparkWR     = sortedAsc.map((t, i) => { if ((t.pnl || 0) > 0) sparkWins++; return (sparkWins / (i + 1)) * 100 }).slice(-20)
  const sparkRR     = sortedAsc.map(t => { if ((t.pnl || 0) > 0) { sparkRWins++; sparkRSum += (t.rr || 0) } return sparkRWins ? sparkRSum / sparkRWins : 0 }).slice(-20)
  const sparkPF     = sortedAsc.map(t => { const p = t.pnl || 0; if (p > 0) sparkGW += p; else sparkGL += Math.abs(p); return sparkGL > 0 ? Math.min(sparkGW / sparkGL, 5) : sparkGW > 0 ? 5 : 0 }).slice(-20)
  const sparkStreak = sortedAsc.map(t => (sparkStk = (t.pnl || 0) > 0 ? sparkStk + 1 : 0)).slice(-20)

  const stats = [
    { label: 'Net P&L',       val: `${animPnlRounded >= 0 ? '+' : '−'}$${Math.abs(animPnlRounded).toLocaleString()}`, color: totalPnl >= 0 ? '#aaffa0' : '#ff8080', shadow: totalPnl > 0 ? '0 0 20px rgba(170,255,160,0.3)' : totalPnl < 0 ? '0 0 20px rgba(255,128,128,0.3)' : 'none', sub: 'Month to date', glow: totalPnl > 0, spark: sparkPnl, sparkColor: totalPnl >= 0 ? '#aaffa0' : '#ff8080' },
    { label: 'Win Rate',       val: `${animWRRounded}%`,                                                               color: '#fff', shadow: 'none', sub: `${wins.length} / ${trades.length} trades`,   spark: sparkWR     },
    { label: 'Avg Win / Loss', val: wins.length ? `${animAvgRR.toFixed(1)}R` : '—',                                   color: '#fff', shadow: 'none', sub: avgWin ? `$${avgWin.toLocaleString()} avg win` : 'No wins yet', spark: sparkRR },
    { label: 'Profit Factor',  val: grossLosses > 0 ? animPF.toFixed(2) : profitFactor,                               color: '#fff', shadow: 'none', sub: 'Gross P / gross L',                           spark: sparkPF     },
    { label: 'Win Streak',     val: streak > 0 ? `${animStreakRounded}W` : '—',                                       color: '#fff', shadow: 'none', sub: streak > 0 ? `${streak} in a row` : 'No active streak', spark: sparkStreak },
  ]

  // ── Empty state ──
  if (trades.length === 0) {
    return (
      <div className="page-wrap" style={{ animation: 'pageEnter 0.2s ease-out both' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', marginBottom: uiV2 ? '32px' : '24px' }}>
          <div>
            <h1 style={{ fontSize: uiV2 ? '28px' : '32px', fontWeight: uiV2 ? '700' : '800', letterSpacing: uiV2 ? '-0.02em' : '-1px', color: '#fff' }}>Dashboard</h1>
          </div>
          <div style={{ fontSize: '11px', color: '#666', background: 'rgba(13,13,13,0.9)', border: '1px solid #1c1c1c', padding: '8px 16px', borderRadius: '8px', backdropFilter: 'blur(20px)', letterSpacing: '0.06em' }}>
            {monthLabel}
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '60vh' }}>
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '12px', textAlign: 'center' }}>
            <BarChart2 size={44} color="#333" />
            <div style={{ fontSize: '20px', fontWeight: '700', color: 'var(--text-hi)' }}>No trades yet</div>
            <div style={{ fontSize: '13px', color: 'var(--text-lo)', lineHeight: 1.6, maxWidth: '280px' }}>
              Start journaling your first setup to see your stats here
            </div>
            <button style={{ ...btn, marginTop: '8px' }} onClick={onAddTrade}>+ Add Trade</button>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="page-wrap" style={{ animation: 'pageEnter 0.2s ease-out both' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', marginBottom: uiV2 ? '32px' : '24px' }}>
        <div>
          <h1 style={{ fontSize: uiV2 ? '28px' : '32px', fontWeight: uiV2 ? '700' : '800', letterSpacing: uiV2 ? '-0.02em' : '-1px', color: 'var(--text-hi)' }}>Dashboard</h1>
        </div>
        <div style={{ fontSize: '11px', color: '#666', background: 'rgba(13,13,13,0.9)', border: '1px solid #1c1c1c', padding: '8px 16px', borderRadius: '8px', backdropFilter: 'blur(20px)', letterSpacing: '0.06em' }}>
          {monthLabel}
        </div>
      </div>

      {/* Stat cards */}
      <div className="stat-grid">
        {stats.map(s => (
          <div key={s.label} className="card-lift" style={{ ...card, padding: '18px 20px', ...(uiV2 ? { position: 'relative', overflow: 'hidden' } : {}) }}>
            {uiV2 && s.glow && (
              <div aria-hidden="true" style={{ position: 'absolute', top: '-14px', left: '-14px', width: '110px', height: '110px', background: 'radial-gradient(circle, rgba(170,255,160,0.14) 0%, transparent 70%)', pointerEvents: 'none' }} />
            )}
            {uiV2 && s.spark && s.spark.length >= 2 && (
              <div style={{ position: 'absolute', top: '16px', right: '16px', pointerEvents: 'none' }}>
                <Sparkline data={s.spark} color={s.sparkColor} />
              </div>
            )}
            <div style={{ ...lbl, marginBottom: '10px', color: '#999', ...lblV2, position: 'relative' }}>{s.label}</div>
            <div style={{ fontSize: uiV2 ? '26px' : '24px', fontWeight: uiV2 ? '700' : '800', letterSpacing: uiV2 ? '-0.02em' : '-1px', color: s.color, textShadow: s.shadow, lineHeight: 1, marginBottom: '8px', position: 'relative' }}>{s.val}</div>
            <div style={{ fontSize: '11px', color: '#888', position: 'relative' }}>{s.sub}</div>
          </div>
        ))}
      </div>

      {/* Monthly Goal Tracker */}
      {flags.monthlyGoalTracker !== false && goalEnabled && monthlyGoal > 0 && (
        <GoalTrackerWidget monthPnl={monthPnl} monthlyGoal={monthlyGoal} />
      )}

      {/* P&L curve + Calendar */}
      <div className="chart-grid">
        <div style={{ ...card, display: 'flex', flexDirection: 'column' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '20px' }}>
            <div style={{ ...lbl, color: '#999', ...lblV2 }}>Cumulative P&L</div>
            <div style={{ fontSize: '12px', color: totalPnl >= 0 ? '#aaffa0' : '#ff8080', fontWeight: '700', letterSpacing: '-0.3px' }}>
              {totalPnl >= 0 ? '+' : '−'}${Math.abs(Math.round(totalPnl)).toLocaleString()} MTD
            </div>
          </div>
          <div style={{ flex: 1, display: 'flex', flexDirection: 'column', minHeight: 0, ...(chartVisible ? { animation: `chartReveal ${uiV2 ? 1000 : ANIM_MS}ms ${uiV2 ? 'cubic-bezier(0.22,1,0.36,1)' : 'ease-out'} both` } : { clipPath: 'inset(0 100% 0 0)' }) }}>
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={pnlCurve} margin={{ top: 4, right: 4, bottom: 0, left: 10 }}>
                <defs>
                  <linearGradient id="pnlGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%"   stopColor="#aaffa0" stopOpacity={uiV2 ? 0.26 : 0.14} />
                    {uiV2 && <stop offset="45%" stopColor="#aaffa0" stopOpacity={0.09} />}
                    <stop offset="100%" stopColor="#aaffa0" stopOpacity={0}    />
                  </linearGradient>
                </defs>
                <XAxis dataKey="day" tick={{ fill: '#555', fontSize: 10 }} axisLine={false} tickLine={false} interval={Math.max(0, Math.floor(pnlCurve.length / 6) - 1)} />
                <YAxis tick={{ fill: '#555', fontSize: 10 }} axisLine={false} tickLine={false} tickFormatter={v => `$${Math.abs(v) >= 1000 ? Math.round(v / 1000) + 'k' : v}`} width={36} />
                <Tooltip content={<PnlTooltip />} cursor={{ stroke: '#2a2a2a', strokeWidth: 1 }} />
                <Area type="monotone" dataKey="pnl" stroke="#aaffa0" strokeWidth={uiV2 ? 2 : 1.5} fill="url(#pnlGrad)" dot={false} activeDot={{ r: uiV2 ? 5 : 4, fill: '#aaffa0', stroke: '#080808', strokeWidth: 2 }} isAnimationActive={false} />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div style={{ ...card, overflowX: 'auto' }}>
          <CalendarHeatmap
            trades={trades}
            viewDate={calViewDate}
            onPrev={() => setCalViewDate(d => new Date(d.getFullYear(), d.getMonth() - 1, 1))}
            onNext={() => setCalViewDate(d => new Date(d.getFullYear(), d.getMonth() + 1, 1))}
          />
        </div>
      </div>

      {/* Radar + Recent trades */}
      <div className="radar-grid">
        <div style={{ ...card, display: 'flex', flexDirection: 'column' }}>
          <div style={{ ...lbl, color: '#999', ...lblV2 }}>Performance Radar</div>
          <div style={chartVisible ? { animation: `chartReveal ${uiV2 ? 1000 : ANIM_MS}ms ${uiV2 ? 'cubic-bezier(0.22,1,0.36,1)' : 'ease-out'} both` } : { clipPath: 'inset(0 100% 0 0)' }}>
            <ResponsiveContainer width="100%" height={220}>
              <RadarChart data={radarData} cx="50%" cy="50%" outerRadius="56%" margin={{ top: 18, right: 42, bottom: 18, left: 42 }}>
                <PolarGrid stroke="#1e1e1e" strokeDasharray="3 3" />
                <PolarAngleAxis dataKey="metric" tick={{ fill: '#666', fontSize: 9, fontFamily: 'Inter, sans-serif' }} />
                <PolarRadiusAxis domain={[0, 100]} tick={false} axisLine={false} />
                <Radar name="score" dataKey="score" stroke="rgba(255,255,255,0.5)" fill="rgba(255,255,255,0.04)" strokeWidth={1.5} dot={{ fill: '#fff', r: 2.5, strokeWidth: 0 }} isAnimationActive={false} />
              </RadarChart>
            </ResponsiveContainer>
          </div>
          <div style={{ textAlign: 'center', paddingTop: '12px', borderTop: '1px solid #111', marginTop: 'auto' }}>
            <div style={{ fontSize: '44px', fontWeight: '800', letterSpacing: '-2px', lineHeight: 1, color: '#fff' }}>{overallScore}</div>
            <div style={{ fontSize: '10px', color: '#666', letterSpacing: '0.14em', textTransform: 'uppercase', marginTop: '5px', fontWeight: '600' }}>Overall Score</div>
          </div>
        </div>

        {flags.feedSection !== false && (
        <div style={card}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
            <div style={{ ...lbl, color: '#999', ...lblV2 }}>Recent Trades</div>
            <div style={{ fontSize: '11px', color: '#666' }}>Last 7 entries</div>
          </div>
          {byDate.length === 0 ? (
            <div style={{ textAlign: 'center', padding: '32px 0', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '10px' }}>
              <BookOpen size={28} color="#333" />
              <div style={{ fontSize: '13px', fontWeight: '600', color: '#555' }}>No trades yet</div>
              <div style={{ fontSize: '12px', color: '#444', lineHeight: 1.5 }}>Start journaling your first setup</div>
            </div>
          ) : (
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead>
                <tr>{['Date', 'Symbol', 'Dir', 'R:R', 'P&L'].map(h => <th key={h} style={TH}>{h}</th>)}</tr>
              </thead>
              <tbody>
                {byDate.slice(0, 7).map(t => (
                  <tr key={t.id}>
                    <td style={{ ...TD, color: '#888', fontSize: '12px' }}>{formatDate(t.trade_date)}</td>
                    <td style={{ ...TD, fontWeight: '700', fontSize: '13px' }}>{t.symbol}</td>
                    <td style={TD}><span style={badge(t.direction === 'Long')}>{t.direction}</span></td>
                    <td style={{ ...TD, color: '#888', fontSize: '12px' }}>{t.rr != null ? Number(t.rr).toFixed(1) : '—'}</td>
                    <td style={{ ...TD, fontWeight: '700', whiteSpace: 'nowrap', color: (t.pnl || 0) >= 0 ? '#aaffa0' : '#ff8080', textShadow: (t.pnl || 0) > 0 ? '0 0 20px rgba(170,255,160,0.3)' : (t.pnl || 0) < 0 ? '0 0 20px rgba(255,128,128,0.3)' : 'none' }}>
                      {(t.pnl || 0) >= 0 ? `+$${Math.round(t.pnl)}` : `−$${Math.abs(Math.round(t.pnl))}`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
        )}
      </div>

      <PerformanceAnalytics trades={trades} />
      <PsychologyTracker    trades={trades} />
    </div>
  )
}

// ─── Instruments ─────────────────────────────────────────────
const INSTRUMENTS = {
  Futures: ['NQ', 'ES', 'YM', 'RTY', 'CL', 'GC', 'SI', 'ZB', 'ZN', 'MNQ', 'MES', 'MYM'],
  Forex:   ['EUR/USD','GBP/USD','USD/JPY','USD/CHF','AUD/USD','NZD/USD','USD/CAD','EUR/GBP','EUR/JPY','GBP/JPY','EUR/CHF','AUD/JPY','GBP/CHF','EUR/AUD','EUR/CAD','GBP/AUD','GBP/CAD','AUD/CAD','AUD/CHF','AUD/NZD','CAD/CHF','CAD/JPY','CHF/JPY','EUR/NZD','GBP/NZD','NZD/JPY','NZD/CHF','NZD/CAD','USD/MXN','USD/ZAR','USD/SEK','USD/NOK','USD/DKK','USD/SGD','USD/HKD','USD/TRY','USD/PLN','USD/CZK','USD/HUF','EUR/TRY','EUR/SEK','EUR/NOK','EUR/PLN','GBP/SEK','GBP/NOK','XAU/USD','XAG/USD'],
  Crypto:  ['BTC/USD','ETH/USD','SOL/USD','BNB/USD','XRP/USD','ADA/USD','DOGE/USD','AVAX/USD','MATIC/USD','LINK/USD','DOT/USD','LTC/USD','BCH/USD','UNI/USD','ATOM/USD'],
}

// ─── Symbol Search ────────────────────────────────────────────
function SymbolSearch({ value, onChange }) {
  const [open, setOpen]     = useState(false)
  const [search, setSearch] = useState('')
  const containerRef        = useRef(null)

  useEffect(() => {
    const handler = (e) => { if (containerRef.current && !containerRef.current.contains(e.target)) setOpen(false) }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [])

  const q        = search.toLowerCase()
  const filtered = Object.entries(INSTRUMENTS)
    .map(([cat, syms]) => ({ cat, syms: syms.filter(s => s.toLowerCase().includes(q)) }))
    .filter(g => g.syms.length > 0)

  return (
    <div ref={containerRef} style={{ position: 'relative' }}>
      <div
        onClick={() => setOpen(v => !v)}
        style={{ ...inp, cursor: 'pointer', display: 'flex', justifyContent: 'space-between', alignItems: 'center', userSelect: 'none' }}
      >
        <span style={{ color: value ? '#fff' : '#444' }}>{value || 'Select symbol…'}</span>
        <span style={{ color: '#555', fontSize: '10px', flexShrink: 0 }}>▾</span>
      </div>
      {open && (
        <div style={{
          position: 'absolute', top: 'calc(100% + 4px)', left: 0, right: 0, zIndex: 100,
          background: '#0d0d0d', border: '1px solid #222', borderRadius: '8px',
          boxShadow: '0 12px 40px rgba(0,0,0,0.7)',
          maxHeight: '260px', display: 'flex', flexDirection: 'column', overflow: 'hidden',
        }}>
          <div style={{ padding: '8px', borderBottom: '1px solid #181818', flexShrink: 0 }}>
            <input
              autoFocus
              type="text"
              placeholder="Search symbol…"
              value={search}
              onChange={e => setSearch(e.target.value)}
              onClick={e => e.stopPropagation()}
              style={{ ...inp, padding: '7px 10px', fontSize: '12px' }}
            />
          </div>
          <div style={{ overflowY: 'auto', flex: 1 }}>
            {filtered.map(({ cat, syms }) => (
              <div key={cat}>
                <div style={{ padding: '6px 12px 4px', fontSize: '9px', color: '#555', textTransform: 'uppercase', letterSpacing: '0.12em', fontWeight: '600', position: 'sticky', top: 0, background: '#0d0d0d' }}>
                  {cat}
                </div>
                {syms.map(s => (
                  <div
                    key={s}
                    onMouseDown={() => { onChange(s); setOpen(false); setSearch('') }}
                    onMouseEnter={e => { e.currentTarget.style.background = 'rgba(255,255,255,0.04)'; e.currentTarget.style.color = '#fff' }}
                    onMouseLeave={e => { e.currentTarget.style.background = value === s ? 'rgba(255,255,255,0.05)' : 'transparent'; e.currentTarget.style.color = value === s ? '#fff' : '#aaa' }}
                    style={{ padding: '8px 14px', fontSize: '13px', color: value === s ? '#fff' : '#aaa', background: value === s ? 'rgba(255,255,255,0.05)' : 'transparent', cursor: 'pointer', fontWeight: value === s ? '600' : '400' }}
                  >
                    {s}
                  </div>
                ))}
              </div>
            ))}
            {filtered.length === 0 && (
              <div style={{ padding: '20px', fontSize: '12px', color: '#444', textAlign: 'center' }}>No matches</div>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

// ─── Custom Select ────────────────────────────────────────────
function CustomSelect({ value, onChange, options, placeholder = 'Select…' }) {
  const [open, setOpen] = useState(false)
  const ref = useRef(null)

  useEffect(() => {
    const handler = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false) }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [])

  return (
    <div ref={ref} style={{ position: 'relative' }}>
      <div
        onClick={() => setOpen(v => !v)}
        style={{ ...inp, cursor: 'pointer', display: 'flex', justifyContent: 'space-between', alignItems: 'center', userSelect: 'none' }}
      >
        <span style={{ color: value ? '#fff' : '#444' }}>{value || placeholder}</span>
        <span style={{ color: '#555', fontSize: '10px', flexShrink: 0 }}>▾</span>
      </div>
      {open && (
        <div className="v2dd" style={{
          position: 'absolute', top: 'calc(100% + 4px)', left: 0, right: 0, zIndex: 100,
          background: '#0d0d0d', border: '1px solid #222', borderRadius: '8px',
          boxShadow: '0 12px 40px rgba(0,0,0,0.7)', overflow: 'hidden',
        }}>
          {options.map(opt => (
            <div
              key={opt}
              onMouseDown={() => { onChange(opt); setOpen(false) }}
              onMouseEnter={e => { e.currentTarget.style.background = 'rgba(255,255,255,0.04)'; e.currentTarget.style.color = '#fff' }}
              onMouseLeave={e => { e.currentTarget.style.background = value === opt ? 'rgba(255,255,255,0.05)' : 'transparent'; e.currentTarget.style.color = value === opt ? '#fff' : '#aaa' }}
              style={{ padding: '9px 14px', fontSize: '13px', color: value === opt ? '#fff' : '#aaa', background: value === opt ? 'rgba(255,255,255,0.05)' : 'transparent', cursor: 'pointer', fontWeight: value === opt ? '600' : '400' }}
            >
              {opt}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

// ─── Chart URL helpers ────────────────────────────────────────
function parseChartUrls(raw) {
  if (!raw || raw === '') return []
  try {
    const parsed = JSON.parse(raw)
    if (Array.isArray(parsed)) return parsed.filter(u => typeof u === 'string' && u.startsWith('http'))
    if (typeof parsed === 'string' && parsed.startsWith('http')) return [parsed]
    return []
  } catch {
    // Plain string URL (old format) — treat as single image
    if (typeof raw === 'string' && raw.startsWith('http')) return [raw]
    return []
  }
}

async function uploadImages(files, userId) {
  const urls = []
  for (let i = 0; i < files.length; i++) {
    // checked and redrawn first: no GPS or camera data leaves the device
    const { blob, type, ext } = await cleanImage(files[i])
    const fileName = `${userId}_${Date.now()}_${i}.${ext}`
    const { error } = await supabase.storage
      .from('trade-charts')
      .upload(fileName, blob, { cacheControl: '3600', upsert: false, contentType: type })
    if (error) {
      console.error('Upload error:', error)
      throw new Error(error.message)
    }
    const { data: urlData } = supabase.storage.from('trade-charts').getPublicUrl(fileName)
    urls.push(urlData.publicUrl)
  }
  return urls
}

// ─── Trade Detail Modal ───────────────────────────────────────
function TradeDetailModal({ trade, onClose, onSave, demoMode = false, readOnly = false }) {
  const [form, setForm] = useState({
    symbol:          trade.symbol          || '',
    dir:             trade.direction       || 'Long',
    date:            trade.trade_date      || '',
    session:         trade.session         || 'New York',
    pnl:             trade.pnl != null     ? String(trade.pnl)  : '',
    rr:              trade.rr  != null     ? String(trade.rr)   : '',
    emotional_state: trade.emotional_state || '',
    trade_rating:    trade.trade_rating    || '',
    entry_reason:    trade.entry_reason    || '',
    did_correctly:   trade.did_correctly   || '',
    did_wrong:       trade.did_wrong       || '',
    followed_plan:   trade.followed_plan   || '',
    notes:           trade.notes           || '',
  })
  const [saving,    setSaving]    = useState(false)
  const [uploading, setUploading] = useState(false)
  const [chartUrls, setChartUrls] = useState(() => parseChartUrls(trade.chart_url))
  const [lightbox,  setLightbox]  = useState(null)
  const fileRef = useRef(null)

  const planColors = { YES: '#aaffa0', PARTIALLY: '#ffd080', NO: '#ff8080' }
  const ta = { ...inp, resize: 'vertical', minHeight: '78px', lineHeight: '1.65' }
  const F  = key => e => setForm(f => ({ ...f, [key]: e.target.value }))
  const divider = <div style={{ height: '1px', background: '#141414', margin: '18px 0' }} />

  const save = async () => {
    if (demoMode) { onClose(); return } // silently close in demo mode, no DB write
    setSaving(true)
    const chart_url = chartUrls.length === 0 ? null
      : chartUrls.length === 1 ? chartUrls[0]
      : JSON.stringify(chartUrls)
    const updates = {
      symbol:          form.symbol          || null,
      direction:       form.dir             || null,
      trade_date:      form.date            || null,
      session:         form.session         || null,
      pnl:             parseFloat(form.pnl) || null,
      rr:              parseFloat(form.rr)  || null,
      emotional_state: form.emotional_state || null,
      trade_rating:    form.trade_rating    || null,
      entry_reason:    form.entry_reason    || null,
      did_correctly:   form.did_correctly   || null,
      did_wrong:       form.did_wrong       || null,
      followed_plan:   form.followed_plan   || null,
      notes:           form.notes           || null,
      chart_url,
    }
    const { data, error } = await supabase.from('trades').update(updates).eq('id', trade.id).select().single()
    setSaving(false)
    if (!error) onSave(data)
  }

  const uploadCharts = async (e) => {
    const files = Array.from(e.target.files || [])
    if (!files.length) return
    const toUpload = files.slice(0, 5 - chartUrls.length)
    setUploading(true)
    try {
      const { data: { user } } = await supabase.auth.getUser()
      const newUrls = await uploadImages(toUpload, user.id)
      setChartUrls(prev => [...prev, ...newUrls])
    } catch (err) {
      console.error('Chart upload failed:', err)
      alert(`Upload failed: ${err.message}`)
    }
    setUploading(false)
    e.target.value = ''
  }

  const removeChart = (idx) => setChartUrls(prev => prev.filter((_, i) => i !== idx))

  return createPortal(
    <>
    {lightbox && (
      <div
        style={{ position: 'fixed', top: 0, left: 0, width: '100vw', height: '100vh', background: 'rgba(0,0,0,0.95)', zIndex: 9999, display: 'flex', alignItems: 'center', justifyContent: 'center' }}
        onClick={() => setLightbox(null)}
      >
        <button
          onClick={e => { e.stopPropagation(); setLightbox(null) }}
          style={{ position: 'fixed', top: '20px', right: '20px', width: '44px', height: '44px', borderRadius: '50%', background: '#fff', border: 'none', color: '#000', fontSize: '20px', fontWeight: '700', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 10000 }}
        >✕</button>
        <img src={lightbox} alt="Chart" onClick={e => e.stopPropagation()} style={{ maxWidth: '90vw', maxHeight: '90vh', objectFit: 'contain', borderRadius: '10px' }} />
      </div>
    )}
    <div
      style={{ position: 'fixed', top: 0, left: 0, width: '100vw', height: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'rgba(0,0,0,0.75)', backdropFilter: 'blur(4px)', WebkitBackdropFilter: 'blur(4px)', zIndex: 1200 }}
      onClick={onClose}
    >
      <div
        style={{ position: 'relative', width: '90%', maxWidth: '640px', maxHeight: '90vh', overflowY: 'auto', background: '#0d0d0d', border: '1px solid #1f1f1f', borderRadius: '16px', padding: '32px', boxShadow: '0 32px 100px rgba(0,0,0,0.9)', zIndex: 1201, animation: 'modalIn 0.2s ease both' }}
        onClick={e => e.stopPropagation()}
      >
        {/* Header */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '24px' }}>
          <div style={{ fontSize: '18px', fontWeight: '800', letterSpacing: '-0.5px', color: '#fff' }}>{readOnly ? 'Trade Details' : 'Edit Trade'}</div>
          <button onClick={onClose} style={{ background: 'transparent', border: 'none', color: '#555', cursor: 'pointer', fontSize: '22px', lineHeight: 1, padding: '0 4px' }}>✕</button>
        </div>

        <fieldset disabled={readOnly} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
        {/* Symbol · Direction · Date · Session */}
        <div className="form-grid-4">
          <div>
            <div style={{ ...lbl, marginBottom: '7px', color: '#666' }}>Symbol</div>
            <SymbolSearch value={form.symbol} onChange={s => setForm(f => ({ ...f, symbol: s }))} />
          </div>
          <div>
            <div style={{ ...lbl, marginBottom: '7px', color: '#666' }}>Direction</div>
            <CustomSelect value={form.dir} onChange={v => setForm(f => ({ ...f, dir: v }))} options={['Long', 'Short']} />
          </div>
          <div>
            <div style={{ ...lbl, marginBottom: '7px', color: '#666' }}>Date</div>
            <input type="date" value={form.date} onChange={F('date')} style={{ ...inp, colorScheme: 'dark' }} />
          </div>
          <div>
            <div style={{ ...lbl, marginBottom: '7px', color: '#666' }}>Session</div>
            <CustomSelect value={form.session} onChange={v => setForm(f => ({ ...f, session: v }))} options={['London', 'New York', 'Asian', 'Overlap']} />
          </div>
        </div>

        {divider}

        {/* P&L · R:R */}
        <div className="form-grid-2">
          <div>
            <div style={{ ...lbl, marginBottom: '7px', color: '#666' }}>P&L ($)</div>
            <input type="number" placeholder="0.00" value={form.pnl} onChange={F('pnl')} style={inp} />
          </div>
          <div>
            <div style={{ ...lbl, marginBottom: '7px', color: '#666' }}>R:R</div>
            <input type="number" placeholder="0.00" value={form.rr} onChange={F('rr')} style={inp} />
          </div>
        </div>

        {divider}

        {/* Emotional state + Rating */}
        <div className="form-grid-2" style={{ marginBottom: '18px' }}>
          <div>
            <div style={{ ...lbl, marginBottom: '7px', color: '#999' }}>Emotional State</div>
            <CustomSelect value={form.emotional_state} onChange={v => setForm(f => ({ ...f, emotional_state: v }))} options={['Focused', 'Patient', 'Confident', 'Disciplined', 'Anxious', 'Tired', 'FOMO', 'Revenge']} />
          </div>
          <div>
            <div style={{ ...lbl, marginBottom: '7px', color: '#999' }}>Trade Rating</div>
            <CustomSelect value={form.trade_rating} onChange={v => setForm(f => ({ ...f, trade_rating: v }))} options={['A+ Setup', 'A Setup', 'B Setup', 'C Setup']} />
          </div>
        </div>

        {/* Entry reason */}
        <div style={{ marginBottom: '18px' }}>
          <div style={{ ...lbl, marginBottom: '7px', color: '#999' }}>Trade Entry Reason</div>
          <textarea value={form.entry_reason} onChange={F('entry_reason')} style={ta} placeholder="Why did you take this trade?" />
        </div>

        {/* Did correctly / wrong */}
        <div className="form-grid-2" style={{ marginBottom: '18px' }}>
          <div>
            <div style={{ ...lbl, marginBottom: '7px', color: '#999' }}>What I Did Correctly</div>
            <textarea value={form.did_correctly} onChange={F('did_correctly')} style={ta} placeholder="What went well?" />
          </div>
          <div>
            <div style={{ ...lbl, marginBottom: '7px', color: '#999' }}>What I Did Wrong</div>
            <textarea value={form.did_wrong} onChange={F('did_wrong')} style={ta} placeholder="What could improve?" />
          </div>
        </div>

        {/* Followed plan */}
        <div style={{ marginBottom: '18px' }}>
          <div style={{ ...lbl, marginBottom: '10px', color: '#999' }}>Did I Follow My Plan?</div>
          <div style={{ display: 'flex', gap: '8px' }}>
            {['YES', 'PARTIALLY', 'NO'].map(opt => {
              const active = form.followed_plan === opt
              const c = planColors[opt]
              return (
                <button
                  key={opt}
                  onClick={() => setForm(f => ({ ...f, followed_plan: active ? '' : opt }))}
                  style={{ flex: 1, padding: '10px', borderRadius: '10px', border: active ? `1px solid ${c}` : '1px solid #1c1c1c', background: active ? `${c}12` : 'transparent', color: active ? c : '#555', fontSize: '12px', fontWeight: active ? '700' : '500', cursor: 'pointer', fontFamily: 'inherit', transition: 'all 0.15s', letterSpacing: '0.08em' }}
                >
                  {opt}
                </button>
              )
            })}
          </div>
        </div>

        {/* Notes */}
        <div style={{ marginBottom: '18px' }}>
          <div style={{ ...lbl, marginBottom: '7px', color: '#999' }}>Additional Notes</div>
          <textarea value={form.notes} onChange={F('notes')} style={ta} placeholder="Any other observations..." />
        </div>

        {divider}

        {/* Chart thumbnails */}
        {readOnly && (
          <div style={{ fontSize: '10px', fontWeight: '600', letterSpacing: '0.12em', textTransform: 'uppercase', color: '#888', marginBottom: '10px' }}>Attached Charts</div>
        )}
        {chartUrls.length > 0 && (
          <div style={{ display: 'grid', gridTemplateColumns: chartUrls.length === 1 ? '1fr' : '1fr 1fr', gap: '8px', marginBottom: '10px' }}>
            {chartUrls.map((url, idx) => (
              <div key={idx} style={{ position: 'relative' }}>
                <div className="thumb-wrap" style={{ border: '1px solid #1c1c1c', borderRadius: '8px' }}>
                <img
                  src={url} alt={`Chart ${idx + 1}`}
                  onClick={() => setLightbox(url)}
                  style={{ width: '100%', height: chartUrls.length === 1 ? '200px' : '180px', objectFit: 'cover', display: 'block' }}
                />
                </div>
{!readOnly && (
                <button
                  onClick={() => removeChart(idx)}
                  style={{ position: 'absolute', top: '6px', right: '6px', width: '20px', height: '20px', borderRadius: '50%', background: 'rgba(0,0,0,0.7)', border: '1px solid #555', color: '#ccc', fontSize: '11px', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', fontFamily: 'inherit', lineHeight: 1, padding: 0 }}
                >✕</button>
)}
              </div>
            ))}
          </div>
        )}

        {readOnly && chartUrls.length === 0 && (
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: '8px', padding: '28px', background: '#0a0a0a', border: '1px solid #1c1c1c', borderRadius: '10px', marginBottom: '10px' }}>
            <ImageOff size={22} color="#555" />
            <div style={{ fontSize: '12px', color: '#666' }}>No chart attached</div>
          </div>
        )}

        {/* Upload button */}
        {!readOnly && (
        <div style={{ marginBottom: '22px' }}>
          <input ref={fileRef} type="file" accept="image/*" multiple onChange={uploadCharts} style={{ display: 'none' }} />
          {chartUrls.length < 5 && (
            <button
              onClick={() => fileRef.current?.click()}
              disabled={uploading}
              style={{ background: 'transparent', border: '1px solid #1c1c1c', color: uploading ? '#555' : '#888', borderRadius: '8px', padding: '7px 14px', fontSize: '12px', cursor: uploading ? 'not-allowed' : 'pointer', fontFamily: 'inherit', transition: 'all 0.15s' }}
            >
              {uploading ? 'Uploading…' : chartUrls.length > 0 ? '+ Add more' : '↑ Upload Chart'}
            </button>
          )}
        </div>
)}

        </fieldset>

        {/* Share to Network — creates a privacy-safe trade card in the feed */}
        {!demoMode && trade?.id && !readOnly && (
          <div style={{ display: 'flex', justifyContent: 'center', marginBottom: '14px' }}>
            <Suspense fallback={null}>
              <ShareTradeButton trade={trade} />
            </Suspense>
          </div>
        )}

        {readOnly ? (
          <button style={{ ...btn, width: '100%', background: 'transparent', color: '#aaa', border: '1px solid #1c1c1c' }} onClick={onClose}>Close</button>
        ) : (
          <div style={{ display: 'flex', gap: '8px' }}>
            <button style={{ ...btn, flex: 1, opacity: saving ? 0.6 : 1 }} onClick={save} disabled={saving}>
              {saving ? 'Saving…' : 'Save Changes'}
            </button>
            <button style={{ ...btn, background: 'transparent', color: '#888', border: '1px solid #1c1c1c' }} onClick={onClose}>Cancel</button>
          </div>
        )}
      </div>
    </div>
    </>,
    document.body
  )
}

// ─── Add Trade Modal ──────────────────────────────────────────
// ─── Trade tags ───────────────────────────────────────────────
const TRADE_TAG_OPTIONS = ['ICT Setup', 'Liquidity Sweep', 'FVG', 'OTE', 'Rejection Block', 'News Trade', 'Revenge Trade', 'A+ Setup', 'B Setup', 'C Setup']
const TAG_PALETTE = ['#7cc9ff', '#c28cff', '#5ad1c4', '#ff9f6e', '#9aa7ff', '#e891c4', '#8fd98f']
const TAG_COLOR_OVERRIDE = { 'Revenge Trade': '#ff8080', 'A+ Setup': '#aaffa0', 'A Setup': '#aaffa0', 'C Setup': '#ff9f6e', 'News Trade': '#ffd966' }
const tagColor = (tag) => {
  if (TAG_COLOR_OVERRIDE[tag]) return TAG_COLOR_OVERRIDE[tag]
  let h = 0
  for (let i = 0; i < tag.length; i++) h = (h * 31 + tag.charCodeAt(i)) >>> 0
  return TAG_PALETTE[h % TAG_PALETTE.length]
}
// Small colored pill — used in trade rows and tag pickers.
function TagPill({ tag, size = 'sm' }) {
  const c = tagColor(tag)
  return (
    <span style={{
      display: 'inline-block', padding: size === 'sm' ? '2px 8px' : '4px 10px', borderRadius: '99px',
      fontSize: size === 'sm' ? '10px' : '11px', fontWeight: 600, lineHeight: 1.4,
      color: c, background: `${c}1a`, border: `1px solid ${c}33`, whiteSpace: 'nowrap',
    }}>{tag}</span>
  )
}

function AddTradeModal({ open, onClose, session, onTradeAdded }) {
  const BLANK = {
    symbol: '', dir: 'Long', entry: '', exit: '', pnl: '', rr: '',
    date: '', session: 'New York',
    emotional_state: '', trade_rating: '',
    entry_reason: '', did_correctly: '', did_wrong: '',
    followed_plan: '', notes: '', tags: [],
  }
  const [form,       setForm]       = useState(BLANK)
  const [mode,       setMode]       = useState('simple')
  const [saving,     setSaving]     = useState(false)
  const [err,        setErr]        = useState('')
  const [chartWarn,  setChartWarn]  = useState('')
  const [chartFiles, setChartFiles] = useState([])
  const [lightbox,   setLightbox]   = useState(null)
  const chartInputRef = useRef(null)

  const F  = key => e => setForm(f => ({ ...f, [key]: e.target.value }))
  const ta = { ...inp, resize: 'vertical', minHeight: '78px', lineHeight: '1.65' }
  const divider = <div style={{ height: '1px', background: '#1a1a1a', margin: '20px 0' }} />
  const planColors = { YES: '#aaffa0', PARTIALLY: '#ffd080', NO: '#ff8080' }

  const close = () => {
    setForm(BLANK)
    setErr('')
    setChartWarn('')
    setChartFiles([])
    setLightbox(null)
    setMode('simple')
    onClose()
  }

  const saveTrade = async () => {
    if (!form.symbol) { setErr('Symbol is required.'); return }
    setErr('')
    setChartWarn('')
    setSaving(true)

    let uploadedUrls = []
    if (chartFiles.length > 0) {
      try {
        const { data: { user } } = await supabase.auth.getUser()
        uploadedUrls = await uploadImages(chartFiles, user.id)
      } catch (err) {
        console.error('Chart upload failed:', err)
        setChartWarn(`Image upload failed: ${err.message} — trade saved without chart.`)
      }
    }
    const chart_url = uploadedUrls.length === 0 ? null
      : uploadedUrls.length === 1 ? uploadedUrls[0]
      : JSON.stringify(uploadedUrls)

    const { data, error } = await supabase.from('trades').insert({
      user_id:         session.user.id,
      symbol:          form.symbol,
      direction:       form.dir,
      pnl:             parseFloat(form.pnl)    || null,
      rr:              parseFloat(form.rr)      || null,
      session:         form.session             || null,
      trade_date:      form.date || new Date().toISOString().split('T')[0],
      emotional_state: form.emotional_state     || null,
      trade_rating:    form.trade_rating        || null,
      entry_reason:    form.entry_reason        || null,
      did_correctly:   form.did_correctly       || null,
      did_wrong:       form.did_wrong           || null,
      followed_plan:   form.followed_plan       || null,
      notes:           form.notes               || null,
      entry:           parseFloat(form.entry)   || null,
      exit:            parseFloat(form.exit)    || null,
      tags:            Array.isArray(form.tags) && form.tags.length ? form.tags : null,
      chart_url,
    }).select().single()

    setSaving(false)
    if (error) { setErr(error.message); return }
    onTradeAdded(data)
    close()
  }

  if (!open) return null

  return (
    <>
    {lightbox && (
      <div
        style={{ position: 'fixed', top: 0, left: 0, width: '100vw', height: '100vh', background: 'rgba(0,0,0,0.95)', zIndex: 9999, display: 'flex', alignItems: 'center', justifyContent: 'center' }}
        onClick={() => setLightbox(null)}
      >
        <button
          onClick={e => { e.stopPropagation(); setLightbox(null) }}
          style={{ position: 'fixed', top: '20px', right: '20px', width: '44px', height: '44px', borderRadius: '50%', background: '#fff', border: 'none', color: '#000', fontSize: '20px', fontWeight: '700', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 10000 }}
        >✕</button>
        <img src={lightbox} alt="Chart" onClick={e => e.stopPropagation()} style={{ maxWidth: '90vw', maxHeight: '90vh', objectFit: 'contain', borderRadius: '10px' }} />
      </div>
    )}
    <div
      style={{ position: 'fixed', top: 0, left: 0, width: '100vw', height: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'rgba(0,0,0,0.75)', backdropFilter: 'blur(4px)', WebkitBackdropFilter: 'blur(4px)', zIndex: 1000 }}
      onClick={e => { if (e.target === e.currentTarget) close() }}
    >
      <div
        style={{ position: 'relative', width: '90%', maxWidth: '640px', maxHeight: '90vh', overflowY: 'auto', background: '#0d0d0d', border: '1px solid #1f1f1f', borderRadius: '16px', padding: '32px', boxShadow: '0 32px 100px rgba(0,0,0,0.9)', zIndex: 1001, animation: 'modalIn 0.2s ease both' }}
        onClick={e => e.stopPropagation()}
      >
        {/* ── Header ── */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '20px' }}>
          <div style={{ fontSize: '18px', fontWeight: '800', letterSpacing: '-0.5px', color: '#fff' }}>New Trade Entry</div>
          <button onClick={close} style={{ background: 'transparent', border: 'none', color: '#555', cursor: 'pointer', fontSize: '22px', lineHeight: 1, padding: '0 4px' }}>✕</button>
        </div>

        {/* ── Mode Toggle ── */}
        <div style={{ marginBottom: '24px' }}>
          <div style={{ display: 'inline-flex', background: '#111', border: '1px solid #222', borderRadius: '10px', padding: '3px', gap: '2px' }}>
            {['simple', 'advanced'].map(m => (
              <button
                key={m}
                onClick={() => setMode(m)}
                style={{
                  padding: '6px 20px', borderRadius: '7px', border: 'none',
                  background: mode === m ? '#fff' : 'transparent',
                  color: mode === m ? '#000' : '#555',
                  fontSize: '12px', fontWeight: '600', cursor: 'pointer',
                  fontFamily: 'inherit', letterSpacing: '0.04em',
                  textTransform: 'capitalize', transition: 'all 0.15s',
                }}
              >{m === 'simple' ? 'Simple' : 'Advanced'}</button>
            ))}
          </div>
        </div>

        {err && (
          <div style={{ fontSize: '12px', color: '#ff8080', marginBottom: '16px', padding: '8px 12px', background: 'rgba(255,128,128,0.05)', border: '1px solid rgba(255,128,128,0.15)', borderRadius: '7px' }}>{err}</div>
        )}
        {chartWarn && (
          <div style={{ fontSize: '12px', color: '#ffd080', marginBottom: '16px', padding: '8px 12px', background: 'rgba(255,208,128,0.05)', border: '1px solid rgba(255,208,128,0.15)', borderRadius: '7px' }}>{chartWarn}</div>
        )}

          {mode === 'simple' ? (
            <>
              {/* Symbol · Direction · Date */}
              <div className="form-grid-3">
                <div>
                  <div style={{ ...lbl, marginBottom: '7px', color: '#666' }}>Symbol</div>
                  <SymbolSearch value={form.symbol} onChange={s => setForm(f => ({ ...f, symbol: s }))} />
                </div>
                <div>
                  <div style={{ ...lbl, marginBottom: '7px', color: '#666' }}>Direction</div>
                  <CustomSelect value={form.dir} onChange={v => setForm(f => ({ ...f, dir: v }))} options={['Long', 'Short']} />
                </div>
                <div>
                  <div style={{ ...lbl, marginBottom: '7px', color: '#666' }}>Date</div>
                  <input type="date" value={form.date} onChange={F('date')} style={{ ...inp, colorScheme: 'dark' }} />
                </div>
              </div>

              {divider}

              {/* P&L · R:R */}
              <div className="form-grid-2">
                <div>
                  <div style={{ ...lbl, marginBottom: '7px', color: '#666' }}>P&L ($)</div>
                  <input type="number" placeholder="0.00" value={form.pnl} onChange={F('pnl')} style={inp} />
                </div>
                <div>
                  <div style={{ ...lbl, marginBottom: '7px', color: '#666' }}>R:R</div>
                  <input type="number" placeholder="0.00" value={form.rr} onChange={F('rr')} style={inp} />
                </div>
              </div>

              {divider}

              {/* Notes */}
              <div>
                <textarea
                  placeholder="Quick notes..."
                  value={form.notes} onChange={F('notes')}
                  style={{ ...ta, minHeight: '72px' }}
                />
              </div>

              {divider}

              {/* Chart Upload */}
              <div>
                <input ref={chartInputRef} type="file" accept="image/jpeg,image/png,image/webp" multiple
                  onChange={e => { const picked = Array.from(e.target.files || []); setChartFiles(prev => [...prev, ...picked].slice(0, 5)); e.target.value = '' }}
                  style={{ display: 'none' }}
                />
                {chartFiles.length > 0 && (
                  <div style={{ display: 'grid', gridTemplateColumns: chartFiles.length === 1 ? '1fr' : '1fr 1fr', gap: '8px', marginBottom: '10px' }}>
                    {chartFiles.map((f, idx) => (
                      <div key={idx} style={{ position: 'relative' }}>
                        <div className="thumb-wrap" style={{ border: '1px solid #1c1c1c', borderRadius: '8px' }}>
                          <img
                            src={URL.createObjectURL(f)} alt={`Chart ${idx + 1}`}
                            onClick={() => setLightbox(URL.createObjectURL(f))}
                            style={{ width: '100%', height: chartFiles.length === 1 ? '200px' : '180px', objectFit: 'cover', display: 'block' }}
                          />
                        </div>
                        <button onClick={() => setChartFiles(prev => prev.filter((_, i) => i !== idx))}
                          style={{ position: 'absolute', top: '6px', right: '6px', width: '20px', height: '20px', borderRadius: '50%', background: 'rgba(0,0,0,0.7)', border: '1px solid #555', color: '#ccc', fontSize: '11px', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', fontFamily: 'inherit', lineHeight: 1, padding: 0 }}>✕</button>
                      </div>
                    ))}
                  </div>
                )}
                {chartFiles.length < 5 && (
                  <button onClick={() => chartInputRef.current?.click()}
                    style={{ width: '100%', padding: '12px', background: 'transparent', border: '1px dashed #2a2a2a', borderRadius: '8px', color: '#555', fontSize: '12px', cursor: 'pointer', fontFamily: 'inherit', transition: 'all 0.15s', letterSpacing: '0.04em' }}>
                    {chartFiles.length > 0 ? '+ Add more images' : '↑ Upload Chart'}
                  </button>
                )}
              </div>
            </>
          ) : (
            <>
              {/* Symbol · Direction · Date · Session */}
              <div className="form-grid-4">
                <div>
                  <div style={{ ...lbl, marginBottom: '7px', color: '#666' }}>Symbol</div>
                  <SymbolSearch value={form.symbol} onChange={s => setForm(f => ({ ...f, symbol: s }))} />
                </div>
                <div>
                  <div style={{ ...lbl, marginBottom: '7px', color: '#666' }}>Direction</div>
                  <CustomSelect value={form.dir} onChange={v => setForm(f => ({ ...f, dir: v }))} options={['Long', 'Short']} />
                </div>
                <div>
                  <div style={{ ...lbl, marginBottom: '7px', color: '#666' }}>Date</div>
                  <input type="date" value={form.date} onChange={F('date')} style={{ ...inp, colorScheme: 'dark' }} />
                </div>
                <div>
                  <div style={{ ...lbl, marginBottom: '7px', color: '#666' }}>Session</div>
                  <CustomSelect value={form.session} onChange={v => setForm(f => ({ ...f, session: v }))} options={['London', 'New York', 'Asian', 'Overlap']} />
                </div>
              </div>

              {divider}

              {/* Entry · Exit · P&L · R:R */}
              <div className="form-grid-4">
                {[['Entry Price','entry'],['Exit Price','exit'],['P&L ($)','pnl'],['R:R Ratio','rr']].map(([label, key]) => (
                  <div key={key}>
                    <div style={{ ...lbl, marginBottom: '7px', color: '#666' }}>{label}</div>
                    <input type="number" placeholder="0.00" value={form[key]} onChange={F(key)} style={inp} />
                  </div>
                ))}
              </div>

              {divider}

              {/* Emotional State · Trade Rating */}
              <div className="form-grid-2">
                <div>
                  <div style={{ ...lbl, marginBottom: '7px', color: '#666' }}>Emotional State</div>
                  <CustomSelect value={form.emotional_state} onChange={v => setForm(f => ({ ...f, emotional_state: v }))} options={['Focused', 'Patient', 'Confident', 'Disciplined', 'Anxious', 'Tired', 'FOMO', 'Revenge']} />
                </div>
                <div>
                  <div style={{ ...lbl, marginBottom: '7px', color: '#666' }}>Trade Rating</div>
                  <CustomSelect value={form.trade_rating} onChange={v => setForm(f => ({ ...f, trade_rating: v }))} options={['A+ Setup', 'A Setup', 'B Setup', 'C Setup']} />
                </div>
              </div>

              {divider}

              {/* Trade Entry Reason */}
              <div>
                <div style={{ ...lbl, marginBottom: '7px', color: '#666' }}>Trade Entry Reason</div>
                <textarea
                  placeholder="4h gap bearish bias, saw market open with strong momentum, broke structure at key level..."
                  value={form.entry_reason} onChange={F('entry_reason')}
                  style={{ ...ta, minHeight: '90px' }}
                />
              </div>

              {divider}

              {/* Did Correctly · Did Wrong */}
              <div className="form-grid-2">
                <div>
                  <div style={{ ...lbl, marginBottom: '7px', color: '#666' }}>What I Did Correctly</div>
                  <textarea placeholder="Waited for confirmation, respected my stop loss, sized correctly..." value={form.did_correctly} onChange={F('did_correctly')} style={ta} />
                </div>
                <div>
                  <div style={{ ...lbl, marginBottom: '7px', color: '#666' }}>What I Did Wrong</div>
                  <textarea placeholder="Entered too early, moved stop to breakeven too soon, chased the move..." value={form.did_wrong} onChange={F('did_wrong')} style={ta} />
                </div>
              </div>

              {divider}

              {/* Did I Follow My Plan? */}
              <div>
                <div style={{ ...lbl, marginBottom: '10px', color: '#666' }}>Did I Follow My Plan?</div>
                <div style={{ display: 'flex', gap: '8px' }}>
                  {['YES', 'PARTIALLY', 'NO'].map(opt => {
                    const active = form.followed_plan === opt
                    const c = planColors[opt]
                    return (
                      <button
                        key={opt}
                        onClick={() => setForm(f => ({ ...f, followed_plan: active ? '' : opt }))}
                        style={{
                          flex: 1, padding: '11px', borderRadius: '10px',
                          border: active ? `1px solid ${c}` : '1px solid #1c1c1c',
                          background: active ? `${c}12` : 'transparent',
                          color: active ? c : '#555',
                          fontSize: '12px', fontWeight: active ? '700' : '500',
                          cursor: 'pointer', fontFamily: 'inherit',
                          transition: 'all 0.15s', letterSpacing: '0.08em',
                        }}
                      >{opt}</button>
                    )
                  })}
                </div>
              </div>

              {divider}

              {/* Additional Notes */}
              <div>
                <div style={{ ...lbl, marginBottom: '7px', color: '#666' }}>Additional Notes</div>
                <textarea
                  placeholder="Any other observations, market context, or things to remember next time..."
                  value={form.notes} onChange={F('notes')} style={ta}
                />
              </div>

              {divider}

              {/* Chart Upload */}
              <div>
                <div style={{ ...lbl, marginBottom: '7px', color: '#666' }}>Chart Screenshots</div>
                <input ref={chartInputRef} type="file" accept="image/jpeg,image/png,image/webp" multiple
                  onChange={e => { const picked = Array.from(e.target.files || []); setChartFiles(prev => [...prev, ...picked].slice(0, 5)); e.target.value = '' }}
                  style={{ display: 'none' }}
                />
                {chartFiles.length > 0 && (
                  <div style={{ display: 'grid', gridTemplateColumns: chartFiles.length === 1 ? '1fr' : '1fr 1fr', gap: '8px', marginBottom: '10px' }}>
                    {chartFiles.map((f, idx) => (
                      <div key={idx} style={{ position: 'relative' }}>
                        <div className="thumb-wrap" style={{ border: '1px solid #1c1c1c', borderRadius: '8px' }}>
                          <img
                            src={URL.createObjectURL(f)} alt={`Chart ${idx + 1}`}
                            onClick={() => setLightbox(URL.createObjectURL(f))}
                            style={{ width: '100%', height: chartFiles.length === 1 ? '200px' : '180px', objectFit: 'cover', display: 'block' }}
                          />
                        </div>
                        <button onClick={() => setChartFiles(prev => prev.filter((_, i) => i !== idx))}
                          style={{ position: 'absolute', top: '6px', right: '6px', width: '20px', height: '20px', borderRadius: '50%', background: 'rgba(0,0,0,0.7)', border: '1px solid #555', color: '#ccc', fontSize: '11px', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', fontFamily: 'inherit', lineHeight: 1, padding: 0 }}>✕</button>
                      </div>
                    ))}
                  </div>
                )}
                {chartFiles.length < 5 && (
                  <button onClick={() => chartInputRef.current?.click()}
                    style={{ width: '100%', padding: '12px', background: 'transparent', border: '1px dashed #2a2a2a', borderRadius: '8px', color: '#555', fontSize: '12px', cursor: 'pointer', fontFamily: 'inherit', transition: 'all 0.15s', letterSpacing: '0.04em' }}>
                    {chartFiles.length > 0 ? '+ Add more images' : '↑ Upload Chart'}
                  </button>
                )}
              </div>
            </>
          )}

          {divider}

          {/* Tags (both modes) */}
          <div>
            <div style={{ ...lbl, marginBottom: '7px', color: '#666' }}>Tags</div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
              {[...new Set([...TRADE_TAG_OPTIONS, ...form.tags])].map(tag => {
                const on = form.tags.includes(tag)
                const c = tagColor(tag)
                return (
                  <button key={tag} type="button"
                    onClick={() => setForm(f => ({ ...f, tags: on ? f.tags.filter(x => x !== tag) : [...f.tags, tag] }))}
                    style={{ padding: '6px 11px', borderRadius: '99px', cursor: 'pointer', fontFamily: 'inherit', fontSize: '11.5px', fontWeight: on ? 700 : 500, minHeight: 'auto', transition: 'all 0.15s',
                      border: `1px solid ${on ? c + '88' : '#1c1c1c'}`, background: on ? `${c}1a` : 'transparent', color: on ? c : '#777' }}>
                    {tag}
                  </button>
                )
              })}
            </div>
            <input
              placeholder="+ Add custom tag, press Enter"
              onKeyDown={e => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  const v = e.target.value.trim()
                  if (v && !form.tags.includes(v)) setForm(f => ({ ...f, tags: [...f.tags, v] }))
                  e.target.value = ''
                }
              }}
              style={{ ...inp, marginTop: '10px' }}
            />
          </div>

          {/* Footer */}
          <div style={{ display: 'flex', gap: '8px', marginTop: '26px' }}>
            <button style={{ ...btn, flex: 1, opacity: saving ? 0.6 : 1 }} onClick={saveTrade} disabled={saving}>
              {saving ? 'Saving…' : 'Save Trade'}
            </button>
            <button style={{ ...btn, background: 'transparent', color: '#888', border: '1px solid #1c1c1c' }} onClick={close}>
              Cancel
            </button>
        </div>
      </div>
    </div>
    </>
  )
}

// ─── Trade Log ────────────────────────────────────────────────
function Trades({ trades, session, onTradeAdded, onTradeDeleted, onTradeUpdated, onAddTrade, loading, demoMode = false, readOnly = false }) {
  if (loading) return <TradesSkeleton />
  const uiV2 = useUIV2()
  const [selectedTrade, setSelectedTrade] = useState(null)
  const [csvPreview, setCsvPreview]     = useState(null)
  const [csvImporting, setCsvImporting] = useState(false)
  const [csvSuccess, setCsvSuccess]     = useState('')
  const [csvError, setCsvError]         = useState('')
  const csvInputRef                     = useRef(null)

  const parseCSV = (text) => {
    const lines   = text.trim().split(/\r?\n/)
    const headers = lines[0].split(',').map(h => h.trim().replace(/"/g, '').toLowerCase())
    return lines.slice(1)
      .map(line => {
        const vals = line.split(',').map(v => v.trim().replace(/"/g, ''))
        const row  = {}
        headers.forEach((h, i) => { row[h] = vals[i] ?? '' })
        return {
          trade_date:    row['trade_date'] || row['date'] || '',
          symbol:        row['symbol']        || '',
          direction:     row['direction']     || '',
          pnl:           parseFloat(row['pnl'])  || null,
          rr:            parseFloat(row['rr'])   || null,
          followed_plan: row['followed_plan'] || '',
        }
      })
      .filter(r => r.symbol)
  }

  const handleCSVFile = (e) => {
    const file = e.target.files[0]
    if (!file) return
    const reader = new FileReader()
    reader.onload = (ev) => {
      const parsed = parseCSV(ev.target.result)
      setCsvPreview(parsed)
      setCsvSuccess('')
      setCsvError('')
    }
    reader.readAsText(file)
    e.target.value = ''
  }

  const importAll = async () => {
    setCsvImporting(true)
    setCsvError('')
    const rows = csvPreview.map(r => ({
      user_id:       session.user.id,
      trade_date:    r.trade_date || new Date().toISOString().split('T')[0],
      symbol:        r.symbol,
      direction:     r.direction     || null,
      pnl:           r.pnl,
      rr:            r.rr,
      followed_plan: r.followed_plan || null,
    }))
    const { data, error } = await supabase.from('trades').insert(rows).select()
    setCsvImporting(false)
    if (error) { setCsvError(error.message); return }
    data.forEach(t => onTradeAdded(t))
    setCsvSuccess(`${data.length} trade${data.length !== 1 ? 's' : ''} imported successfully.`)
    setCsvPreview(null)
  }

  const deleteTrade = async (id) => {
    if (demoMode) return // silently ignore in demo mode
    await supabase.from('trades').delete().eq('id', id)
    onTradeDeleted(id)
  }

  // Hall of Fame — admin can feature any trade
  const isAdmin = isSuperAdmin(session?.user?.email)
  const featureTrade = async (trade) => {
    if (demoMode) return
    if (!confirm(`Feature this ${trade.symbol} ${trade.direction} (${trade.pnl >= 0 ? '+' : '−'}$${Math.abs(Math.round(trade.pnl))}) in the Hall of Fame?`)) return
    try {
      const { error } = await supabase.from('hall_of_fame').insert({
        trade_id: trade.id,
        user_id: trade.user_id || session.user.id,
        featured_by: session.user.id,
      })
      if (error) throw error
      toast.success('Featured in Hall of Fame 🏆')
    } catch (e) {
      console.error('[feature]', e)
      toast.error(`Couldn't feature — ${e.message}`)
    }
  }

  const sorted = [...trades].sort((a, b) => new Date(b.trade_date) - new Date(a.trade_date))

  return (
    <div className="page-wrap" style={{ animation: 'pageEnter 0.2s ease-out both' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', marginBottom: '24px' }}>
        <div>
          <h1 style={{ fontSize: '28px', fontWeight: uiV2 ? '700' : '800', letterSpacing: uiV2 ? '-0.02em' : '-1px', color: 'var(--text-hi)', margin: 0 }}>Trade Log</h1>
        </div>
        {!readOnly && (
        <div style={{ display: 'flex', gap: '8px' }}>
          <input ref={csvInputRef} type="file" accept=".csv" onChange={handleCSVFile} style={{ display: 'none' }} />
          <button
            style={{ ...btn, background: 'transparent', color: '#888', border: '1px solid #1c1c1c' }}
            onClick={() => { setCsvPreview(null); setCsvSuccess(''); setCsvError(''); csvInputRef.current?.click() }}
          >
            ↑ Import CSV
          </button>
          <button style={btn} onClick={onAddTrade}>
            + Add Trade
          </button>
        </div>
        )}
      </div>

      {/* CSV success banner */}
      {csvSuccess && (
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: 'rgba(170,255,160,0.05)', border: '1px solid rgba(170,255,160,0.15)', borderRadius: '10px', padding: '12px 18px', marginBottom: '14px', fontSize: '13px', color: '#aaffa0' }}>
          <span>✓ {csvSuccess}</span>
          <button onClick={() => setCsvSuccess('')} style={{ background: 'transparent', border: 'none', color: '#aaffa0', cursor: 'pointer', fontSize: '15px', lineHeight: 1, padding: '0 2px', fontFamily: 'inherit' }}>✕</button>
        </div>
      )}

      {/* CSV preview */}
      {csvPreview && (
        <div style={{ ...card, marginBottom: '16px', borderColor: '#222' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '18px' }}>
            <div>
              <div style={{ ...lbl, color: '#999', marginBottom: '5px' }}>CSV Import Preview</div>
              <div style={{ fontSize: '16px', fontWeight: '700', color: '#fff', letterSpacing: '-0.3px' }}>
                {csvPreview.length} trade{csvPreview.length !== 1 ? 's' : ''} found
              </div>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              {csvError && <span style={{ fontSize: '12px', color: '#ff8080' }}>{csvError}</span>}
              <button
                style={{ ...btn, opacity: csvImporting || csvPreview.length === 0 ? 0.6 : 1 }}
                onClick={importAll}
                disabled={csvImporting || csvPreview.length === 0}
              >
                {csvImporting ? 'Importing…' : `Import All (${csvPreview.length})`}
              </button>
              <button
                style={{ ...btn, background: 'transparent', color: '#888', border: '1px solid #1c1c1c' }}
                onClick={() => { setCsvPreview(null); setCsvError('') }}
              >
                Cancel
              </button>
            </div>
          </div>
          <div className="table-scroll">
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead>
                <tr>{['Date','Symbol','Direction','P&L','R:R','Followed Plan'].map(h => <th key={h} style={TH}>{h}</th>)}</tr>
              </thead>
              <tbody>
                {csvPreview.map((t, i) => (
                  <tr key={i} className="trade-row">
                    <td style={{ ...TD, color: '#888', fontSize: '12px' }}>{t.trade_date || '—'}</td>
                    <td style={{ ...TD, fontWeight: '700' }}>{t.symbol}</td>
                    <td style={TD}>{t.direction ? <span style={badge(t.direction === 'Long')}>{t.direction}</span> : <span style={{ color: '#555' }}>—</span>}</td>
                    <td style={{ ...TD, fontWeight: '700', color: (t.pnl ?? 0) >= 0 ? '#aaffa0' : '#ff8080' }}>
                      {t.pnl != null ? `${t.pnl >= 0 ? '+' : '−'}$${Math.abs(t.pnl)}` : '—'}
                    </td>
                    <td style={{ ...TD, color: '#888', fontSize: '12px' }}>{t.rr ?? '—'}</td>
                    <td style={{ ...TD, color: '#888', fontSize: '12px' }}>{t.followed_plan || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <div style={card}>
        {sorted.length === 0 ? (
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '12px', padding: '64px 24px', textAlign: 'center' }}>
            <BookOpen size={36} color="#333" />
            <div style={{ fontSize: '17px', fontWeight: '700', color: 'var(--text-hi)' }}>No trades yet</div>
            <div style={{ fontSize: '13px', color: 'var(--text-lo)', lineHeight: 1.6 }}>Start journaling your first setup to see your stats here</div>
            <button style={{ ...btn, marginTop: '8px' }} onClick={onAddTrade}>+ Add Trade</button>
          </div>
        ) : (
          <div className="table-scroll">
            <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: '580px' }}>
              <thead>
                <tr>
                  {['Date', 'Symbol', 'Direction', 'R:R', 'P&L', 'Session', 'Result', ''].map((h, i) => (
                    <th key={i} style={TH}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {sorted.map(t => {
                  const pnlNum = parseFloat(t.pnl) || 0
                  const isWin  = pnlNum > 0
                  const isLoss = pnlNum < 0
                  const pnlColor  = isWin ? '#aaffa0' : isLoss ? '#ff8080' : '#888'
                  const pnlShadow = isWin ? '0 0 20px rgba(170,255,160,0.3)' : isLoss ? '0 0 20px rgba(255,128,128,0.3)' : 'none'
                  const pnlDisplay = isWin
                    ? `+$${Math.round(pnlNum).toLocaleString()}`
                    : isLoss
                    ? `−$${Math.abs(Math.round(pnlNum)).toLocaleString()}`
                    : '$0'
                  const resultLabel = isWin ? 'Win' : isLoss ? 'Loss' : 'BE'
                  const resultStyle = isWin ? badge(true) : isLoss ? badge(false) : badgeBE
                  return (
                    <tr
                      key={t.id}
                      className="trade-row"
                      onClick={() => setSelectedTrade(t)}
                      style={{ cursor: 'pointer' }}
                    >
                      <td style={{ ...TD, color: 'var(--text-lo)', fontSize: '12px', whiteSpace: 'nowrap' }}>{formatDate(t.trade_date)}</td>
                      <td style={{ ...TD, fontWeight: '700', fontSize: '13px' }}>
                        <div>{t.symbol}</div>
                        {Array.isArray(t.tags) && t.tags.length > 0 && (
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px', marginTop: '5px' }}>
                            {t.tags.slice(0, 3).map(tag => <TagPill key={tag} tag={tag} />)}
                            {t.tags.length > 3 && <span style={{ fontSize: '10px', color: '#666', fontWeight: 500 }}>+{t.tags.length - 3}</span>}
                          </div>
                        )}
                      </td>
                      <td style={TD}><span style={badge(t.direction === 'Long')}>{t.direction}</span></td>
                      <td style={{ ...TD, color: 'var(--text-md)', fontSize: '12px' }}>{t.rr != null ? Number(t.rr).toFixed(1) : '—'}</td>
                      <td style={{ ...TD, fontWeight: '700', color: pnlColor, textShadow: pnlShadow, whiteSpace: 'nowrap' }}>{pnlDisplay}</td>
                      <td style={{ ...TD, color: 'var(--text-lo)', fontSize: '12px' }}>{t.session || '—'}</td>
                      <td style={TD}><span style={resultStyle}>{resultLabel}</span></td>
                      <td style={TD}>
                        <div style={{ display: 'flex', gap: '4px', alignItems: 'center', justifyContent: 'flex-end' }}>
                          {!readOnly && isAdmin && !demoMode && (
                            <button
                              onClick={e => { e.stopPropagation(); featureTrade(t) }}
                              style={{ background: 'transparent', border: '1px solid transparent', color: '#5a4500', fontSize: '13px', cursor: 'pointer', padding: '3px 6px', borderRadius: '6px', fontFamily: 'inherit', transition: 'all 0.15s', minHeight: 'auto', lineHeight: 1 }}
                              onMouseEnter={e => { e.currentTarget.style.color = '#FFD700'; e.currentTarget.style.background = 'rgba(255,215,0,0.05)' }}
                              onMouseLeave={e => { e.currentTarget.style.color = '#5a4500'; e.currentTarget.style.background = 'transparent' }}
                              title="Feature in Hall of Fame"
                            >🏆</button>
                          )}
                          {!readOnly && (
                          <button
                            className="del-btn"
                            onClick={e => { e.stopPropagation(); deleteTrade(t.id) }}
                            style={{ background: 'transparent', border: '1px solid transparent', color: '#444', fontSize: '11px', cursor: 'pointer', padding: '3px 8px', borderRadius: '6px', fontFamily: 'inherit', transition: 'all 0.15s' }}
                            title="Delete trade"
                          >✕</button>
                          )}
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {selectedTrade && (
        <TradeDetailModal
          trade={selectedTrade}
          onClose={() => setSelectedTrade(null)}
          onSave={updated => { onTradeUpdated(updated); setSelectedTrade(null) }}
          demoMode={demoMode}
          readOnly={readOnly}
        />
      )}
    </div>
  )
}

// ─── News Calendar ────────────────────────────────────────────
function NewsSkeleton() {
  const cardRow = { background: 'var(--card-bg)', border: '1px solid var(--card-border)', borderRadius: '12px', padding: '13px 18px', display: 'flex', alignItems: 'center', gap: '14px', marginBottom: '6px' }
  return (
    <div className="page-wrap" style={{ animation: 'pageEnter 0.2s ease-out both' }}>
      <div style={{ marginBottom: '24px' }}>
        <Sk w={70} h={10} style={{ marginBottom: '10px' }} />
        <Sk w={190} h={30} />
      </div>
      <div style={{ display: 'flex', gap: '8px', marginBottom: '24px' }}>
        {[55, 52, 72, 52].map((w, i) => <Sk key={i} w={w} h={30} style={{ borderRadius: '99px' }} />)}
        <Sk w={100} h={30} style={{ borderRadius: '8px' }} />
      </div>
      {[4, 3, 2].map((count, gi) => (
        <div key={gi} style={{ marginBottom: '28px' }}>
          <Sk w={180} h={12} style={{ marginBottom: '12px' }} />
          {[...Array(count)].map((_, i) => (
            <div key={i} style={cardRow}>
              <Sk w={8} h={8} style={{ borderRadius: '50%', flexShrink: 0 }} />
              <Sk w={56} h={11} style={{ flexShrink: 0 }} />
              <Sk w={38} h={22} style={{ borderRadius: '6px', flexShrink: 0 }} />
              <Sk w="35%" h={13} />
              <div style={{ marginLeft: 'auto', display: 'flex', gap: '14px' }}>
                <Sk w={36} h={11} />
                <Sk w={36} h={11} />
                <Sk w={36} h={11} />
              </div>
            </div>
          ))}
        </div>
      ))}
    </div>
  )
}

// Fallback data used when all proxies fail — realistic events for the current week
const NEWS_FALLBACK = (() => {
  const now = new Date()
  const dow = now.getDay()
  const mon = new Date(now)
  mon.setDate(now.getDate() - (dow === 0 ? 6 : dow - 1))
  mon.setHours(0, 0, 0, 0)
  const dt = (daysFromMon, h, m) => {
    const d = new Date(mon); d.setDate(mon.getDate() + daysFromMon); d.setHours(h, m, 0, 0); return d.toISOString()
  }
  return [
    { title: 'CPI m/m',                     country: 'USD', date: dt(1, 8, 30),  impact: 'High',   forecast: '0.3%',    previous: '0.2%'    },
    { title: 'Core CPI m/m',                country: 'USD', date: dt(1, 8, 30),  impact: 'High',   forecast: '0.3%',    previous: '0.3%'    },
    { title: 'Unemployment Rate',            country: 'EUR', date: dt(1, 10, 0),  impact: 'Medium', forecast: '6.1%',    previous: '6.2%'    },
    { title: 'PPI m/m',                     country: 'USD', date: dt(2, 8, 30),  impact: 'Medium', forecast: '0.2%',    previous: '0.1%'    },
    { title: 'Retail Sales m/m',            country: 'GBP', date: dt(2, 9, 30),  impact: 'High',   forecast: '0.4%',    previous: '-0.3%'   },
    { title: 'Trade Balance',               country: 'USD', date: dt(3, 8, 30),  impact: 'Medium', forecast: '-$65.5B', previous: '-$68.9B' },
    { title: 'FOMC Meeting Minutes',        country: 'USD', date: dt(3, 14, 0),  impact: 'High',   forecast: '',        previous: ''        },
    { title: 'BOE Interest Rate Decision',  country: 'GBP', date: dt(3, 12, 0),  impact: 'High',   forecast: '5.25%',   previous: '5.25%'   },
    { title: 'Jobless Claims',              country: 'USD', date: dt(4, 8, 30),  impact: 'Medium', forecast: '215K',    previous: '220K'    },
    { title: 'GDP q/q',                     country: 'EUR', date: dt(4, 10, 0),  impact: 'High',   forecast: '0.3%',    previous: '0.1%'    },
    { title: 'Non-Farm Payrolls',           country: 'USD', date: dt(5, 8, 30),  impact: 'High',   forecast: '180K',    previous: '187K'    },
    { title: 'Unemployment Rate',           country: 'USD', date: dt(5, 8, 30),  impact: 'High',   forecast: '3.9%',    previous: '3.9%'    },
    { title: 'Average Hourly Earnings m/m', country: 'USD', date: dt(5, 8, 30),  impact: 'High',   forecast: '0.3%',    previous: '0.4%'    },
    { title: 'Michigan Consumer Sentiment', country: 'USD', date: dt(5, 10, 0),  impact: 'Medium', forecast: '78.0',    previous: '77.2'    },
  ]
})()

const NEWS_CACHE_TTL = 60 * 60 * 1000 // 1 hour

// ─── Network (seeded mock data for the trading ecosystem) ─────
const NETWORK_SEED_CREATORS = [
  { id: 1, name: 'Eugene',  bio: 'Futures trader since 2019. ICT methodology, NY killzone specialist.', strategy: 'ICT · Futures', twitter: 'eug777fx', instagram: 'eugene_trades', avatar_url: null, user_id: null },
  { id: 2, name: 'Carlos',  bio: 'Forex + Gold. London session focus. Smart Money Concepts + price action.',     strategy: 'SMC · Forex',   twitter: 'carlos_fx',  instagram: 'carlos.trades',     avatar_url: null, user_id: null },
]

const _inDays = (d) => { const x = new Date(); x.setDate(x.getDate() + d); return x.toISOString() }

const NETWORK_SEED_SESSIONS = [
  { id: 1, title: 'Live NQ Market Open Analysis', description: 'Live coverage of the New York open. ICT killzone setup walkthrough.', type: 'LIVE',       scheduled_at: _inDays(1), duration_min: 90, zoom_link: 'https://zoom.us/j/example1', youtube_url: '', is_live: false, creator_id: 1 },
  { id: 2, title: 'Trading Psychology Workshop',  description: 'How to handle losing streaks and avoid revenge trading.',              type: 'PSYCHOLOGY', scheduled_at: _inDays(4), duration_min: 60, zoom_link: 'https://zoom.us/j/example2', youtube_url: '', is_live: false, creator_id: 2 },
]

const NETWORK_SEED_REPLAYS = [
  { id: 101, title: 'NFP Friday Breakdown',                 youtube_url: 'https://youtube.com/watch?v=dQw4w9WgXcQ', creator_id: 1, recorded_at: _inDays(-7),  duration: '12:34' },
  { id: 102, title: 'XAUUSD London Session Anatomy',        youtube_url: 'https://youtube.com/watch?v=dQw4w9WgXcQ', creator_id: 2, recorded_at: _inDays(-14), duration: '18:02' },
  { id: 103, title: 'How I Recovered From a -$2k Week',     youtube_url: 'https://youtube.com/watch?v=dQw4w9WgXcQ', creator_id: 1, recorded_at: _inDays(-21), duration: '23:15' },
]

const NETWORK_SEED_BREAKDOWNS = [
  { id: 201, title: 'NQ Long +$480 — Clean Sweep + iFVG',          symbol: 'NQ',     direction: 'Long',  outcome: 'WIN',  youtube_url: 'https://youtube.com/watch?v=dQw4w9WgXcQ', description: 'Liquidity sweep below previous low, iFVG entry on the 1m, held to NY killzone target.', lessons: 'Patience on entry. Trust the model. Don\'t exit early on the first pullback.', creator_id: 1 },
  { id: 202, title: 'XAUUSD Short -$250 — Counter Trend Mistake',  symbol: 'XAUUSD', direction: 'Short', outcome: 'LOSS', youtube_url: 'https://youtube.com/watch?v=dQw4w9WgXcQ', description: 'Shorted into a strong daily bullish bias. No structural confirmation, just FOMO.',     lessons: 'Always respect HTF bias. Counter-trend needs textbook reversal — not a hunch.',         creator_id: 2 },
  { id: 203, title: 'NQ Short +$650 — Distribution Top',           symbol: 'NQ',     direction: 'Short', outcome: 'WIN',  youtube_url: 'https://youtube.com/watch?v=dQw4w9WgXcQ', description: 'EQH sweep + distribution complete. Took the iFVG short at 10am NY.',                description: 'Wait for the sweep. Distribution before entry is non-negotiable.',                   creator_id: 1, lessons: 'Wait for the sweep. Distribution before entry is non-negotiable.' },
]

const _today = () => new Date().toISOString().slice(0, 10)
const _addDays = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10) }

const NETWORK_SEED_CHALLENGES = [
  {
    id: 1,
    title: 'No Revenge Trading Week',
    description: 'A full week of disciplined trading — no chasing losses, no doubling down. Prove you can step away when the plan says stop.',
    rules: 'Max 3 trades per day. No re-entry within 30 minutes of a loss. Daily journal required.',
    reward: 'Featured on weekly leaderboard + badge on profile',
    start_date: _addDays(-2),
    end_date: _addDays(5),
    created_at: _addDays(-3),
  },
  {
    id: 2,
    title: 'A+ Setups Only Challenge',
    description: 'Trade only your highest-conviction setups for the entire week. Patience over frequency. Quality over quantity.',
    rules: 'Only A or A+ rated setups. Mandatory pre-trade screenshot. Max 1 trade per day.',
    reward: '1:1 mentorship session with Eugene',
    start_date: _addDays(8),
    end_date: _addDays(14),
    created_at: _addDays(-1),
  },
]

const NETWORK_SEED_CHALLENGE_PARTICIPANTS = [
  { id: 1, challenge_id: 1, user_id: 'demo-1', user_name: 'Carlos',  joined_at: _addDays(-1) },
  { id: 2, challenge_id: 1, user_id: 'demo-2', user_name: 'Mia',     joined_at: _addDays(-1) },
  { id: 3, challenge_id: 1, user_id: 'demo-3', user_name: 'Jordan',  joined_at: _today() },
  { id: 4, challenge_id: 1, user_id: 'demo-4', user_name: 'Lina',    joined_at: _today() },
  { id: 5, challenge_id: 1, user_id: 'demo-5', user_name: 'Marcus',  joined_at: _today() },
]

const RESOURCE_CATEGORIES = ['Playbooks', 'Psychology', 'Risk Management', 'Strategy', 'Tools']
const RESOURCE_TYPES      = ['PDF', 'VIDEO', 'LINK', 'TEMPLATE']

const NETWORK_SEED_RESOURCES = [
  {
    id: 1,
    title: 'ICT Killzone Playbook',
    description: 'Complete playbook for the New York killzone — entry models, liquidity reading, and risk parameters. Used daily by Eugene since 2022.',
    category: 'Playbooks',
    resource_type: 'PDF',
    url: 'https://example.com/ict-killzone-playbook.pdf',
    file_size: '2.4 MB',
    created_at: _addDays(-12),
  },
  {
    id: 2,
    title: 'Beating Revenge Trading',
    description: 'A 45-minute video covering the psychology of revenge trading, why it happens, and a 4-step interruption protocol that actually works.',
    category: 'Psychology',
    resource_type: 'VIDEO',
    url: 'https://youtube.com/watch?v=dQw4w9WgXcQ',
    file_size: '45 min',
    created_at: _addDays(-7),
  },
  {
    id: 3,
    title: 'Position Size Calculator',
    description: 'Spreadsheet template that auto-calculates position size, max risk, and R multiples. Drop in your account size and stop distance.',
    category: 'Risk Management',
    resource_type: 'TEMPLATE',
    url: 'https://example.com/position-size-calculator.xlsx',
    file_size: '120 KB',
    created_at: _addDays(-3),
  },
]

// Load from localStorage with seed fallback (admin can edit; persists in browser)
const loadNetwork = (key, seed) => {
  try {
    const stored = localStorage.getItem(key)
    if (stored) {
      const parsed = JSON.parse(stored)
      if (Array.isArray(parsed)) return parsed
    }
  } catch {}
  try { localStorage.setItem(key, JSON.stringify(seed)) } catch {}
  return seed
}
const saveNetwork = (key, data) => { try { localStorage.setItem(key, JSON.stringify(data)) } catch {} }

// Extract YouTube video ID from any common URL form
const ytId = (url) => {
  if (!url || typeof url !== 'string') return null
  const m = url.match(/(?:youtu\.be\/|youtube\.com\/(?:watch\?v=|embed\/|v\/|shorts\/))([\w-]{11})/)
  return m ? m[1] : null
}


// ─── Demo Mode ────────────────────────────────────────────────
const DEMO_TRADES = [
  // ─── JANUARY: strong start, building confidence (12W/7L/1BE, ~+$3,140) ───
  { id:'dx01', symbol:'NQ',      direction:'Long',  pnl:350,  rr:2.0, session:'New York', trade_date:'2026-01-02', emotional_state:'Focused',     trade_rating:'A Setup',  entry_reason:'NY open BOS, 5m FVG entry, HTF bullish bias',           did_correctly:'Waited for confirmation, sized properly',     did_wrong:'',                                                  followed_plan:'YES',       notes:'Strong start to the year' },
  { id:'dx02', symbol:'NQ',      direction:'Long',  pnl:280,  rr:1.8, session:'New York', trade_date:'2026-01-05', emotional_state:'Patient',     trade_rating:'A Setup',  entry_reason:'Liquidity sweep below prev day low, clean reversal',    did_correctly:'Patient on the sweep before pulling trigger',  did_wrong:'',                                                  followed_plan:'YES',       notes:'' },
  { id:'dx03', symbol:'XAUUSD',  direction:'Long',  pnl:510,  rr:2.6, session:'London',   trade_date:'2026-01-06', emotional_state:'Focused',     trade_rating:'A+ Setup', entry_reason:'4H FVG fill, London session, strong push',              did_correctly:'Trusted HTF bias, held to TP',                 did_wrong:'',                                                  followed_plan:'YES',       notes:'Textbook 4H FVG' },
  { id:'dx04', symbol:'NQ',      direction:'Short', pnl:-185, rr:-1,  session:'New York', trade_date:'2026-01-07', emotional_state:'Anxious',     trade_rating:'B Setup',  entry_reason:'Caught a sweep but no clear BOS',                       did_correctly:'',                                              did_wrong:'Should have waited for cleaner structure break',   followed_plan:'PARTIALLY', notes:'' },
  { id:'dx05', symbol:'ES',      direction:'Long',  pnl:-210, rr:-1,  session:'New York', trade_date:'2026-01-08', emotional_state:'Anxious',     trade_rating:'B Setup',  entry_reason:'Pullback into demand, weak confirmation',               did_correctly:'',                                              did_wrong:'Sized too aggressively for B setup',                followed_plan:'PARTIALLY', notes:'' },
  { id:'dx06', symbol:'NQ',      direction:'Long',  pnl:340,  rr:2.0, session:'New York', trade_date:'2026-01-09', emotional_state:'Focused',     trade_rating:'A Setup',  entry_reason:'10am NY killzone, premium array entry on retracement',  did_correctly:'Stuck to the plan, took partials',             did_wrong:'',                                                  followed_plan:'YES',       notes:'' },
  { id:'dx07', symbol:'XAUUSD',  direction:'Long',  pnl:380,  rr:2.2, session:'London',   trade_date:'2026-01-12', emotional_state:'Patient',     trade_rating:'A Setup',  entry_reason:'London FVG, clean SMT confirmation vs DXY',             did_correctly:'Patience on entry',                            did_wrong:'',                                                  followed_plan:'YES',       notes:'' },
  { id:'dx08', symbol:'NQ',      direction:'Short', pnl:310,  rr:1.9, session:'New York', trade_date:'2026-01-13', emotional_state:'Focused',     trade_rating:'A Setup',  entry_reason:'iFVG inversion, distribution phase clear',              did_correctly:'Sized properly, no FOMO',                      did_wrong:'',                                                  followed_plan:'YES',       notes:'' },
  { id:'dx09', symbol:'EUR/USD', direction:'Short', pnl:-205, rr:-1,  session:'London',   trade_date:'2026-01-14', emotional_state:'Impatient',   trade_rating:'B Setup',  entry_reason:'Tried to short into support',                            did_correctly:'',                                              did_wrong:'Fought structure — entered at a poor level',        followed_plan:'NO',        notes:'Reminder: respect the structure' },
  { id:'dx10', symbol:'NQ',      direction:'Long',  pnl:400,  rr:2.3, session:'New York', trade_date:'2026-01-15', emotional_state:'Confident',   trade_rating:'A Setup',  entry_reason:'Daily bias bullish, NY sweep + reclaim',                did_correctly:'Trusted the daily bias',                       did_wrong:'',                                                  followed_plan:'YES',       notes:'' },
  { id:'dx11', symbol:'ES',      direction:'Short', pnl:-170, rr:-1,  session:'New York', trade_date:'2026-01-16', emotional_state:'Anxious',     trade_rating:'C Setup',  entry_reason:'Late entry into a move that already happened',          did_correctly:'',                                              did_wrong:'Chased — should have waited for next setup',        followed_plan:'NO',        notes:'' },
  { id:'dx12', symbol:'NQ',      direction:'Long',  pnl:470,  rr:2.5, session:'New York', trade_date:'2026-01-20', emotional_state:'Focused',     trade_rating:'A Setup',  entry_reason:'Open drive setup, FVG hold, premium TP',                did_correctly:'Held for full target',                         did_wrong:'',                                                  followed_plan:'YES',       notes:'' },
  { id:'dx13', symbol:'XAUUSD',  direction:'Short', pnl:-250, rr:-1,  session:'London',   trade_date:'2026-01-21', emotional_state:'Tired',       trade_rating:'B Setup',  entry_reason:'HTF resistance but momentum already faded',             did_correctly:'',                                              did_wrong:'Sized up to recover — wrong call',                  followed_plan:'PARTIALLY', notes:'Lesson: don\'t trade tired' },
  { id:'dx14', symbol:'NQ',      direction:'Long',  pnl:-200, rr:-1,  session:'New York', trade_date:'2026-01-22', emotional_state:'Tired',       trade_rating:'C Setup',  entry_reason:'Forced a trade after a slow morning',                   did_correctly:'',                                              did_wrong:'Should have skipped — no setup',                    followed_plan:'NO',        notes:'No trade is a trade' },
  { id:'dx15', symbol:'NQ',      direction:'Short', pnl:0,    rr:0,   session:'New York', trade_date:'2026-01-23', emotional_state:'Focused',     trade_rating:'B Setup',  entry_reason:'Sweep entry, but momentum stalled near entry',          did_correctly:'Took breakeven instead of holding for hope',   did_wrong:'',                                                  followed_plan:'YES',       notes:'BE — managed risk well' },
  { id:'dx16', symbol:'ES',      direction:'Long',  pnl:230,  rr:1.5, session:'New York', trade_date:'2026-01-26', emotional_state:'Patient',     trade_rating:'A Setup',  entry_reason:'Trend continuation, pullback to OB',                    did_correctly:'Pulled the trigger on confluence',             did_wrong:'',                                                  followed_plan:'YES',       notes:'' },
  { id:'dx17', symbol:'GBP/USD', direction:'Long',  pnl:-225, rr:-1,  session:'London',   trade_date:'2026-01-27', emotional_state:'Anxious',     trade_rating:'B Setup',  entry_reason:'Counter-trend pullback hopes',                          did_correctly:'',                                              did_wrong:'Counter-trend without strong reversal signal',      followed_plan:'PARTIALLY', notes:'' },
  { id:'dx18', symbol:'NQ',      direction:'Long',  pnl:510,  rr:2.7, session:'New York', trade_date:'2026-01-28', emotional_state:'Confident',   trade_rating:'A+ Setup', entry_reason:'Daily liquidity sweep + reclaim, killzone entry',       did_correctly:'Solid execution, full size',                   did_wrong:'',                                                  followed_plan:'YES',       notes:'Best execution of the month' },
  { id:'dx19', symbol:'NQ',      direction:'Short', pnl:325,  rr:1.9, session:'New York', trade_date:'2026-01-29', emotional_state:'Focused',     trade_rating:'A Setup',  entry_reason:'EQH sweep, distribution clear, FVG entry',              did_correctly:'Patience on entry, partials at midpoint',      did_wrong:'',                                                  followed_plan:'YES',       notes:'' },
  { id:'dx20', symbol:'XAUUSD',  direction:'Long',  pnl:480,  rr:2.5, session:'London',   trade_date:'2026-01-30', emotional_state:'Patient',     trade_rating:'A+ Setup', entry_reason:'Monthly close liquidity, 4H FVG support held',          did_correctly:'Held through retracement',                     did_wrong:'',                                                  followed_plan:'YES',       notes:'Closed January strong' },

  // ─── FEBRUARY: dip + revenge trades (9W/13L, ~-$1,795) ───
  { id:'dx21', symbol:'NQ',      direction:'Long',  pnl:250,  rr:1.5, session:'New York', trade_date:'2026-02-02', emotional_state:'Focused',     trade_rating:'A Setup',  entry_reason:'NY BOS continuation off Jan close',                     did_correctly:'Followed the plan',                            did_wrong:'',                                                  followed_plan:'YES',       notes:'Started Feb fine' },
  { id:'dx22', symbol:'ES',      direction:'Long',  pnl:280,  rr:1.7, session:'New York', trade_date:'2026-02-03', emotional_state:'Patient',     trade_rating:'A Setup',  entry_reason:'OB retest with volume',                                  did_correctly:'Took confluence trade',                        did_wrong:'',                                                  followed_plan:'YES',       notes:'' },
  { id:'dx23', symbol:'NQ',      direction:'Long',  pnl:250,  rr:1.6, session:'New York', trade_date:'2026-02-04', emotional_state:'Confident',   trade_rating:'A Setup',  entry_reason:'Bull continuation, FVG entry',                          did_correctly:'Clean execution',                              did_wrong:'',                                                  followed_plan:'YES',       notes:'' },
  { id:'dx24', symbol:'XAUUSD',  direction:'Long',  pnl:-310, rr:-1,  session:'London',   trade_date:'2026-02-05', emotional_state:'Overconfident',trade_rating:'B Setup', entry_reason:'Got greedy after a good week, oversized',                did_correctly:'',                                              did_wrong:'Position size 2x normal — bad risk',                followed_plan:'NO',        notes:'Confidence got ahead of discipline' },
  { id:'dx25', symbol:'EUR/USD', direction:'Short', pnl:-250, rr:-1,  session:'London',   trade_date:'2026-02-06', emotional_state:'FOMO',        trade_rating:'C Setup',  entry_reason:'NFP news spike short',                                  did_correctly:'',                                              did_wrong:'Traded the news instead of skipping',               followed_plan:'NO',        notes:'News-time mistake' },
  { id:'dx26', symbol:'NQ',      direction:'Short', pnl:290,  rr:1.8, session:'New York', trade_date:'2026-02-09', emotional_state:'Focused',     trade_rating:'A Setup',  entry_reason:'Distribution complete, iFVG short',                     did_correctly:'Recovered briefly',                            did_wrong:'',                                                  followed_plan:'YES',       notes:'' },
  { id:'dx27', symbol:'NQ',      direction:'Long',  pnl:180,  rr:1.2, session:'New York', trade_date:'2026-02-09', emotional_state:'Patient',     trade_rating:'B Setup',  entry_reason:'Late session continuation',                              did_correctly:'Took partial early',                           did_wrong:'',                                                  followed_plan:'YES',       notes:'' },
  { id:'dx28', symbol:'NQ',      direction:'Long',  pnl:-195, rr:-1,  session:'New York', trade_date:'2026-02-10', emotional_state:'Anxious',     trade_rating:'B Setup',  entry_reason:'Weak setup but pulled the trigger',                     did_correctly:'',                                              did_wrong:'Should have skipped',                              followed_plan:'NO',        notes:'Loss streak begins' },
  { id:'dx29', symbol:'NQ',      direction:'Long',  pnl:-450, rr:-1,  session:'New York', trade_date:'2026-02-11', emotional_state:'Revenge',     trade_rating:'C Setup',  entry_reason:'Wanted yesterday\'s loss back',                          did_correctly:'',                                              did_wrong:'Revenge trade, oversized',                          followed_plan:'NO',        notes:'Worst kind of trade' },
  { id:'dx30', symbol:'NQ',      direction:'Short', pnl:-520, rr:-1,  session:'New York', trade_date:'2026-02-12', emotional_state:'Revenge',     trade_rating:'C Setup',  entry_reason:'Tried to flip and recover everything',                  did_correctly:'',                                              did_wrong:'Doubled down — disaster',                          followed_plan:'NO',        notes:'Should have stopped trading' },
  { id:'dx31', symbol:'ES',      direction:'Short', pnl:-460, rr:-1,  session:'New York', trade_date:'2026-02-13', emotional_state:'Anxious',     trade_rating:'C Setup',  entry_reason:'Bad Friday, no setup, forced a trade',                  did_correctly:'',                                              did_wrong:'Trading from a place of fear',                      followed_plan:'NO',        notes:'-$2.4k week — brutal' },
  { id:'dx32', symbol:'NQ',      direction:'Long',  pnl:-260, rr:-1,  session:'New York', trade_date:'2026-02-13', emotional_state:'Revenge',     trade_rating:'C Setup',  entry_reason:'One more try to fix the week',                          did_correctly:'',                                              did_wrong:'Forced revenge entry on Friday',                    followed_plan:'NO',        notes:'Step away. Rest weekend.' },
  { id:'dx33', symbol:'NQ',      direction:'Long',  pnl:-380, rr:-1,  session:'New York', trade_date:'2026-02-17', emotional_state:'FOMO',        trade_rating:'C Setup',  entry_reason:'Chased after sitting out Monday',                       did_correctly:'',                                              did_wrong:'Couldn\'t stay disciplined',                        followed_plan:'NO',        notes:'5th consecutive loss' },
  { id:'dx34', symbol:'NQ',      direction:'Long',  pnl:260,  rr:1.7, session:'New York', trade_date:'2026-02-18', emotional_state:'Disciplined', trade_rating:'A Setup',  entry_reason:'Smaller size, A setup only',                            did_correctly:'Came back patient and small',                  did_wrong:'',                                                  followed_plan:'YES',       notes:'Breaking the streak' },
  { id:'dx35', symbol:'XAUUSD',  direction:'Long',  pnl:-200, rr:-1,  session:'London',   trade_date:'2026-02-19', emotional_state:'Impatient',   trade_rating:'B Setup',  entry_reason:'Tried to catch a falling knife',                        did_correctly:'',                                              did_wrong:'Mid-move entry against momentum',                  followed_plan:'PARTIALLY', notes:'' },
  { id:'dx36', symbol:'ES',      direction:'Long',  pnl:220,  rr:1.4, session:'New York', trade_date:'2026-02-20', emotional_state:'Patient',     trade_rating:'A Setup',  entry_reason:'OB hold, slow continuation',                            did_correctly:'Trusted the level',                            did_wrong:'',                                                  followed_plan:'YES',       notes:'' },
  { id:'dx37', symbol:'NQ',      direction:'Short', pnl:-280, rr:-1,  session:'New York', trade_date:'2026-02-20', emotional_state:'FOMO',        trade_rating:'C Setup',  entry_reason:'Tried to short into a strong bid',                      did_correctly:'',                                              did_wrong:'Counter-trend short with no signal',                followed_plan:'NO',        notes:'' },
  { id:'dx38', symbol:'NQ',      direction:'Short', pnl:280,  rr:1.7, session:'New York', trade_date:'2026-02-23', emotional_state:'Focused',     trade_rating:'A Setup',  entry_reason:'NY killzone, distribution leg',                          did_correctly:'Stuck to the plan',                            did_wrong:'',                                                  followed_plan:'YES',       notes:'' },
  { id:'dx39', symbol:'NQ',      direction:'Long',  pnl:-180, rr:-1,  session:'New York', trade_date:'2026-02-24', emotional_state:'Anxious',     trade_rating:'B Setup',  entry_reason:'Choppy market, weak structure',                          did_correctly:'',                                              did_wrong:'Should have been patient',                         followed_plan:'PARTIALLY', notes:'' },
  { id:'dx40', symbol:'GBP/USD', direction:'Short', pnl:-320, rr:-1,  session:'London',   trade_date:'2026-02-25', emotional_state:'FOMO',        trade_rating:'C Setup',  entry_reason:'BoE rate news short',                                    did_correctly:'',                                              did_wrong:'Same news mistake again',                          followed_plan:'NO',        notes:'Recurring news pattern' },
  { id:'dx41', symbol:'NQ',      direction:'Long',  pnl:250,  rr:1.5, session:'New York', trade_date:'2026-02-26', emotional_state:'Focused',     trade_rating:'A Setup',  entry_reason:'Clean BOS at 9:30 open',                                did_correctly:'Followed the model',                           did_wrong:'',                                                  followed_plan:'YES',       notes:'' },
  { id:'dx42', symbol:'XAUUSD',  direction:'Long',  pnl:-250, rr:-1,  session:'London',   trade_date:'2026-02-27', emotional_state:'Anxious',     trade_rating:'B Setup',  entry_reason:'Tried to end the month with a winner',                  did_correctly:'',                                              did_wrong:'Forced trade on month-end',                        followed_plan:'NO',        notes:'Closed Feb at -$1.8k. Hard month.' },

  // ─── MARCH: recovery & discipline (13W/7L, ~+$2,565) ───
  { id:'dx43', symbol:'NQ',      direction:'Long',  pnl:280,  rr:1.7, session:'New York', trade_date:'2026-03-02', emotional_state:'Patient',     trade_rating:'A Setup',  entry_reason:'Slowing down, A-only setups',                            did_correctly:'Cut size in half post-Feb',                    did_wrong:'',                                                  followed_plan:'YES',       notes:'New approach: quality over quantity' },
  { id:'dx44', symbol:'NQ',      direction:'Short', pnl:320,  rr:1.9, session:'New York', trade_date:'2026-03-03', emotional_state:'Focused',     trade_rating:'A Setup',  entry_reason:'iFVG short, distribution clear',                        did_correctly:'Patience on entry',                            did_wrong:'',                                                  followed_plan:'YES',       notes:'' },
  { id:'dx45', symbol:'XAUUSD',  direction:'Long',  pnl:290,  rr:1.7, session:'London',   trade_date:'2026-03-04', emotional_state:'Patient',     trade_rating:'A Setup',  entry_reason:'4H FVG hold, London open',                              did_correctly:'Trusted the level',                            did_wrong:'',                                                  followed_plan:'YES',       notes:'' },
  { id:'dx46', symbol:'NQ',      direction:'Long',  pnl:-195, rr:-1,  session:'New York', trade_date:'2026-03-05', emotional_state:'Anxious',     trade_rating:'B Setup',  entry_reason:'Choppy NY open',                                         did_correctly:'',                                              did_wrong:'Should have skipped',                              followed_plan:'PARTIALLY', notes:'' },
  { id:'dx47', symbol:'ES',      direction:'Long',  pnl:-200, rr:-1,  session:'New York', trade_date:'2026-03-06', emotional_state:'Anxious',     trade_rating:'B Setup',  entry_reason:'NFP day pullback',                                       did_correctly:'',                                              did_wrong:'Traded around news again',                         followed_plan:'NO',        notes:'Skip news days' },
  { id:'dx48', symbol:'NQ',      direction:'Long',  pnl:340,  rr:2.0, session:'New York', trade_date:'2026-03-09', emotional_state:'Patient',     trade_rating:'A Setup',  entry_reason:'Premium array entry on the retracement',                did_correctly:'Followed the plan exactly',                    did_wrong:'',                                                  followed_plan:'YES',       notes:'' },
  { id:'dx49', symbol:'EUR/USD', direction:'Short', pnl:-180, rr:-1,  session:'London',   trade_date:'2026-03-10', emotional_state:'Impatient',   trade_rating:'B Setup',  entry_reason:'Early entry pre-confirmation',                           did_correctly:'',                                              did_wrong:'Jumped the gun',                                    followed_plan:'PARTIALLY', notes:'' },
  { id:'dx50', symbol:'NQ',      direction:'Long',  pnl:280,  rr:1.7, session:'New York', trade_date:'2026-03-11', emotional_state:'Focused',     trade_rating:'A Setup',  entry_reason:'Sweep + reclaim, NY killzone',                          did_correctly:'Clean execution',                              did_wrong:'',                                                  followed_plan:'YES',       notes:'' },
  { id:'dx51', symbol:'XAUUSD',  direction:'Short', pnl:350,  rr:2.1, session:'London',   trade_date:'2026-03-12', emotional_state:'Patient',     trade_rating:'A+ Setup', entry_reason:'4H supply, lower-tf BOS, perfect',                       did_correctly:'Held to TP',                                   did_wrong:'',                                                  followed_plan:'YES',       notes:'Beautiful HTF setup' },
  { id:'dx52', symbol:'NQ',      direction:'Long',  pnl:260,  rr:1.6, session:'New York', trade_date:'2026-03-13', emotional_state:'Disciplined', trade_rating:'A Setup',  entry_reason:'Friday A setup only rule',                              did_correctly:'A only on Fridays — paying off',               did_wrong:'',                                                  followed_plan:'YES',       notes:'' },
  { id:'dx53', symbol:'NQ',      direction:'Short', pnl:-210, rr:-1,  session:'New York', trade_date:'2026-03-16', emotional_state:'Anxious',     trade_rating:'B Setup',  entry_reason:'Fed week jitters',                                       did_correctly:'',                                              did_wrong:'Should size down on FOMC week',                    followed_plan:'PARTIALLY', notes:'' },
  { id:'dx54', symbol:'ES',      direction:'Long',  pnl:245,  rr:1.5, session:'New York', trade_date:'2026-03-17', emotional_state:'Focused',     trade_rating:'A Setup',  entry_reason:'Pre-FOMC continuation, took partial before',            did_correctly:'Took partial pre-news',                        did_wrong:'',                                                  followed_plan:'YES',       notes:'' },
  { id:'dx55', symbol:'NQ',      direction:'Long',  pnl:300,  rr:1.8, session:'New York', trade_date:'2026-03-18', emotional_state:'Patient',     trade_rating:'A Setup',  entry_reason:'Post-FOMC clean continuation',                           did_correctly:'Waited for the dust to settle',                did_wrong:'',                                                  followed_plan:'YES',       notes:'' },
  { id:'dx56', symbol:'GBP/USD', direction:'Long',  pnl:-180, rr:-1,  session:'London',   trade_date:'2026-03-19', emotional_state:'Tired',       trade_rating:'B Setup',  entry_reason:'Forced a London setup',                                  did_correctly:'',                                              did_wrong:'Tired = no trade',                                  followed_plan:'NO',        notes:'' },
  { id:'dx57', symbol:'NQ',      direction:'Short', pnl:275,  rr:1.7, session:'New York', trade_date:'2026-03-20', emotional_state:'Focused',     trade_rating:'A Setup',  entry_reason:'Distribution + sweep + iFVG',                            did_correctly:'Trusted the model',                            did_wrong:'',                                                  followed_plan:'YES',       notes:'' },
  { id:'dx58', symbol:'XAUUSD',  direction:'Long',  pnl:290,  rr:1.7, session:'London',   trade_date:'2026-03-23', emotional_state:'Disciplined', trade_rating:'A Setup',  entry_reason:'4H FVG retest, clean entry',                            did_correctly:'Stuck to the plan',                            did_wrong:'',                                                  followed_plan:'YES',       notes:'' },
  { id:'dx59', symbol:'NQ',      direction:'Long',  pnl:-190, rr:-1,  session:'New York', trade_date:'2026-03-24', emotional_state:'Anxious',     trade_rating:'B Setup',  entry_reason:'Choppy session forced entry',                            did_correctly:'',                                              did_wrong:'Did not respect the chop',                         followed_plan:'PARTIALLY', notes:'' },
  { id:'dx60', symbol:'NQ',      direction:'Short', pnl:320,  rr:1.9, session:'New York', trade_date:'2026-03-25', emotional_state:'Patient',     trade_rating:'A Setup',  entry_reason:'EQH sweep, clean reversal',                              did_correctly:'Patience paid off',                            did_wrong:'',                                                  followed_plan:'YES',       notes:'' },
  { id:'dx61', symbol:'ES',      direction:'Long',  pnl:-210, rr:-1,  session:'New York', trade_date:'2026-03-26', emotional_state:'Anxious',     trade_rating:'B Setup',  entry_reason:'Pulled trigger early',                                   did_correctly:'',                                              did_wrong:'Premature entry without confirmation',              followed_plan:'PARTIALLY', notes:'' },
  { id:'dx62', symbol:'XAUUSD',  direction:'Long',  pnl:380,  rr:2.2, session:'London',   trade_date:'2026-03-27', emotional_state:'Disciplined', trade_rating:'A+ Setup', entry_reason:'Quarterly close liquidity, 4H FVG support',             did_correctly:'Held through the noise',                       did_wrong:'',                                                  followed_plan:'YES',       notes:'Great way to close March' },

  // ─── APRIL: best month, full discipline (13W/5L, ~+$4,205) ───
  { id:'dx63', symbol:'NQ',      direction:'Long',  pnl:320,  rr:1.9, session:'New York', trade_date:'2026-04-01', emotional_state:'Focused',     trade_rating:'A Setup',  entry_reason:'New month, NY BOS continuation',                        did_correctly:'Started the month sharp',                      did_wrong:'',                                                  followed_plan:'YES',       notes:'' },
  { id:'dx64', symbol:'XAUUSD',  direction:'Long',  pnl:480,  rr:2.5, session:'London',   trade_date:'2026-04-02', emotional_state:'Patient',     trade_rating:'A+ Setup', entry_reason:'4H FVG + SMT, perfect London entry',                    did_correctly:'Held to TP, trusted setup',                    did_wrong:'',                                                  followed_plan:'YES',       notes:'' },
  { id:'dx65', symbol:'NQ',      direction:'Long',  pnl:350,  rr:2.0, session:'New York', trade_date:'2026-04-03', emotional_state:'Focused',     trade_rating:'A Setup',  entry_reason:'NFP rebound off premium',                                did_correctly:'Solid execution',                              did_wrong:'',                                                  followed_plan:'YES',       notes:'' },
  { id:'dx66', symbol:'ES',      direction:'Short', pnl:-180, rr:-1,  session:'New York', trade_date:'2026-04-06', emotional_state:'Anxious',     trade_rating:'B Setup',  entry_reason:'Tried to short into demand',                            did_correctly:'',                                              did_wrong:'Counter-trend without strong reversal',             followed_plan:'PARTIALLY', notes:'' },
  { id:'dx67', symbol:'NQ',      direction:'Long',  pnl:420,  rr:2.4, session:'New York', trade_date:'2026-04-07', emotional_state:'Focused',     trade_rating:'A+ Setup', entry_reason:'Daily bullish OB retest, killzone entry',               did_correctly:'Full size on A+ setup',                        did_wrong:'',                                                  followed_plan:'YES',       notes:'' },
  { id:'dx68', symbol:'XAUUSD',  direction:'Long',  pnl:1100, rr:4.5, session:'London',   trade_date:'2026-04-08', emotional_state:'Patient',     trade_rating:'A+ Setup', entry_reason:'Monthly liquidity sweep + 4H FVG, massive run',         did_correctly:'Held the runner, no early exit',               did_wrong:'',                                                  followed_plan:'YES',       notes:'Trade of the year — let it run' },
  { id:'dx69', symbol:'NQ',      direction:'Short', pnl:320,  rr:1.9, session:'New York', trade_date:'2026-04-09', emotional_state:'Focused',     trade_rating:'A Setup',  entry_reason:'iFVG, distribution clear post-rally',                    did_correctly:'Patient on entry',                             did_wrong:'',                                                  followed_plan:'YES',       notes:'' },
  { id:'dx70', symbol:'EUR/USD', direction:'Long',  pnl:280,  rr:1.7, session:'London',   trade_date:'2026-04-10', emotional_state:'Patient',     trade_rating:'A Setup',  entry_reason:'London BOS + retest entry',                              did_correctly:'Took partials at midpoint',                    did_wrong:'',                                                  followed_plan:'YES',       notes:'' },
  { id:'dx71', symbol:'NQ',      direction:'Long',  pnl:320,  rr:1.9, session:'New York', trade_date:'2026-04-13', emotional_state:'Disciplined', trade_rating:'A+ Setup', entry_reason:'Liquidity sweep, NY killzone, premium TP',              did_correctly:'Trusted the model',                            did_wrong:'',                                                  followed_plan:'YES',       notes:'' },
  { id:'dx72', symbol:'ES',      direction:'Long',  pnl:260,  rr:1.6, session:'New York', trade_date:'2026-04-14', emotional_state:'Focused',     trade_rating:'A Setup',  entry_reason:'OB retest with volume',                                  did_correctly:'Clean execution',                              did_wrong:'',                                                  followed_plan:'YES',       notes:'' },
  { id:'dx73', symbol:'NQ',      direction:'Short', pnl:-200, rr:-1,  session:'New York', trade_date:'2026-04-15', emotional_state:'Tired',       trade_rating:'B Setup',  entry_reason:'Tried to short a weak setup',                            did_correctly:'',                                              did_wrong:'Should have skipped — tired',                       followed_plan:'PARTIALLY', notes:'' },
  { id:'dx74', symbol:'XAUUSD',  direction:'Long',  pnl:360,  rr:2.1, session:'London',   trade_date:'2026-04-16', emotional_state:'Patient',     trade_rating:'A+ Setup', entry_reason:'4H continuation, FVG hold',                              did_correctly:'Followed the model exactly',                   did_wrong:'',                                                  followed_plan:'YES',       notes:'' },
  { id:'dx75', symbol:'NQ',      direction:'Long',  pnl:350,  rr:2.0, session:'New York', trade_date:'2026-04-17', emotional_state:'Focused',     trade_rating:'A Setup',  entry_reason:'Friday A setup — clean BOS',                            did_correctly:'A only Friday rule paid off',                  did_wrong:'',                                                  followed_plan:'YES',       notes:'' },
  { id:'dx76', symbol:'NQ',      direction:'Long',  pnl:-195, rr:-1,  session:'New York', trade_date:'2026-04-20', emotional_state:'Anxious',     trade_rating:'B Setup',  entry_reason:'Forced a Monday open trade',                            did_correctly:'',                                              did_wrong:'Monday opens are usually choppy',                  followed_plan:'PARTIALLY', notes:'' },
  { id:'dx77', symbol:'ES',      direction:'Long',  pnl:230,  rr:1.4, session:'New York', trade_date:'2026-04-21', emotional_state:'Disciplined', trade_rating:'A Setup',  entry_reason:'Pullback to OB with confluence',                        did_correctly:'Stuck to the plan',                            did_wrong:'',                                                  followed_plan:'YES',       notes:'' },
  { id:'dx78', symbol:'NQ',      direction:'Short', pnl:-210, rr:-1,  session:'New York', trade_date:'2026-04-22', emotional_state:'Tired',       trade_rating:'B Setup',  entry_reason:'Late afternoon short, low conviction',                  did_correctly:'',                                              did_wrong:'Should have called it a day',                      followed_plan:'PARTIALLY', notes:'' },
  { id:'dx79', symbol:'XAUUSD',  direction:'Long',  pnl:380,  rr:2.2, session:'London',   trade_date:'2026-04-23', emotional_state:'Patient',     trade_rating:'A+ Setup', entry_reason:'4H FVG, perfect SMT confirmation',                       did_correctly:'Trusted the setup',                            did_wrong:'',                                                  followed_plan:'YES',       notes:'' },
  { id:'dx80', symbol:'NQ',      direction:'Long',  pnl:-180, rr:-1,  session:'New York', trade_date:'2026-04-24', emotional_state:'Anxious',     trade_rating:'B Setup',  entry_reason:'End-of-week trade, weak structure',                      did_correctly:'',                                              did_wrong:'Should have ended the month patient',              followed_plan:'PARTIALLY', notes:'Best month overall — finishing patient next time' },
]

// Get the Monday of a week containing the given date (or today)
const getMonday = (d = new Date()) => {
  const day = d.getDay()
  const diff = day === 0 ? -6 : 1 - day
  const mon = new Date(d)
  mon.setDate(d.getDate() + diff)
  mon.setHours(0, 0, 0, 0)
  return mon
}

// Format a Monday date as YYYY-MM-DD for cache keys / API params
const toDateKey = (d) => d.toISOString().split('T')[0]

// Format week range label: "Apr 7 – Apr 11, 2026"
const weekRangeLabel = (monday) => {
  const friday = new Date(monday)
  friday.setDate(monday.getDate() + 4)
  const fmt = (dt) => dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
  return `${fmt(monday)} – ${fmt(friday)}, ${friday.getFullYear()}`
}

function NewsCalendar() {
  const uiV2 = useUIV2()
  const thisMonday = getMonday()
  const [weekOffset,   setWeekOffset]   = useState(0)  // 0 = current week, 1 = next, etc.
  const [events,       setEvents]       = useState([])
  const [loading,      setLoading]      = useState(true)
  const [useFallback,  setUseFallback]  = useState(false)
  const [unavailable,  setUnavailable]  = useState(false)
  const [cachedAt,     setCachedAt]     = useState(null)
  const [impactFilter, setImpactFilter] = useState('All')
  const [currFilter,   setCurrFilter]   = useState('All')

  const currentMonday = new Date(thisMonday)
  currentMonday.setDate(thisMonday.getDate() + weekOffset * 7)
  const weekKey = toDateKey(currentMonday)
  const cacheKey = `news_cache_${weekKey}`

  const fetchNews = async (monday, key) => {
    setLoading(true)
    setUseFallback(false)
    setUnavailable(false)
    let data = null
    try {
      const res = await fetch(`/api/news?week=${toDateKey(monday)}`)
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const parsed = await res.json()
      if (parsed?.unavailable) {
        setUnavailable(true)
        setEvents([])
        setLoading(false)
        return
      }
      if (Array.isArray(parsed) && parsed.length > 0) data = parsed
    } catch { /* fall through to fallback */ }
    if (data) {
      const ts = Date.now()
      try { localStorage.setItem(key, JSON.stringify({ ts, data })) } catch {}
      setEvents(data)
      setCachedAt(ts)
    } else {
      setEvents(weekOffset === 0 ? NEWS_FALLBACK : [])
      setUseFallback(weekOffset === 0)
    }
    setLoading(false)
  }

  useEffect(() => {
    setImpactFilter('All')
    setCurrFilter('All')
    try {
      const raw = localStorage.getItem(cacheKey)
      if (raw) {
        const { ts, data } = JSON.parse(raw)
        if (Date.now() - ts < NEWS_CACHE_TTL && Array.isArray(data) && data.length > 0) {
          setEvents(data)
          setCachedAt(ts)
          setLoading(false)
          setUseFallback(false)
          setUnavailable(false)
          return
        }
      }
    } catch {}
    fetchNews(currentMonday, cacheKey)
  }, [weekOffset])

  const impactColor = (impact) => {
    const i = (impact || '').toLowerCase()
    if (i === 'high')    return '#ff4444'
    if (i === 'medium')  return '#ff8c00'
    if (i === 'low')     return '#ffd700'
    if (i === 'holiday') return '#ffffff'
    return '#555'
  }

  // FF date is an ISO datetime string — extract the time portion
  const formatTime = (dateStr) => {
    if (!dateStr) return 'All Day'
    try {
      const d = new Date(dateStr)
      if (isNaN(d.getTime())) return '—'
      const h = d.getHours(), m = d.getMinutes()
      if (h === 0 && m === 0) return 'All Day'
      return d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true })
    } catch { return '—' }
  }

  // Extract "YYYY-MM-DD" from ISO datetime for grouping
  // Group by the trader's own calendar day (local time), not UTC
  const getDateKey = (dateStr) => {
    if (!dateStr) return 'unknown'
    try {
      const d = new Date(dateStr)
      return isNaN(d.getTime()) ? dateStr : toDateKey(d)
    } catch { return dateStr }
  }
  const todayKey = toDateKey(new Date())

  const formatDayHeader = (dateStr) => {
    if (!dateStr) return ''
    try {
      const d = new Date(dateStr)
      if (isNaN(d.getTime())) return dateStr
      return d.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })
    } catch { return dateStr }
  }

  // Unique currencies
  const currencies = ['All', ...Array.from(new Set(events.map(e => e.country).filter(Boolean))).sort()]

  // Filter
  const filtered = events.filter(e => {
    if (impactFilter !== 'All' && (e.impact || '').toLowerCase() !== impactFilter.toLowerCase()) return false
    if (currFilter !== 'All' && e.country !== currFilter) return false
    return true
  }).sort((a, b) => new Date(a.date) - new Date(b.date))

  // Group by calendar day
  const groupMap = {}
  const groupOrder = []
  for (const e of filtered) {
    const key = getDateKey(e.date)
    if (!groupMap[key]) { groupMap[key] = { label: formatDayHeader(e.date), events: [] }; groupOrder.push(key) }
    groupMap[key].events.push(e)
  }

  const cardS = { background: 'var(--card-bg)', border: '1px solid var(--card-border)', borderRadius: '12px' }

  if (loading) return <NewsSkeleton />

  const MAX_OFFSET = 1 // FF only provides this week + next week
  const navBtn = (disabled) => ({
    background: 'transparent',
    border: '1px solid var(--card-border)',
    borderRadius: '8px',
    color: disabled ? 'var(--text-dim)' : 'var(--text-hi)',
    width: '34px', height: '34px',
    display: 'flex', alignItems: 'center', justifyContent: 'center',
    cursor: disabled ? 'not-allowed' : 'pointer',
    fontFamily: 'inherit', fontSize: '16px',
    transition: 'all 0.15s',
    opacity: disabled ? 0.35 : 1,
    flexShrink: 0,
  })

  return (
    <div className="page-wrap" style={{ animation: 'pageEnter 0.2s ease-out both' }}>
      {/* Header */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '24px', flexWrap: 'wrap', gap: '12px' }}>
        <h1 style={{ fontSize: '28px', fontWeight: uiV2 ? '700' : '800', letterSpacing: uiV2 ? '-0.02em' : '-1px', color: 'var(--text-hi)', margin: 0 }}>News Calendar</h1>
        {/* Week navigator */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <button
            style={navBtn(weekOffset === 0)}
            disabled={weekOffset === 0}
            onClick={() => setWeekOffset(o => Math.max(0, o - 1))}
          >←</button>
          <div style={{
            background: 'var(--card-bg)', border: '1px solid var(--card-border)',
            borderRadius: '8px', padding: '6px 14px', fontSize: '12px',
            fontWeight: '600', color: weekOffset === 0 ? 'var(--text-hi)' : 'var(--text-md)',
            whiteSpace: 'nowrap', letterSpacing: '0.01em',
            borderColor: weekOffset === 0 ? 'rgba(255,255,255,0.15)' : 'var(--card-border)',
          }}>
            {weekOffset === 0 ? 'This Week' : weekOffset === 1 ? 'Next Week' : weekRangeLabel(currentMonday)}
          </div>
          <button
            style={navBtn(weekOffset >= MAX_OFFSET)}
            disabled={weekOffset >= MAX_OFFSET}
            onClick={() => setWeekOffset(o => Math.min(MAX_OFFSET, o + 1))}
          >→</button>
        </div>
      </div>
      {/* Week range label */}
      <div style={{ fontSize: '12px', color: 'var(--text-lo)', marginBottom: '18px', marginTop: '-12px' }}>
        {weekRangeLabel(currentMonday)} · times in your local time
      </div>

      {/* Filters */}
      <div className="news-filters">
        <div className="news-seg" role="tablist" aria-label="Impact">
          {['All', 'High', 'Medium', 'Low'].map(f => (
            <button key={f} role="tab" aria-selected={impactFilter === f} className={impactFilter === f ? 'on' : ''} onClick={() => setImpactFilter(f)}>
              {f !== 'All' && <span style={{ width: '7px', height: '7px', borderRadius: '50%', background: impactColor(f), flexShrink: 0 }} />}
              {f}
            </button>
          ))}
        </div>
        <select
          className="news-cur"
          aria-label="Currency"
          value={currFilter}
          onChange={e => setCurrFilter(e.target.value)}
          style={{ ...inp, width: 'auto', padding: '8px 12px', fontSize: '12px', cursor: 'pointer', borderRadius: '12px' }}
        >
          {currencies.map(c => <option key={c} value={c}>{c === 'All' ? 'All currencies' : c}</option>)}
        </select>
      </div>

      {/* Empty — no data at all (next week not published yet, or unavailable) */}
      {(unavailable || (!unavailable && events.length === 0)) && (
        <div style={{ ...cardS, padding: '48px 24px', textAlign: 'center', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '10px' }}>
          <CalendarDays size={28} color="#333" />
          <div style={{ fontSize: '14px', fontWeight: '600', color: 'var(--text-hi)' }}>Next week's events haven't been published yet</div>
          <div style={{ fontSize: '12px', color: 'var(--text-lo)' }}>Check back later in the week</div>
        </div>
      )}
      {/* Empty — filters hide all events */}
      {!unavailable && events.length > 0 && filtered.length === 0 && (
        <div style={{ ...cardS, padding: '48px 24px', textAlign: 'center', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '10px' }}>
          <CalendarDays size={28} color="#333" />
          <div style={{ fontSize: '14px', fontWeight: '600', color: 'var(--text-hi)' }}>No events found</div>
          <div style={{ fontSize: '12px', color: 'var(--text-lo)' }}>No events match the selected filters</div>
        </div>
      )}

      {/* Day groups */}
      {groupOrder.map(key => {
        const g = groupMap[key]
        const isToday = key === todayKey
        return (
          <div key={key} style={{ marginBottom: '26px' }}>
            <div style={{
              display: 'flex', alignItems: 'center', gap: '8px',
              fontSize: '11px', fontWeight: '700', color: isToday ? 'var(--text-hi)' : 'var(--text-lo)',
              letterSpacing: '0.1em', textTransform: 'uppercase',
              marginBottom: '10px', paddingBottom: '8px', borderBottom: '1px solid var(--divider)',
            }}>
              {g.label}
              {isToday && <span style={{ fontSize: '9px', letterSpacing: '0.08em', padding: '3px 7px', borderRadius: '99px', background: 'var(--text-hi)', color: 'var(--bg)' }}>Today</span>}
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
              {g.events.map((ev, i) => {
                const t = formatTime(ev.date)
                const [clock, ampm] = t.includes(' ') && t !== 'All Day' ? t.split(' ') : [t, '']
                const has = (v) => v != null && v !== ''
                return (
                  <div key={i} className="trade-row news-row" style={{ ...cardS }}>
                    <div style={{ textAlign: 'left' }}>
                      <div style={{ fontSize: clock === 'All Day' ? '11px' : '15px', fontWeight: '600', color: 'var(--text-hi)', lineHeight: 1.1, fontVariantNumeric: 'tabular-nums' }}>{clock}</div>
                      {ampm && <div style={{ fontSize: '10px', color: 'var(--text-lo)', marginTop: '2px', letterSpacing: '0.06em' }}>{ampm}</div>}
                    </div>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontSize: '13.5px', fontWeight: '600', color: 'var(--text-hi)', lineHeight: 1.35 }}>{ev.title}</div>
                      <div className="news-meta">
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                          <span style={{ width: '7px', height: '7px', borderRadius: '50%', background: impactColor(ev.impact) }} />
                          {ev.impact || 'None'}
                        </span>
                        <span style={{ padding: '1px 6px', borderRadius: '5px', fontWeight: '700', letterSpacing: '0.05em', border: '1px solid var(--card-border)', color: 'var(--text-md)' }}>{ev.country || '—'}</span>
                        {has(ev.forecast) && <span>Fcst <b>{ev.forecast}</b></span>}
                        {has(ev.previous) && <span>Prev <b>{ev.previous}</b></span>}
                      </div>
                    </div>
                  </div>
                )
              })}
            </div>
          </div>
        )
      })}

      {useFallback && (
        <div style={{ textAlign: 'center', marginTop: '24px', paddingTop: '16px', borderTop: '1px solid var(--divider)' }}>
          <div style={{ fontSize: '11px', color: 'var(--text-dim)', letterSpacing: '0.04em', marginBottom: '10px' }}>Live feed temporarily unavailable — showing sample data</div>
          <button
            onClick={() => { try { localStorage.removeItem(cacheKey) } catch {} fetchNews(currentMonday, cacheKey) }}
            style={{ background: 'transparent', border: '1px solid var(--card-border)', color: 'var(--text-md)', borderRadius: '8px', padding: '6px 14px', fontSize: '12px', cursor: 'pointer', fontFamily: 'inherit' }}
          >Retry</button>
        </div>
      )}

      {!useFallback && !unavailable && cachedAt && (
        <div style={{ textAlign: 'center', fontSize: '11px', color: 'var(--text-dim)', marginTop: '24px', paddingTop: '16px', borderTop: '1px solid var(--divider)', letterSpacing: '0.04em' }}>
          {(() => {
            const mins = Math.round((Date.now() - cachedAt) / 60000)
            return mins < 1 ? 'Updated just now' : `Updated ${mins} minute${mins !== 1 ? 's' : ''} ago`
          })()}
        </div>
      )}
    </div>
  )
}

// ─── Trading Plan ─────────────────────────────────────────────
function TradingPlan({ flags = {} }) {
  const uiV2 = useUIV2()
  const today    = new Date().toISOString().slice(0, 10)
  const CK       = `checklist_${today}`     // daily check state (by item id)
  const IK       = 'checklist_items'        // persistent item list
  const RK       = 'trading_rules'
  const MAX_ITEMS = 12

  const makeId = () => (typeof crypto !== 'undefined' && crypto.randomUUID) ? crypto.randomUUID() : `id_${Date.now()}_${Math.random().toString(36).slice(2)}`

  const defaultItems = [
    { id: 'bias',       label: 'Bias confirmed'        },
    { id: 'liquidity',  label: 'Liquidity identified'  },
    { id: 'entryModel', label: 'Entry model valid'     },
    { id: 'risk',       label: 'Risk acceptable'       },
    { id: 'news',       label: 'News/events checked'   },
    { id: 'emotional',  label: 'Emotional state good'  },
  ]
  const defaultRules  = { sessionTime: '', setupModel: '', entryConfirmations: '', riskPerTrade: '', rulesBefore: '' }

  const [items, setItems] = useState(() => {
    try {
      const s = localStorage.getItem(IK)
      if (s) {
        const parsed = JSON.parse(s)
        if (Array.isArray(parsed) && parsed.every(it => it && it.id && typeof it.label === 'string')) return parsed
      }
    } catch {}
    return defaultItems
  })
  const [checks, setChecks] = useState(() => {
    try { const s = localStorage.getItem(CK); return s ? JSON.parse(s) : {} } catch { return {} }
  })
  const [rules, setRules] = useState(() => {
    try { const s = localStorage.getItem(RK); return s ? JSON.parse(s) : defaultRules } catch { return defaultRules }
  })
  const [rulesSaved, setRulesSaved] = useState(false)

  // Edit state
  const [editingId, setEditingId] = useState(null)
  const [editDraft, setEditDraft] = useState('')

  // Drag & drop state
  const [draggedIdx,  setDraggedIdx]  = useState(null)
  const [dragOverIdx, setDragOverIdx] = useState(null)

  // AI generation state
  const [generating,  setGenerating]  = useState(false)
  const [generateMsg, setGenerateMsg] = useState(null) // { type: 'success' | 'error', text: string }

  const persistItems = (next) => {
    try { localStorage.setItem(IK, JSON.stringify(next)) } catch {}
    return next
  }
  const persistChecks = (next) => {
    try { localStorage.setItem(CK, JSON.stringify(next)) } catch {}
    return next
  }

  const toggle = (id) => {
    if (editingId === id) return // don't toggle while editing
    setChecks(prev => persistChecks({ ...prev, [id]: !prev[id] }))
  }

  const startEdit = (item, e) => {
    e?.stopPropagation?.()
    setEditingId(item.id)
    setEditDraft(item.label)
  }
  const commitEdit = () => {
    const label = editDraft.trim()
    if (!label) { cancelEdit(); return }
    setItems(prev => persistItems(prev.map(it => it.id === editingId ? { ...it, label } : it)))
    setEditingId(null)
    setEditDraft('')
  }
  const cancelEdit = () => {
    setEditingId(null)
    setEditDraft('')
  }

  const deleteItem = (id, e) => {
    e?.stopPropagation?.()
    setItems(prev => persistItems(prev.filter(it => it.id !== id)))
    setChecks(prev => { const next = { ...prev }; delete next[id]; return persistChecks(next) })
    if (editingId === id) cancelEdit()
  }

  const addItem = () => {
    if (items.length >= MAX_ITEMS) return
    const newItem = { id: makeId(), label: 'New item' }
    setItems(prev => persistItems([...prev, newItem]))
    setEditingId(newItem.id)
    setEditDraft('New item')
  }

  const saveRules = () => {
    localStorage.setItem(RK, JSON.stringify(rules))
    setRulesSaved(true)
    setTimeout(() => setRulesSaved(false), 2000)
  }

  const generateFromRules = async () => {
    const combined = [
      rules.sessionTime && `Session time: ${rules.sessionTime}`,
      rules.setupModel && `Setup / model: ${rules.setupModel}`,
      rules.entryConfirmations && `Entry confirmations: ${rules.entryConfirmations}`,
      rules.riskPerTrade && `Risk per trade: ${rules.riskPerTrade}`,
      rules.rulesBefore && `Rules before entering: ${rules.rulesBefore}`,
    ].filter(Boolean).join('\n\n')

    if (!combined.trim()) {
      setGenerateMsg({ type: 'error', text: 'Fill in at least one rule first' })
      setTimeout(() => setGenerateMsg(null), 3000)
      return
    }

    setGenerating(true)
    setGenerateMsg(null)
    try {
      const { data: authSess } = await supabase.auth.getSession()
      const res = await fetch('/api/generate-checklist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authSess?.session?.access_token || ''}` },
        body: JSON.stringify({ rules: combined }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`)
      const list = (data.items || []).map(label => ({ id: makeId(), label }))
      if (list.length === 0) throw new Error('No items returned')
      setItems(persistItems(list))
      setChecks(persistChecks({}))
      setGenerateMsg({ type: 'success', text: 'Checklist updated from your rules!' })
      setTimeout(() => setGenerateMsg(null), 3500)
    } catch (err) {
      setGenerateMsg({ type: 'error', text: err.message || 'Failed to generate' })
      setTimeout(() => setGenerateMsg(null), 4000)
    } finally {
      setGenerating(false)
    }
  }

  const done = items.reduce((s, it) => s + (checks[it.id] ? 1 : 0), 0)
  const allDone = items.length > 0 && done === items.length
  const ta = { ...inp, minHeight: '80px', resize: 'vertical', lineHeight: '1.65' }

  return (
    <div className="page-wrap" style={{ animation: 'pageEnter 0.2s ease-out both' }}>
      <div style={{ marginBottom: '28px' }}>
        <h1 style={{ fontSize: '28px', fontWeight: uiV2 ? '700' : '800', letterSpacing: uiV2 ? '-0.02em' : '-1px', color: 'var(--text-hi)' }}>Trading Plan</h1>
      </div>

      {/* Daily Checklist */}
      <div style={{ ...card, marginBottom: '14px' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '20px' }}>
          <div>
            <div style={{ ...lbl, marginBottom: '4px' }}>Resets Daily</div>
            <div style={{ fontSize: '16px', fontWeight: '700', color: 'var(--text-hi)', letterSpacing: '-0.3px' }}>Pre-Trade Checklist</div>
          </div>
          <div style={{ fontSize: '13px', fontWeight: '700', color: allDone ? '#aaffa0' : 'var(--text-md)', transition: 'color 0.3s' }}>
            {done}/{items.length} {allDone ? '✓' : ''}
          </div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
          {items.map((item, idx) => {
            const on = !!checks[item.id]
            const isEditing = editingId === item.id
            return (
              <div
                key={item.id}
                className={`check-item${isEditing ? ' editing' : ''}`}
                draggable={true}
                onDragStart={(e) => {
                  if (isEditing) { e.preventDefault(); return }
                  e.dataTransfer.effectAllowed = 'move'
                  setDraggedIdx(idx)
                }}
                onDragOver={(e) => {
                  e.preventDefault()
                  e.dataTransfer.dropEffect = 'move'
                  setDragOverIdx(idx)
                }}
                onDrop={(e) => {
                  e.preventDefault()
                  if (draggedIdx === null || draggedIdx === idx) return
                  const newItems = [...items]
                  const [removed] = newItems.splice(draggedIdx, 1)
                  newItems.splice(idx, 0, removed)
                  setItems(newItems)
                  localStorage.setItem('checklist_items', JSON.stringify(newItems))
                  setDraggedIdx(null)
                  setDragOverIdx(null)
                }}
                onDragEnd={() => { setDraggedIdx(null); setDragOverIdx(null) }}
                onClick={() => !isEditing && toggle(item.id)}
                style={{
                  display: 'flex', alignItems: 'center', gap: '10px',
                  padding: '10px 12px', borderRadius: '10px',
                  cursor: isEditing ? 'default' : 'pointer',
                  border: `1px solid ${on && !isEditing ? 'rgba(170,255,160,0.22)' : 'var(--card-border)'}`,
                  borderTop: dragOverIdx === idx && draggedIdx !== idx ? '2px solid #aaffa0' : undefined,
                  background: on && !isEditing ? 'rgba(170,255,160,0.05)' : isEditing ? 'rgba(255,255,255,0.02)' : 'transparent',
                  transition: 'opacity 0.15s, background 0.15s, border-color 0.15s, color 0.15s',
                  userSelect: 'none',
                  opacity: draggedIdx === idx ? 0.4 : 1,
                }}
              >
                {/* Drag handle */}
                <GripVertical
                  size={14}
                  color="#444"
                  style={{ flexShrink: 0, cursor: 'grab', userSelect: 'none' }}
                />

                {/* Checkbox */}
                <div className={on && !isEditing ? 'v2check-on' : undefined} style={{
                  width: '18px', height: '18px', borderRadius: '5px', flexShrink: 0,
                  border: `1.5px solid ${on ? '#aaffa0' : 'var(--inp-border)'}`,
                  background: on ? '#aaffa0' : 'transparent',
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                  transition: 'all 0.15s',
                }}>
                  {on && <Check size={11} strokeWidth={3.5} style={{ color: '#000' }} />}
                </div>

                {/* Label or edit input */}
                {isEditing ? (
                  <input
                    autoFocus
                    value={editDraft}
                    onChange={e => setEditDraft(e.target.value)}
                    onClick={e => e.stopPropagation()}
                    onKeyDown={e => {
                      if (e.key === 'Enter') commitEdit()
                      if (e.key === 'Escape') cancelEdit()
                    }}
                    onBlur={commitEdit}
                    style={{
                      flex: 1, background: 'var(--inp-bg)', border: '1px solid var(--inp-border)',
                      borderRadius: '6px', color: 'var(--text-hi)', fontSize: '14px',
                      padding: '6px 10px', fontFamily: 'inherit', outline: 'none',
                      transition: 'all 0.15s',
                    }}
                  />
                ) : (
                  <span style={{ flex: 1, fontSize: '14px', color: on ? 'var(--text-hi)' : 'var(--text-md)', fontWeight: on ? '500' : '400', transition: 'color 0.15s' }}>
                    {item.label}
                  </span>
                )}

                {/* Actions */}
                <div className="check-actions" style={{ display: 'flex', alignItems: 'center', gap: '4px', flexShrink: 0 }}>
                  {isEditing ? (
                    <button
                      onClick={e => { e.stopPropagation(); commitEdit() }}
                      onMouseDown={e => e.preventDefault()}
                      style={{ background: 'transparent', border: 'none', padding: '4px', cursor: 'pointer', color: '#aaffa0', display: 'flex', alignItems: 'center', transition: 'color 0.15s', minHeight: 'auto' }}
                      title="Save"
                    >
                      <Check size={14} strokeWidth={2.5} />
                    </button>
                  ) : (
                    <button
                      onClick={e => startEdit(item, e)}
                      style={{ background: 'transparent', border: 'none', padding: '4px', cursor: 'pointer', color: '#666', display: 'flex', alignItems: 'center', transition: 'color 0.15s', minHeight: 'auto' }}
                      onMouseEnter={e => { e.currentTarget.style.color = '#aaa' }}
                      onMouseLeave={e => { e.currentTarget.style.color = '#666' }}
                      title="Edit"
                    >
                      <Pencil size={13} />
                    </button>
                  )}
                  <button
                    onClick={e => deleteItem(item.id, e)}
                    style={{ background: 'transparent', border: 'none', padding: '4px', cursor: 'pointer', color: '#555', display: 'flex', alignItems: 'center', transition: 'color 0.15s', minHeight: 'auto' }}
                    onMouseEnter={e => { e.currentTarget.style.color = '#ff8080' }}
                    onMouseLeave={e => { e.currentTarget.style.color = '#555' }}
                    title="Delete"
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              </div>
            )
          })}
        </div>

        {/* Add item */}
        {items.length < MAX_ITEMS && (
          <button
            onClick={addItem}
            style={{
              marginTop: '10px', width: '100%',
              background: 'transparent', border: '1px dashed var(--card-border)',
              borderRadius: '10px', padding: '10px',
              color: 'var(--text-lo)', fontFamily: 'inherit', fontSize: '13px',
              cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px',
              transition: 'all 0.15s',
            }}
            onMouseEnter={e => { e.currentTarget.style.color = 'var(--text-hi)'; e.currentTarget.style.borderColor = 'var(--inp-border)' }}
            onMouseLeave={e => { e.currentTarget.style.color = 'var(--text-lo)'; e.currentTarget.style.borderColor = 'var(--card-border)' }}
          >
            <Plus size={14} /> Add Item
          </button>
        )}
        {items.length >= MAX_ITEMS && (
          <div style={{ marginTop: '10px', fontSize: '11px', color: 'var(--text-dim)', textAlign: 'center' }}>
            Maximum {MAX_ITEMS} items
          </div>
        )}
      </div>

      {/* My Rules */}
      <div style={card}>
        <div style={{ marginBottom: '20px' }}>
          <div style={{ ...lbl, marginBottom: '4px' }}>Permanent</div>
          <div style={{ fontSize: '16px', fontWeight: '700', color: 'var(--text-hi)', letterSpacing: '-0.3px' }}>My Rules</div>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px', marginBottom: '22px' }}>
          <div>
            <div style={{ ...lbl, marginBottom: '7px' }}>Trading Session Time</div>
            <input value={rules.sessionTime} onChange={e => setRules(r => ({ ...r, sessionTime: e.target.value }))} style={inp} placeholder="e.g. 9:30 AM – 11:30 AM EST" />
          </div>
          <div>
            <div style={{ ...lbl, marginBottom: '7px' }}>Setup / Model Used</div>
            <textarea value={rules.setupModel} onChange={e => setRules(r => ({ ...r, setupModel: e.target.value }))} style={ta} placeholder="Describe your primary setup or trading model..." />
          </div>
          <div>
            <div style={{ ...lbl, marginBottom: '7px' }}>Entry Confirmations</div>
            <textarea value={rules.entryConfirmations} onChange={e => setRules(r => ({ ...r, entryConfirmations: e.target.value }))} style={ta} placeholder="What must align before you enter a trade?" />
          </div>
          <div>
            <div style={{ ...lbl, marginBottom: '7px' }}>Risk Per Trade</div>
            <input value={rules.riskPerTrade} onChange={e => setRules(r => ({ ...r, riskPerTrade: e.target.value }))} style={inp} placeholder="e.g. 1% of account, max 2 trades/day" />
          </div>
          <div>
            <div style={{ ...lbl, marginBottom: '7px' }}>Rules Before Entering</div>
            <textarea value={rules.rulesBefore} onChange={e => setRules(r => ({ ...r, rulesBefore: e.target.value }))} style={{ ...ta, minHeight: '100px' }} placeholder="Your non-negotiable rules before any trade..." />
          </div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
          <button style={btn} onClick={saveRules}>{rulesSaved ? '✓ Rules Saved' : 'Save Rules'}</button>

          {flags.aiChecklist !== false && (
          <button
            onClick={generateFromRules}
            disabled={generating}
            style={{
              background: 'transparent',
              border: '1px solid rgba(170,255,160,0.25)',
              color: generating ? 'var(--text-lo)' : '#aaffa0',
              borderRadius: '10px', padding: '11px',
              fontFamily: 'inherit', fontSize: '13px', fontWeight: '600',
              cursor: generating ? 'wait' : 'pointer',
              display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px',
              transition: 'all 0.15s',
              opacity: generating ? 0.7 : 1,
            }}
          >
            {generating
              ? <><Loader2 size={14} className="spin" /> Generating…</>
              : <><Sparkles size={14} /> Generate Checklist from Rules</>}
          </button>
          )}

          {generateMsg && (
            <div style={{
              fontSize: '12px', textAlign: 'center', padding: '8px',
              borderRadius: '8px',
              background: generateMsg.type === 'success' ? 'rgba(170,255,160,0.08)' : 'rgba(255,128,128,0.08)',
              color: generateMsg.type === 'success' ? '#aaffa0' : '#ff8080',
              border: `1px solid ${generateMsg.type === 'success' ? 'rgba(170,255,160,0.2)' : 'rgba(255,128,128,0.2)'}`,
              transition: 'all 0.15s',
            }}>
              {generateMsg.text}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}



// ─── Settings ─────────────────────────────────────────────────
function Settings({ theme, setTheme, session, profile, setProfile, glassMode, setGlassMode, onLogout, trades = [], demoMode = false, setDemoMode = () => {}, setTrades = () => {}, setPage = () => {}, uiV2 = false, setUiV2 = () => {} }) {
  // Support ticket
  const [ticketSubj, setTicketSubj] = useState('')
  const [ticketBody, setTicketBody] = useState('')
  const [ticketState, setTicketState] = useState(null) // null | 'sending' | 'sent' | { error: string }
  const submitTicket = async () => {
    if (!ticketSubj.trim() || !ticketBody.trim()) return
    setTicketState('sending')
    try {
      const { error } = await supabase.from('support_tickets').insert({
        user_id: session.user.id,
        email:   session.user.email,
        subject: ticketSubj.trim(),
        message: ticketBody.trim(),
        status:  'open',
      })
      if (error) throw error
      setTicketSubj(''); setTicketBody('')
      setTicketState('sent')
      setTimeout(() => setTicketState(null), 3000)
    } catch (e) {
      setTicketState({ error: e.message })
    }
  }

  const [localFirstName, setLocalFirstName] = useState(profile?.first_name   || '')
  const [localLastName,  setLocalLastName]  = useState(profile?.last_name    || '')
  const [localPhone,     setLocalPhone]     = useState(profile?.phone        || '')
  const [localName,      setLocalName]      = useState(profile?.username     || '')
  const [localMarket,    setLocalMarket]    = useState(profile?.market_focus || '')
  const [saved,          setSaved]          = useState(false)

  // Goal Tracker state
  const [goalEnabled, setGoalEnabled] = useState(() => localStorage.getItem('goal_tracker_enabled') === 'true')
  const [localGoal,   setLocalGoal]   = useState(profile?.monthly_goal ? String(profile.monthly_goal) : '')
  const [goalSaved,   setGoalSaved]   = useState(false)

  useEffect(() => {
    setLocalFirstName(profile?.first_name   || '')
    setLocalLastName(profile?.last_name    || '')
    setLocalPhone(profile?.phone          || '')
    setLocalName(profile?.username        || '')
    setLocalMarket(profile?.market_focus  || '')
    setLocalGoal(profile?.monthly_goal ? String(profile.monthly_goal) : '')
  }, [profile])

  const saveProfile = async () => {
    const updates = {
      first_name:   localFirstName || null,
      last_name:    localLastName  || null,
      phone:        localPhone     || null,
      username:     localName      || null,
      market_focus: localMarket    || null,
    }
    await supabase.from('profiles').update(updates).eq('id', session.user.id)
    setProfile(p => ({ ...p, ...updates }))
    setSaved(true)
    setTimeout(() => setSaved(false), 2000)
  }

  const toggleGoalEnabled = () => {
    const next = !goalEnabled
    setGoalEnabled(next)
    try { localStorage.setItem('goal_tracker_enabled', next ? 'true' : 'false') } catch {}
  }

  const saveGoal = async () => {
    const newGoal = parseFloat(localGoal) || 0
    try {
      await supabase.from('profiles').update({ monthly_goal: newGoal }).eq('id', session.user.id)
    } catch {}
    setProfile(p => ({ ...p, monthly_goal: newGoal }))
    // Snapshot the goal for the current month into history
    const now = new Date()
    const key = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
    try {
      const h = JSON.parse(localStorage.getItem('goal_history') || '{}')
      h[key] = newGoal
      localStorage.setItem('goal_history', JSON.stringify(h))
    } catch {}
    setGoalSaved(true)
    setTimeout(() => setGoalSaved(false), 2000)
  }

  // Compute past 3 months of achieved P&L from trades + goal from history
  const pastMonths = (() => {
    const now = new Date()
    const historyGoals = (() => { try { return JSON.parse(localStorage.getItem('goal_history') || '{}') } catch { return {} } })()
    return [1, 2, 3].map(offset => {
      const target = new Date(now.getFullYear(), now.getMonth() - offset, 1)
      const y = target.getFullYear(), m = target.getMonth()
      const key = `${y}-${String(m + 1).padStart(2, '0')}`
      const achieved = (trades || [])
        .filter(t => { const d = new Date(t.trade_date); return d.getFullYear() === y && d.getMonth() === m })
        .reduce((s, t) => s + (t.pnl || 0), 0)
      const goal = Number(historyGoals[key]) || 0
      const pct = goal > 0 ? Math.round((achieved / goal) * 100) : 0
      return {
        key, goal,
        achieved: Math.round(achieved),
        pct,
        label: target.toLocaleDateString('en-US', { month: 'long', year: 'numeric' }),
      }
    })
  })()

  const sectionCard = { background: 'var(--card-bg)', border: '1px solid var(--card-border)', borderRadius: uiV2 ? '16px' : '14px', padding: uiV2 ? '24px' : '28px', marginBottom: '16px', boxShadow: 'var(--v2-card-shadow, none)', backdropFilter: 'var(--card-blur, none)', WebkitBackdropFilter: 'var(--card-blur, none)' }
  const sectionTitle = { fontSize: '11px', fontWeight: '600', letterSpacing: uiV2 ? '0.08em' : '0.1em', textTransform: 'uppercase', color: uiV2 ? '#666' : '#555', marginBottom: '16px' }
  const divider = { height: '1px', background: '#1a1a1a', margin: '20px 0' }

  // ── Danger Zone ──
  const [dangerAction, setDangerAction] = useState(null) // null | 'clear' | 'reset'
  const [confirmText,  setConfirmText]  = useState('')
  const [dangerBusy,   setDangerBusy]   = useState(false)
  const closeDanger = () => { if (dangerBusy) return; setDangerAction(null); setConfirmText('') }

  const clearAllTrades = async () => {
    setDangerBusy(true)
    const { error } = await supabase.from('trades').delete().eq('user_id', session.user.id)
    if (error) { setDangerBusy(false); toast.error(error.message || 'Could not clear trades'); return }
    try { localStorage.removeItem('goal_history') } catch { /* ignore */ }
    setTrades([])               // reload dashboard stats to zero
    setDangerBusy(false)
    setDangerAction(null); setConfirmText('')
    toast.success('All trades cleared — starting fresh')
  }

  const resetFullAccount = async () => {
    setDangerBusy(true)
    const { error } = await supabase.from('trades').delete().eq('user_id', session.user.id)
    if (error) { setDangerBusy(false); toast.error(error.message || 'Could not reset account'); return }
    try { await supabase.from('profiles').update({ monthly_goal: 0 }).eq('id', session.user.id) } catch { /* ignore */ }
    // Wipe all app localStorage (checklist, TOS data, demo mode, goals, network…) but
    // keep the Supabase auth session so the redirect lands on the dashboard, not login.
    try {
      Object.keys(localStorage).forEach(k => {
        if (k.startsWith('sb-') || k.includes('supabase') || k.includes('auth-token')) return
        localStorage.removeItem(k)
      })
    } catch { /* ignore */ }
    setProfile(p => ({ ...p, monthly_goal: 0 }))
    setTrades([])
    setDangerBusy(false)
    setDangerAction(null); setConfirmText('')
    toast.success('Account reset — everything is back to zero')
    setPage('dashboard')        // redirect to dashboard
  }

  const dangerCfg = dangerAction === 'clear'
    ? { word: 'DELETE', title: 'Clear All Trades', confirmLabel: 'Clear All Trades', Icon: Trash2, onConfirm: clearAllTrades,
        msg: 'Are you sure? This will permanently delete ALL your trades. This cannot be undone.' }
    : dangerAction === 'reset'
    ? { word: 'RESET', title: 'Reset Full Account', confirmLabel: 'Reset Account', Icon: RefreshCw, onConfirm: resetFullAccount,
        msg: 'This will delete ALL your trades, reset your profile stats, and clear all local data. Type RESET to confirm.' }
    : null

  return (
    <div className="page-wrap" style={{ animation: 'pageEnter 0.2s ease-out both' }}>
      <div style={{ marginBottom: '28px' }}>
        <h1 style={{ fontSize: '28px', fontWeight: uiV2 ? '700' : '800', letterSpacing: uiV2 ? '-0.02em' : '-1px', color: 'var(--text-hi)' }}>Settings</h1>
      </div>

      {/* ── Journal Theme ── */}
      <div style={sectionCard}>
        <div style={sectionTitle}>Journal Theme</div>
        <div style={{ height: '1px', background: '#1a1a1a', marginBottom: '20px' }} />

        {/* Glass Mode row */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
            <div style={{ width: '36px', height: '36px', borderRadius: '10px', background: '#141414', border: '1px solid #222', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
              <Layers size={16} color="#888" />
            </div>
            <div>
              <div style={{ fontSize: '14px', fontWeight: '600', color: 'var(--text-hi)', marginBottom: '2px' }}>Glass Mode</div>
              <div style={{ fontSize: '12px', color: '#666', lineHeight: 1.4 }}>Frosted glass cards with blur effect</div>
            </div>
          </div>
          <div className={`toggle-track ${glassMode ? 'on' : ''}`} onClick={() => setGlassMode(!glassMode)} style={{ flexShrink: 0 }}>
            <div className="toggle-knob" />
          </div>
        </div>

        <div style={divider} />

        {/* Background Color */}
        <div style={{ fontSize: '13px', fontWeight: '600', color: 'var(--text-hi)', marginBottom: '4px' }}>Background Color</div>
        <div style={{ fontSize: '12px', color: '#666', marginBottom: '16px' }}>Choose the aurora vibe of your journal</div>
        <div style={{ display: 'flex', flexWrap: 'nowrap', gap: '8px', overflowX: 'auto', paddingBottom: '2px' }}>
          {SWATCHES.map(s => {
            const active = theme === s.id
            return (
              <button
                key={s.id}
                onClick={() => setTheme(s.id)}
                className="theme-pill"
                style={{
                  border: active ? `1.5px solid #fff` : '1.5px solid #222',
                  color: active ? '#fff' : '#666',
                  fontWeight: active ? '600' : '400',
                  background: active ? 'rgba(255,255,255,0.06)' : 'transparent',
                  boxShadow: active ? `0 0 0 2px ${s.color}33` : 'none',
                  fontSize: '13px',
                  minWidth: '70px',
                  flexShrink: 0,
                }}
              >
                <div style={{ width: '8px', height: '8px', borderRadius: '50%', background: s.color, flexShrink: 0 }} />
                {s.label}
              </button>
            )
          })}
        </div>
      </div>

      {/* ── Profile ── */}
      <div style={sectionCard}>
        <div style={sectionTitle}>Profile</div>
        <div style={{ height: '1px', background: '#1a1a1a', marginBottom: '20px' }} />

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '14px', marginBottom: '14px' }}>
          <div>
            <div style={{ ...lbl, marginBottom: '7px' }}>First Name</div>
            <input value={localFirstName} onChange={e => setLocalFirstName(e.target.value)} style={inp} placeholder="First name" />
          </div>
          <div>
            <div style={{ ...lbl, marginBottom: '7px' }}>Last Name</div>
            <input value={localLastName} onChange={e => setLocalLastName(e.target.value)} style={inp} placeholder="Last name" />
          </div>
          <div>
            <div style={{ ...lbl, marginBottom: '7px' }}>Phone</div>
            <input value={localPhone} onChange={e => setLocalPhone(e.target.value)} style={inp} placeholder="+1 555 000 0000" />
          </div>
          <div>
            <div style={{ ...lbl, marginBottom: '7px' }}>Display Name</div>
            <input value={localName} onChange={e => setLocalName(e.target.value)} style={inp} placeholder="Username or handle" />
          </div>
        </div>
        <div style={{ marginBottom: '20px' }}>
          <div style={{ ...lbl, marginBottom: '7px' }}>Market Focus</div>
          <input value={localMarket} onChange={e => setLocalMarket(e.target.value)} style={inp} placeholder="e.g. Futures · Forex · Crypto" />
        </div>

        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
          <button
            onClick={saveProfile}
            className={saved ? 'v2saved' : undefined}
            style={{ background: saved ? '#1a1a1a' : '#fff', color: saved ? '#aaffa0' : '#000', border: 'none', borderRadius: '99px', padding: '10px 24px', fontSize: '13px', fontWeight: '600', cursor: 'pointer', fontFamily: 'inherit', transition: 'all 0.2s', minWidth: '130px' }}
          >
            {saved ? '✓ Saved' : 'Save Changes'}
          </button>
        </div>
      </div>

      {/* ── Goal Tracker ── */}
      <div style={sectionCard}>
        <div style={sectionTitle}>Goal Tracker</div>
        <div style={{ height: '1px', background: '#1a1a1a', marginBottom: '20px' }} />

        {/* Enable toggle row */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
            <div style={{ width: '36px', height: '36px', borderRadius: '10px', background: '#141414', border: '1px solid #222', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
              <Target size={16} color="#aaffa0" />
            </div>
            <div>
              <div style={{ fontSize: '14px', fontWeight: '600', color: 'var(--text-hi)', marginBottom: '2px' }}>Enable Monthly Goal Tracker</div>
              <div style={{ fontSize: '12px', color: '#666', lineHeight: 1.4 }}>Show monthly income goal progress on your dashboard</div>
            </div>
          </div>
          <div className={`toggle-track ${goalEnabled ? 'on' : ''}`} onClick={toggleGoalEnabled} style={{ flexShrink: 0 }}>
            <div className="toggle-knob" />
          </div>
        </div>

        {goalEnabled && (
          <>
            <div style={divider} />

            {/* Goal input */}
            <div style={{ fontSize: '13px', fontWeight: '600', color: 'var(--text-hi)', marginBottom: '4px' }}>Monthly Income Goal</div>
            <div style={{ fontSize: '12px', color: '#666', marginBottom: '14px' }}>Set your target profit for each month</div>
            <div style={{ display: 'flex', gap: '10px', marginBottom: '4px' }}>
              <div style={{ position: 'relative', flex: 1 }}>
                <span style={{ position: 'absolute', left: '14px', top: '50%', transform: 'translateY(-50%)', color: '#555', fontSize: '14px', fontWeight: '600', pointerEvents: 'none' }}>$</span>
                <input
                  type="number"
                  value={localGoal}
                  onChange={e => setLocalGoal(e.target.value)}
                  placeholder="5000"
                  style={{ ...inp, paddingLeft: '28px' }}
                />
              </div>
              <button
                onClick={saveGoal}
                className={goalSaved ? 'v2saved' : undefined}
                style={{ background: goalSaved ? '#1a1a1a' : '#fff', color: goalSaved ? '#aaffa0' : '#000', border: 'none', borderRadius: '99px', padding: '0 22px', fontSize: '13px', fontWeight: '600', cursor: 'pointer', fontFamily: 'inherit', whiteSpace: 'nowrap', minWidth: '120px', transition: 'all 0.2s' }}
              >
                {goalSaved ? '✓ Saved' : 'Save Goal'}
              </button>
            </div>

            {/* Past 3 months history */}
            {pastMonths.some(m => m.goal > 0 || m.achieved !== 0) && (
              <>
                <div style={divider} />
                <div style={{ fontSize: '11px', fontWeight: '600', letterSpacing: '0.1em', textTransform: 'uppercase', color: '#666', marginBottom: '12px' }}>Past 3 Months</div>
                {pastMonths.map(m => {
                  const hasGoal = m.goal > 0
                  const dotColor = !hasGoal ? '#444' : m.pct >= 100 ? '#ffd700' : m.pct >= 80 ? '#aaffa0' : m.pct >= 50 ? '#ffd966' : '#ff8080'
                  return (
                    <div key={m.key} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '12px 0', borderBottom: '1px solid #141414' }}>
                      <div>
                        <div style={{ fontSize: '13px', fontWeight: '600', color: 'var(--text-hi)' }}>{m.label}</div>
                        <div style={{ fontSize: '11px', color: 'var(--text-lo)', marginTop: '3px' }}>
                          {hasGoal
                            ? `$${m.achieved.toLocaleString()} / $${m.goal.toLocaleString()}`
                            : `$${m.achieved.toLocaleString()} · no goal set`}
                        </div>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                        {hasGoal && (
                          <div style={{ fontSize: '13px', fontWeight: '700', color: dotColor }}>{m.pct}%</div>
                        )}
                        <div style={{ width: '8px', height: '8px', borderRadius: '50%', background: dotColor, boxShadow: hasGoal ? `0 0 8px ${dotColor}66` : 'none' }} />
                      </div>
                    </div>
                  )
                })}
              </>
            )}
          </>
        )}
      </div>

      {/* ── Support ── */}
      <div style={sectionCard}>
        <div style={sectionTitle}>Support</div>
        <div style={{ height: '1px', background: '#1a1a1a', marginBottom: '20px' }} />

        <div style={{ fontSize: '13px', fontWeight: '600', color: 'var(--text-hi)', marginBottom: '4px' }}>Contact Support</div>
        <div style={{ fontSize: '12px', color: '#666', marginBottom: '14px' }}>Submit a ticket — we'll reply by email.</div>

        <div style={{ marginBottom: '12px' }}>
          <div style={{ ...lbl, marginBottom: '7px' }}>Subject</div>
          <input value={ticketSubj} onChange={e => setTicketSubj(e.target.value)} placeholder="Brief description…" style={inp} />
        </div>
        <div style={{ marginBottom: '14px' }}>
          <div style={{ ...lbl, marginBottom: '7px' }}>Message</div>
          <textarea value={ticketBody} onChange={e => setTicketBody(e.target.value)} placeholder="Tell us what's going on. Include any details or steps to reproduce." style={{ ...inp, minHeight: '110px', resize: 'vertical', lineHeight: 1.6 }} />
        </div>

        {ticketState === 'sent' && (
          <div style={{ background: 'rgba(170,255,160,0.05)', border: '1px solid rgba(170,255,160,0.20)', color: '#aaffa0', borderRadius: '8px', padding: '10px 14px', fontSize: '12px', marginBottom: '14px' }}>
            ✓ Ticket submitted — we'll be in touch
          </div>
        )}
        {ticketState && typeof ticketState === 'object' && ticketState.error && (
          <div style={{ background: 'rgba(255,128,128,0.05)', border: '1px solid rgba(255,128,128,0.20)', color: '#ff8080', borderRadius: '8px', padding: '10px 14px', fontSize: '12px', marginBottom: '14px' }}>
            {ticketState.error}
          </div>
        )}

        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
          <button
            onClick={submitTicket}
            disabled={ticketState === 'sending' || !ticketSubj.trim() || !ticketBody.trim()}
            style={{ background: '#fff', color: '#000', border: 'none', borderRadius: '99px', padding: '10px 22px', fontSize: '13px', fontWeight: '600', cursor: ticketState === 'sending' ? 'wait' : 'pointer', fontFamily: 'inherit', minWidth: '130px', opacity: (ticketState === 'sending' || !ticketSubj.trim() || !ticketBody.trim()) ? 0.5 : 1 }}
          >
            {ticketState === 'sending' ? 'Sending…' : 'Submit Ticket'}
          </button>
        </div>
      </div>

      {/* ── Account ── */}
      <div style={{ ...sectionCard, marginBottom: 0 }}>
        <div style={sectionTitle}>Account</div>
        <div style={{ height: '1px', background: '#1a1a1a', marginBottom: '20px' }} />

        {/* Email */}
        <div style={{ marginBottom: '20px' }}>
          <div style={{ ...lbl, marginBottom: '7px' }}>Email Address</div>
          <input
            value={session?.user?.email || ''}
            readOnly
            style={{ ...inp, color: '#555', cursor: 'default' }}
          />
        </div>

        {/* Log out */}
        <div style={{ marginBottom: '20px' }}>
          <button
            onClick={onLogout}
            style={{ background: 'transparent', border: '1px solid rgba(255,80,80,0.25)', borderRadius: '8px', color: '#cc4444', fontSize: '13px', fontWeight: '500', padding: '10px 20px', cursor: 'pointer', fontFamily: 'inherit', transition: 'all 0.15s' }}
          >
            Log Out
          </button>
        </div>

        <div style={{ height: '1px', background: '#141414', marginBottom: '16px' }} />
        <div style={{ fontSize: '11px', color: '#444', letterSpacing: '0.04em' }}>
          LIMITLESS v1.0 · Trading Journal
        </div>
      </div>

      {/* ── Developer (admin-only, hidden) ── */}
      {isSuperAdmin(session?.user?.email) && (
        <div style={{ ...sectionCard, marginTop: '24px', marginBottom: 0 }}>
          <div style={sectionTitle}>Developer</div>
          <div style={{ height: '1px', background: '#1a1a1a', marginBottom: '20px' }} />
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <div style={{ minWidth: 0, flex: 1 }}>
              <div style={{ fontSize: '13px', fontWeight: '600', color: 'var(--text-hi)', marginBottom: '2px' }}>Demo Mode</div>
              <div style={{ fontSize: '11px', color: '#555', lineHeight: 1.4 }}>Swap real journal data for the demo dataset</div>
            </div>
            <div className={`toggle-track ${demoMode ? 'on' : ''}`} onClick={() => setDemoMode(!demoMode)} style={{ flexShrink: 0 }}>
              <div className="toggle-knob" />
            </div>
          </div>
          <div style={divider} />
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <div style={{ minWidth: 0, flex: 1 }}>
              <div style={{ fontSize: '13px', fontWeight: '600', color: 'var(--text-hi)', marginBottom: '2px' }}>UI v2 Preview</div>
              <div style={{ fontSize: '11px', color: '#555', lineHeight: 1.4 }}>Preview the upgraded visual design — only applies in this browser until release</div>
            </div>
            <div className={`toggle-track ${uiV2 ? 'on' : ''}`} onClick={() => setUiV2(!uiV2)} style={{ flexShrink: 0 }}>
              <div className="toggle-knob" />
            </div>
          </div>
        </div>
      )}

      {/* ── Danger Zone ── */}
      <div style={{ ...sectionCard, marginTop: '24px', marginBottom: 0, border: '1px solid rgba(239,68,68,0.3)' }}>
        <div style={{ ...sectionTitle, color: '#ef4444' }}>Danger Zone</div>
        <div style={{ height: '1px', background: 'rgba(239,68,68,0.18)', marginBottom: '18px' }} />
        <div style={{ fontSize: '12.5px', color: '#a06b6b', marginBottom: '26px', lineHeight: 1.5 }}>
          These actions are permanent and cannot be undone.
        </div>

        {/* Clear All Trades */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '16px', flexWrap: 'wrap' }}>
          <div style={{ minWidth: 0, flex: 1 }}>
            <div style={{ fontSize: '14px', fontWeight: '600', color: 'var(--text-hi)', marginBottom: '3px' }}>Clear All Trades</div>
            <div style={{ fontSize: '11.5px', color: '#666', lineHeight: 1.4 }}>Permanently delete every trade in your journal.</div>
          </div>
          <button
            onClick={() => { setConfirmText(''); setDangerAction('clear') }}
            style={{ display: 'flex', alignItems: 'center', gap: '8px', background: 'transparent', border: '1px solid rgba(239,68,68,0.5)', color: '#ef4444', borderRadius: '10px', padding: '11px 18px', fontSize: '13px', fontWeight: '600', cursor: 'pointer', fontFamily: 'inherit', transition: 'all 0.15s', flexShrink: 0 }}
            onMouseEnter={e => { e.currentTarget.style.background = 'rgba(239,68,68,0.1)' }}
            onMouseLeave={e => { e.currentTarget.style.background = 'transparent' }}
          >
            <Trash2 size={15} /> Clear All Trades
          </button>
        </div>

        {/* spacer — keeps the two destructive actions far apart */}
        <div style={{ height: '1px', background: '#1a1a1a', margin: '26px 0' }} />

        {/* Reset Full Account */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '16px', flexWrap: 'wrap' }}>
          <div style={{ minWidth: 0, flex: 1 }}>
            <div style={{ fontSize: '14px', fontWeight: '600', color: 'var(--text-hi)', marginBottom: '3px' }}>Reset Full Account</div>
            <div style={{ fontSize: '11.5px', color: '#666', lineHeight: 1.4 }}>Delete all trades, reset your stats, and wipe all local data.</div>
          </div>
          <button
            onClick={() => { setConfirmText(''); setDangerAction('reset') }}
            style={{ display: 'flex', alignItems: 'center', gap: '8px', background: '#ef4444', border: '1px solid #ef4444', color: '#fff', borderRadius: '10px', padding: '11px 18px', fontSize: '13px', fontWeight: '700', cursor: 'pointer', fontFamily: 'inherit', transition: 'opacity 0.15s', flexShrink: 0 }}
            onMouseEnter={e => { e.currentTarget.style.opacity = '0.88' }}
            onMouseLeave={e => { e.currentTarget.style.opacity = '1' }}
          >
            <RefreshCw size={15} /> Reset Full Account
          </button>
        </div>
      </div>

      {/* ── Danger Zone confirmation modal (type-to-confirm) ── */}
      {dangerCfg && createPortal(
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.78)', backdropFilter: 'blur(4px)', WebkitBackdropFilter: 'blur(4px)', zIndex: 100000, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '20px' }} onClick={closeDanger}>
          <div onClick={e => e.stopPropagation()} style={{ width: '100%', maxWidth: '440px', background: '#0d0d0d', border: '1px solid rgba(239,68,68,0.3)', borderRadius: '16px', padding: '26px', boxShadow: '0 32px 100px rgba(0,0,0,0.9)', animation: 'modalIn 0.2s ease both' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '11px', marginBottom: '14px' }}>
              <div style={{ width: '38px', height: '38px', borderRadius: '10px', background: 'rgba(239,68,68,0.12)', border: '1px solid rgba(239,68,68,0.3)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                <dangerCfg.Icon size={18} color="#ef4444" />
              </div>
              <div style={{ fontSize: '17px', fontWeight: '800', color: '#fff', letterSpacing: '-0.3px' }}>{dangerCfg.title}</div>
            </div>
            <div style={{ fontSize: '13px', color: '#bbb', lineHeight: 1.6, marginBottom: '20px' }}>{dangerCfg.msg}</div>
            <div style={{ fontSize: '11px', color: '#777', marginBottom: '8px' }}>Type <span style={{ color: '#ef4444', fontWeight: '700', letterSpacing: '0.05em' }}>{dangerCfg.word}</span> to confirm</div>
            <input
              autoFocus
              value={confirmText}
              onChange={e => setConfirmText(e.target.value)}
              placeholder={dangerCfg.word}
              disabled={dangerBusy}
              style={{ width: '100%', background: '#080808', border: '1px solid #222', borderRadius: '10px', padding: '11px 13px', color: '#fff', fontSize: '14px', fontFamily: 'inherit', outline: 'none', letterSpacing: '0.08em', boxSizing: 'border-box', marginBottom: '22px' }}
            />
            <div style={{ display: 'flex', gap: '10px', justifyContent: 'flex-end' }}>
              <button onClick={closeDanger} disabled={dangerBusy} style={{ background: 'transparent', border: '1px solid #2a2a2a', color: 'var(--text-md)', borderRadius: '10px', padding: '10px 18px', fontSize: '13px', cursor: dangerBusy ? 'wait' : 'pointer', fontFamily: 'inherit' }}>Cancel</button>
              <button
                onClick={dangerCfg.onConfirm}
                disabled={dangerBusy || confirmText !== dangerCfg.word}
                style={{ display: 'flex', alignItems: 'center', gap: '7px', background: '#ef4444', border: 'none', color: '#fff', borderRadius: '10px', padding: '10px 20px', fontSize: '13px', fontWeight: '700', fontFamily: 'inherit', cursor: (dangerBusy || confirmText !== dangerCfg.word) ? 'not-allowed' : 'pointer', opacity: (dangerBusy || confirmText !== dangerCfg.word) ? 0.45 : 1, transition: 'opacity 0.15s' }}
              >
                {dangerBusy ? <><Loader2 size={13} className="spin" /> Working…</> : <><dangerCfg.Icon size={14} /> {dangerCfg.confirmLabel}</>}
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}
    </div>
  )
}

// ─── Network ──────────────────────────────────────────────────
const SESSION_TYPE_CFG = {
  LIVE:       { bg: 'rgba(255,80,80,0.10)',   border: 'rgba(255,80,80,0.30)',   color: '#ff8080' },
  WEBINAR:    { bg: 'rgba(120,180,255,0.10)', border: 'rgba(120,180,255,0.30)', color: '#7cc9ff' },
  BREAKDOWN:  { bg: 'rgba(170,255,160,0.10)', border: 'rgba(170,255,160,0.30)', color: '#aaffa0' },
  PSYCHOLOGY: { bg: 'rgba(194,140,255,0.10)', border: 'rgba(194,140,255,0.30)', color: '#c28cff' },
}

function NetworkAvatar({ name, size = 32 }) {
  const initials = (name || 'U').split(/\s+/).map(s => s[0]).slice(0, 2).join('').toUpperCase()
  return (
    <div style={{ width: size, height: size, borderRadius: '50%', background: '#141414', border: '1px solid #222', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: size * 0.36, fontWeight: '700', color: '#aaa', flexShrink: 0 }}>{initials}</div>
  )
}

function CountdownLabel({ targetISO }) {
  const [now, setNow] = useState(Date.now())
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 60_000); return () => clearInterval(t) }, [])
  const diff = new Date(targetISO).getTime() - now
  if (diff < 0) return null
  if (diff > 24 * 60 * 60 * 1000) return null
  const h = Math.floor(diff / 3_600_000)
  const m = Math.floor((diff % 3_600_000) / 60_000)
  return <span style={{ color: '#ffd966', fontWeight: '700' }}>Starting in {h > 0 ? `${h}h ` : ''}{m}m</span>
}

function NetworkModal({ children, onClose, maxWidth = '560px' }) {
  return createPortal(
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.75)', backdropFilter: 'blur(4px)', WebkitBackdropFilter: 'blur(4px)', zIndex: 1000, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '20px' }} onClick={onClose}>
      <div onClick={e => e.stopPropagation()} style={{ width: '100%', maxWidth, maxHeight: '90vh', overflowY: 'auto', background: '#0d0d0d', border: '1px solid #1f1f1f', borderRadius: '16px', padding: '28px', boxShadow: '0 32px 100px rgba(0,0,0,0.9)', animation: 'modalIn 0.2s ease both', position: 'relative' }}>
        <button onClick={onClose} style={{ position: 'absolute', top: '18px', right: '18px', background: 'transparent', border: 'none', color: '#666', cursor: 'pointer', fontSize: '20px', lineHeight: 1, padding: '4px', minHeight: 'auto', zIndex: 1 }}>✕</button>
        {children}
      </div>
    </div>,
    document.body
  )
}

// ─── Network · Sessions ─────────────────
function NetworkSessions({ isAdmin, creators, session }) {
  const [sessions, setSessions] = useState(() => loadNetwork('network_sessions', NETWORK_SEED_SESSIONS))
  const [replays,  setReplays]  = useState(() => loadNetwork('network_replays',  NETWORK_SEED_REPLAYS))
  const [modal,    setModal]    = useState(null) // 'session' | 'replay' | null
  const [draft,    setDraft]    = useState({})
  const myId = session?.user?.id
  // RSVP state: sessionKey -> { count, mine: row|null }
  const [rsvps, setRsvps] = useState({})

  useEffect(() => {
    if (!myId || sessions.length === 0) return
    let alive = true
    ;(async () => {
      try {
        const keys = sessions.map(s => String(s.id))
        const { data } = await supabase.from('session_rsvps').select('*').in('session_key', keys)
        if (!alive) return
        const map = {}
        keys.forEach(k => { map[k] = { count: 0, mine: null } })
        ;(data || []).forEach(r => {
          map[r.session_key] = map[r.session_key] || { count: 0, mine: null }
          map[r.session_key].count += 1
          if (r.user_id === myId) map[r.session_key].mine = r
        })
        setRsvps(map)
      } catch (e) { console.warn('[rsvp] load', e?.message) }
    })()
    return () => { alive = false }
  }, [myId, sessions])

  const toggleRsvp = async (s) => {
    if (!myId) return
    const key = String(s.id)
    const cur = rsvps[key] || { count: 0, mine: null }
    try {
      if (cur.mine) {
        await supabase.from('session_rsvps').delete().eq('id', cur.mine.id)
        setRsvps(p => ({ ...p, [key]: { count: Math.max(0, cur.count - 1), mine: null } }))
      } else {
        const { data, error } = await supabase.from('session_rsvps').insert({ session_key: key, user_id: myId, notify: false }).select().single()
        if (error) throw error
        setRsvps(p => ({ ...p, [key]: { count: cur.count + 1, mine: data } }))
        toast.success("You're in — see you there")
      }
    } catch (e) { toast.error(e.message) }
  }

  const toggleNotify = async (s) => {
    const key = String(s.id)
    const cur = rsvps[key]
    if (!cur?.mine) return
    try {
      const next = !cur.mine.notify
      await supabase.from('session_rsvps').update({ notify: next }).eq('id', cur.mine.id)
      setRsvps(p => ({ ...p, [key]: { ...cur, mine: { ...cur.mine, notify: next } } }))
      toast.success(next ? "We'll notify you before it starts" : 'Notification off')
    } catch (e) { toast.error(e.message) }
  }

  const persist = (next, key, setter) => { setter(next); saveNetwork(key, next) }
  const upcoming = [...sessions].sort((a, b) => new Date(a.scheduled_at) - new Date(b.scheduled_at))
  const past     = [...replays].sort((a, b) => new Date(b.recorded_at) - new Date(a.recorded_at))

  const openNewSession = () => { setDraft({ title: '', description: '', type: 'WEBINAR', scheduled_at: '', zoom_link: '', creator_id: creators[0]?.id || 1, is_live: false }); setModal('session') }
  const openNewReplay  = () => { setDraft({ title: '', youtube_url: '', creator_id: creators[0]?.id || 1, duration: '' }); setModal('replay') }
  const saveSession = () => {
    if (!draft.title || !draft.scheduled_at) return
    const next = [...sessions, { ...draft, id: Date.now() }]
    persist(next, 'network_sessions', setSessions)
    setModal(null)
  }
  const saveReplay = () => {
    if (!draft.title || !draft.youtube_url) return
    const next = [...replays, { ...draft, id: Date.now(), recorded_at: new Date().toISOString() }]
    persist(next, 'network_replays', setReplays)
    setModal(null)
  }
  const deleteSession = (id) => { if (!confirm('Delete this session?')) return; const next = sessions.filter(s => s.id !== id); persist(next, 'network_sessions', setSessions) }
  const deleteReplay  = (id) => { if (!confirm('Delete this replay?'))  return; const next = replays.filter(r => r.id !== id);  persist(next, 'network_replays',  setReplays) }

  const creatorOf = (id) => creators.find(c => c.id === id) || { name: 'Unknown' }
  const fmtDateTime = (iso) => { try { return new Date(iso).toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) } catch { return iso } }

  const cardS = { background: 'var(--card-bg)', border: '1px solid var(--card-border)', borderRadius: '14px', padding: '20px', backdropFilter: 'var(--card-blur, none)' }

  return (
    <>
      {/* Upcoming */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
        <div style={{ fontSize: '11px', fontWeight: '600', letterSpacing: '0.1em', textTransform: 'uppercase', color: '#888' }}>Upcoming Sessions</div>
        {isAdmin && (
          <button onClick={openNewSession} style={{ background: 'rgba(170,255,160,0.08)', border: '1px solid rgba(170,255,160,0.25)', color: '#aaffa0', borderRadius: '8px', padding: '7px 14px', fontSize: '12px', fontWeight: '600', cursor: 'pointer', fontFamily: 'inherit', display: 'flex', alignItems: 'center', gap: '6px' }}><Plus size={13} /> Add Session</button>
        )}
      </div>

      {upcoming.length === 0 ? (
        <div style={{ ...cardS, padding: '40px', textAlign: 'center', fontSize: '13px', color: 'var(--text-lo)' }}>No upcoming sessions</div>
      ) : (
        <div style={{ display: 'grid', gap: '10px', marginBottom: '32px' }}>
          {upcoming.map(s => {
            const cfg = SESSION_TYPE_CFG[s.type] || SESSION_TYPE_CFG.WEBINAR
            const c = creatorOf(s.creator_id)
            return (
              <div key={s.id} style={{ ...cardS, position: 'relative' }}>
                <div style={{ display: 'flex', alignItems: 'flex-start', gap: '14px' }}>
                  <NetworkAvatar name={c.name} size={42} />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '6px', flexWrap: 'wrap' }}>
                      <span style={{ fontSize: '11px', fontWeight: '700', letterSpacing: '0.06em', color: cfg.color, background: cfg.bg, border: `1px solid ${cfg.border}`, padding: '3px 9px', borderRadius: '99px' }}>{s.type}</span>
                      {s.is_live && (
                        <span style={{ fontSize: '11px', fontWeight: '700', color: '#fff', background: '#ff4040', padding: '3px 9px', borderRadius: '99px', display: 'inline-flex', alignItems: 'center', gap: '6px', animation: 'goalPulse 1.4s ease-in-out infinite' }}>
                          <span style={{ width: '6px', height: '6px', borderRadius: '50%', background: '#fff' }} />
                          LIVE NOW
                        </span>
                      )}
                      <CountdownLabel targetISO={s.scheduled_at} />
                    </div>
                    <div style={{ fontSize: '15px', fontWeight: '700', color: 'var(--text-hi)', marginBottom: '4px' }}>{s.title}</div>
                    <div style={{ fontSize: '12px', color: 'var(--text-md)', marginBottom: '6px' }}>{c.name} · {fmtDateTime(s.scheduled_at)}{s.duration_min ? ` · ${s.duration_min}min` : ''}</div>
                    {s.description && <div style={{ fontSize: '12px', color: 'var(--text-lo)', lineHeight: 1.5, marginBottom: '12px' }}>{s.description}</div>}
                    <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
                      {s.zoom_link && (
                        <a href={s.zoom_link} target="_blank" rel="noopener noreferrer" style={{ background: '#fff', color: '#000', border: 'none', borderRadius: '99px', padding: '8px 18px', fontSize: '12px', fontWeight: '700', textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: '6px' }}><Video size={12} /> Join Session</a>
                      )}
                      {(() => {
                        const r = rsvps[String(s.id)] || { count: 0, mine: null }
                        return (
                          <>
                            <button onClick={() => toggleRsvp(s)} style={{
                              background: r.mine ? 'rgba(170,255,160,0.10)' : 'transparent',
                              border: `1px solid ${r.mine ? 'rgba(170,255,160,0.35)' : 'var(--card-border)'}`,
                              color: r.mine ? '#aaffa0' : 'var(--text-md)',
                              borderRadius: '99px', padding: '7px 14px', fontSize: '11px', fontWeight: '700',
                              cursor: 'pointer', fontFamily: 'inherit', minHeight: 'auto', display: 'inline-flex', alignItems: 'center', gap: '6px',
                            }}>
                              <Check size={12} /> {r.mine ? 'Going' : 'RSVP'}{r.count > 0 ? ` · ${r.count}` : ''}
                            </button>
                            {r.mine && (
                              <button onClick={() => toggleNotify(s)} title="Notify me before it starts" style={{
                                background: r.mine.notify ? 'rgba(255,217,102,0.10)' : 'transparent',
                                border: `1px solid ${r.mine.notify ? 'rgba(255,217,102,0.35)' : 'var(--card-border)'}`,
                                color: r.mine.notify ? '#ffd966' : '#666',
                                borderRadius: '99px', padding: '7px 12px', fontSize: '11px', fontWeight: '700',
                                cursor: 'pointer', fontFamily: 'inherit', minHeight: 'auto', display: 'inline-flex', alignItems: 'center', gap: '6px',
                              }}>
                                <Bell size={12} /> {r.mine.notify ? 'Notifying' : 'Notify me'}
                              </button>
                            )}
                          </>
                        )
                      })()}
                      {isAdmin && (
                        <button onClick={() => deleteSession(s.id)} style={{ background: 'transparent', border: '1px solid #2a2a2a', color: '#666', borderRadius: '99px', padding: '7px 14px', fontSize: '11px', cursor: 'pointer', fontFamily: 'inherit', minHeight: 'auto' }}>Delete</button>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            )
          })}
        </div>
      )}

      {/* Past replays */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
        <div style={{ fontSize: '11px', fontWeight: '600', letterSpacing: '0.1em', textTransform: 'uppercase', color: '#888' }}>Past Sessions / Replays</div>
        {isAdmin && (
          <button onClick={openNewReplay} style={{ background: 'transparent', border: '1px solid var(--card-border)', color: 'var(--text-md)', borderRadius: '8px', padding: '7px 14px', fontSize: '12px', cursor: 'pointer', fontFamily: 'inherit', display: 'flex', alignItems: 'center', gap: '6px' }}><Plus size={13} /> Add Replay</button>
        )}
      </div>

      {past.length === 0 ? (
        <div style={{ ...cardS, padding: '40px', textAlign: 'center', fontSize: '13px', color: 'var(--text-lo)' }}>No replays yet</div>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: '12px' }} className="chart-grid">
          {past.map(r => {
            const id = ytId(r.youtube_url)
            const thumb = id ? `https://img.youtube.com/vi/${id}/maxresdefault.jpg` : null
            const c = creatorOf(r.creator_id)
            return (
              <div key={r.id} style={{ ...cardS, padding: 0, overflow: 'hidden' }}>
                <a href={r.youtube_url} target="_blank" rel="noopener noreferrer" style={{ display: 'block', position: 'relative', aspectRatio: '16/9', background: '#000', textDecoration: 'none' }}>
                  {thumb ? <img src={thumb} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} onError={e => { e.target.style.display = 'none' }} /> : null}
                  <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'linear-gradient(to top, rgba(0,0,0,0.6), rgba(0,0,0,0.1))' }}>
                    <div style={{ width: '52px', height: '52px', borderRadius: '50%', background: 'rgba(255,255,255,0.92)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                      <Play size={22} color="#000" fill="#000" />
                    </div>
                  </div>
                  {r.duration && <div style={{ position: 'absolute', bottom: '8px', right: '8px', background: 'rgba(0,0,0,0.8)', color: '#fff', fontSize: '11px', fontWeight: '600', padding: '2px 6px', borderRadius: '4px' }}>{r.duration}</div>}
                </a>
                <div style={{ padding: '14px' }}>
                  <div style={{ fontSize: '13px', fontWeight: '700', color: 'var(--text-hi)', marginBottom: '4px', lineHeight: 1.3 }}>{r.title}</div>
                  <div style={{ fontSize: '11px', color: '#666' }}>{c.name} · {new Date(r.recorded_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}</div>
                  {isAdmin && <button onClick={() => deleteReplay(r.id)} style={{ marginTop: '8px', background: 'transparent', border: '1px solid #2a2a2a', color: '#555', borderRadius: '6px', padding: '4px 10px', fontSize: '10px', cursor: 'pointer', fontFamily: 'inherit', minHeight: 'auto' }}>Delete</button>}
                </div>
              </div>
            )
          })}
        </div>
      )}

      {/* Modals */}
      {modal === 'session' && (
        <NetworkModal onClose={() => setModal(null)}>
          <div style={{ fontSize: '17px', fontWeight: '800', color: '#fff', marginBottom: '18px' }}>Add Session</div>
          <FormField label="Title"><input value={draft.title} onChange={e => setDraft({ ...draft, title: e.target.value })} style={inp} placeholder="e.g. Live NQ Market Open" /></FormField>
          <FormField label="Description"><textarea value={draft.description} onChange={e => setDraft({ ...draft, description: e.target.value })} style={{ ...inp, minHeight: '70px', resize: 'vertical' }} /></FormField>
          <FormField label="Type">
            <CustomSelect value={draft.type} onChange={v => setDraft({ ...draft, type: v })} options={['LIVE', 'WEBINAR', 'BREAKDOWN', 'PSYCHOLOGY']} />
          </FormField>
          <FormField label="Date & Time"><input type="datetime-local" value={draft.scheduled_at?.slice(0, 16) || ''} onChange={e => setDraft({ ...draft, scheduled_at: new Date(e.target.value).toISOString() })} style={inp} /></FormField>
          <FormField label="Duration (min)"><input type="number" value={draft.duration_min || 60} onChange={e => setDraft({ ...draft, duration_min: parseInt(e.target.value) || 60 })} style={inp} /></FormField>
          <FormField label="Zoom Link"><input value={draft.zoom_link} onChange={e => setDraft({ ...draft, zoom_link: e.target.value })} style={inp} placeholder="https://zoom.us/j/..." /></FormField>
          <FormField label="Creator">
            <CustomSelect value={String(draft.creator_id)} onChange={v => setDraft({ ...draft, creator_id: parseInt(v) })} options={creators.map(c => String(c.id))} labels={creators.reduce((a, c) => ({ ...a, [c.id]: c.name }), {})} />
          </FormField>
          <FormField label=""><label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '13px', color: 'var(--text-md)', cursor: 'pointer' }}><input type="checkbox" checked={!!draft.is_live} onChange={e => setDraft({ ...draft, is_live: e.target.checked })} /> Currently live</label></FormField>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '8px' }}>
            <button onClick={() => setModal(null)} style={{ background: 'transparent', border: '1px solid #2a2a2a', color: 'var(--text-md)', borderRadius: '99px', padding: '9px 18px', fontSize: '12px', cursor: 'pointer', fontFamily: 'inherit' }}>Cancel</button>
            <button onClick={saveSession} style={{ background: '#fff', color: '#000', border: 'none', borderRadius: '99px', padding: '9px 20px', fontSize: '12px', fontWeight: '700', cursor: 'pointer', fontFamily: 'inherit' }}>Save</button>
          </div>
        </NetworkModal>
      )}
      {modal === 'replay' && (
        <NetworkModal onClose={() => setModal(null)}>
          <div style={{ fontSize: '17px', fontWeight: '800', color: '#fff', marginBottom: '18px' }}>Add Replay</div>
          <FormField label="Title"><input value={draft.title} onChange={e => setDraft({ ...draft, title: e.target.value })} style={inp} /></FormField>
          <FormField label="YouTube URL"><input value={draft.youtube_url} onChange={e => setDraft({ ...draft, youtube_url: e.target.value })} style={inp} placeholder="https://youtube.com/watch?v=..." /></FormField>
          <FormField label="Duration"><input value={draft.duration} onChange={e => setDraft({ ...draft, duration: e.target.value })} style={inp} placeholder="12:34" /></FormField>
          <FormField label="Creator">
            <CustomSelect value={String(draft.creator_id)} onChange={v => setDraft({ ...draft, creator_id: parseInt(v) })} options={creators.map(c => String(c.id))} labels={creators.reduce((a, c) => ({ ...a, [c.id]: c.name }), {})} />
          </FormField>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '8px' }}>
            <button onClick={() => setModal(null)} style={{ background: 'transparent', border: '1px solid #2a2a2a', color: 'var(--text-md)', borderRadius: '99px', padding: '9px 18px', fontSize: '12px', cursor: 'pointer', fontFamily: 'inherit' }}>Cancel</button>
            <button onClick={saveReplay} style={{ background: '#fff', color: '#000', border: 'none', borderRadius: '99px', padding: '9px 20px', fontSize: '12px', fontWeight: '700', cursor: 'pointer', fontFamily: 'inherit' }}>Save</button>
          </div>
        </NetworkModal>
      )}
    </>
  )
}

// Small label helper for forms
function FormField({ label, children }) {
  return (
    <div style={{ marginBottom: '12px' }}>
      {label && <div style={{ ...lbl, marginBottom: '7px' }}>{label}</div>}
      {children}
    </div>
  )
}

// ─── Network · Creators ─────────────────
function NetworkCreators({ isAdmin, creators, setCreators }) {
  const [profile, setProfile] = useState(null)
  const [modal,   setModal]   = useState(null)
  const [draft,   setDraft]   = useState({})
  const cardS = { background: 'var(--card-bg)', border: '1px solid var(--card-border)', borderRadius: '14px', padding: '20px', backdropFilter: 'var(--card-blur, none)' }
  const persist = (next) => { setCreators(next); saveNetwork('network_creators', next) }

  const openAdd = () => { setDraft({ name: '', bio: '', strategy: '', twitter: '', instagram: '', user_id: '' }); setModal(true) }
  const save = () => {
    if (!draft.name) return
    const next = [...creators, { ...draft, id: Date.now() }]
    persist(next)
    setModal(false)
  }
  const del = (id) => { if (!confirm('Delete this creator?')) return; persist(creators.filter(c => c.id !== id)) }

  return (
    <>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
        <div style={{ fontSize: '11px', fontWeight: '600', letterSpacing: '0.1em', textTransform: 'uppercase', color: '#888' }}>Creators</div>
        {isAdmin && (
          <button onClick={openAdd} style={{ background: 'rgba(170,255,160,0.08)', border: '1px solid rgba(170,255,160,0.25)', color: '#aaffa0', borderRadius: '8px', padding: '7px 14px', fontSize: '12px', fontWeight: '600', cursor: 'pointer', fontFamily: 'inherit', display: 'flex', alignItems: 'center', gap: '6px' }}><Plus size={13} /> Add Creator</button>
        )}
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: '12px' }} className="chart-grid">
        {creators.map(c => (
          <div key={c.id} style={cardS}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '12px' }}>
              <NetworkAvatar name={c.name} size={48} />
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: '15px', fontWeight: '700', color: 'var(--text-hi)' }}>{c.name}</div>
                <div style={{ fontSize: '11px', color: '#aaffa0', marginTop: '2px' }}>{c.strategy}</div>
              </div>
            </div>
            <div style={{ fontSize: '12px', color: 'var(--text-md)', lineHeight: 1.5, marginBottom: '12px', minHeight: '40px' }}>{c.bio}</div>
            <div style={{ display: 'flex', gap: '6px', marginBottom: '12px', flexWrap: 'wrap' }}>
              {c.twitter   && <a href={`https://x.com/${c.twitter}`}        target="_blank" rel="noopener noreferrer" style={{ background: '#141414', border: '1px solid #222', color: '#aaa', borderRadius: '99px', padding: '4px 10px', fontSize: '11px', textDecoration: 'none' }}>@{c.twitter}</a>}
              {c.instagram && <a href={`https://instagram.com/${c.instagram}`} target="_blank" rel="noopener noreferrer" style={{ background: '#141414', border: '1px solid #222', color: '#aaa', borderRadius: '99px', padding: '4px 10px', fontSize: '11px', textDecoration: 'none' }}>IG</a>}
            </div>
            <div style={{ display: 'flex', gap: '6px' }}>
              <button onClick={() => setProfile(c)} style={{ flex: 1, background: 'transparent', border: '1px solid #2a2a2a', color: 'var(--text-md)', borderRadius: '8px', padding: '7px', fontSize: '11px', fontWeight: '600', cursor: 'pointer', fontFamily: 'inherit' }}>View Profile</button>
              {isAdmin && <button onClick={() => del(c.id)} style={{ background: 'transparent', border: '1px solid #2a2a2a', color: '#555', borderRadius: '8px', padding: '7px 10px', fontSize: '11px', cursor: 'pointer', fontFamily: 'inherit', minHeight: 'auto' }}><Trash2 size={11} /></button>}
            </div>
          </div>
        ))}
      </div>

      {profile && (
        <NetworkModal onClose={() => setProfile(null)} maxWidth="520px">
          <div style={{ display: 'flex', alignItems: 'center', gap: '16px', marginBottom: '20px' }}>
            <NetworkAvatar name={profile.name} size={72} />
            <div>
              <div style={{ fontSize: '22px', fontWeight: '800', color: '#fff', letterSpacing: '-0.5px' }}>{profile.name}</div>
              <div style={{ fontSize: '12px', color: '#aaffa0', marginTop: '4px' }}>{profile.strategy}</div>
            </div>
          </div>
          <div style={{ fontSize: '13px', color: 'var(--text-md)', lineHeight: 1.6, marginBottom: '18px' }}>{profile.bio}</div>
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            {profile.twitter   && <a href={`https://x.com/${profile.twitter}`}        target="_blank" rel="noopener noreferrer" style={{ background: '#141414', border: '1px solid #222', color: '#ccc', borderRadius: '99px', padding: '6px 14px', fontSize: '12px', textDecoration: 'none' }}>X · @{profile.twitter}</a>}
            {profile.instagram && <a href={`https://instagram.com/${profile.instagram}`} target="_blank" rel="noopener noreferrer" style={{ background: '#141414', border: '1px solid #222', color: '#ccc', borderRadius: '99px', padding: '6px 14px', fontSize: '12px', textDecoration: 'none' }}>Instagram · @{profile.instagram}</a>}
          </div>
        </NetworkModal>
      )}

      {modal && (
        <NetworkModal onClose={() => setModal(false)}>
          <div style={{ fontSize: '17px', fontWeight: '800', color: '#fff', marginBottom: '18px' }}>Add Creator</div>
          <FormField label="Name"><input value={draft.name} onChange={e => setDraft({ ...draft, name: e.target.value })} style={inp} /></FormField>
          <FormField label="Bio"><textarea value={draft.bio} onChange={e => setDraft({ ...draft, bio: e.target.value })} style={{ ...inp, minHeight: '70px', resize: 'vertical' }} /></FormField>
          <FormField label="Strategy"><input value={draft.strategy} onChange={e => setDraft({ ...draft, strategy: e.target.value })} style={inp} placeholder="e.g. ICT · Futures" /></FormField>
          <FormField label="Twitter handle"><input value={draft.twitter} onChange={e => setDraft({ ...draft, twitter: e.target.value })} style={inp} placeholder="without @" /></FormField>
          <FormField label="Instagram handle"><input value={draft.instagram} onChange={e => setDraft({ ...draft, instagram: e.target.value })} style={inp} placeholder="without @" /></FormField>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '8px' }}>
            <button onClick={() => setModal(false)} style={{ background: 'transparent', border: '1px solid #2a2a2a', color: 'var(--text-md)', borderRadius: '99px', padding: '9px 18px', fontSize: '12px', cursor: 'pointer', fontFamily: 'inherit' }}>Cancel</button>
            <button onClick={save} style={{ background: '#fff', color: '#000', border: 'none', borderRadius: '99px', padding: '9px 20px', fontSize: '12px', fontWeight: '700', cursor: 'pointer', fontFamily: 'inherit' }}>Save</button>
          </div>
        </NetworkModal>
      )}
    </>
  )
}

// ─── Network · Breakdowns ───────────────
function NetworkBreakdowns({ isAdmin, creators }) {
  const [breakdowns, setBreakdowns] = useState(() => loadNetwork('network_breakdowns', NETWORK_SEED_BREAKDOWNS))
  const [filter,     setFilter]     = useState('all') // 'all' | 'wins' | 'losses' | <symbol>
  const [watching,   setWatching]   = useState(null)
  const [modal,      setModal]      = useState(false)
  const [draft,      setDraft]      = useState({})
  const persist = (next) => { setBreakdowns(next); saveNetwork('network_breakdowns', next) }

  const symbols = Array.from(new Set(breakdowns.map(b => b.symbol).filter(Boolean)))
  const filtered = breakdowns.filter(b => {
    if (filter === 'all') return true
    if (filter === 'wins')   return b.outcome === 'WIN'
    if (filter === 'losses') return b.outcome === 'LOSS'
    return b.symbol === filter
  })
  const creatorOf = (id) => creators.find(c => c.id === id) || { name: 'Unknown' }

  const openAdd = () => { setDraft({ title: '', symbol: 'NQ', direction: 'Long', outcome: 'WIN', youtube_url: '', description: '', lessons: '', creator_id: creators[0]?.id || 1 }); setModal(true) }
  const save = () => { if (!draft.title || !draft.youtube_url) return; persist([...breakdowns, { ...draft, id: Date.now() }]); setModal(false) }
  const del = (id) => { if (!confirm('Delete this breakdown?')) return; persist(breakdowns.filter(b => b.id !== id)) }

  const cardS = { background: 'var(--card-bg)', border: '1px solid var(--card-border)', borderRadius: '14px', backdropFilter: 'var(--card-blur, none)' }
  const pillStyle = (active) => ({ background: active ? 'var(--text-hi)' : 'transparent', border: `1px solid ${active ? 'var(--text-hi)' : 'var(--card-border)'}`, color: active ? 'var(--bg)' : 'var(--text-md)', fontSize: '12px', fontWeight: active ? '700' : '500', padding: '6px 14px', borderRadius: '99px', cursor: 'pointer', fontFamily: 'inherit', transition: 'all 0.15s' })

  return (
    <>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px', marginBottom: '14px' }}>
        <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
          <button onClick={() => setFilter('all')}    style={pillStyle(filter === 'all')}>All</button>
          <button onClick={() => setFilter('wins')}   style={pillStyle(filter === 'wins')}>Wins</button>
          <button onClick={() => setFilter('losses')} style={pillStyle(filter === 'losses')}>Losses</button>
          {symbols.map(s => <button key={s} onClick={() => setFilter(s)} style={pillStyle(filter === s)}>{s}</button>)}
        </div>
        {isAdmin && (
          <button onClick={openAdd} style={{ background: 'rgba(170,255,160,0.08)', border: '1px solid rgba(170,255,160,0.25)', color: '#aaffa0', borderRadius: '8px', padding: '7px 14px', fontSize: '12px', fontWeight: '600', cursor: 'pointer', fontFamily: 'inherit', display: 'flex', alignItems: 'center', gap: '6px' }}><Plus size={13} /> Add Breakdown</button>
        )}
      </div>

      {filtered.length === 0 ? (
        <div style={{ ...cardS, padding: '40px', textAlign: 'center', fontSize: '13px', color: 'var(--text-lo)' }}>No breakdowns yet</div>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: '12px' }} className="chart-grid">
          {filtered.map(b => {
            const id = ytId(b.youtube_url)
            const thumb = id ? `https://img.youtube.com/vi/${id}/maxresdefault.jpg` : null
            const c = creatorOf(b.creator_id)
            const isWin = b.outcome === 'WIN'
            return (
              <div key={b.id} style={{ ...cardS, overflow: 'hidden', cursor: 'pointer' }} onClick={() => setWatching(b)}>
                <div style={{ position: 'relative', aspectRatio: '16/9', background: '#000' }}>
                  {thumb ? <img src={thumb} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} onError={e => { e.target.style.display = 'none' }} /> : null}
                  <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'linear-gradient(to top, rgba(0,0,0,0.6), rgba(0,0,0,0.1))' }}>
                    <div style={{ width: '48px', height: '48px', borderRadius: '50%', background: 'rgba(255,255,255,0.92)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                      <Play size={20} color="#000" fill="#000" />
                    </div>
                  </div>
                  <div style={{ position: 'absolute', top: '8px', left: '8px', display: 'flex', gap: '6px' }}>
                    {b.symbol && <span style={{ background: 'rgba(0,0,0,0.8)', color: '#fff', fontSize: '11px', fontWeight: '700', padding: '3px 8px', borderRadius: '6px' }}>{b.symbol}</span>}
                    <span style={{ background: isWin ? 'rgba(170,255,160,0.9)' : 'rgba(255,128,128,0.9)', color: '#000', fontSize: '11px', fontWeight: '700', padding: '3px 8px', borderRadius: '6px' }}>{b.outcome}</span>
                  </div>
                </div>
                <div style={{ padding: '14px' }}>
                  <div style={{ fontSize: '13px', fontWeight: '700', color: 'var(--text-hi)', marginBottom: '6px', lineHeight: 1.3 }}>{b.title}</div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '8px' }}>
                    <NetworkAvatar name={c.name} size={20} />
                    <span style={{ fontSize: '11px', color: 'var(--text-md)' }}>{c.name}</span>
                  </div>
                  {b.description && <div style={{ fontSize: '11px', color: 'var(--text-lo)', lineHeight: 1.4, marginBottom: '8px' }}>{b.description.slice(0, 100)}{b.description.length > 100 ? '…' : ''}</div>}
                  {isAdmin && <button onClick={(e) => { e.stopPropagation(); del(b.id) }} style={{ background: 'transparent', border: '1px solid #2a2a2a', color: '#555', borderRadius: '6px', padding: '4px 10px', fontSize: '10px', cursor: 'pointer', fontFamily: 'inherit', minHeight: 'auto' }}>Delete</button>}
                </div>
              </div>
            )
          })}
        </div>
      )}

      {watching && (() => {
        const id = ytId(watching.youtube_url)
        const c = creatorOf(watching.creator_id)
        return (
          <NetworkModal onClose={() => setWatching(null)} maxWidth="720px">
            {id && (
              <div style={{ aspectRatio: '16/9', background: '#000', marginBottom: '16px', borderRadius: '10px', overflow: 'hidden' }}>
                <iframe src={`https://www.youtube.com/embed/${id}`} title={watching.title} style={{ width: '100%', height: '100%', border: 'none' }} allow="autoplay; encrypted-media; picture-in-picture" allowFullScreen />
              </div>
            )}
            <div style={{ fontSize: '18px', fontWeight: '800', color: '#fff', marginBottom: '6px' }}>{watching.title}</div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '14px' }}>
              <NetworkAvatar name={c.name} size={24} />
              <span style={{ fontSize: '12px', color: 'var(--text-md)' }}>{c.name}</span>
              {watching.symbol && <span style={{ background: '#141414', color: '#aaa', fontSize: '11px', fontWeight: '700', padding: '2px 8px', borderRadius: '6px', marginLeft: '6px' }}>{watching.symbol}</span>}
              <span style={{ background: watching.outcome === 'WIN' ? 'rgba(170,255,160,0.10)' : 'rgba(255,128,128,0.10)', border: `1px solid ${watching.outcome === 'WIN' ? 'rgba(170,255,160,0.30)' : 'rgba(255,128,128,0.30)'}`, color: watching.outcome === 'WIN' ? '#aaffa0' : '#ff8080', fontSize: '11px', fontWeight: '700', padding: '2px 8px', borderRadius: '99px' }}>{watching.outcome}</span>
            </div>
            {watching.description && <div style={{ fontSize: '13px', color: 'var(--text-md)', lineHeight: 1.6, marginBottom: '14px' }}>{watching.description}</div>}
            {watching.lessons && (
              <div>
                <div style={{ ...lbl, marginBottom: '8px' }}>Key Lessons</div>
                <div style={{ background: 'rgba(170,255,160,0.04)', border: '1px solid rgba(170,255,160,0.15)', borderRadius: '10px', padding: '14px', fontSize: '13px', color: 'var(--text-md)', lineHeight: 1.6, whiteSpace: 'pre-wrap' }}>{watching.lessons}</div>
              </div>
            )}
          </NetworkModal>
        )
      })()}

      {modal && (
        <NetworkModal onClose={() => setModal(false)}>
          <div style={{ fontSize: '17px', fontWeight: '800', color: '#fff', marginBottom: '18px' }}>Add Breakdown</div>
          <FormField label="Title"><input value={draft.title} onChange={e => setDraft({ ...draft, title: e.target.value })} style={inp} /></FormField>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '10px', marginBottom: '12px' }}>
            <FormField label="Symbol"><input value={draft.symbol} onChange={e => setDraft({ ...draft, symbol: e.target.value })} style={inp} /></FormField>
            <FormField label="Direction"><CustomSelect value={draft.direction} onChange={v => setDraft({ ...draft, direction: v })} options={['Long', 'Short']} /></FormField>
            <FormField label="Outcome"><CustomSelect value={draft.outcome} onChange={v => setDraft({ ...draft, outcome: v })} options={['WIN', 'LOSS', 'BE']} /></FormField>
          </div>
          <FormField label="YouTube URL"><input value={draft.youtube_url} onChange={e => setDraft({ ...draft, youtube_url: e.target.value })} style={inp} placeholder="https://youtube.com/watch?v=..." /></FormField>
          <FormField label="Description"><textarea value={draft.description} onChange={e => setDraft({ ...draft, description: e.target.value })} style={{ ...inp, minHeight: '70px', resize: 'vertical' }} /></FormField>
          <FormField label="Key Lessons"><textarea value={draft.lessons} onChange={e => setDraft({ ...draft, lessons: e.target.value })} style={{ ...inp, minHeight: '70px', resize: 'vertical' }} /></FormField>
          <FormField label="Creator">
            <CustomSelect value={String(draft.creator_id)} onChange={v => setDraft({ ...draft, creator_id: parseInt(v) })} options={creators.map(c => String(c.id))} labels={creators.reduce((a, c) => ({ ...a, [c.id]: c.name }), {})} />
          </FormField>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '8px' }}>
            <button onClick={() => setModal(false)} style={{ background: 'transparent', border: '1px solid #2a2a2a', color: 'var(--text-md)', borderRadius: '99px', padding: '9px 18px', fontSize: '12px', cursor: 'pointer', fontFamily: 'inherit' }}>Cancel</button>
            <button onClick={save} style={{ background: '#fff', color: '#000', border: 'none', borderRadius: '99px', padding: '9px 20px', fontSize: '12px', fontWeight: '700', cursor: 'pointer', fontFamily: 'inherit' }}>Save</button>
          </div>
        </NetworkModal>
      )}
    </>
  )
}

// ─── Network · Streaks ──────────────────
function NetworkStreaks({ session }) {
  const userKey = `network_streaks_${session?.user?.id || 'anon'}`
  const [checkins, setCheckins] = useState(() => {
    try { return JSON.parse(localStorage.getItem(userKey) || '[]') } catch { return [] }
  })
  const [note, setNote] = useState('')

  const todayKey = new Date().toISOString().slice(0, 10)
  const alreadyChecked = checkins.some(c => c.date === todayKey)

  const persist = (next) => { setCheckins(next); try { localStorage.setItem(userKey, JSON.stringify(next)) } catch {} }
  const checkIn = () => {
    if (alreadyChecked) return
    persist([...checkins, { date: todayKey, note: note.trim() || null }])
    setNote('')
  }

  // Compute current streak (consecutive days back from today)
  const dates = new Set(checkins.map(c => c.date))
  let currentStreak = 0
  let cursor = new Date()
  while (dates.has(cursor.toISOString().slice(0, 10))) {
    currentStreak++
    cursor.setDate(cursor.getDate() - 1)
  }
  // Longest streak
  const sortedDates = Array.from(dates).sort()
  let longest = 0, run = 0, prev = null
  for (const d of sortedDates) {
    if (prev) {
      const p = new Date(prev); p.setDate(p.getDate() + 1)
      run = (p.toISOString().slice(0, 10) === d) ? run + 1 : 1
    } else run = 1
    longest = Math.max(longest, run)
    prev = d
  }
  // This month rate
  const now = new Date()
  const ym = now.toISOString().slice(0, 7)
  const daysSoFar = now.getDate()
  const thisMonthCount = checkins.filter(c => c.date.startsWith(ym)).length
  const rate = daysSoFar > 0 ? Math.round((thisMonthCount / daysSoFar) * 100) : 0

  // Calendar — last 35 days
  const days = []
  for (let i = 34; i >= 0; i--) {
    const d = new Date(); d.setDate(d.getDate() - i)
    const key = d.toISOString().slice(0, 10)
    days.push({ key, on: dates.has(key), label: d.getDate(), isToday: key === todayKey })
  }

  // Mock leaderboard
  const leaderboard = [
    { name: 'Eugene',  streak: Math.max(currentStreak, 12) },
    { name: 'Carlos',  streak: 9 },
    { name: 'Mia',     streak: 7 },
    { name: 'Jordan',  streak: 5 },
    { name: 'Lina',    streak: 3 },
  ].sort((a, b) => b.streak - a.streak).slice(0, 5)

  const cardS = { background: 'var(--card-bg)', border: '1px solid var(--card-border)', borderRadius: '14px', padding: '24px', backdropFilter: 'var(--card-blur, none)' }

  return (
    <>
      {/* Streak counter */}
      <div style={{ ...cardS, textAlign: 'center', marginBottom: '16px', position: 'relative', overflow: 'hidden' }}>
        <div style={{ position: 'absolute', inset: 0, background: currentStreak > 0 ? 'radial-gradient(circle at 50% 100%, rgba(255,140,40,0.10), transparent 60%)' : 'none', pointerEvents: 'none' }} />
        <div style={{ position: 'relative' }}>
          <Flame size={28} color={currentStreak > 0 ? '#ff8c28' : '#444'} style={{ margin: '0 auto 8px' }} />
          <div style={{ fontSize: '56px', fontWeight: '900', letterSpacing: '-2px', color: '#fff', lineHeight: 1 }}>{currentStreak}</div>
          <div style={{ fontSize: '13px', color: '#aaa', marginTop: '6px', letterSpacing: '0.02em' }}>{currentStreak === 1 ? 'day streak' : 'day streak'} 🔥</div>
        </div>
      </div>

      {/* Check in */}
      <div style={{ ...cardS, marginBottom: '16px' }}>
        <div style={{ fontSize: '13px', fontWeight: '700', color: 'var(--text-hi)', marginBottom: '6px' }}>{alreadyChecked ? 'Checked in for today' : 'Check in for today'}</div>
        <div style={{ fontSize: '12px', color: '#666', marginBottom: '14px' }}>How was your trading mindset today? (optional)</div>
        <textarea
          value={note}
          onChange={e => setNote(e.target.value)}
          disabled={alreadyChecked}
          placeholder={alreadyChecked ? 'Come back tomorrow' : 'Patient, focused, followed the plan…'}
          style={{ ...inp, minHeight: '60px', resize: 'vertical', marginBottom: '12px', opacity: alreadyChecked ? 0.5 : 1 }}
        />
        <button
          onClick={checkIn}
          disabled={alreadyChecked}
          style={{ background: alreadyChecked ? 'rgba(170,255,160,0.10)' : '#fff', border: alreadyChecked ? '1px solid rgba(170,255,160,0.25)' : 'none', color: alreadyChecked ? '#aaffa0' : '#000', borderRadius: '99px', padding: '10px 24px', fontSize: '13px', fontWeight: '700', cursor: alreadyChecked ? 'default' : 'pointer', fontFamily: 'inherit', display: 'flex', alignItems: 'center', gap: '6px' }}
        >
          {alreadyChecked ? <><Check size={14} /> Checked in today</> : 'Check In Today'}
        </button>
      </div>

      {/* Stats + Calendar + Leaderboard */}
      <div style={{ display: 'grid', gridTemplateColumns: '3fr 2fr', gap: '12px', marginBottom: '16px' }} className="chart-grid">
        <div style={cardS}>
          <div style={{ ...lbl, marginBottom: '14px' }}>Last 35 Days</div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: '6px' }}>
            {days.map(d => (
              <div key={d.key} title={d.key} style={{
                aspectRatio: '1',
                borderRadius: '6px',
                background: d.on ? 'linear-gradient(135deg, #aaffa0 0%, #00cc66 100%)' : '#141414',
                border: `1px solid ${d.isToday ? '#aaffa0' : d.on ? 'transparent' : '#1f1f1f'}`,
                boxShadow: d.on ? '0 0 8px rgba(170,255,160,0.25)' : 'none',
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                fontSize: '10px', fontWeight: '600',
                color: d.on ? '#000' : d.isToday ? '#aaffa0' : '#444',
              }}>{d.label}</div>
            ))}
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '10px', marginTop: '18px' }}>
            {[
              { l: 'Current',  v: currentStreak,    color: '#ff8c28' },
              { l: 'Longest',  v: longest,          color: '#fff'    },
              { l: 'Total',    v: checkins.length,  color: '#fff'    },
              { l: 'This Month', v: `${rate}%`,     color: rate >= 50 ? '#aaffa0' : '#ffd966' },
            ].map(s => (
              <div key={s.l}>
                <div style={{ fontSize: '10px', color: '#666', letterSpacing: '0.08em', textTransform: 'uppercase', marginBottom: '6px' }}>{s.l}</div>
                <div style={{ fontSize: '20px', fontWeight: '800', color: s.color, letterSpacing: '-0.5px' }}>{s.v}</div>
              </div>
            ))}
          </div>
        </div>

        <div style={cardS}>
          <div style={{ ...lbl, marginBottom: '14px' }}>Community Streaks</div>
          {leaderboard.map((u, i) => (
            <div key={u.name + i} style={{ display: 'flex', alignItems: 'center', gap: '10px', padding: '10px 0', borderBottom: i === leaderboard.length - 1 ? 'none' : '1px solid #141414' }}>
              <div style={{ fontSize: '11px', fontWeight: '700', color: i === 0 ? '#ffd966' : '#666', width: '20px' }}>{i + 1}</div>
              <NetworkAvatar name={u.name} size={28} />
              <div style={{ flex: 1, fontSize: '13px', fontWeight: '600', color: 'var(--text-hi)' }}>{u.name}</div>
              <div style={{ fontSize: '13px', fontWeight: '700', color: '#ff8c28', display: 'flex', alignItems: 'center', gap: '4px' }}>
                <Flame size={12} /> {u.streak}
              </div>
            </div>
          ))}
        </div>
      </div>
    </>
  )
}

// ─── Network · Challenges ───────────────
const challengeStatus = (c) => {
  const today = new Date().toISOString().slice(0, 10)
  if (today < c.start_date) return 'UPCOMING'
  if (today > c.end_date)   return 'ENDED'
  return 'ACTIVE'
}
const STATUS_CFG = {
  ACTIVE:   { bg: 'rgba(170,255,160,0.10)', border: 'rgba(170,255,160,0.30)', color: '#aaffa0' },
  UPCOMING: { bg: 'rgba(120,180,255,0.10)', border: 'rgba(120,180,255,0.30)', color: '#7cc9ff' },
  ENDED:    { bg: 'rgba(180,180,180,0.08)', border: 'rgba(180,180,180,0.20)', color: '#999'    },
}

function NetworkChallenges({ isAdmin, session }) {
  const userId = session?.user?.id || 'anon'
  const userName = session?.user?.user_metadata?.full_name || session?.user?.email?.split('@')[0] || 'You'

  const [challenges,   setChallenges]   = useState(() => loadNetwork('network_challenges', NETWORK_SEED_CHALLENGES))
  const [participants, setParticipants] = useState(() => loadNetwork('network_challenge_participants', NETWORK_SEED_CHALLENGE_PARTICIPANTS))
  const [modal,        setModal]        = useState(null) // 'add' | 'edit' | null
  const [draft,        setDraft]        = useState({})
  const [leaderFor,    setLeaderFor]    = useState(null)

  const persistChallenges   = (next) => { setChallenges(next);   saveNetwork('network_challenges',   next) }
  const persistParticipants = (next) => { setParticipants(next); saveNetwork('network_challenge_participants', next) }

  const openAdd = () => { setDraft({ title: '', description: '', rules: '', reward: '', start_date: _today(), end_date: _addDays(7) }); setModal('add') }
  const openEdit = (c) => { setDraft({ ...c }); setModal('edit') }
  const save = () => {
    if (!draft.title || !draft.start_date || !draft.end_date) return
    if (modal === 'edit') {
      persistChallenges(challenges.map(c => c.id === draft.id ? { ...draft } : c))
    } else {
      persistChallenges([...challenges, { ...draft, id: Date.now(), created_at: new Date().toISOString() }])
    }
    setModal(null)
  }
  const del = (id) => {
    if (!confirm('Delete this challenge?')) return
    persistChallenges(challenges.filter(c => c.id !== id))
    persistParticipants(participants.filter(p => p.challenge_id !== id))
  }

  const joined = (cid) => participants.some(p => p.challenge_id === cid && p.user_id === userId)
  const join = (cid) => {
    if (joined(cid)) return
    persistParticipants([...participants, { id: Date.now(), challenge_id: cid, user_id: userId, user_name: userName, joined_at: new Date().toISOString() }])
  }
  const leave = (cid) => {
    persistParticipants(participants.filter(p => !(p.challenge_id === cid && p.user_id === userId)))
  }
  const countFor = (cid) => participants.filter(p => p.challenge_id === cid).length
  const topFor   = (cid) => participants.filter(p => p.challenge_id === cid).slice(0, 10)

  const fmtRange = (s, e) => {
    try {
      const f = (d) => new Date(d + 'T00:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
      return `${f(s)} → ${f(e)}`
    } catch { return `${s} → ${e}` }
  }
  const progressOf = (c) => {
    const today = new Date()
    const start = new Date(c.start_date + 'T00:00:00')
    const end   = new Date(c.end_date   + 'T23:59:59')
    const total = end - start
    if (total <= 0) return { pct: 0, daysLeft: 0 }
    const elapsed = today - start
    const pct = Math.max(0, Math.min(100, (elapsed / total) * 100))
    const daysLeft = Math.max(0, Math.ceil((end - today) / 86400000))
    return { pct, daysLeft }
  }

  const sorted = [...challenges].sort((a, b) => {
    const order = { ACTIVE: 0, UPCOMING: 1, ENDED: 2 }
    const sa = order[challengeStatus(a)], sb = order[challengeStatus(b)]
    if (sa !== sb) return sa - sb
    return new Date(a.start_date) - new Date(b.start_date)
  })

  const cardS = { background: 'var(--card-bg)', border: '1px solid var(--card-border)', borderRadius: '14px', padding: '20px', backdropFilter: 'var(--card-blur, none)' }

  return (
    <>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
        <div style={{ fontSize: '11px', fontWeight: '600', letterSpacing: '0.1em', textTransform: 'uppercase', color: '#888' }}>Trading Challenges</div>
        {isAdmin && (
          <button onClick={openAdd} style={{ background: 'rgba(170,255,160,0.08)', border: '1px solid rgba(170,255,160,0.25)', color: '#aaffa0', borderRadius: '8px', padding: '7px 14px', fontSize: '12px', fontWeight: '600', cursor: 'pointer', fontFamily: 'inherit', display: 'flex', alignItems: 'center', gap: '6px' }}><Plus size={13} /> Add Challenge</button>
        )}
      </div>

      {sorted.length === 0 ? (
        <div style={{ ...cardS, padding: '40px', textAlign: 'center', fontSize: '13px', color: 'var(--text-lo)' }}>No challenges yet</div>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(340px, 1fr))', gap: '14px' }} className="chart-grid">
          {sorted.map(c => {
            const status = challengeStatus(c)
            const cfg = STATUS_CFG[status]
            const { pct, daysLeft } = progressOf(c)
            const isJoined = joined(c.id)
            const count = countFor(c.id)
            return (
              <div key={c.id} style={{ ...cardS, position: 'relative' }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '10px', gap: '8px' }}>
                  <span style={{ fontSize: '11px', fontWeight: '700', letterSpacing: '0.06em', color: cfg.color, background: cfg.bg, border: `1px solid ${cfg.border}`, padding: '3px 9px', borderRadius: '99px' }}>{status}</span>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '11px', color: '#888' }}>
                    <Users size={11} /> {count} {count === 1 ? 'participant' : 'participants'}
                  </div>
                </div>

                <div style={{ display: 'flex', alignItems: 'flex-start', gap: '12px', marginBottom: '12px' }}>
                  <div style={{ width: '42px', height: '42px', borderRadius: '12px', background: 'rgba(255,217,102,0.08)', border: '1px solid rgba(255,217,102,0.20)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                    <Trophy size={20} color="#ffd966" />
                  </div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: '15px', fontWeight: '800', color: 'var(--text-hi)', letterSpacing: '-0.3px', marginBottom: '4px' }}>{c.title}</div>
                    <div style={{ fontSize: '11px', color: '#888', display: 'flex', alignItems: 'center', gap: '5px' }}>
                      <Calendar size={11} /> {fmtRange(c.start_date, c.end_date)}
                    </div>
                  </div>
                </div>

                {c.description && <div style={{ fontSize: '12px', color: 'var(--text-md)', lineHeight: 1.5, marginBottom: '12px' }}>{c.description}</div>}

                {c.rules && (
                  <div style={{ background: 'rgba(255,255,255,0.02)', border: '1px solid #1a1a1a', borderRadius: '10px', padding: '10px 12px', marginBottom: '12px' }}>
                    <div style={{ fontSize: '10px', color: '#666', letterSpacing: '0.1em', textTransform: 'uppercase', marginBottom: '4px' }}>Rules</div>
                    <div style={{ fontSize: '12px', color: 'var(--text-md)', lineHeight: 1.5 }}>{c.rules}</div>
                  </div>
                )}

                {c.reward && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '14px', fontSize: '12px', color: '#ffd966' }}>
                    <Award size={13} />
                    <span style={{ fontWeight: '600' }}>{c.reward}</span>
                  </div>
                )}

                <div style={{ marginBottom: '14px' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '10px', color: '#666', marginBottom: '6px', letterSpacing: '0.05em' }}>
                    <span>{status === 'UPCOMING' ? 'Starts soon' : status === 'ENDED' ? 'Completed' : `${daysLeft} ${daysLeft === 1 ? 'day' : 'days'} remaining`}</span>
                    <span>{Math.round(pct)}%</span>
                  </div>
                  <div style={{ height: '6px', background: '#141414', borderRadius: '99px', overflow: 'hidden' }}>
                    <div style={{ width: `${pct}%`, height: '100%', background: status === 'ENDED' ? '#444' : 'linear-gradient(90deg, #aaffa0 0%, #00cc66 100%)', borderRadius: '99px', transition: 'width 0.4s ease' }} />
                  </div>
                </div>

                <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                  {status !== 'ENDED' ? (
                    isJoined ? (
                      <button onClick={() => leave(c.id)} style={{ flex: 1, background: 'rgba(170,255,160,0.10)', border: '1px solid rgba(170,255,160,0.30)', color: '#aaffa0', borderRadius: '99px', padding: '9px 16px', fontSize: '12px', fontWeight: '700', cursor: 'pointer', fontFamily: 'inherit', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px' }}>
                        <Check size={13} /> Joined
                      </button>
                    ) : (
                      <button onClick={() => join(c.id)} style={{ flex: 1, background: '#fff', color: '#000', border: 'none', borderRadius: '99px', padding: '9px 16px', fontSize: '12px', fontWeight: '700', cursor: 'pointer', fontFamily: 'inherit' }}>
                        Join Challenge
                      </button>
                    )
                  ) : (
                    <button disabled style={{ flex: 1, background: 'transparent', border: '1px solid #2a2a2a', color: '#555', borderRadius: '99px', padding: '9px 16px', fontSize: '12px', fontWeight: '600', cursor: 'default', fontFamily: 'inherit' }}>Challenge Ended</button>
                  )}
                  <button onClick={() => setLeaderFor(c.id)} title="Leaderboard" style={{ background: 'transparent', border: '1px solid var(--card-border)', color: 'var(--text-md)', borderRadius: '99px', padding: '8px 12px', fontSize: '11px', cursor: 'pointer', fontFamily: 'inherit', display: 'flex', alignItems: 'center', gap: '5px' }}>
                    <Trophy size={12} />
                  </button>
                  {isAdmin && (
                    <>
                      <button onClick={() => openEdit(c)} title="Edit" style={{ background: 'transparent', border: '1px solid #2a2a2a', color: '#666', borderRadius: '99px', padding: '8px 10px', fontSize: '11px', cursor: 'pointer', fontFamily: 'inherit' }}><Pencil size={11} /></button>
                      <button onClick={() => del(c.id)}  title="Delete" style={{ background: 'transparent', border: '1px solid #2a2a2a', color: '#666', borderRadius: '99px', padding: '8px 10px', fontSize: '11px', cursor: 'pointer', fontFamily: 'inherit' }}><Trash2 size={11} /></button>
                    </>
                  )}
                </div>
              </div>
            )
          })}
        </div>
      )}

      {leaderFor !== null && (() => {
        const c = challenges.find(x => x.id === leaderFor)
        if (!c) return null
        const top = topFor(c.id)
        return (
          <NetworkModal onClose={() => setLeaderFor(null)} maxWidth="480px">
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '6px' }}>
              <Trophy size={20} color="#ffd966" />
              <div style={{ fontSize: '18px', fontWeight: '800', color: '#fff', letterSpacing: '-0.5px' }}>Leaderboard</div>
            </div>
            <div style={{ fontSize: '12px', color: 'var(--text-lo)', marginBottom: '20px' }}>{c.title}</div>
            {top.length === 0 ? (
              <div style={{ padding: '24px', textAlign: 'center', fontSize: '13px', color: 'var(--text-lo)' }}>No participants yet — be the first to join.</div>
            ) : (
              <div>
                {top.map((p, i) => (
                  <div key={p.id} style={{ display: 'flex', alignItems: 'center', gap: '10px', padding: '10px 0', borderBottom: i === top.length - 1 ? 'none' : '1px solid #141414' }}>
                    <div style={{ fontSize: '12px', fontWeight: '800', color: i === 0 ? '#ffd966' : i === 1 ? '#bbb' : i === 2 ? '#cd9166' : '#666', width: '22px' }}>{i + 1}</div>
                    <NetworkAvatar name={p.user_name} size={28} />
                    <div style={{ flex: 1, fontSize: '13px', fontWeight: '600', color: 'var(--text-hi)' }}>{p.user_name}{p.user_id === userId && <span style={{ color: '#aaffa0', marginLeft: '6px', fontSize: '11px' }}>(you)</span>}</div>
                    <div style={{ fontSize: '11px', color: '#666' }}>{new Date(p.joined_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}</div>
                  </div>
                ))}
              </div>
            )}
          </NetworkModal>
        )
      })()}

      {modal && (
        <NetworkModal onClose={() => setModal(null)}>
          <div style={{ fontSize: '17px', fontWeight: '800', color: '#fff', marginBottom: '18px' }}>{modal === 'edit' ? 'Edit Challenge' : 'Add Challenge'}</div>
          <FormField label="Title"><input value={draft.title || ''} onChange={e => setDraft({ ...draft, title: e.target.value })} style={inp} placeholder="e.g. No Revenge Trading Week" /></FormField>
          <FormField label="Description"><textarea value={draft.description || ''} onChange={e => setDraft({ ...draft, description: e.target.value })} style={{ ...inp, minHeight: '70px', resize: 'vertical' }} /></FormField>
          <FormField label="Rules"><textarea value={draft.rules || ''} onChange={e => setDraft({ ...draft, rules: e.target.value })} style={{ ...inp, minHeight: '60px', resize: 'vertical' }} placeholder="What participants must follow…" /></FormField>
          <FormField label="Reward"><input value={draft.reward || ''} onChange={e => setDraft({ ...draft, reward: e.target.value })} style={inp} placeholder="e.g. Featured on leaderboard" /></FormField>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
            <FormField label="Start Date"><input type="date" value={draft.start_date || ''} onChange={e => setDraft({ ...draft, start_date: e.target.value })} style={inp} /></FormField>
            <FormField label="End Date"><input type="date" value={draft.end_date || ''} onChange={e => setDraft({ ...draft, end_date: e.target.value })} style={inp} /></FormField>
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '8px' }}>
            <button onClick={() => setModal(null)} style={{ background: 'transparent', border: '1px solid #2a2a2a', color: 'var(--text-md)', borderRadius: '99px', padding: '9px 18px', fontSize: '12px', cursor: 'pointer', fontFamily: 'inherit' }}>Cancel</button>
            <button onClick={save} style={{ background: '#fff', color: '#000', border: 'none', borderRadius: '99px', padding: '9px 20px', fontSize: '12px', fontWeight: '700', cursor: 'pointer', fontFamily: 'inherit' }}>Save</button>
          </div>
        </NetworkModal>
      )}
    </>
  )
}

// ─── Network · Resources ────────────────
const CATEGORY_ICONS = {
  'Playbooks':       BookOpen,
  'Psychology':      Heart,
  'Risk Management': Shield,
  'Strategy':        Target,
  'Tools':           Settings2,
}
const CATEGORY_COLORS = {
  'Playbooks':       { bg: 'rgba(170,255,160,0.08)', border: 'rgba(170,255,160,0.25)', color: '#aaffa0' },
  'Psychology':      { bg: 'rgba(194,140,255,0.08)', border: 'rgba(194,140,255,0.25)', color: '#c28cff' },
  'Risk Management': { bg: 'rgba(255,128,128,0.08)', border: 'rgba(255,128,128,0.25)', color: '#ff8080' },
  'Strategy':        { bg: 'rgba(120,180,255,0.08)', border: 'rgba(120,180,255,0.25)', color: '#7cc9ff' },
  'Tools':           { bg: 'rgba(255,217,102,0.08)', border: 'rgba(255,217,102,0.25)', color: '#ffd966' },
}
const TYPE_ICONS = { PDF: FileText, VIDEO: Video, LINK: ExternalLink, TEMPLATE: Layers }

function NetworkResources({ isAdmin }) {
  const [resources, setResources] = useState(() => loadNetwork('network_resources', NETWORK_SEED_RESOURCES))
  const [filter,    setFilter]    = useState('All')
  const [query,     setQuery]     = useState('')
  const [modal,     setModal]     = useState(null)
  const [draft,     setDraft]     = useState({})

  const persist = (next) => { setResources(next); saveNetwork('network_resources', next) }
  const openAdd = () => { setDraft({ title: '', description: '', category: 'Playbooks', resource_type: 'PDF', url: '', file_size: '' }); setModal('add') }
  const openEdit = (r) => { setDraft({ ...r }); setModal('edit') }
  const save = () => {
    if (!draft.title || !draft.url) return
    if (modal === 'edit') {
      persist(resources.map(r => r.id === draft.id ? { ...draft } : r))
    } else {
      persist([...resources, { ...draft, id: Date.now(), created_at: new Date().toISOString() }])
    }
    setModal(null)
  }
  const del = (id) => { if (!confirm('Delete this resource?')) return; persist(resources.filter(r => r.id !== id)) }

  const filtered = resources.filter(r => {
    if (filter !== 'All' && r.category !== filter) return false
    if (query) {
      const q = query.toLowerCase()
      if (!r.title?.toLowerCase().includes(q) && !r.description?.toLowerCase().includes(q)) return false
    }
    return true
  })

  const pillStyle = (active) => ({ background: active ? 'var(--text-hi)' : 'transparent', border: `1px solid ${active ? 'var(--text-hi)' : 'var(--card-border)'}`, color: active ? 'var(--bg)' : 'var(--text-md)', fontSize: '12px', fontWeight: active ? '700' : '500', padding: '6px 14px', borderRadius: '99px', cursor: 'pointer', fontFamily: 'inherit', transition: 'all 0.15s', whiteSpace: 'nowrap' })
  const cardS = { background: 'var(--card-bg)', border: '1px solid var(--card-border)', borderRadius: '14px', padding: '18px', backdropFilter: 'var(--card-blur, none)' }
  const fmtDate = (iso) => { try { return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) } catch { return '' } }

  return (
    <>
      <div style={{ display: 'flex', gap: '10px', alignItems: 'center', marginBottom: '14px', flexWrap: 'wrap' }}>
        <div style={{ flex: 1, minWidth: '220px', position: 'relative' }}>
          <Search size={14} style={{ position: 'absolute', left: '14px', top: '50%', transform: 'translateY(-50%)', color: '#666', pointerEvents: 'none' }} />
          <input
            value={query}
            onChange={e => setQuery(e.target.value)}
            placeholder="Search resources…"
            style={{ ...inp, paddingLeft: '38px' }}
          />
        </div>
        {isAdmin && (
          <button onClick={openAdd} style={{ background: 'rgba(170,255,160,0.08)', border: '1px solid rgba(170,255,160,0.25)', color: '#aaffa0', borderRadius: '8px', padding: '9px 14px', fontSize: '12px', fontWeight: '600', cursor: 'pointer', fontFamily: 'inherit', display: 'flex', alignItems: 'center', gap: '6px' }}><Plus size={13} /> Add Resource</button>
        )}
      </div>

      <div style={{ display: 'flex', gap: '6px', marginBottom: '18px', flexWrap: 'wrap', overflowX: 'auto' }}>
        <button onClick={() => setFilter('All')} style={pillStyle(filter === 'All')}>All</button>
        {RESOURCE_CATEGORIES.map(cat => (
          <button key={cat} onClick={() => setFilter(cat)} style={pillStyle(filter === cat)}>{cat}</button>
        ))}
      </div>

      {filtered.length === 0 ? (
        <div style={{ ...cardS, padding: '40px', textAlign: 'center', fontSize: '13px', color: 'var(--text-lo)' }}>
          {query ? `No resources match "${query}"` : filter === 'All' ? 'No resources yet' : `No resources in ${filter}`}
        </div>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: '12px' }} className="chart-grid">
          {filtered.map(r => {
            const CatIcon = CATEGORY_ICONS[r.category] || BookOpen
            const TypeIcon = TYPE_ICONS[r.resource_type] || FileText
            const catCfg = CATEGORY_COLORS[r.category] || CATEGORY_COLORS['Playbooks']
            return (
              <div key={r.id} style={{ ...cardS, display: 'flex', flexDirection: 'column', gap: '12px' }}>
                <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '10px' }}>
                  <div style={{ width: '44px', height: '44px', borderRadius: '12px', background: catCfg.bg, border: `1px solid ${catCfg.border}`, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                    <CatIcon size={20} color={catCfg.color} />
                  </div>
                  <span style={{ fontSize: '10px', fontWeight: '700', letterSpacing: '0.08em', color: '#aaa', background: '#141414', border: '1px solid #1f1f1f', padding: '3px 9px', borderRadius: '99px', display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                    <TypeIcon size={10} /> {r.resource_type}
                  </span>
                </div>

                <div>
                  <div style={{ fontSize: '14px', fontWeight: '700', color: 'var(--text-hi)', marginBottom: '6px', lineHeight: 1.3, letterSpacing: '-0.2px' }}>{r.title}</div>
                  <div style={{ fontSize: '12px', color: 'var(--text-lo)', lineHeight: 1.5, display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{r.description}</div>
                </div>

                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', alignItems: 'center' }}>
                  <span style={{ fontSize: '10px', fontWeight: '700', letterSpacing: '0.06em', color: catCfg.color, background: catCfg.bg, border: `1px solid ${catCfg.border}`, padding: '3px 9px', borderRadius: '99px', textTransform: 'uppercase' }}>{r.category}</span>
                  {r.file_size && <span style={{ fontSize: '10px', color: '#666' }}>· {r.file_size}</span>}
                </div>

                <div style={{ display: 'flex', gap: '6px', marginTop: 'auto', alignItems: 'center' }}>
                  <a
                    href={r.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    style={{ flex: 1, background: '#fff', color: '#000', border: 'none', borderRadius: '99px', padding: '8px 14px', fontSize: '12px', fontWeight: '700', cursor: 'pointer', fontFamily: 'inherit', textDecoration: 'none', textAlign: 'center', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '6px' }}
                  >
                    {r.resource_type === 'LINK' || r.resource_type === 'VIDEO' ? <><ExternalLink size={12} /> View</> : <><Download size={12} /> Download</>}
                  </a>
                  {isAdmin && (
                    <>
                      <button onClick={() => openEdit(r)} title="Edit" style={{ background: 'transparent', border: '1px solid #2a2a2a', color: '#666', borderRadius: '99px', padding: '7px 10px', fontSize: '11px', cursor: 'pointer', fontFamily: 'inherit' }}><Pencil size={11} /></button>
                      <button onClick={() => del(r.id)} title="Delete" style={{ background: 'transparent', border: '1px solid #2a2a2a', color: '#666', borderRadius: '99px', padding: '7px 10px', fontSize: '11px', cursor: 'pointer', fontFamily: 'inherit' }}><Trash2 size={11} /></button>
                    </>
                  )}
                </div>

                {r.created_at && <div style={{ fontSize: '10px', color: '#555', letterSpacing: '0.02em' }}>Added {fmtDate(r.created_at)}</div>}
              </div>
            )
          })}
        </div>
      )}

      {modal && (
        <NetworkModal onClose={() => setModal(null)}>
          <div style={{ fontSize: '17px', fontWeight: '800', color: '#fff', marginBottom: '18px' }}>{modal === 'edit' ? 'Edit Resource' : 'Add Resource'}</div>
          <FormField label="Title"><input value={draft.title || ''} onChange={e => setDraft({ ...draft, title: e.target.value })} style={inp} placeholder="e.g. ICT Killzone Playbook" /></FormField>
          <FormField label="Description"><textarea value={draft.description || ''} onChange={e => setDraft({ ...draft, description: e.target.value })} style={{ ...inp, minHeight: '70px', resize: 'vertical' }} /></FormField>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
            <FormField label="Category"><CustomSelect value={draft.category} onChange={v => setDraft({ ...draft, category: v })} options={RESOURCE_CATEGORIES} /></FormField>
            <FormField label="Type"><CustomSelect value={draft.resource_type} onChange={v => setDraft({ ...draft, resource_type: v })} options={RESOURCE_TYPES} /></FormField>
          </div>
          <FormField label="URL"><input value={draft.url || ''} onChange={e => setDraft({ ...draft, url: e.target.value })} style={inp} placeholder="https://…" /></FormField>
          <FormField label="File size / duration"><input value={draft.file_size || ''} onChange={e => setDraft({ ...draft, file_size: e.target.value })} style={inp} placeholder="e.g. 2.4 MB or 45 min" /></FormField>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '8px' }}>
            <button onClick={() => setModal(null)} style={{ background: 'transparent', border: '1px solid #2a2a2a', color: 'var(--text-md)', borderRadius: '99px', padding: '9px 18px', fontSize: '12px', cursor: 'pointer', fontFamily: 'inherit' }}>Cancel</button>
            <button onClick={save} style={{ background: '#fff', color: '#000', border: 'none', borderRadius: '99px', padding: '9px 20px', fontSize: '12px', fontWeight: '700', cursor: 'pointer', fontFamily: 'inherit' }}>Save</button>
          </div>
        </NetworkModal>
      )}
    </>
  )
}

// ─── Network Page (LIMITLESS vertical layout) ─────────────
const NETWORK_ACCENT = '#e4e4e7'

function NetworkPage({ session, setPage, profile }) {
  const isAdmin = isSuperAdmin(session?.user?.email)
  // Network social features are open to every APPROVED user; admin-only
  // controls (announcements, creators, challenge creation…) stay gated inline.
  const allowed = isAdmin || isAnyAdmin(session?.user?.email) || profile?.status === 'approved'
  const [creators] = useState(() => loadNetwork('network_creators', NETWORK_SEED_CREATORS))
  const [memberCount,   setMemberCount]   = useState(null)
  const [msgsTodayCount, setMsgsTodayCount] = useState(null)
  const [announcements, setAnnouncements] = useState([])
  const [annDraft,      setAnnDraft]      = useState('')
  const [annPosting,    setAnnPosting]    = useState(false)
  const [annModal,      setAnnModal]      = useState(false)
  const [viewTrader,    setViewTrader]    = useState(null)   // user_id for profile modal
  const [editProfile,   setEditProfile]   = useState(false)
  const [myNetProfile,  setMyNetProfile]  = useMyNetworkProfile(session, profile)

  useEffect(() => { if (!allowed) setPage('dashboard') }, [allowed, setPage])

  useEffect(() => {
    if (!allowed) return
    ;(async () => {
      try {
        // Active members count
        const { count: mc } = await supabase.from('profiles').select('*', { count: 'exact', head: true }).eq('status', 'approved')
        setMemberCount(mc || 0)
      } catch { setMemberCount(0) }

      try {
        // Messages today
        const startOfDay = new Date(); startOfDay.setHours(0, 0, 0, 0)
        const { count: mt } = await supabase.from('network_messages').select('*', { count: 'exact', head: true }).gte('created_at', startOfDay.toISOString())
        setMsgsTodayCount(mt || 0)
      } catch { setMsgsTodayCount(0) }

      try {
        // Latest 3 announcements
        const { data } = await supabase.from('network_messages').select('*').eq('channel', 'announcements').order('created_at', { ascending: false }).limit(3)
        setAnnouncements(data || [])
      } catch { setAnnouncements([]) }
    })()
  }, [allowed])

  if (!allowed) return null

  const postAnnouncement = async () => {
    if (!annDraft.trim() || !session?.user?.id) return
    setAnnPosting(true)
    try {
      const { data, error } = await supabase.from('network_messages').insert({
        user_id: session.user.id,
        username: profile?.username || session.user.email.split('@')[0],
        channel: 'announcements',
        message: annDraft.trim(),
      }).select().single()
      if (error) throw error
      setAnnouncements(prev => [data, ...prev].slice(0, 3))
      setAnnDraft('')
      setAnnModal(false)
      toast.success('Announcement posted')
    } catch (e) { toast.error(`Failed — ${e.message}`) }
    finally { setAnnPosting(false) }
  }

  const accent = NETWORK_ACCENT
  const sectionTitle = (icon, title, action) => (
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px', flexWrap: 'wrap', gap: '10px' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
        <span style={{ width: '6px', height: '6px', borderRadius: '50%', background: accent, boxShadow: `0 0 8px ${accent}88`, display: 'inline-block' }} />
        <h2 style={{ fontSize: '18px', fontWeight: '800', color: 'var(--text-hi)', letterSpacing: '-0.3px' }}>{icon}{icon ? ' ' : ''}{title}</h2>
      </div>
      {action}
    </div>
  )

  const glassCard = { background: 'var(--card-bg)', border: '1px solid var(--card-border)', borderRadius: '14px', backdropFilter: 'var(--card-blur, none)', WebkitBackdropFilter: 'var(--card-blur, none)' }

  return (
    <div className="page-wrap" style={{ animation: 'networkEnter 220ms cubic-bezier(0.4, 0, 0.2, 1) both', paddingBottom: '60px' }}>
      <style>{`
        @keyframes networkEnter {
          from { opacity: 0; transform: scale(0.96) translateX(12px); }
          to   { opacity: 1; transform: scale(1) translateX(0); }
        }
        @keyframes networkPulse {
          0%, 100% { transform: scale(1);   opacity: 0.55; }
          50%      { transform: scale(1.15); opacity: 0.8;  }
        }
        .net-hscroll { overflow-x: auto; -webkit-overflow-scrolling: touch; scrollbar-width: thin; }
        .net-hscroll::-webkit-scrollbar { height: 6px; }
        .net-hscroll::-webkit-scrollbar-thumb { background: #2a2a2a; border-radius: 3px; }
        .net-glow:hover { border-color: ${accent}55 !important; box-shadow: 0 0 24px ${accent}22; }
        .net-section { margin-bottom: 36px; }
      `}</style>

      {/* ── HEADER BANNER ── */}
      <div style={{
        position: 'relative', overflow: 'hidden',
        background: `linear-gradient(135deg, rgba(255,255,255,0.10) 0%, rgba(13,13,13,0.92) 50%, rgba(8,8,8,0.95) 100%), #0d0d0d`,
        border: `1px solid ${accent}25`, borderRadius: '18px',
        padding: '32px 32px', marginBottom: '32px',
        boxShadow: `0 0 0 1px ${accent}11 inset, 0 12px 48px rgba(255,255,255,0.08)`,
      }}>
        {/* Pulsing purple aurora blob */}
        <div style={{ position: 'absolute', top: '-40%', right: '-10%', width: '320px', height: '320px', borderRadius: '50%', background: `radial-gradient(circle, ${accent}55 0%, transparent 65%)`, filter: 'blur(60px)', animation: 'networkPulse 6s ease-in-out infinite', pointerEvents: 'none' }} />
        <div style={{ position: 'absolute', bottom: '-50%', left: '20%', width: '260px', height: '260px', borderRadius: '50%', background: `radial-gradient(circle, ${accent}33 0%, transparent 65%)`, filter: 'blur(70px)', animation: 'networkPulse 8s ease-in-out infinite 1.5s', pointerEvents: 'none' }} />
        <div style={{ position: 'relative' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '8px' }}>
            <Globe size={20} color={accent} />
            <div style={{ fontSize: '11px', fontWeight: '700', letterSpacing: '0.2em', color: accent, textTransform: 'uppercase' }}>The Network</div>
          </div>
          <h1 style={{ fontSize: '44px', fontWeight: '900', letterSpacing: '-2px', color: '#fff', lineHeight: 1, marginBottom: '10px' }}>NETWORK</h1>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap' }}>
            <div style={{ fontSize: '14px', color: '#aaa', letterSpacing: '0.01em' }}>Your trading community — grow together</div>
            <button onClick={() => setEditProfile(true)} style={{ background: `${accent}15`, border: `1px solid ${accent}40`, color: '#f4f4f5', borderRadius: '99px', padding: '8px 16px', fontSize: '12px', fontWeight: '700', cursor: 'pointer', fontFamily: 'inherit', display: 'flex', alignItems: 'center', gap: '8px' }}>
              <SocialAvatar name={myNetProfile?.display_name || profile?.username || 'me'} url={myNetProfile?.avatar_url} size={20} />
              My Trader Profile
            </button>
          </div>
        </div>
      </div>

      {/* ── 1. QUICK STATS ── */}
      <div className="net-section">
        <div className="stat-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '12px' }}>
          {[
            { l: 'Active Members',    v: memberCount    ?? '—', Icon: Users,    color: accent     },
            { l: 'Messages Today',    v: msgsTodayCount ?? '—', Icon: MessageSquare, color: '#aaffa0' },
            { l: 'Active Challenges', v: 4,                     Icon: Target,   color: '#ffd966'  },
            { l: 'Resources',         v: 6,                     Icon: BookOpen, color: '#7cc9ff'  },
          ].map(s => (
            <div key={s.l} className="net-glow" style={{ ...glassCard, padding: '18px 20px', transition: 'all 0.2s', cursor: 'default' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '12px' }}>
                <div style={{ width: '34px', height: '34px', borderRadius: '10px', background: `${s.color}15`, border: `1px solid ${s.color}30`, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                  <s.Icon size={15} color={s.color} />
                </div>
              </div>
              <div style={{ fontSize: '24px', fontWeight: '800', letterSpacing: '-0.5px', color: 'var(--text-hi)', lineHeight: 1, marginBottom: '4px' }}>{s.v}</div>
              <div style={{ fontSize: '11px', color: '#666', letterSpacing: '0.08em', textTransform: 'uppercase', fontWeight: '600' }}>{s.l}</div>
            </div>
          ))}
        </div>
      </div>

      {/* ── 2. ANNOUNCEMENTS ── */}
      <div className="net-section">
        {sectionTitle('📢', 'Announcements', isAdmin && (
          <button onClick={() => setAnnModal(true)} style={{ background: `${accent}15`, border: `1px solid ${accent}40`, color: accent, borderRadius: '99px', padding: '7px 14px', fontSize: '12px', fontWeight: '700', cursor: 'pointer', fontFamily: 'inherit', display: 'flex', alignItems: 'center', gap: '6px' }}>
            <Plus size={13} /> Post
          </button>
        ))}
        {announcements.length === 0 ? (
          <div style={{ ...glassCard, padding: '32px', textAlign: 'center', fontSize: '13px', color: 'var(--text-lo)' }}>No announcements yet</div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
            {announcements.map(a => (
              <div key={a.id} style={{ ...glassCard, padding: '18px 22px', borderLeft: `3px solid ${accent}`, display: 'flex', gap: '14px', alignItems: 'flex-start' }}>
                <div style={{ width: '40px', height: '40px', borderRadius: '50%', background: `${accent}20`, border: `1px solid ${accent}40`, display: 'flex', alignItems: 'center', justifyContent: 'center', color: accent, fontSize: '14px', fontWeight: '700', flexShrink: 0 }}>L</div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '6px', flexWrap: 'wrap' }}>
                    <span style={{ fontSize: '13px', fontWeight: '800', color: 'var(--text-hi)' }}>LIMITLESS</span>
                    <span style={{ fontSize: '9px', fontWeight: '700', color: accent, background: `${accent}15`, border: `1px solid ${accent}30`, padding: '2px 7px', borderRadius: '4px', letterSpacing: '0.06em' }}>ADMIN</span>
                    <span style={{ fontSize: '11px', color: '#555' }}>{new Date(a.created_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}</span>
                  </div>
                  <div style={{ fontSize: '13px', color: 'var(--text-md)', lineHeight: 1.6, whiteSpace: 'pre-wrap' }}>{a.message}</div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* ── 2.5 TRADE FEED ── */}
      <div className="net-section">
        {sectionTitle('⚡', 'Trade Feed')}
        <NetworkFeed session={session} profile={profile} isAdmin={isAdmin} onOpenProfile={setViewTrader} />
      </div>

      {/* ── 2.6 LEADERBOARD 2.0 ── */}
      <div className="net-section">
        {sectionTitle('🏆', 'Leaderboard')}
        <Leaderboard2 session={session} onOpenProfile={setViewTrader} />
      </div>

      {/* ── 3. SESSIONS ── */}
      <div className="net-section">
        {sectionTitle('🎙️', 'Live & Upcoming Sessions')}
        <NetworkSessions isAdmin={isAdmin} creators={creators} session={session} />
      </div>

      {/* ── 4. GENERAL CHAT (contained, 400px) ── */}
      <div className="net-section">
        {sectionTitle('💬', 'General Chat')}
        <div style={{ ...glassCard, height: '420px', overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
          <NetworkChat session={session} profile={profile} channel="general-chat" isAdmin={isAdmin} />
        </div>
      </div>

      {/* ── 5. CHALLENGES 2.0 — auto-tracked from real trades ── */}
      <div className="net-section">
        {sectionTitle('🎯', 'Challenges')}
        <Challenges2 session={session} isAdmin={isAdmin} />
      </div>

      {/* ── 6. CREATORS ── */}
      <div className="net-section">
        {sectionTitle('🧠', 'Creators')}
        <NetworkCreators isAdmin={isAdmin} creators={creators} setCreators={() => {}} />
      </div>

      {/* ── 7. TRADE BREAKDOWNS ── */}
      <div className="net-section">
        {sectionTitle('📊', 'Trade Breakdowns')}
        <NetworkBreakdowns isAdmin={isAdmin} creators={creators} />
      </div>

      {/* ── 8. RESOURCES ── */}
      <div className="net-section">
        {sectionTitle('📚', 'Resources')}
        <NetworkResources isAdmin={isAdmin} />
      </div>

      {/* ── 9. HALL OF FAME ── */}
      <div className="net-section">
        {sectionTitle('🏆', 'Hall of Fame')}
        <NetworkHallOfFame isAdmin={isAdmin} session={session} />
      </div>

      {/* ── social modals ── */}
      {viewTrader && <TraderProfileModal userId={viewTrader} session={session} onClose={() => setViewTrader(null)} />}
      {editProfile && (
        <ProfileEditModal session={session} profile={profile} myNetProfile={myNetProfile}
          onSaved={(np) => setMyNetProfile(np)} onClose={() => setEditProfile(false)} />
      )}

      {/* ── 10. ACCOUNTABILITY ── */}
      <div className="net-section">
        {sectionTitle('🔥', 'Accountability & Streaks')}
        <div className="chart-grid" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '16px' }}>
          <NetworkStreaks session={session} />
          <NetworkPartners session={session} />
        </div>
      </div>

      {/* Announcement compose modal */}
      {annModal && createPortal(
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.75)', backdropFilter: 'blur(4px)', WebkitBackdropFilter: 'blur(4px)', zIndex: 1000, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '20px' }} onClick={() => !annPosting && setAnnModal(false)}>
          <div onClick={e => e.stopPropagation()} style={{ width: '100%', maxWidth: '520px', background: '#0d0d0d', border: `1px solid ${accent}40`, borderRadius: '16px', padding: '26px', boxShadow: `0 32px 100px rgba(0,0,0,0.9), 0 0 0 1px ${accent}22 inset`, animation: 'modalIn 0.2s ease both' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '18px' }}>
              <Megaphone size={18} color={accent} />
              <div style={{ fontSize: '17px', fontWeight: '800', color: '#fff' }}>New Announcement</div>
            </div>
            <textarea
              value={annDraft}
              onChange={e => setAnnDraft(e.target.value)}
              placeholder="What's important for the community to know?"
              autoFocus
              style={{ ...inp, minHeight: '120px', resize: 'vertical', marginBottom: '16px' }}
            />
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
              <button onClick={() => setAnnModal(false)} disabled={annPosting} style={{ background: 'transparent', border: '1px solid #2a2a2a', color: 'var(--text-md)', borderRadius: '99px', padding: '9px 18px', fontSize: '12px', cursor: 'pointer', fontFamily: 'inherit' }}>Cancel</button>
              <button onClick={postAnnouncement} disabled={annPosting || !annDraft.trim()} style={{ background: accent, color: '#000', border: 'none', borderRadius: '99px', padding: '9px 22px', fontSize: '12px', fontWeight: '700', cursor: annPosting ? 'wait' : 'pointer', fontFamily: 'inherit', opacity: (annPosting || !annDraft.trim()) ? 0.5 : 1 }}>
                {annPosting ? 'Posting…' : 'Post Announcement'}
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}
    </div>
  )
}

// ─── Admin access tiers ───────────────────────────────────────
// SUPER_ADMIN: full access (TOS, TradeSync, Network, Demo Mode, Hall of Fame…).
// CO_ADMINS: none. Since Nov 2026 the owner is the only admin (DB: public.is_admin()).
const SUPER_ADMIN = 'eug777fx@gmail.com'
const CO_ADMINS = []
const isSuperAdmin = (email) => email === SUPER_ADMIN
const isCoAdmin = (email) => CO_ADMINS.includes(email)
const isAnyAdmin = (email) => isSuperAdmin(email) || isCoAdmin(email)


const relativeTime = (date) => {
  if (!date) return ''
  const d = new Date(date)
  if (isNaN(d.getTime())) return ''
  const diff = Math.floor((Date.now() - d.getTime()) / 1000)
  if (diff < 30)        return 'just now'
  if (diff < 60)        return `${diff}s ago`
  if (diff < 3600)      return `${Math.floor(diff / 60)} min${Math.floor(diff / 60) !== 1 ? 's' : ''} ago`
  if (diff < 86400)     return `${Math.floor(diff / 3600)} hour${Math.floor(diff / 3600) !== 1 ? 's' : ''} ago`
  if (diff < 86400 * 7) return `${Math.floor(diff / 86400)} day${Math.floor(diff / 86400) !== 1 ? 's' : ''} ago`
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
}

const makeInviteCode = () => {
  const chars = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'
  let s = ''
  for (let i = 0; i < 8; i++) s += chars[Math.floor(Math.random() * chars.length)]
  return s
}

// Animated count-up number (eased), used by the email analytics stat cards.
function CountUp({ value, duration = 900, suffix = '' }) {
  const [n, setN] = useState(0)
  useEffect(() => {
    const to = Number(value) || 0
    let raf, start
    const step = (ts) => {
      if (!start) start = ts
      const p = Math.min(1, (ts - start) / duration)
      setN(Math.round(to * (1 - Math.pow(1 - p, 3))))
      if (p < 1) raf = requestAnimationFrame(step)
    }
    raf = requestAnimationFrame(step)
    return () => cancelAnimationFrame(raf)
  }, [value, duration])
  return <>{n.toLocaleString()}{suffix}</>
}

function AdminPanel({ session, setPage, onViewUser }) {
  const uiV2 = useUIV2()
  const [tab,          setTab]          = useState('overview') // 'overview' | 'waitlist' | 'tickets' | 'health'
  const [users,        setUsers]        = useState([])
  const [trades,       setTrades]       = useState([])
  const [invites,      setInvites]      = useState([])
  const [tickets,      setTickets]      = useState([])
  const [announcement, setAnnouncement] = useState({ text: '', active: false })
  const [annDraft,     setAnnDraft]     = useState('')
  const [annSaving,    setAnnSaving]    = useState(false)
  const [annSaved,     setAnnSaved]     = useState(false)
  const [flags,        setFlags]        = useState({ monthlyGoalTracker: true, aiChecklist: true, newsCalendar: true, feedSection: true, paywall: false })
  const [flagsSaving,  setFlagsSaving]  = useState(false)
  const [flagsSaved,   setFlagsSaved]   = useState(false)
  const [loading,      setLoading]      = useState(true)
  const [filter,       setFilter]       = useState('all')
  const [search,       setSearch]       = useState('')
  const [actioning,    setActioning]    = useState(null)
  const [expandedId,   setExpandedId]   = useState(null)
  const [pendingOpen,  setPendingOpen]  = useState(false)
  const [resetMsg,     setResetMsg]     = useState(null) // { id, text }
  const [error,        setError]        = useState('')

  // Multi-select & email modal
  const [selected,    setSelected]    = useState(new Set())
  const [emailOpen,   setEmailOpen]   = useState(false)
  const [emailSubj,   setEmailSubj]   = useState('')
  const [emailBody,   setEmailBody]   = useState('')
  const [emailSending, setEmailSending] = useState(false)
  const [emailResult, setEmailResult] = useState(null)

  // Note editing
  const [noteEditId,    setNoteEditId]    = useState(null)
  const [noteDraft,     setNoteDraft]     = useState('')

  // Waitlist sort
  const [waitSort, setWaitSort] = useState('date') // 'date' | 'name'

  // App health
  const [healthCheckedAt, setHealthCheckedAt] = useState(null)
  const [healthOk,        setHealthOk]        = useState(null)

  // Email analytics command center (super-admin only)
  const [emTab,        setEmTab]        = useState('overview') // 'overview'|'broadcast'|'peruser'|'log'
  const [emType,       setEmType]       = useState('approved') // 'approved' | 'weekly'
  const [emSelected,   setEmSelected]   = useState(new Set())
  const [emSending,    setEmSending]    = useState(false)
  const [emUserSel,    setEmUserSel]    = useState(null)       // user selected in Per-User panel
  const [emUserSearch, setEmUserSearch] = useState('')
  const [emBcastSearch, setEmBcastSearch] = useState('')
  const [emOverType,   setEmOverType]   = useState('all')      // overview chart type filter
  const [emLog,        setEmLog]        = useState([])
  const [emLogLoading, setEmLogLoading] = useState(false)
  const [emLogType,    setEmLogType]    = useState('all')
  const [emLogStatus,  setEmLogStatus]  = useState('all')
  const [emLogSearch,  setEmLogSearch]  = useState('')

  // Both super and co-admins may use the panel (user management + tickets).
  const isAdmin = isAnyAdmin(session?.user?.email)
  const isSuper = isSuperAdmin(session?.user?.email)

  useEffect(() => {
    if (!isAdmin) { setPage('dashboard'); return }
    loadData()
    const t = setInterval(loadData, 30_000) // auto-refresh every 30s
    return () => clearInterval(t)
  }, [])

  // Load the email delivery log when the super-admin opens the Emails tab.
  useEffect(() => { if (tab === 'emails' && isSuper) loadEmailLog() }, [tab]) // eslint-disable-line react-hooks/exhaustive-deps

  const loadEmailLog = async () => {
    setEmLogLoading(true)
    try {
      const { data, error } = await supabase.from('email_log').select('*').order('created_at', { ascending: false }).limit(500)
      if (error) throw error
      setEmLog(data || [])
    } catch (e) { setError(e.message) }
    finally { setEmLogLoading(false) }
  }

  // Single path for ALL manual sends (bulk + per-user). userIds.length === 1 is per-user.
  const runBroadcast = async (type, userIds) => {
    if (!userIds || userIds.length === 0) { toast.error('No users selected'); return }
    setEmSending(true)
    try {
      const { data: sess } = await supabase.auth.getSession()
      const token = sess?.session?.access_token || session?.access_token
      const res = await fetch('/api/admin-broadcast', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ type, userIds }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`)
      toast.success(`Sent ${data.sent} · Skipped ${data.skipped} · Failed ${data.failed}`)
      if (data.failures?.length) toast.error(`Failed: ${data.failures.slice(0, 4).map(f => f.email).join(', ')}${data.failures.length > 4 ? '…' : ''}`)
      setEmSelected(new Set())
      loadEmailLog()
    } catch (e) { toast.error(`Broadcast failed: ${e.message}`) }
    finally { setEmSending(false) }
  }

  // Open a user's Per-User panel (from the Users table name click); ensure log is loaded.
  const openUserEmail = (u) => { setTab('emails'); setEmTab('peruser'); setEmUserSel(u); if (emLog.length === 0) loadEmailLog() }

  const loadData = async () => {
    setError('')
    const startedAt = Date.now()
    try {
      const [usersRes, tradesRes, invitesRes, settingsRes, ticketsRes] = await Promise.all([
        supabase.from('admin_users_view').select('*').order('created_at', { ascending: false }),
        supabase.from('trades').select('id, user_id, pnl, symbol, trade_date, created_at'),
        supabase.from('invites').select('*').order('created_at', { ascending: false }),
        supabase.from('app_settings').select('*').eq('id', 1).maybeSingle(),
        supabase.from('support_tickets').select('*').order('created_at', { ascending: false }),
      ])
      if (usersRes.error)  throw usersRes.error
      if (tradesRes.error) throw tradesRes.error
      setUsers(usersRes.data || [])
      setTrades(tradesRes.data || [])
      if (!invitesRes.error) setInvites(invitesRes.data || [])
      if (!ticketsRes.error) setTickets(ticketsRes.data || [])
      if (!settingsRes.error && settingsRes.data) {
        const ann = { text: settingsRes.data.announcement_text || '', active: !!settingsRes.data.announcement_active }
        setAnnouncement(ann)
        setAnnDraft(prev => prev || ann.text)
        if (settingsRes.data.feature_flags && typeof settingsRes.data.feature_flags === 'object') {
          setFlags(prev => ({ ...prev, ...settingsRes.data.feature_flags }))
        }
      }
      setHealthOk(true)
      setHealthCheckedAt(new Date())
    } catch (e) {
      setHealthOk(false)
      setHealthCheckedAt(new Date())
      setError(e.message || 'Failed to load')
    } finally {
      setLoading(false)
    }
    void startedAt
  }

  // Fire-and-forget welcome email on approval — never blocks or fails the action.
  const sendApprovalEmail = (id) => {
    fetch('/api/send-approval', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: id }),
    }).catch(() => {})
  }

  const updateStatus = async (id, status) => {
    setActioning(id)
    const verb = status === 'approved' ? 'approve' : status === 'rejected' ? 'reject' : status === 'banned' ? 'ban' : 'update'
    const past = status === 'approved' ? 'approved' : status === 'rejected' ? 'rejected' : status === 'banned' ? 'banned' : 'updated'
    try {
      const { data, error } = await supabase
        .from('profiles')
        .update({ status })
        .eq('id', id)
        .select()
      if (error) throw error
      if (!data || data.length === 0) {
        throw new Error('No rows updated — likely an RLS policy is blocking the write. Check Supabase → Authentication → Policies on the profiles table.')
      }
      setUsers(prev => prev.map(u => u.id === id ? { ...u, status } : u))
      if (status === 'approved') sendApprovalEmail(id)
      toast.success(`User ${past}!`)
    } catch (e) {
      console.error('[admin] updateStatus failed:', e)
      toast.error(`Failed to ${verb} — ${e.message}`)
      setError(e.message)
    } finally {
      setActioning(null)
    }
  }

  const deleteUser = async (id) => {
    if (!confirm('Delete this user from profiles? (auth.users entry remains.)')) return
    setActioning(id)
    try {
      const { data, error } = await supabase.from('profiles').delete().eq('id', id).select()
      if (error) throw error
      if (!data || data.length === 0) {
        throw new Error('No rows deleted — likely an RLS policy is blocking the delete.')
      }
      setUsers(prev => prev.filter(u => u.id !== id))
      toast.success('User deleted')
    } catch (e) {
      console.error('[admin] deleteUser failed:', e)
      toast.error(`Failed to delete — ${e.message}`)
      setError(e.message)
    } finally {
      setActioning(null)
    }
  }

  const sendPasswordReset = async (email, id) => {
    if (!email) return
    setActioning(id)
    setResetMsg(null)
    try {
      const { error } = await supabase.auth.resetPasswordForEmail(email, {
        redirectTo: 'https://app.limitless-journal.com',
      })
      if (error) throw error
      setResetMsg({ id, text: `Reset email sent to ${email}` })
      setTimeout(() => setResetMsg(null), 4000)
    } catch (e) {
      setError(e.message)
    } finally {
      setActioning(null)
    }
  }

  // ── Invites ──
  const generateInvite = async () => {
    const code = makeInviteCode()
    try {
      const { data, error } = await supabase.from('invites').insert({ code, created_by: session.user.id }).select().single()
      if (error) throw error
      setInvites(prev => [data, ...prev])
    } catch (e) { setError(e.message) }
  }
  const deleteInvite = async (code) => {
    try {
      const { error } = await supabase.from('invites').delete().eq('code', code)
      if (error) throw error
      setInvites(prev => prev.filter(i => i.code !== code))
    } catch (e) { setError(e.message) }
  }
  const copyInvite = async (code) => {
    const url = `${window.location.origin}/?invite=${code}`
    try { await navigator.clipboard.writeText(url) } catch {}
  }

  // ── Announcement ──
  const saveAnnouncement = async (active) => {
    setAnnSaving(true)
    try {
      const next = { announcement_text: annDraft.trim(), announcement_active: active }
      const { error } = await supabase.from('app_settings').upsert({ id: 1, ...next }, { onConflict: 'id' })
      if (error) throw error
      setAnnouncement({ text: next.announcement_text, active })
      setAnnSaved(true)
      setTimeout(() => setAnnSaved(false), 2000)
    } catch (e) { setError(e.message) }
    finally { setAnnSaving(false) }
  }

  // ── Feature flags ──
  const saveFlags = async (next) => {
    setFlagsSaving(true)
    try {
      const { error } = await supabase.from('app_settings').upsert({ id: 1, feature_flags: next }, { onConflict: 'id' })
      if (error) throw error
      setFlags(next)
      setFlagsSaved(true)
      setTimeout(() => setFlagsSaved(false), 2000)
    } catch (e) { setError(e.message) }
    finally { setFlagsSaving(false) }
  }
  const toggleFlag = (key) => {
    // The paywall locks every non-admin out until they pay, so make it deliberate.
    if (key === 'paywall' && !flags.paywall && !window.confirm('Turn the paywall on? Every non-admin user will need an active $15/month subscription to get into LIMITLESS.')) return
    saveFlags({ ...flags, [key]: !flags[key] })
  }

  // ── User notes ──
  const startEditNote = (u) => { setNoteEditId(u.id); setNoteDraft(u.notes || '') }
  const cancelEditNote = () => { setNoteEditId(null); setNoteDraft('') }
  const saveNote = async (id) => {
    try {
      const { error } = await supabase.from('profiles').update({ notes: noteDraft || null }).eq('id', id)
      if (error) throw error
      setUsers(prev => prev.map(u => u.id === id ? { ...u, notes: noteDraft || null } : u))
      setNoteEditId(null)
      setNoteDraft('')
    } catch (e) { setError(e.message) }
  }

  // ── Multi-select + email ──
  const toggleSelect = (id) => {
    setSelected(prev => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id); else next.add(id)
      return next
    })
  }
  const selectAll = (ids) => setSelected(new Set(ids))
  const clearSelected = () => setSelected(new Set())

  const sendEmail = async () => {
    if (selected.size === 0 || !emailSubj.trim() || !emailBody.trim()) return
    const recipients = users.filter(u => selected.has(u.id) && u.email).map(u => u.email)
    if (recipients.length === 0) { setError('No selected users have email addresses'); return }
    setEmailSending(true)
    setEmailResult(null)
    try {
      const res = await fetch('/api/send-email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ to: recipients, subject: emailSubj.trim(), message: emailBody.trim() }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`)
      setEmailResult({ ok: true, text: `Sent ${data.sent}/${data.total}${data.failed?.length ? ` · ${data.failed.length} failed` : ''}` })
      if (data.sent > 0 && (!data.failed || data.failed.length === 0)) {
        setTimeout(() => { setEmailOpen(false); setEmailSubj(''); setEmailBody(''); setEmailResult(null); clearSelected() }, 1500)
      }
    } catch (e) {
      setEmailResult({ ok: false, text: e.message })
    } finally {
      setEmailSending(false)
    }
  }

  // ── Bulk actions ──
  // Approves everyone currently "waiting" — both legacy pending users and the
  // beta-closed waitlist. Grants them full access (status → approved).
  const bulkApprove = async () => {
    const ids = users.filter(u => { const s = u.status || 'pending'; return s === 'pending' || s === 'waitlist' }).map(u => u.id)
    if (ids.length === 0) return
    if (!confirm(`Approve all ${ids.length} waiting ${ids.length === 1 ? 'user' : 'users'}? They'll get full access.`)) return
    try {
      const { error } = await supabase.from('profiles').update({ status: 'approved' }).in('id', ids)
      if (error) throw error
      setUsers(prev => prev.map(u => ids.includes(u.id) ? { ...u, status: 'approved' } : u))
      ids.forEach(sendApprovalEmail)
    } catch (e) { setError(e.message) }
  }

  // ── Tickets ──
  const updateTicketStatus = async (id, status) => {
    try {
      const { error } = await supabase.from('support_tickets').update({ status, updated_at: new Date().toISOString() }).eq('id', id)
      if (error) throw error
      setTickets(prev => prev.map(t => t.id === id ? { ...t, status } : t))
    } catch (e) { setError(e.message) }
  }
  const replyTicket = async (ticket) => {
    const reply = prompt(`Reply to ${ticket.email}:`)
    if (!reply || !reply.trim()) return
    try {
      const res = await fetch('/api/send-email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ to: ticket.email, subject: `Re: ${ticket.subject}`, message: reply.trim() }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`)
      await supabase.from('support_tickets').update({ admin_reply: reply.trim(), status: 'in_progress', updated_at: new Date().toISOString() }).eq('id', ticket.id)
      setTickets(prev => prev.map(t => t.id === ticket.id ? { ...t, admin_reply: reply.trim(), status: 'in_progress' } : t))
    } catch (e) { setError(e.message) }
  }

  // ── CSV export ──
  const exportCSV = () => {
    const tradesByUser = new Map()
    trades.forEach(t => { tradesByUser.set(t.user_id, (tradesByUser.get(t.user_id) || 0) + 1) })
    const csvEsc = (v) => {
      const s = v == null ? '' : String(v)
      return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
    }
    const headers = ['name', 'email', 'status', 'signup_date', 'trade_count']
    const rows = users.map(u => {
      const name = [u.first_name, u.last_name].filter(Boolean).join(' ') || u.username || ''
      return [name, u.email || '', u.status || 'pending', u.created_at || '', tradesByUser.get(u.id) || 0]
    })
    const csv = [headers, ...rows].map(r => r.map(csvEsc).join(',')).join('\n')
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `limitless-users-${new Date().toISOString().slice(0, 10)}.csv`
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
    URL.revokeObjectURL(url)
  }

  // ── Stats ──
  const totalUsers    = users.length
  const pendingUsers  = users.filter(u => u.status === 'pending').length
  const approvedUsers = users.filter(u => u.status === 'approved').length
  const waitlistUsers = users.filter(u => u.status === 'waitlist').length
  const totalTrades   = trades.length
  const totalPnlAll   = trades.reduce((s, t) => s + (Number(t.pnl) || 0), 0)
  const todayKey      = new Date().toISOString().slice(0, 10)
  const tradesToday   = trades.filter(t => (t.trade_date || '').slice(0, 10) === todayKey).length

  // 7-day signup chart
  const signupChart = (() => {
    const days = []
    for (let i = 6; i >= 0; i--) {
      const d = new Date(); d.setDate(d.getDate() - i); d.setHours(0, 0, 0, 0)
      const key = d.toISOString().slice(0, 10)
      const count = users.filter(u => (u.created_at || '').slice(0, 10) === key).length
      days.push({ day: d.toLocaleDateString('en-US', { weekday: 'short' }), count })
    }
    return days
  })()

  // Activity feed (signups + trades)
  const userById = new Map(users.map(u => [u.id, u]))
  const activity = [
    ...users.map(u => ({
      type: 'signup',
      ts: u.created_at,
      text: `New signup: ${[u.first_name, u.last_name].filter(Boolean).join(' ') || u.username || u.email || 'User'}`,
    })),
    ...trades.map(t => {
      const u = userById.get(t.user_id)
      const name = u ? ([u.first_name, u.last_name].filter(Boolean).join(' ') || u.username || u.email || 'User') : 'Unknown'
      return { type: 'trade', ts: t.created_at || t.trade_date, text: `Trade logged by ${name}` }
    }),
  ]
    .filter(a => a.ts)
    .sort((a, b) => new Date(b.ts) - new Date(a.ts))
    .slice(0, 15)

  // Platform analytics + 30-day growth (admin backend)
  const tradeCountByUserAll = new Map()
  trades.forEach(t => tradeCountByUserAll.set(t.user_id, (tradeCountByUserAll.get(t.user_id) || 0) + 1))
  const avgTradesPerUser = totalUsers ? totalTrades / totalUsers : 0
  const mostActive = (() => {
    let best = null
    for (const [uid, c] of tradeCountByUserAll) { if (!best || c > best.count) best = { uid, count: c } }
    if (!best) return null
    const mu = userById.get(best.uid)
    return { name: mu ? ([mu.first_name, mu.last_name].filter(Boolean).join(' ') || mu.username || mu.email || 'User') : 'Unknown', count: best.count }
  })()
  const growth30 = (() => {
    const days = []
    for (let i = 29; i >= 0; i--) {
      const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - i)
      const key = d.toISOString().slice(0, 10)
      days.push({ label: d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }), count: users.filter(u => (u.created_at || '').slice(0, 10) === key).length })
    }
    return days
  })()

  // Filtering
  const term = search.trim().toLowerCase()
  const filtered = users.filter(u => {
    if (filter !== 'all' && (u.status || 'pending') !== filter) return false
    if (term) {
      const hay = `${u.first_name || ''} ${u.last_name || ''} ${u.username || ''} ${u.email || ''}`.toLowerCase()
      if (!hay.includes(term)) return false
    }
    return true
  })

  const formatDate = (d) => {
    if (!d) return '—'
    try { return new Date(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) } catch { return '—' }
  }

  const initialsOf = (u) => {
    const name = u.first_name || u.username || u.email || 'U'
    return String(name).slice(0, 2).toUpperCase()
  }

  const statusBadge = (status) => {
    const s = status || 'pending'
    const cfg = s === 'approved'
      ? { bg: 'rgba(170,255,160,0.08)', border: 'rgba(170,255,160,0.25)', color: '#aaffa0', label: 'Approved' }
      : s === 'rejected'
        ? { bg: 'rgba(255,128,128,0.08)', border: 'rgba(255,128,128,0.25)', color: '#ff8080', label: 'Rejected' }
        : s === 'banned'
          ? { bg: 'rgba(80,80,80,0.15)', border: 'rgba(180,180,180,0.25)', color: '#bbb', label: 'Banned' }
          : s === 'waitlist'
            ? { bg: 'rgba(124,201,255,0.08)', border: 'rgba(124,201,255,0.25)', color: '#7cc9ff', label: flags.paywall ? 'Not paid yet' : 'Waitlist' }
            : { bg: 'rgba(255,217,102,0.08)', border: 'rgba(255,217,102,0.25)', color: '#ffd966', label: flags.paywall ? 'Not paid yet' : 'Pending' }
    return (
      <span style={{
        background: cfg.bg, border: `1px solid ${cfg.border}`,
        color: cfg.color, fontSize: '11px', fontWeight: '600',
        padding: '3px 10px', borderRadius: '99px', letterSpacing: '0.02em',
        whiteSpace: 'nowrap',
      }}>{cfg.label}</span>
    )
  }

  const statCard = { background: 'var(--card-bg)', border: '1px solid var(--card-border)', borderRadius: '14px', padding: '18px 20px', backdropFilter: 'var(--card-blur, none)', WebkitBackdropFilter: 'var(--card-blur, none)' }

  if (!isAdmin) return null

  const pendingList = users.filter(u => u.status === 'pending')
  const maxSignupCount = Math.max(1, ...signupChart.map(d => d.count))

  return (
    <div className="page-wrap" style={{ animation: 'pageEnter 0.2s ease-out both' }}>
      {/* Header */}
      <div style={{ marginBottom: '24px', display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', flexWrap: 'wrap', gap: '12px' }}>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '4px' }}>
            <Shield size={20} color="#aaffa0" />
            <h1 style={{ fontSize: '28px', fontWeight: uiV2 ? '700' : '800', letterSpacing: uiV2 ? '-0.02em' : '-1px', color: 'var(--text-hi)' }}>Admin Panel</h1>
            {isSuper ? (
              <span style={{ fontSize: '9.5px', fontWeight: '800', letterSpacing: '0.16em', textTransform: 'uppercase', color: '#0a0a0b', background: '#fff', padding: '4px 9px', borderRadius: '6px' }}>Super Admin</span>
            ) : (
              <span style={{ fontSize: '9.5px', fontWeight: '700', letterSpacing: '0.16em', textTransform: 'uppercase', color: '#9a9aa2', background: 'rgba(255,255,255,0.06)', border: '1px solid rgba(255,255,255,0.10)', padding: '3px 8px', borderRadius: '6px' }}>Co-Admin</span>
            )}
          </div>
          <div style={{ fontSize: '12px', color: 'var(--text-lo)', letterSpacing: '0.02em' }}>Signed in as {session?.user?.email}</div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', position: 'relative' }}>
          {/* Pending notification badge */}
          <button
            onClick={() => setPendingOpen(o => !o)}
            style={{
              background: 'transparent', border: '1px solid var(--card-border)',
              borderRadius: '8px', color: 'var(--text-md)', fontSize: '12px',
              padding: '7px 12px', cursor: 'pointer', fontFamily: 'inherit',
              display: 'flex', alignItems: 'center', gap: '6px', position: 'relative',
            }}
          >
            <Bell size={14} />
            {pendingUsers > 0 && (
              <span style={{
                position: 'absolute', top: '-4px', right: '-4px',
                background: '#ffd966', color: '#000',
                fontSize: '10px', fontWeight: '700',
                minWidth: '18px', height: '18px', padding: '0 5px',
                borderRadius: '99px', display: 'flex', alignItems: 'center', justifyContent: 'center',
              }}>{pendingUsers}</span>
            )}
          </button>
          {/* Quick approve dropdown */}
          {pendingOpen && (
            <div style={{
              position: 'absolute', top: 'calc(100% + 6px)', right: 0,
              width: '280px', maxHeight: '340px', overflowY: 'auto',
              background: '#0d0d0d', border: '1px solid #1f1f1f',
              borderRadius: '12px', padding: '8px', zIndex: 50,
              boxShadow: '0 12px 36px rgba(0,0,0,0.6)',
            }}>
              <div style={{ fontSize: '10px', fontWeight: '600', letterSpacing: '0.1em', textTransform: 'uppercase', color: '#666', padding: '8px 10px 6px' }}>
                {flags.paywall ? 'Signed up, not paid yet' : 'Pending Approvals'}
              </div>
              {pendingList.length === 0 ? (
                <div style={{ padding: '14px 10px', fontSize: '12px', color: '#666' }}>{flags.paywall ? 'Everyone who signed up has paid' : 'No pending users'}</div>
              ) : pendingList.map(u => {
                const name = [u.first_name, u.last_name].filter(Boolean).join(' ') || u.username || u.email
                const busy = actioning === u.id
                return (
                  <div key={u.id} style={{ padding: '8px 10px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', borderRadius: '6px' }}>
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ fontSize: '12px', fontWeight: '600', color: '#ddd', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{name}</div>
                      <div style={{ fontSize: '10px', color: '#666', marginTop: '1px' }}>{relativeTime(u.created_at)}</div>
                    </div>
                    {flags.paywall ? <span style={{ fontSize: '10px', color: '#888', whiteSpace: 'nowrap' }}>Gets in after paying</span> : (
                    <button
                      onClick={() => updateStatus(u.id, 'approved')}
                      disabled={busy}
                      style={{ background: 'rgba(170,255,160,0.08)', border: '1px solid rgba(170,255,160,0.25)', color: '#aaffa0', borderRadius: '6px', padding: '4px 10px', fontSize: '10px', fontWeight: '700', cursor: busy ? 'wait' : 'pointer', fontFamily: 'inherit', minHeight: 'auto', opacity: busy ? 0.6 : 1 }}
                    >Approve</button>
                    )}
                  </div>
                )
              })}
            </div>
          )}
          <button
            onClick={loadData}
            style={{ background: 'transparent', border: '1px solid var(--card-border)', borderRadius: '8px', color: 'var(--text-md)', fontSize: '12px', padding: '7px 12px', cursor: 'pointer', fontFamily: 'inherit', display: 'flex', alignItems: 'center', gap: '6px' }}
          >
            <RefreshCw size={13} /> Refresh
          </button>
        </div>
      </div>

      {error && (
        <div style={{ background: 'rgba(255,128,128,0.05)', border: '1px solid rgba(255,128,128,0.15)', borderRadius: '8px', padding: '10px 14px', fontSize: '12px', color: '#ff8080', marginBottom: '16px' }}>
          {error}
        </div>
      )}

      {/* Tab strip */}
      <div style={{ display: 'flex', gap: '4px', marginBottom: '20px', borderBottom: '1px solid var(--divider)', overflowX: 'auto' }}>
        {[
          { id: 'overview', label: 'Overview',  icon: BarChart2 },
          { id: 'users',    label: 'Users',     icon: Users },
          { id: 'waitlist', label: 'Waitlist',  icon: Crown, badge: waitlistUsers || 0 },
          { id: 'tickets',  label: 'Tickets',   icon: MessageSquare, badge: tickets.filter(t => t.status === 'open').length },
          ...(isSuper ? [{ id: 'emails', label: 'Emails', icon: Mail }] : []),
          { id: 'health',   label: 'Health',    icon: Activity },
        ].map(t => {
          const active = tab === t.id
          const Icon = t.icon
          return (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              style={{
                background: 'transparent', border: 'none', borderBottom: active ? '2px solid #aaffa0' : '2px solid transparent',
                color: active ? 'var(--text-hi)' : 'var(--text-md)',
                fontSize: '13px', fontWeight: active ? '700' : '500',
                padding: '10px 14px', cursor: 'pointer', fontFamily: 'inherit',
                display: 'flex', alignItems: 'center', gap: '8px',
                transition: 'all 0.15s', whiteSpace: 'nowrap',
                marginBottom: '-1px',
              }}
            >
              <Icon size={14} />
              {t.label}
              {t.badge > 0 && (
                <span style={{ background: '#ffd966', color: '#000', fontSize: '10px', fontWeight: '700', minWidth: '18px', height: '16px', padding: '0 5px', borderRadius: '99px', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>{t.badge}</span>
              )}
            </button>
          )
        })}
      </div>

      {tab === 'overview' && <>

      {/* === Top row: 4 stat cards === */}
      <div className="stat-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '12px', marginBottom: '20px' }}>
        {[
          { label: 'Total Users',      val: totalUsers,    Icon: Users,         color: '#fff',    iconColor: '#aaa',    accent: 'rgba(255,255,255,0.06)' },
          BETA_CLOSED
            ? { label: 'On Waitlist',     val: waitlistUsers, Icon: Crown,         color: '#7cc9ff', iconColor: '#7cc9ff', accent: 'rgba(124,201,255,0.10)', highlight: waitlistUsers > 0 }
            : { label: flags.paywall ? 'Not Paid Yet' : 'Pending Approval', val: pendingUsers,  Icon: Bell,          color: '#ffd966', iconColor: '#ffd966', accent: 'rgba(255,217,102,0.10)', highlight: pendingUsers > 0 },
          { label: 'Approved Users',   val: approvedUsers, Icon: Check,         color: '#aaffa0', iconColor: '#aaffa0', accent: 'rgba(170,255,160,0.08)' },
          { label: 'Total Trades',     val: totalTrades,   Icon: BarChart2,     color: '#fff',    iconColor: '#aaa',    accent: 'rgba(255,255,255,0.06)' },
        ].map(s => {
          const Icon = s.Icon
          return (
            <div key={s.label} style={{ ...statCard, padding: '20px', position: 'relative', borderColor: s.highlight ? 'rgba(255,217,102,0.30)' : 'var(--card-border)', boxShadow: s.highlight ? '0 0 0 1px rgba(255,217,102,0.15) inset' : 'none' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '14px' }}>
                <div style={{ width: '34px', height: '34px', borderRadius: '10px', background: s.accent, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                  <Icon size={16} color={s.iconColor} />
                </div>
              </div>
              <div style={{ fontSize: '26px', fontWeight: '800', letterSpacing: '-1px', color: s.color, lineHeight: 1, marginBottom: '6px' }}>
                {loading ? '—' : s.val.toLocaleString()}
              </div>
              <div style={{ ...lbl, color: '#777' }}>{s.label}</div>
            </div>
          )
        })}
      </div>

      {/* === Platform analytics === */}
      <div className="stat-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '12px', marginBottom: '12px' }}>
        {[
          { label: 'Total P&L Logged', val: (totalPnlAll >= 0 ? '+' : '−') + '$' + Math.abs(Math.round(totalPnlAll)).toLocaleString(), color: totalPnlAll >= 0 ? '#aaffa0' : '#ff8080' },
          { label: 'Avg Trades / User', val: avgTradesPerUser.toFixed(1), color: '#fff' },
          { label: mostActive ? 'Most Active · ' + mostActive.count + ' trades' : 'Most Active User', val: mostActive ? mostActive.name : '—', color: '#fff', small: true },
        ].map(s => (
          <div key={s.label} style={{ ...statCard, padding: '20px' }}>
            <div style={{ fontSize: s.small ? '18px' : '26px', fontWeight: '800', letterSpacing: '-0.5px', color: s.color, lineHeight: 1.15, marginBottom: '6px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{loading ? '—' : s.val}</div>
            <div style={{ ...lbl, color: '#777' }}>{s.label}</div>
          </div>
        ))}
      </div>

      {/* === User growth (30 days) === */}
      <div style={{ ...statCard, marginBottom: '20px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '14px' }}>
          <Users size={14} color="#aaffa0" />
          <div style={{ ...lbl, color: '#888' }}>User Growth — last 30 days</div>
        </div>
        <ResponsiveContainer width="100%" height={220}>
          <LineChart data={growth30} margin={{ top: 6, right: 12, bottom: 0, left: -18 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="#1a1a1a" vertical={false} />
            <XAxis dataKey="label" tick={{ fill: '#666', fontSize: 10 }} interval={4} axisLine={{ stroke: '#1f1f1f' }} tickLine={false} />
            <YAxis allowDecimals={false} tick={{ fill: '#666', fontSize: 10 }} axisLine={false} tickLine={false} width={30} />
            <Tooltip contentStyle={{ background: '#0d0d0d', border: '1px solid #1f1f1f', borderRadius: '8px', fontSize: '12px' }} labelStyle={{ color: '#aaa' }} />
            <Line type="monotone" dataKey="count" stroke="#aaffa0" strokeWidth={2} dot={false} activeDot={{ r: 4, fill: '#aaffa0' }} />
          </LineChart>
        </ResponsiveContainer>
      </div>

      {/* === Activity feed === */}
      <div style={{ ...statCard, marginBottom: '20px' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '14px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}><Activity size={14} color="#aaffa0" /><div style={{ ...lbl, color: '#888' }}>Activity Feed</div></div>
          <div style={{ fontSize: '11px', color: '#555' }}>Recent signups & trades</div>
        </div>
        {activity.length === 0 ? <div style={{ padding: '16px 0', textAlign: 'center', fontSize: '12px', color: 'var(--text-lo)' }}>No activity yet</div> : (
          <div style={{ display: 'flex', flexDirection: 'column' }}>
            {activity.map((a, i) => (
              <div key={i} style={{ display: 'flex', alignItems: 'center', gap: '10px', padding: '9px 0', borderTop: i === 0 ? 'none' : '1px solid #141414' }}>
                <div style={{ width: '7px', height: '7px', borderRadius: '50%', background: a.type === 'signup' ? '#7cc9ff' : '#aaffa0', flexShrink: 0 }} />
                <div style={{ flex: 1, minWidth: 0, fontSize: '12px', color: 'var(--text-md)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{a.text}</div>
                <div style={{ fontSize: '11px', color: '#555', flexShrink: 0, whiteSpace: 'nowrap' }}>{relativeTime(a.ts)}</div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* === Second row: Recent Signups + Quick Stats === */}
      <div style={{ display: 'grid', gridTemplateColumns: '3fr 2fr', gap: '12px', marginBottom: '20px' }} className="chart-grid">
        {/* Recent Signups */}
        <div style={statCard}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
            <div style={{ ...lbl, color: '#888' }}>Recent Signups</div>
            <div style={{ fontSize: '11px', color: '#555' }}>Last 5</div>
          </div>
          {users.length === 0 ? (
            <div style={{ padding: '24px 0', textAlign: 'center', fontSize: '12px', color: 'var(--text-lo)' }}>No users yet</div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
              {users.slice(0, 5).map(u => {
                const fullName = [u.first_name, u.last_name].filter(Boolean).join(' ') || u.username || u.email || '—'
                const busy = actioning === u.id
                const isPending = ['pending', 'waitlist'].includes(u.status || 'pending')
                return (
                  <div key={u.id} style={{ display: 'flex', alignItems: 'center', gap: '12px', padding: '10px 0', borderBottom: '1px solid #141414' }}>
                    <div style={{ width: '34px', height: '34px', borderRadius: '50%', background: '#141414', border: '1px solid #222', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '11px', fontWeight: '700', color: '#aaa', flexShrink: 0 }}>{initialsOf(u)}</div>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: '13px', fontWeight: '600', color: 'var(--text-hi)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{fullName}</div>
                      <div style={{ fontSize: '11px', color: '#666', marginTop: '1px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{u.email || '—'}</div>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexShrink: 0 }}>
                      {statusBadge(u.status)}
                      <div style={{ fontSize: '10px', color: '#555', minWidth: '60px', textAlign: 'right' }}>{relativeTime(u.created_at)}</div>
                      {isPending && !flags.paywall && (
                        <button
                          onClick={() => updateStatus(u.id, 'approved')}
                          disabled={busy}
                          style={{ background: 'rgba(170,255,160,0.08)', border: '1px solid rgba(170,255,160,0.25)', color: '#aaffa0', borderRadius: '6px', padding: '5px 11px', fontSize: '11px', fontWeight: '700', cursor: busy ? 'wait' : 'pointer', fontFamily: 'inherit', minHeight: 'auto', opacity: busy ? 0.6 : 1 }}
                        >Approve</button>
                      )}
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </div>

        {/* Quick Stats */}
        <div style={statCard}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '16px' }}>
            <Activity size={14} color="#aaffa0" />
            <div style={{ ...lbl, color: '#888' }}>Quick Stats</div>
          </div>
          {(() => {
            const weekAgo = new Date(); weekAgo.setDate(weekAgo.getDate() - 7)
            const newSignupsWeek = users.filter(u => u.created_at && new Date(u.created_at) >= weekAgo).length
            const openTickets = tickets.filter(t => t.status === 'open').length
            const lastSignup = users[0]?.created_at
            const rows = [
              { label: 'Trades logged today',  val: tradesToday.toLocaleString(),                color: '#fff' },
              { label: 'New signups this week', val: newSignupsWeek.toLocaleString(),             color: newSignupsWeek > 0 ? '#aaffa0' : '#fff' },
              { label: 'Open support tickets', val: openTickets.toLocaleString(),                color: openTickets > 0 ? '#ff8080' : '#fff' },
              { label: 'Last signup',           val: lastSignup ? relativeTime(lastSignup) : '—', color: '#fff' },
            ]
            return (
              <div style={{ display: 'flex', flexDirection: 'column' }}>
                {rows.map((r, i) => (
                  <div key={r.label} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '12px 0', borderTop: i === 0 ? 'none' : '1px solid #141414' }}>
                    <div style={{ fontSize: '12px', color: 'var(--text-md)' }}>{r.label}</div>
                    <div style={{ fontSize: '15px', fontWeight: '700', color: r.color, letterSpacing: '-0.3px' }}>{r.val}</div>
                  </div>
                ))}
              </div>
            )
          })()}
        </div>
      </div>

      {/* === Third row: Feature Flags 2x2 === */}
      <div style={{ marginBottom: '20px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '12px' }}>
          <Flag size={14} color="#aaffa0" />
          <div style={{ ...lbl, color: '#888' }}>Feature Flags</div>
          <span style={{ fontSize: '10px', color: '#555' }}>applied to all users</span>
          {flagsSaved && <span style={{ fontSize: '11px', color: '#aaffa0', marginLeft: 'auto' }}>✓ Saved</span>}
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '10px' }} className="chart-grid">
          {[
            { key: 'monthlyGoalTracker', label: 'Monthly Goal Tracker',   desc: 'Dashboard widget for income progress', Icon: Target       },
            { key: 'aiChecklist',        label: 'AI Checklist Generation', desc: 'Generate checklist from rules',        Icon: Sparkles     },
            { key: 'newsCalendar',       label: 'News Calendar',           desc: 'Economic events page + nav entry',     Icon: CalendarDays },
            { key: 'feedSection',        label: 'Recent Trades Feed',      desc: 'Recent trades on the dashboard',       Icon: BookOpen     },
            { key: 'paywall',            label: 'Paywall',                 desc: 'Everyone must subscribe ($15/mo Lite). Admins exempt.', Icon: CreditCard },
          ].map(f => {
            const on = !!flags[f.key]
            const Icon = f.Icon
            return (
              <button
                key={f.key}
                onClick={() => !flagsSaving && toggleFlag(f.key)}
                disabled={flagsSaving}
                style={{
                  background: 'var(--card-bg)',
                  border: `1px solid ${on ? 'rgba(170,255,160,0.30)' : 'var(--card-border)'}`,
                  borderRadius: '14px',
                  padding: '18px',
                  cursor: flagsSaving ? 'wait' : 'pointer',
                  fontFamily: 'inherit',
                  textAlign: 'left',
                  display: 'flex', alignItems: 'center', gap: '14px',
                  transition: 'all 0.15s',
                  opacity: flagsSaving ? 0.6 : 1,
                  boxShadow: on ? '0 0 0 1px rgba(170,255,160,0.10) inset, 0 0 18px rgba(170,255,160,0.08)' : 'none',
                  minHeight: 'auto',
                }}
              >
                <div style={{
                  width: '38px', height: '38px', borderRadius: '10px', flexShrink: 0,
                  background: on ? 'rgba(170,255,160,0.10)' : '#141414',
                  border: `1px solid ${on ? 'rgba(170,255,160,0.25)' : '#222'}`,
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                }}>
                  <Icon size={16} color={on ? '#aaffa0' : '#777'} />
                </div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: '13px', fontWeight: '700', color: 'var(--text-hi)', marginBottom: '3px' }}>{f.label}</div>
                  <div style={{ fontSize: '11px', color: '#666', lineHeight: 1.4 }}>{f.desc}</div>
                </div>
                <div className={`toggle-track ${on ? 'on' : ''}`} style={{ flexShrink: 0, pointerEvents: 'none' }}>
                  <div className="toggle-knob" />
                </div>
              </button>
            )
          })}
        </div>
      </div>

      {/* === Announcement banner with preview === */}
      <div style={statCard}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <Megaphone size={14} color={announcement.active ? '#aaffa0' : '#666'} />
            <div style={{ ...lbl, color: '#888' }}>Announcement Banner</div>
            {announcement.active && (
              <span style={{ fontSize: '10px', fontWeight: '700', color: '#aaffa0', letterSpacing: '0.06em', background: 'rgba(170,255,160,0.08)', border: '1px solid rgba(170,255,160,0.25)', borderRadius: '99px', padding: '2px 8px' }}>LIVE</span>
            )}
          </div>
          <div className={`toggle-track ${announcement.active ? 'on' : ''}`} onClick={() => !annSaving && saveAnnouncement(!announcement.active)} style={{ flexShrink: 0, opacity: annSaving ? 0.5 : 1 }}>
            <div className="toggle-knob" />
          </div>
        </div>

        <input
          value={annDraft}
          onChange={e => setAnnDraft(e.target.value)}
          placeholder="🔥 New feature: CSV import now available!"
          style={{ ...inp, marginBottom: '14px' }}
        />

        {/* Live preview */}
        <div style={{ marginBottom: '14px' }}>
          <div style={{ fontSize: '10px', fontWeight: '600', letterSpacing: '0.1em', textTransform: 'uppercase', color: '#555', marginBottom: '8px' }}>Preview</div>
          <div style={{
            background: 'linear-gradient(90deg, rgba(170,255,160,0.10), rgba(170,255,160,0.04))',
            border: '1px solid rgba(170,255,160,0.20)',
            borderRadius: '8px',
            color: '#aaffa0', fontSize: '13px', fontWeight: '500',
            padding: '12px 18px', textAlign: 'center', letterSpacing: '0.01em',
            opacity: annDraft.trim() ? 1 : 0.4,
          }}>
            {annDraft.trim() || 'Banner preview will appear here'}
          </div>
        </div>

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
          <div style={{ fontSize: '11px', color: '#555' }}>
            {announcement.active ? 'Visible to all users right now.' : 'Currently hidden.'}
          </div>
          <button
            onClick={() => saveAnnouncement(announcement.active)}
            disabled={annSaving || !annDraft.trim()}
            style={{ background: '#fff', color: '#000', border: 'none', borderRadius: '99px', padding: '8px 20px', fontSize: '12px', fontWeight: '700', cursor: annSaving ? 'wait' : 'pointer', fontFamily: 'inherit', display: 'flex', alignItems: 'center', gap: '6px', opacity: annSaving || !annDraft.trim() ? 0.5 : 1 }}
          >
            <Save size={12} /> {annSaved ? 'Saved' : 'Save'}
          </button>
        </div>
      </div>

      </>}

      {/* ── Users tab (full management view) ── */}
      {tab === 'users' && <>

      {/* Invite Links */}
      <div style={{ ...statCard, marginBottom: '16px' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '14px', flexWrap: 'wrap', gap: '8px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <Link2 size={16} color="#aaffa0" />
            <div style={{ ...lbl, color: '#999' }}>Invite Links</div>
            <span style={{ fontSize: '10px', color: '#666' }}>auto-approve on signup</span>
          </div>
          <button
            onClick={generateInvite}
            style={{ background: 'rgba(170,255,160,0.08)', border: '1px solid rgba(170,255,160,0.25)', color: '#aaffa0', borderRadius: '8px', padding: '7px 14px', fontSize: '12px', fontWeight: '600', cursor: 'pointer', fontFamily: 'inherit', display: 'flex', alignItems: 'center', gap: '6px' }}
          >
            <Plus size={13} /> Generate Invite Link
          </button>
        </div>
        {invites.length === 0 ? (
          <div style={{ fontSize: '12px', color: 'var(--text-lo)' }}>No invite links yet — click Generate to create one.</div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
            {invites.slice(0, 8).map(inv => {
              const used = !!inv.used_at
              const usedByUser = inv.used_by ? userById.get(inv.used_by) : null
              return (
                <div key={inv.code} style={{ display: 'flex', alignItems: 'center', gap: '10px', padding: '8px 12px', background: '#080808', border: '1px solid #1a1a1a', borderRadius: '8px' }}>
                  <code style={{ fontSize: '12px', fontWeight: '700', color: used ? '#666' : '#aaffa0', fontFamily: 'monospace', letterSpacing: '0.05em', flexShrink: 0 }}>{inv.code}</code>
                  <div style={{ flex: 1, minWidth: 0, fontSize: '11px', color: '#666', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {used ? `used by ${usedByUser ? (usedByUser.email || usedByUser.username) : 'unknown'} · ${relativeTime(inv.used_at)}` : `created ${relativeTime(inv.created_at)}`}
                  </div>
                  {!used && (
                    <button
                      onClick={() => copyInvite(inv.code)}
                      style={{ background: 'transparent', border: '1px solid #2a2a2a', color: 'var(--text-md)', borderRadius: '6px', padding: '4px 10px', fontSize: '11px', cursor: 'pointer', fontFamily: 'inherit', minHeight: 'auto' }}
                    >Copy</button>
                  )}
                  <button
                    onClick={() => deleteInvite(inv.code)}
                    style={{ background: 'transparent', border: 'none', color: '#555', padding: '4px', cursor: 'pointer', display: 'flex', alignItems: 'center', minHeight: 'auto' }}
                  ><X size={12} /></button>
                </div>
              )
            })}
          </div>
        )}
      </div>

      {/* Filters + Search + Export */}
      <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '14px', flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
          {[
            { id: 'all',      label: 'All',      n: users.length    },
            { id: 'waitlist', label: 'Waitlist', n: waitlistUsers   },
            { id: 'pending',  label: flags.paywall ? 'Not paid' : 'Pending',  n: pendingUsers    },
            { id: 'approved', label: 'Approved', n: approvedUsers   },
            { id: 'rejected', label: 'Rejected', n: users.filter(u => u.status === 'rejected').length },
            { id: 'banned',   label: 'Banned',   n: users.filter(u => u.status === 'banned').length   },
          ].map(f => {
            const active = filter === f.id
            return (
              <button
                key={f.id}
                onClick={() => setFilter(f.id)}
                style={{
                  background: active ? 'var(--text-hi)' : 'transparent',
                  border: `1px solid ${active ? 'var(--text-hi)' : 'var(--card-border)'}`,
                  color: active ? 'var(--bg)' : 'var(--text-md)',
                  fontSize: '12px', fontWeight: active ? '700' : '500',
                  padding: '6px 14px', borderRadius: '99px',
                  cursor: 'pointer', fontFamily: 'inherit', transition: 'all 0.15s',
                  display: 'flex', alignItems: 'center', gap: '6px',
                }}
              >
                {f.label}
                <span style={{ fontSize: '10px', opacity: 0.7 }}>{f.n}</span>
              </button>
            )
          })}
        </div>
        <div style={{ position: 'relative', flex: 1, minWidth: '200px' }}>
          <Search size={13} color="#555" style={{ position: 'absolute', left: '12px', top: '50%', transform: 'translateY(-50%)', pointerEvents: 'none' }} />
          <input
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="Search by name or email…"
            style={{ ...inp, paddingLeft: '32px', paddingRight: search ? '32px' : '12px' }}
          />
          {search && (
            <button
              onClick={() => setSearch('')}
              style={{ position: 'absolute', right: '8px', top: '50%', transform: 'translateY(-50%)', background: 'transparent', border: 'none', color: '#666', cursor: 'pointer', padding: '4px', display: 'flex', alignItems: 'center', minHeight: 'auto' }}
            >
              <X size={12} />
            </button>
          )}
        </div>
        {selected.size > 0 && (
          <button
            onClick={() => { setEmailOpen(true); setEmailResult(null) }}
            style={{ background: 'rgba(170,255,160,0.08)', border: '1px solid rgba(170,255,160,0.25)', color: '#aaffa0', borderRadius: '99px', padding: '7px 14px', fontSize: '12px', fontWeight: '600', cursor: 'pointer', fontFamily: 'inherit', display: 'flex', alignItems: 'center', gap: '6px' }}
          >
            <Mail size={13} /> Email {selected.size} {selected.size === 1 ? 'User' : 'Users'}
          </button>
        )}
        <button
          onClick={exportCSV}
          style={{ background: 'transparent', border: '1px solid var(--card-border)', color: 'var(--text-md)', borderRadius: '99px', padding: '7px 14px', fontSize: '12px', fontWeight: '500', cursor: 'pointer', fontFamily: 'inherit', display: 'flex', alignItems: 'center', gap: '6px' }}
        >
          <Download size={13} /> Export CSV
        </button>
      </div>

      {/* Users table */}
      <div style={{ ...statCard, padding: '0', overflow: 'hidden' }}>
        {loading ? (
          <div style={{ padding: '40px', textAlign: 'center', color: 'var(--text-lo)', fontSize: '13px' }}>Loading…</div>
        ) : filtered.length === 0 ? (
          <div style={{ padding: '48px 24px', textAlign: 'center', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '10px' }}>
            <Users size={28} color="#333" />
            <div style={{ fontSize: '14px', fontWeight: '600', color: 'var(--text-hi)' }}>No users found</div>
            <div style={{ fontSize: '12px', color: 'var(--text-lo)' }}>{search ? 'Try a different search term' : 'No users match this filter'}</div>
          </div>
        ) : (
          <div className="table-scroll">
            <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: '760px' }}>
              <thead>
                <tr>
                  <th style={{ padding: '14px 8px 14px 16px', borderBottom: '1px solid var(--divider)', width: '24px' }}>
                    <input
                      type="checkbox"
                      checked={filtered.length > 0 && filtered.every(u => selected.has(u.id))}
                      onChange={e => e.target.checked ? selectAll(filtered.map(u => u.id)) : clearSelected()}
                      style={{ cursor: 'pointer', width: '14px', height: '14px', accentColor: '#aaffa0' }}
                    />
                  </th>
                  {['', 'User', 'Email', 'Signed Up', 'Status', 'Trades', 'Actions'].map((h, i) => (
                    <th key={i} style={{
                      textAlign: 'left', fontSize: '10px', fontWeight: '600',
                      letterSpacing: '0.1em', textTransform: 'uppercase', color: '#666',
                      padding: '14px 16px', borderBottom: '1px solid var(--divider)',
                      width: i === 0 ? '24px' : undefined,
                    }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {filtered.map(u => {
                  const fullName = [u.first_name, u.last_name].filter(Boolean).join(' ') || u.username || '—'
                  const busy = actioning === u.id
                  const isExpanded = expandedId === u.id
                  // Per-user stats
                  const userTrades = trades.filter(t => t.user_id === u.id)
                  const tradeCount = userTrades.length
                  const wins  = userTrades.filter(t => (Number(t.pnl) || 0) > 0).length
                  const winRate = tradeCount > 0 ? Math.round((wins / tradeCount) * 100) : 0
                  const userPnl = userTrades.reduce((s, t) => s + (Number(t.pnl) || 0), 0)
                  const lastTradeDate = userTrades.reduce((acc, t) => {
                    const d = t.trade_date || t.created_at
                    return !acc || (d && new Date(d) > new Date(acc)) ? d : acc
                  }, null)
                  // Most traded symbol (mode)
                  const symbolCounts = {}
                  for (const t of userTrades) { if (t.symbol) symbolCounts[t.symbol] = (symbolCounts[t.symbol] || 0) + 1 }
                  const topSymbol = Object.entries(symbolCounts).sort((a, b) => b[1] - a[1])[0]?.[0] || null
                  return (
                    <Fragment key={u.id}>
                      <tr
                        onClick={() => setExpandedId(isExpanded ? null : u.id)}
                        className="trade-row"
                        style={{ borderBottom: '1px solid var(--divider)', cursor: 'pointer' }}
                      >
                        <td style={{ padding: '12px 8px 12px 16px' }} onClick={e => e.stopPropagation()}>
                          <input
                            type="checkbox"
                            checked={selected.has(u.id)}
                            onChange={() => toggleSelect(u.id)}
                            style={{ cursor: 'pointer', width: '14px', height: '14px', accentColor: '#aaffa0' }}
                          />
                        </td>
                        <td style={{ padding: '12px 8px 12px 16px' }}>
                          <ChevronDown size={14} color="#555" style={{ transform: isExpanded ? 'rotate(0deg)' : 'rotate(-90deg)', transition: 'transform 0.15s' }} />
                        </td>
                        <td style={{ padding: '12px 16px' }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                            <div style={{ width: '32px', height: '32px', borderRadius: '50%', background: '#141414', border: '1px solid #222', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '11px', fontWeight: '700', color: '#aaa', flexShrink: 0 }}>{initialsOf(u)}</div>
                            <div style={{ minWidth: 0 }}>
                              <div
                                onClick={isSuper ? (e) => { e.stopPropagation(); openUserEmail(u) } : undefined}
                                title={isSuper ? 'Email this user' : undefined}
                                style={{ fontSize: '13px', fontWeight: '600', color: 'var(--text-hi)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', cursor: isSuper ? 'pointer' : 'default', textDecoration: isSuper ? 'underline' : 'none', textDecorationStyle: 'dotted', textDecorationColor: 'rgba(170,255,160,0.4)', textUnderlineOffset: '3px' }}
                              >{fullName}</div>
                              {u.username && fullName !== u.username && (
                                <div style={{ fontSize: '11px', color: 'var(--text-lo)', marginTop: '1px' }}>@{u.username}</div>
                              )}
                            </div>
                          </div>
                        </td>
                        <td style={{ padding: '12px 16px', fontSize: '12px', color: 'var(--text-md)', whiteSpace: 'nowrap' }}>{u.email || '—'}</td>
                        <td style={{ padding: '12px 16px', fontSize: '12px', color: 'var(--text-lo)', whiteSpace: 'nowrap' }}>{formatDate(u.created_at)}</td>
                        <td style={{ padding: '12px 16px' }}>{statusBadge(u.status)}</td>
                        <td style={{ padding: '12px 16px', whiteSpace: 'nowrap' }}>
                          {tradeCount > 0 ? (
                            <span style={{ fontSize: '13px', color: 'var(--text-hi)' }}>
                              <span style={{ fontWeight: '700' }}>{tradeCount}</span>
                              <span style={{ color: '#666', marginLeft: '4px', fontSize: '12px' }}>trades</span>
                            </span>
                          ) : (
                            <span style={{ fontSize: '12px', color: '#555' }}>0 trades</span>
                          )}
                        </td>
                        <td style={{ padding: '12px 16px' }} onClick={e => e.stopPropagation()}>
                          <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                            <button onClick={() => onViewUser && onViewUser(u)} disabled={busy} title="View this user's dashboard (read-only)" style={{ background: 'rgba(255,193,7,0.08)', border: '1px solid rgba(255,193,7,0.25)', color: '#ffc107', borderRadius: '6px', padding: '5px 9px', fontSize: '11px', fontWeight: '600', cursor: busy ? 'wait' : 'pointer', fontFamily: 'inherit', minHeight: 'auto', display: 'flex', alignItems: 'center', gap: '4px', opacity: busy ? 0.6 : 1 }}><Eye size={11} /> View</button>
                            {u.status !== 'approved' && u.status !== 'banned' && !flags.paywall && (
                              <button onClick={() => updateStatus(u.id, 'approved')} disabled={busy} style={{ background: 'rgba(170,255,160,0.08)', border: '1px solid rgba(170,255,160,0.25)', color: '#aaffa0', borderRadius: '6px', padding: '5px 11px', fontSize: '11px', fontWeight: '600', cursor: busy ? 'wait' : 'pointer', fontFamily: 'inherit', minHeight: 'auto', opacity: busy ? 0.6 : 1 }}>Approve</button>
                            )}
                            {u.status !== 'rejected' && u.status !== 'banned' && (
                              <button onClick={() => updateStatus(u.id, 'rejected')} disabled={busy} style={{ background: 'rgba(255,128,128,0.06)', border: '1px solid rgba(255,128,128,0.25)', color: '#ff8080', borderRadius: '6px', padding: '5px 11px', fontSize: '11px', fontWeight: '600', cursor: busy ? 'wait' : 'pointer', fontFamily: 'inherit', minHeight: 'auto', opacity: busy ? 0.6 : 1 }}>Reject</button>
                            )}
                            {u.status === 'banned' ? (
                              <button onClick={() => updateStatus(u.id, 'approved')} disabled={busy} style={{ background: 'rgba(170,255,160,0.08)', border: '1px solid rgba(170,255,160,0.25)', color: '#aaffa0', borderRadius: '6px', padding: '5px 11px', fontSize: '11px', fontWeight: '600', cursor: busy ? 'wait' : 'pointer', fontFamily: 'inherit', minHeight: 'auto', opacity: busy ? 0.6 : 1 }}>Unban</button>
                            ) : (
                              <button onClick={() => { if (confirm('Ban this user? They will be locked out until unbanned.')) updateStatus(u.id, 'banned') }} disabled={busy} style={{ background: 'rgba(80,80,80,0.15)', border: '1px solid rgba(180,180,180,0.20)', color: '#bbb', borderRadius: '6px', padding: '5px 11px', fontSize: '11px', fontWeight: '600', cursor: busy ? 'wait' : 'pointer', fontFamily: 'inherit', minHeight: 'auto', opacity: busy ? 0.6 : 1, display: 'flex', alignItems: 'center', gap: '4px' }}><Ban size={11} /> Ban</button>
                            )}
                            <button onClick={() => deleteUser(u.id)} disabled={busy} style={{ background: 'transparent', border: '1px solid #2a2a2a', color: '#666', borderRadius: '6px', padding: '5px 11px', fontSize: '11px', fontWeight: '500', cursor: busy ? 'wait' : 'pointer', fontFamily: 'inherit', minHeight: 'auto', opacity: busy ? 0.6 : 1 }}>Delete</button>
                          </div>
                        </td>
                      </tr>
                      {isExpanded && (
                        <tr style={{ background: 'rgba(255,255,255,0.015)' }}>
                          <td colSpan={8} style={{ padding: '20px 24px', borderBottom: '1px solid var(--divider)' }}>
                            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: '12px', marginBottom: '16px' }}>
                              {[
                                { l: 'Trades',     v: tradeCount },
                                { l: 'Win Rate',   v: tradeCount > 0 ? `${winRate}%` : '—' },
                                { l: 'Total P&L',  v: tradeCount > 0 ? `${userPnl >= 0 ? '+' : '−'}$${Math.abs(Math.round(userPnl)).toLocaleString()}` : '—', c: userPnl >= 0 ? '#aaffa0' : '#ff8080' },
                                { l: 'Last Trade', v: lastTradeDate ? formatDate(lastTradeDate) : 'Never' },
                                { l: 'Top Symbol', v: topSymbol || '—' },
                                { l: 'Account Age', v: (() => { if (!u.created_at) return '—'; const d = Math.floor((Date.now() - new Date(u.created_at)) / 86400000); return d < 1 ? 'Today' : d < 30 ? d + 'd' : d < 365 ? Math.floor(d / 30) + 'mo' : (d / 365).toFixed(1) + 'y' })() },
                              ].map(s => (
                                <div key={s.l} style={{ background: '#080808', border: '1px solid #1a1a1a', borderRadius: '10px', padding: '12px 14px' }}>
                                  <div style={{ fontSize: '10px', color: '#666', letterSpacing: '0.08em', textTransform: 'uppercase', marginBottom: '6px' }}>{s.l}</div>
                                  <div style={{ fontSize: '15px', fontWeight: '700', color: s.c || 'var(--text-hi)' }}>{s.v}</div>
                                </div>
                              ))}
                            </div>
                            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '12px', marginBottom: '14px', fontSize: '12px' }}>
                              <div><span style={{ color: '#666' }}>Phone: </span><span style={{ color: 'var(--text-md)' }}>{u.phone || '—'}</span></div>
                              <div><span style={{ color: '#666' }}>Market focus: </span><span style={{ color: 'var(--text-md)' }}>{u.market_focus || '—'}</span></div>
                              <div><span style={{ color: '#666' }}>Monthly goal: </span><span style={{ color: 'var(--text-md)' }}>{u.monthly_goal ? `$${Number(u.monthly_goal).toLocaleString()}` : '—'}</span></div>
                              <div><span style={{ color: '#666' }}>User ID: </span><span style={{ color: 'var(--text-lo)', fontFamily: 'monospace', fontSize: '11px' }}>{u.id}</span></div>
                            </div>

                            {/* Notes */}
                            <div style={{ marginBottom: '14px' }}>
                              <div style={{ ...lbl, marginBottom: '7px' }}>Private Notes</div>
                              {noteEditId === u.id ? (
                                <div style={{ display: 'flex', gap: '6px', alignItems: 'flex-start' }}>
                                  <textarea
                                    value={noteDraft}
                                    onChange={e => setNoteDraft(e.target.value)}
                                    placeholder="Carlos — futures trader, referred by Maria…"
                                    style={{ ...inp, flex: 1, minHeight: '60px', resize: 'vertical', fontSize: '12px' }}
                                  />
                                  <button onClick={() => saveNote(u.id)} style={{ background: '#fff', color: '#000', border: 'none', borderRadius: '6px', padding: '6px 12px', fontSize: '11px', fontWeight: '600', cursor: 'pointer', fontFamily: 'inherit', minHeight: 'auto' }}>Save</button>
                                  <button onClick={cancelEditNote} style={{ background: 'transparent', border: '1px solid #2a2a2a', color: '#666', borderRadius: '6px', padding: '6px 10px', fontSize: '11px', cursor: 'pointer', fontFamily: 'inherit', minHeight: 'auto' }}>Cancel</button>
                                </div>
                              ) : (
                                <button onClick={() => startEditNote(u)} style={{ background: 'transparent', border: '1px dashed #1f1f1f', borderRadius: '6px', padding: '8px 12px', fontSize: '12px', color: u.notes ? 'var(--text-md)' : '#555', cursor: 'pointer', fontFamily: 'inherit', textAlign: 'left', width: '100%', minHeight: 'auto', whiteSpace: 'pre-wrap' }}>
                                  {u.notes ? `📝 ${u.notes}` : '+ Add private note about this user'}
                                </button>
                              )}
                            </div>
                            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                              <button
                                onClick={() => sendPasswordReset(u.email, u.id)}
                                disabled={busy}
                                style={{ background: 'transparent', border: '1px solid var(--card-border)', color: 'var(--text-md)', borderRadius: '8px', padding: '6px 14px', fontSize: '12px', cursor: busy ? 'wait' : 'pointer', fontFamily: 'inherit', minHeight: 'auto', opacity: busy ? 0.6 : 1 }}
                              >Send Password Reset</button>
                              {['approved', 'pending', 'rejected'].filter(s => s !== (u.status || 'pending')).map(s => (
                                <button
                                  key={s}
                                  onClick={() => updateStatus(u.id, s)}
                                  disabled={busy}
                                  style={{ background: 'transparent', border: '1px solid var(--card-border)', color: 'var(--text-md)', borderRadius: '8px', padding: '6px 14px', fontSize: '12px', cursor: busy ? 'wait' : 'pointer', fontFamily: 'inherit', minHeight: 'auto', textTransform: 'capitalize' }}
                                >Set {s}</button>
                              ))}
                              {resetMsg?.id === u.id && (
                                <span style={{ fontSize: '12px', color: '#aaffa0', alignSelf: 'center' }}>{resetMsg.text}</span>
                              )}
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      </>}

      {/* ── Waitlist tab ── */}
      {tab === 'waitlist' && (() => {
        // Beta-closed waitlist + any legacy pending users still awaiting a decision.
        const waitlistAll = users.filter(u => { const s = u.status || ''; return s === 'waitlist' || s === 'pending' })
        const sorted = [...waitlistAll].sort((a, b) => {
          if (waitSort === 'name') {
            const an = (a.first_name || a.username || a.email || '').toLowerCase()
            const bn = (b.first_name || b.username || b.email || '').toLowerCase()
            return an.localeCompare(bn)
          }
          return new Date(b.created_at || 0) - new Date(a.created_at || 0)
        })
        return (
          <>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px', marginBottom: '14px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                <div style={{ fontSize: '13px', fontWeight: '700', color: 'var(--text-hi)' }}>{waitlistAll.length} {waitlistAll.length === 1 ? 'person' : 'people'} waiting</div>
                <select
                  value={waitSort}
                  onChange={e => setWaitSort(e.target.value)}
                  style={{ ...inp, width: 'auto', padding: '6px 10px', fontSize: '12px', cursor: 'pointer' }}
                >
                  <option value="date">Sort: Signup date</option>
                  <option value="name">Sort: Name</option>
                </select>
              </div>
              {!flags.paywall && <button
                onClick={bulkApprove}
                disabled={waitlistAll.length === 0}
                style={{ background: waitlistAll.length === 0 ? 'transparent' : 'rgba(170,255,160,0.08)', border: '1px solid rgba(170,255,160,0.25)', color: waitlistAll.length === 0 ? '#444' : '#aaffa0', borderRadius: '8px', padding: '7px 14px', fontSize: '12px', fontWeight: '600', cursor: waitlistAll.length === 0 ? 'not-allowed' : 'pointer', fontFamily: 'inherit', display: 'flex', alignItems: 'center', gap: '6px' }}
              >
                <Check size={13} /> Approve All
              </button>}
            </div>

            <div style={{ ...statCard, padding: '0', overflow: 'hidden' }}>
              {sorted.length === 0 ? (
                <div style={{ padding: '48px 24px', textAlign: 'center', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '10px' }}>
                  <Check size={28} color="#aaffa0" />
                  <div style={{ fontSize: '14px', fontWeight: '600', color: 'var(--text-hi)' }}>Nobody waiting</div>
                  <div style={{ fontSize: '12px', color: 'var(--text-lo)' }}>The waitlist is clear</div>
                </div>
              ) : sorted.map(u => {
                const fullName = [u.first_name, u.last_name].filter(Boolean).join(' ') || u.username || '—'
                const busy = actioning === u.id
                const isEditingNote = noteEditId === u.id
                return (
                  <div key={u.id} style={{ padding: '14px 18px', borderBottom: '1px solid var(--divider)' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                      <div style={{ width: '34px', height: '34px', borderRadius: '50%', background: '#141414', border: '1px solid #222', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '11px', fontWeight: '700', color: '#aaa', flexShrink: 0 }}>{initialsOf(u)}</div>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontSize: '13px', fontWeight: '600', color: 'var(--text-hi)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{fullName}</div>
                        <div style={{ fontSize: '11px', color: '#666', marginTop: '2px' }}>{u.email || '—'} · signed up {relativeTime(u.created_at)}</div>
                      </div>
                      <div style={{ display: 'flex', gap: '6px', flexShrink: 0 }}>
                        {!flags.paywall && <button onClick={() => updateStatus(u.id, 'approved')} disabled={busy} style={{ background: 'rgba(170,255,160,0.08)', border: '1px solid rgba(170,255,160,0.25)', color: '#aaffa0', borderRadius: '6px', padding: '6px 14px', fontSize: '12px', fontWeight: '600', cursor: busy ? 'wait' : 'pointer', fontFamily: 'inherit', minHeight: 'auto', opacity: busy ? 0.6 : 1 }}>Approve</button>}
                        <button onClick={() => updateStatus(u.id, 'rejected')} disabled={busy} style={{ background: 'rgba(255,128,128,0.06)', border: '1px solid rgba(255,128,128,0.25)', color: '#ff8080', borderRadius: '6px', padding: '6px 14px', fontSize: '12px', fontWeight: '600', cursor: busy ? 'wait' : 'pointer', fontFamily: 'inherit', minHeight: 'auto', opacity: busy ? 0.6 : 1 }}>Reject</button>
                      </div>
                    </div>

                    {/* Notes */}
                    <div style={{ marginTop: '10px', paddingLeft: '46px' }}>
                      {isEditingNote ? (
                        <div style={{ display: 'flex', gap: '6px', alignItems: 'flex-start' }}>
                          <textarea
                            value={noteDraft}
                            onChange={e => setNoteDraft(e.target.value)}
                            placeholder="Private notes (futures trader, referred by Maria, …)"
                            style={{ ...inp, flex: 1, minHeight: '60px', resize: 'vertical', fontSize: '12px' }}
                          />
                          <button onClick={() => saveNote(u.id)} style={{ background: '#fff', color: '#000', border: 'none', borderRadius: '6px', padding: '6px 12px', fontSize: '11px', fontWeight: '600', cursor: 'pointer', fontFamily: 'inherit', minHeight: 'auto' }}>Save</button>
                          <button onClick={cancelEditNote} style={{ background: 'transparent', border: '1px solid #2a2a2a', color: '#666', borderRadius: '6px', padding: '6px 10px', fontSize: '11px', cursor: 'pointer', fontFamily: 'inherit', minHeight: 'auto' }}>Cancel</button>
                        </div>
                      ) : (
                        <button onClick={() => startEditNote(u)} style={{ background: 'transparent', border: '1px dashed #1f1f1f', borderRadius: '6px', padding: '6px 10px', fontSize: '11px', color: u.notes ? 'var(--text-md)' : '#555', cursor: 'pointer', fontFamily: 'inherit', textAlign: 'left', width: '100%', minHeight: 'auto', whiteSpace: 'pre-wrap' }}>
                          {u.notes ? `📝 ${u.notes}` : '+ Add private note'}
                        </button>
                      )}
                    </div>
                  </div>
                )
              })}
            </div>
          </>
        )
      })()}

      {/* ── Tickets tab ── */}
      {tab === 'tickets' && (
        <div style={{ ...statCard, padding: '0', overflow: 'hidden' }}>
          {tickets.length === 0 ? (
            <div style={{ padding: '48px 24px', textAlign: 'center', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '10px' }}>
              <MessageSquare size={28} color="#333" />
              <div style={{ fontSize: '14px', fontWeight: '600', color: 'var(--text-hi)' }}>No support tickets</div>
              <div style={{ fontSize: '12px', color: 'var(--text-lo)' }}>Submitted tickets from users will show up here</div>
            </div>
          ) : tickets.map(t => {
            const statusCfg = t.status === 'resolved' ? { c: '#aaffa0', label: 'Resolved' }
              : t.status === 'in_progress' ? { c: '#ffd966', label: 'In Progress' }
              : { c: '#ff8080', label: 'Open' }
            return (
              <div key={t.id} style={{ padding: '16px 18px', borderBottom: '1px solid var(--divider)' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '8px', gap: '10px', flexWrap: 'wrap' }}>
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div style={{ fontSize: '14px', fontWeight: '700', color: 'var(--text-hi)', marginBottom: '2px' }}>{t.subject}</div>
                    <div style={{ fontSize: '11px', color: '#666' }}>{t.email} · {relativeTime(t.created_at)}</div>
                  </div>
                  <span style={{ fontSize: '11px', fontWeight: '600', color: statusCfg.c, background: 'rgba(255,255,255,0.03)', border: `1px solid ${statusCfg.c}33`, borderRadius: '99px', padding: '3px 10px', whiteSpace: 'nowrap' }}>{statusCfg.label}</span>
                </div>
                <div style={{ fontSize: '13px', color: 'var(--text-md)', lineHeight: 1.5, marginBottom: '10px', whiteSpace: 'pre-wrap' }}>{t.message}</div>
                {t.admin_reply && (
                  <div style={{ background: 'rgba(170,255,160,0.04)', border: '1px solid rgba(170,255,160,0.15)', borderRadius: '8px', padding: '10px 12px', marginBottom: '10px', fontSize: '12px', color: 'var(--text-md)', lineHeight: 1.5, whiteSpace: 'pre-wrap' }}>
                    <div style={{ fontSize: '10px', fontWeight: '700', color: '#aaffa0', letterSpacing: '0.08em', textTransform: 'uppercase', marginBottom: '4px' }}>Your reply</div>
                    {t.admin_reply}
                  </div>
                )}
                <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                  <button onClick={() => replyTicket(t)} style={{ background: 'rgba(170,255,160,0.08)', border: '1px solid rgba(170,255,160,0.25)', color: '#aaffa0', borderRadius: '6px', padding: '5px 11px', fontSize: '11px', fontWeight: '600', cursor: 'pointer', fontFamily: 'inherit', minHeight: 'auto', display: 'flex', alignItems: 'center', gap: '5px' }}><Mail size={11} /> Reply</button>
                  {['open', 'in_progress', 'resolved'].filter(s => s !== t.status).map(s => (
                    <button key={s} onClick={() => updateTicketStatus(t.id, s)} style={{ background: 'transparent', border: '1px solid #2a2a2a', color: 'var(--text-md)', borderRadius: '6px', padding: '5px 11px', fontSize: '11px', fontWeight: '500', cursor: 'pointer', fontFamily: 'inherit', minHeight: 'auto', textTransform: 'capitalize' }}>Mark {s.replace('_', ' ')}</button>
                  ))}
                </div>
              </div>
            )
          })}
        </div>
      )}

      {/* ── Health tab ── */}
      {tab === 'health' && (() => {
        const dbSizeApprox = users.length + trades.length + invites.length + tickets.length
        const lastSignup = users[0]?.created_at
        const today = new Date(); today.setHours(0,0,0,0)
        const tradesTodayCount = trades.filter(t => new Date(t.created_at || t.trade_date || 0) >= today).length
        const ticketsOpen = tickets.filter(t => t.status === 'open').length
        return (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '12px' }}>
            <div style={statCard}>
              <div style={{ ...lbl, color: '#999', marginBottom: '14px' }}>Connection</div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '8px' }}>
                <div style={{ width: '8px', height: '8px', borderRadius: '50%', background: healthOk ? '#aaffa0' : '#ff8080', boxShadow: `0 0 8px ${healthOk ? 'rgba(170,255,160,0.6)' : 'rgba(255,128,128,0.6)'}` }} />
                <div style={{ fontSize: '14px', fontWeight: '700', color: healthOk ? '#aaffa0' : '#ff8080' }}>
                  {healthOk === null ? 'Checking…' : healthOk ? 'Supabase Connected' : 'Connection error'}
                </div>
              </div>
              <div style={{ fontSize: '11px', color: '#666' }}>Last checked {healthCheckedAt ? relativeTime(healthCheckedAt) : '—'}</div>
            </div>
            <div style={statCard}>
              <div style={{ ...lbl, color: '#999', marginBottom: '14px' }}>Records</div>
              <div style={{ fontSize: '24px', fontWeight: '800', color: 'var(--text-hi)', marginBottom: '4px' }}>{dbSizeApprox.toLocaleString()}</div>
              <div style={{ fontSize: '11px', color: '#666' }}>{users.length} users · {trades.length} trades · {invites.length} invites · {tickets.length} tickets</div>
            </div>
            <div style={statCard}>
              <div style={{ ...lbl, color: '#999', marginBottom: '14px' }}>Trades Today</div>
              <div style={{ fontSize: '24px', fontWeight: '800', color: 'var(--text-hi)', marginBottom: '4px' }}>{tradesTodayCount}</div>
              <div style={{ fontSize: '11px', color: '#666' }}>Logged since midnight</div>
            </div>
            <div style={statCard}>
              <div style={{ ...lbl, color: '#999', marginBottom: '14px' }}>Open Tickets</div>
              <div style={{ fontSize: '24px', fontWeight: '800', color: ticketsOpen > 0 ? '#ff8080' : 'var(--text-hi)', marginBottom: '4px' }}>{ticketsOpen}</div>
              <div style={{ fontSize: '11px', color: '#666' }}>Last signup {lastSignup ? relativeTime(lastSignup) : '—'}</div>
            </div>
            <div style={{ ...statCard, gridColumn: '1 / -1' }}>
              <div style={{ ...lbl, color: '#999', marginBottom: '8px' }}>Notes</div>
              <div style={{ fontSize: '12px', color: 'var(--text-lo)', lineHeight: 1.6 }}>
                Database size, backup history and request rate metrics are not exposed by the Supabase client SDK — view them in the Supabase Dashboard → Project Settings → Usage.
              </div>
            </div>
          </div>
        )
      })()}

      {/* ── Emails: command center (super-admin only) ── */}
      {tab === 'emails' && isSuper && (() => {
        const selStyle = { background: '#0a0a0a', border: '1px solid #1a1a1a', borderRadius: '8px', padding: '7px 10px', fontSize: '12px', color: 'var(--text-hi)', fontFamily: 'inherit' }
        const nameOf = (u) => [u.first_name, u.last_name].filter(Boolean).join(' ') || u.username || u.email || '—'
        const typeLabel = (t) => ({ approved: 'Approved Welcome', weekly: 'Weekly Report', daily_journaled: 'Daily (logged)', daily_not_journaled: 'Daily (no log)', signup_notification: 'Signup Notify' }[t] || t || '—')
        const statusColor = (s) => s === 'sent' ? '#aaffa0' : s === 'skipped' ? '#ffd966' : '#ff8080'
        const approvedList = users.filter(u => (u.status || 'pending') === 'approved')
        const tcMap = new Map(); trades.forEach(t => tcMap.set(t.user_id, (tcMap.get(t.user_id) || 0) + 1))
        const lastByUser = new Map(); for (const r of emLog) { if (r.user_id && !lastByUser.has(r.user_id)) lastByUser.set(r.user_id, r) }
        const counts = { sent: emLog.filter(r => r.status === 'sent').length, skipped: emLog.filter(r => r.status === 'skipped').length, failed: emLog.filter(r => r.status === 'failed').length }
        const logFiltered = emLog.filter(r => {
          if (emLogType !== 'all' && r.email_type !== emLogType) return false
          if (emLogStatus !== 'all' && r.status !== emLogStatus) return false
          if (emLogSearch.trim()) {
            const u = userById.get(r.user_id)
            const hay = `${r.recipient_email || ''} ${u ? nameOf(u) : ''}`.toLowerCase()
            if (!hay.includes(emLogSearch.trim().toLowerCase())) return false
          }
          return true
        })
        // ── Analytics over the full log ──
        const A = {
          sent: emLog.filter(r => r.status === 'sent').length,
          delivered: emLog.filter(r => r.delivered_at).length,
          opened: emLog.filter(r => r.opened_at).length,
          clicked: emLog.filter(r => r.clicked_at).length,
          failed: emLog.filter(r => r.status === 'failed').length,
        }
        A.openRate = A.sent ? Math.round((A.opened / A.sent) * 100) : 0
        A.clickRate = A.sent ? Math.round((A.clicked / A.sent) * 100) : 0
        const days30 = []
        { const today = new Date(); for (let i = 29; i >= 0; i--) { const d = new Date(today); d.setDate(today.getDate() - i); days30.push({ key: d.toISOString().slice(0, 10), label: d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }), count: 0 }) } }
        const dayMap = new Map(days30.map(d => [d.key, d]))
        emLog.filter(r => r.status === 'sent' && (emOverType === 'all' || r.email_type === emOverType)).forEach(r => { const d = dayMap.get((r.created_at || '').slice(0, 10)); if (d) d.count++ })
        const histFor = (uid) => emLog.filter(r => r.user_id === uid) // emLog is newest-first
        const bcastList = approvedList.filter(u => { if (!emBcastSearch.trim()) return true; return `${nameOf(u)} ${u.email || ''}`.toLowerCase().includes(emBcastSearch.trim().toLowerCase()) })
        const userList = approvedList.filter(u => { if (!emUserSearch.trim()) return true; return `${nameOf(u)} ${u.email || ''}`.toLowerCase().includes(emUserSearch.trim().toLowerCase()) })
        return (
          <div>
            <div style={{ display: 'flex', gap: '4px', marginBottom: '18px' }}>
              {[{ id: 'overview', label: 'Overview' }, { id: 'broadcast', label: 'Broadcast' }, { id: 'peruser', label: 'Per-User' }, { id: 'log', label: 'Log' }].map(st => (
                <button key={st.id} onClick={() => setEmTab(st.id)} style={{ background: emTab === st.id ? 'rgba(170,255,160,0.08)' : 'transparent', border: '1px solid ' + (emTab === st.id ? 'rgba(170,255,160,0.25)' : 'var(--card-border)'), color: emTab === st.id ? '#aaffa0' : 'var(--text-md)', borderRadius: '8px', padding: '7px 16px', fontSize: '12px', fontWeight: '600', cursor: 'pointer', fontFamily: 'inherit' }}>{st.label}</button>
              ))}
            </div>

            {/* OVERVIEW */}
            {emTab === 'overview' && (
              <div>
                <div className="stat-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: '10px', marginBottom: '16px' }}>
                  {[
                    { label: 'Total Sent', val: A.sent, color: '#fff' },
                    { label: 'Delivered', val: A.delivered, color: '#aaffa0' },
                    { label: 'Open Rate', val: A.openRate, suffix: '%', color: '#6aa3ff' },
                    { label: 'Click Rate', val: A.clickRate, suffix: '%', color: '#b794f6' },
                    { label: 'Failed / Bounced', val: A.failed, color: '#ff8080' },
                  ].map(s => (
                    <div key={s.label} style={{ ...statCard, padding: '16px' }}>
                      <div style={{ fontSize: '24px', fontWeight: '800', letterSpacing: '-1px', color: s.color, lineHeight: 1, marginBottom: '6px' }}><CountUp value={s.val} suffix={s.suffix || ''} /></div>
                      <div style={{ ...lbl, color: '#777' }}>{s.label}</div>
                    </div>
                  ))}
                </div>
                <div style={statCard}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '14px', flexWrap: 'wrap', gap: '8px' }}>
                    <div style={{ ...lbl, color: '#999' }}>Emails sent — last 30 days</div>
                    <div style={{ display: 'flex', gap: '4px' }}>
                      {[{ id: 'all', label: 'All' }, { id: 'approved', label: 'Approved' }, { id: 'weekly', label: 'Weekly' }].map(o => (
                        <button key={o.id} onClick={() => setEmOverType(o.id)} style={{ background: emOverType === o.id ? 'rgba(170,255,160,0.10)' : 'transparent', border: '1px solid ' + (emOverType === o.id ? 'rgba(170,255,160,0.30)' : 'var(--card-border)'), color: emOverType === o.id ? '#aaffa0' : 'var(--text-md)', borderRadius: '7px', padding: '5px 12px', fontSize: '11px', fontWeight: '600', cursor: 'pointer', fontFamily: 'inherit' }}>{o.label}</button>
                      ))}
                    </div>
                  </div>
                  <ResponsiveContainer width="100%" height={240}>
                    <LineChart data={days30} margin={{ top: 6, right: 12, bottom: 0, left: -18 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#1a1a1a" vertical={false} />
                      <XAxis dataKey="label" tick={{ fill: '#666', fontSize: 10 }} interval={4} axisLine={{ stroke: '#1f1f1f' }} tickLine={false} />
                      <YAxis allowDecimals={false} tick={{ fill: '#666', fontSize: 10 }} axisLine={false} tickLine={false} width={34} />
                      <Tooltip contentStyle={{ background: '#0d0d0d', border: '1px solid #1f1f1f', borderRadius: '8px', fontSize: '12px' }} labelStyle={{ color: '#aaa' }} />
                      <Line type="monotone" dataKey="count" stroke="#aaffa0" strokeWidth={2} dot={false} activeDot={{ r: 4, fill: '#aaffa0' }} />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              </div>
            )}

            {/* BROADCAST */}
            {emTab === 'broadcast' && (
              <div style={statCard}>
                <div style={{ ...lbl, color: '#999', marginBottom: '12px' }}>Email Type</div>
                <div style={{ display: 'flex', gap: '8px', marginBottom: '18px' }}>
                  {[{ id: 'approved', label: 'Approved Welcome' }, { id: 'weekly', label: 'Weekly Report' }].map(o => (
                    <button key={o.id} onClick={() => setEmType(o.id)} style={{ flex: 1, background: emType === o.id ? 'rgba(170,255,160,0.10)' : '#0a0a0a', border: '1px solid ' + (emType === o.id ? 'rgba(170,255,160,0.30)' : '#1a1a1a'), color: emType === o.id ? '#aaffa0' : 'var(--text-md)', borderRadius: '10px', padding: '12px', fontSize: '13px', fontWeight: '600', cursor: 'pointer', fontFamily: 'inherit' }}>{o.label}</button>
                  ))}
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' }}>
                  <div style={{ ...lbl, color: '#999' }}>Approved Users ({approvedList.length})</div>
                  <div style={{ display: 'flex', gap: '12px', alignItems: 'center' }}>
                    <span style={{ fontSize: '11px', color: '#666' }}>{emSelected.size} selected</span>
                    <button onClick={() => setEmSelected(new Set(bcastList.map(u => u.id)))} style={{ background: 'transparent', border: 'none', color: '#aaffa0', fontSize: '11px', fontWeight: '600', cursor: 'pointer', fontFamily: 'inherit' }}>Select All</button>
                    {emSelected.size > 0 && <button onClick={() => setEmSelected(new Set())} style={{ background: 'transparent', border: 'none', color: '#666', fontSize: '11px', cursor: 'pointer', fontFamily: 'inherit' }}>Clear</button>}
                  </div>
                </div>
                <input value={emBcastSearch} onChange={e => setEmBcastSearch(e.target.value)} placeholder="Search recipients…" style={{ ...selStyle, width: '100%', marginBottom: '10px' }} />
                <div style={{ maxHeight: '320px', overflowY: 'auto', border: '1px solid #1a1a1a', borderRadius: '10px' }}>
                  {bcastList.length === 0 ? <div style={{ padding: '20px', textAlign: 'center', fontSize: '12px', color: 'var(--text-lo)' }}>No matching users.</div> :
                    bcastList.map(u => {
                      const on = emSelected.has(u.id)
                      return (
                        <label key={u.id} style={{ display: 'flex', alignItems: 'center', gap: '10px', padding: '9px 14px', borderBottom: '1px solid #141414', cursor: 'pointer' }}>
                          <input type="checkbox" checked={on} onChange={() => setEmSelected(prev => { const n = new Set(prev); n.has(u.id) ? n.delete(u.id) : n.add(u.id); return n })} style={{ cursor: 'pointer', width: '14px', height: '14px', accentColor: '#aaffa0' }} />
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <div style={{ fontSize: '13px', fontWeight: '600', color: 'var(--text-hi)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{nameOf(u)}</div>
                            <div style={{ fontSize: '11px', color: 'var(--text-lo)' }}>{u.email || '—'}</div>
                          </div>
                          <span style={{ fontSize: '12px', color: '#666', whiteSpace: 'nowrap' }}>{tcMap.get(u.id) || 0} trades</span>
                        </label>
                      )
                    })}
                </div>
                <button disabled={emSending || emSelected.size === 0} onClick={() => {
                  const ids = [...emSelected]
                  if (!confirm(`Send ${emType === 'approved' ? 'Approved Welcome' : 'Weekly Report'} to ${ids.length} user${ids.length === 1 ? '' : 's'}?`)) return
                  runBroadcast(emType, ids, false)
                }} style={{ marginTop: '16px', width: '100%', background: emSelected.size === 0 ? '#1a1a1a' : '#aaffa0', color: emSelected.size === 0 ? '#666' : '#000', border: 'none', borderRadius: '10px', padding: '13px', fontSize: '14px', fontWeight: '700', cursor: emSending || emSelected.size === 0 ? 'default' : 'pointer', fontFamily: 'inherit', opacity: emSending ? 0.6 : 1 }}>
                  {emSending ? 'Sending…' : `Send to ${emSelected.size} user${emSelected.size === 1 ? '' : 's'}`}
                </button>
              </div>
            )}

            {/* PER-USER */}
            {emTab === 'peruser' && (
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1.2fr', gap: '12px' }} className="chart-grid">
                {/* left: searchable user list */}
                <div style={statCard}>
                  <input value={emUserSearch} onChange={e => setEmUserSearch(e.target.value)} placeholder="Search users…" style={{ ...selStyle, width: '100%', marginBottom: '10px' }} />
                  <div style={{ maxHeight: '460px', overflowY: 'auto', border: '1px solid #1a1a1a', borderRadius: '10px' }}>
                    {userList.length === 0 ? <div style={{ padding: '20px', textAlign: 'center', fontSize: '12px', color: 'var(--text-lo)' }}>No matching users.</div> :
                      userList.map(u => {
                        const on = emUserSel && emUserSel.id === u.id
                        const last = lastByUser.get(u.id)
                        return (
                          <div key={u.id} onClick={() => setEmUserSel(u)} style={{ display: 'flex', alignItems: 'center', gap: '10px', padding: '11px 14px', borderBottom: '1px solid #141414', cursor: 'pointer', background: on ? 'rgba(170,255,160,0.06)' : 'transparent' }}>
                            <div style={{ flex: 1, minWidth: 0 }}>
                              <div style={{ fontSize: '13px', fontWeight: '600', color: on ? '#aaffa0' : 'var(--text-hi)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{nameOf(u)}</div>
                              <div style={{ fontSize: '11px', color: 'var(--text-lo)' }}>{u.email || '—'} · {tcMap.get(u.id) || 0} trades</div>
                            </div>
                            {last && <span style={{ width: '7px', height: '7px', borderRadius: '50%', background: statusColor(last.status), flexShrink: 0 }} title={`last: ${typeLabel(last.email_type)}`} />}
                            <Send size={13} color={on ? '#aaffa0' : '#444'} />
                          </div>
                        )
                      })}
                  </div>
                </div>
                {/* right: selected user detail + timeline + send */}
                <div style={statCard}>
                  {!emUserSel ? <div style={{ padding: '48px 12px', textAlign: 'center', fontSize: '13px', color: 'var(--text-lo)' }}>Select a user to view their email history.</div> : (() => {
                    const u = emUserSel
                    const hist = histFor(u.id)
                    return (<>
                      <div style={{ marginBottom: '3px', fontSize: '17px', fontWeight: '800', color: '#fff' }}>{nameOf(u)}</div>
                      <div style={{ fontSize: '12px', color: 'var(--text-lo)', marginBottom: '16px' }}>{u.email || 'no email on file'}</div>
                      <div style={{ display: 'flex', gap: '8px', marginBottom: '20px' }}>
                        <button disabled={emSending || !u.email} onClick={() => { if (confirm(`Send Approved Welcome to ${nameOf(u)}?`)) runBroadcast('approved', [u.id]) }} style={{ flex: 1, background: '#aaffa0', color: '#000', border: 'none', borderRadius: '9px', padding: '11px', fontSize: '12px', fontWeight: '700', cursor: emSending || !u.email ? 'default' : 'pointer', fontFamily: 'inherit', opacity: emSending || !u.email ? 0.5 : 1 }}>Approved Welcome</button>
                        <button disabled={emSending || !u.email} onClick={() => { if (confirm(`Send Weekly Report to ${nameOf(u)}? (skipped if no trades this week)`)) runBroadcast('weekly', [u.id]) }} style={{ flex: 1, background: '#0a0a0a', color: 'var(--text-hi)', border: '1px solid #1f1f1f', borderRadius: '9px', padding: '11px', fontSize: '12px', fontWeight: '600', cursor: emSending || !u.email ? 'default' : 'pointer', fontFamily: 'inherit', opacity: emSending || !u.email ? 0.5 : 1 }}>Weekly Report</button>
                      </div>
                      <div style={{ ...lbl, color: '#999', marginBottom: '14px' }}>Email history</div>
                      {hist.length === 0 ? <div style={{ fontSize: '12px', color: 'var(--text-lo)', padding: '8px 0' }}>No emails sent to this user yet.</div> : (
                        <div style={{ maxHeight: '360px', overflowY: 'auto' }}>
                          {hist.map((r, i) => (
                            <div key={r.id} style={{ display: 'flex', gap: '12px' }}>
                              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', flexShrink: 0 }}>
                                <div style={{ width: '9px', height: '9px', borderRadius: '50%', background: statusColor(r.status), marginTop: '4px' }} />
                                {i < hist.length - 1 && <div style={{ flex: 1, width: '1.5px', background: '#1a1a1a', marginTop: '3px' }} />}
                              </div>
                              <div style={{ flex: 1, minWidth: 0, paddingBottom: '16px' }}>
                                <div style={{ fontSize: '13px', fontWeight: '600', color: 'var(--text-hi)' }}>{typeLabel(r.email_type)}</div>
                                <div style={{ fontSize: '11px', color: 'var(--text-lo)', marginTop: '2px' }}>{formatDate(r.created_at)} · <span style={{ color: statusColor(r.status), textTransform: 'capitalize' }}>{r.status}</span></div>
                                {(r.opened_at || r.clicked_at) && (
                                  <div style={{ display: 'flex', gap: '12px', marginTop: '5px' }}>
                                    {r.opened_at && <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', fontSize: '11px', color: '#6aa3ff' }}><Eye size={12} /> Opened{r.open_count > 1 ? ` ×${r.open_count}` : ''}</span>}
                                    {r.clicked_at && <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', fontSize: '11px', color: '#b794f6' }}><MousePointerClick size={12} /> Clicked{r.click_count > 1 ? ` ×${r.click_count}` : ''}</span>}
                                  </div>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </>)
                  })()}
                </div>
              </div>
            )}

            {/* LOG */}
            {emTab === 'log' && (
              <div style={statCard}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px', marginBottom: '14px' }}>
                  <div style={{ fontSize: '13px', color: 'var(--text-md)' }}>
                    <span style={{ color: '#aaffa0', fontWeight: '700' }}>{counts.sent}</span> sent · <span style={{ color: '#ffd966', fontWeight: '700' }}>{counts.skipped}</span> skipped · <span style={{ color: '#ff8080', fontWeight: '700' }}>{counts.failed}</span> failed
                  </div>
                  <button onClick={loadEmailLog} style={{ background: 'transparent', border: '1px solid var(--card-border)', color: 'var(--text-md)', borderRadius: '8px', padding: '6px 12px', fontSize: '11px', cursor: 'pointer', fontFamily: 'inherit', display: 'flex', alignItems: 'center', gap: '6px' }}><RefreshCw size={12} /> Refresh</button>
                </div>
                <div style={{ display: 'flex', gap: '8px', marginBottom: '12px', flexWrap: 'wrap' }}>
                  <select value={emLogType} onChange={e => setEmLogType(e.target.value)} style={selStyle}>
                    <option value="all">All types</option><option value="approved">Approved</option><option value="weekly">Weekly</option><option value="daily_journaled">Daily (logged)</option><option value="daily_not_journaled">Daily (no log)</option>
                  </select>
                  <select value={emLogStatus} onChange={e => setEmLogStatus(e.target.value)} style={selStyle}>
                    <option value="all">All status</option><option value="sent">Sent</option><option value="skipped">Skipped</option><option value="failed">Failed</option>
                  </select>
                  <input value={emLogSearch} onChange={e => setEmLogSearch(e.target.value)} placeholder="Search name / email" style={{ ...selStyle, flex: 1, minWidth: '160px' }} />
                </div>
                <div style={{ overflowX: 'auto' }}>
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12px' }}>
                    <thead><tr style={{ borderBottom: '1px solid #1f1f1f' }}>
                      {['Recipient', 'Type', 'Status', 'Opened', 'Clicked', 'Sent By', 'Date'].map(h => <th key={h} style={{ textAlign: 'left', padding: '8px 10px', color: '#666', fontWeight: '600', whiteSpace: 'nowrap' }}>{h}</th>)}
                    </tr></thead>
                    <tbody>
                      {emLogLoading ? <tr><td colSpan={7} style={{ padding: '20px', textAlign: 'center', color: 'var(--text-lo)' }}>Loading…</td></tr> :
                        logFiltered.length === 0 ? <tr><td colSpan={7} style={{ padding: '20px', textAlign: 'center', color: 'var(--text-lo)' }}>No log entries.</td></tr> :
                          logFiltered.slice(0, 300).map(r => {
                            const u = userById.get(r.user_id)
                            return (
                              <tr key={r.id} style={{ borderBottom: '1px solid #141414' }}>
                                <td style={{ padding: '9px 10px' }}><div style={{ color: 'var(--text-hi)', fontWeight: '600' }}>{u ? nameOf(u) : '—'}</div><div style={{ color: 'var(--text-lo)', fontSize: '11px' }}>{r.recipient_email || '—'}</div></td>
                                <td style={{ padding: '9px 10px', color: 'var(--text-md)', whiteSpace: 'nowrap' }}>{typeLabel(r.email_type)}</td>
                                <td style={{ padding: '9px 10px' }}><span style={{ color: statusColor(r.status), fontWeight: '700', textTransform: 'capitalize' }}>{r.status}</span></td>
                                <td style={{ padding: '9px 10px', whiteSpace: 'nowrap' }}>{r.opened_at ? <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', fontSize: '11px', color: '#6aa3ff' }}><Eye size={12} /> {formatDate(r.opened_at)}{r.open_count > 1 ? ` ×${r.open_count}` : ''}</span> : <span style={{ color: '#444' }}>—</span>}</td>
                                <td style={{ padding: '9px 10px', whiteSpace: 'nowrap' }}>{r.clicked_at ? <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', fontSize: '11px', color: '#b794f6' }}><MousePointerClick size={12} /> {formatDate(r.clicked_at)}{r.click_count > 1 ? ` ×${r.click_count}` : ''}</span> : <span style={{ color: '#444' }}>—</span>}</td>
                                <td style={{ padding: '9px 10px', color: 'var(--text-lo)', whiteSpace: 'nowrap' }}>{r.sent_by === 'system' ? 'System' : r.sent_by}</td>
                                <td style={{ padding: '9px 10px', color: 'var(--text-lo)', whiteSpace: 'nowrap' }}>{formatDate(r.created_at)}</td>
                              </tr>
                            )
                          })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        )
      })()}

      {/* ── Email compose modal ── */}
      {emailOpen && createPortal(
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.75)', backdropFilter: 'blur(4px)', WebkitBackdropFilter: 'blur(4px)', zIndex: 1000, display: 'flex', alignItems: 'center', justifyContent: 'center' }} onClick={() => !emailSending && setEmailOpen(false)}>
          <div onClick={e => e.stopPropagation()} style={{ width: '90%', maxWidth: '560px', background: '#0d0d0d', border: '1px solid #1f1f1f', borderRadius: '16px', padding: '28px', boxShadow: '0 32px 100px rgba(0,0,0,0.9)', animation: 'modalIn 0.2s ease both' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '20px' }}>
              <div>
                <div style={{ fontSize: '17px', fontWeight: '800', letterSpacing: '-0.3px', color: '#fff' }}>Email {selected.size} {selected.size === 1 ? 'User' : 'Users'}</div>
                <div style={{ fontSize: '11px', color: '#666', marginTop: '3px' }}>Sent via Resend from your verified domain</div>
              </div>
              <button onClick={() => !emailSending && setEmailOpen(false)} style={{ background: 'transparent', border: 'none', color: '#555', cursor: 'pointer', fontSize: '20px', lineHeight: 1, padding: '4px', minHeight: 'auto' }}>✕</button>
            </div>
            <div style={{ marginBottom: '12px' }}>
              <div style={{ ...lbl, marginBottom: '7px' }}>Subject</div>
              <input value={emailSubj} onChange={e => setEmailSubj(e.target.value)} placeholder="Important update from LIMITLESS…" style={inp} />
            </div>
            <div style={{ marginBottom: '16px' }}>
              <div style={{ ...lbl, marginBottom: '7px' }}>Message</div>
              <textarea value={emailBody} onChange={e => setEmailBody(e.target.value)} placeholder="Write your message — line breaks are preserved." style={{ ...inp, minHeight: '160px', resize: 'vertical', lineHeight: 1.6 }} />
            </div>
            {emailResult && (
              <div style={{ background: emailResult.ok ? 'rgba(170,255,160,0.06)' : 'rgba(255,128,128,0.06)', border: `1px solid ${emailResult.ok ? 'rgba(170,255,160,0.25)' : 'rgba(255,128,128,0.25)'}`, color: emailResult.ok ? '#aaffa0' : '#ff8080', borderRadius: '8px', padding: '10px 14px', fontSize: '12px', marginBottom: '14px' }}>
                {emailResult.text}
              </div>
            )}
            <div style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end' }}>
              <button onClick={() => setEmailOpen(false)} disabled={emailSending} style={{ background: 'transparent', border: '1px solid #2a2a2a', color: 'var(--text-md)', borderRadius: '99px', padding: '9px 18px', fontSize: '12px', cursor: emailSending ? 'wait' : 'pointer', fontFamily: 'inherit' }}>Cancel</button>
              <button onClick={sendEmail} disabled={emailSending || !emailSubj.trim() || !emailBody.trim()} style={{ background: '#fff', color: '#000', border: 'none', borderRadius: '99px', padding: '9px 22px', fontSize: '12px', fontWeight: '700', cursor: emailSending ? 'wait' : 'pointer', fontFamily: 'inherit', display: 'flex', alignItems: 'center', gap: '6px', opacity: (emailSending || !emailSubj.trim() || !emailBody.trim()) ? 0.5 : 1 }}>
                {emailSending ? <><Loader2 size={12} className="spin" /> Sending…</> : <><Mail size={12} /> Send</>}
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}
    </div>
  )
}

// ─── App Shell ────────────────────────────────────────────────
export default function App() {
  const [session,        setSession]        = useState(null)
  const [authLoading,    setAuthLoading]    = useState(true)
  const [passwordRecovery, setPasswordRecovery] = useState(false)
  const [announcement, setAnnouncement] = useState(null) // { text, active }
  // paywall starts on: if the settings ever fail to load, new traders still get the pay screen,
  // never the old wait-for-approval screen
  const [featureFlags, setFeatureFlags] = useState({ monthlyGoalTracker: true, aiChecklist: true, newsCalendar: true, feedSection: true, paywall: true })
  const [demoMode, setDemoModeRaw] = useState(() => localStorage.getItem('limitless_demo_mode') === 'true')
  const setDemoMode = (v) => {
    setDemoModeRaw(v)
    try { localStorage.setItem('limitless_demo_mode', v ? 'true' : 'false') } catch {}
  }
  const [profileLoading, setProfileLoading] = useState(false)
  // Billing: the user's subscription row + whether app_settings (paywall flag) has loaded
  const [subscription,   setSubscription]   = useState(null)
  const [betaFree,       setBetaFree]       = useState(false)
  const [subLoaded,      setSubLoaded]      = useState(false)
  const [flagsLoaded,    setFlagsLoaded]    = useState(false)
  const [tradesLoading,  setTradesLoading]  = useState(true)
  const [profile,        setProfile]        = useState(null)
  const [trades,         setTrades]         = useState([])
  const [page,           setPageRaw]        = useState('dashboard')
  const [showAddTrade,   setShowAddTrade]   = useState(false)
  const [theme,          setTheme]          = useState('white')
  const [colorMode,      setColorMode]      = useState('dark')
  const [glassMode,      setGlassMode]      = useState(() => localStorage.getItem('glass_mode') === 'true')
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false)

  // ── UI v2 preview (visual-only redesign; toggle in Settings → Developer) ──
  const [uiV2, setUiV2Raw] = useState(() => { try { return localStorage.getItem('ui_v2_enabled') === 'true' } catch { return false } })
  const setUiV2 = (v) => {
    setUiV2Raw(v)
    try { localStorage.setItem('ui_v2_enabled', v ? 'true' : 'false') } catch {}
  }
  // The flag lives on <html> so scoped CSS also reaches portaled modals/toasts
  useEffect(() => {
    document.documentElement.setAttribute('data-uiv2', uiV2 ? 'true' : 'false')
  }, [uiV2])

  // v2 page transition: fade the old page out for 150ms, then swap (v1 swaps instantly)
  const pageRef   = useRef('dashboard')
  const pageTimer = useRef(null)
  pageRef.current = page
  const setPage = (id) => {
    if (document.documentElement.getAttribute('data-uiv2') !== 'true') { setPageRaw(id); return }
    if (pageRef.current === id && !pageTimer.current) return
    if (pageTimer.current) clearTimeout(pageTimer.current)
    document.documentElement.setAttribute('data-pageout', 'true')
    pageTimer.current = setTimeout(() => {
      pageTimer.current = null
      setPageRaw(id)
      document.documentElement.removeAttribute('data-pageout')
    }, 150)
  }
  useEffect(() => () => { if (pageTimer.current) clearTimeout(pageTimer.current) }, [])

  // v2 sidebar: measured position of the active nav item for the sliding pill
  const navRefs = useRef({})
  const [navPill, setNavPill] = useState(null)
  useEffect(() => {
    if (!uiV2) { setNavPill(null); return }
    const el = navRefs.current[page]
    if (el) setNavPill({ top: el.offsetTop, height: el.offsetHeight })
    else setNavPill(null)
  }, [uiV2, page, featureFlags.newsCalendar, session])

  // ── Admin "View as user" (read-only impersonation) ──
  const [viewUser,    setViewUser]    = useState(null)        // merged profile of the user being viewed, or null
  const [viewTrades,  setViewTrades]  = useState([])
  const [viewLoading, setViewLoading] = useState(false)
  const [viewTab,     setViewTab]     = useState('dashboard') // 'dashboard' | 'trades' | 'plan'

  const enterViewAs = async (u) => {
    if (!isAnyAdmin(session?.user?.email)) return // hard gate
    setViewUser(u); setViewTab('dashboard'); setViewTrades([]); setViewLoading(true)
    try {
      const [tradesRes, profRes] = await Promise.all([
        supabase.from('trades').select('*').eq('user_id', u.id).order('trade_date', { ascending: false }),
        supabase.from('profiles').select('*').eq('id', u.id).maybeSingle(),
      ])
      setViewTrades(tradesRes.data || [])
      if (profRes.data) setViewUser((prev) => ({ ...(prev || {}), ...profRes.data, email: prev?.email }))
    } catch (e) { console.error('view-as load failed:', e) }
    finally { setViewLoading(false) }
  }
  const exitViewAs = () => { setViewUser(null); setViewTrades([]); setViewLoading(false) }

  // Boot loader (index.html): each final screen renders <BootDone />, which
  // fades it once that screen has painted, so there is one loader, not three.

  // ── Auth init ──
  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }) => {
      setSession(session)
      setAuthLoading(false)
      if (session) {
        loadProfile(session)
        loadTrades(session)
        loadSubscription(session)
      }
    })

    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'PASSWORD_RECOVERY') {
        setPasswordRecovery(true)
        setSession(session)
        setAuthLoading(false)
        return
      }
      setSession(session)
      if (!session) {
        setProfile(null)
        setTrades([])
        setSubscription(null)
        setSubLoaded(false)
        setPage('dashboard')
      }
    })

    return () => subscription.unsubscribe()
  }, [])

  // ── Admin access (URL /admin + Ctrl+Shift+A shortcut) ──
  useEffect(() => {
    if (typeof window !== 'undefined' && window.location.pathname === '/admin') {
      setPage('admin')
    }
    const onKey = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.key === 'A' || e.key === 'a')) {
        e.preventDefault()
        setPage('admin')
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // ── App-wide announcement banner ──
  useEffect(() => {
    let cancelled = false
    const load = async () => {
      try {
        const { data, error } = await supabase.from('app_settings').select('*').eq('id', 1).maybeSingle()
        if (cancelled || error || !data) return
        setAnnouncement({ text: data.announcement_text || '', active: !!data.announcement_active })
        if (data.feature_flags && typeof data.feature_flags === 'object') {
          setFeatureFlags(prev => ({ ...prev, ...data.feature_flags }))
        }
      } catch {}
      finally { if (!cancelled) setFlagsLoaded(true) }
    }
    load()
    const t = setInterval(load, 60_000)
    return () => { cancelled = true; clearInterval(t) }
  }, [])

  const loadProfile = async (sess) => {
    setProfileLoading(true)
    // Apply any pending invite stored from email-confirm signup
    let pendingInvite = null
    try { pendingInvite = localStorage.getItem('pending_invite') } catch {}

    let { data } = await supabase.from('profiles').select('*').eq('id', sess.user.id).single()
    if (!data) {
      const { data: created } = await supabase.from('profiles').upsert({ id: sess.user.id }, { onConflict: 'id' }).select().single()
      data = created || { id: sess.user.id, username: '', market_focus: '', theme: 'white' }
    }

    if (pendingInvite && data && data.status !== 'approved') {
      try {
        if (await claimInvite(pendingInvite, sess.user.id)) data = { ...data, status: 'approved' }
      } catch {}
      try { localStorage.removeItem('pending_invite') } catch {}
    }

    // Beta-closed: a signup that needed email confirmation lands on the waitlist
    // the first time it logs in (mirrors the deferred-invite handling above).
    // Only touches brand-new / pending profiles — never an approved user.
    let pendingWaitlist = null
    try { pendingWaitlist = localStorage.getItem('pending_waitlist') } catch {}
    if (pendingWaitlist) {
      if (data && (!data.status || data.status === 'pending')) {
        try {
          await supabase.from('profiles').update({ status: 'waitlist' }).eq('id', sess.user.id)
          data = { ...data, status: 'waitlist' }
        } catch {}
      }
      try { localStorage.removeItem('pending_waitlist') } catch {}
    }

    setProfile(data)
    if (data.theme)      setTheme(data.theme)
    if (data.color_mode) setColorMode(data.color_mode)
    setProfileLoading(false)
  }

  const loadSubscription = async (sess) => {
    const [sub, beta] = await Promise.all([fetchSubscription(sess.user.id), fetchBetaAccess(sess.user.id)])
    setSubscription(sub)
    setBetaFree(beta)
    setSubLoaded(true)
  }

  // Back from Stripe Checkout / the billing portal: pull the latest state now
  // instead of waiting for the webhook, then clean the URL.
  useEffect(() => {
    if (!session) return
    let flag = null
    try { flag = new URLSearchParams(window.location.search).get('billing') } catch { /* no URL */ }
    if (!flag) return
    try {
      const url = new URL(window.location.href)
      url.searchParams.delete('billing')
      url.searchParams.delete('session_id')
      window.history.replaceState(null, '', url.pathname + url.search + url.hash)
    } catch { /* URL cleanup is cosmetic */ }
    if (flag === 'cancel') { toast('Checkout canceled. You were not charged.'); return }
    let tries = 0
    const pull = async () => {
      tries += 1
      try {
        const sub = await syncSubscription()
        if (sub) { setSubscription(sub); setSubLoaded(true) }
        if (flag === 'success') {
          if (hasPaidAccess(sub)) toast.success('Welcome to LIMITLESS Lite. You are all set.')
          else if (tries < 4) setTimeout(pull, 2500)
        }
      } catch { if (tries < 4) setTimeout(pull, 2500) }
    }
    pull()
  }, [session])

  // Came from the site's "Start for $15": go straight to Stripe Checkout once
  // signed in, unless they already pay (or are back from Stripe right now).
  useEffect(() => {
    if (!session || !subLoaded) return
    let back = null
    try { back = new URLSearchParams(window.location.search).get('billing') } catch { /* no URL */ }
    if (back) return
    const plan = takePendingPlan()
    if (!plan || hasPaidAccess(subscription)) return
    toast('Opening secure checkout…')
    startCheckout(plan).catch((e) => {
      // Before Stripe goes live the server answers "payments open soon": let them in free.
      if (/open soon/i.test(e.message || '')) toast.success('You\'re in. Your journal is free until payments open.', { duration: 6000 })
      else toast.error(e.message || 'Could not open checkout.')
    })
  }, [session, subLoaded]) // eslint-disable-line react-hooks/exhaustive-deps

  const loadTrades = async (sess) => {
    setTradesLoading(true)
    const { data } = await supabase
      .from('trades')
      .select('*')
      .eq('user_id', sess.user.id)
      .order('trade_date', { ascending: false })
    setTrades(data || [])
    setTradesLoading(false)
  }

  const handleSetTheme = async (t) => {
    setTheme(t)
    if (session) {
      await supabase.from('profiles').update({ theme: t }).eq('id', session.user.id)
    }
  }


  const handleAuth = (sess) => {
    setSession(sess)
    loadProfile(sess)
    loadTrades(sess)
    loadSubscription(sess)
  }

  const logout = async () => {
    await supabase.auth.signOut()
  }

  const goAddTrade = () => {
    if (demoMode) return // silently ignore in demo mode
    setShowAddTrade(true)
  }

  const nav = [
    { id: 'dashboard', Icon: LayoutDashboard, label: 'Dashboard'    },
    { id: 'trades',    Icon: BookOpen,        label: 'Trade Log'    },
    { id: 'plan',      Icon: ClipboardList,   label: 'Trading Plan' },
    ...(featureFlags.newsCalendar ? [{ id: 'news', Icon: CalendarDays, label: 'News' }] : []),
    { id: 'billing',   Icon: CreditCard,      label: 'Subscription' },
    { id: 'settings',  Icon: Settings2,       label: 'Settings'     },
  ]

  // Sidebar user card values
  // Demo mode swaps trade data only — profile, name, and trading plan stay real.
  const effectiveTrades = demoMode ? DEMO_TRADES : trades
  const displayName  = profile?.username      || session?.user?.email?.split('@')[0] || 'User'
  const marketFocus  = profile?.market_focus  || 'Trader'
  const initials     = displayName.slice(0, 2).toUpperCase()

  // ── Loading ──
  if (authLoading) {
    return <BootLoader />
  }

  // ── Password recovery gate (takes priority — comes from email link) ──
  if (passwordRecovery) {
    return <SetNewPasswordPage onDone={() => {
      setPasswordRecovery(false)
      // Strip recovery hash from URL and navigate to dashboard
      try { window.history.replaceState(null, '', window.location.pathname) } catch {}
      if (session) loadProfile(session)
      setPage('dashboard')
    }} />
  }

  // ── Auth gate ──
  if (!session) {
    return <AuthPage onAuth={handleAuth} />
  }

  // ── Profile loading (also waits for the subscription row and the paywall
  // flag, so a locked-out user never sees the app flash before the paywall) ──
  if (profileLoading || !profile || !subLoaded || !flagsLoaded) {
    return <BootLoader />
  }

  // ── Banned gate (admins still get access) ──
  if (profile.status === 'banned' && !isAnyAdmin(session?.user?.email)) {
    return <><LiveBeacon page="banned" uid={session?.user?.id} /><BannedScreen onLogout={logout} /></>
  }

  // ── Paywall gate ──
  // When the paywall flag is on (Admin -> Feature Flags) everyone needs an
  // active subscription; admins are exempt. Paying replaces manual approval,
  // so pending / waitlist users go straight to the paywall instead.
  const paywallOn = !!featureFlags.paywall
  const isAdminUser = isAnyAdmin(session?.user?.email)
  if (paywallOn && !isAdminUser && !betaFree && !hasPaidAccess(subscription)) {
    return (
      <>
      <LiveBeacon page="pay" uid={session?.user?.id} />
      <PaywallScreen
        subscription={subscription}
        tradeCount={trades.length}
        onLogout={logout}
        onSynced={(s) => setSubscription(s)}
        background={<><BootDone /><AuroraBackground /></>}
        css={ANIM_CSS}
      />
      </>
    )
  }

  if (!paywallOn || isAdminUser) {
    // ── Waitlist gate (beta closed — admins still get access) ──
    if (profile.status === 'waitlist' && !isAdminUser) {
      return <><LiveBeacon page="waiting" uid={session?.user?.id} /><WaitlistScreen onLogout={logout} /></>
    }

    // ── Approval gate ──
    if (profile.status !== 'approved') {
      return <><LiveBeacon page="waiting" uid={session?.user?.id} /><PendingScreen onLogout={logout} /></>
    }
  }

  // ── New journal (v3) ──
  // Every approved trader gets the glass journal. The classic layout below only
  // renders for an admin's read only "view as user" overlay.
  if (!viewUser) {
    const renderLegacy = (r) => (
      <div data-mode={colorMode} data-glass={glassMode ? 'true' : 'false'} style={{ color: 'var(--text-hi)', fontFamily: "'Inter', -apple-system, BlinkMacSystemFont, sans-serif", textAlign: 'left', minWidth: 0 }}>
        <style dangerouslySetInnerHTML={{ __html: ANIM_CSS }} />
        {r === 'plan' && <TradingPlan flags={featureFlags} />}
        {r === 'network' && (
          <Suspense fallback={<ChunkFallback label="Loading the Network…" />}>
            <NetworkPage session={session} setPage={(pg) => { window.location.hash = pg }} profile={profile} />
          </Suspense>
        )}
        {r === 'admin' && isAdminUser && <AdminPanel session={session} setPage={(pg) => { window.location.hash = pg }} onViewUser={enterViewAs} />}
        {r === 'tos' && isSuperAdmin(session?.user?.email) && (
          <Suspense fallback={<ChunkFallback label="Loading TOS…" />}>
            <TOSPage session={session} />
          </Suspense>
        )}
        {r === 'copy' && isSuperAdmin(session?.user?.email) && (
          <Suspense fallback={<ChunkFallback label="Loading TradeSync…" />}>
            <CopyTraderPage session={session} journalTrades={trades} />
          </Suspense>
        )}
      </div>
    )
    return (
      <Suspense fallback={<BootLoader />}>
        <V3App
          session={session}
          profile={profile}
          setProfile={setProfile}
          trades={trades}
          tradesLoading={tradesLoading}
          setTrades={setTrades}
          subscription={subscription}
          setSubscription={setSubscription}
          betaFree={betaFree}
          featureFlags={featureFlags}
          isAdmin={isAdminUser}
          isSuperAdmin={isSuperAdmin(session?.user?.email)}
          paywallOn={paywallOn}
          logout={logout}
          uploadImages={uploadImages}
          renderLegacy={renderLegacy}
          onViewUser={enterViewAs}
        />
      </Suspense>
    )
  }

  // ── Main app ──
  return (
    <UIV2Context.Provider value={uiV2}>
    <div
      data-mode={colorMode}
      data-glass={glassMode ? 'true' : 'false'}
      style={{
        display: 'flex',
        height: '100%',
        width: '100%',
        maxWidth: '100vw',
        margin: 0,
        padding: 0,
        background: 'var(--bg)',
        color: 'var(--text-hi)',
        fontFamily: "'Inter', -apple-system, BlinkMacSystemFont, sans-serif",
        overflow: 'hidden',
        overflowX: 'hidden',
        position: 'relative',
      }}>
      <style dangerouslySetInnerHTML={{ __html: ANIM_CSS }} />

      <Toaster
        position="top-right"
        toastOptions={{
          style: uiV2
            ? { background: 'rgba(13,13,13,0.88)', color: '#eee', border: '1px solid rgba(255,255,255,0.08)', backdropFilter: 'blur(12px)', WebkitBackdropFilter: 'blur(12px)', boxShadow: '0 8px 30px rgba(0,0,0,0.5)', fontSize: '13px', fontFamily: "'Inter', sans-serif" }
            : { background: '#0d0d0d', color: '#eee', border: '1px solid #1f1f1f', fontSize: '13px', fontFamily: "'Inter', sans-serif" },
          success: {
            iconTheme: { primary: '#aaffa0', secondary: '#000' },
            ...(uiV2 ? { style: { border: '1px solid rgba(74,222,128,0.35)', boxShadow: '0 0 0 1px rgba(74,222,128,0.08), 0 8px 30px rgba(74,222,128,0.16)' } } : {}),
          },
          error:   { iconTheme: { primary: '#ff8080', secondary: '#000' }, duration: 5000 },
        }}
      />

      <BootDone />
      <AuroraBackground theme={theme} />

      {/* ── Sidebar ── */}
      <aside className="app-sidebar" style={{
        width: '230px',
        minWidth: '230px',
        flexShrink: 0,
        background: 'linear-gradient(180deg, #08080A 0%, #060607 100%)',
        borderRight: '1px solid rgba(255,255,255,0.06)',
        padding: '24px 14px',
        display: 'flex',
        flexDirection: 'column',
        gap: '3px',
        position: 'sticky',
        top: 0,
        height: '100%',
        zIndex: 2,
      }}>
        {/* Logo — crown at natural size, stacked above the wordmark (original layout) */}
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '5px', marginBottom: '16px' }}>
          <img src="/logo2.png" alt="logo" style={{ height: '28px', width: 'auto', display: 'block' }} />
          <div style={{ fontSize: '13px', fontWeight: '700', letterSpacing: '0.22em', color: '#fff', lineHeight: 1.2 }}>
            LIMITLESS
          </div>
          <div style={{ fontSize: '8.5px', color: '#46464D', letterSpacing: '0.3em', textTransform: 'uppercase', fontWeight: '600' }}>
            Trading Journal
          </div>
        </div>

        {/* Add Trade button */}
        <button
          onClick={goAddTrade}
          onMouseEnter={e => { e.currentTarget.style.transform = 'translateY(-1px)'; e.currentTarget.style.boxShadow = '0 8px 24px rgba(255,255,255,0.08)' }}
          onMouseLeave={e => { e.currentTarget.style.transform = 'none'; e.currentTarget.style.boxShadow = 'none' }}
          style={{ background: '#ffffff', color: '#0A0A0B', border: 'none', cursor: 'pointer', fontFamily: 'inherit', fontWeight: 600, width: '100%', marginBottom: '14px', padding: '11px', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px', borderRadius: '10px', fontSize: '13px', transition: 'all 0.15s ease' }}
        >
          <Plus size={16} />
          Add Trade
        </button>

        {/* v2: sliding pill behind the active nav item */}
        {uiV2 && navPill && (
          <span aria-hidden="true" style={{ position: 'absolute', left: '14px', right: '14px', top: navPill.top + 'px', height: navPill.height + 'px', borderRadius: '10px', background: 'rgba(255,255,255,0.05)', border: '1px solid rgba(255,255,255,0.08)', boxShadow: '0 4px 16px rgba(0,0,0,0.35)', transition: 'top 0.28s cubic-bezier(0.22,1,0.36,1), height 0.28s cubic-bezier(0.22,1,0.36,1)', pointerEvents: 'none' }} />
        )}

        {/* Nav */}
        {nav.map(n => {
          const active = page === n.id
          return (
            <button
              key={n.id}
              ref={el => { navRefs.current[n.id] = el }}
              className="v2nav"
              onClick={() => setPage(n.id)}
              onMouseEnter={e => { if (page !== n.id) { e.currentTarget.style.background = 'rgba(255,255,255,0.03)'; e.currentTarget.style.color = '#fff' } }}
              onMouseLeave={e => { if (page !== n.id) { e.currentTarget.style.background = 'transparent'; e.currentTarget.style.color = '#6E6E76' } }}
              style={{
                position: 'relative',
                background: active && !uiV2 ? 'rgba(255,255,255,0.04)' : 'transparent',
                border: active && !uiV2 ? '1px solid rgba(255,255,255,0.06)' : '1px solid transparent',
                color: active ? '#fff' : '#6E6E76',
                borderRadius: '10px',
                padding: '10px 12px',
                cursor: 'pointer',
                textAlign: 'left',
                fontSize: '14px',
                display: 'flex',
                alignItems: 'center',
                gap: '11px',
                width: '100%',
                fontFamily: 'inherit',
                fontWeight: 500,
                transition: 'all 0.15s ease',
              }}
            >
              {active && <span style={{ position: 'absolute', left: '-14px', top: '50%', transform: 'translateY(-50%)', width: '2px', height: '18px', background: '#4ADE80', borderRadius: '2px' }} />}
              <n.Icon size={17} style={{ opacity: 0.85, flexShrink: 0 }} />
              {n.label}
            </button>
          )
        })}

        {/* SYSTEMS — section label for the private admin group */}
        {isSuperAdmin(session?.user?.email) && (
          <div style={{ fontSize: '9.5px', letterSpacing: '0.22em', color: '#46464D', textTransform: 'uppercase', padding: '14px 12px 8px', fontWeight: 600 }}>
            Systems
          </div>
        )}

        {/* TOS — private system, admin only, gold accent */}
        {isSuperAdmin(session?.user?.email) && (
          <button
            ref={el => { navRefs.current.tos = el }}
            className="v2nav"
            onClick={() => setPage('tos')}
            onMouseEnter={e => { if (page !== 'tos') e.currentTarget.style.background = 'rgba(212,175,55,0.05)' }}
            onMouseLeave={e => { if (page !== 'tos') e.currentTarget.style.background = 'transparent' }}
            style={{
              position: 'relative',
              background: page === 'tos' && !uiV2 ? 'rgba(255,255,255,0.04)' : 'transparent',
              border: page === 'tos' && !uiV2 ? '1px solid rgba(255,255,255,0.06)' : '1px solid transparent',
              color: '#D4AF37',
              borderRadius: '10px',
              padding: '10px 12px',
              cursor: 'pointer',
              textAlign: 'left',
              fontSize: '14px',
              display: 'flex',
              alignItems: 'center',
              gap: '11px',
              width: '100%',
              fontFamily: 'inherit',
              fontWeight: 500,
              transition: 'all 0.15s ease',
            }}
          >
            {page === 'tos' && <span style={{ position: 'absolute', left: '-14px', top: '50%', transform: 'translateY(-50%)', width: '2px', height: '18px', background: '#4ADE80', borderRadius: '2px' }} />}
            <Brain size={17} style={{ opacity: 0.85, flexShrink: 0 }} />
            TOS
            <span style={{
              marginLeft: 'auto',
              fontSize: '8.5px',
              background: 'rgba(212,175,55,0.12)',
              color: '#D4AF37',
              padding: '3px 7px',
              borderRadius: '6px',
              fontWeight: 700,
              letterSpacing: '0.05em',
            }}>SYS</span>
          </button>
        )}

        {/* TRADESYNC — private module, admin only, cyan accent */}
        {isSuperAdmin(session?.user?.email) && (
          <button
            ref={el => { navRefs.current.copy = el }}
            className="v2nav"
            onClick={() => setPage('copy')}
            onMouseEnter={e => { if (page !== 'copy') e.currentTarget.style.background = 'rgba(34,211,238,0.05)' }}
            onMouseLeave={e => { if (page !== 'copy') e.currentTarget.style.background = 'transparent' }}
            style={{
              position: 'relative',
              background: page === 'copy' && !uiV2 ? 'rgba(255,255,255,0.04)' : 'transparent',
              border: page === 'copy' && !uiV2 ? '1px solid rgba(255,255,255,0.06)' : '1px solid transparent',
              color: '#22D3EE',
              borderRadius: '10px',
              padding: '10px 12px',
              cursor: 'pointer',
              textAlign: 'left',
              fontSize: '14px',
              display: 'flex',
              alignItems: 'center',
              gap: '11px',
              width: '100%',
              fontFamily: 'inherit',
              fontWeight: 500,
              transition: 'all 0.15s ease',
            }}
          >
            {page === 'copy' && <span style={{ position: 'absolute', left: '-14px', top: '50%', transform: 'translateY(-50%)', width: '2px', height: '18px', background: '#4ADE80', borderRadius: '2px' }} />}
            <RefreshCw size={17} style={{ opacity: 0.85, flexShrink: 0 }} />
            SYNC
            <span style={{
              marginLeft: 'auto',
              fontSize: '8.5px',
              background: 'rgba(34,211,238,0.12)',
              color: '#22D3EE',
              padding: '3px 7px',
              borderRadius: '6px',
              fontWeight: 700,
              letterSpacing: '0.05em',
            }}>NEW</span>
          </button>
        )}

        {/* Network — admin only, accent purple, NEW badge */}
        {isSuperAdmin(session?.user?.email) && (
          <button
            ref={el => { navRefs.current.network = el }}
            className="v2nav"
            onClick={() => setPage('network')}
            onMouseEnter={e => { if (page !== 'network') e.currentTarget.style.background = 'rgba(168,85,247,0.06)' }}
            onMouseLeave={e => { if (page !== 'network') e.currentTarget.style.background = 'transparent' }}
            style={{
              position: 'relative',
              background: page === 'network' && !uiV2 ? 'rgba(255,255,255,0.04)' : 'transparent',
              border: page === 'network' && !uiV2 ? '1px solid rgba(255,255,255,0.06)' : '1px solid transparent',
              color: '#C084FC',
              borderRadius: '10px',
              padding: '10px 12px',
              cursor: 'pointer',
              textAlign: 'left',
              fontSize: '14px',
              display: 'flex',
              alignItems: 'center',
              gap: '11px',
              width: '100%',
              fontFamily: 'inherit',
              fontWeight: 500,
              transition: 'all 0.15s ease',
            }}
          >
            {page === 'network' && <span style={{ position: 'absolute', left: '-14px', top: '50%', transform: 'translateY(-50%)', width: '2px', height: '18px', background: '#4ADE80', borderRadius: '2px' }} />}
            <Globe size={17} style={{ opacity: 0.85, flexShrink: 0 }} />
            Network
            <span style={{
              marginLeft: 'auto',
              fontSize: '8.5px',
              background: 'rgba(168,85,247,0.14)',
              color: '#C084FC',
              padding: '3px 7px',
              borderRadius: '6px',
              fontWeight: 700,
              letterSpacing: '0.05em',
            }}>NEW</span>
          </button>
        )}

        {/* User footer — pinned to bottom */}
        <div style={{ marginTop: 'auto', borderTop: '1px solid rgba(255,255,255,0.06)', paddingTop: '14px' }}>
          <div className="v2profile" style={{ display: 'flex', alignItems: 'center', gap: '10px', padding: '0 2px' }}>
            <div style={{ width: '32px', height: '32px', borderRadius: '50%', background: 'linear-gradient(135deg, #2A2A30, #16161A)', border: '1px solid rgba(255,255,255,0.10)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '10px', fontWeight: '600', flexShrink: 0, color: '#6E6E76' }}>
              {initials}
            </div>
            <div style={{ minWidth: 0, flex: 1 }}>
              <div style={{ fontWeight: '600', fontSize: '12.5px', color: '#ccc', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{displayName}</div>
              <div style={{ color: '#46464D', fontSize: '10px', marginTop: '1px' }}>{marketFocus}</div>
            </div>
            <button
              onClick={logout}
              title="Log out"
              onMouseEnter={e => { e.currentTarget.style.color = '#fff' }}
              onMouseLeave={e => { e.currentTarget.style.color = '#46464D' }}
              style={{ background: 'transparent', border: 'none', color: '#46464D', cursor: 'pointer', fontFamily: 'inherit', padding: '6px', display: 'flex', alignItems: 'center', flexShrink: 0, transition: 'color 0.15s ease' }}
            >
              <LogOut size={14} />
            </button>
          </div>

          {/* Hidden admin link — visible to super + co-admins */}
          {isAnyAdmin(session?.user?.email) && (
            <button
              onClick={() => setPage('admin')}
              style={{
                marginTop: '8px', width: '100%',
                background: 'transparent', border: 'none',
                color: page === 'admin' ? '#aaffa0' : '#46464D',
                fontSize: '9px', letterSpacing: '0.2em', textTransform: 'uppercase',
                cursor: 'pointer', fontFamily: 'inherit', padding: '4px',
                transition: 'color 0.15s ease',
              }}
              onMouseEnter={e => { e.currentTarget.style.color = '#aaffa0' }}
              onMouseLeave={e => { e.currentTarget.style.color = page === 'admin' ? '#aaffa0' : '#46464D' }}
            >
              · admin ·
            </button>
          )}
        </div>
      </aside>

      {/* ── Mobile top header (hidden on desktop via CSS) ── */}
      <div className="mobile-header">
        <button
          onClick={() => setMobileSidebarOpen(true)}
          style={{ background: 'transparent', border: 'none', color: '#fff', fontSize: '22px', cursor: 'pointer', padding: '4px', lineHeight: 1, display: 'flex', alignItems: 'center', minHeight: '44px' }}
        >☰</button>
        <div style={{ position: 'absolute', left: '50%', transform: 'translateX(-50%)', textAlign: 'center' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '7px', justifyContent: 'center' }}>
            <img src="/logo2.png" alt="logo" style={{ height: '22px', width: 'auto', display: 'block', flexShrink: 0 }} onError={e => { e.target.style.display = 'none' }} />
            <span style={{ fontSize: '14px', fontWeight: '700', letterSpacing: '0.15em', color: '#fff', lineHeight: 1 }}>LIMITLESS</span>
          </div>
          <div style={{ fontSize: '9px', color: '#555', letterSpacing: '0.2em', textTransform: 'uppercase', marginTop: '2px' }}>Trading Journal</div>
        </div>
        <button
          onClick={goAddTrade}
          style={{ background: 'rgba(255,255,255,0.08)', border: '1px solid #333', borderRadius: '99px', color: '#fff', fontSize: '12px', padding: '6px 14px', cursor: 'pointer', fontFamily: 'inherit', minHeight: '36px', whiteSpace: 'nowrap' }}
        >+ Add</button>
      </div>

      {/* ── Main content ── */}
      <main style={{ flex: 1, overflowY: 'auto', overflowX: 'hidden', display: 'flex', flexDirection: 'column', position: 'relative', zIndex: 1, minWidth: 0 }}>
        {announcement?.active && announcement.text && (
          <div style={{
            background: 'linear-gradient(90deg, rgba(170,255,160,0.10), rgba(170,255,160,0.04))',
            borderBottom: '1px solid rgba(170,255,160,0.2)',
            color: '#aaffa0', fontSize: '13px', fontWeight: '500',
            padding: '10px 24px', textAlign: 'center',
            letterSpacing: '0.01em', flexShrink: 0,
          }}>
            {announcement.text}
          </div>
        )}
        {page === 'dashboard'   && <Dashboard trades={effectiveTrades} onAddTrade={goAddTrade} loading={demoMode ? false : tradesLoading} profile={profile} flags={featureFlags} />}
        {page === 'trades'      && (
          <Trades
            trades={effectiveTrades}
            session={session}
            onTradeAdded={t => setTrades(prev => [t, ...prev])}
            onTradeDeleted={id => setTrades(prev => prev.filter(t => t.id !== id))}
            onTradeUpdated={updated => setTrades(prev => prev.map(t => t.id === updated.id ? updated : t))}
            onAddTrade={goAddTrade}
            loading={demoMode ? false : tradesLoading}
            demoMode={demoMode}
          />
        )}
        {page === 'news' && featureFlags.newsCalendar && <NewsCalendar />}
        {page === 'network'     && (
          <Suspense fallback={<ChunkFallback label="Loading the Network…" />}>
            <NetworkPage session={session} setPage={setPage} profile={profile} />
          </Suspense>
        )}
        {page === 'tos'         && isSuperAdmin(session?.user?.email) && (
          <Suspense fallback={<ChunkFallback label="Loading TOS…" />}>
            <TOSPage session={session} />
          </Suspense>
        )}
        {page === 'copy'        && isSuperAdmin(session?.user?.email) && (
          <Suspense fallback={<ChunkFallback label="Loading TradeSync…" />}>
            <CopyTraderPage session={session} journalTrades={effectiveTrades} />
          </Suspense>
        )}
        {page === 'plan'        && <TradingPlan flags={featureFlags} />}
        {page === 'settings'    && <Settings theme={theme} setTheme={handleSetTheme} session={session} profile={profile} setProfile={setProfile} glassMode={glassMode} setGlassMode={v => { setGlassMode(v); localStorage.setItem('glass_mode', v) }} onLogout={logout} trades={effectiveTrades} demoMode={demoMode} setDemoMode={setDemoMode} setTrades={setTrades} setPage={setPage} uiV2={uiV2} setUiV2={setUiV2} />}
        {page === 'billing'     && <SubscriptionPage subscription={subscription} onSynced={setSubscription} isAdmin={isAdminUser} paywallOn={paywallOn} />}
        {page === 'admin'       && <AdminPanel session={session} setPage={setPage} onViewUser={enterViewAs} />}
      </main>

      <AddTradeModal
        open={showAddTrade}
        onClose={() => setShowAddTrade(false)}
        session={session}
        onTradeAdded={t => setTrades(prev => [t, ...prev])}
      />

      {/* ── Admin "View as user" read-only overlay ── */}
      {viewUser && isAnyAdmin(session?.user?.email) && createPortal(
        <div style={{ position: 'fixed', inset: 0, zIndex: 1100, background: 'var(--bg, #000)', display: 'flex', flexDirection: 'column' }}>
          <div style={{ flexShrink: 0, background: 'linear-gradient(90deg, rgba(255,193,7,0.16), rgba(255,193,7,0.05))', borderBottom: '1px solid rgba(255,193,7,0.35)', padding: '12px 20px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0 }}>
              <Eye size={16} color="#ffc107" />
              <div style={{ fontSize: '13px', fontWeight: '700', color: '#ffc107', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                Viewing {[viewUser.first_name, viewUser.last_name].filter(Boolean).join(' ') || viewUser.username || viewUser.email || 'user'}'s dashboard
                <span style={{ color: 'rgba(255,193,7,0.65)', fontWeight: 500 }}> — Read Only</span>
              </div>
            </div>
            <button onClick={exitViewAs} style={{ background: '#ffc107', color: '#000', border: 'none', borderRadius: '8px', padding: '7px 16px', fontSize: '12px', fontWeight: '700', cursor: 'pointer', fontFamily: 'inherit', display: 'flex', alignItems: 'center', gap: '6px', flexShrink: 0 }}><X size={13} /> Exit View</button>
          </div>
          <div style={{ flexShrink: 0, display: 'flex', gap: '4px', padding: '10px 20px 0', borderBottom: '1px solid var(--divider)', overflowX: 'auto', background: 'var(--bg, #000)' }}>
            {[{ id: 'dashboard', label: 'Dashboard' }, { id: 'trades', label: 'Trade Log' }, { id: 'plan', label: 'Trading Plan' }].map(t => (
              <button key={t.id} onClick={() => setViewTab(t.id)} style={{ background: 'transparent', border: 'none', borderBottom: viewTab === t.id ? '2px solid #ffc107' : '2px solid transparent', color: viewTab === t.id ? 'var(--text-hi)' : 'var(--text-md)', fontSize: '13px', fontWeight: viewTab === t.id ? '700' : '500', padding: '10px 14px', cursor: 'pointer', fontFamily: 'inherit', marginBottom: '-1px', whiteSpace: 'nowrap' }}>{t.label}</button>
            ))}
          </div>
          <div style={{ flex: 1, overflowY: 'auto', overflowX: 'hidden', minWidth: 0, display: 'flex', flexDirection: 'column' }}>
            {viewTab === 'dashboard' && <Dashboard trades={viewTrades} onAddTrade={() => {}} loading={viewLoading} profile={viewUser} flags={featureFlags} />}
            {viewTab === 'trades' && <Trades trades={viewTrades} session={session} onTradeAdded={() => {}} onTradeDeleted={() => {}} onTradeUpdated={() => {}} onAddTrade={() => {}} loading={viewLoading} readOnly />}
            {viewTab === 'plan' && (
              <div style={{ maxWidth: '620px', margin: '48px auto', padding: '0 24px', textAlign: 'center' }}>
                <div style={{ fontSize: '15px', fontWeight: '700', color: 'var(--text-hi)', marginBottom: '10px' }}>Trading Plan isn't available for review</div>
                <div style={{ fontSize: '13px', color: 'var(--text-lo)', lineHeight: 1.7 }}>Each trader's plan, checklist and rules are stored locally in their own browser (they're never synced to the server), so they can't be viewed from here. Their logged trades and full analytics are on the Dashboard and Trade Log tabs.</div>
              </div>
            )}
          </div>
        </div>,
        document.body
      )}

      {/* ── Mobile slide-in sidebar — always in DOM, CSS transition for smooth open/close ── */}
      {createPortal(
        <>
          {/* Overlay — fades in/out via opacity transition */}
          <div
            className="mobile-sidebar-overlay"
            style={{ opacity: mobileSidebarOpen ? 1 : 0, pointerEvents: mobileSidebarOpen ? 'auto' : 'none' }}
            onClick={() => setMobileSidebarOpen(false)}
          />
          {/* Sidebar — slides in/out via transform transition */}
          <div
            className="mobile-sidebar"
            style={{ transform: mobileSidebarOpen ? 'translateX(0)' : 'translateX(-100%)' }}
          >
            {/* Header row: logo + X */}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '24px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <img
                  src="/logo2.png"
                  alt="logo"
                  style={{ height: '22px', width: 'auto', display: 'block', flexShrink: 0 }}
                  onError={e => { e.target.style.display = 'none' }}
                />
                <div>
                  <div style={{ fontSize: '13px', fontWeight: '700', letterSpacing: '0.12em', color: '#fff', lineHeight: 1 }}>LIMITLESS</div>
                  <div style={{ fontSize: '8px', color: '#555', letterSpacing: '0.2em', textTransform: 'uppercase', marginTop: '2px' }}>Trading Journal</div>
                </div>
              </div>
              <button
                onClick={() => setMobileSidebarOpen(false)}
                style={{ background: 'transparent', border: 'none', color: '#666', fontSize: '20px', cursor: 'pointer', padding: '4px', lineHeight: 1, minHeight: '36px' }}
              >✕</button>
            </div>

            <div style={{ height: '1px', background: '#1a1a1a', marginBottom: '12px' }} />


            {/* Nav items */}
            {nav.map(n => (
              <button
                key={n.id}
                onClick={() => { setMobileSidebarOpen(false); setTimeout(() => setPage(n.id), 20) }}
                className="nav-item"
                style={{
                  background: page === n.id ? 'rgba(255,255,255,0.05)' : 'transparent',
                  border: page === n.id ? '1px solid #1e1e1e' : '1px solid transparent',
                  borderLeft: page === n.id ? '2px solid rgba(255,255,255,0.4)' : '2px solid transparent',
                  color: page === n.id ? '#ddd' : '#777',
                  borderRadius: '10px', padding: '11px 13px',
                  display: 'flex', alignItems: 'center', gap: '10px',
                  width: '100%', textAlign: 'left',
                  cursor: 'pointer', fontFamily: 'inherit',
                  fontSize: '13px', fontWeight: page === n.id ? '600' : '400',
                  transition: 'all 0.15s', marginBottom: '2px', minHeight: '44px',
                }}
              >
                <n.Icon size={16} />
                {n.label}
              </button>
            ))}

            {/* TOS — private system, admin only, gold accent */}
            {isSuperAdmin(session?.user?.email) && (
              <button
                onClick={() => { setMobileSidebarOpen(false); setTimeout(() => setPage('tos'), 20) }}
                style={{
                  marginTop: '24px',
                  background: page === 'tos' ? 'rgba(234, 179, 8, 0.28)' : 'rgba(234, 179, 8, 0.15)',
                  border: page === 'tos' ? '1px solid rgba(234, 179, 8, 0.6)' : '1px solid rgba(234, 179, 8, 0.3)',
                  color: '#eab308',
                  borderRadius: '10px', padding: '11px 13px',
                  display: 'flex', alignItems: 'center', gap: '10px',
                  width: '100%', textAlign: 'left',
                  cursor: 'pointer', fontFamily: 'inherit',
                  fontSize: '13px', fontWeight: page === 'tos' ? '600' : '500',
                  transition: 'all 0.15s', marginBottom: '2px', minHeight: '44px',
                }}
              >
                <Brain size={16} color="#eab308" />
                <span style={{ flex: 1 }}>TOS</span>
                <span style={{
                  fontSize: '9px',
                  background: '#eab308',
                  color: '#000',
                  padding: '2px 6px',
                  borderRadius: '99px',
                  fontWeight: 700,
                  letterSpacing: '0.05em',
                }}>SYS</span>
              </button>
            )}

            {/* TRADESYNC — private module, admin only, cyan accent */}
            {isSuperAdmin(session?.user?.email) && (
              <button
                onClick={() => { setMobileSidebarOpen(false); setTimeout(() => setPage('copy'), 20) }}
                style={{
                  marginTop: '8px',
                  background: page === 'copy' ? 'rgba(6, 182, 212, 0.25)' : 'rgba(6, 182, 212, 0.12)',
                  border: page === 'copy' ? '1px solid rgba(6, 182, 212, 0.6)' : '1px solid rgba(6, 182, 212, 0.35)',
                  color: '#06b6d4',
                  borderRadius: '10px', padding: '11px 13px',
                  display: 'flex', alignItems: 'center', gap: '10px',
                  width: '100%', textAlign: 'left',
                  cursor: 'pointer', fontFamily: 'inherit',
                  fontSize: '13px', fontWeight: page === 'copy' ? '600' : '500',
                  transition: 'all 0.15s', marginBottom: '2px', minHeight: '44px',
                }}
              >
                <RefreshCw size={16} color="#06b6d4" />
                <span style={{ flex: 1 }}>SYNC</span>
                <span style={{
                  fontSize: '9px',
                  background: '#06b6d4',
                  color: '#00161c',
                  padding: '2px 6px',
                  borderRadius: '99px',
                  fontWeight: 700,
                  letterSpacing: '0.05em',
                }}>NEW</span>
              </button>
            )}

            {/* Network — admin only, accent purple, NEW badge */}
            {isSuperAdmin(session?.user?.email) && (
              <button
                onClick={() => { setMobileSidebarOpen(false); setTimeout(() => setPage('network'), 20) }}
                style={{
                  marginTop: '8px',
                  background: page === 'network' ? 'rgba(139, 92, 246, 0.3)' : 'rgba(139, 92, 246, 0.12)',
                  border: page === 'network' ? '1px solid rgba(139, 92, 246, 0.6)' : '1px solid rgba(139, 92, 246, 0.25)',
                  color: page === 'network' ? '#c4b5fd' : '#a78bfa',
                  borderRadius: '10px', padding: '11px 13px',
                  display: 'flex', alignItems: 'center', gap: '10px',
                  width: '100%', textAlign: 'left',
                  cursor: 'pointer', fontFamily: 'inherit',
                  fontSize: '13px', fontWeight: page === 'network' ? '600' : '400',
                  transition: 'all 0.15s', marginBottom: '2px', minHeight: '44px',
                }}
              >
                <Globe size={16} color={page === 'network' ? '#c4b5fd' : '#a78bfa'} />
                <span style={{ flex: 1 }}>Network</span>
                <span style={{
                  fontSize: '9px',
                  background: '#7c3aed',
                  color: '#fff',
                  padding: '2px 6px',
                  borderRadius: '99px',
                  fontWeight: 600,
                  letterSpacing: '0.05em',
                }}>NEW</span>
              </button>
            )}

            {/* User card at bottom */}
            <div style={{ marginTop: 'auto', paddingTop: '20px', borderTop: '1px solid #1a1a1a' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '12px' }}>
                <div style={{ width: '30px', height: '30px', borderRadius: '50%', background: '#141414', border: '1px solid #222', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '10px', fontWeight: '700', flexShrink: 0, color: '#777' }}>
                  {initials}
                </div>
                <div>
                  <div style={{ fontWeight: '600', fontSize: '13px', color: '#ccc' }}>{displayName}</div>
                  <div style={{ color: '#666', fontSize: '11px', marginTop: '1px' }}>{marketFocus}</div>
                </div>
              </div>
              <button
                onClick={() => { setMobileSidebarOpen(false); setTimeout(logout, 20) }}
                style={{ width: '100%', background: 'transparent', border: '1px solid #1c1c1c', borderRadius: '7px', color: '#555', fontSize: '11px', padding: '8px', cursor: 'pointer', fontFamily: 'inherit', letterSpacing: '0.04em' }}
              >Log out</button>
            </div>
          </div>
        </>,
        document.body
      )}
    </div>
    </UIV2Context.Provider>
  )
}
