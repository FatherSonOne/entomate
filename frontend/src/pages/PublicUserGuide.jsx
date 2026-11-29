import React from 'react'
import { Link } from 'react-router-dom'
import { useTheme } from '../context/ThemeContext'
import LandingGuide from '../components/landing/LandingGuide'
import '../styles/landing-c.css'

export default function PublicUserGuide() {
  const { isLight } = useTheme()

  return (
    <main className={`lc-page${isLight ? ' is-light' : ''}`}>
      <div className="lc-wrap lc-guide-home">
        <Link className="lc-btn" to="/">Entomate home</Link>
      </div>
      <LandingGuide standalone />
    </main>
  )
}
