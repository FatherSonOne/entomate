import React, { useCallback, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Display, Drawer, GroupHead, Key, PHONE_QUERY, Signal, useMediaQuery } from '../bench'
import AnimatedLoadingLogo from '../AnimatedLoadingLogo'
import EnhancedLoadingScreen from '../EnhancedLoadingScreen'
import { Wordmark } from '../Logo'
import LogoMotionGallery from './LogoMotionGallery'
import {
  LOGO_FAMILIES, LOGO_SYSTEMS, logoAsset, logosInFamily, retryLogoSync, setLogo, useLogoSyncStatus, useLogoSystem,
  type LogoSystem,
} from '../../services/logoSystem'
import '../../styles/logo-picker.css'

/** The side panel: 400px wide, 18px from the viewport edge (bench-swiss.css). */
const PANEL_EDGE = 400 + 18
/** Air between the cards and the panel when it does cover them. */
const PANEL_GAP = 20
const MIN_DOCKED_PICKER_WIDTH = 320

/** Whether the logo cards are open, per browser. */
const GRID_KEY = 'entomate-logo-grid-open'
function readGridOpen(): boolean {
  try { return localStorage.getItem(GRID_KEY) === '1' } catch { return false }
}

/** Default identity, and the one on the landing page; noted on their cards. */
const CARD_NOTES: Readonly<Record<string, string>> = {
  'relay-orbits': 'Default',
  aperture: 'Landing page',
}

function SizeProof({ logo, compact = false }: { logo: LogoSystem; compact?: boolean }): React.ReactElement {
  const icon = compact ? 32 : 56
  return (
    <div className={compact ? 'lp-proof lp-proof--compact' : 'lp-proof'}>
      <figure>
        <Display className="lp-proof-icon"><img src={logoAsset(logo.id, 128)} alt="" width={icon} height={icon} /></Display>
        <figcaption className="bs-lbl">App icon</figcaption>
      </figure>
      <figure>
        <span className="lp-lockup lp-lockup--28"><img src={logoAsset(logo.id, 'small')} alt="" width={28} height={28} data-brand-mark="" /><Wordmark width={96} /></span>
        <figcaption className="bs-lbl">Menu · 28</figcaption>
      </figure>
      <figure>
        <span className="lp-lockup lp-lockup--22"><img src={logoAsset(logo.id, 'small')} alt="" width={22} height={22} data-brand-mark="" /><Wordmark width={76} /></span>
        <figcaption className="bs-lbl">Toolbar · 22</figcaption>
      </figure>
    </div>
  )
}

/**
 * Settings > Appearance: pick the logo system (mark + wordmark). Each system
 * brings its own loading animation. A sticky "In use" bar sits over a preview
 * card per system, grouped by family; a pick applies at once (rail, toolbar,
 * loading screen). The live preview lives in a right side panel that stays
 * open beside the grid when there is room. At narrower widths the picked card
 * plays in place and Show preview opens an overlay.
 */
