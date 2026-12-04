import React from 'react'
import { NavLink } from 'react-router-dom'

export default function BotNavigation({ canManage = true }) {
  return <nav className="bs-room-nav" aria-label="Bot views">
    <NavLink to="/bot" end>Live rooms</NavLink>
    {canManage && <>
      <NavLink to="/bot/send">Send and last runs</NavLink>
      <NavLink to="/bot/schedule">Scheduled bots</NavLink>
      <NavLink to="/bot/archive">Run archive</NavLink>
    </>}
  </nav>
}