export default function LogoSystemPicker(): React.ReactElement {
  const inUse = useLogoSystem()
  const syncStatus = useLogoSyncStatus()
  const isPhone = useMediaQuery(PHONE_QUERY)
  const [preview, setPreview] = useState<boolean>(false)
  const [panel, setPanel] = useState<boolean>(false)
  const [canDock, setCanDock] = useState(false)
  const [gridOpen, setGridOpen] = useState<boolean>(readGridOpen)
  const [galleryOpen, setGalleryOpen] = useState(false)
  const chooserOpen = gridOpen && !galleryOpen
  const toggleGrid = (): void => {
    const next = !chooserOpen
    setGalleryOpen(false)
    setGridOpen(next)
    try { localStorage.setItem(GRID_KEY, next ? '1' : '0') } catch { /* storage blocked */ }
    if (!next) { closedByHand.current = false; setPanel(false) }
  }
  /** Once closed by hand, a pick no longer reopens the panel until asked. */
  const closedByHand = useRef<boolean>(false)

  const pick = (id: string): void => {
    setLogo(id)
    if (!isPhone && canDock && !closedByHand.current) setPanel(true)
  }
  const openPanel = (): void => { closedByHand.current = false; setGalleryOpen(false); setPanel(true) }
  const closePanel = useCallback((): void => {
    // Esc while the full-screen preview is up closes only the preview
    if (preview) return
    closedByHand.current = true
    setPanel(false)
  }, [preview])
  const docked = panel && !isPhone && canDock

  // Dock only when the remaining picker has room for the logo proofs.
  const rootRef = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const el = rootRef.current
    if (!el || isPhone) return undefined
    const measure = (): void => {
      const { right, width } = el.getBoundingClientRect()
      const panelLeft = window.innerWidth - PANEL_EDGE - PANEL_GAP
      const overlap = Math.max(0, Math.ceil(right - panelLeft))
      el.style.setProperty('--lp-overlap', `${overlap}px`)
      setCanDock(overlap === 0 || width - overlap >= MIN_DOCKED_PICKER_WIDTH)
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el, { box: 'border-box' })
    window.addEventListener('resize', measure)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', measure)
      el.style.removeProperty('--lp-overlap')
    }
  }, [isPhone])

  return (
    <div className="lp" data-panel={docked} data-open={chooserOpen} ref={rootRef}>
      <div className="bs-sec lp-head">
        <h3 className="bs-sec-title bs-h3">
          <button type="button" className="lp-disclose" aria-expanded={chooserOpen} aria-controls="lp-grid" onClick={toggleGrid}>
            <svg className="lp-chev" width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M4 2.5 7.5 6 4 9.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>
            Logo and loading screen
          </button>
        </h3>
        <Key aria-expanded={galleryOpen} aria-controls="lp-gallery" onClick={() => {
          setPanel(false)
          setGalleryOpen(!galleryOpen)
        }}>
          {galleryOpen ? 'Close gallery' : `Preview all ${LOGO_SYSTEMS.length}`}
        </Key>
      </div>

      {/* Sticky: the pick's icon and wordmark at real size, and the panel key */}
      <div className="lp-bar">
        <div className="lp-bar-name">
          <Signal tone="brand">In use</Signal>
          <span className="bs-h3">{inUse.name}</span>
        </div>
        <SizeProof logo={inUse} compact />
        <Key variant={panel ? undefined : 'primary'} aria-expanded={panel}
          onClick={() => (panel ? closePanel() : openPanel())}>
          {panel ? 'Hide preview' : 'Show preview'}
        </Key>
      </div>

      {syncStatus !== 'browser' && (
        <div className="lp-sync">
          <span role="status">
            {syncStatus === 'saving' ? 'Saving logo to your account…'
              : syncStatus === 'saved' ? 'Logo saved to your account'
              : syncStatus === 'retry' ? 'Account logo sync unavailable'
              : 'Logo choices sync across devices'}
          </span>
          {syncStatus === 'retry' && <Key size="sm" onClick={retryLogoSync}>Retry sync</Key>}
        </div>
      )}

      <div id="lp-gallery" hidden={!galleryOpen}>
        {galleryOpen && <LogoMotionGallery activeLogoId={inUse.id} onSelectLogo={setLogo} />}
      </div>

      <div id="lp-grid" className="lp-grid">
      {!galleryOpen && (
      <div className="lp-grid-inner" role="radiogroup" aria-label="Logo system">
        {LOGO_FAMILIES.map((family) => {
          const logos = logosInFamily(family.id)
          return (
            <section key={family.id} className="lp-family" aria-label={family.label}>
              <GroupHead label={family.label} count={`${logos.length} systems`} />
              <div className="lp-cards">
                {logos.map((logo) => {
                  const on = logo.id === inUse.id
                  return (
                    <button key={logo.id} type="button" role="radio" aria-checked={on}
                      className="lp-card" onClick={() => pick(logo.id)}>
                      <Display className="lp-card-disp">
                        {/* The picked card plays in place while the preview is closed. */}
                        {on && !panel && !preview
                          ? <AnimatedLoadingLogo logoId={logo.id} size={512} controls={false} />
                          : <img src={logoAsset(logo.id, 256)} alt="" loading="lazy" width={128} height={128} />}
                      </Display>
                      <span className="lp-card-meta">
                        <span className="bs-h3">{logo.name}</span>
                        {on ? <Signal tone="brand">In use</Signal> : CARD_NOTES[logo.id] && <span className="bs-lbl">{CARD_NOTES[logo.id]}</span>}
                      </span>
                      <span className="lp-lockup lp-lockup--22" aria-hidden="true">
                        <img src={logoAsset(logo.id, 'small')} alt="" width={22} height={22} loading="lazy" data-brand-mark="" />
                        <Wordmark width={86} />
                      </span>
                      <span className="bs-lbl">Loading · {logo.motion}</span>
                    </button>
                  )
                })}
              </div>
            </section>
          )
        })}
      </div>
      )}
      </div>

      <Drawer open={panel} onClose={closePanel} label="Loading screen · live" modal={!docked} className="bs-tokens lp-panel"
        footer={<Key variant="primary" onClick={() => setPreview(true)}>Full-screen preview</Key>}>
        <Display className="lp-panel-disp">
          <span className="bs-lbl lp-corner lp-corner--r">{inUse.motion}</span>
          {panel && !preview && <AnimatedLoadingLogo logoId={inUse.id} size={512} controls={false} />}
        </Display>
        <div className="lp-panel-meta">
          <Signal tone="brand">In use</Signal>
          <div className="lp-now-name">{inUse.name}</div>
          <p className="lp-note">{inUse.note}</p>
        </div>
        <SizeProof logo={inUse} />
      </Drawer>

      {preview && createPortal(
        <EnhancedLoadingScreen stage="preview" logoId={inUse.id} onClose={() => setPreview(false)} />,
        document.body,
      )}
    </div>
  )
}
